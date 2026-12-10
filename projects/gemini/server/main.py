"""Interview Copilot backend: transcribes meeting audio and streams answers with Gemini."""

from __future__ import annotations

import asyncio
import io
import json
import mimetypes
import os
import re
from functools import lru_cache
from pathlib import Path
from typing import AsyncIterator

from dotenv import load_dotenv
from fastapi import FastAPI, File, Form, Header, HTTPException, UploadFile
from fastapi.responses import FileResponse, JSONResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from google import genai
from google.genai import errors as genai_errors
from google.genai import types
from pydantic import BaseModel, Field
from starlette.concurrency import run_in_threadpool

ROOT = Path(__file__).resolve().parent.parent
load_dotenv(ROOT / ".env")

DEFAULT_TRANSCRIBE_MODEL = os.getenv("TRANSCRIBE_MODEL", "gemini-2.5-flash")
DEFAULT_ANSWER_MODEL = os.getenv("ANSWER_MODEL", "gemini-2.5-flash")
FALLBACK_MODELS = ["gemini-2.5-flash", "gemini-2.5-flash-lite", "gemini-2.5-pro"]
MAX_AUDIO_BYTES = 8 * 1024 * 1024
# Total characters of reference documents sent with each answer (~75k tokens).
REFERENCE_BUDGET_CHARS = int(os.getenv("REFERENCE_BUDGET_CHARS", "300000"))

app = FastAPI(title="Interview Copilot")


@lru_cache(maxsize=8)
def _client_for(key: str) -> genai.Client:
    return genai.Client(api_key=key)


def get_client(header_key: str | None) -> genai.Client:
    key = (header_key or "").strip() or os.getenv("GEMINI_API_KEY", "").strip()
    if not key:
        raise HTTPException(
            status_code=401,
            detail="No Gemini API key. Set GEMINI_API_KEY in .env or enter it in Settings.",
        )
    return _client_for(key)


def thinking_config(model: str, fast: bool) -> types.ThinkingConfig | None:
    """Minimise reasoning latency where the model supports it."""
    if not fast:
        return None
    name = model.lower()
    if "2.5-flash" in name:
        return types.ThinkingConfig(thinking_budget=0)
    if "2.5-pro" in name:
        return types.ThinkingConfig(thinking_budget=128)
    if "gemini-3" in name:
        return types.ThinkingConfig(thinking_level="low")
    return None


def _api_error(exc: Exception) -> HTTPException:
    if isinstance(exc, HTTPException):
        return exc
    if isinstance(exc, genai_errors.APIError):
        return HTTPException(status_code=exc.code or 502, detail=exc.message or str(exc))
    return HTTPException(status_code=502, detail=str(exc))


# --------------------------------------------------------------------------- #
# Routes
# --------------------------------------------------------------------------- #


@app.get("/api/health")
def health() -> dict:
    return {
        "ok": True,
        "server_key": bool(os.getenv("GEMINI_API_KEY", "").strip()),
        "transcribe_model": DEFAULT_TRANSCRIBE_MODEL,
        "answer_model": DEFAULT_ANSWER_MODEL,
    }


@app.get("/api/models")
async def list_models(x_gemini_key: str | None = Header(default=None)) -> dict:
    client = get_client(x_gemini_key)
    names: list[str] = []
    try:
        async for m in await client.aio.models.list():
            actions = getattr(m, "supported_actions", None) or []
            name = (m.name or "").removeprefix("models/")
            if "generateContent" in actions and name.startswith("gemini") and not any(
                bad in name for bad in ("tts", "image", "embedding", "live", "native-audio")
            ):
                names.append(name)
    except Exception:  # noqa: BLE001 - listing is best-effort
        names = []
    return {"models": sorted(set(names)) or FALLBACK_MODELS}


TRANSCRIBE_PROMPT = """You are a meeting transcriber for a live job interview.
{language}
Rules:
- Return an empty string for "text" if there is no intelligible speech (silence, noise, music).
- Never invent words that are not spoken.
- Set "is_question" to true if the speaker is asking the candidate a question or giving
  them a task/prompt that expects a response (e.g. "Tell me about...", "Walk me through...",
  "Aafno barema bhannus", "Tapai le kasari garnu bhayo?").
{context}"""

TRANSCRIPT_LANGUAGES = {
    "auto": "Transcribe the speech in this audio clip verbatim in its original language and script.",
    "en": "Transcribe the speech in this audio clip verbatim in English.",
    "ne-roman": (
        "The conversation may be in Nepali, English, or a mix of both (code-switching). Transcribe it verbatim "
        "in ROMAN NEPALI: write Nepali words in Latin letters the way Nepalis casually type them "
        "(e.g. 'Tapai ko experience kati barsa ko cha?', 'Aafno barema alikati bhannus'). Never use Devanagari. "
        "Keep English words and technical terms in normal English spelling."
    ),
    "ne": (
        "The conversation may be in Nepali, English, or a mix of both. Transcribe Nepali speech verbatim in "
        "Devanagari script; keep English words and technical terms in English (Latin) spelling."
    ),
}

ANSWER_LANGUAGES = {
    "auto": "Answer in the same language and script the interviewer used (Roman Nepali if they used "
    "Roman Nepali, English if English).",
    "en": "Answer in English.",
    "ne-roman": "Answer in natural, conversational ROMAN NEPALI (Nepali written in Latin letters, e.g. "
    "'Maile Acme ma 3 barsa kaam gare'), mixing in English for technical terms like Nepalis naturally "
    "speak in interviews. Never use Devanagari.",
    "ne": "Answer in natural spoken Nepali written in Devanagari script, keeping technical terms in English.",
}

TRANSCRIBE_SCHEMA = {
    "type": "object",
    "properties": {
        "text": {"type": "string"},
        "is_question": {"type": "boolean"},
    },
    "required": ["text", "is_question"],
}


@app.post("/api/transcribe")
async def transcribe(
    audio: UploadFile = File(...),
    model: str = Form(DEFAULT_TRANSCRIBE_MODEL),
    recent: str = Form(""),
    language: str = Form("auto"),
    x_gemini_key: str | None = Header(default=None),
) -> JSONResponse:
    client = get_client(x_gemini_key)
    data = await audio.read()
    if not data:
        raise HTTPException(status_code=400, detail="Empty audio")
    if len(data) > MAX_AUDIO_BYTES:
        raise HTTPException(status_code=413, detail="Audio clip too large")

    context = (
        f"\nRecent conversation (for spelling/context only, do NOT repeat it):\n{recent[-1500:]}"
        if recent.strip()
        else ""
    )
    def make_config(with_thinking: bool) -> types.GenerateContentConfig:
        return types.GenerateContentConfig(
            temperature=0.0,
            response_mime_type="application/json",
            response_json_schema=TRANSCRIBE_SCHEMA,
            thinking_config=thinking_config(model, fast=True) if with_thinking else None,
        )

    contents = [
        TRANSCRIBE_PROMPT.format(
            context=context, language=TRANSCRIPT_LANGUAGES.get(language, TRANSCRIPT_LANGUAGES["auto"])
        ),
        types.Part.from_bytes(data=data, mime_type=audio.content_type or "audio/wav"),
    ]
    try:
        try:
            resp = await client.aio.models.generate_content(
                model=model, contents=contents, config=make_config(True)
            )
        except genai_errors.ClientError as exc:
            if "think" not in (exc.message or "").lower():
                raise
            resp = await client.aio.models.generate_content(
                model=model, contents=contents, config=make_config(False)
            )
    except Exception as exc:  # noqa: BLE001
        raise _api_error(exc) from exc

    try:
        parsed = json.loads(resp.text or "{}")
    except json.JSONDecodeError:
        parsed = {"text": (resp.text or "").strip(), "is_question": False}
    return JSONResponse(
        {
            "text": str(parsed.get("text", "")).strip(),
            "is_question": bool(parsed.get("is_question", False)),
        }
    )


# --------------------------------------------------------------------------- #
# Document upload (CV, previous work references)
# --------------------------------------------------------------------------- #

TEXT_EXTS = {
    ".txt", ".md", ".markdown", ".rst", ".csv", ".tsv", ".json", ".yaml", ".yml", ".xml", ".html",
    ".htm", ".tex", ".log", ".py", ".js", ".ts", ".tsx", ".jsx", ".java", ".kt", ".go", ".rs", ".c",
    ".h", ".cpp", ".hpp", ".cs", ".rb", ".php", ".swift", ".sql", ".sh", ".ipynb",
}
IMAGE_MIMES = {"image/png", "image/jpeg", "image/webp", "image/heic", "image/heif"}
MAX_UPLOAD_BYTES = 15 * 1024 * 1024
MAX_DOC_CHARS = 200_000

EXTRACT_PROMPT = """Extract ALL the text content of this document faithfully, preserving structure as Markdown
(headings, bullet lists, tables). For diagrams, screenshots or charts, add a short [Figure: ...] description.
Output only the extracted content, no commentary."""


def _pdf_text(data: bytes) -> str:
    from pypdf import PdfReader

    reader = PdfReader(io.BytesIO(data))
    text = "\n\n".join((page.extract_text() or "").strip() for page in reader.pages)
    text = re.sub(r"[ \t]{2,}", " ", text)
    return re.sub(r"\n\s*\n\s*\n+", "\n\n", "\n".join(line.strip() for line in text.splitlines())).strip()


def _docx_text(data: bytes) -> str:
    import docx

    doc = docx.Document(io.BytesIO(data))
    parts = [p.text for p in doc.paragraphs if p.text.strip()]
    for table in doc.tables:
        for row in table.rows:
            parts.append(" | ".join(cell.text.strip() for cell in row.cells))
    return "\n".join(parts).strip()


async def _gemini_extract(client: genai.Client, data: bytes, mime: str) -> str:
    resp = await client.aio.models.generate_content(
        model=DEFAULT_TRANSCRIBE_MODEL,
        contents=[EXTRACT_PROMPT, types.Part.from_bytes(data=data, mime_type=mime)],
        config=types.GenerateContentConfig(
            temperature=0.0, thinking_config=thinking_config(DEFAULT_TRANSCRIBE_MODEL, fast=True)
        ),
    )
    return (resp.text or "").strip()


@app.post("/api/extract")
async def extract_document(
    file: UploadFile = File(...),
    x_gemini_key: str | None = Header(default=None),
) -> dict:
    data = await file.read()
    name = file.filename or "document"
    if not data:
        raise HTTPException(status_code=400, detail=f"{name} is empty")
    if len(data) > MAX_UPLOAD_BYTES:
        raise HTTPException(status_code=413, detail=f"{name} is larger than 15 MB")

    ext = Path(name).suffix.lower()
    mime = file.content_type or mimetypes.guess_type(name)[0] or ""
    try:
        if ext == ".pdf" or mime == "application/pdf":
            try:
                text = await run_in_threadpool(_pdf_text, data)
            except Exception:  # noqa: BLE001 - damaged/unusual PDFs: let Gemini try
                text = ""
            method = "pdf"
            # Scanned / image-only PDFs have little extractable text; let Gemini read them.
            if len(text) < 200:
                try:
                    text = await _gemini_extract(get_client(x_gemini_key), data, "application/pdf")
                    method = "gemini"
                except Exception as exc:  # noqa: BLE001
                    if not text:
                        raise HTTPException(
                            status_code=422, detail=f"Could not read {name}: {getattr(exc, 'detail', exc)}"
                        ) from exc
        elif ext == ".docx":
            text, method = await run_in_threadpool(_docx_text, data), "docx"
        elif mime in IMAGE_MIMES or ext in {".png", ".jpg", ".jpeg", ".webp", ".heic"}:
            img_mime = mime if mime in IMAGE_MIMES else mimetypes.guess_type(name)[0] or "image/png"
            text, method = await _gemini_extract(get_client(x_gemini_key), data, img_mime), "gemini"
        elif ext in TEXT_EXTS or mime.startswith("text/"):
            text, method = data.decode("utf-8", errors="replace").strip(), "text"
        else:
            raise HTTPException(
                status_code=415,
                detail=f"Unsupported file type for {name}. Use PDF, DOCX, TXT/MD, code or an image.",
            )
    except HTTPException:
        raise
    except Exception as exc:  # noqa: BLE001
        raise _api_error(exc) from exc

    if not text:
        raise HTTPException(status_code=422, detail=f"No text could be extracted from {name}")
    truncated = len(text) > MAX_DOC_CHARS
    return {"name": name, "text": text[:MAX_DOC_CHARS], "chars": min(len(text), MAX_DOC_CHARS),
            "method": method, "truncated": truncated}


class Turn(BaseModel):
    speaker: str
    text: str


class Document(BaseModel):
    name: str
    text: str


class Profile(BaseModel):
    resume: str = ""
    job: str = ""
    notes: str = ""
    documents: list[Document] = Field(default_factory=list)


class AnswerRequest(BaseModel):
    question: str
    transcript: list[Turn] = Field(default_factory=list)
    profile: Profile = Field(default_factory=Profile)
    model: str = DEFAULT_ANSWER_MODEL
    style: str = "concise"
    language: str = "auto"
    fast: bool = True


STYLE_GUIDE = {
    "concise": "Keep it short: 3-5 bullet talking points, then a 2-4 sentence answer I can say out loud.",
    "detailed": "Give a thorough answer: key points, a well-structured spoken answer (~150-250 words), and likely follow-ups.",
    "star": "Structure behavioural answers with STAR (Situation, Task, Action, Result) using my real experience from the resume.",
    "technical": "Focus on technical depth: approach, trade-offs, complexity, and code (in a fenced block) when relevant.",
}

ANSWER_SYSTEM = """You are a real-time interview assistant helping a job candidate during a live interview.
You see the latest question from the interviewer plus recent transcript and the candidate's background.

Output format (Markdown):
1. First line: a **bold one-line gist** of the best answer.
2. Then the answer, written in the FIRST PERSON as the candidate, natural and conversational to speak aloud.
- Ground answers in the candidate's resume, notes and reference documents of previous work; never invent
  employers, degrees, projects or metrics that aren't there.
- Whenever relevant, cite a concrete example from the reference documents (project name, what I built,
  technologies, my role, measurable results) so the answer sounds specific and experienced.
  End with a small line `📎 Sources: <document names>` when you used any reference document.
  If background is missing, give a strong generic answer and mark placeholders like [your example].
- For coding/system-design questions, outline the approach first, then concise code or a component list.
- If the "question" is just small talk or not actually a question, reply with a brief natural response.
- No preamble like "Great question" or "Here's an answer".
Style: {style}
Language: {language} Keep the `📎 Sources:` line as is."""


def build_answer_prompt(req: AnswerRequest) -> str:
    parts: list[str] = []
    if req.profile.resume.strip():
        parts.append(f"## Candidate resume\n{req.profile.resume.strip()[:30000]}")
    docs = [d for d in req.profile.documents if d.text.strip()]
    if docs:
        budget = REFERENCE_BUDGET_CHARS
        allotted: dict[int, str] = {}
        # Allocate shortest first so unused share flows to longer documents.
        order = sorted(range(len(docs)), key=lambda i: len(docs[i].text))
        for n, i in enumerate(order):
            share = budget // (len(docs) - n)
            allotted[i] = docs[i].text.strip()[:share]
            budget -= len(allotted[i])
        sections = [f"### {d.name}\n{allotted[i]}" for i, d in enumerate(docs)]
        parts.append("## Reference documents of the candidate's previous work\n" + "\n\n".join(sections))
    if req.profile.job.strip():
        parts.append(f"## Job description\n{req.profile.job.strip()[:8000]}")
    if req.profile.notes.strip():
        parts.append(f"## Extra notes from candidate\n{req.profile.notes.strip()[:5000]}")
    if req.transcript:
        lines = "\n".join(f"{t.speaker}: {t.text}" for t in req.transcript[-30:])
        parts.append(f"## Recent transcript\n{lines}")
    parts.append(f"## Interviewer's question to answer now\n{req.question.strip()}")
    return "\n\n".join(parts)


@app.post("/api/answer")
async def answer(req: AnswerRequest, x_gemini_key: str | None = Header(default=None)) -> StreamingResponse:
    if not req.question.strip():
        raise HTTPException(status_code=400, detail="Question is empty")
    client = get_client(x_gemini_key)
    style = STYLE_GUIDE.get(req.style, STYLE_GUIDE["concise"])
    prompt = build_answer_prompt(req)

    def make_config(with_thinking: bool) -> types.GenerateContentConfig:
        return types.GenerateContentConfig(
            system_instruction=ANSWER_SYSTEM.format(
                style=style, language=ANSWER_LANGUAGES.get(req.language, ANSWER_LANGUAGES["auto"])
            ),
            temperature=0.6,
            thinking_config=thinking_config(req.model, req.fast) if with_thinking else None,
        )

    async def open_stream(with_thinking: bool):
        # Errors surface on the first chunk, so prime it here to return proper HTTP errors.
        for attempt in range(3):
            try:
                stream = await client.aio.models.generate_content_stream(
                    model=req.model, contents=prompt, config=make_config(with_thinking)
                )
                try:
                    return await stream.__anext__(), stream
                except StopAsyncIteration:
                    return None, stream
            except genai_errors.ServerError:
                # Transient overload (503) — back off briefly and retry.
                if attempt == 2:
                    raise
                await asyncio.sleep(0.8 * (attempt + 1))

    try:
        try:
            first, stream = await open_stream(True)
        except genai_errors.ClientError as exc:
            # Some models reject specific thinking settings; retry with defaults.
            if "think" not in (exc.message or "").lower():
                raise
            first, stream = await open_stream(False)
    except Exception as exc:  # noqa: BLE001
        raise _api_error(exc) from exc

    async def body() -> AsyncIterator[bytes]:
        if first is not None and first.text:
            yield first.text.encode()
        if first is None:
            return
        try:
            async for chunk in stream:
                if chunk.text:
                    yield chunk.text.encode()
        except Exception as exc:  # noqa: BLE001
            yield f"\n\n> ⚠️ Stream error: {exc}".encode()

    return StreamingResponse(body(), media_type="text/plain; charset=utf-8")


# --------------------------------------------------------------------------- #
# Static frontend
# --------------------------------------------------------------------------- #

STATIC_DIR = ROOT / "web"
app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")


@app.get("/")
def index() -> FileResponse:
    return FileResponse(STATIC_DIR / "index.html")
