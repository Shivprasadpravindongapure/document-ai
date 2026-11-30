from __future__ import annotations

from dataclasses import dataclass
from typing import Optional
import tiktoken

from app.extraction.extractor import ExtractedPage

_ENCODING = tiktoken.get_encoding("cl100k_base")


@dataclass
class TextChunk:
    chunk_index: int
    page_number: int
    section_title: Optional[str]
    content: str
    token_count: int


def chunk_pages(
    pages: list[ExtractedPage],
    target_tokens: int = 800,
    overlap_tokens: int = 120,
) -> list[TextChunk]:
    """
    Token-aware sliding-window chunker that preserves page_number and section_title.
    """
    chunks: list[TextChunk] = []
    chunk_idx = 0
    step = max(1, target_tokens - overlap_tokens)

    for page in pages:
        tokens = _ENCODING.encode(page.text)
        if not tokens:
            continue

        if len(tokens) <= target_tokens:
            chunks.append(
                TextChunk(
                    chunk_index=chunk_idx,
                    page_number=page.page_number,
                    section_title=page.section_title,
                    content=page.text,
                    token_count=len(tokens),
                )
            )
            chunk_idx += 1
            continue

        start = 0
        while start < len(tokens):
            end = min(len(tokens), start + target_tokens)
            sub_text = _ENCODING.decode(tokens[start:end]).strip()
            if sub_text:
                chunks.append(
                    TextChunk(
                        chunk_index=chunk_idx,
                        page_number=page.page_number,
                        section_title=page.section_title,
                        content=sub_text,
                        token_count=end - start,
                    )
                )
                chunk_idx += 1
            if end >= len(tokens):
                break
            start += step

    return chunks
