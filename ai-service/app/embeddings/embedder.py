from __future__ import annotations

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
                _model = TextEmbedding(model_name=settings.embedding_model)
    return _model


def embed_texts(texts: list[str], batch_size: int = 32) -> list[list[float]]:
    """
    Generate 768-dim embeddings locally via ONNX FastEmbed (BAAI/bge-base-en-v1.5).
    No external embedding API key required and ~150MB RAM footprint.
    """
    if not texts:
        return []
    model = _get_model()
    embeddings = model.embed(texts, batch_size=batch_size)
    return [vec.tolist() for vec in embeddings]


def embed_query(query: str) -> list[float]:
    return embed_texts([query], batch_size=1)[0]
