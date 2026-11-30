-- DocuMind AI Migration 002: Workspace Types & Embeddable Agents

ALTER TABLE workspaces
    ADD COLUMN IF NOT EXISTS workspace_type TEXT NOT NULL DEFAULT 'document'
    CHECK (workspace_type IN ('document', 'agent'));

-- Embeddable / Shareable Custom Agents (tied to a user's workspace)
CREATE TABLE IF NOT EXISTS agents (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    owner_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    system_prompt TEXT NOT NULL DEFAULT '',
    welcome_message TEXT NOT NULL DEFAULT 'Hello! Ask me anything about my knowledge base.',
    primary_color TEXT NOT NULL DEFAULT '#1c1917',
    alignment TEXT NOT NULL DEFAULT 'right' CHECK (alignment IN ('left', 'right')),
    is_public BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_agents_owner ON agents (owner_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_agents_workspace ON agents (workspace_id);
