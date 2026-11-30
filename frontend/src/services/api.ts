import type {
  AgentStep,
  ChatMessage,
  CitationSource,
  Conversation,
  DocumentItem,
  User,
  Workspace,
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

  createWorkspace(name: string) {
    return apiFetch<{ workspace: Workspace }>("/workspaces", {
      method: "POST",
      body: JSON.stringify({ name }),
    });
  },

  listDocuments(workspaceId: string) {
    return apiFetch<{ documents: DocumentItem[] }>(
      `/documents?workspaceId=${encodeURIComponent(workspaceId)}`,
    );
  },

  async uploadBatch(workspaceId: string, files: File[]): Promise<void> {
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

    await apiFetch("/documents/complete-upload", {
      method: "POST",
      body: JSON.stringify({
        workspaceId,
        documentIds: uploads.map((u) => u.documentId),
      }),
    });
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
};
