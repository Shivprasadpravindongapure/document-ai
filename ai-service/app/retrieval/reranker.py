from __future__ import annotations

import re
import httpx
from app.config.settings import settings

_WORD_RE = re.compile(r"[a-zA-Z0-9_]+")


def _tokenize(text: str) -> set[str]:
    return {t.lower() for t in _WORD_RE.findall(text) if len(t) > 1}


def rerank_chunks(query: str, chunks: list[dict], top_k: int = 8) -> list[dict]:
    """
    Rerank RRF candidate chunks using Cohere Rerank API (if COHERE_API_KEY is set)
    or a fast, zero-overhead lexical + phrase-overlap + RRF scorer.
    """
    if not chunks:
        return []

    if settings.cohere_api_key:
        try:
            resp = httpx.post(
                "https://api.cohere.com/v2/rerank",
                headers={
                    "Authorization": f"Bearer {settings.cohere_api_key}",
                    "Content-Type": "application/json",
                },
                json={
                    "model": "rerank-v3.5",
                    "query": query,
                    "documents": [c["content"] for c in chunks],
                    "top_n": min(top_k, len(chunks)),
                },
                timeout=8.0,
            )
            if resp.status_code == 200:
                results = resp.json().get("results", [])
                reranked = []
                for r in results:
                    item = dict(chunks[r["index"]])
                    item["similarityScore"] = float(r.get("relevance_score", item.get("similarityScore", 0.0)))
                    reranked.append(item)
                if reranked:
                    return reranked
        except Exception:
            pass

    q_tokens = _tokenize(query)
    q_lower = query.strip().lower()
    if not q_tokens:
        return chunks[:top_k]

    scored: list[tuple[float, dict]] = []
    n = len(chunks)
    for idx, chunk in enumerate(chunks):
        # Preserve original RRF rank prior (1.0 -> 0.0)
        rrf_prior = 1.0 - (idx / max(1, n))
        content = chunk.get("content", "")
        c_lower = content.lower()
        c_tokens = _tokenize(content)

        overlap = len(q_tokens & c_tokens) / max(1, len(q_tokens))
        phrase_bonus = 0.25 if (len(q_lower) >= 4 and q_lower in c_lower) else 0.0
        final_score = 0.55 * overlap + 0.30 * rrf_prior + phrase_bonus
        scored.append((final_score, chunk))

    scored.sort(key=lambda pair: pair[0], reverse=True)
    return [pair[1] for pair in scored[:top_k]]
