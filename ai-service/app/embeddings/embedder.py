from __future__ import annotations

import os
import threading
from fastembed import TextEmbedding
from app.config.settings import settings

_lock = threading.Lock()
_model: TextEmbedding | None = None


def _get_model() -> TextEmbedding:
    global _model
    if _model is None:
        with _lock:
            if _model is None:
                cpu_threads = max(2, (os.cpu_count() or 4) // 2)
                _model = TextEmbedding(
                    model_name=settings.embedding_model,
                    threads=cpu_threads,
                )
    return _model


def embed_texts(texts: list[str], batch_size: int = 128) -> list[list[float]]:
    """
    Generate 768-dim embeddings locally via ONNX FastEmbed (BAAI/bge-base-en-v1.5).
    Uses multi-threaded ONNX Runtime for fast throughput on large documents.
    """
    if not texts:
        return []
    model = _get_model()
    embeddings = model.embed(texts, batch_size=batch_size)
    return [vec.tolist() for vec in embeddings]


def embed_query(query: str) -> list[float]:
    return embed_texts([query], batch_size=1)[0]


def warmup_embedder() -> None:
    """Pre-load the ONNX embedding model in memory on startup."""
    _get_model()
