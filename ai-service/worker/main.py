from __future__ import annotations

import json
import os
import socket
import time
from pathlib import Path
from typing import Optional

from app.chunking.chunker import chunk_pages
from app.config.settings import settings
from app.db.pool import pool
from app.embeddings.embedder import embed_texts, warmup_embedder
from app.extraction.extractor import extract_document
from app.storage.s3 import download_to_temp_file

WORKER_ID = f"{socket.gethostname()}-{os.getpid()}"


def _update_progress(job_id: str, percent: int) -> None:
    with pool.connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                UPDATE processing_jobs
                SET progress_percent = %s, updated_at = NOW()
                WHERE id = %s
                """,
                (max(0, min(100, percent)), job_id),
            )
        conn.commit()


def _claim_next_job() -> Optional[dict]:
    with pool.connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                WITH next_job AS (
                    SELECT j.id
                    FROM processing_jobs j
                    WHERE j.status = 'queued'
                       OR (j.status = 'processing' AND j.locked_at < NOW() - INTERVAL '15 minutes')
                    ORDER BY j.created_at ASC
                    LIMIT 1
                    FOR UPDATE SKIP LOCKED
                )
                UPDATE processing_jobs j
                SET status = 'processing',
                    locked_by = %s,
                    locked_at = NOW(),
                    attempts = j.attempts + 1,
                    updated_at = NOW()
                FROM next_job
                WHERE j.id = next_job.id
                RETURNING j.id, j.document_id, j.attempts, j.max_attempts
                """,
                (WORKER_ID,),
            )
            row = cur.fetchone()
            if not row:
                conn.commit()
                return None

            job_id, doc_id, attempts, max_attempts = row
            cur.execute(
                """
                SELECT workspace_id, filename, storage_key, file_extension
                FROM documents
                WHERE id = %s
                """,
                (doc_id,),
            )
            doc_row = cur.fetchone()
            if not doc_row:
                conn.commit()
                return None

            cur.execute(
                "UPDATE documents SET status = 'processing', updated_at = NOW() WHERE id = %s",
                (doc_id,),
            )
            conn.commit()

            return {
                "job_id": str(job_id),
                "document_id": str(doc_id),
                "attempts": attempts,
                "max_attempts": max_attempts,
                "workspace_id": str(doc_row[0]),
                "filename": doc_row[1],
                "storage_key": doc_row[2],
                "file_extension": doc_row[3],
            }


def _process_job(job: dict) -> None:
    tmp_path: Optional[Path] = None
    job_id = job["job_id"]
    doc_id = job["document_id"]

    try:
        _update_progress(job_id, 5)
        tmp_path = download_to_temp_file(job["storage_key"], job["file_extension"])
        _update_progress(job_id, 20)

        def on_extract_progress(done: int, total: int) -> None:
            pct = 20 + int((done / max(1, total)) * 35)
            _update_progress(job_id, pct)

        pages = extract_document(tmp_path, job["file_extension"], on_progress=on_extract_progress)
        if not pages:
            raise ValueError("No extractable text found in document")

        # Record page_count early so UI shows total pages while embedding runs
        with pool.connection() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    "UPDATE documents SET page_count = %s, updated_at = NOW() WHERE id = %s",
                    (len(pages), doc_id),
                )
            conn.commit()

        _update_progress(job_id, 60)
        chunks = chunk_pages(pages, target_tokens=800, overlap_tokens=120)
        if not chunks:
            raise ValueError("Document produced zero text chunks")

        # Embed in batches and update progress from 60 -> 90
        all_vectors: list[list[float]] = []
        batch_size = 64
        for i in range(0, len(chunks), batch_size):
            batch_texts = [c.content for c in chunks[i : i + batch_size]]
            all_vectors.extend(embed_texts(batch_texts, batch_size=batch_size))
            pct = 60 + int((min(len(chunks), i + batch_size) / len(chunks)) * 30)
            _update_progress(job_id, pct)

        # Idempotent transactional batch replace of chunks
        with pool.connection() as conn:
            with conn.cursor() as cur:
                cur.execute("DELETE FROM document_chunks WHERE document_id = %s", (doc_id,))
                rows_to_insert = [
                    (
                        doc_id,
                        job["workspace_id"],
                        chunk.chunk_index,
                        chunk.page_number,
                        chunk.section_title,
                        chunk.content,
                        vec,
                        json.dumps({"token_count": chunk.token_count}),
                    )
                    for chunk, vec in zip(chunks, all_vectors)
                ]
                cur.executemany(
                    """
                    INSERT INTO document_chunks (
                        document_id, workspace_id, chunk_index, page_number,
                        section_title, content, embedding, metadata
                    ) VALUES (%s, %s, %s, %s, %s, %s, %s, %s::jsonb)
                    """,
                    rows_to_insert,
                )

                cur.execute(
                    """
                    UPDATE documents
                    SET status = 'indexed',
                        page_count = %s,
                        error_message = NULL,
                        updated_at = NOW()
                    WHERE id = %s
                    """,
                    (len(pages), doc_id),
                )
                cur.execute(
                    """
                    UPDATE processing_jobs
                    SET status = 'completed',
                        progress_percent = 100,
                        completed_at = NOW(),
                        updated_at = NOW()
                    WHERE id = %s
                    """,
                    (job_id,),
                )
            conn.commit()

        print(f"[{WORKER_ID}] Indexed {job['filename']} ({len(chunks)} chunks)")

    except Exception as exc:
        err_msg = str(exc)[:500]
        print(f"[{WORKER_ID}] Job {job_id} failed: {err_msg}")
        should_retry = job["attempts"] < job["max_attempts"]
        with pool.connection() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    """
                    UPDATE processing_jobs
                    SET status = %s,
                        error_message = %s,
                        locked_by = NULL,
                        locked_at = NULL,
                        updated_at = NOW()
                    WHERE id = %s
                    """,
                    ("queued" if should_retry else "failed", err_msg, job_id),
                )
                if not should_retry:
                    cur.execute(
                        """
                        UPDATE documents
                        SET status = 'failed',
                            error_message = %s,
                            updated_at = NOW()
                        WHERE id = %s
                        """,
                        (err_msg, doc_id),
                    )
            conn.commit()
    finally:
        if tmp_path and tmp_path.exists():
            tmp_path.unlink(missing_ok=True)


def run_worker() -> None:
    print(f"DocuMind Ingestion Worker started ({WORKER_ID})")
    try:
        warmup_embedder()
    except Exception as exc:
        print(f"[{WORKER_ID}] Embedder warmup warning: {exc}")
    while True:
        try:
            job = _claim_next_job()
            if job:
                _process_job(job)
            else:
                time.sleep(settings.worker_poll_interval_seconds)
        except Exception as exc:
            print(f"[{WORKER_ID}] Worker loop error: {exc}")
            time.sleep(settings.worker_poll_interval_seconds)


if __name__ == "__main__":
    run_worker()
