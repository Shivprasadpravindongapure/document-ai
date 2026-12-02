import bcrypt from "bcryptjs";
import { Router, type Request, type Response } from "express";
import { pool, query } from "../../config/db.js";
import { env } from "../../config/env.js";
import { requireAuth, signAccessToken } from "../../middleware/auth.js";
import { AppError } from "../../middleware/errorHandler.js";
import { loginSchema, registerSchema } from "./auth.schema.js";

export const authRouter = Router();

authRouter.post("/auth/register", async (req: Request, res: Response, next) => {
  try {
    const body = registerSchema.parse(req.body);
    if (body.email === env.ADMIN_EMAIL) {
      throw new AppError(409, "EMAIL_EXISTS", "Email is already registered");
    }
    const existing = await query<{ id: string }>(
      `SELECT id FROM users WHERE email = $1`,
      [body.email],
    );
    if (existing.rows.length > 0) {
      throw new AppError(409, "EMAIL_EXISTS", "An account with this email already exists");
    }

    const passwordHash = await bcrypt.hash(body.password, 12);
    const client = await pool.connect();

    try {
      await client.query("BEGIN");
      const userRes = await client.query<{
        id: string;
        name: string;
        email: string;
        created_at: string;
      }>(
        `INSERT INTO users (name, email, password_hash)
         VALUES ($1, $2, $3)
         RETURNING id, name, email, created_at`,
        [body.name, body.email, passwordHash],
      );
      const user = userRes.rows[0];

      const wsRes = await client.query<{ id: string; name: string; workspace_type: string }>(
        `INSERT INTO workspaces (name, owner_id, workspace_type)
         VALUES ($1, $2, 'document')
         RETURNING id, name, workspace_type`,
        ["Document Research", user.id],
      );
      const workspace = wsRes.rows[0];

      const agentWsRes = await client.query<{ id: string; name: string; workspace_type: string }>(
        `INSERT INTO workspaces (name, owner_id, workspace_type)
         VALUES ($1, $2, 'agent')
         RETURNING id, name, workspace_type`,
        ["Agent Studio", user.id],
      );
      const agentWorkspace = agentWsRes.rows[0];

      await client.query(
        `INSERT INTO workspace_members (workspace_id, user_id, role)
         VALUES ($1, $2, 'owner'), ($3, $2, 'owner')`,
        [workspace.id, user.id, agentWorkspace.id],
      );

      await client.query("COMMIT");

      const token = signAccessToken({ id: user.id, email: user.email, name: user.name });
      res.status(201).json({
        user,
        defaultWorkspace: workspace,
        accessToken: token,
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

authRouter.post("/auth/login", async (req: Request, res: Response, next) => {
  try {
    const body = loginSchema.parse(req.body);

    if (body.email === env.ADMIN_EMAIL && body.password === env.ADMIN_PASSWORD) {
      const adminUser = {
        id: "admin",
        name: "Platform Admin",
        email: env.ADMIN_EMAIL,
        role: "admin" as const,
      };
      const token = signAccessToken(adminUser);
      res.json({ user: adminUser, accessToken: token });
      return;
    }

    const result = await query<{
      id: string;
      name: string;
      email: string;
      password_hash: string;
    }>(
      `SELECT id, name, email, password_hash FROM users WHERE email = $1`,
      [body.email],
    );

    if (result.rows.length === 0) {
      throw new AppError(401, "INVALID_CREDENTIALS", "Invalid email or password");
    }

    const user = result.rows[0];
    const valid = await bcrypt.compare(body.password, user.password_hash);
    if (!valid) {
      throw new AppError(401, "INVALID_CREDENTIALS", "Invalid email or password");
    }

    const token = signAccessToken({ id: user.id, email: user.email, name: user.name });
    res.json({
      user: { id: user.id, name: user.name, email: user.email },
      accessToken: token,
    });
  } catch (err) {
    next(err);
  }
});

authRouter.get("/me", requireAuth, async (req: Request, res: Response, next) => {
  try {
    if (req.user!.role === "admin") {
      res.json({
        user: {
          id: "admin",
          name: "Platform Admin",
          email: req.user!.email,
          role: "admin",
        },
      });
      return;
    }

    const result = await query<{
      id: string;
      name: string;
      email: string;
      created_at: string;
    }>(
      `SELECT id, name, email, created_at FROM users WHERE id = $1`,
      [req.user!.id],
    );
    if (result.rows.length === 0) {
      throw new AppError(404, "USER_NOT_FOUND", "User not found");
    }
    res.json({ user: result.rows[0] });
  } catch (err) {
    next(err);
  }
});
