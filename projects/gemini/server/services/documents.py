"""Text extraction for uploaded CVs and previous-work reference documents."""

from __future__ import annotations

import io
import mimetypes
import re
from collections.abc import Callable
from pathlib import Path

from fastapi import HTTPException
from google import genai
from google.genai import types
from starlette.concurrency import run_in_threadpool

from .. import config, gemini, prompts
from ..schemas import ExtractedDocument

TEXT_EXTS = {
    ".txt", ".md", ".markdown", ".rst", ".csv", ".tsv", ".json", ".yaml", ".yml", ".xml", ".html",
    ".htm", ".tex", ".log", ".py", ".js", ".ts", ".tsx", ".jsx", ".java", ".kt", ".go", ".rs", ".c",
    ".h", ".cpp", ".hpp", ".cs", ".rb", ".php", ".swift", ".sql", ".sh", ".ipynb",
}
IMAGE_EXTS = {".png", ".jpg", ".jpeg", ".webp", ".heic"}
IMAGE_MIMES = {"image/png", "image/jpeg", "image/webp", "image/heic", "image/heif"}
# PDFs with less text than this are probably scanned, so Gemini reads them instead.
MIN_PDF_TEXT = 200


def pdf_text(data: bytes) -> str:
    from pypdf import PdfReader

    reader = PdfReader(io.BytesIO(data))
    text = "\n\n".join((page.extract_text() or "").strip() for page in reader.pages)
    text = re.sub(r"[ \t]{2,}", " ", text)
    lines = "\n".join(line.strip() for line in text.splitlines())
    return re.sub(r"\n\s*\n\s*\n+", "\n\n", lines).strip()


def docx_text(data: bytes) -> str:
    import docx

    doc = docx.Document(io.BytesIO(data))
    parts = [p.text for p in doc.paragraphs if p.text.strip()]
    for table in doc.tables:
        for row in table.rows:
            parts.append(" | ".join(cell.text.strip() for cell in row.cells))
    return "\n".join(parts).strip()


async def gemini_text(client: genai.Client, data: bytes, mime: str) -> str:
    model = config.TRANSCRIBE_MODEL

    def build_config(with_thinking: bool) -> types.GenerateContentConfig:
        return types.GenerateContentConfig(
            temperature=0.0,
            thinking_config=gemini.thinking_config(model, fast=True) if with_thinking else None,
        )

    contents = [prompts.EXTRACT_PROMPT, types.Part.from_bytes(data=data, mime_type=mime)]
    resp = await gemini.generate(client, model, contents, build_config)
    return (resp.text or "").strip()


async def _read_pdf(name: str, data: bytes, get_client: Callable[[], genai.Client]) -> tuple[str, str]:
    try:
        text = await run_in_threadpool(pdf_text, data)
    except Exception:  # noqa: BLE001 - damaged/unusual PDFs: let Gemini try
        text = ""
    if len(text) >= MIN_PDF_TEXT:
        return text, "pdf"
    try:
        return await gemini_text(get_client(), data, "application/pdf"), "gemini"
    except Exception as exc:  # noqa: BLE001
        if text:
            return text, "pdf"
        detail = getattr(exc, "detail", None) or getattr(exc, "message", None) or exc
        raise HTTPException(status_code=422, detail=f"Could not read {name}: {detail}") from exc


async def extract_document(
    name: str, data: bytes, content_type: str | None, get_client: Callable[[], genai.Client]
) -> ExtractedDocument:
    if not data:
        raise HTTPException(status_code=400, detail=f"{name} is empty")
    if len(data) > config.MAX_UPLOAD_BYTES:
        raise HTTPException(status_code=413, detail=f"{name} is larger than 15 MB")

    ext = Path(name).suffix.lower()
    mime = content_type or mimetypes.guess_type(name)[0] or ""

    if ext == ".pdf" or mime == "application/pdf":
        text, method = await _read_pdf(name, data, get_client)
    elif ext == ".docx":
        text, method = await run_in_threadpool(docx_text, data), "docx"
    elif mime in IMAGE_MIMES or ext in IMAGE_EXTS:
        image_mime = mime if mime in IMAGE_MIMES else mimetypes.guess_type(name)[0] or "image/png"
        text, method = await gemini_text(get_client(), data, image_mime), "gemini"
    elif ext in TEXT_EXTS or mime.startswith("text/"):
        text, method = data.decode("utf-8", errors="replace").strip(), "text"
    else:
        raise HTTPException(
            status_code=415,
            detail=f"Unsupported file type for {name}. Use PDF, DOCX, TXT/MD, code or an image.",
        )

    if not text:
        raise HTTPException(status_code=422, detail=f"No text could be extracted from {name}")
    return ExtractedDocument(
        name=name,
        text=text[: config.MAX_DOC_CHARS],
        chars=min(len(text), config.MAX_DOC_CHARS),
        method=method,
        truncated=len(text) > config.MAX_DOC_CHARS,
    )
