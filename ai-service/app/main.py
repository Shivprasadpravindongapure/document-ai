from __future__ import annotations

import base64
import json
import tempfile
import threading
from pathlib import Path
from typing import Optional
from fastapi import FastAPI, Header, HTTPException
from fastapi.responses import StreamingResponse
from pydantic import BaseModel

from app.agent.research_agent import run_research_agent, stream_research_agent
from app.chunking.chunker import chunk_pages
from app.config.settings import settings
from app.db.pool import pool
from app.embeddings.embedder import embed_texts, warmup_embedder
from app.extraction.extractor import ExtractedPage, extract_document, iter_pdf_batches

app = FastAPI(title="DocuMind AI Service", version="1.0.0")


@app.on_event("startup")
def _warmup_on_startup() -> None:
    threading.Thread(target=warmup_embedder, name="embedder-warmup", daemon=True).start()


class IndexTextRequest(BaseModel):
    documentId: str
    workspaceId: str
    title: str
    text: str


class IndexFileRequest(BaseModel):
    documentId: str
    workspaceId: str
    filename: str
    fileExtension: str
    contentBase64: str


class ChatRequest(BaseModel):
    workspaceId: str
    question: str
    agentMode: bool = True
    auditMode: bool = False
    systemPrompt: Optional[str] = None
    toneStyle: Optional[str] = None
    documentIds: Optional[list[str]] = None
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
            custom_system_prompt=body.systemPrompt,
            audit_mode=body.auditMode,
            document_ids=body.documentIds,
            tone_style=body.toneStyle,
        )
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Agent execution failed: {exc}")


@app.post("/internal/chat/stream")
def internal_chat_stream(
    body: ChatRequest,
    x_service_token: Optional[str] = Header(default=None),
):
    if x_service_token != settings.ai_service_token:
        raise HTTPException(status_code=401, detail="Invalid internal service token")

    return StreamingResponse(
        stream_research_agent(
            workspace_id=body.workspaceId,
            question=body.question,
            agent_mode=body.agentMode,
            history=body.history,
            custom_system_prompt=body.systemPrompt,
            audit_mode=body.auditMode,
            document_ids=body.documentIds,
            tone_style=body.toneStyle,
        ),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "X-Accel-Buffering": "no",
        },
    )


@app.post("/internal/index-text")
def internal_index_text(
    body: IndexTextRequest,
    x_service_token: Optional[str] = Header(default=None),
):
    if x_service_token != settings.ai_service_token:
        raise HTTPException(status_code=401, detail="Invalid internal service token")

    chunks = chunk_pages(
        [ExtractedPage(page_number=1, text=body.text, section_title=body.title)]
    )
    if not chunks:
        raise HTTPException(status_code=400, detail="No indexable text provided")

    vectors = embed_texts([c.content for c in chunks])
    with pool.connection() as conn:
        with conn.cursor() as cur:
            for chunk, vec in zip(chunks, vectors):
                vec_str = "[" + ",".join(f"{x:.6f}" for x in vec) + "]"
                cur.execute(
                    """
                    INSERT INTO document_chunks (
                        document_id, workspace_id, chunk_index, page_number, section_title, content, embedding
                    ) VALUES (%s, %s, %s, %s, %s, %s, %s::vector)
                    ON CONFLICT (document_id, chunk_index) DO UPDATE
                    SET content = EXCLUDED.content,
                        embedding = EXCLUDED.embedding
                    """,
                    (
                        body.documentId,
                        body.workspaceId,
                        chunk.chunk_index,
                        chunk.page_number,
                        chunk.section_title,
                        chunk.content,
                        vec_str,
                    ),
                )
            cur.execute(
                """
                UPDATE documents
                SET status = 'indexed', page_count = 1, updated_at = NOW()
                WHERE id = %s
                """,
                (body.documentId,),
            )
        conn.commit()

    return {"indexed": True, "chunks": len(chunks)}


@app.post("/internal/index-file")
def internal_index_file(
    body: IndexFileRequest,
    x_service_token: Optional[str] = Header(default=None),
):
    if x_service_token != settings.ai_service_token:
        raise HTTPException(status_code=401, detail="Invalid internal service token")

    raw_bytes = base64.b64decode(body.contentBase64)
    tmp = tempfile.NamedTemporaryFile(delete=False, suffix=body.fileExtension)
    tmp_path = Path(tmp.name)
    tmp.write(raw_bytes)
    tmp.close()

    try:
        with pool.connection() as conn:
            with conn.cursor() as cur:
                cur.execute("DELETE FROM document_chunks WHERE document_id = %s", (body.documentId,))
            conn.commit()

        chunk_offset = 0
        total_pages = 0

        def copy_batch(chunks: list, vectors: list[list[float]]) -> None:
            nonlocal chunk_offset
            if not chunks:
                return
            with pool.connection() as conn:
                with conn.cursor() as cur:
                    with cur.copy(
                        """
                        COPY document_chunks (
                            document_id, workspace_id, chunk_index, page_number,
                            section_title, content, embedding, metadata
                        ) FROM STDIN
                        """
                    ) as copy:
                        for idx, (chunk, vec) in enumerate(zip(chunks, vectors)):
                            vec_str = "[" + ",".join(f"{x:.6f}" for x in vec) + "]"
                            copy.write_row(
                                (
                                    body.documentId,
                                    body.workspaceId,
                                    chunk_offset + idx,
                                    chunk.page_number,
                                    chunk.section_title,
                                    chunk.content,
                                    vec_str,
                                    json.dumps({"token_count": chunk.token_count}),
                                )
                            )
                conn.commit()
            chunk_offset += len(chunks)

        if body.fileExtension.lower() == ".pdf":
            for batch_pages, _, doc_total in iter_pdf_batches(tmp_path, batch_size=40):
                total_pages = doc_total
                if batch_pages:
                    batch_chunks = chunk_pages(batch_pages, target_tokens=800, overlap_tokens=120)
                    if batch_chunks:
                        vectors = embed_texts([c.content for c in batch_chunks], batch_size=128)
                        copy_batch(batch_chunks, vectors)
        else:
            pages = extract_document(tmp_path, body.fileExtension)
            total_pages = len(pages)
            if pages:
                chunks = chunk_pages(pages, target_tokens=800, overlap_tokens=120)
                for i in range(0, len(chunks), 128):
                    batch_chunks = chunks[i : i + 128]
                    vectors = embed_texts([c.content for c in batch_chunks], batch_size=128)
                    copy_batch(batch_chunks, vectors)

        if chunk_offset == 0:
            raise HTTPException(status_code=400, detail="No extractable text found in document")

        with pool.connection() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    """
                    UPDATE documents
                    SET status = 'indexed', page_count = %s, error_message = NULL, updated_at = NOW()
                    WHERE id = %s
                    """,
                    (max(1, total_pages), body.documentId),
                )
            conn.commit()

        return {"indexed": True, "chunks": chunk_offset, "pages": max(1, total_pages)}
    finally:
        tmp_path.unlink(missing_ok=True)
