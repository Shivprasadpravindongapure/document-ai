import { z } from "zod";

export const createWorkspaceSchema = z.object({
  name: z.string().trim().min(2, "Workspace name must be at least 2 characters").max(80),
  workspaceType: z.enum(["document", "agent"]).default("document"),
});

export const inviteMemberSchema = z.object({
  email: z.string().trim().email("Valid email is required").transform((v) => v.toLowerCase()),
  role: z.enum(["admin", "member", "viewer"]).default("member"),
});

export const updateMemberRoleSchema = z.object({
  role: z.enum(["admin", "member", "viewer"]),
});
