import cors from "cors";
import express from "express";
import rateLimit from "express-rate-limit";
import helmet from "helmet";
import { query } from "./config/db.js";
import { env } from "./config/env.js";
import { errorHandler } from "./middleware/errorHandler.js";
import { requestIdMiddleware } from "./middleware/requestId.js";
import { agentsRouter } from "./modules/agents/agents.routes.js";
import { adminRouter } from "./modules/admin/admin.routes.js";
import { publicAgentsRouter } from "./modules/agents/publicAgents.routes.js";
import { authRouter } from "./modules/auth/auth.routes.js";
import { chatRouter } from "./modules/chat/chat.routes.js";
import { conversationsRouter } from "./modules/conversations/conversations.routes.js";
import { documentsRouter } from "./modules/documents/documents.routes.js";
import { workspacesRouter } from "./modules/workspaces/workspaces.routes.js";

export function createApp() {
  const app = express();

  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: "cross-origin" },
    }),
  );

  // Public widget/embed endpoints allow any origin; authenticated API restricts to FRONTEND_ORIGIN
  app.use("/api/v1/public", cors());
  app.use("/api/v1/widget.js", cors());
  app.use(
    cors({
      origin: env.FRONTEND_ORIGIN,
      credentials: true,
    }),
  );

  app.use(express.json({ limit: "2mb" }));
  app.use(express.urlencoded({ extended: false }));
  app.use(requestIdMiddleware);

  const apiLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 120,
    standardHeaders: true,
    legacyHeaders: false,
  });
  app.use("/api/v1", apiLimiter);

  app.get("/api/v1/health", async (_req, res) => {
    try {
      await query("SELECT 1");
      res.json({ status: "ok", database: "connected" });
    } catch {
      res.status(503).json({ status: "degraded", database: "disconnected" });
    }
  });

  app.use("/api/v1", publicAgentsRouter);
  app.use("/api/v1", authRouter);
  app.use("/api/v1", workspacesRouter);
  app.use("/api/v1", documentsRouter);
  app.use("/api/v1", conversationsRouter);
  app.use("/api/v1", chatRouter);
  app.use("/api/v1", agentsRouter);
  app.use("/api/v1", adminRouter);

  app.use(errorHandler);
  return app;
}
