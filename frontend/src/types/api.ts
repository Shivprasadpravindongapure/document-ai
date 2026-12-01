export interface User {
  id: string;
  name: string;
  email: string;
  role?: "user" | "admin";
}

export interface AdminOverview {
  kpis: {
    totalUsers: number;
    totalWorkspaces: number;
    documentWorkspaces: number;
    agentWorkspaces: number;
    totalDocuments: number;
    indexedDocuments: number;
    activeJobs: number;
    failedDocuments: number;
    totalAgents: number;
    totalAgentConversations: number;
    totalAgentMessages: number;
    totalDocConversations: number;
  };
  users: Array<{
    id: string;
    name: string;
    email: string;
    created_at: string;
    document_workspace_count: number;
    agent_workspace_count: number;
    document_count: number;
    agent_count: number;
    conversation_count: number;
    last_active_at: string;
  }>;
  incomingDocuments: Array<{
    id: string;
    filename: string;
    file_extension: string;
    file_size: number;
    status: string;
    page_count: number | null;
    error_message: string | null;
    created_at: string;
    updated_at: string;
    workspace_name: string;
    workspace_type: "document" | "agent";
    user_name: string | null;
    user_email: string | null;
    progress_percent: number;
  }>;
  agents: Array<{
    id: string;
    name: string;
    is_public: boolean;
    tone_style: string;
    created_at: string;
    updated_at: string;
    owner_name: string;
    owner_email: string;
    workspace_name: string;
    knowledge_count: number;
    conversation_count: number;
    message_count: number;
  }>;
  events: Array<{
    event_type: string;
    summary: string;
    actor: string;
    level: "info" | "success" | "error";
    created_at: string;
  }>;
}

export interface AdminUserDetails {
  user: { id: string; name: string; email: string; created_at: string };
  workspaces: Array<{ id: string; name: string; workspace_type: "document" | "agent"; role: string; created_at: string }>;
  documents: Array<{
    id: string;
    filename: string;
    status: string;
    file_size: number;
    page_count: number | null;
    error_message: string | null;
    created_at: string;
    workspace_name: string;
    workspace_type: "document" | "agent";
  }>;
  agents: Array<{
    id: string;
    name: string;
    description: string;
    is_public: boolean;
    tone_style: string;
    created_at: string;
    knowledge_count: number;
    conversation_count: number;
  }>;
  conversations: Array<{
    id: string;
    title: string;
    workspace_name: string;
    updated_at: string;
    message_count: number;
  }>;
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
