import { useEffect, useState, type FormEvent } from "react";
import { Trash2, UserPlus, X } from "lucide-react";
import { api } from "../../services/api";
import type { WorkspaceMember } from "../../types/api";

interface WorkspaceMembersModalProps {
  workspaceId: string;
  workspaceName: string;
  myRole: string;
  onClose: () => void;
}

export function WorkspaceMembersModal({
  workspaceId,
  workspaceName,
  myRole,
  onClose,
}: WorkspaceMembersModalProps) {
  const [members, setMembers] = useState<WorkspaceMember[]>([]);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<"admin" | "member" | "viewer">("member");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const canManage = myRole === "owner" || myRole === "admin";

  async function load() {
    const res = await api.listWorkspaceMembers(workspaceId);
    setMembers(res.members);
  }

  useEffect(() => {
    load().catch((err) => setError(err instanceof Error ? err.message : "Failed to load members"));
  }, [workspaceId]);

  async function handleInvite(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await api.inviteWorkspaceMember(workspaceId, email, role);
      setMembers((prev) => [...prev, res.member]);
      setEmail("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Invite failed");
    } finally {
      setLoading(false);
    }
  }

  async function handleRoleChange(userId: string, newRole: "admin" | "member" | "viewer") {
    setError(null);
    try {
      await api.updateWorkspaceMemberRole(workspaceId, userId, newRole);
      setMembers((prev) => prev.map((m) => (m.user_id === userId ? { ...m, role: newRole } : m)));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update role");
    }
  }

  async function handleRemove(userId: string) {
    setError(null);
    try {
      await api.removeWorkspaceMember(workspaceId, userId);
      setMembers((prev) => prev.filter((m) => m.user_id !== userId));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to remove member");
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-stone-900/40 p-4">
      <div className="w-full max-w-lg rounded-xl border border-stone-200 bg-white p-6 shadow-lg">
        <div className="flex items-center justify-between border-b border-stone-200 pb-3">
          <div>
            <h3 className="text-sm font-semibold text-stone-900">Workspace Members</h3>
            <p className="text-xs text-stone-500">
              {workspaceName} • Your role: <span className="font-medium">{myRole}</span>
            </p>
          </div>
          <button
            onClick={onClose}
            className="rounded p-1 text-stone-400 hover:bg-stone-100 hover:text-stone-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {canManage && (
          <form onSubmit={handleInvite} className="mt-4 flex gap-2">
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="Collaborator's registered email..."
              className="flex-1 rounded-md border border-stone-300 px-3 py-1.5 text-xs focus:border-stone-900 focus:outline-none"
            />
            <select
              value={role}
              onChange={(e) => setRole(e.target.value as "admin" | "member" | "viewer")}
              className="rounded-md border border-stone-300 px-2 py-1.5 text-xs focus:border-stone-900 focus:outline-none"
            >
              <option value="admin">Admin</option>
              <option value="member">Member</option>
              <option value="viewer">Viewer</option>
            </select>
            <button
              type="submit"
              disabled={loading}
              className="inline-flex items-center gap-1 rounded-md bg-stone-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-stone-800 disabled:opacity-50"
            >
              <UserPlus className="h-3.5 w-3.5" /> Invite
            </button>
          </form>
        )}

        {error && (
          <div className="mt-3 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
            {error}
          </div>
        )}

        <div className="mt-4 max-h-64 divide-y divide-stone-100 overflow-y-auto">
          {members.map((m) => (
            <div key={m.user_id} className="flex items-center justify-between py-2.5 text-xs">
              <div>
                <p className="font-medium text-stone-900">{m.name}</p>
                <p className="text-[11px] text-stone-500">{m.email}</p>
              </div>
              <div className="flex items-center gap-2">
                {m.role === "owner" || !canManage ? (
                  <span className="rounded bg-stone-100 px-2 py-0.5 text-[11px] font-medium text-stone-700">
                    {m.role}
                  </span>
                ) : (
                  <>
                    <select
                      value={m.role}
                      onChange={(e) =>
                        handleRoleChange(m.user_id, e.target.value as "admin" | "member" | "viewer")
                      }
                      className="rounded border border-stone-300 px-2 py-0.5 text-[11px]"
                    >
                      <option value="admin">admin</option>
                      <option value="member">member</option>
                      <option value="viewer">viewer</option>
                    </select>
                    <button
                      onClick={() => handleRemove(m.user_id)}
                      className="rounded p-1 text-stone-400 hover:bg-stone-100 hover:text-red-700"
                      title="Remove member"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
