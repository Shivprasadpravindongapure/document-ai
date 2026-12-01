import { useEffect, useState } from "react";
import { Bot, FileSearch, Home, LogOut, Users } from "lucide-react";
import { AdminDashboard } from "./features/admin/AdminDashboard";
import { AgentStudioPanel } from "./features/agents/AgentStudioPanel";
import { PublicAgentPage } from "./features/agents/PublicAgentPage";
import { AuthPage } from "./features/auth/AuthPage";
import { ChatPanel } from "./features/chat/ChatPanel";
import { DocumentPanel } from "./features/documents/DocumentPanel";
import { HomeHub } from "./features/home/HomeHub";
import { LandingPage } from "./features/landing/LandingPage";
import { WorkspaceMembersModal } from "./features/workspaces/WorkspaceMembersModal";
import { api, getAuthToken, setAuthToken } from "./services/api";
import type { User, Workspace } from "./types/api";

export function App() {
  // Public standalone & iframe routes
  const agentMatch = window.location.pathname.match(/^\/agent\/([0-9a-fA-F-]{36})$/);
  if (agentMatch) {
    return <PublicAgentPage agentId={agentMatch[1]} />;
  }
  const embedMatch = window.location.pathname.match(/^\/embed\/([0-9a-fA-F-]{36})$/);
  if (embedMatch) {
    return <PublicAgentPage agentId={embedMatch[1]} embed />;
  }

  const [user, setUser] = useState<User | null>(null);
  const [authView, setAuthView] = useState<"landing" | "login" | "register">("landing");
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [activeMode, setActiveMode] = useState<"home" | "document" | "agent">("home");
  const [activeWorkspaceId, setActiveWorkspaceId] = useState<string | null>(null);
  const [selectedDocIds, setSelectedDocIds] = useState<string[]>([]);
  const [showMembersModal, setShowMembersModal] = useState(false);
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
    if (!user || user.role === "admin") return;
    api.listWorkspaces().then((res) => {
      setWorkspaces(res.workspaces);
    });
  }, [user]);

  async function switchMode(mode: "document" | "agent") {
    setActiveMode(mode);
    setSelectedDocIds([]);
    const matching = workspaces.find((w) => w.workspace_type === mode);
    if (matching) {
      setActiveWorkspaceId(matching.id);
      return;
    }
    const label = mode === "agent" ? "Agent Studio" : "Document Research";
    const created = await api.createWorkspace(label, mode);
    setWorkspaces((prev) => [...prev, created.workspace]);
    setActiveWorkspaceId(created.workspace.id);
  }

  function handleLogout() {
    setAuthToken(null);
    setUser(null);
    setWorkspaces([]);
    setActiveWorkspaceId(null);
    setActiveMode("home");
    setAuthView("landing");
  }

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-stone-50 text-xs text-stone-500">
        Loading workspace...
      </div>
    );
  }

  if (!user) {
    if (authView === "landing") {
      return (
        <LandingPage
          onSignIn={() => setAuthView("login")}
          onSignUp={() => setAuthView("register")}
        />
      );
    }
    return (
      <AuthPage
        initialMode={authView}
        onBack={() => setAuthView("landing")}
        onSuccess={(u) => setUser(u)}
      />
    );
  }

  if (user.role === "admin") {
    return <AdminDashboard user={user} onLogout={handleLogout} />;
  }

  const documentWorkspaces = workspaces.filter((w) => w.workspace_type === "document");
  const modeWorkspaces = workspaces.filter((w) =>
    activeMode === "home" ? true : w.workspace_type === activeMode,
  );

  return (
    <div className="flex h-screen flex-col bg-stone-50 text-stone-900">
      <header className="flex h-12 shrink-0 items-center justify-between border-b border-stone-200 bg-white px-5">
        <div className="flex items-center gap-3">
          <button
            onClick={() => setActiveMode("home")}
            className="flex items-center gap-2 text-left"
          >
            <div className="flex h-6 w-6 items-center justify-center rounded bg-stone-900 text-white">
              <FileSearch className="h-3.5 w-3.5" />
            </div>
            <span className="text-sm font-semibold tracking-tight text-stone-900">DocuMind AI</span>
          </button>

          <div className="ml-2 flex rounded-md border border-stone-200 bg-stone-100 p-0.5 text-xs">
            <button
              onClick={() => setActiveMode("home")}
              className={`inline-flex items-center gap-1 rounded px-2 py-1 font-medium transition ${
                activeMode === "home" ? "bg-white text-stone-900 shadow-sm" : "text-stone-500"
              }`}
            >
              <Home className="h-3 w-3" /> Hub
            </button>
            <button
              onClick={() => switchMode("document")}
              className={`inline-flex items-center gap-1 rounded px-2 py-1 font-medium transition ${
                activeMode === "document" ? "bg-white text-stone-900 shadow-sm" : "text-stone-500"
              }`}
            >
              <FileSearch className="h-3 w-3" /> Document Workspace
            </button>
            <button
              onClick={() => switchMode("agent")}
              className={`inline-flex items-center gap-1 rounded px-2 py-1 font-medium transition ${
                activeMode === "agent" ? "bg-white text-stone-900 shadow-sm" : "text-stone-500"
              }`}
            >
              <Bot className="h-3 w-3" /> Agent Workspace
            </button>
          </div>

          {activeMode !== "home" && modeWorkspaces.length > 0 && (
            <>
              <select
                value={activeWorkspaceId ?? ""}
                onChange={(e) => {
                  setActiveWorkspaceId(e.target.value);
                  setSelectedDocIds([]);
                }}
                className="rounded-md border border-stone-200 bg-stone-50 px-2.5 py-1 text-xs font-medium text-stone-800 focus:border-stone-900 focus:outline-none"
              >
                {modeWorkspaces.map((ws) => (
                  <option key={ws.id} value={ws.id}>
                    {ws.name}
                  </option>
                ))}
              </select>
              <button
                onClick={() => setShowMembersModal(true)}
                className="inline-flex items-center gap-1 rounded-md border border-stone-200 bg-white px-2.5 py-1 text-xs font-medium text-stone-700 hover:bg-stone-100"
                title="Invite collaborators & manage roles"
              >
                <Users className="h-3.5 w-3.5" /> Members
              </button>
            </>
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

      {activeMode === "home" ? (
        <HomeHub userName={user.name} onSelectMode={switchMode} />
      ) : activeWorkspaceId ? (
        activeMode === "agent" ? (
          <AgentStudioPanel
            workspaceId={activeWorkspaceId}
            documentWorkspaces={documentWorkspaces}
          />
        ) : (
          <main className="grid flex-1 grid-cols-12 overflow-hidden">
            <section className="col-span-4 overflow-hidden lg:col-span-3">
              <DocumentPanel
                workspaceId={activeWorkspaceId}
                canEdit={
                  (workspaces.find((w) => w.id === activeWorkspaceId)?.role ?? "member") !== "viewer"
                }
                selectedDocIds={selectedDocIds}
                onToggleSelect={(id) =>
                  setSelectedDocIds((prev) =>
                    prev.includes(id) ? prev.filter((d) => d !== id) : [...prev, id],
                  )
                }
                onClearSelection={() => setSelectedDocIds([])}
              />
            </section>
            <section className="col-span-8 overflow-hidden lg:col-span-9">
              <ChatPanel
                workspaceId={activeWorkspaceId}
                selectedDocumentIds={selectedDocIds}
              />
            </section>
          </main>
        )
      ) : (
        <div className="flex flex-1 items-center justify-center text-xs text-stone-500">
          Initializing workspace...
        </div>
      )}

      {showMembersModal && activeWorkspaceId && (
        <WorkspaceMembersModal
          workspaceId={activeWorkspaceId}
          workspaceName={workspaces.find((w) => w.id === activeWorkspaceId)?.name ?? "Workspace"}
          myRole={workspaces.find((w) => w.id === activeWorkspaceId)?.role ?? "member"}
          onClose={() => setShowMembersModal(false)}
        />
      )}
    </div>
  );
}

export default App;
