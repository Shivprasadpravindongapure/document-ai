import { Router, type Request, type Response } from "express";
import { pool, query } from "../../config/db.js";
import { requireAuth } from "../../middleware/auth.js";
import { AppError } from "../../middleware/errorHandler.js";
import { assertWorkspaceAccess } from "../../middleware/workspace.js";
import {
  createWorkspaceSchema,
  inviteMemberSchema,
  updateMemberRoleSchema,
} from "./workspaces.schema.js";

export const workspacesRouter = Router();
workspacesRouter.use(requireAuth);

workspacesRouter.post("/workspaces", async (req: Request, res: Response, next) => {
  try {
    const body = createWorkspaceSchema.parse(req.body);
    const client = await pool.connect();

    try {
      await client.query("BEGIN");
      const wsRes = await client.query<{
        id: string;
        name: string;
        owner_id: string;
        workspace_type: string;
        created_at: string;
      }>(
        `INSERT INTO workspaces (name, owner_id, workspace_type)
         VALUES ($1, $2, $3)
         RETURNING id, name, owner_id, workspace_type, created_at`,
        [body.name, req.user!.id, body.workspaceType],
      );
      const workspace = wsRes.rows[0];

      await client.query(
        `INSERT INTO workspace_members (workspace_id, user_id, role)
         VALUES ($1, $2, 'owner')`,
        [workspace.id, req.user!.id],
      );
      await client.query("COMMIT");

      res.status(201).json({ workspace: { ...workspace, role: "owner" } });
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

workspacesRouter.get("/workspaces", async (req: Request, res: Response, next) => {
  try {
    const result = await query<{
      id: string;
      name: string;
      owner_id: string;
      workspace_type: string;
      role: string;
      created_at: string;
    }>(
      `SELECT w.id, w.name, w.owner_id, w.workspace_type, wm.role, w.created_at
       FROM workspaces w
       INNER JOIN workspace_members wm ON wm.workspace_id = w.id
       WHERE wm.user_id = $1
       ORDER BY w.created_at ASC`,
      [req.user!.id],
    );
    res.json({ workspaces: result.rows });
  } catch (err) {
    next(err);
  }
});

workspacesRouter.get("/workspaces/:id/members", async (req: Request, res: Response, next) => {
  try {
    const workspaceId = String(req.params.id);
    await assertWorkspaceAccess(workspaceId, req.user!.id);

    const result = await query(
      `SELECT wm.user_id, u.name, u.email, wm.role, wm.joined_at
       FROM workspace_members wm
       INNER JOIN users u ON u.id = wm.user_id
       WHERE wm.workspace_id = $1
       ORDER BY wm.joined_at ASC`,
      [workspaceId],
    );
    res.json({ members: result.rows });
  } catch (err) {
    next(err);
  }
});

workspacesRouter.post("/workspaces/:id/members", async (req: Request, res: Response, next) => {
  try {
    const workspaceId = String(req.params.id);
    await assertWorkspaceAccess(workspaceId, req.user!.id, ["owner", "admin"]);

    const body = inviteMemberSchema.parse(req.body);
    const userRes = await query<{ id: string; name: string; email: string }>(
      `SELECT id, name, email FROM users WHERE email = $1`,
      [body.email],
    );
    if (userRes.rows.length === 0) {
      throw new AppError(404, "USER_NOT_FOUND", `No registered user found with email ${body.email}`);
    }
    const targetUser = userRes.rows[0];

    const existing = await query(
      `SELECT 1 FROM workspace_members WHERE workspace_id = $1 AND user_id = $2`,
      [workspaceId, targetUser.id],
    );
    if (existing.rows.length > 0) {
      throw new AppError(409, "ALREADY_MEMBER", "User is already a member of this workspace");
    }

    const insertRes = await query<{ joined_at: string }>(
      `INSERT INTO workspace_members (workspace_id, user_id, role)
       VALUES ($1, $2, $3)
       RETURNING joined_at`,
      [workspaceId, targetUser.id, body.role],
    );

    res.status(201).json({
      member: {
        user_id: targetUser.id,
        name: targetUser.name,
        email: targetUser.email,
        role: body.role,
        joined_at: insertRes.rows[0].joined_at,
      },
    });
  } catch (err) {
    next(err);
  }
});

workspacesRouter.patch(
  "/workspaces/:id/members/:userId",
  async (req: Request, res: Response, next) => {
    try {
      const workspaceId = String(req.params.id);
      const targetUserId = String(req.params.userId);
      await assertWorkspaceAccess(workspaceId, req.user!.id, ["owner", "admin"]);

      const body = updateMemberRoleSchema.parse(req.body);
      const wsRes = await query<{ owner_id: string }>(
        `SELECT owner_id FROM workspaces WHERE id = $1`,
        [workspaceId],
      );
      if (wsRes.rows[0]?.owner_id === targetUserId) {
        throw new AppError(400, "CANNOT_MODIFY_OWNER", "Cannot change the workspace owner's role");
      }

      const upd = await query(
        `UPDATE workspace_members SET role = $1
         WHERE workspace_id = $2 AND user_id = $3
         RETURNING user_id, role, joined_at`,
        [body.role, workspaceId, targetUserId],
      );
      if (upd.rows.length === 0) {
        throw new AppError(404, "MEMBER_NOT_FOUND", "Workspace member not found");
      }
      res.json({ member: upd.rows[0] });
    } catch (err) {
      next(err);
    }
  },
);

workspacesRouter.delete(
  "/workspaces/:id/members/:userId",
  async (req: Request, res: Response, next) => {
    try {
      const workspaceId = String(req.params.id);
      const targetUserId = String(req.params.userId);

      if (targetUserId === req.user!.id) {
        await assertWorkspaceAccess(workspaceId, req.user!.id);
      } else {
        await assertWorkspaceAccess(workspaceId, req.user!.id, ["owner", "admin"]);
      }

      const wsRes = await query<{ owner_id: string }>(
        `SELECT owner_id FROM workspaces WHERE id = $1`,
        [workspaceId],
      );
      if (wsRes.rows[0]?.owner_id === targetUserId) {
        throw new AppError(400, "CANNOT_REMOVE_OWNER", "Cannot remove the workspace owner");
      }

      await query(`DELETE FROM workspace_members WHERE workspace_id = $1 AND user_id = $2`, [
        workspaceId,
        targetUserId,
      ]);
      res.status(204).send();
    } catch (err) {
      next(err);
    }
  },
);
