import { Router, type Request, type Response } from "express";
import { pool, query } from "../../config/db.js";
import { env } from "../../config/env.js";
import { requireAuth } from "../../middleware/auth.js";
import { AppError } from "../../middleware/errorHandler.js";
import { assertWorkspaceAccess } from "../../middleware/workspace.js";
import { chatRequestSchema } from "./chat.schema.js";

interface AiSource {
  documentId: string;
  documentName: string;
  page: number;
  chunkId: string;
  citationOrder: number;
  similarityScore: number;
  excerpt: string;
}

interface AiChatResponse {
  answer: string;
  sources: AiSource[];
  agentSteps: Array<{ tool: string; summary: string }>;
  metadata: {
    retrievedChunks: number;
    model: string;
    latencyMs: number;
  };
}

export const chatRouter = Router();
chatRouter.use(requireAuth);

chatRouter.post("/chat", async (req: Request, res: Response, next) => {
  try {
    const body = chatRequestSchema.parse(req.body);
    await assertWorkspaceAccess(body.workspaceId, req.user!.id);

    const convRes = await query<{ id: string; workspace_id: string }>(
      `SELECT id, workspace_id FROM conversations WHERE id = $1`,
      [body.conversationId],
    );
    if (convRes.rows.length === 0 || convRes.rows[0].workspace_id !== body.workspaceId) {
      throw new AppError(404, "CONVERSATION_NOT_FOUND", "Conversation not found in this workspace");
    }

    if (body.documentIds && body.documentIds.length > 0) {
      const docCheck = await query<{ id: string }>(
        `SELECT id FROM documents WHERE workspace_id = $1 AND id = ANY($2::uuid[])`,
        [body.workspaceId, body.documentIds],
      );
      if (docCheck.rows.length !== body.documentIds.length) {
        throw new AppError(403, "DOCUMENT_FORBIDDEN", "One or more selected documents are not in this workspace");
      }
    }

    const historyRes = await query<{ role: string; content: string }>(
      `SELECT role, content
       FROM messages
       WHERE conversation_id = $1
       ORDER BY created_at DESC
       LIMIT 6`,
      [body.conversationId],
    );
    const recentHistory = historyRes.rows.reverse();

    const aiResponse = await fetch(`${env.AI_SERVICE_URL}/internal/chat`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Service-Token": env.AI_SERVICE_TOKEN,
      },
      body: JSON.stringify({
        workspaceId: body.workspaceId,
        question: body.question,
        agentMode: body.agentMode,
        auditMode: body.auditMode,
        documentIds: body.documentIds,
        history: recentHistory,
      }),
    });

    if (!aiResponse.ok) {
      const errText = await aiResponse.text().catch(() => "");
      console.error("AI service error:", aiResponse.status, errText);
      throw new AppError(502, "AI_SERVICE_ERROR", "Failed to generate response from AI service");
    }

    const aiData = (await aiResponse.json()) as AiChatResponse;

    const client = await pool.connect();
    try {
      await client.query("BEGIN");

      await client.query(
        `INSERT INTO messages (conversation_id, user_id, role, content)
         VALUES ($1, $2, 'user', $3)`,
        [body.conversationId, req.user!.id, body.question],
      );

      const assistantRes = await client.query<{ id: string }>(
        `INSERT INTO messages (conversation_id, user_id, role, content, agent_steps)
         VALUES ($1, NULL, 'assistant', $2, $3::jsonb)
         RETURNING id`,
        [body.conversationId, aiData.answer, JSON.stringify(aiData.agentSteps ?? [])],
      );
      const assistantMessageId = assistantRes.rows[0].id;

      // Verify cited chunkIds actually belong to this workspace before persisting
      const citedIds = aiData.sources.map((s) => s.chunkId);
      let validChunkSet = new Set<string>();
      if (citedIds.length > 0) {
        const validChunksRes = await client.query<{ id: string }>(
          `SELECT id FROM document_chunks WHERE workspace_id = $1 AND id = ANY($2::uuid[])`,
          [body.workspaceId, citedIds],
        );
        validChunkSet = new Set(validChunksRes.rows.map((r) => r.id));
      }

      const verifiedSources = aiData.sources.filter((s) => validChunkSet.has(s.chunkId));
      for (const src of verifiedSources) {
        await client.query(
          `INSERT INTO message_sources (message_id, chunk_id, similarity_score, citation_order)
           VALUES ($1, $2, $3, $4)
           ON CONFLICT (message_id, chunk_id) DO NOTHING`,
          [assistantMessageId, src.chunkId, src.similarityScore ?? 0, src.citationOrder],
        );
      }

      await client.query(
        `UPDATE conversations SET updated_at = NOW() WHERE id = $1`,
        [body.conversationId],
      );

      await client.query("COMMIT");

      res.json({
        messageId: assistantMessageId,
        answer: aiData.answer,
        sources: verifiedSources,
        agentSteps: aiData.agentSteps ?? [],
        metadata: aiData.metadata,
      });
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  } catch (err) {
    next(err);
  }
});
