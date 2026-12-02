import { Router, type Request, type Response } from "express";
import { query } from "../../config/db.js";
import { requireAdmin, requireAuth } from "../../middleware/auth.js";
import { AppError } from "../../middleware/errorHandler.js";

export const adminRouter = Router();
adminRouter.use(requireAuth, requireAdmin);

/**
 * GET /admin/overview
 * Platform-wide monitoring: KPIs, active users, incoming documents, agents, and event logs.
 */
adminRouter.get("/admin/overview", async (_req: Request, res: Response, next) => {
  try {
    const [kpiRes, usersRes, docsRes, agentsRes, eventsRes] = await Promise.all([
      query<{
        total_users: string;
        total_workspaces: string;
        document_workspaces: string;
        agent_workspaces: string;
        total_documents: string;
        indexed_documents: string;
        active_jobs: string;
        failed_documents: string;
        total_agents: string;
        total_agent_conversations: string;
        total_agent_messages: string;
        total_doc_conversations: string;
      }>(`
        SELECT
          (SELECT COUNT(*) FROM users) AS total_users,
          (SELECT COUNT(*) FROM workspaces) AS total_workspaces,
          (SELECT COUNT(*) FROM workspaces WHERE workspace_type = 'document') AS document_workspaces,
          (SELECT COUNT(*) FROM workspaces WHERE workspace_type = 'agent') AS agent_workspaces,
          (SELECT COUNT(*) FROM documents) AS total_documents,
          (SELECT COUNT(*) FROM documents WHERE status = 'indexed') AS indexed_documents,
          (SELECT COUNT(*) FROM documents WHERE status IN ('queued', 'processing', 'pending_upload')) AS active_jobs,
          (SELECT COUNT(*) FROM documents WHERE status = 'failed') AS failed_documents,
          (SELECT COUNT(*) FROM agents) AS total_agents,
          (SELECT COUNT(*) FROM agent_conversations) AS total_agent_conversations,
          (SELECT COUNT(*) FROM agent_messages) AS total_agent_messages,
          (SELECT COUNT(*) FROM conversations) AS total_doc_conversations
      `),
      query(`
        SELECT
          u.id,
          u.name,
          u.email,
          u.created_at,
          (SELECT COUNT(*) FROM workspace_members wm JOIN workspaces w ON w.id = wm.workspace_id WHERE wm.user_id = u.id AND w.workspace_type = 'document') AS document_workspace_count,
          (SELECT COUNT(*) FROM workspace_members wm JOIN workspaces w ON w.id = wm.workspace_id WHERE wm.user_id = u.id AND w.workspace_type = 'agent') AS agent_workspace_count,
          (SELECT COUNT(*) FROM documents d WHERE d.uploaded_by = u.id) AS document_count,
          (SELECT COUNT(*) FROM agents a WHERE a.owner_id = u.id) AS agent_count,
          (SELECT COUNT(*) FROM conversations c WHERE c.user_id = u.id) AS conversation_count,
          GREATEST(
            u.created_at,
            COALESCE((SELECT MAX(d.created_at) FROM documents d WHERE d.uploaded_by = u.id), u.created_at),
            COALESCE((SELECT MAX(c.updated_at) FROM conversations c WHERE c.user_id = u.id), u.created_at),
            COALESCE((SELECT MAX(a.updated_at) FROM agents a WHERE a.owner_id = u.id), u.created_at)
          ) AS last_active_at
        FROM users u
        ORDER BY last_active_at DESC
        LIMIT 100
      `),
      query(`
        SELECT
          d.id,
          d.filename,
          d.file_extension,
          d.file_size,
          d.status,
          d.page_count,
          d.error_message,
          d.created_at,
          d.updated_at,
          w.name AS workspace_name,
          w.workspace_type,
          u.name AS user_name,
          u.email AS user_email,
          COALESCE(pj.progress_percent, 0) AS progress_percent
        FROM documents d
        JOIN workspaces w ON w.id = d.workspace_id
        LEFT JOIN users u ON u.id = d.uploaded_by
        LEFT JOIN LATERAL (
          SELECT progress_percent FROM processing_jobs WHERE document_id = d.id ORDER BY created_at DESC LIMIT 1
        ) pj ON TRUE
        ORDER BY d.created_at DESC
        LIMIT 60
      `),
      query(`
        SELECT
          a.id,
          a.name,
          a.is_public,
          a.tone_style,
          a.created_at,
          a.updated_at,
          u.name AS owner_name,
          u.email AS owner_email,
          w.name AS workspace_name,
          (SELECT COUNT(*) FROM agent_knowledge_sources aks WHERE aks.agent_id = a.id) AS knowledge_count,
          (SELECT COUNT(*) FROM agent_conversations ac WHERE ac.agent_id = a.id) AS conversation_count,
          (SELECT COUNT(*) FROM agent_messages am JOIN agent_conversations ac ON ac.id = am.agent_conversation_id WHERE ac.agent_id = a.id) AS message_count
        FROM agents a
        JOIN users u ON u.id = a.owner_id
        JOIN workspaces w ON w.id = a.workspace_id
        ORDER BY a.updated_at DESC
        LIMIT 60
      `),
      query(`
        SELECT * FROM (
          SELECT
            'user_registered' AS event_type,
            u.name || ' (' || u.email || ') registered' AS summary,
            u.email AS actor,
            'info' AS level,
            u.created_at AS created_at
          FROM users u

          UNION ALL

          SELECT
            'document_' || d.status AS event_type,
            d.filename || ' [' || w.workspace_type || ': ' || w.name || '] — ' || d.status ||
              CASE WHEN d.error_message IS NOT NULL THEN ' (' || d.error_message || ')' ELSE '' END AS summary,
            COALESCE(u.email, 'system') AS actor,
            CASE WHEN d.status = 'failed' THEN 'error' WHEN d.status = 'indexed' THEN 'success' ELSE 'info' END AS level,
            d.updated_at AS created_at
          FROM documents d
          JOIN workspaces w ON w.id = d.workspace_id
          LEFT JOIN users u ON u.id = d.uploaded_by

          UNION ALL

          SELECT
            'agent_chat' AS event_type,
            'Agent "' || a.name || '" [' || ac.channel || ']: ' || LEFT(am.content, 90) AS summary,
            COALESCE(u.email, 'public') AS actor,
            'info' AS level,
            am.created_at AS created_at
          FROM agent_messages am
          JOIN agent_conversations ac ON ac.id = am.agent_conversation_id
          JOIN agents a ON a.id = ac.agent_id
          LEFT JOIN users u ON u.id = a.owner_id
          WHERE am.role = 'user'

          UNION ALL

          SELECT
            'workspace_chat' AS event_type,
            'Research Chat "' || c.title || '" in ' || w.name AS summary,
            u.email AS actor,
            'info' AS level,
            c.updated_at AS created_at
          FROM conversations c
          JOIN workspaces w ON w.id = c.workspace_id
          JOIN users u ON u.id = c.user_id
        ) events
        ORDER BY created_at DESC
        LIMIT 80
      `),
    ]);

    const k = kpiRes.rows[0];
    res.json({
      kpis: {
        totalUsers: Number(k?.total_users ?? 0),
        totalWorkspaces: Number(k?.total_workspaces ?? 0),
        documentWorkspaces: Number(k?.document_workspaces ?? 0),
        agentWorkspaces: Number(k?.agent_workspaces ?? 0),
        totalDocuments: Number(k?.total_documents ?? 0),
        indexedDocuments: Number(k?.indexed_documents ?? 0),
        activeJobs: Number(k?.active_jobs ?? 0),
        failedDocuments: Number(k?.failed_documents ?? 0),
        totalAgents: Number(k?.total_agents ?? 0),
        totalAgentConversations: Number(k?.total_agent_conversations ?? 0),
        totalAgentMessages: Number(k?.total_agent_messages ?? 0),
        totalDocConversations: Number(k?.total_doc_conversations ?? 0),
      },
      users: usersRes.rows,
      incomingDocuments: docsRes.rows,
      agents: agentsRes.rows,
      events: eventsRes.rows,
    });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /admin/users/:userId/details
 * Detailed per-user monitor: Document Workspaces, Documents, Agents, and Conversations.
 */
adminRouter.get("/admin/users/:userId/details", async (req: Request, res: Response, next) => {
  try {
    const userId = String(req.params.userId);
    const userRes = await query<{ id: string; name: string; email: string; created_at: string }>(
      `SELECT id, name, email, created_at FROM users WHERE id = $1`,
      [userId],
    );
    if (userRes.rows.length === 0) {
      throw new AppError(404, "USER_NOT_FOUND", "User not found");
    }

    const [workspacesRes, docsRes, agentsRes, convsRes] = await Promise.all([
      query(
        `SELECT w.id, w.name, w.workspace_type, wm.role, w.created_at
         FROM workspaces w
         JOIN workspace_members wm ON wm.workspace_id = w.id
         WHERE wm.user_id = $1
         ORDER BY w.created_at DESC`,
        [userId],
      ),
      query(
        `SELECT d.id, d.filename, d.status, d.file_size, d.page_count, d.error_message, d.created_at,
                w.name AS workspace_name, w.workspace_type
         FROM documents d
         JOIN workspaces w ON w.id = d.workspace_id
         WHERE d.uploaded_by = $1
         ORDER BY d.created_at DESC
         LIMIT 50`,
        [userId],
      ),
      query(
        `SELECT a.id, a.name, a.description, a.is_public, a.tone_style, a.created_at,
                (SELECT COUNT(*) FROM agent_knowledge_sources aks WHERE aks.agent_id = a.id) AS knowledge_count,
                (SELECT COUNT(*) FROM agent_conversations ac WHERE ac.agent_id = a.id) AS conversation_count
         FROM agents a
         WHERE a.owner_id = $1
         ORDER BY a.created_at DESC`,
        [userId],
      ),
      query(
        `SELECT c.id, c.title, w.name AS workspace_name, c.updated_at,
                (SELECT COUNT(*) FROM messages m WHERE m.conversation_id = c.id) AS message_count
         FROM conversations c
         JOIN workspaces w ON w.id = c.workspace_id
         WHERE c.user_id = $1
         ORDER BY c.updated_at DESC
         LIMIT 25`,
        [userId],
      ),
    ]);

    res.json({
      user: userRes.rows[0],
      workspaces: workspacesRes.rows,
      documents: docsRes.rows,
      agents: agentsRes.rows,
      conversations: convsRes.rows,
    });
  } catch (err) {
    next(err);
  }
});
