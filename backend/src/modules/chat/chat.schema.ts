import { z } from "zod";

export const chatRequestSchema = z.object({
  workspaceId: z.string().uuid(),
  conversationId: z.string().uuid(),
  question: z.string().trim().min(1, "Question cannot be empty").max(4000),
  agentMode: z.boolean().default(true),
  auditMode: z.boolean().default(false),
  documentIds: z.array(z.string().uuid()).optional(),
});
