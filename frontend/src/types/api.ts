export interface User {
  id: string;
  name: string;
  email: string;
}

export interface Workspace {
  id: string;
  name: string;
  role: string;
}

export interface DocumentItem {
  id: string;
  workspace_id: string;
  filename: string;
  file_extension: string;
  file_size: number;
  status: "pending_upload" | "queued" | "processing" | "indexed" | "failed";
  page_count: number | null;
  progress_percent: number;
  error_message: string | null;
  created_at: string;
}

export interface CitationSource {
  documentId: string;
  documentName: string;
  page: number;
  chunkId: string;
  citationOrder: number;
  similarityScore: number;
  excerpt: string;
}

export interface AgentStep {
  tool: string;
  summary: string;
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  agent_steps?: AgentStep[];
  sources?: CitationSource[];
  created_at: string;
}

export interface Conversation {
  id: string;
  workspace_id: string;
  title: string;
  created_at: string;
}
