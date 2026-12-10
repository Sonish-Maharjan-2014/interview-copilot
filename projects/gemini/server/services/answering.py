"""Streams suggested interview answers."""

from __future__ import annotations

from collections.abc import AsyncIterator

from google import genai
from google.genai import types

from .. import gemini, prompts
from ..schemas import AnswerRequest


async def stream_answer(client: genai.Client, req: AnswerRequest) -> AsyncIterator[str]:
    """Returns a text-chunk iterator; raises immediately if Gemini rejects the request."""
    system = prompts.answer_system_prompt(req.style, req.language)

    def build_config(with_thinking: bool) -> types.GenerateContentConfig:
        return types.GenerateContentConfig(
            system_instruction=system,
            temperature=0.6,
            thinking_config=gemini.thinking_config(req.model, req.fast) if with_thinking else None,
        )

    return await gemini.open_text_stream(client, req.model, prompts.build_answer_prompt(req), build_config)
