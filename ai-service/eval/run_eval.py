from __future__ import annotations

import json
import statistics
import time
import uuid
from pathlib import Path

from app.agent.research_agent import run_research_agent
from app.chunking.chunker import chunk_pages
from app.db.pool import pool
from app.embeddings.embedder import embed_texts
from app.extraction.extractor import extract_document
from app.retrieval.hybrid import search_hybrid

EVAL_DIR = Path(__file__).resolve().parent
CORPUS_DIR = EVAL_DIR / "corpus"
DATASET_PATH = EVAL_DIR / "dataset.json"
REPORT_PATH = EVAL_DIR / "last_report.json"

NO_ANSWER_PHRASES = (
    "could not find",
    "not found",
    "does not contain",
    "do not contain",
    "does not mention",
    "do not mention",
    "no mention",
    "does not specify",
    "do not specify",
    "does not state",
    "do not state",
    "insufficient",
    "not mentioned",
    "no information",
    "not provided",
    "not specified",
    "not available",
    "missing",
    "cannot determine",
)


def _seed_eval_workspace(workspace_id: str, user_id: str) -> None:
    with pool.connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                INSERT INTO users (id, name, email, password_hash)
                VALUES (%s, 'Eval Runner', %s, 'eval_not_for_login')
                """,
                (user_id, f"eval-{user_id[:8]}@documind.local"),
            )
            cur.execute(
                """
                INSERT INTO workspaces (id, name, owner_id, workspace_type)
                VALUES (%s, 'RAG Eval Workspace', %s, 'document')
                """,
                (workspace_id, user_id),
            )
            cur.execute(
                """
                INSERT INTO workspace_members (workspace_id, user_id, role)
                VALUES (%s, %s, 'owner')
                """,
                (workspace_id, user_id),
            )

            for file_path in sorted(CORPUS_DIR.iterdir()):
                if not file_path.is_file():
                    continue
                doc_id = str(uuid.uuid4())
                ext = file_path.suffix.lower()
                pages = extract_document(file_path, ext)
                chunks = chunk_pages(pages, target_tokens=800, overlap_tokens=120)
                vectors = embed_texts([c.content for c in chunks])

                cur.execute(
                    """
                    INSERT INTO documents (
                        id, workspace_id, uploaded_by, filename, storage_key,
                        mime_type, file_extension, file_size, status, page_count
                    ) VALUES (%s, %s, %s, %s, %s, 'text/plain', %s, %s, 'indexed', %s)
                    """,
                    (
                        doc_id,
                        workspace_id,
                        user_id,
                        file_path.name,
                        f"eval/{workspace_id}/{file_path.name}",
                        ext,
                        file_path.stat().st_size,
                        len(pages),
                    ),
                )

                rows = [
                    (
                        doc_id,
                        workspace_id,
                        c.chunk_index,
                        c.page_number,
                        c.section_title,
                        c.content,
                        vec,
                        json.dumps({"token_count": c.token_count}),
                    )
                    for c, vec in zip(chunks, vectors)
                ]
                cur.executemany(
                    """
                    INSERT INTO document_chunks (
                        document_id, workspace_id, chunk_index, page_number,
                        section_title, content, embedding, metadata
                    ) VALUES (%s, %s, %s, %s, %s, %s, %s, %s::jsonb)
                    """,
                    rows,
                )
        conn.commit()


def _cleanup_eval_workspace(workspace_id: str, user_id: str) -> None:
    with pool.connection() as conn:
        with conn.cursor() as cur:
            cur.execute("DELETE FROM workspaces WHERE id = %s", (workspace_id,))
            cur.execute("DELETE FROM users WHERE id = %s", (user_id,))
        conn.commit()


def _chunk_matches_gt(chunk: dict, gt_items: list[dict]) -> bool:
    doc_name = chunk.get("documentName", "")
    page = chunk.get("page")
    content_lower = chunk.get("content", "").lower()
    for gt in gt_items:
        if doc_name == gt["documentName"] and page == gt["page"]:
            if all(kw.lower() in content_lower for kw in gt.get("must_contain", [])):
                return True
    return False


def _source_matches_gt(sources: list[dict], gt_items: list[dict]) -> bool:
    for src in sources:
        for gt in gt_items:
            if src.get("documentName") == gt["documentName"] and src.get("page") == gt["page"]:
                return True
    return False


def run_evaluation() -> dict:
    dataset = json.loads(DATASET_PATH.read_text(encoding="utf-8"))
    workspace_id = str(uuid.uuid4())
    user_id = str(uuid.uuid4())

    print(f"Seeding eval corpus into isolated workspace {workspace_id}...")
    _seed_eval_workspace(workspace_id, user_id)

    recall_5_hits = 0
    recall_8_hits = 0
    mrr_scores: list[float] = []
    citation_hits = 0
    answerable_count = 0
    no_answer_hits = 0
    no_answer_count = 0
    latencies_ms: list[int] = []
    details: list[dict] = []

    try:
        for item in dataset:
            q = item["question"]
            gt = item.get("ground_truth", [])
            expect_no_answer = bool(item.get("expect_no_answer", False))

            # 1. Retrieval evaluation
            hits = search_hybrid(workspace_id, q, top_k=8)
            if not expect_no_answer:
                answerable_count += 1
                first_rank = None
                for idx, h in enumerate(hits, start=1):
                    if _chunk_matches_gt(h, gt):
                        first_rank = idx
                        break

                if first_rank is not None:
                    if first_rank <= 5:
                        recall_5_hits += 1
                    if first_rank <= 8:
                        recall_8_hits += 1
                    mrr_scores.append(1.0 / first_rank)
                else:
                    mrr_scores.append(0.0)

            # 2. End-to-end Agent Mode evaluation
            t0 = time.perf_counter()
            res = run_research_agent(workspace_id, q, agent_mode=True)
            elapsed = int((time.perf_counter() - t0) * 1000)
            latencies_ms.append(elapsed)

            ans = res.get("answer", "")
            sources = res.get("sources", [])

            if expect_no_answer:
                no_answer_count += 1
                ans_lower = ans.lower()
                is_refusal = any(p in ans_lower for p in NO_ANSWER_PHRASES)
                if is_refusal:
                    no_answer_hits += 1
                passed = is_refusal
            else:
                cite_ok = _source_matches_gt(sources, gt)
                if cite_ok:
                    citation_hits += 1
                passed = cite_ok

            details.append(
                {
                    "id": item["id"],
                    "category": item["category"],
                    "passed": passed,
                    "latencyMs": elapsed,
                    "sourcesCount": len(sources),
                }
            )
            print(f"[{item['id']}] passed={passed} latency={elapsed}ms sources={len(sources)}")

        sorted_lat = sorted(latencies_ms)
        p50 = int(statistics.median(sorted_lat)) if sorted_lat else 0
        p95 = sorted_lat[min(len(sorted_lat) - 1, int(len(sorted_lat) * 0.95))] if sorted_lat else 0

        report = {
            "totalQuestions": len(dataset),
            "answerableQuestions": answerable_count,
            "noAnswerQuestions": no_answer_count,
            "recallAt5": round(recall_5_hits / max(1, answerable_count), 3),
            "recallAt8": round(recall_8_hits / max(1, answerable_count), 3),
            "mrr": round(sum(mrr_scores) / max(1, len(mrr_scores)), 3),
            "citationCorrectness": round(citation_hits / max(1, answerable_count), 3),
            "noAnswerAccuracy": round(no_answer_hits / max(1, no_answer_count), 3),
            "p50LatencyMs": p50,
            "p95LatencyMs": p95,
            "details": details,
        }
        REPORT_PATH.write_text(json.dumps(report, indent=2), encoding="utf-8")
        print("\n=== RAG EVALUATION SUMMARY ===")
        print(json.dumps({k: v for k, v in report.items() if k != "details"}, indent=2))
        return report
    finally:
        _cleanup_eval_workspace(workspace_id, user_id)


if __name__ == "__main__":
    run_evaluation()
