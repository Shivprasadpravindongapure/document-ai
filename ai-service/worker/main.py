from __future__ import annotations

import json
import os
import socket
import threading
import time
from pathlib import Path
from typing import Optional

from app.chunking.chunker import chunk_pages
from app.config.settings import settings
from app.db.pool import pool
from app.embeddings.embedder import embed_texts, warmup_embedder
from app.extraction.extractor import extract_document, iter_pdf_batches
from app.storage.s3 import download_to_temp_file

WORKER_ID = f"{socket.gethostname()}-{os.getpid()}"


def _update_progress(job_id: str, percent: int) -> None:
    with pool.connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                UPDATE processing_jobs
                SET progress_percent = %s,
                    locked_at = NOW(),
                    updated_at = NOW()
                WHERE id = %s
                """,
                (max(0, min(100, percent)), job_id),
            )
        conn.commit()


def _copy_chunks_batch(
    doc_id: str,
    workspace_id: str,
    chunks: list,
    vectors: list[list[float]],
    chunk_offset: int,
    page_count_so_far: int,
) -> int:
    """Bulk-insert a batch of chunks + embeddings via PostgreSQL COPY."""
    if not chunks:
        return chunk_offset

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
                            doc_id,
                            workspace_id,
                            chunk_offset + idx,
                            chunk.page_number,
                            chunk.section_title,
                            chunk.content,
                            vec_str,
                            json.dumps({"token_count": chunk.token_count}),
                        )
                    )
            cur.execute(
                "UPDATE documents SET page_count = %s, updated_at = NOW() WHERE id = %s",
                (page_count_so_far, doc_id),
            )
        conn.commit()
    return chunk_offset + len(chunks)


def _claim_next_job(worker_tag: str) -> Optional[dict]:
    with pool.connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                WITH next_job AS (
                    SELECT j.id
                    FROM processing_jobs j
                    JOIN documents d ON d.id = j.document_id
                    WHERE j.status = 'queued'
                       OR (j.status = 'processing' AND j.locked_at < NOW() - INTERVAL '15 minutes')
                    ORDER BY COALESCE(d.file_size, 0) ASC, j.created_at ASC
                    LIMIT 1
                    FOR UPDATE OF j SKIP LOCKED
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
                (worker_tag,),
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


def _process_job(job: dict, worker_tag: str) -> None:
    tmp_path: Optional[Path] = None
    job_id = job["job_id"]
    doc_id = job["document_id"]

    try:
        _update_progress(job_id, 5)
        tmp_path = download_to_temp_file(job["storage_key"], job["file_extension"])
        _update_progress(job_id, 15)

        # Clear any partial chunks from a prior failed/retried attempt
        with pool.connection() as conn:
            with conn.cursor() as cur:
                cur.execute("DELETE FROM document_chunks WHERE document_id = %s", (doc_id,))
            conn.commit()

        chunk_offset = 0
        total_pages = 0

        if job["file_extension"].lower() == ".pdf":
            for batch_pages, pages_done, doc_total in iter_pdf_batches(tmp_path, batch_size=40):
                total_pages = doc_total
                if batch_pages:
                    batch_chunks = chunk_pages(batch_pages, target_tokens=800, overlap_tokens=120)
                    if batch_chunks:
                        vectors = embed_texts([c.content for c in batch_chunks], batch_size=128)
                        chunk_offset = _copy_chunks_batch(
                            doc_id,
                            job["workspace_id"],
                            batch_chunks,
                            vectors,
                            chunk_offset,
                            pages_done,
                        )
                pct = 15 + int((pages_done / max(1, doc_total)) * 80)
                _update_progress(job_id, pct)
        else:
            def on_extract_progress(done: int, total: int) -> None:
                pct = 15 + int((done / max(1, total)) * 35)
                _update_progress(job_id, pct)

            pages = extract_document(tmp_path, job["file_extension"], on_progress=on_extract_progress)
            total_pages = len(pages)
            if pages:
                chunks = chunk_pages(pages, target_tokens=800, overlap_tokens=120)
                batch_size = 64
                for i in range(0, len(chunks), batch_size):
                    batch_chunks = chunks[i : i + batch_size]
                    vectors = embed_texts([c.content for c in batch_chunks], batch_size=batch_size)
                    chunk_offset = _copy_chunks_batch(
                        doc_id,
                        job["workspace_id"],
                        batch_chunks,
                        vectors,
                        chunk_offset,
                        total_pages,
                    )
                    pct = 55 + int((min(len(chunks), i + batch_size) / max(1, len(chunks))) * 40)
                    _update_progress(job_id, pct)

        if chunk_offset == 0:
            raise ValueError("No extractable text found in document")

        with pool.connection() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    """
                    UPDATE documents
                    SET status = 'indexed',
                        page_count = %s,
                        error_message = NULL,
                        updated_at = NOW()
                    WHERE id = %s
                    """,
                    (max(1, total_pages), doc_id),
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

        print(f"[{worker_tag}] Indexed {job['filename']} ({chunk_offset} chunks, {total_pages} pp.)")

    except Exception as exc:
        err_msg = str(exc)[:500]
        print(f"[{worker_tag}] Job {job_id} failed: {err_msg}")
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


def _worker_loop(worker_tag: str) -> None:
    while True:
        try:
            job = _claim_next_job(worker_tag)
            if job:
                _process_job(job, worker_tag)
            else:
                time.sleep(settings.worker_poll_interval_seconds)
        except Exception as exc:
            print(f"[{worker_tag}] Worker loop error: {exc}")
            time.sleep(settings.worker_poll_interval_seconds)


def run_worker(concurrency: int = 2) -> None:
    print(f"DocuMind Ingestion Worker started ({WORKER_ID}, concurrency={concurrency})")
    try:
        warmup_embedder()
    except Exception as exc:
        print(f"[{WORKER_ID}] Embedder warmup warning: {exc}")

    threads = [
        threading.Thread(
            target=_worker_loop,
            args=(f"{WORKER_ID}-t{i}",),
            name=f"documind-worker-{i}",
            daemon=True,
        )
        for i in range(1, concurrency + 1)
    ]
    for t in threads:
        t.start()
    for t in threads:
        t.join()


if __name__ == "__main__":
    run_worker()
