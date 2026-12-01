import crypto from "node:crypto";
import { Router, type Request, type Response } from "express";
import rateLimit from "express-rate-limit";
import { z } from "zod";
import { query } from "../../config/db.js";
import { env } from "../../config/env.js";
import { AppError } from "../../middleware/errorHandler.js";

const publicChatSchema = z.object({
  question: z.string().trim().min(1).max(2000),
  channel: z.enum(["web", "widget", "iframe", "api", "whatsapp"]).default("web"),
  conversationId: z.string().uuid().optional(),
  history: z
    .array(z.object({ role: z.enum(["user", "assistant"]), content: z.string().max(2000) }))
    .max(6)
    .optional(),
});

export const publicAgentsRouter = Router();

const publicLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
});

interface AgentRow {
  id: string;
  workspace_id: string;
  name: string;
  description: string;
  system_prompt: string;
  welcome_message: string;
  primary_color: string;
  alignment: "left" | "right";
  avatar_url: string;
  tone_style: string;
  api_key_hash: string | null;
  is_public: boolean;
}

async function getAgentById(agentId: string): Promise<AgentRow | null> {
  const res = await query<AgentRow>(
    `SELECT id, workspace_id, name, description, system_prompt,
            welcome_message, primary_color, alignment, avatar_url,
            tone_style, api_key_hash, is_public
     FROM agents WHERE id = $1`,
    [agentId],
  );
  return res.rows[0] ?? null;
}

async function getPublicAgent(agentId: string): Promise<AgentRow> {
  const agent = await getAgentById(agentId);
  if (!agent || !agent.is_public) {
    throw new AppError(404, "AGENT_NOT_FOUND", "Public agent not found");
  }
  return agent;
}

async function resolveAgentDocumentIds(agentId: string): Promise<string[]> {
  const res = await query<{ document_id: string }>(
    `SELECT document_id FROM agent_knowledge_sources WHERE agent_id = $1`,
    [agentId],
  );
  return res.rows.map((r) => r.document_id);
}

async function executeAgentChat(
  agent: AgentRow,
  question: string,
  channel: "web" | "widget" | "iframe" | "api" | "whatsapp",
  history: Array<{ role: "user" | "assistant"; content: string }> = [],
  conversationId?: string,
) {
  const documentIds = await resolveAgentDocumentIds(agent.id);
  const started = Date.now();

  const aiResponse = await fetch(`${env.AI_SERVICE_URL}/internal/chat`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Service-Token": env.AI_SERVICE_TOKEN,
    },
    body: JSON.stringify({
      workspaceId: agent.workspace_id,
      question,
      agentMode: true,
      systemPrompt: agent.system_prompt,
      toneStyle: agent.tone_style,
      documentIds,
      history,
    }),
  });

  if (!aiResponse.ok) {
    throw new AppError(502, "AI_SERVICE_ERROR", "Agent failed to respond");
  }

  const data = (await aiResponse.json()) as {
    answer: string;
    sources?: Array<{ documentName: string; page: number; citationOrder: number }>;
  };
  const latencyMs = Date.now() - started;

  // Persist public conversation & message analytics
  let convId = conversationId;
  if (!convId) {
    const convRes = await query<{ id: string }>(
      `INSERT INTO agent_conversations (agent_id, channel) VALUES ($1, $2) RETURNING id`,
      [agent.id, channel],
    );
    convId = convRes.rows[0].id;
  }

  await query(
    `INSERT INTO agent_messages (agent_conversation_id, role, content) VALUES ($1, 'user', $2)`,
    [convId, question],
  );
  await query(
    `INSERT INTO agent_messages (agent_conversation_id, role, content, latency_ms) VALUES ($1, 'assistant', $2, $3)`,
    [convId, data.answer, latencyMs],
  );

  return {
    conversationId: convId,
    answer: data.answer,
    sources: data.sources ?? [],
    latencyMs,
  };
}

/**
 * GET /public/agents/:id
 */
publicAgentsRouter.get("/public/agents/:id", async (req: Request, res: Response, next) => {
  try {
    const agent = await getPublicAgent(String(req.params.id));
    res.json({
      agent: {
        id: agent.id,
        name: agent.name,
        description: agent.description,
        welcomeMessage: agent.welcome_message,
        primaryColor: agent.primary_color,
        alignment: agent.alignment,
        avatarUrl: agent.avatar_url,
      },
    });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /public/agents/:id/chat
 */
publicAgentsRouter.post(
  "/public/agents/:id/chat",
  publicLimiter,
  async (req: Request, res: Response, next) => {
    try {
      const agent = await getPublicAgent(String(req.params.id));
      const body = publicChatSchema.parse(req.body);
      const result = await executeAgentChat(
        agent,
        body.question,
        body.channel,
        body.history ?? [],
        body.conversationId,
      );
      res.json(result);
    } catch (err) {
      next(err);
    }
  },
);

/**
 * POST /v1/agents/:id/query
 * External REST API endpoint authenticated via x-agent-api-key header.
 */
publicAgentsRouter.post(
  "/v1/agents/:id/query",
  publicLimiter,
  async (req: Request, res: Response, next) => {
    try {
      const apiKey = req.header("x-agent-api-key");
      if (!apiKey) {
        throw new AppError(401, "MISSING_API_KEY", "x-agent-api-key header is required");
      }
      const agent = await getAgentById(String(req.params.id));
      if (!agent || !agent.api_key_hash) {
        throw new AppError(401, "INVALID_API_KEY", "Invalid agent API key");
      }
      const incomingHash = crypto.createHash("sha256").update(apiKey).digest("hex");
      if (incomingHash !== agent.api_key_hash) {
        throw new AppError(401, "INVALID_API_KEY", "Invalid agent API key");
      }

      const body = publicChatSchema.parse({ ...req.body, channel: "api" });
      const result = await executeAgentChat(agent, body.question, "api", body.history ?? []);
      res.json(result);
    } catch (err) {
      next(err);
    }
  },
);

/**
 * POST /public/agents/:id/whatsapp
 * Free webhook compatible with Twilio WhatsApp Sandbox (form Body) and JSON bots ({ message }).
 */
publicAgentsRouter.post(
  "/public/agents/:id/whatsapp",
  publicLimiter,
  async (req: Request, res: Response, next) => {
    try {
      const agent = await getPublicAgent(String(req.params.id));
      const rawText = String(req.body?.Body ?? req.body?.message ?? req.body?.text ?? "").trim();
      if (!rawText) {
        throw new AppError(400, "EMPTY_MESSAGE", "Message text is required");
      }

      const result = await executeAgentChat(agent, rawText, "whatsapp");
      const sourceLines = result.sources
        .slice(0, 3)
        .map((s) => `[${s.citationOrder}] ${s.documentName} (p.${s.page})`)
        .join("\n");
      const fullReply = sourceLines ? `${result.answer}\n\nSources:\n${sourceLines}` : result.answer;

      if (req.body?.Body !== undefined) {
        const escaped = fullReply
          .replace(/&/g, "&amp;")
          .replace(/</g, "&lt;")
          .replace(/>/g, "&gt;");
        res.type("text/xml").send(`<Response><Message>${escaped}</Message></Response>`);
        return;
      }

      res.json({ reply: fullReply, sources: result.sources });
    } catch (err) {
      next(err);
    }
  },
);

/**
 * GET /widget.js
 * Self-contained embeddable chatbot widget for any external index.html
 */
publicAgentsRouter.get("/widget.js", (req: Request, res: Response) => {
  const proto = String(req.headers["x-forwarded-proto"] || req.protocol).split(",")[0].trim();
  const origin = `${proto}://${req.get("host")}/api/v1`;
  const script = `(function(){
  var s = document.currentScript;
  if(!s) return;
  var agentId = s.getAttribute("data-agent-id");
  if(!agentId) return;
  var apiBase = s.getAttribute("data-api-base") || "${origin}";
  var color = s.getAttribute("data-color") || "#1c1917";
  var align = s.getAttribute("data-align") === "left" ? "left" : "right";
  var history = [];
  var convId = undefined;

  var chatSvg = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>';
  var closeSvg = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>';
  var sendSvg = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="19" x2="12" y2="5"/><polyline points="5 12 12 5 19 12"/></svg>';

  var root = document.createElement("div");
  root.style.position = "fixed";
  root.style.bottom = "20px";
  root.style[align] = "20px";
  root.style.zIndex = "99999";
  root.style.display = "flex";
  root.style.flexDirection = "column";
  root.style.alignItems = align === "left" ? "flex-start" : "flex-end";
  root.style.fontFamily = "system-ui,-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif";
  document.body.appendChild(root);

  var btn = document.createElement("button");
  btn.setAttribute("aria-label", "Open AI Assistant");
  btn.innerHTML = chatSvg;
  btn.style.background = color;
  btn.style.color = "#fff";
  btn.style.border = "none";
  btn.style.borderRadius = "999px";
  btn.style.width = "48px";
  btn.style.height = "48px";
  btn.style.display = "inline-flex";
  btn.style.alignItems = "center";
  btn.style.justifyContent = "center";
  btn.style.cursor = "pointer";
  btn.style.boxShadow = "0 8px 24px rgba(0,0,0,0.22)";
  btn.style.transition = "transform 0.16s ease, box-shadow 0.16s ease";
  btn.onmouseenter = function(){ btn.style.transform = "scale(1.06)"; };
  btn.onmouseleave = function(){ btn.style.transform = "scale(1)"; };
  root.appendChild(btn);

  var box = document.createElement("div");
  box.style.display = "none";
  box.style.width = "356px";
  box.style.maxWidth = "calc(100vw - 32px)";
  box.style.height = "480px";
  box.style.maxHeight = "calc(100vh - 96px)";
  box.style.background = "#fff";
  box.style.border = "1px solid #e7e5e4";
  box.style.borderRadius = "16px";
  box.style.boxShadow = "0 16px 40px rgba(0,0,0,0.18)";
  box.style.flexDirection = "column";
  box.style.overflow = "hidden";
  box.style.marginBottom = "12px";
  root.insertBefore(box, btn);

  var header = document.createElement("div");
  header.style.background = color;
  header.style.color = "#fff";
  header.style.padding = "12px 14px";
  header.style.display = "flex";
  header.style.alignItems = "center";
  header.style.justifyContent = "space-between";
  var titleWrap = document.createElement("div");
  titleWrap.style.display = "flex";
  titleWrap.style.alignItems = "center";
  titleWrap.style.gap = "8px";
  var dot = document.createElement("span");
  dot.style.width = "8px";
  dot.style.height = "8px";
  dot.style.borderRadius = "999px";
  dot.style.background = "#34d399";
  var titleText = document.createElement("span");
  titleText.style.fontSize = "13px";
  titleText.style.fontWeight = "600";
  titleText.textContent = "AI Assistant";
  titleWrap.appendChild(dot);
  titleWrap.appendChild(titleText);
  var closeBtn = document.createElement("button");
  closeBtn.innerHTML = closeSvg;
  closeBtn.setAttribute("aria-label", "Close");
  closeBtn.style.background = "transparent";
  closeBtn.style.border = "none";
  closeBtn.style.color = "#fff";
  closeBtn.style.cursor = "pointer";
  closeBtn.style.opacity = "0.85";
  closeBtn.style.padding = "2px";
  closeBtn.style.display = "inline-flex";
  header.appendChild(titleWrap);
  header.appendChild(closeBtn);
  box.appendChild(header);

  var msgs = document.createElement("div");
  msgs.style.flex = "1";
  msgs.style.padding = "14px";
  msgs.style.overflowY = "auto";
  msgs.style.fontSize = "13px";
  msgs.style.background = "#fafaf9";
  box.appendChild(msgs);

  var form = document.createElement("form");
  form.style.display = "flex";
  form.style.alignItems = "center";
  form.style.borderTop = "1px solid #e7e5e4";
  form.style.background = "#fff";
  form.style.padding = "10px";
  form.style.gap = "8px";
  var input = document.createElement("input");
  input.placeholder = "Ask a question...";
  input.style.flex = "1";
  input.style.border = "1px solid #d6d3d1";
  input.style.borderRadius = "10px";
  input.style.padding = "8px 12px";
  input.style.fontSize = "13px";
  input.style.outline = "none";
  var send = document.createElement("button");
  send.type = "submit";
  send.innerHTML = sendSvg;
  send.setAttribute("aria-label", "Send");
  send.style.background = color;
  send.style.color = "#fff";
  send.style.border = "none";
  send.style.borderRadius = "10px";
  send.style.width = "34px";
  send.style.height = "34px";
  send.style.display = "inline-flex";
  send.style.alignItems = "center";
  send.style.justifyContent = "center";
  send.style.cursor = "pointer";
  form.appendChild(input);
  form.appendChild(send);
  box.appendChild(form);

  function addMsg(role, text) {
    var d = document.createElement("div");
    d.style.marginBottom = "10px";
    d.style.padding = "9px 12px";
    d.style.borderRadius = "12px";
    d.style.whiteSpace = "pre-wrap";
    d.style.lineHeight = "1.45";
    d.style.fontSize = "13px";
    if(role === "user") {
      d.style.background = color;
      d.style.color = "#fff";
      d.style.marginLeft = "36px";
    } else {
      d.style.background = "#fff";
      d.style.color = "#1c1917";
      d.style.border = "1px solid #e7e5e4";
      d.style.marginRight = "24px";
    }
    d.textContent = text;
    msgs.appendChild(d);
    msgs.scrollTop = msgs.scrollHeight;
    return d;
  }

  function toggleBox() {
    var open = box.style.display === "flex";
    box.style.display = open ? "none" : "flex";
    btn.innerHTML = open ? chatSvg : closeSvg;
    if(!open) input.focus();
  }

  btn.onclick = toggleBox;
  closeBtn.onclick = toggleBox;

  fetch(apiBase + "/public/agents/" + agentId).then(function(r){ return r.json(); }).then(function(d){
    if(d.agent){
      titleText.textContent = d.agent.name;
      btn.title = d.agent.name;
      if(!s.getAttribute("data-color") && d.agent.primaryColor){
        color = d.agent.primaryColor;
        header.style.background = color;
        btn.style.background = color;
        send.style.background = color;
      }
      addMsg("assistant", d.agent.welcomeMessage);
    }
  }).catch(function(){});

  form.onsubmit = function(e){
    e.preventDefault();
    var q = input.value.trim();
    if(!q) return;
    input.value = "";
    addMsg("user", q);
    var typing = addMsg("assistant", "Thinking...");
    typing.style.opacity = "0.6";
    send.disabled = true;
    fetch(apiBase + "/public/agents/" + agentId + "/chat", {
      method: "POST",
      headers: {"Content-Type":"application/json"},
      body: JSON.stringify({ question: q, channel: "widget", conversationId: convId, history: history.slice(-4) })
    }).then(function(r){ return r.json(); }).then(function(d){
      if(d.conversationId) convId = d.conversationId;
      var ans = d.answer || "Unable to answer right now.";
      history.push({ role: "user", content: q }, { role: "assistant", content: ans });
      typing.style.opacity = "1";
      typing.textContent = ans;
    }).catch(function(){
      typing.style.opacity = "1";
      typing.textContent = "Connection error. Please try again.";
    }).finally(function(){ send.disabled = false; });
  };
})();`;
  res.type("application/javascript").send(script);
});
