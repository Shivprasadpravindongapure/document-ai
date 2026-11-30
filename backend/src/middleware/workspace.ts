import { query } from "../config/db.js";
import { AppError } from "./errorHandler.js";

export type WorkspaceRole = "owner" | "admin" | "member" | "viewer";

/**
 * Verifies that `userId` is a member of `workspaceId` and optionally
 * checks that their role is in `allowedRoles`.
 */
export async function assertWorkspaceAccess(
  workspaceId: string,
  userId: string,
  allowedRoles?: WorkspaceRole[],
): Promise<WorkspaceRole> {
  const result = await query<{ role: WorkspaceRole }>(
    `SELECT role FROM workspace_members WHERE workspace_id = $1 AND user_id = $2`,
    [workspaceId, userId],
  );

  if (result.rows.length === 0) {
    throw new AppError(403, "WORKSPACE_FORBIDDEN", "Access to this workspace is denied");
  }

  const role = result.rows[0].role;
  if (allowedRoles && !allowedRoles.includes(role)) {
    throw new AppError(403, "INSUFFICIENT_ROLE", "Insufficient workspace permissions");
  }

  return role;
}
