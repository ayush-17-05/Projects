from __future__ import annotations

import io
import re
import uuid
from typing import Any

from pypdf import PdfReader


def normalize_whitespace(text: str) -> str:
    text = text.replace("\r\n", "\n").replace("\r", "\n")
    text = re.sub(r"[ \t]+", " ", text)
    text = re.sub(r"\n{3,}", "\n\n", text)
    return text.strip()


def extract_pages_from_bytes(filename: str, data: bytes) -> list[tuple[int | None, str]]:
    """Extract (page_number, text) segments from PDF or plain-text files."""
    lower = filename.lower()
    if lower.endswith(".pdf"):
        reader = PdfReader(io.BytesIO(data))
        pages: list[tuple[int | None, str]] = []
        for idx, page in enumerate(reader.pages, start=1):
            raw = page.extract_text() or ""
            cleaned = normalize_whitespace(raw)
            if cleaned:
                pages.append((idx, cleaned))
        return pages

    # Decode text-based formats (.txt, .md, .csv, .json, etc.)
    decoded = ""
    for enc in ("utf-8", "utf-8-sig", "latin-1"):
        try:
            decoded = data.decode(enc)
            break
        except UnicodeDecodeError:
            continue
    cleaned = normalize_whitespace(decoded)
    return [(None, cleaned)] if cleaned else []


def chunk_text(text: str, chunk_size: int = 650, overlap: int = 120) -> list[str]:
    """Split text into overlapping chunks preferring paragraph/sentence boundaries."""
    cleaned = normalize_whitespace(text)
    if not cleaned:
        return []
    if len(cleaned) <= chunk_size:
        return [cleaned]

    chunks: list[str] = []
    start = 0
    n = len(cleaned)
    safe_overlap = max(0, min(overlap, chunk_size // 2))

    while start < n:
        end = min(n, start + chunk_size)
        if end < n:
            # Prefer breaking on paragraph, newline, sentence end, or space
            window = cleaned[start:end]
            break_pos = -1
            for sep in ("\n\n", "\n", ". ", "? ", "! ", "; ", " "):
                pos = window.rfind(sep)
                if pos >= int(chunk_size * 0.45):
                    break_pos = pos + len(sep)
                    break
            if break_pos > 0:
                end = start + break_pos

        piece = cleaned[start:end].strip()
        if piece:
            chunks.append(piece)

        if end >= n:
            break
        next_start = max(start + 1, end - safe_overlap)
        start = next_start

    return chunks


def build_document_chunks(
    filename: str,
    pages: list[tuple[int | None, str]],
    room_id: str = "global",
    chunk_size: int = 650,
    overlap: int = 120,
    doc_id: str | None = None,
) -> tuple[str, list[dict[str, Any]]]:
    """Convert extracted pages into chunk dicts ready for embedding and indexing."""
    resolved_doc_id = doc_id or f"doc_{uuid.uuid4().hex[:12]}"
    all_chunks: list[dict[str, Any]] = []
    chunk_idx = 0

    for page_num, page_text in pages:
        for piece in chunk_text(page_text, chunk_size=chunk_size, overlap=overlap):
            all_chunks.append(
                {
                    "id": f"{resolved_doc_id}_c{chunk_idx}",
                    "doc_id": resolved_doc_id,
                    "filename": filename,
                    "room_id": room_id,
                    "page": page_num,
                    "chunk_index": chunk_idx,
                    "text": piece,
                }
            )
            chunk_idx += 1

    return resolved_doc_id, all_chunks
