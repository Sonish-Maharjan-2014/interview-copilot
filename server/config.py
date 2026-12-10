"""Application settings loaded from the environment / .env file."""

from __future__ import annotations

import os
from pathlib import Path

from dotenv import load_dotenv

ROOT_DIR = Path(__file__).resolve().parent.parent
load_dotenv(ROOT_DIR / ".env")

FRONTEND_DIST = ROOT_DIR / "frontend" / "dist"

GEMINI_API_KEY = os.getenv("GEMINI_API_KEY", "").strip()
TRANSCRIBE_MODEL = os.getenv("TRANSCRIBE_MODEL", "gemini-2.5-flash")
ANSWER_MODEL = os.getenv("ANSWER_MODEL", "gemini-2.5-flash")
FALLBACK_MODELS = ["gemini-2.5-flash", "gemini-2.5-flash-lite", "gemini-2.5-pro"]

MAX_AUDIO_BYTES = 8 * 1024 * 1024
MAX_UPLOAD_BYTES = 15 * 1024 * 1024
MAX_DOC_CHARS = 200_000
# Total characters of reference documents sent with each answer (~75k tokens).
REFERENCE_BUDGET_CHARS = int(os.getenv("REFERENCE_BUDGET_CHARS", "300000"))
