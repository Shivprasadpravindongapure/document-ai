from __future__ import annotations

import csv
import io
import json
import re
from dataclasses import dataclass
from pathlib import Path
from typing import Callable, Optional

import fitz  # PyMuPDF
import openpyxl
import pytesseract
import yaml
from bs4 import BeautifulSoup
from docx import Document as DocxDocument
from ebooklib import ITEM_DOCUMENT, epub
from odf import teletype
from odf.opendocument import load as load_odt
from PIL import Image
from pptx import Presentation
from striprtf.striprtf import rtf_to_text


@dataclass
class ExtractedPage:
    page_number: int
    text: str
    section_title: Optional[str] = None


def _normalize_text(text: str) -> str:
    text = text.replace("\x00", "")
    text = re.sub(r"[ \t]+", " ", text)
    text = re.sub(r"\n{3,}", "\n\n", text)
    return text.strip()


def _extract_pdf(
    path: Path,
    on_progress: Optional[Callable[[int, int], None]] = None,
) -> list[ExtractedPage]:
    pages: list[ExtractedPage] = []
    with fitz.open(str(path)) as doc:
        total = len(doc)
        for idx, page in enumerate(doc, start=1):
            text = page.get_text("text") or ""
            if len(text.strip()) < 30:
                try:
                    pix = page.get_pixmap(dpi=200)
                    img = Image.open(io.BytesIO(pix.tobytes("png")))
                    ocr_text = pytesseract.image_to_string(img)
                    if len(ocr_text.strip()) > len(text.strip()):
                        text = ocr_text
                    del pix, img
                except Exception:
                    # Keep native text if Tesseract is unavailable or page is blank
                    pass

            cleaned = _normalize_text(text)
            if cleaned:
                pages.append(ExtractedPage(page_number=idx, text=cleaned))

            if on_progress and (idx % 5 == 0 or idx == total):
                on_progress(idx, total)
    return pages


def _extract_docx(path: Path) -> list[ExtractedPage]:
    doc = DocxDocument(str(path))
    parts: list[str] = []
    for p in doc.paragraphs:
        if p.text.strip():
            parts.append(p.text.strip())
    for table in doc.tables:
        for row in table.rows:
            cells = [c.text.strip() for c in row.cells if c.text.strip()]
            if cells:
                parts.append(" | ".join(cells))
    full = _normalize_text("\n".join(parts))
    return [ExtractedPage(page_number=1, text=full)] if full else []


def _extract_odt(path: Path) -> list[ExtractedPage]:
    doc = load_odt(str(path))
    text = _normalize_text(teletype.extractText(doc.text))
    return [ExtractedPage(page_number=1, text=text)] if text else []


def _extract_rtf(path: Path) -> list[ExtractedPage]:
    raw = path.read_text(encoding="utf-8", errors="replace")
    text = _normalize_text(rtf_to_text(raw))
    return [ExtractedPage(page_number=1, text=text)] if text else []


def _extract_pptx(path: Path) -> list[ExtractedPage]:
    prs = Presentation(str(path))
    pages: list[ExtractedPage] = []
    for idx, slide in enumerate(prs.slides, start=1):
        texts: list[str] = []
        title: Optional[str] = None
        if slide.shapes.title and slide.shapes.title.text.strip():
            title = slide.shapes.title.text.strip()
        for shape in slide.shapes:
            if shape.has_text_frame:
                t = shape.text_frame.text.strip()
                if t:
                    texts.append(t)
        cleaned = _normalize_text("\n".join(texts))
        if cleaned:
            pages.append(ExtractedPage(page_number=idx, text=cleaned, section_title=title))
    return pages


def _extract_xlsx(path: Path) -> list[ExtractedPage]:
    wb = openpyxl.load_workbook(str(path), read_only=True, data_only=True)
    pages: list[ExtractedPage] = []
    try:
        for idx, sheet_name in enumerate(wb.sheetnames, start=1):
            ws = wb[sheet_name]
            rows_text: list[str] = []
            for row in ws.iter_rows(values_only=True):
                vals = [str(v).strip() for v in row if v is not None and str(v).strip()]
                if vals:
                    rows_text.append(" | ".join(vals))
            cleaned = _normalize_text("\n".join(rows_text))
            if cleaned:
                pages.append(
                    ExtractedPage(page_number=idx, text=cleaned, section_title=sheet_name)
                )
    finally:
        wb.close()
    return pages


def _extract_delimited(path: Path, delimiter: str) -> list[ExtractedPage]:
    pages: list[ExtractedPage] = []
    batch: list[str] = []
    page_num = 1
    with path.open("r", encoding="utf-8", errors="replace", newline="") as f:
        reader = csv.reader(f, delimiter=delimiter)
        for row in reader:
            vals = [c.strip() for c in row if c.strip()]
            if vals:
                batch.append(" | ".join(vals))
            if len(batch) >= 100:
                pages.append(ExtractedPage(page_number=page_num, text="\n".join(batch)))
                batch = []
                page_num += 1
    if batch:
        pages.append(ExtractedPage(page_number=page_num, text="\n".join(batch)))
    return pages


def _extract_markup(path: Path, parser: str) -> list[ExtractedPage]:
    raw = path.read_text(encoding="utf-8", errors="replace")
    soup = BeautifulSoup(raw, parser)
    for tag in soup(["script", "style", "noscript"]):
        tag.decompose()
    text = _normalize_text(soup.get_text(separator="\n"))
    return [ExtractedPage(page_number=1, text=text)] if text else []


def _extract_epub(path: Path) -> list[ExtractedPage]:
    book = epub.read_epub(str(path))
    pages: list[ExtractedPage] = []
    idx = 1
    for item in book.get_items_of_type(ITEM_DOCUMENT):
        soup = BeautifulSoup(item.get_content(), "html.parser")
        text = _normalize_text(soup.get_text(separator="\n"))
        if text:
            pages.append(ExtractedPage(page_number=idx, text=text))
            idx += 1
    return pages


def _extract_structured_or_text(path: Path, ext: str) -> list[ExtractedPage]:
    raw = path.read_text(encoding="utf-8", errors="replace")
    if ext == ".json":
        try:
            obj = json.loads(raw)
            raw = json.dumps(obj, indent=2, ensure_ascii=False)
        except Exception:
            pass
    elif ext in {".yaml", ".yml"}:
        try:
            obj = yaml.safe_load(raw)
            if obj is not None:
                raw = yaml.safe_dump(obj, sort_keys=False, allow_unicode=True)
        except Exception:
            pass

    lines = raw.splitlines()
    pages: list[ExtractedPage] = []
    # Split very large text/log/latex files into ~150-line virtual pages for citation precision
    chunk_size = 150
    for i in range(0, max(1, len(lines)), chunk_size):
        slice_text = _normalize_text("\n".join(lines[i : i + chunk_size]))
        if slice_text:
            pages.append(ExtractedPage(page_number=(i // chunk_size) + 1, text=slice_text))
    return pages


def extract_document(
    path: Path,
    extension: str,
    on_progress: Optional[Callable[[int, int], None]] = None,
) -> list[ExtractedPage]:
    ext = extension.lower()
    if ext == ".pdf":
        return _extract_pdf(path, on_progress=on_progress)
    if ext == ".docx":
        return _extract_docx(path)
    if ext == ".odt":
        return _extract_odt(path)
    if ext == ".rtf":
        return _extract_rtf(path)
    if ext == ".pptx":
        return _extract_pptx(path)
    if ext == ".xlsx":
        return _extract_xlsx(path)
    if ext == ".csv":
        return _extract_delimited(path, ",")
    if ext == ".tsv":
        return _extract_delimited(path, "\t")
    if ext in {".html", ".htm"}:
        return _extract_markup(path, "html.parser")
    if ext == ".xml":
        return _extract_markup(path, "xml")
    if ext == ".epub":
        return _extract_epub(path)

    # .txt, .md, .mdx, .tex, .bib, .rst, .adoc, .json, .jsonl, .yaml, .yml, .toml, .log
    return _extract_structured_or_text(path, ext)
