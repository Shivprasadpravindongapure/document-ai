import { useEffect, useState, type FormEvent } from "react";
import { ArrowUp, Bot } from "lucide-react";
import { MarkdownMessage } from "../../components/MarkdownMessage";
import { api } from "../../services/api";

interface PublicAgentPageProps {
  agentId: string;
  embed?: boolean;
}

export function PublicAgentPage({ agentId, embed = false }: PublicAgentPageProps) {
  const [agent, setAgent] = useState<{
    id: string;
    name: string;
    description: string;
    welcomeMessage: string;
    primaryColor: string;
    avatarUrl: string;
  } | null>(null);
  const [messages, setMessages] = useState<Array<{ role: "user" | "assistant"; content: string }>>(
    [],
  );
  const [conversationId, setConversationId] = useState<string | undefined>(undefined);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api
      .getPublicAgent(agentId)
      .then((res) => {
        setAgent(res.agent);
        setMessages([{ role: "assistant", content: res.agent.welcomeMessage }]);
      })
      .catch((err) => setError(err instanceof Error ? err.message : "Agent not found"));
  }, [agentId]);

  async function handleSend(e: FormEvent) {
    e.preventDefault();
    if (!input.trim() || sending) return;
    const q = input.trim();
    setInput("");
    setMessages((prev) => [...prev, { role: "user", content: q }]);
    setSending(true);
    try {
      const res = await api.chatPublicAgent(
        agentId,
        q,
        messages.slice(-4),
        embed ? "iframe" : "web",
        conversationId,
      );
      if (res.conversationId) setConversationId(res.conversationId);
      setMessages((prev) => [...prev, { role: "assistant", content: res.answer }]);
    } catch {
      setMessages((prev) => [
        ...prev,
        { role: "assistant", content: "Unable to respond right now. Please try again." },
      ]);
    } finally {
      setSending(false);
    }
  }

  if (error) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-stone-50 text-sm text-red-700">
        {error}
      </div>
    );
  }

  if (!agent) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-stone-50 text-xs text-stone-500">
        Loading agent...
      </div>
    );
  }

  const card = (
    <div
      className={
        embed
          ? "flex h-screen w-full flex-col overflow-hidden bg-white"
          : "flex h-[640px] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-stone-200 bg-white shadow-sm"
      }
    >
      <div
        className="flex items-center gap-2.5 px-5 py-3.5 text-white"
        style={{ backgroundColor: agent.primaryColor }}
      >
        {agent.avatarUrl ? (
          <img
            src={agent.avatarUrl}
            alt={agent.name}
            className="h-7 w-7 rounded-full object-cover"
          />
        ) : (
          <Bot className="h-4 w-4" />
        )}
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <h1 className="truncate text-sm font-semibold">{agent.name}</h1>
            <span className="h-2 w-2 shrink-0 rounded-full bg-emerald-400" title="Online" />
          </div>
          {agent.description && <p className="truncate text-[11px] opacity-85">{agent.description}</p>}
        </div>
      </div>

      <div className="flex-1 space-y-3 overflow-y-auto bg-stone-50 p-5">
        {messages.map((m, i) => (
          <div key={i} className={`flex ${m.role === "user" ? "justify-end" : "justify-start"}`}>
            <div
              className={`max-w-lg rounded-xl px-4 py-2.5 text-sm ${
                m.role === "user"
                  ? "text-white"
                  : "border border-stone-200 bg-white text-stone-800"
              }`}
              style={m.role === "user" ? { backgroundColor: agent.primaryColor } : undefined}
            >
              {m.role === "assistant" ? <MarkdownMessage content={m.content} /> : m.content}
            </div>
          </div>
        ))}
        {sending && <p className="text-xs text-stone-400">Searching knowledge base...</p>}
      </div>

      <form onSubmit={handleSend} className="flex gap-2 border-t border-stone-200 bg-white p-3">
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder={`Ask ${agent.name}...`}
          className="flex-1 rounded-lg border border-stone-300 px-3 py-2 text-sm text-stone-900 focus:border-stone-900 focus:outline-none"
        />
        <button
          type="submit"
          disabled={sending || !input.trim()}
          className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-white disabled:opacity-40"
          style={{ backgroundColor: agent.primaryColor }}
        >
          <ArrowUp className="h-4 w-4" />
        </button>
      </form>
    </div>
  );

  if (embed) return card;

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-stone-100 p-4">
      {card}
    </div>
  );
}
