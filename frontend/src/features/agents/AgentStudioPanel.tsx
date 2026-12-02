import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  ArrowUp,
  BarChart3,
  Bot,
  Check,
  Code2,
  Copy,
  Database,
  ExternalLink,
  KeyRound,
  Link2,
  Plus,
  Settings2,
  Trash2,
  Upload,
} from "lucide-react";
import { MarkdownMessage } from "../../components/MarkdownMessage";
import { api, type UploadFileProgress } from "../../services/api";
import type {
  AgentAnalytics,
  AgentConfig,
  AgentKnowledgeDoc,
  DocumentItem,
  Workspace,
} from "../../types/api";

const COLOR_PRESETS = ["#1c1917", "#0f172a", "#065f46", "#1e3a5f", "#44403c"];
const TONE_PRESETS = ["professional", "concise", "friendly", "technical"];

interface AgentStudioPanelProps {
  workspaceId: string;
  documentWorkspaces: Workspace[];
}

export function AgentStudioPanel({ workspaceId, documentWorkspaces }: AgentStudioPanelProps) {
  const [agents, setAgents] = useState<AgentConfig[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<"configure" | "knowledge" | "integrate" | "playground">(
    "configure",
  );

  // Configure form
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [systemPrompt, setSystemPrompt] = useState("");
  const [welcomeMessage, setWelcomeMessage] = useState("");
  const [primaryColor, setPrimaryColor] = useState("#1c1917");
  const [alignment, setAlignment] = useState<"left" | "right">("right");
  const [avatarUrl, setAvatarUrl] = useState("");
  const [toneStyle, setToneStyle] = useState("professional");
  const [isPublic, setIsPublic] = useState(true);
  const [saving, setSaving] = useState(false);

  // Knowledge Base
  const [kbDocs, setKbDocs] = useState<AgentKnowledgeDoc[]>([]);
  const [activeKbUploads, setActiveKbUploads] = useState<Record<string, UploadFileProgress>>({});
  const [kbError, setKbError] = useState<string | null>(null);
  const kbFileRef = useRef<HTMLInputElement>(null);
  const [linkSourceWsId, setLinkSourceWsId] = useState(documentWorkspaces[0]?.id ?? "");
  const [linkableDocs, setLinkableDocs] = useState<DocumentItem[]>([]);

  // Integrations & API Key
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [revealedApiKey, setRevealedApiKey] = useState<string | null>(null);

  // Playground & Analytics
  const [testMsgs, setTestMsgs] = useState<Array<{ role: "user" | "assistant"; content: string }>>(
    [],
  );
  const [testInput, setTestInput] = useState("");
  const [testing, setTesting] = useState(false);
  const [analytics, setAnalytics] = useState<AgentAnalytics | null>(null);

  const selectedAgent = agents.find((a) => a.id === selectedId) ?? null;

  function selectAgent(a: AgentConfig) {
    setSelectedId(a.id);
    setName(a.name);
    setDescription(a.description);
    setSystemPrompt(a.system_prompt);
    setWelcomeMessage(a.welcome_message);
    setPrimaryColor(a.primary_color);
    setAlignment(a.alignment);
    setAvatarUrl(a.avatar_url);
    setToneStyle(a.tone_style || "professional");
    setIsPublic(a.is_public);
    setRevealedApiKey(null);
    setTestMsgs([{ role: "assistant", content: a.welcome_message }]);
  }

  async function loadAgents() {
    const res = await api.listAgents(workspaceId);
    setAgents(res.agents);
    if (res.agents.length > 0) {
      const current = res.agents.find((a) => a.id === selectedId) ?? res.agents[0];
      selectAgent(current);
    }
  }

  async function refreshKnowledge(agentId: string) {
    const res = await api.listAgentKnowledge(agentId);
    setKbDocs(res.documents);
  }

  async function refreshAnalytics(agentId: string) {
    const res = await api.getAgentAnalytics(agentId);
    setAnalytics(res.analytics);
  }

  useEffect(() => {
    loadAgents();
  }, [workspaceId]);

  useEffect(() => {
    if (!selectedAgent) return;
    refreshKnowledge(selectedAgent.id);
    refreshAnalytics(selectedAgent.id);
  }, [selectedAgent?.id]);

  // Poll KB if any doc is processing
  useEffect(() => {
    if (!selectedAgent) return;
    const active = kbDocs.some((d) => d.status === "queued" || d.status === "processing");
    if (!active) return;
    const t = setInterval(() => refreshKnowledge(selectedAgent.id), 2000);
    return () => clearInterval(t);
  }, [kbDocs, selectedAgent?.id]);

  useEffect(() => {
    if (!linkSourceWsId) return;
    api.listDocuments(linkSourceWsId).then((res) => {
      setLinkableDocs(res.documents.filter((d) => d.status === "indexed"));
    });
  }, [linkSourceWsId]);

  async function handleNewAgent() {
    const res = await api.createAgent({
      workspaceId,
      name: `Assistant ${agents.length + 1}`,
      description: "Knowledge-grounded project assistant",
      systemPrompt:
        "Answer user questions clearly and accurately using only the assigned knowledge documents.",
      welcomeMessage: "Hello! Ask me anything about my knowledge base.",
      primaryColor: "#1c1917",
      alignment: "right",
      toneStyle: "professional",
      isPublic: true,
    });
    setAgents((prev) => [res.agent, ...prev]);
    selectAgent(res.agent);
    setActiveTab("configure");
  }

  async function handleSaveConfig(e: FormEvent) {
    e.preventDefault();
    if (!selectedAgent) return;
    setSaving(true);
    try {
      const res = await api.updateAgent(selectedAgent.id, {
        name,
        description,
        systemPrompt,
        welcomeMessage,
        primaryColor,
        alignment,
        avatarUrl,
        toneStyle,
        isPublic,
      });
      setAgents((prev) => prev.map((a) => (a.id === res.agent.id ? res.agent : a)));
      selectAgent(res.agent);
    } finally {
      setSaving(false);
    }
  }

  async function handleDeleteAgent(id: string) {
    await api.deleteAgent(id);
    const remaining = agents.filter((a) => a.id !== id);
    setAgents(remaining);
    if (remaining.length > 0) selectAgent(remaining[0]);
    else setSelectedId(null);
  }

  async function handleKbUpload(fileList: FileList | null) {
    if (!selectedAgent || !fileList || fileList.length === 0) return;
    const files = Array.from(fileList);
    if (kbFileRef.current) kbFileRef.current.value = "";
    setKbError(null);
    const agentId = selectedAgent.id;
    try {
      const uploadedIds = await api.uploadBatch(workspaceId, files, (prog) => {
        setActiveKbUploads((prev) => {
          const next = { ...prev };
          if (prog.status === "done") {
            delete next[prog.documentId];
          } else {
            next[prog.documentId] = prog;
          }
          return next;
        });
      });
      await api.attachAgentKnowledge(agentId, uploadedIds);
      await refreshKnowledge(agentId);
    } catch (err) {
      setKbError(err instanceof Error ? err.message : "Upload failed");
    }
  }

  async function handleLinkDoc(docId: string) {
    if (!selectedAgent) return;
    await api.linkDocumentToAgent(selectedAgent.id, docId);
    await refreshKnowledge(selectedAgent.id);
  }

  async function handleUnlinkDoc(docId: string) {
    if (!selectedAgent) return;
    await api.unlinkAgentKnowledge(selectedAgent.id, docId);
    setKbDocs((prev) => prev.filter((d) => d.id !== docId));
  }

  async function handleRotateKey() {
    if (!selectedAgent) return;
    const res = await api.rotateAgentApiKey(selectedAgent.id);
    setRevealedApiKey(res.apiKey);
    setAgents((prev) =>
      prev.map((a) => (a.id === selectedAgent.id ? { ...a, has_api_key: true } : a)),
    );
  }

  async function handleTestSend(e: FormEvent) {
    e.preventDefault();
    if (!selectedAgent || !testInput.trim() || testing) return;
    const q = testInput.trim();
    setTestInput("");
    setTestMsgs((prev) => [...prev, { role: "user", content: q }]);
    setTesting(true);
    try {
      const res = await api.chatPublicAgent(selectedAgent.id, q, testMsgs.slice(-4), "web");
      setTestMsgs((prev) => [...prev, { role: "assistant", content: res.answer }]);
      refreshAnalytics(selectedAgent.id);
    } catch {
      setTestMsgs((prev) => [
        ...prev,
        { role: "assistant", content: "Unable to respond. Ensure the agent is Public and has Ready documents." },
      ]);
    } finally {
      setTesting(false);
    }
  }

  function copyText(key: string, value: string) {
    navigator.clipboard.writeText(value);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1800);
  }

  const apiBase = import.meta.env.VITE_API_BASE_URL || "http://localhost:4000/api/v1";
  const shareUrl = selectedAgent ? `${window.location.origin}/agent/${selectedAgent.id}` : "";
  const embedUrl = selectedAgent ? `${window.location.origin}/embed/${selectedAgent.id}` : "";
  const iframeCode = selectedAgent
    ? `<iframe src="${embedUrl}" width="380" height="540" style="border:1px solid #e7e5e4;border-radius:12px;" title="${name}"></iframe>`
    : "";
  const scriptCode = selectedAgent
    ? `<script src="${apiBase}/widget.js" data-agent-id="${selectedAgent.id}" data-color="${primaryColor}" data-align="${alignment}"></script>`
    : "";
  const whatsappUrl = selectedAgent
    ? `${apiBase}/public/agents/${selectedAgent.id}/whatsapp`
    : "";
  const restUrl = selectedAgent ? `${apiBase}/v1/agents/${selectedAgent.id}/query` : "";

  return (
    <div className="grid h-full grid-cols-12 overflow-hidden bg-stone-50">
      {/* Left Sidebar: User's Agents */}
      <aside className="col-span-3 flex flex-col border-r border-stone-200 bg-white">
        <div className="flex items-center justify-between border-b border-stone-200 p-4">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-stone-500">
            Your Agents ({agents.length})
          </h2>
          <button
            onClick={handleNewAgent}
            className="inline-flex items-center gap-1 rounded-md bg-stone-900 px-2.5 py-1 text-xs font-medium text-white hover:bg-stone-800"
          >
            <Plus className="h-3.5 w-3.5" /> New
          </button>
        </div>

        <div className="flex-1 divide-y divide-stone-100 overflow-y-auto">
          {agents.length === 0 ? (
            <div className="p-6 text-center text-xs text-stone-500">
              No agents yet. Click <strong>New</strong> to create your first chatbot.
            </div>
          ) : (
            agents.map((a) => (
              <div
                key={a.id}
                onClick={() => selectAgent(a)}
                className={`flex cursor-pointer items-center justify-between px-4 py-3 transition ${
                  a.id === selectedId ? "bg-stone-100" : "hover:bg-stone-50"
                }`}
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <div
                    className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-white"
                    style={{ backgroundColor: a.primary_color }}
                  >
                    <Bot className="h-3.5 w-3.5" />
                  </div>
                  <div className="min-w-0">
                    <p className="truncate text-xs font-semibold text-stone-900">{a.name}</p>
                    <p className="text-[11px] text-stone-500">
                      {a.is_public ? "Public" : "Private"} • {a.tone_style}
                    </p>
                  </div>
                </div>
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    handleDeleteAgent(a.id);
                  }}
                  className="rounded p-1 text-stone-400 hover:bg-stone-200 hover:text-red-700"
                  title="Delete agent"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))
          )}
        </div>
      </aside>

      {/* Main Workspace */}
      <section className="col-span-9 flex flex-col overflow-hidden">
        {!selectedAgent ? (
          <div className="flex flex-1 items-center justify-center text-xs text-stone-500">
            Select or create an agent to configure its knowledge base, appearance, and embeds.
          </div>
        ) : (
          <>
            <div className="flex items-center justify-between border-b border-stone-200 bg-white px-6 py-2.5">
              <div className="flex gap-1 text-xs font-medium">
                {[
                  { id: "configure", label: "Configure", icon: Settings2 },
                  { id: "knowledge", label: `Knowledge Base (${kbDocs.length})`, icon: Database },
                  { id: "integrate", label: "Integrate & Deploy", icon: Code2 },
                  { id: "playground", label: "Playground & Analytics", icon: BarChart3 },
                ].map((tab) => {
                  const Icon = tab.icon;
                  return (
                    <button
                      key={tab.id}
                      onClick={() => setActiveTab(tab.id as typeof activeTab)}
                      className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 transition ${
                        activeTab === tab.id
                          ? "bg-stone-900 text-white"
                          : "text-stone-600 hover:bg-stone-100"
                      }`}
                    >
                      <Icon className="h-3.5 w-3.5" />
                      {tab.label}
                    </button>
                  );
                })}
              </div>

              <span className="font-mono text-[11px] text-stone-400">
                ID: {selectedAgent.id}
              </span>
            </div>

            <div className="flex-1 overflow-y-auto p-6">
              {activeTab === "configure" && (
                <form
                  onSubmit={handleSaveConfig}
                  className="mx-auto max-w-2xl space-y-4 rounded-xl border border-stone-200 bg-white p-6 shadow-sm"
                >
                  <div className="flex items-center justify-between border-b border-stone-100 pb-3">
                    <h3 className="text-sm font-semibold text-stone-900">Agent Identity &amp; Branding</h3>
                    <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-stone-700">
                      <input
                        type="checkbox"
                        checked={isPublic}
                        onChange={(e) => setIsPublic(e.target.checked)}
                        className="rounded border-stone-300 text-stone-900"
                      />
                      Publicly Accessible
                    </label>
                  </div>

                  <div className="grid grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-medium text-stone-700">Agent Name</label>
                      <input
                        type="text"
                        required
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        className="mt-1 w-full rounded-md border border-stone-300 px-3 py-1.5 text-xs focus:border-stone-900 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-stone-700">
                        Role / Subtitle
                      </label>
                      <input
                        type="text"
                        value={description}
                        onChange={(e) => setDescription(e.target.value)}
                        className="mt-1 w-full rounded-md border border-stone-300 px-3 py-1.5 text-xs focus:border-stone-900 focus:outline-none"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-medium text-stone-700">
                        Response Style / Tone
                      </label>
                      <select
                        value={toneStyle}
                        onChange={(e) => setToneStyle(e.target.value)}
                        className="mt-1 w-full rounded-md border border-stone-300 px-3 py-1.5 text-xs focus:border-stone-900 focus:outline-none"
                      >
                        {TONE_PRESETS.map((t) => (
                          <option key={t} value={t}>
                            {t}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-stone-700">
                        Avatar Image URL (optional)
                      </label>
                      <input
                        type="text"
                        value={avatarUrl}
                        onChange={(e) => setAvatarUrl(e.target.value)}
                        placeholder="https://example.com/avatar.png"
                        className="mt-1 w-full rounded-md border border-stone-300 px-3 py-1.5 text-xs focus:border-stone-900 focus:outline-none"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-stone-700">
                      Instructions &amp; Persona
                    </label>
                    <textarea
                      rows={3}
                      value={systemPrompt}
                      onChange={(e) => setSystemPrompt(e.target.value)}
                      className="mt-1 w-full rounded-md border border-stone-300 px-3 py-2 text-xs focus:border-stone-900 focus:outline-none"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-stone-700">
                      Welcome Message
                    </label>
                    <input
                      type="text"
                      value={welcomeMessage}
                      onChange={(e) => setWelcomeMessage(e.target.value)}
                      className="mt-1 w-full rounded-md border border-stone-300 px-3 py-1.5 text-xs focus:border-stone-900 focus:outline-none"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-medium text-stone-700">Theme Color</label>
                      <div className="mt-1.5 flex items-center gap-2">
                        {COLOR_PRESETS.map((c) => (
                          <button
                            key={c}
                            type="button"
                            onClick={() => setPrimaryColor(c)}
                            className={`h-6 w-6 rounded-full border-2 ${
                              primaryColor === c ? "border-stone-900 scale-110" : "border-transparent"
                            }`}
                            style={{ backgroundColor: c }}
                          />
                        ))}
                        <input
                          type="text"
                          value={primaryColor}
                          onChange={(e) => setPrimaryColor(e.target.value)}
                          className="w-20 rounded border border-stone-300 px-2 py-1 font-mono text-[11px]"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-stone-700">
                        Widget Alignment
                      </label>
                      <div className="mt-1.5 flex gap-2 text-xs">
                        <button
                          type="button"
                          onClick={() => setAlignment("left")}
                          className={`flex-1 rounded-md border py-1 font-medium ${
                            alignment === "left"
                              ? "border-stone-900 bg-stone-900 text-white"
                              : "border-stone-300 text-stone-700"
                          }`}
                        >
                          Bottom Left
                        </button>
                        <button
                          type="button"
                          onClick={() => setAlignment("right")}
                          className={`flex-1 rounded-md border py-1 font-medium ${
                            alignment === "right"
                              ? "border-stone-900 bg-stone-900 text-white"
                              : "border-stone-300 text-stone-700"
                          }`}
                        >
                          Bottom Right
                        </button>
                      </div>
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={saving}
                    className="rounded-md bg-stone-900 px-4 py-2 text-xs font-medium text-white hover:bg-stone-800 disabled:opacity-50"
                  >
                    {saving ? "Saving..." : "Save Agent Configuration"}
                  </button>
                </form>
              )}

              {activeTab === "knowledge" && (
                <div className="mx-auto max-w-4xl space-y-6">
                  <div className="grid gap-5 md:grid-cols-2">
                    <div className="rounded-xl border border-stone-200 bg-white p-5 shadow-sm">
                      <h3 className="text-xs font-semibold uppercase tracking-wider text-stone-500">
                        Upload Documents Directly to {selectedAgent.name}
                      </h3>
                      <label className="mt-3 flex cursor-pointer flex-col items-center justify-center rounded-lg border border-dashed border-stone-300 bg-stone-50 p-5 text-center hover:border-stone-500">
                        <Upload className="h-5 w-5 text-stone-600" />
                        <span className="mt-2 text-xs font-medium text-stone-800">
                          {Object.keys(activeKbUploads).length > 0
                            ? `Uploading ${Object.keys(activeKbUploads).length} file(s) — select more anytime`
                            : "Select up to 20 files (100 MB max)"}
                        </span>
                        <input
                          ref={kbFileRef}
                          type="file"
                          multiple
                          onChange={(e) => handleKbUpload(e.target.files)}
                          className="hidden"
                        />
                      </label>
                      {Object.values(activeKbUploads).length > 0 && (
                        <div className="mt-2.5 space-y-1.5">
                          {Object.values(activeKbUploads).map((u) => {
                            const speedLabel =
                              u.speedBps >= 1024 * 1024
                                ? `${(u.speedBps / (1024 * 1024)).toFixed(1)} MB/s`
                                : u.speedBps > 0
                                  ? `${Math.round(u.speedBps / 1024)} KB/s`
                                  : "";
                            return (
                              <div
                                key={u.documentId}
                                className="rounded border border-stone-200 bg-stone-50 px-2.5 py-1.5 text-[11px]"
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <span className="truncate font-medium text-stone-800">
                                    {u.filename}
                                  </span>
                                  <span className="shrink-0 text-stone-600">
                                    {u.status === "verifying"
                                      ? "Verifying..."
                                      : `${u.percent}%${speedLabel ? ` • ${speedLabel}` : ""}`}
                                  </span>
                                </div>
                                <div className="mt-1 h-1 w-full overflow-hidden rounded-full bg-stone-200">
                                  <div
                                    className="h-full bg-stone-900 transition-all duration-150"
                                    style={{ width: `${u.percent}%` }}
                                  />
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                      {kbError && <p className="mt-2 text-xs text-red-700">{kbError}</p>}
                    </div>

                    <div className="rounded-xl border border-stone-200 bg-white p-5 shadow-sm">
                      <h3 className="text-xs font-semibold uppercase tracking-wider text-stone-500">
                        Link Existing Document Workspace Files (Explicit Opt-In)
                      </h3>
                      {documentWorkspaces.length > 0 && (
                        <select
                          value={linkSourceWsId}
                          onChange={(e) => setLinkSourceWsId(e.target.value)}
                          className="mt-2 w-full rounded-md border border-stone-300 px-2.5 py-1.5 text-xs"
                        >
                          {documentWorkspaces.map((w) => (
                            <option key={w.id} value={w.id}>
                              {w.name}
                            </option>
                          ))}
                        </select>
                      )}
                      <div className="mt-2 max-h-36 space-y-1.5 overflow-y-auto">
                        {linkableDocs.length === 0 ? (
                          <p className="text-xs text-stone-400">No indexed docs in selected workspace.</p>
                        ) : (
                          linkableDocs.map((d) => {
                            const alreadyLinked = kbDocs.some((k) => k.id === d.id);
                            return (
                              <div
                                key={d.id}
                                className="flex items-center justify-between rounded border border-stone-100 px-2.5 py-1.5 text-xs"
                              >
                                <span className="truncate text-stone-800">{d.filename}</span>
                                <button
                                  disabled={alreadyLinked}
                                  onClick={() => handleLinkDoc(d.id)}
                                  className="inline-flex items-center gap-1 rounded bg-stone-900 px-2 py-0.5 text-[11px] text-white disabled:opacity-40"
                                >
                                  <Link2 className="h-3 w-3" />
                                  {alreadyLinked ? "Linked" : "Link"}
                                </button>
                              </div>
                            );
                          })
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="rounded-xl border border-stone-200 bg-white p-5 shadow-sm">
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-stone-500">
                      Assigned Knowledge Sources ({kbDocs.length})
                    </h3>
                    <div className="mt-3 divide-y divide-stone-100">
                      {kbDocs.length === 0 ? (
                        <p className="py-6 text-center text-xs text-stone-400">
                          No documents assigned yet. Upload or link documents above.
                        </p>
                      ) : (
                        kbDocs.map((d) => (
                          <div key={d.id} className="flex items-center justify-between py-2.5 text-xs">
                            <div>
                              <p className="font-medium text-stone-900">{d.filename}</p>
                              <p className="text-[11px] text-stone-500">
                                {d.source_type === "linked_document"
                                  ? "Linked from Document Workspace"
                                  : "Uploaded to Agent"}{" "}
                                • {d.status} ({d.progress_percent}%)
                                {d.page_count ? ` • ${d.page_count} pp.` : ""}
                              </p>
                            </div>
                            <button
                              onClick={() => handleUnlinkDoc(d.id)}
                              className="rounded border border-stone-200 px-2.5 py-1 text-[11px] text-stone-600 hover:bg-stone-100"
                            >
                              Remove
                            </button>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                </div>
              )}

              {activeTab === "integrate" && (
                <div className="mx-auto max-w-3xl space-y-4">
                  {[
                    { key: "url", title: "1. Unique Public Agent URL", value: shareUrl, link: shareUrl },
                    { key: "iframe", title: "2. Website <iframe> Embed Code", value: iframeCode },
                    { key: "script", title: "3. Floating JavaScript Widget (index.html)", value: scriptCode },
                    { key: "wa", title: "4. Free WhatsApp / Webhook Endpoint", value: whatsappUrl },
                  ].map((item) => (
                    <div
                      key={item.key}
                      className="rounded-xl border border-stone-200 bg-white p-4 shadow-sm"
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold text-stone-900">{item.title}</span>
                        <div className="flex items-center gap-3">
                          {item.link && (
                            <a
                              href={item.link}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 text-xs font-medium text-stone-700 hover:text-stone-900"
                            >
                              Open <ExternalLink className="h-3 w-3" />
                            </a>
                          )}
                          <button
                            onClick={() => copyText(item.key, item.value)}
                            className="inline-flex items-center gap-1 text-xs font-medium text-stone-700 hover:text-stone-900"
                          >
                            {copiedKey === item.key ? (
                              <Check className="h-3.5 w-3.5 text-emerald-700" />
                            ) : (
                              <Copy className="h-3.5 w-3.5" />
                            )}
                            {copiedKey === item.key ? "Copied" : "Copy"}
                          </button>
                        </div>
                      </div>
                      <pre className="mt-2 overflow-x-auto rounded-md border border-stone-200 bg-stone-50 p-2.5 font-mono text-[11px] text-stone-700">
                        {item.value}
                      </pre>
                    </div>
                  ))}

                  <div className="rounded-xl border border-stone-200 bg-white p-4 shadow-sm">
                    <div className="flex items-center justify-between">
                      <div>
                        <p className="text-xs font-semibold text-stone-900">
                          5. External REST API Integration
                        </p>
                        <p className="text-[11px] text-stone-500">
                          Endpoint: <code className="font-mono">POST {restUrl}</code> with header{" "}
                          <code className="font-mono">x-agent-api-key</code>
                        </p>
                      </div>
                      <button
                        onClick={handleRotateKey}
                        className="inline-flex items-center gap-1.5 rounded-md bg-stone-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-stone-800"
                      >
                        <KeyRound className="h-3.5 w-3.5" />
                        {selectedAgent.has_api_key ? "Rotate API Key" : "Generate API Key"}
                      </button>
                    </div>
                    {revealedApiKey && (
                      <div className="mt-3 rounded-md border border-emerald-200 bg-emerald-50 p-2.5 font-mono text-xs text-emerald-900">
                        New API Key (copy now — shown once): {revealedApiKey}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {activeTab === "playground" && (
                <div className="grid h-full grid-cols-12 gap-5">
                  <div className="col-span-7 flex h-[540px] flex-col overflow-hidden rounded-xl border border-stone-200 bg-white shadow-sm">
                    <div className="px-4 py-3 text-white" style={{ backgroundColor: primaryColor }}>
                      <p className="text-xs font-semibold">{name} — Test Playground</p>
                    </div>
                    <div className="flex-1 space-y-2.5 overflow-y-auto bg-stone-50 p-4 text-xs">
                      {testMsgs.map((m, i) => (
                        <div
                          key={i}
                          className={`flex ${m.role === "user" ? "justify-end" : "justify-start"}`}
                        >
                          <div
                            className={`max-w-[85%] rounded-lg px-3 py-2 ${
                              m.role === "user"
                                ? "text-white"
                                : "border border-stone-200 bg-white text-stone-800"
                            }`}
                            style={m.role === "user" ? { backgroundColor: primaryColor } : undefined}
                          >
                            {m.role === "assistant" ? (
                              <MarkdownMessage content={m.content} />
                            ) : (
                              m.content
                            )}
                          </div>
                        </div>
                      ))}
                      {testing && <p className="text-[11px] text-stone-400">Querying agent...</p>}
                    </div>
                    <form
                      onSubmit={handleTestSend}
                      className="flex gap-2 border-t border-stone-200 p-2.5"
                    >
                      <input
                        type="text"
                        value={testInput}
                        onChange={(e) => setTestInput(e.target.value)}
                        placeholder="Test your agent..."
                        className="flex-1 rounded-md border border-stone-300 px-3 py-1.5 text-xs focus:border-stone-900 focus:outline-none"
                      />
                      <button
                        type="submit"
                        disabled={testing || !testInput.trim()}
                        className="inline-flex h-8 w-8 items-center justify-center rounded-md text-white disabled:opacity-40"
                        style={{ backgroundColor: primaryColor }}
                      >
                        <ArrowUp className="h-4 w-4" />
                      </button>
                    </form>
                  </div>

                  <div className="col-span-5 space-y-4">
                    <div className="grid grid-cols-3 gap-3">
                      <div className="rounded-xl border border-stone-200 bg-white p-3.5">
                        <p className="text-[11px] text-stone-500">Conversations</p>
                        <p className="mt-1 text-lg font-semibold text-stone-900">
                          {analytics?.totalConversations ?? 0}
                        </p>
                      </div>
                      <div className="rounded-xl border border-stone-200 bg-white p-3.5">
                        <p className="text-[11px] text-stone-500">Messages</p>
                        <p className="mt-1 text-lg font-semibold text-stone-900">
                          {analytics?.totalMessages ?? 0}
                        </p>
                      </div>
                      <div className="rounded-xl border border-stone-200 bg-white p-3.5">
                        <p className="text-[11px] text-stone-500">Avg Latency</p>
                        <p className="mt-1 text-lg font-semibold text-stone-900">
                          {analytics?.avgLatencyMs ?? 0} ms
                        </p>
                      </div>
                    </div>

                    <div className="rounded-xl border border-stone-200 bg-white p-4">
                      <h4 className="text-xs font-semibold text-stone-900">Recent Conversations</h4>
                      <div className="mt-2.5 space-y-2 text-xs">
                        {(analytics?.recentConversations ?? []).length === 0 ? (
                          <p className="text-stone-400">No conversations recorded yet.</p>
                        ) : (
                          analytics?.recentConversations.map((c) => (
                            <div
                              key={c.id}
                              className="rounded border border-stone-100 bg-stone-50 px-2.5 py-2"
                            >
                              <p className="truncate font-medium text-stone-800">
                                {c.first_question || "Session"}
                              </p>
                              <p className="text-[11px] text-stone-500">
                                {c.channel} • {c.message_count} msgs
                              </p>
                            </div>
                          ))
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </>
        )}
      </section>
    </div>
  );
}
