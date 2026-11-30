from pathlib import Path
import json
import yaml

from app.chunking.chunker import chunk_pages
from app.extraction.extractor import extract_document


def test_extract_latex_and_chunk(tmp_path: Path):
    tex = tmp_path / "paper.tex"
    tex.write_text(
        "\\section{Introduction}\nDocuMind AI supports LaTeX research papers.\n" * 30,
        encoding="utf-8",
    )
    pages = extract_document(tex, ".tex")
    assert len(pages) >= 1
    assert "DocuMind AI supports LaTeX" in pages[0].text

    chunks = chunk_pages(pages, target_tokens=100, overlap_tokens=20)
    assert len(chunks) >= 2
    assert all(c.page_number >= 1 for c in chunks)


def test_extract_structured_formats(tmp_path: Path):
    j = tmp_path / "data.json"
    j.write_text(json.dumps({"project": "DocuMind", "max_mb": 100}), encoding="utf-8")
    assert "DocuMind" in extract_document(j, ".json")[0].text

    y = tmp_path / "config.yaml"
    y.write_text(yaml.safe_dump({"batch_limit": 20}), encoding="utf-8")
    assert "batch_limit" in extract_document(y, ".yaml")[0].text

    csv_file = tmp_path / "table.csv"
    csv_file.write_text("name,role\nAlice,Engineer\n", encoding="utf-8")
    assert "Alice | Engineer" in extract_document(csv_file, ".csv")[0].text
