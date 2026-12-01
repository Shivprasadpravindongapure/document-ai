import type {
  AdminOverview,
  AdminUserDetails,
  AgentAnalytics,
  AgentConfig,
  AgentKnowledgeDoc,
  AgentStep,
  ChatMessage,
  CitationSource,
  Conversation,
  DocumentItem,
  User,
  Workspace,
  WorkspaceMember,
} from "../types/api";

const API_BASE = import.meta.env.VITE_API_BASE_URL || "http://localhost:4000/api/v1";

let authToken: string | null = localStorage.getItem("documind_token");

export function setAuthToken(token: string | null): void {
  authToken = token;
  if (token) {
    localStorage.setItem("documind_token", token);
  } else {
    localStorage.removeItem("documind_token");
  }
}

export function getAuthToken(): string | null {
  return authToken;
}

async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (!headers.has("Content-Type") && init.body) {
    headers.set("Content-Type", "application/json");
  }
  if (authToken) {
    headers.set("Authorization", `Bearer ${authToken}`);
  }

  const res = await fetch(`${API_BASE}${path}`, { ...init, headers });
  if (res.status === 204) {
    return undefined as T;
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = data?.error?.message || `Request failed (${res.status})`;
    throw new Error(msg);
  }
  return data as T;
}

export const api = {
  register(payload: { name: string; email: string; password: string }) {
    return apiFetch<{ user: User; defaultWorkspace: Workspace; accessToken: string }>(
      "/auth/register",
      { method: "POST", body: JSON.stringify(payload) },
    );
  },

  login(payload: { email: string; password: string }) {
    return apiFetch<{ user: User; accessToken: string }>("/auth/login", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  me() {
    return apiFetch<{ user: User }>("/me");
  },

  listWorkspaces() {
    return apiFetch<{ workspaces: Workspace[] }>("/workspaces");
  },

  createWorkspace(name: string, workspaceType: "document" | "agent" = "document") {
    return apiFetch<{ workspace: Workspace }>("/workspaces", {
      method: "POST",
      body: JSON.stringify({ name, workspaceType }),
    });
  },

  listWorkspaceMembers(workspaceId: string) {
    return apiFetch<{ members: WorkspaceMember[] }>(`/workspaces/${workspaceId}/members`);
  },

  inviteWorkspaceMember(
    workspaceId: string,
    email: string,
    role: "admin" | "member" | "viewer",
  ) {
    return apiFetch<{ member: WorkspaceMember }>(`/workspaces/${workspaceId}/members`, {
      method: "POST",
      body: JSON.stringify({ email, role }),
    });
  },

  updateWorkspaceMemberRole(
    workspaceId: string,
    userId: string,
    role: "admin" | "member" | "viewer",
  ) {
    return apiFetch<{ member: WorkspaceMember }>(
      `/workspaces/${workspaceId}/members/${userId}`,
      {
        method: "PATCH",
        body: JSON.stringify({ role }),
      },
    );
  },

  removeWorkspaceMember(workspaceId: string, userId: string) {
    return apiFetch<void>(`/workspaces/${workspaceId}/members/${userId}`, {
      method: "DELETE",
    });
  },

  listDocuments(workspaceId: string) {
    return apiFetch<{ documents: DocumentItem[] }>(
      `/documents?workspaceId=${encodeURIComponent(workspaceId)}`,
    );
  },

  async uploadBatch(workspaceId: string, files: File[]): Promise<string[]> {
    const meta = files.map((f) => ({
      filename: f.name,
      mimeType: f.type || "application/octet-stream",
      fileSize: f.size,
    }));

    const { uploads } = await apiFetch<{
      uploads: Array<{
        documentId: string;
        filename: string;
        uploadUrl: string;
        mimeType: string;
      }>;
    }>("/documents/upload-url", {
      method: "POST",
      body: JSON.stringify({ workspaceId, files: meta }),
    });

    await Promise.all(
      uploads.map(async (u, idx) => {
        const putRes = await fetch(u.uploadUrl, {
          method: "PUT",
          headers: { "Content-Type": u.mimeType },
          body: files[idx],
        });
        if (!putRes.ok) {
          throw new Error(`Failed uploading ${u.filename} to storage`);
        }
      }),
    );

    const documentIds = uploads.map((u) => u.documentId);
    await apiFetch("/documents/complete-upload", {
      method: "POST",
      body: JSON.stringify({
        workspaceId,
        documentIds,
      }),
    });
    return documentIds;
  },

  retryDocument(documentId: string) {
    return apiFetch(`/documents/${documentId}/retry`, { method: "POST" });
  },

  deleteDocument(documentId: string) {
    return apiFetch<void>(`/documents/${documentId}`, { method: "DELETE" });
  },

  listConversations(workspaceId: string) {
    return apiFetch<{ conversations: Conversation[] }>(
      `/conversations?workspaceId=${encodeURIComponent(workspaceId)}`,
    );
  },

  createConversation(workspaceId: string, title?: string) {
    return apiFetch<{ conversation: Conversation }>("/conversations", {
      method: "POST",
      body: JSON.stringify({ workspaceId, title }),
    });
  },

  getMessages(conversationId: string) {
    return apiFetch<{ messages: ChatMessage[] }>(`/conversations/${conversationId}/messages`);
  },

  askQuestion(payload: {
    workspaceId: string;
    conversationId: string;
    question: string;
    agentMode: boolean;
    auditMode?: boolean;
    documentIds?: string[];
  }) {
    return apiFetch<{
      messageId: string;
      answer: string;
      sources: CitationSource[];
      agentSteps: AgentStep[];
    }>("/chat", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  async askQuestionStream(
    payload: {
      workspaceId: string;
      conversationId: string;
      question: string;
      agentMode: boolean;
      auditMode?: boolean;
      documentIds?: string[];
    },
    handlers: {
      onStep: (step: AgentStep) => void;
      onToken: (token: string) => void;
      onDone: (res: {
        messageId: string;
        answer: string;
        sources: CitationSource[];
        agentSteps: AgentStep[];
      }) => void;
    },
  ): Promise<void> {
    const res = await fetch(`${API_BASE}/chat/stream`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
      },
      body: JSON.stringify(payload),
    });

    if (!res.ok || !res.body) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data?.error?.message || `Streaming request failed (${res.status})`);
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      const frames = buffer.split("\n\n");
      buffer = frames.pop() ?? "";

      for (const frame of frames) {
        if (!frame.trim()) continue;
        let eventName = "message";
        let dataLine = "";
        for (const line of frame.split("\n")) {
          if (line.startsWith("event: ")) eventName = line.slice(7).trim();
          if (line.startsWith("data: ")) dataLine = line.slice(6);
        }
        if (!dataLine) continue;
        const parsed = JSON.parse(dataLine);
        if (eventName === "step") handlers.onStep(parsed);
        else if (eventName === "token") handlers.onToken(parsed.token ?? "");
        else if (eventName === "done") handlers.onDone(parsed);
        else if (eventName === "error") throw new Error(parsed.message || "Streaming error");
      }
    }
  },

  listAgents(workspaceId: string) {
    return apiFetch<{ agents: AgentConfig[] }>(
      `/agents?workspaceId=${encodeURIComponent(workspaceId)}`,
    );
  },

  createAgent(payload: {
    workspaceId: string;
    name: string;
    description: string;
    systemPrompt: string;
    welcomeMessage: string;
    primaryColor: string;
    alignment: "left" | "right";
    avatarUrl?: string;
    toneStyle?: string;
    isPublic?: boolean;
  }) {
    return apiFetch<{ agent: AgentConfig }>("/agents", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  updateAgent(
    id: string,
    payload: Partial<{
      name: string;
      description: string;
      systemPrompt: string;
      welcomeMessage: string;
      primaryColor: string;
      alignment: "left" | "right";
      avatarUrl: string;
      toneStyle: string;
      isPublic: boolean;
    }>,
  ) {
    return apiFetch<{ agent: AgentConfig }>(`/agents/${id}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    });
  },

  deleteAgent(id: string) {
    return apiFetch<void>(`/agents/${id}`, { method: "DELETE" });
  },

  listAgentKnowledge(agentId: string) {
    return apiFetch<{ documents: AgentKnowledgeDoc[] }>(`/agents/${agentId}/knowledge`);
  },

  attachAgentKnowledge(agentId: string, documentIds: string[]) {
    return apiFetch<{ attached: number }>(`/agents/${agentId}/knowledge/attach`, {
      method: "POST",
      body: JSON.stringify({ documentIds }),
    });
  },

  linkDocumentToAgent(agentId: string, documentId: string) {
    return apiFetch<{ linked: boolean; documentId: string }>(`/agents/${agentId}/knowledge/link`, {
      method: "POST",
      body: JSON.stringify({ documentId }),
    });
  },

  trainAgentText(
    agentId: string,
    payload: {
      title: string;
      content?: string;
      kind: "note" | "qa" | "profile";
      qaPairs?: Array<{ question: string; answer: string }>;
    },
  ) {
    return apiFetch<{ documentId: string; filename: string; status: string }>(
      `/agents/${agentId}/knowledge/text`,
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
    );
  },

  testChatAgent(
    agentId: string,
    question: string,
    history: Array<{ role: "user" | "assistant"; content: string }>,
  ) {
    return apiFetch<{
      answer: string;
      sources: CitationSource[];
      latencyMs: number;
      indexedDocCount: number;
    }>(`/agents/${agentId}/test-chat`, {
      method: "POST",
      body: JSON.stringify({ question, history }),
    });
  },

  unlinkAgentKnowledge(agentId: string, documentId: string) {
    return apiFetch<void>(`/agents/${agentId}/knowledge/${documentId}`, {
      method: "DELETE",
    });
  },

  rotateAgentApiKey(agentId: string) {
    return apiFetch<{ apiKey: string }>(`/agents/${agentId}/api-key`, {
      method: "POST",
    });
  },

  getAgentAnalytics(agentId: string) {
    return apiFetch<{ analytics: AgentAnalytics }>(`/agents/${agentId}/analytics`);
  },

  getAdminOverview() {
    return apiFetch<AdminOverview>("/admin/overview");
  },

  getAdminUserDetails(userId: string) {
    return apiFetch<AdminUserDetails>(`/admin/users/${userId}/details`);
  },

  getPublicAgent(id: string) {
    return apiFetch<{
      agent: {
        id: string;
        name: string;
        description: string;
        welcomeMessage: string;
        primaryColor: string;
        alignment: "left" | "right";
        avatarUrl: string;
      };
    }>(`/public/agents/${id}`);
  },

  chatPublicAgent(
    id: string,
    question: string,
    history: Array<{ role: "user" | "assistant"; content: string }>,
    channel: "web" | "widget" | "iframe" = "web",
    conversationId?: string,
  ) {
    return apiFetch<{ conversationId: string; answer: string; sources: CitationSource[] }>(
      `/public/agents/${id}/chat`,
      {
        method: "POST",
        body: JSON.stringify({ question, history, channel, conversationId }),
      },
    );
  },
};
