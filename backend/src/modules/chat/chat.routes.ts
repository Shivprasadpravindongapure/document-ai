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

async function prepareChatContext(
  body: ReturnType<typeof chatRequestSchema.parse>,
  userId: string,
) {
  await assertWorkspaceAccess(body.workspaceId, userId);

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
      throw new AppError(
        403,
        "DOCUMENT_FORBIDDEN",
        "One or more selected documents are not in this workspace",
      );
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
  return historyRes.rows.reverse();
}

async function persistChatTurn(
  body: ReturnType<typeof chatRequestSchema.parse>,
  userId: string,
  aiData: AiChatResponse,
) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    await client.query(
      `INSERT INTO messages (conversation_id, user_id, role, content)
       VALUES ($1, $2, 'user', $3)`,
      [body.conversationId, userId, body.question],
    );

    const assistantRes = await client.query<{ id: string }>(
      `INSERT INTO messages (conversation_id, user_id, role, content, agent_steps)
       VALUES ($1, NULL, 'assistant', $2, $3::jsonb)
       RETURNING id`,
      [body.conversationId, aiData.answer, JSON.stringify(aiData.agentSteps ?? [])],
    );
    const assistantMessageId = assistantRes.rows[0].id;

    const citedIds = (aiData.sources ?? []).map((s) => s.chunkId);
    let validChunkSet = new Set<string>();
    if (citedIds.length > 0) {
      const validChunksRes = await client.query<{ id: string }>(
        `SELECT id FROM document_chunks WHERE workspace_id = $1 AND id = ANY($2::uuid[])`,
        [body.workspaceId, citedIds],
      );
      validChunkSet = new Set(validChunksRes.rows.map((r: { id: string }) => r.id));
    }

    const verifiedSources = (aiData.sources ?? []).filter((s) => validChunkSet.has(s.chunkId));
    for (const src of verifiedSources) {
      await client.query(
        `INSERT INTO message_sources (message_id, chunk_id, similarity_score, citation_order)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (message_id, chunk_id) DO NOTHING`,
        [assistantMessageId, src.chunkId, src.similarityScore ?? 0, src.citationOrder],
      );
    }

    await client.query(`UPDATE conversations SET updated_at = NOW() WHERE id = $1`, [
      body.conversationId,
    ]);

    await client.query("COMMIT");

    return {
      messageId: assistantMessageId,
      answer: aiData.answer,
      sources: verifiedSources,
      agentSteps: aiData.agentSteps ?? [],
      metadata: aiData.metadata,
    };
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

chatRouter.post("/chat", async (req: Request, res: Response, next) => {
  try {
    const body = chatRequestSchema.parse(req.body);
    const recentHistory = await prepareChatContext(body, req.user!.id);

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
    const saved = await persistChatTurn(body, req.user!.id, aiData);
    res.json(saved);
  } catch (err) {
    next(err);
  }
});

chatRouter.post("/chat/stream", async (req: Request, res: Response, next) => {
  try {
    const body = chatRequestSchema.parse(req.body);
    const recentHistory = await prepareChatContext(body, req.user!.id);

    const aiResponse = await fetch(`${env.AI_SERVICE_URL}/internal/chat/stream`, {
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

    if (!aiResponse.ok || !aiResponse.body) {
      throw new AppError(502, "AI_SERVICE_ERROR", "Failed to stream response from AI service");
    }

    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("Connection", "keep-alive");
    res.flushHeaders();

    const reader = aiResponse.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      const frames = buffer.split("\n\n");
      buffer = frames.pop() ?? "";

      for (const frame of frames) {
        if (!frame.trim()) continue;
        const lines = frame.split("\n");
        let eventName = "message";
        let dataLine = "";
        for (const line of lines) {
          if (line.startsWith("event: ")) eventName = line.slice(7).trim();
          if (line.startsWith("data: ")) dataLine = line.slice(6);
        }

        if (eventName === "done" && dataLine) {
          const aiData = JSON.parse(dataLine) as AiChatResponse;
          const saved = await persistChatTurn(body, req.user!.id, aiData);
          res.write(`event: done\ndata: ${JSON.stringify(saved)}\n\n`);
        } else {
          res.write(`${frame}\n\n`);
        }
      }
    }

    res.end();
  } catch (err) {
    if (!res.headersSent) {
      next(err);
    } else {
      res.write(`event: error\ndata: ${JSON.stringify({ message: "Streaming failed" })}\n\n`);
      res.end();
    }
  }
});
