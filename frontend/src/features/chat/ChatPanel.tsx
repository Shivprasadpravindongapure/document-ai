import { useEffect, useState, type FormEvent } from "react";
import { ArrowUp, BookOpen, CheckCircle2, Plus, ShieldCheck, X } from "lucide-react";
import { MarkdownMessage } from "../../components/MarkdownMessage";
import { api } from "../../services/api";
import type { ChatMessage, CitationSource, Conversation } from "../../types/api";

interface ChatPanelProps {
  workspaceId: string;
  selectedDocumentIds?: string[];
}

export function ChatPanel({ workspaceId, selectedDocumentIds = [] }: ChatPanelProps) {
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [activeConvId, setActiveConvId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [question, setQuestion] = useState("");
  const [agentMode, setAgentMode] = useState(true);
  const [auditMode, setAuditMode] = useState(false);
  const [sending, setSending] = useState(false);
  const [selectedCitation, setSelectedCitation] = useState<CitationSource | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    async function load() {
      const res = await api.listConversations(workspaceId);
      if (res.conversations.length > 0) {
        setConversations(res.conversations);
        setActiveConvId(res.conversations[0].id);
      } else {
        const created = await api.createConversation(workspaceId, "Research Session");
        setConversations([created.conversation]);
        setActiveConvId(created.conversation.id);
      }
    }
    load().catch((err) => setError(err instanceof Error ? err.message : "Failed to load chat"));
  }, [workspaceId]);

  useEffect(() => {
    if (!activeConvId) return;
    api
      .getMessages(activeConvId)
      .then((res) => setMessages(res.messages))
      .catch((err) => setError(err instanceof Error ? err.message : "Failed to load messages"));
  }, [activeConvId]);

  async function handleNewChat() {
    const created = await api.createConversation(workspaceId, "New Research Session");
    setConversations((prev) => [created.conversation, ...prev]);
    setActiveConvId(created.conversation.id);
    setMessages([]);
    setSelectedCitation(null);
  }

  async function handleSend(e: FormEvent) {
    e.preventDefault();
    if (!question.trim() || !activeConvId || sending) return;

    const text = question.trim();
    setQuestion("");
    setError(null);
    setSending(true);

    const optimisticUserMsg: ChatMessage = {
      id: `temp-u-${Date.now()}`,
      role: "user",
      content: text,
      created_at: new Date().toISOString(),
    };
    const streamMsgId = `temp-a-${Date.now()}`;
    const optimisticAssistantMsg: ChatMessage = {
      id: streamMsgId,
      role: "assistant",
      content: "",
      agent_steps: [],
      sources: [],
      created_at: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, optimisticUserMsg, optimisticAssistantMsg]);

    try {
      await api.askQuestionStream(
        {
          workspaceId,
          conversationId: activeConvId,
          question: text,
          agentMode,
          auditMode,
          documentIds: selectedDocumentIds.length > 0 ? selectedDocumentIds : undefined,
        },
        {
          onStep: (step) => {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === streamMsgId
                  ? { ...m, agent_steps: [...(m.agent_steps ?? []), step] }
                  : m,
              ),
            );
          },
          onToken: (token) => {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === streamMsgId ? { ...m, content: m.content + token } : m,
              ),
            );
          },
          onDone: (res) => {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === streamMsgId
                  ? {
                      ...m,
                      id: res.messageId,
                      content: res.answer,
                      agent_steps: res.agentSteps,
                      sources: res.sources,
                    }
                  : m,
              ),
            );
          },
        },
      );
    } catch (err) {
      setMessages((prev) => prev.filter((m) => m.id !== streamMsgId));
      setError(err instanceof Error ? err.message : "Failed to get answer");
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="flex h-full flex-col bg-stone-50">
      <div className="flex items-center justify-between border-b border-stone-200 bg-white px-5 py-2.5">
        <div className="flex items-center gap-2">
          <select
            value={activeConvId ?? ""}
            onChange={(e) => setActiveConvId(e.target.value)}
            className="rounded-md border border-stone-300 bg-white px-2.5 py-1 text-xs font-medium text-stone-800 focus:border-stone-900 focus:outline-none"
          >
            {conversations.map((c) => (
              <option key={c.id} value={c.id}>
                {c.title}
              </option>
            ))}
          </select>
          <button
            onClick={handleNewChat}
            className="inline-flex items-center gap-1 rounded-md border border-stone-300 bg-white px-2.5 py-1 text-xs font-medium text-stone-700 hover:bg-stone-100"
          >
            <Plus className="h-3.5 w-3.5" /> New
          </button>
          <span className="hidden text-[11px] text-stone-500 md:inline">
            {selectedDocumentIds.length > 0
              ? `Scoped to ${selectedDocumentIds.length} selected doc(s)`
              : "Searching all indexed docs"}
          </span>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setAuditMode((v) => !v)}
            className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-xs font-medium transition ${
              auditMode
                ? "border-emerald-700 bg-emerald-50 text-emerald-800"
                : "border-stone-200 bg-white text-stone-600 hover:bg-stone-100"
            }`}
            title="Validate claims against uploaded documents"
          >
            <ShieldCheck className="h-3.5 w-3.5" />
            {auditMode ? "Audit / Verify: ON" : "Audit / Verify"}
          </button>

          <div className="flex rounded-md border border-stone-200 bg-stone-100 p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setAgentMode(true)}
              className={`rounded px-2.5 py-1 font-medium transition ${
                agentMode ? "bg-white text-stone-900 shadow-sm" : "text-stone-500 hover:text-stone-800"
              }`}
            >
              Agent Mode
            </button>
            <button
              type="button"
              onClick={() => setAgentMode(false)}
              className={`rounded px-2.5 py-1 font-medium transition ${
                !agentMode ? "bg-white text-stone-900 shadow-sm" : "text-stone-500 hover:text-stone-800"
              }`}
            >
              Direct Search
            </button>
          </div>
        </div>
      </div>

      <div className="flex flex-1 overflow-hidden">
        <div className="flex-1 space-y-5 overflow-y-auto px-6 py-6">
          {messages.length === 0 && (
            <div className="mx-auto mt-16 max-w-lg rounded-xl border border-stone-200 bg-white p-6 text-center shadow-sm">
              <BookOpen className="mx-auto h-6 w-6 text-stone-700" />
              <h3 className="mt-3 text-sm font-semibold text-stone-900">
                Document Research Agent Ready
              </h3>
              <p className="mt-1 text-xs leading-relaxed text-stone-500">
                Ask factual, comparative, or analytical questions across your uploaded documents.
                Every claim is verified against retrieved passages with page-level citations.
              </p>
            </div>
          )}

          {messages.map((msg) => (
            <div
              key={msg.id}
              className={`flex ${msg.role === "user" ? "justify-end" : "justify-start"}`}
            >
              <div
                className={`max-w-3xl rounded-xl px-4 py-3 text-sm ${
                  msg.role === "user"
                    ? "bg-stone-900 text-white"
                    : "border border-stone-200 bg-white text-stone-800 shadow-sm"
                }`}
              >
                {msg.agent_steps && msg.agent_steps.length > 0 && (
                  <div className="mb-2.5 flex flex-wrap gap-1.5 border-b border-stone-100 pb-2">
                    {msg.agent_steps.map((step, i) => (
                      <span
                        key={i}
                        className="inline-flex items-center gap-1 rounded bg-stone-100 px-2 py-0.5 text-[11px] text-stone-600"
                      >
                        <CheckCircle2 className="h-3 w-3 text-emerald-700" />
                        <span className="font-mono text-[10px] text-stone-800">{step.tool}</span>
                        <span>• {step.summary}</span>
                      </span>
                    ))}
                  </div>
                )}

                {msg.role === "assistant" ? (
                  <MarkdownMessage content={msg.content} />
                ) : (
                  <div className="whitespace-pre-wrap leading-relaxed">{msg.content}</div>
                )}

                {msg.sources && msg.sources.length > 0 && (
                  <div className="mt-3 flex flex-wrap gap-1.5 border-t border-stone-100 pt-2.5">
                    {msg.sources.map((src) => (
                      <button
                        key={src.chunkId}
                        onClick={() => setSelectedCitation(src)}
                        className={`rounded-md border px-2 py-1 text-[11px] font-medium transition ${
                          selectedCitation?.chunkId === src.chunkId
                            ? "border-stone-900 bg-stone-900 text-white"
                            : "border-stone-200 bg-stone-50 text-stone-700 hover:border-stone-400"
                        }`}
                      >
                        [{src.citationOrder}] {src.documentName} • p.{src.page}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          ))}

          {sending && (
            <div className="text-xs font-medium text-stone-500">
              {agentMode
                ? "Agent is querying workspace documents and verifying citations..."
                : "Searching indexed passages..."}
            </div>
          )}

          {error && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
              {error}
            </div>
          )}
        </div>

        {selectedCitation && (
          <aside className="w-80 overflow-y-auto border-l border-stone-200 bg-white p-4">
            <div className="flex items-center justify-between border-b border-stone-200 pb-2.5">
              <span className="text-xs font-semibold text-stone-900">
                Source [{selectedCitation.citationOrder}]
              </span>
              <button
                onClick={() => setSelectedCitation(null)}
                className="rounded p-1 text-stone-400 hover:bg-stone-100 hover:text-stone-700"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
            <p className="mt-3 text-xs font-semibold text-stone-900">
              {selectedCitation.documentName}
            </p>
            <p className="text-[11px] text-stone-500">
              Page {selectedCitation.page}
              {selectedCitation.similarityScore > 0
                ? ` • Relevance ${(selectedCitation.similarityScore * 100).toFixed(0)}%`
                : ""}
            </p>
            <div className="mt-3 rounded-lg border border-stone-200 bg-stone-50 p-3 text-xs leading-relaxed text-stone-700">
              {selectedCitation.excerpt}...
            </div>
          </aside>
        )}
      </div>

      <form onSubmit={handleSend} className="border-t border-stone-200 bg-white p-4">
        <div className="flex items-center gap-2 rounded-lg border border-stone-300 bg-stone-50 px-3 py-1.5 focus-within:border-stone-900 focus-within:bg-white">
          <input
            type="text"
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder="Ask a question across your workspace documents..."
            className="flex-1 bg-transparent py-1.5 text-sm text-stone-900 placeholder-stone-400 focus:outline-none"
          />
          <button
            type="submit"
            disabled={sending || !question.trim()}
            className="inline-flex h-8 w-8 items-center justify-center rounded-md bg-stone-900 text-white transition hover:bg-stone-800 disabled:opacity-40"
            title="Send question"
          >
            <ArrowUp className="h-4 w-4" />
          </button>
        </div>
      </form>
    </div>
  );
}
