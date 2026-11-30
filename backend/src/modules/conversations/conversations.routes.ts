import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { query } from "../../config/db.js";
import { requireAuth } from "../../middleware/auth.js";
import { AppError } from "../../middleware/errorHandler.js";
import { assertWorkspaceAccess } from "../../middleware/workspace.js";

const createConversationSchema = z.object({
  workspaceId: z.string().uuid(),
  title: z.string().trim().min(1).max(120).optional(),
});

export const conversationsRouter = Router();
conversationsRouter.use(requireAuth);

conversationsRouter.post("/conversations", async (req: Request, res: Response, next) => {
  try {
    const body = createConversationSchema.parse(req.body);
    await assertWorkspaceAccess(body.workspaceId, req.user!.id);

    const result = await query(
      `INSERT INTO conversations (workspace_id, user_id, title)
       VALUES ($1, $2, $3)
       RETURNING id, workspace_id, user_id, title, created_at`,
      [body.workspaceId, req.user!.id, body.title ?? "New Research Chat"],
    );

    res.status(201).json({ conversation: result.rows[0] });
  } catch (err) {
    next(err);
  }
});

conversationsRouter.get("/conversations", async (req: Request, res: Response, next) => {
  try {
    const workspaceId = String(req.query.workspaceId || "");
    if (!workspaceId) {
      throw new AppError(400, "MISSING_WORKSPACE_ID", "workspaceId query parameter is required");
    }
    await assertWorkspaceAccess(workspaceId, req.user!.id);

    const result = await query(
      `SELECT id, workspace_id, user_id, title, created_at, updated_at
       FROM conversations
       WHERE workspace_id = $1
       ORDER BY updated_at DESC`,
      [workspaceId],
    );

    res.json({ conversations: result.rows });
  } catch (err) {
    next(err);
  }
});

conversationsRouter.get(
  "/conversations/:id/messages",
  async (req: Request, res: Response, next) => {
    try {
      const convRes = await query<{ id: string; workspace_id: string }>(
        `SELECT id, workspace_id FROM conversations WHERE id = $1`,
        [req.params.id],
      );
      if (convRes.rows.length === 0) {
        throw new AppError(404, "CONVERSATION_NOT_FOUND", "Conversation not found");
      }

      await assertWorkspaceAccess(convRes.rows[0].workspace_id, req.user!.id);

      const messagesRes = await query<{
        id: string;
        role: string;
        content: string;
        agent_steps: unknown;
        created_at: string;
      }>(
        `SELECT id, role, content, agent_steps, created_at
         FROM messages
         WHERE conversation_id = $1
         ORDER BY created_at ASC`,
        [req.params.id],
      );

      const sourcesRes = await query<{
        message_id: string;
        chunk_id: string;
        similarity_score: number;
        citation_order: number;
        document_id: string;
        document_name: string;
        page_number: number;
        excerpt: string;
      }>(
        `SELECT ms.message_id, ms.chunk_id, ms.similarity_score, ms.citation_order,
                dc.document_id, d.filename AS document_name, dc.page_number,
                LEFT(dc.content, 300) AS excerpt
         FROM message_sources ms
         INNER JOIN messages m ON m.id = ms.message_id
         INNER JOIN document_chunks dc ON dc.id = ms.chunk_id
         INNER JOIN documents d ON d.id = dc.document_id
         WHERE m.conversation_id = $1
         ORDER BY ms.citation_order ASC`,
        [req.params.id],
      );

      const sourcesByMsg = new Map<string, typeof sourcesRes.rows>();
      for (const row of sourcesRes.rows) {
        const list = sourcesByMsg.get(row.message_id) ?? [];
        list.push(row);
        sourcesByMsg.set(row.message_id, list);
      }

      const messages = messagesRes.rows.map((m) => ({
        ...m,
        sources: sourcesByMsg.get(m.id) ?? [],
      }));

      res.json({ messages });
    } catch (err) {
      next(err);
    }
  },
);
