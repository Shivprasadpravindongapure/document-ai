import crypto from "node:crypto";
import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { query } from "../../config/db.js";
import { env } from "../../config/env.js";
import { uploadStorageObject } from "../../config/storage.js";
import { requireAuth } from "../../middleware/auth.js";
import { AppError } from "../../middleware/errorHandler.js";
import { assertWorkspaceAccess } from "../../middleware/workspace.js";

const createAgentSchema = z.object({
  workspaceId: z.string().uuid(),
  name: z.string().trim().min(2).max(80),
  description: z.string().trim().max(300).default(""),
  systemPrompt: z.string().trim().max(2000).default(""),
  welcomeMessage: z
    .string()
    .trim()
    .max(300)
    .default("Hello! Ask me anything about my knowledge base."),
  primaryColor: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/, "Must be a 6-digit hex color")
    .default("#1c1917"),
  alignment: z.enum(["left", "right"]).default("right"),
  avatarUrl: z.string().trim().max(500).default(""),
  toneStyle: z.string().trim().max(100).default("professional"),
  isPublic: z.boolean().default(true),
});

const updateAgentSchema = createAgentSchema.omit({ workspaceId: true }).partial();

const attachDocsSchema = z.object({
  documentIds: z.array(z.string().uuid()).min(1).max(20),
});

const linkDocSchema = z.object({
  documentId: z.string().uuid(),
});

const trainTextSchema = z
  .object({
    title: z.string().trim().min(1).max(120),
    content: z.string().trim().max(50_000).optional(),
    kind: z.enum(["note", "qa", "profile"]).default("note"),
    qaPairs: z
      .array(
        z.object({
          question: z.string().trim().min(1).max(1000),
          answer: z.string().trim().min(1).max(5000),
        }),
      )
      .max(50)
      .optional(),
  })
  .refine((d) => (d.content && d.content.length >= 1) || (d.qaPairs && d.qaPairs.length >= 1), {
    message: "Provide training content or at least one Q&A pair",
  });

const testChatSchema = z.object({
  question: z.string().trim().min(1).max(2000),
  history: z
    .array(
      z.object({
        role: z.enum(["user", "assistant"]),
        content: z.string().max(4000),
      }),
    )
    .max(8)
    .default([]),
});

export const agentsRouter = Router();
agentsRouter.use(requireAuth);

async function requireAgentAccess(agentId: string, userId: string, write = false) {
  const existing = await query<{ id: string; workspace_id: string }>(
    `SELECT id, workspace_id FROM agents WHERE id = $1`,
    [agentId],
  );
  if (existing.rows.length === 0) {
    throw new AppError(404, "AGENT_NOT_FOUND", "Agent not found");
  }
  await assertWorkspaceAccess(
    existing.rows[0].workspace_id,
    userId,
    write ? ["owner", "admin", "member"] : undefined,
  );
  return existing.rows[0];
}

agentsRouter.get("/agents", async (req: Request, res: Response, next) => {
  try {
    const workspaceId = String(req.query.workspaceId || "");
    if (!workspaceId) {
      throw new AppError(400, "MISSING_WORKSPACE_ID", "workspaceId query parameter is required");
    }
    await assertWorkspaceAccess(workspaceId, req.user!.id);

    const result = await query(
      `SELECT id, workspace_id, owner_id, name, description, system_prompt,
              welcome_message, primary_color, alignment, avatar_url, tone_style,
              is_public, (api_key_hash IS NOT NULL) AS has_api_key,
              created_at, updated_at
       FROM agents
       WHERE workspace_id = $1
       ORDER BY created_at DESC`,
      [workspaceId],
    );
    res.json({ agents: result.rows });
  } catch (err) {
    next(err);
  }
});

agentsRouter.post("/agents", async (req: Request, res: Response, next) => {
  try {
    const body = createAgentSchema.parse(req.body);
    await assertWorkspaceAccess(body.workspaceId, req.user!.id, ["owner", "admin", "member"]);

    const result = await query(
      `INSERT INTO agents (
        workspace_id, owner_id, name, description, system_prompt,
        welcome_message, primary_color, alignment, avatar_url, tone_style, is_public
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
      RETURNING id, workspace_id, owner_id, name, description, system_prompt,
                welcome_message, primary_color, alignment, avatar_url, tone_style,
                is_public, (api_key_hash IS NOT NULL) AS has_api_key,
                created_at, updated_at`,
      [
        body.workspaceId,
        req.user!.id,
        body.name,
        body.description,
        body.systemPrompt,
        body.welcomeMessage,
        body.primaryColor,
        body.alignment,
        body.avatarUrl,
        body.toneStyle,
        body.isPublic,
      ],
    );
    res.status(201).json({ agent: result.rows[0] });
  } catch (err) {
    next(err);
  }
});

agentsRouter.patch("/agents/:id", async (req: Request, res: Response, next) => {
  try {
    const body = updateAgentSchema.parse(req.body);
    await requireAgentAccess(String(req.params.id), req.user!.id, true);

    const result = await query(
      `UPDATE agents
       SET name = COALESCE($1, name),
           description = COALESCE($2, description),
           system_prompt = COALESCE($3, system_prompt),
           welcome_message = COALESCE($4, welcome_message),
           primary_color = COALESCE($5, primary_color),
           alignment = COALESCE($6, alignment),
           avatar_url = COALESCE($7, avatar_url),
           tone_style = COALESCE($8, tone_style),
           is_public = COALESCE($9, is_public),
           updated_at = NOW()
       WHERE id = $10
       RETURNING id, workspace_id, owner_id, name, description, system_prompt,
                 welcome_message, primary_color, alignment, avatar_url, tone_style,
                 is_public, (api_key_hash IS NOT NULL) AS has_api_key,
                 created_at, updated_at`,
      [
        body.name ?? null,
        body.description ?? null,
        body.systemPrompt ?? null,
        body.welcomeMessage ?? null,
        body.primaryColor ?? null,
        body.alignment ?? null,
        body.avatarUrl ?? null,
        body.toneStyle ?? null,
        body.isPublic ?? null,
        req.params.id,
      ],
    );
    res.json({ agent: result.rows[0] });
  } catch (err) {
    next(err);
  }
});

agentsRouter.delete("/agents/:id", async (req: Request, res: Response, next) => {
  try {
    await requireAgentAccess(String(req.params.id), req.user!.id, true);
    await query(`DELETE FROM agents WHERE id = $1`, [req.params.id]);
    res.status(204).send();
  } catch (err) {
    next(err);
  }
});

/**
 * GET /agents/:id/knowledge
 * Lists documents explicitly assigned to this agent.
 */
agentsRouter.get("/agents/:id/knowledge", async (req: Request, res: Response, next) => {
  try {
    await requireAgentAccess(String(req.params.id), req.user!.id);
    const result = await query(
      `SELECT d.id, d.workspace_id, d.filename, d.file_extension, d.file_size,
              d.status, d.page_count, d.error_message, aks.source_type, aks.created_at AS linked_at,
              COALESCE(j.progress_percent, 0) AS progress_percent
       FROM agent_knowledge_sources aks
       INNER JOIN documents d ON d.id = aks.document_id
       LEFT JOIN LATERAL (
         SELECT progress_percent
         FROM processing_jobs
         WHERE document_id = d.id
         ORDER BY created_at DESC
         LIMIT 1
       ) j ON TRUE
       WHERE aks.agent_id = $1
       ORDER BY aks.created_at DESC`,
      [req.params.id],
    );
    res.json({ documents: result.rows });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /agents/:id/knowledge/attach
 * Attaches documents uploaded inside the agent's workspace to this specific agent.
 */
agentsRouter.post("/agents/:id/knowledge/attach", async (req: Request, res: Response, next) => {
  try {
    const agent = await requireAgentAccess(String(req.params.id), req.user!.id, true);
    const body = attachDocsSchema.parse(req.body);

    const docsRes = await query<{ id: string }>(
      `SELECT id FROM documents WHERE workspace_id = $1 AND id = ANY($2::uuid[])`,
      [agent.workspace_id, body.documentIds],
    );
    if (docsRes.rows.length !== body.documentIds.length) {
      throw new AppError(404, "DOCUMENT_NOT_FOUND", "One or more documents do not belong to this workspace");
    }

    for (const docId of body.documentIds) {
      await query(
        `INSERT INTO agent_knowledge_sources (agent_id, document_id, source_type, granted_by)
         VALUES ($1, $2, 'agent_upload', $3)
         ON CONFLICT (agent_id, document_id) DO NOTHING`,
        [agent.id, docId, req.user!.id],
      );
    }
    res.status(201).json({ attached: body.documentIds.length });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /agents/:id/knowledge/link
 * Explicitly grants an agent read access to a specific Document Workspace document.
 */
agentsRouter.post("/agents/:id/knowledge/link", async (req: Request, res: Response, next) => {
  try {
    const agent = await requireAgentAccess(String(req.params.id), req.user!.id, true);
    const body = linkDocSchema.parse(req.body);

    const docRes = await query<{ id: string; workspace_id: string }>(
      `SELECT id, workspace_id FROM documents WHERE id = $1`,
      [body.documentId],
    );
    if (docRes.rows.length === 0) {
      throw new AppError(404, "DOCUMENT_NOT_FOUND", "Document not found");
    }

    // Ensure the user has access to the source Document Workspace
    await assertWorkspaceAccess(docRes.rows[0].workspace_id, req.user!.id);

    await query(
      `INSERT INTO agent_knowledge_sources (agent_id, document_id, source_type, granted_by)
       VALUES ($1, $2, 'linked_document', $3)
       ON CONFLICT (agent_id, document_id) DO NOTHING`,
      [agent.id, body.documentId, req.user!.id],
    );

    res.status(201).json({ linked: true, documentId: body.documentId });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /agents/:id/knowledge/text
 * Trains an agent directly from custom text, profile/bio info, or Q&A pairs.
 */
agentsRouter.post("/agents/:id/knowledge/text", async (req: Request, res: Response, next) => {
  try {
    const agent = await requireAgentAccess(String(req.params.id), req.user!.id, true);
    const body = trainTextSchema.parse(req.body);

    const slug = body.title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 50) || "knowledge";
    const filename = `${body.kind}-${slug}.md`;
    const bodyText =
      body.qaPairs && body.qaPairs.length > 0
        ? body.qaPairs.map((p) => `Question: ${p.question}\nAnswer: ${p.answer}`).join("\n\n")
        : (body.content ?? "");
    const markdown = `# ${body.title}\n\n${bodyText}\n`;
    const buffer = Buffer.from(markdown, "utf-8");
    const storageKey = `${agent.workspace_id}/${crypto.randomUUID()}-${filename}`;

    const docRes = await query<{ id: string }>(
      `INSERT INTO documents (
        workspace_id, uploaded_by, filename, storage_key, mime_type, file_extension, file_size, status
      ) VALUES ($1, $2, $3, $4, 'text/markdown', '.md', $5, 'processing')
      RETURNING id`,
      [agent.workspace_id, req.user!.id, filename, storageKey, buffer.byteLength],
    );
    const documentId = docRes.rows[0].id;

    await query(
      `INSERT INTO agent_knowledge_sources (agent_id, document_id, source_type, granted_by)
       VALUES ($1, $2, 'agent_upload', $3)
       ON CONFLICT (agent_id, document_id) DO NOTHING`,
      [agent.id, documentId, req.user!.id],
    );

    // Fast path: index directly in AI service without S3 + worker poll delay
    let indexedInstantly = false;
    try {
      const idxRes = await fetch(`${env.AI_SERVICE_URL}/internal/index-text`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Service-Token": env.AI_SERVICE_TOKEN,
        },
        body: JSON.stringify({
          documentId,
          workspaceId: agent.workspace_id,
          title: body.title,
          text: markdown,
        }),
      });
      indexedInstantly = idxRes.ok;
    } catch {
      indexedInstantly = false;
    }

    if (indexedInstantly) {
      res.status(201).json({ documentId, filename, status: "indexed" });
      return;
    }

    // Fallback: upload to S3 and queue for background worker
    await uploadStorageObject(storageKey, buffer, "text/markdown");
    await query(`UPDATE documents SET status = 'queued' WHERE id = $1`, [documentId]);
    await query(
      `INSERT INTO processing_jobs (document_id, status, progress_percent)
       VALUES ($1, 'queued', 0)`,
      [documentId],
    );

    res.status(201).json({ documentId, filename, status: "queued" });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /agents/:id/test-chat
 * Authenticated test playground chat (works for both public and private agents).
 */
agentsRouter.post("/agents/:id/test-chat", async (req: Request, res: Response, next) => {
  try {
    await requireAgentAccess(String(req.params.id), req.user!.id);
    const body = testChatSchema.parse(req.body);

    const agentRes = await query<{
      id: string;
      workspace_id: string;
      system_prompt: string;
      tone_style: string;
    }>(
      `SELECT id, workspace_id, system_prompt, tone_style FROM agents WHERE id = $1`,
      [req.params.id],
    );
    const agent = agentRes.rows[0];

    const kbRes = await query<{ document_id: string }>(
      `SELECT aks.document_id
       FROM agent_knowledge_sources aks
       JOIN documents d ON d.id = aks.document_id
       WHERE aks.agent_id = $1 AND d.status = 'indexed'`,
      [agent.id],
    );
    const documentIds = kbRes.rows.map((r) => r.document_id);

    const started = Date.now();
    const aiResponse = await fetch(`${env.AI_SERVICE_URL}/internal/chat`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Service-Token": env.AI_SERVICE_TOKEN,
      },
      body: JSON.stringify({
        workspaceId: agent.workspace_id,
        question: body.question,
        agentMode: true,
        systemPrompt: agent.system_prompt,
        toneStyle: agent.tone_style,
        documentIds,
        history: body.history,
      }),
    });

    if (!aiResponse.ok) {
      throw new AppError(502, "AI_SERVICE_ERROR", "Agent failed to respond");
    }

    const data = (await aiResponse.json()) as {
      answer: string;
      sources?: Array<{ documentName: string; page: number; citationOrder: number }>;
    };

    res.json({
      answer: data.answer,
      sources: data.sources ?? [],
      latencyMs: Date.now() - started,
      indexedDocCount: documentIds.length,
    });
  } catch (err) {
    next(err);
  }
});

/**
 * DELETE /agents/:id/knowledge/:documentId
 * Removes a document from the agent's knowledge base without deleting Document Workspace originals.
 */
agentsRouter.delete("/agents/:id/knowledge/:documentId", async (req: Request, res: Response, next) => {
  try {
    await requireAgentAccess(String(req.params.id), req.user!.id, true);
    await query(
      `DELETE FROM agent_knowledge_sources WHERE agent_id = $1 AND document_id = $2`,
      [req.params.id, req.params.documentId],
    );
    res.status(204).send();
  } catch (err) {
    next(err);
  }
});

/**
 * POST /agents/:id/api-key
 * Generates/rotates a per-agent REST API key (returns plaintext once; stores SHA-256 hash).
 */
agentsRouter.post("/agents/:id/api-key", async (req: Request, res: Response, next) => {
  try {
    await requireAgentAccess(String(req.params.id), req.user!.id, true);
    const rawKey = `dm_live_${crypto.randomBytes(24).toString("hex")}`;
    const keyHash = crypto.createHash("sha256").update(rawKey).digest("hex");

    await query(
      `UPDATE agents SET api_key_hash = $1, updated_at = NOW() WHERE id = $2`,
      [keyHash, req.params.id],
    );
    res.json({ apiKey: rawKey });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /agents/:id/analytics
 */
agentsRouter.get("/agents/:id/analytics", async (req: Request, res: Response, next) => {
  try {
    await requireAgentAccess(String(req.params.id), req.user!.id);

    const statsRes = await query<{
      total_conversations: string;
      total_messages: string;
      avg_latency_ms: string | null;
    }>(
      `SELECT
         COUNT(DISTINCT c.id) AS total_conversations,
         COUNT(m.id) AS total_messages,
         ROUND(AVG(m.latency_ms)) AS avg_latency_ms
       FROM agent_conversations c
       LEFT JOIN agent_messages m ON m.agent_conversation_id = c.id
       WHERE c.agent_id = $1`,
      [req.params.id],
    );

    const channelsRes = await query<{ channel: string; count: string }>(
      `SELECT channel, COUNT(*) AS count
       FROM agent_conversations
       WHERE agent_id = $1
       GROUP BY channel`,
      [req.params.id],
    );

    const recentRes = await query(
      `SELECT c.id, c.channel, c.created_at,
              (SELECT content FROM agent_messages WHERE agent_conversation_id = c.id AND role = 'user' ORDER BY created_at ASC LIMIT 1) AS first_question,
              (SELECT COUNT(*) FROM agent_messages WHERE agent_conversation_id = c.id) AS message_count
       FROM agent_conversations c
       WHERE c.agent_id = $1
       ORDER BY c.created_at DESC
       LIMIT 15`,
      [req.params.id],
    );

    const s = statsRes.rows[0];
    res.json({
      analytics: {
        totalConversations: Number(s?.total_conversations ?? 0),
        totalMessages: Number(s?.total_messages ?? 0),
        avgLatencyMs: Number(s?.avg_latency_ms ?? 0),
        channelBreakdown: channelsRes.rows.map((r) => ({ channel: r.channel, count: Number(r.count) })),
        recentConversations: recentRes.rows,
      },
    });
  } catch (err) {
    next(err);
  }
});
