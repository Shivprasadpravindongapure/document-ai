from __future__ import annotations

from typing import Optional
from app.config.settings import settings
from app.db.pool import pool
from app.embeddings.embedder import embed_query
from app.retrieval.reranker import rerank_chunks


def list_workspace_documents(
    workspace_id: str,
    document_ids: Optional[list[str]] = None,
) -> list[dict]:
    if document_ids is not None and len(document_ids) == 0:
        return []

    if document_ids is not None:
        where_clause = "id = ANY(%s::uuid[]) AND status IN ('indexed', 'processing')"
        params: list = [document_ids]
    else:
        where_clause = "workspace_id = %s AND status IN ('indexed', 'processing')"
        params = [workspace_id]

    with pool.connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                f"""
                SELECT id, filename, file_extension, page_count, file_size, created_at
                FROM documents
                WHERE {where_clause}
                ORDER BY created_at DESC
                """,
                params,
            )
            rows = cur.fetchall()
            return [
                {
                    "documentId": str(r[0]),
                    "documentName": r[1],
                    "extension": r[2],
                    "pageCount": r[3] or 1,
                    "fileSizeBytes": r[4],
                }
                for r in rows
            ]


def search_hybrid(
    workspace_id: str,
    query: str,
    document_ids: Optional[list[str]] = None,
    top_k: int = 8,
) -> list[dict]:
    if document_ids is not None and len(document_ids) == 0:
        return []

    query_vec = embed_query(query)
    if document_ids is not None:
        scope_filter = "dc.document_id = ANY(%s::uuid[])"
        scope_param: object = document_ids
    else:
        scope_filter = "dc.workspace_id = %s"
        scope_param = workspace_id

    with pool.connection() as conn:
        with conn.cursor() as cur:
            # 1. Vector similarity top 20
            cur.execute(
                f"""
                SELECT dc.id, dc.document_id, d.filename, dc.page_number,
                       dc.section_title, dc.content,
                       1 - (dc.embedding <=> %s::vector) AS vec_score
                FROM document_chunks dc
                INNER JOIN documents d ON d.id = dc.document_id
                WHERE {scope_filter}
                  AND d.status IN ('indexed', 'processing')
                ORDER BY dc.embedding <=> %s::vector
                LIMIT 20
                """,
                [query_vec, scope_param, query_vec],
            )
            vec_rows = cur.fetchall()

            # 2. Full-text keyword search top 20
            cur.execute(
                f"""
                SELECT dc.id, dc.document_id, d.filename, dc.page_number,
                       dc.section_title, dc.content,
                       ts_rank_cd(dc.content_tsv, websearch_to_tsquery('english', %s)) AS fts_score
                FROM document_chunks dc
                INNER JOIN documents d ON d.id = dc.document_id
                WHERE {scope_filter}
                  AND d.status IN ('indexed', 'processing')
                  AND dc.content_tsv @@ websearch_to_tsquery('english', %s)
                ORDER BY fts_score DESC
                LIMIT 20
                """,
                [query, scope_param, query],
            )
            fts_rows = cur.fetchall()

    # 3. Reciprocal Rank Fusion (RRF)
    rrf_scores: dict[str, float] = {}
    chunk_map: dict[str, dict] = {}
    k = 60

    for rank, row in enumerate(vec_rows, start=1):
        cid = str(row[0])
        rrf_scores[cid] = rrf_scores.get(cid, 0.0) + 1.0 / (k + rank)
        chunk_map[cid] = {
            "chunkId": cid,
            "documentId": str(row[1]),
            "documentName": row[2],
            "page": row[3],
            "sectionTitle": row[4],
            "content": row[5],
            "similarityScore": float(row[6] or 0.0),
        }

    for rank, row in enumerate(fts_rows, start=1):
        cid = str(row[0])
        rrf_scores[cid] = rrf_scores.get(cid, 0.0) + 1.0 / (k + rank)
        if cid not in chunk_map:
            chunk_map[cid] = {
                "chunkId": cid,
                "documentId": str(row[1]),
                "documentName": row[2],
                "page": row[3],
                "sectionTitle": row[4],
                "content": row[5],
                "similarityScore": float(row[6] or 0.0),
            }

    candidate_limit = max(top_k, 16) if settings.reranker_enabled else top_k
    ranked_ids = sorted(rrf_scores.keys(), key=lambda c: rrf_scores[c], reverse=True)[:candidate_limit]
    candidates = [chunk_map[cid] for cid in ranked_ids]
    if settings.reranker_enabled:
        return rerank_chunks(query, candidates, top_k=top_k)
    return candidates


def read_page_range(
    workspace_id: str,
    document_id: str,
    start_page: int,
    end_page: int,
    allowed_document_ids: Optional[list[str]] = None,
) -> list[dict]:
    safe_start = max(1, start_page)
    safe_end = min(safe_start + 4, max(safe_start, end_page))
    if allowed_document_ids is not None:
        if document_id not in allowed_document_ids:
            return []
        scope_sql = "dc.document_id = %s"
        scope_params: tuple = (document_id, safe_start, safe_end)
    else:
        scope_sql = "dc.workspace_id = %s AND dc.document_id = %s"
        scope_params = (workspace_id, document_id, safe_start, safe_end)

    with pool.connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                f"""
                SELECT dc.id, dc.document_id, d.filename, dc.page_number,
                       dc.section_title, dc.content
                FROM document_chunks dc
                INNER JOIN documents d ON d.id = dc.document_id
                WHERE {scope_sql}
                  AND d.status = 'indexed'
                  AND dc.page_number BETWEEN %s AND %s
                ORDER BY dc.page_number ASC, dc.chunk_index ASC
                LIMIT 12
                """,
                scope_params,
            )
            rows = cur.fetchall()
            return [
                {
                    "chunkId": str(r[0]),
                    "documentId": str(r[1]),
                    "documentName": r[2],
                    "page": r[3],
                    "sectionTitle": r[4],
                    "content": r[5],
                    "similarityScore": 1.0,
                }
                for r in rows
            ]


def get_document_outline(
    workspace_id: str,
    document_id: str,
    allowed_document_ids: Optional[list[str]] = None,
) -> list[dict]:
    return read_page_range(
        workspace_id,
        document_id,
        1,
        3,
        allowed_document_ids=allowed_document_ids,
    )
