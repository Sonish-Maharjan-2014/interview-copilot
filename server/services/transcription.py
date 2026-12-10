"""Speech-to-text for short meeting audio phrases."""

from __future__ import annotations

import json

from google import genai
from google.genai import types

from .. import gemini, prompts
from ..schemas import Transcription


async def transcribe_audio(
    client: genai.Client, audio: bytes, mime_type: str, model: str, language: str, recent: str
) -> Transcription:
    def build_config(with_thinking: bool) -> types.GenerateContentConfig:
        return types.GenerateContentConfig(
            temperature=0.0,
            response_mime_type="application/json",
            response_json_schema=prompts.TRANSCRIBE_SCHEMA,
            thinking_config=gemini.thinking_config(model, fast=True) if with_thinking else None,
        )

    contents = [
        prompts.transcribe_prompt(language, recent),
        types.Part.from_bytes(data=audio, mime_type=mime_type),
    ]
    resp = await gemini.generate(client, model, contents, build_config)

    try:
        parsed = json.loads(resp.text or "{}")
    except json.JSONDecodeError:
        parsed = {"text": (resp.text or "").strip(), "is_question": False}
    return Transcription(
        text=str(parsed.get("text", "")).strip(),
        is_question=bool(parsed.get("is_question", False)),
    )
