export interface User {
  id: string;
  name: string;
  email: string;
}

export interface Workspace {
  id: string;
  name: string;
  workspace_type: "document" | "agent";
  role: string;
}

export interface WorkspaceMember {
  user_id: string;
  name: string;
  email: string;
  role: "owner" | "admin" | "member" | "viewer";
  joined_at: string;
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

export interface AgentConfig {
  id: string;
  workspace_id: string;
  name: string;
  description: string;
  system_prompt: string;
  welcome_message: string;
  primary_color: string;
  alignment: "left" | "right";
  avatar_url: string;
  tone_style: string;
  is_public: boolean;
  has_api_key: boolean;
  created_at: string;
}

export interface AgentKnowledgeDoc extends DocumentItem {
  source_type: "agent_upload" | "linked_document";
}

export interface AgentAnalytics {
  totalConversations: number;
  totalMessages: number;
  avgLatencyMs: number;
  channelBreakdown: Array<{ channel: string; count: number }>;
  recentConversations: Array<{
    id: string;
    channel: string;
    created_at: string;
    first_question: string | null;
    message_count: string;
  }>;
}
