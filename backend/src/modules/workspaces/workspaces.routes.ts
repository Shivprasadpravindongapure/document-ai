import { Router, type Request, type Response } from "express";
import { pool, query } from "../../config/db.js";
import { requireAuth } from "../../middleware/auth.js";
import { createWorkspaceSchema } from "./workspaces.schema.js";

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
