import { useEffect, useState } from "react";
import {
  Activity,
  Bot,
  FileText,
  LogOut,
  RefreshCw,
  Shield,
  Users,
  X,
} from "lucide-react";
import { api } from "../../services/api";
import type { AdminOverview, AdminUserDetails, User } from "../../types/api";

interface AdminDashboardProps {
  user: User;
  onLogout: () => void;
}

function formatBytes(bytes: number): string {
  if (!bytes) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatTime(iso: string): string {
  try {
    return new Date(iso).toLocaleString();
  } catch {
    return iso;
  }
}

export function AdminDashboard({ user, onLogout }: AdminDashboardProps) {
  const [data, setData] = useState<AdminOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [tab, setTab] = useState<"users" | "documents" | "agents" | "events">("users");
  const [selectedUser, setSelectedUser] = useState<AdminUserDetails | null>(null);
  const [loadingUser, setLoadingUser] = useState(false);

  async function loadOverview() {
    try {
      const res = await api.getAdminOverview();
      setData(res);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load admin overview");
    } finally {
      setLoading(false);
    }
  }

  async function inspectUser(userId: string) {
    setLoadingUser(true);
    try {
      const res = await api.getAdminUserDetails(userId);
      setSelectedUser(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load user details");
    } finally {
      setLoadingUser(false);
    }
  }

  useEffect(() => {
    loadOverview();
  }, []);

  useEffect(() => {
    if (!autoRefresh) return;
    const t = setInterval(loadOverview, 5000);
    return () => clearInterval(t);
  }, [autoRefresh]);

  const k = data?.kpis;

  return (
    <div className="flex min-h-screen flex-col bg-stone-50 text-stone-900">
      <header className="flex h-14 items-center justify-between border-b border-stone-200 bg-white px-6">
        <div className="flex items-center gap-2.5">
          <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-stone-900 text-white">
            <Shield className="h-4 w-4" />
          </span>
          <div>
            <h1 className="text-sm font-semibold text-stone-900">DocuMind AI — Admin Monitor</h1>
            <p className="text-[11px] text-stone-500">
              Users, Incoming Documents, Agent Workspaces &amp; Event Logs
            </p>
          </div>
        </div>

        <div className="flex items-center gap-3">
          <label className="flex cursor-pointer items-center gap-1.5 rounded-md border border-stone-200 px-2.5 py-1 text-xs text-stone-700">
            <input
              type="checkbox"
              checked={autoRefresh}
              onChange={(e) => setAutoRefresh(e.target.checked)}
              className="accent-stone-900"
            />
            Live (5s)
          </label>
          <button
            onClick={loadOverview}
            className="inline-flex items-center gap-1.5 rounded-md border border-stone-200 bg-white px-2.5 py-1 text-xs font-medium text-stone-700 hover:bg-stone-100"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh
          </button>
          <span className="text-xs text-stone-500">{user.email}</span>
          <button
            onClick={onLogout}
            className="inline-flex items-center gap-1 rounded-md border border-stone-200 px-2.5 py-1 text-xs text-stone-700 hover:bg-stone-100"
          >
            <LogOut className="h-3.5 w-3.5" />
            Sign out
          </button>
        </div>
      </header>

      <main className="mx-auto w-full max-w-7xl flex-1 space-y-6 p-6">
        {error && (
          <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-xs text-red-700">
            {error}
          </div>
        )}

        <div className="grid grid-cols-2 gap-4 md:grid-cols-6">
          {[
            { label: "Total Users", value: k?.totalUsers ?? 0 },
            {
              label: "Workspaces",
              value: `${k?.documentWorkspaces ?? 0} Doc / ${k?.agentWorkspaces ?? 0} Agent`,
            },
            { label: "Documents", value: k?.totalDocuments ?? 0 },
            { label: "Active Jobs", value: k?.activeJobs ?? 0 },
            { label: "Total Agents", value: k?.totalAgents ?? 0 },
            {
              label: "Agent Messages",
              value: `${k?.totalAgentMessages ?? 0} (${k?.totalAgentConversations ?? 0} chats)`,
            },
          ].map((card) => (
            <div key={card.label} className="rounded-xl border border-stone-200 bg-white p-4 shadow-sm">
              <p className="text-[11px] font-medium uppercase tracking-wider text-stone-500">
                {card.label}
              </p>
              <p className="mt-1.5 text-lg font-semibold text-stone-900">{card.value}</p>
            </div>
          ))}
        </div>

        <div className="flex gap-2 border-b border-stone-200">
          {(
            [
              { id: "users", label: "Users & Per-User Monitor", icon: Users },
              { id: "documents", label: "Incoming Documents", icon: FileText },
              { id: "agents", label: "Agent Workspaces", icon: Bot },
              { id: "events", label: "Live Event Logs", icon: Activity },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              onClick={() => setTab(item.id)}
              className={`inline-flex items-center gap-1.5 border-b-2 px-3 py-2 text-xs font-medium transition-colors ${
                tab === item.id
                  ? "border-stone-900 text-stone-900"
                  : "border-transparent text-stone-500 hover:text-stone-800"
              }`}
            >
              <item.icon className="h-3.5 w-3.5" />
              {item.label}
            </button>
          ))}
        </div>

        {loading && !data ? (
          <p className="text-xs text-stone-500">Loading platform metrics...</p>
        ) : (
          <>
            {tab === "users" && (
              <div className="grid gap-5 lg:grid-cols-12">
                <div
                  className={`${
                    selectedUser ? "lg:col-span-7" : "lg:col-span-12"
                  } overflow-hidden rounded-xl border border-stone-200 bg-white shadow-sm`}
                >
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-stone-200 bg-stone-50 text-[11px] uppercase text-stone-500">
                      <tr>
                        <th className="px-4 py-3">User</th>
                        <th className="px-4 py-3">Workspaces (Doc / Agent)</th>
                        <th className="px-4 py-3">Docs</th>
                        <th className="px-4 py-3">Agents</th>
                        <th className="px-4 py-3">Last Active</th>
                        <th className="px-4 py-3 text-right">Inspect</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-stone-100">
                      {(data?.users ?? []).map((u) => (
                        <tr key={u.id} className="hover:bg-stone-50">
                          <td className="px-4 py-3">
                            <p className="font-medium text-stone-900">{u.name}</p>
                            <p className="text-[11px] text-stone-500">{u.email}</p>
                          </td>
                          <td className="px-4 py-3 text-stone-700">
                            {u.document_workspace_count} / {u.agent_workspace_count}
                          </td>
                          <td className="px-4 py-3 text-stone-700">{u.document_count}</td>
                          <td className="px-4 py-3 text-stone-700">{u.agent_count}</td>
                          <td className="px-4 py-3 text-[11px] text-stone-500">
                            {formatTime(u.last_active_at)}
                          </td>
                          <td className="px-4 py-3 text-right">
                            <button
                              onClick={() => inspectUser(u.id)}
                              disabled={loadingUser}
                              className="rounded-md bg-stone-900 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-stone-800"
                            >
                              View Activity
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {selectedUser && (
                  <div className="space-y-4 rounded-xl border border-stone-200 bg-white p-5 shadow-sm lg:col-span-5">
                    <div className="flex items-start justify-between border-b border-stone-100 pb-3">
                      <div>
                        <h3 className="text-sm font-semibold text-stone-900">
                          {selectedUser.user.name}
                        </h3>
                        <p className="text-xs text-stone-500">{selectedUser.user.email}</p>
                      </div>
                      <button
                        onClick={() => setSelectedUser(null)}
                        className="rounded p-1 text-stone-400 hover:bg-stone-100 hover:text-stone-700"
                      >
                        <X className="h-4 w-4" />
                      </button>
                    </div>

                    <div>
                      <h4 className="text-[11px] font-semibold uppercase tracking-wider text-stone-500">
                        Agents ({selectedUser.agents.length})
                      </h4>
                      <div className="mt-2 space-y-1.5 text-xs">
                        {selectedUser.agents.length === 0 ? (
                          <p className="text-stone-400">No agents created.</p>
                        ) : (
                          selectedUser.agents.map((a) => (
                            <div
                              key={a.id}
                              className="flex items-center justify-between rounded border border-stone-100 bg-stone-50 px-2.5 py-1.5"
                            >
                              <span className="font-medium text-stone-800">{a.name}</span>
                              <span className="text-[11px] text-stone-500">
                                {a.knowledge_count} docs • {a.conversation_count} chats
                              </span>
                            </div>
                          ))
                        )}
                      </div>
                    </div>

                    <div>
                      <h4 className="text-[11px] font-semibold uppercase tracking-wider text-stone-500">
                        Documents ({selectedUser.documents.length})
                      </h4>
                      <div className="mt-2 max-h-48 space-y-1.5 overflow-y-auto text-xs">
                        {selectedUser.documents.length === 0 ? (
                          <p className="text-stone-400">No documents uploaded.</p>
                        ) : (
                          selectedUser.documents.map((d) => (
                            <div
                              key={d.id}
                              className="flex items-center justify-between rounded border border-stone-100 bg-stone-50 px-2.5 py-1.5"
                            >
                              <div className="min-w-0">
                                <p className="truncate font-medium text-stone-800">{d.filename}</p>
                                <p className="text-[10px] text-stone-500">
                                  {d.workspace_type}: {d.workspace_name}
                                </p>
                              </div>
                              <span className="ml-2 shrink-0 rounded bg-white px-1.5 py-0.5 text-[10px] font-medium text-stone-700">
                                {d.status}
                              </span>
                            </div>
                          ))
                        )}
                      </div>
                    </div>

                    <div>
                      <h4 className="text-[11px] font-semibold uppercase tracking-wider text-stone-500">
                        Research Sessions ({selectedUser.conversations.length})
                      </h4>
                      <div className="mt-2 max-h-36 space-y-1.5 overflow-y-auto text-xs">
                        {selectedUser.conversations.length === 0 ? (
                          <p className="text-stone-400">No research sessions yet.</p>
                        ) : (
                          selectedUser.conversations.map((c) => (
                            <div
                              key={c.id}
                              className="flex items-center justify-between rounded border border-stone-100 bg-stone-50 px-2.5 py-1.5"
                            >
                              <span className="truncate text-stone-800">{c.title}</span>
                              <span className="ml-2 shrink-0 text-[10px] text-stone-500">
                                {c.message_count} msgs
                              </span>
                            </div>
                          ))
                        )}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}

            {tab === "documents" && (
              <div className="overflow-hidden rounded-xl border border-stone-200 bg-white shadow-sm">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-stone-200 bg-stone-50 text-[11px] uppercase text-stone-500">
                    <tr>
                      <th className="px-4 py-3">Document Name</th>
                      <th className="px-4 py-3">Uploaded By</th>
                      <th className="px-4 py-3">Workspace</th>
                      <th className="px-4 py-3">Size</th>
                      <th className="px-4 py-3">Status</th>
                      <th className="px-4 py-3">Time</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-100">
                    {(data?.incomingDocuments ?? []).map((d) => (
                      <tr key={d.id} className="hover:bg-stone-50">
                        <td className="px-4 py-3 font-medium text-stone-900">
                          {d.filename}
                          {d.page_count ? (
                            <span className="ml-1.5 text-[11px] font-normal text-stone-500">
                              ({d.page_count} pp.)
                            </span>
                          ) : null}
                        </td>
                        <td className="px-4 py-3 text-stone-700">{d.user_email ?? "Unknown"}</td>
                        <td className="px-4 py-3 text-stone-700">
                          <span className="rounded bg-stone-100 px-1.5 py-0.5 text-[10px] uppercase text-stone-600">
                            {d.workspace_type}
                          </span>{" "}
                          {d.workspace_name}
                        </td>
                        <td className="px-4 py-3 text-stone-600">{formatBytes(Number(d.file_size))}</td>
                        <td className="px-4 py-3">
                          <span
                            className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                              d.status === "indexed"
                                ? "bg-emerald-50 text-emerald-700"
                                : d.status === "failed"
                                  ? "bg-red-50 text-red-700"
                                  : "bg-amber-50 text-amber-700"
                            }`}
                          >
                            {d.status} ({d.progress_percent}%)
                          </span>
                        </td>
                        <td className="px-4 py-3 text-[11px] text-stone-500">
                          {formatTime(d.created_at)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {tab === "agents" && (
              <div className="overflow-hidden rounded-xl border border-stone-200 bg-white shadow-sm">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-stone-200 bg-stone-50 text-[11px] uppercase text-stone-500">
                    <tr>
                      <th className="px-4 py-3">Agent Name</th>
                      <th className="px-4 py-3">Owner</th>
                      <th className="px-4 py-3">Visibility</th>
                      <th className="px-4 py-3">Tone</th>
                      <th className="px-4 py-3">KB Sources</th>
                      <th className="px-4 py-3">Chats / Msgs</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-100">
                    {(data?.agents ?? []).map((a) => (
                      <tr key={a.id} className="hover:bg-stone-50">
                        <td className="px-4 py-3 font-medium text-stone-900">{a.name}</td>
                        <td className="px-4 py-3 text-stone-700">{a.owner_email}</td>
                        <td className="px-4 py-3">
                          <span
                            className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                              a.is_public
                                ? "bg-emerald-50 text-emerald-700"
                                : "bg-stone-100 text-stone-700"
                            }`}
                          >
                            {a.is_public ? "Public" : "Private"}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-stone-600">{a.tone_style}</td>
                        <td className="px-4 py-3 text-stone-700">{a.knowledge_count}</td>
                        <td className="px-4 py-3 text-stone-700">
                          {a.conversation_count} / {a.message_count}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {tab === "events" && (
              <div className="rounded-xl border border-stone-200 bg-white p-4 shadow-sm">
                <div className="divide-y divide-stone-100">
                  {(data?.events ?? []).map((ev, idx) => (
                    <div key={idx} className="flex items-start justify-between gap-4 py-2.5 text-xs">
                      <div className="flex items-start gap-2.5">
                        <span
                          className={`mt-1 h-2 w-2 shrink-0 rounded-full ${
                            ev.level === "error"
                              ? "bg-red-500"
                              : ev.level === "success"
                                ? "bg-emerald-500"
                                : "bg-stone-400"
                          }`}
                        />
                        <div>
                          <p className="font-medium text-stone-900">{ev.summary}</p>
                          <p className="text-[11px] text-stone-500">
                            {ev.event_type} • actor: {ev.actor}
                          </p>
                        </div>
                      </div>
                      <span className="shrink-0 text-[11px] text-stone-400">
                        {formatTime(ev.created_at)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </>
        )}
      </main>
    </div>
  );
}
