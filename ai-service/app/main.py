from __future__ import annotations

from typing import Optional
from fastapi import FastAPI, Header, HTTPException
from pydantic import BaseModel

from app.agent.research_agent import run_research_agent
from app.config.settings import settings
from app.db.pool import pool

app = FastAPI(title="DocuMind AI Service", version="1.0.0")


class ChatRequest(BaseModel):
    workspaceId: str
    question: str
    agentMode: bool = True
    history: Optional[list[dict]] = None


@app.get("/health")
def health():
    try:
        with pool.connection() as conn:
            with conn.cursor() as cur:
                cur.execute("SELECT 1")
        return {"status": "ok"}
    except Exception as exc:
        raise HTTPException(status_code=503, detail=str(exc))


@app.post("/internal/chat")
def internal_chat(
    body: ChatRequest,
    x_service_token: Optional[str] = Header(default=None),
):
    if x_service_token != settings.ai_service_token:
        raise HTTPException(status_code=401, detail="Invalid internal service token")

    try:
        return run_research_agent(
            workspace_id=body.workspaceId,
            question=body.question,
            agent_mode=body.agentMode,
            history=body.history,
        )
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Agent execution failed: {exc}")
