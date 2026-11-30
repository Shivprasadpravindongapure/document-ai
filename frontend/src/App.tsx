import { useEffect, useState } from "react";
import { FileSearch, LogOut } from "lucide-react";
import { AuthPage } from "./features/auth/AuthPage";
import { ChatPanel } from "./features/chat/ChatPanel";
import { DocumentPanel } from "./features/documents/DocumentPanel";
import { api, getAuthToken, setAuthToken } from "./services/api";
import type { User, Workspace } from "./types/api";

export function App() {
  const [user, setUser] = useState<User | null>(null);
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [activeWorkspaceId, setActiveWorkspaceId] = useState<string | null>(null);
  const [loading, setLoading] = useState(Boolean(getAuthToken()));

  useEffect(() => {
    if (!getAuthToken()) return;
    api
      .me()
      .then((res) => setUser(res.user))
      .catch(() => setAuthToken(null))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    if (!user) return;
    api.listWorkspaces().then((res) => {
      setWorkspaces(res.workspaces);
      if (res.workspaces.length > 0) {
        setActiveWorkspaceId(res.workspaces[0].id);
      }
    });
  }, [user]);

  function handleLogout() {
    setAuthToken(null);
    setUser(null);
    setWorkspaces([]);
    setActiveWorkspaceId(null);
  }

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-stone-50 text-xs text-stone-500">
        Loading workspace...
      </div>
    );
  }

  if (!user) {
    return <AuthPage onSuccess={(u) => setUser(u)} />;
  }

  return (
    <div className="flex h-screen flex-col bg-stone-50 text-stone-900">
      <header className="flex h-12 shrink-0 items-center justify-between border-b border-stone-200 bg-white px-5">
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2">
            <div className="flex h-6 w-6 items-center justify-center rounded bg-stone-900 text-white">
              <FileSearch className="h-3.5 w-3.5" />
            </div>
            <span className="text-sm font-semibold tracking-tight text-stone-900">DocuMind</span>
          </div>

          <span className="text-stone-300">/</span>

          {workspaces.length > 0 && (
            <select
              value={activeWorkspaceId ?? ""}
              onChange={(e) => setActiveWorkspaceId(e.target.value)}
              className="rounded-md border border-stone-200 bg-stone-50 px-2.5 py-1 text-xs font-medium text-stone-800 focus:border-stone-900 focus:outline-none"
            >
              {workspaces.map((ws) => (
                <option key={ws.id} value={ws.id}>
                  {ws.name}
                </option>
              ))}
            </select>
          )}
        </div>

        <div className="flex items-center gap-3 text-xs text-stone-500">
          <span className="hidden sm:inline">{user.email}</span>
          <button
            onClick={handleLogout}
            className="inline-flex items-center gap-1 rounded-md border border-stone-200 bg-white px-2.5 py-1 text-xs font-medium text-stone-700 hover:bg-stone-100"
          >
            <LogOut className="h-3 w-3" /> Sign out
          </button>
        </div>
      </header>

      {activeWorkspaceId ? (
        <main className="grid flex-1 grid-cols-12 overflow-hidden">
          <section className="col-span-4 overflow-hidden lg:col-span-3">
            <DocumentPanel workspaceId={activeWorkspaceId} />
          </section>
          <section className="col-span-8 overflow-hidden lg:col-span-9">
            <ChatPanel workspaceId={activeWorkspaceId} />
          </section>
        </main>
      ) : (
        <div className="flex flex-1 items-center justify-center text-xs text-stone-500">
          Initializing workspace...
        </div>
      )}
    </div>
  );
}

export default App;
