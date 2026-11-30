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
  const origin = `${req.protocol}://${req.get("host")}/api/v1`;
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

  var root = document.createElement("div");
  root.style.position = "fixed";
  root.style.bottom = "20px";
  root.style[align] = "20px";
  root.style.zIndex = "99999";
  root.style.fontFamily = "system-ui,-apple-system,sans-serif";
  document.body.appendChild(root);

  var btn = document.createElement("button");
  btn.textContent = "Chat";
  btn.style.background = color;
  btn.style.color = "#fff";
  btn.style.border = "none";
  btn.style.borderRadius = "999px";
  btn.style.padding = "12px 18px";
  btn.style.fontSize = "13px";
  btn.style.fontWeight = "600";
  btn.style.cursor = "pointer";
  btn.style.boxShadow = "0 6px 20px rgba(0,0,0,0.18)";
  root.appendChild(btn);

  var box = document.createElement("div");
  box.style.display = "none";
  box.style.width = "340px";
  box.style.height = "460px";
  box.style.background = "#fff";
  box.style.border = "1px solid #e7e5e4";
  box.style.borderRadius = "12px";
  box.style.boxShadow = "0 12px 32px rgba(0,0,0,0.16)";
  box.style.flexDirection = "column";
  box.style.overflow = "hidden";
  box.style.marginBottom = "10px";
  root.insertBefore(box, btn);

  var header = document.createElement("div");
  header.style.background = color;
  header.style.color = "#fff";
  header.style.padding = "12px 14px";
  header.style.fontSize = "13px";
  header.style.fontWeight = "600";
  header.textContent = "Document Agent";
  box.appendChild(header);

  var msgs = document.createElement("div");
  msgs.style.flex = "1";
  msgs.style.padding = "12px";
  msgs.style.overflowY = "auto";
  msgs.style.fontSize = "13px";
  msgs.style.background = "#fafaf9";
  box.appendChild(msgs);

  var form = document.createElement("form");
  form.style.display = "flex";
  form.style.borderTop = "1px solid #e7e5e4";
  form.style.padding = "8px";
  form.style.gap = "6px";
  var input = document.createElement("input");
  input.placeholder = "Ask a question...";
  input.style.flex = "1";
  input.style.border = "1px solid #d6d3d1";
  input.style.borderRadius = "8px";
  input.style.padding = "8px 10px";
  input.style.fontSize = "13px";
  var send = document.createElement("button");
  send.type = "submit";
  send.textContent = "Send";
  send.style.background = color;
  send.style.color = "#fff";
  send.style.border = "none";
  send.style.borderRadius = "8px";
  send.style.padding = "0 12px";
  send.style.cursor = "pointer";
  form.appendChild(input);
  form.appendChild(send);
  box.appendChild(form);

  function addMsg(role, text) {
    var d = document.createElement("div");
    d.style.marginBottom = "8px";
    d.style.padding = "8px 10px";
    d.style.borderRadius = "8px";
    d.style.whiteSpace = "pre-wrap";
    d.style.lineHeight = "1.4";
    if(role === "user") {
      d.style.background = color;
      d.style.color = "#fff";
      d.style.marginLeft = "32px";
    } else {
      d.style.background = "#fff";
      d.style.color = "#1c1917";
      d.style.border = "1px solid #e7e5e4";
      d.style.marginRight = "20px";
    }
    d.textContent = text;
    msgs.appendChild(d);
    msgs.scrollTop = msgs.scrollHeight;
  }

  fetch(apiBase + "/public/agents/" + agentId).then(function(r){ return r.json(); }).then(function(d){
    if(d.agent){
      header.textContent = d.agent.name;
      btn.textContent = d.agent.name;
      if(!s.getAttribute("data-color") && d.agent.primaryColor){
        color = d.agent.primaryColor;
        header.style.background = color;
        btn.style.background = color;
        send.style.background = color;
      }
      addMsg("assistant", d.agent.welcomeMessage);
    }
  }).catch(function(){});

  btn.onclick = function(){
    var open = box.style.display === "flex";
    box.style.display = open ? "none" : "flex";
  };

  form.onsubmit = function(e){
    e.preventDefault();
    var q = input.value.trim();
    if(!q) return;
    input.value = "";
    addMsg("user", q);
    send.disabled = true;
    fetch(apiBase + "/public/agents/" + agentId + "/chat", {
      method: "POST",
      headers: {"Content-Type":"application/json"},
      body: JSON.stringify({ question: q, channel: "widget", conversationId: convId, history: history.slice(-4) })
    }).then(function(r){ return r.json(); }).then(function(d){
      if(d.conversationId) convId = d.conversationId;
      var ans = d.answer || "Unable to answer right now.";
      history.push({ role: "user", content: q }, { role: "assistant", content: ans });
      addMsg("assistant", ans);
    }).catch(function(){
      addMsg("assistant", "Connection error.");
    }).finally(function(){ send.disabled = false; });
  };
})();`;
  res.type("application/javascript").send(script);
});
