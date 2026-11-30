-- DocuMind AI Migration 003: Per-Agent Knowledge Base, Branding, API Keys & Analytics

ALTER TABLE agents
    ADD COLUMN IF NOT EXISTS avatar_url TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS tone_style TEXT NOT NULL DEFAULT 'professional',
    ADD COLUMN IF NOT EXISTS api_key_hash TEXT;

-- Strict per-agent knowledge base mapping (explicit opt-in for Document Workspace docs)
CREATE TABLE IF NOT EXISTS agent_knowledge_sources (
    agent_id UUID NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
    document_id UUID NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    source_type TEXT NOT NULL DEFAULT 'agent_upload'
        CHECK (source_type IN ('agent_upload', 'linked_document')),
    granted_by UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (agent_id, document_id)
);

CREATE INDEX IF NOT EXISTS idx_agent_kb_agent ON agent_knowledge_sources (agent_id);
CREATE INDEX IF NOT EXISTS idx_agent_kb_document ON agent_knowledge_sources (document_id);

-- Public / Embed / API / WhatsApp conversation tracking per agent
CREATE TABLE IF NOT EXISTS agent_conversations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    agent_id UUID NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
    channel TEXT NOT NULL DEFAULT 'web'
        CHECK (channel IN ('web', 'widget', 'iframe', 'api', 'whatsapp')),
    visitor_session_id TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_agent_conversations_agent
    ON agent_conversations (agent_id, created_at DESC);

CREATE TABLE IF NOT EXISTS agent_messages (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    agent_conversation_id UUID NOT NULL REFERENCES agent_conversations(id) ON DELETE CASCADE,
    role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
    content TEXT NOT NULL,
    latency_ms INTEGER,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_agent_messages_conv
    ON agent_messages (agent_conversation_id, created_at ASC);
