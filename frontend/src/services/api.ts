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

export interface UploadFileProgress {
  documentId: string;
  filename: string;
  loaded: number;
  total: number;
  percent: number;
  speedBps: number;
  status: "uploading" | "verifying" | "done" | "error";
  error?: string;
}

function putFileWithProgress(
  url: string,
  file: File,
  mimeType: string,
  onProgress: (loaded: number, total: number, speedBps: number) => void,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const startedAt = performance.now();
    xhr.open("PUT", url, true);
    xhr.setRequestHeader("Content-Type", mimeType);

    xhr.upload.onprogress = (evt) => {
      const total = evt.lengthComputable && evt.total > 0 ? evt.total : file.size;
      const elapsedSec = Math.max(0.05, (performance.now() - startedAt) / 1000);
      const speedBps = evt.loaded / elapsedSec;
      onProgress(evt.loaded, total, speedBps);
    };

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        const elapsedSec = Math.max(0.05, (performance.now() - startedAt) / 1000);
        onProgress(file.size, file.size, file.size / elapsedSec);
        resolve();
      } else {
        reject(new Error(`Storage upload failed (${xhr.status})`));
      }
    };

    xhr.onerror = () => reject(new Error("Network error while uploading to storage"));
    xhr.send(file);
  });
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || "");
      const comma = result.indexOf(",");
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(new Error(`Failed reading ${file.name}`));
    reader.readAsDataURL(file);
  });
}

function postJsonWithProgress<T>(
  url: string,
  payload: unknown,
  token: string | null,
  rawSize: number,
  onProgress: (loaded: number, total: number, speedBps: number) => void,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const startedAt = performance.now();
    xhr.open("POST", url, true);
    xhr.setRequestHeader("Content-Type", "application/json");
    if (token) xhr.setRequestHeader("Authorization", `Bearer ${token}`);

    xhr.upload.onprogress = (evt) => {
      const total = evt.lengthComputable && evt.total > 0 ? evt.total : rawSize;
      const elapsedSec = Math.max(0.05, (performance.now() - startedAt) / 1000);
      onProgress(Math.min(rawSize, evt.loaded), rawSize, evt.loaded / elapsedSec);
    };

    xhr.onload = () => {
      try {
        const json = JSON.parse(xhr.responseText || "{}");
        if (xhr.status >= 200 && xhr.status < 300) {
          resolve(json as T);
        } else {
          reject(new Error(json?.error?.message || `Upload failed (${xhr.status})`));
        }
      } catch {
        reject(new Error(`Upload failed (${xhr.status})`));
      }
    };

    xhr.onerror = () => reject(new Error("Network error during upload"));
    xhr.send(JSON.stringify(payload));
  });
}

const DIRECT_FAST_PATH_BYTES = 10 * 1024 * 1024;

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

  async uploadBatch(
    workspaceId: string,
    files: File[],
    onProgress?: (progress: UploadFileProgress) => void,
  ): Promise<string[]> {
    const fastFiles = files.filter((f) => f.size <= DIRECT_FAST_PATH_BYTES);
    const largeFiles = files.filter((f) => f.size > DIRECT_FAST_PATH_BYTES);

    const fastPromise = Promise.all(
      fastFiles.map(async (file) => {
        const tempId = `fast-${file.name}-${file.size}-${Math.random().toString(36).slice(2, 7)}`;
        onProgress?.({
          documentId: tempId,
          filename: file.name,
          loaded: 0,
          total: file.size,
          percent: 5,
          speedBps: 0,
          status: "uploading",
        });
        try {
          const contentBase64 = await fileToBase64(file);
          const res = await postJsonWithProgress<{ documentId: string; status: string }>(
            `${API_BASE}/documents/upload-direct`,
            {
              workspaceId,
              filename: file.name,
              mimeType: file.type || "application/octet-stream",
              contentBase64,
            },
            authToken,
            file.size,
            (loaded, total, speedBps) => {
              onProgress?.({
                documentId: tempId,
                filename: file.name,
                loaded,
                total,
                percent: Math.min(95, Math.round((loaded / Math.max(1, total)) * 95)),
                speedBps,
                status: loaded >= total ? "verifying" : "uploading",
              });
            },
          );
          onProgress?.({
            documentId: tempId,
            filename: file.name,
            loaded: file.size,
            total: file.size,
            percent: 100,
            speedBps: 0,
            status: "done",
          });
          return res.documentId;
        } catch (err) {
          onProgress?.({
            documentId: tempId,
            filename: file.name,
            loaded: 0,
            total: file.size,
            percent: 0,
            speedBps: 0,
            status: "error",
            error: err instanceof Error ? err.message : `Failed uploading ${file.name}`,
          });
          throw err;
        }
      }),
    );

    const largePromise = (async () => {
      if (largeFiles.length === 0) return [] as string[];
      const meta = largeFiles.map((f) => ({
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
          const file = largeFiles[idx];
          onProgress?.({
            documentId: u.documentId,
            filename: u.filename,
            loaded: 0,
            total: file.size,
            percent: 0,
            speedBps: 0,
            status: "uploading",
          });

          try {
            await putFileWithProgress(u.uploadUrl, file, u.mimeType, (loaded, total, speedBps) => {
              onProgress?.({
                documentId: u.documentId,
                filename: u.filename,
                loaded,
                total,
                percent: Math.min(99, Math.round((loaded / Math.max(1, total)) * 100)),
                speedBps,
                status: "uploading",
              });
            });

            onProgress?.({
              documentId: u.documentId,
              filename: u.filename,
              loaded: file.size,
              total: file.size,
              percent: 100,
              speedBps: 0,
              status: "verifying",
            });

            await apiFetch("/documents/complete-upload", {
              method: "POST",
              body: JSON.stringify({
                workspaceId,
                documentIds: [u.documentId],
              }),
            });

            onProgress?.({
              documentId: u.documentId,
              filename: u.filename,
              loaded: file.size,
              total: file.size,
              percent: 100,
              speedBps: 0,
              status: "done",
            });
          } catch (err) {
            const msg = err instanceof Error ? err.message : `Failed uploading ${u.filename}`;
            onProgress?.({
              documentId: u.documentId,
              filename: u.filename,
              loaded: 0,
              total: file.size,
              percent: 0,
              speedBps: 0,
              status: "error",
              error: msg,
            });
            throw err;
          }
        }),
      );

      return uploads.map((u) => u.documentId);
    })();

    const [fastIds, largeIds] = await Promise.all([fastPromise, largePromise]);
    return [...fastIds, ...largeIds];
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
