from __future__ import annotations

from typing import Optional
from app.db.pool import pool
from app.embeddings.embedder import embed_query


def list_workspace_documents(workspace_id: str) -> list[dict]:
    with pool.connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT id, filename, file_extension, page_count, file_size, created_at
                FROM documents
                WHERE workspace_id = %s AND status = 'indexed'
                ORDER BY created_at DESC
                """,
                (workspace_id,),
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
    query_vec = embed_query(query)
    doc_filter = "AND dc.document_id = ANY(%s::uuid[])" if document_ids else ""

    with pool.connection() as conn:
        with conn.cursor() as cur:
            # 1. Vector similarity top 20
            vec_params: list = [query_vec, workspace_id]
            if document_ids:
                vec_params.append(document_ids)
            vec_params.append(query_vec)

            cur.execute(
                f"""
                SELECT dc.id, dc.document_id, d.filename, dc.page_number,
                       dc.section_title, dc.content,
                       1 - (dc.embedding <=> %s::vector) AS vec_score
                FROM document_chunks dc
                INNER JOIN documents d ON d.id = dc.document_id
                WHERE dc.workspace_id = %s
                  AND d.status = 'indexed'
                  {doc_filter}
                ORDER BY dc.embedding <=> %s::vector
                LIMIT 20
                """,
                vec_params,
            )
            vec_rows = cur.fetchall()

            # 2. Full-text keyword search top 20
            fts_params: list = [query, workspace_id]
            if document_ids:
                fts_params.append(document_ids)
            fts_params.append(query)

            cur.execute(
                f"""
                SELECT dc.id, dc.document_id, d.filename, dc.page_number,
                       dc.section_title, dc.content,
                       ts_rank_cd(dc.content_tsv, websearch_to_tsquery('english', %s)) AS fts_score
                FROM document_chunks dc
                INNER JOIN documents d ON d.id = dc.document_id
                WHERE dc.workspace_id = %s
                  AND d.status = 'indexed'
                  AND dc.content_tsv @@ websearch_to_tsquery('english', %s)
                  {doc_filter}
                ORDER BY fts_score DESC
                LIMIT 20
                """,
                [query, workspace_id, query] + ([document_ids] if document_ids else []),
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

    ranked_ids = sorted(rrf_scores.keys(), key=lambda c: rrf_scores[c], reverse=True)[:top_k]
    return [chunk_map[cid] for cid in ranked_ids]


def read_page_range(
    workspace_id: str,
    document_id: str,
    start_page: int,
    end_page: int,
) -> list[dict]:
    safe_start = max(1, start_page)
    safe_end = min(safe_start + 4, max(safe_start, end_page))

    with pool.connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT dc.id, dc.document_id, d.filename, dc.page_number,
                       dc.section_title, dc.content
                FROM document_chunks dc
                INNER JOIN documents d ON d.id = dc.document_id
                WHERE dc.workspace_id = %s
                  AND dc.document_id = %s
                  AND d.status = 'indexed'
                  AND dc.page_number BETWEEN %s AND %s
                ORDER BY dc.page_number ASC, dc.chunk_index ASC
                LIMIT 12
                """,
                (workspace_id, document_id, safe_start, safe_end),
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


def get_document_outline(workspace_id: str, document_id: str) -> list[dict]:
    return read_page_range(workspace_id, document_id, 1, 3)
