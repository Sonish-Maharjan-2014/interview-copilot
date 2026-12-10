"""Gemini client access plus shared helpers for latency tuning, retries and error mapping."""

from __future__ import annotations

import asyncio
from collections.abc import AsyncIterator, Callable
from functools import lru_cache

from fastapi import Header, HTTPException
from google import genai
from google.genai import errors as genai_errors
from google.genai import types

from . import config

ConfigBuilder = Callable[[bool], types.GenerateContentConfig]


@lru_cache(maxsize=8)
def _client_for(key: str) -> genai.Client:
    return genai.Client(api_key=key)


def resolve_client(header_key: str | None) -> genai.Client:
    """Use the key sent by the browser, falling back to GEMINI_API_KEY from .env."""
    key = (header_key or "").strip() or config.GEMINI_API_KEY
    if not key:
        raise HTTPException(
            status_code=401,
            detail="No Gemini API key. Set GEMINI_API_KEY in .env or enter it in Settings.",
        )
    return _client_for(key)


def require_client(x_gemini_key: str | None = Header(default=None)) -> genai.Client:
    """FastAPI dependency: fails with 401 when no key is available."""
    return resolve_client(x_gemini_key)


def lazy_client(x_gemini_key: str | None = Header(default=None)) -> Callable[[], genai.Client]:
    """FastAPI dependency for routes that only sometimes need Gemini."""
    return lambda: resolve_client(x_gemini_key)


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


def to_http_error(exc: Exception) -> HTTPException:
    if isinstance(exc, HTTPException):
        return exc
    if isinstance(exc, genai_errors.APIError):
        return HTTPException(status_code=exc.code or 502, detail=exc.message or str(exc))
    return HTTPException(status_code=502, detail=str(exc))


def _rejects_thinking(exc: genai_errors.ClientError) -> bool:
    return "think" in (exc.message or "").lower()


async def generate(
    client: genai.Client, model: str, contents: list | str, build_config: ConfigBuilder
) -> types.GenerateContentResponse:
    """generate_content that retries without thinking settings if the model rejects them."""
    try:
        return await client.aio.models.generate_content(
            model=model, contents=contents, config=build_config(True)
        )
    except genai_errors.ClientError as exc:
        if not _rejects_thinking(exc):
            raise
        return await client.aio.models.generate_content(
            model=model, contents=contents, config=build_config(False)
        )


async def _open_stream(
    client: genai.Client, model: str, contents: list | str, cfg: types.GenerateContentConfig
) -> tuple[types.GenerateContentResponse | None, AsyncIterator[types.GenerateContentResponse]]:
    # Errors only surface on the first chunk, so prime it to report proper HTTP errors.
    for attempt in range(3):
        try:
            stream = await client.aio.models.generate_content_stream(
                model=model, contents=contents, config=cfg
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
    raise RuntimeError("unreachable")


async def open_text_stream(
    client: genai.Client, model: str, contents: list | str, build_config: ConfigBuilder
) -> AsyncIterator[str]:
    """Start a streaming generation and return an iterator of text chunks.

    Raises before returning if the request fails, so callers can respond with an HTTP error.
    """
    try:
        first, stream = await _open_stream(client, model, contents, build_config(True))
    except genai_errors.ClientError as exc:
        if not _rejects_thinking(exc):
            raise
        first, stream = await _open_stream(client, model, contents, build_config(False))

    async def chunks() -> AsyncIterator[str]:
        if first is None:
            return
        if first.text:
            yield first.text
        try:
            async for chunk in stream:
                if chunk.text:
                    yield chunk.text
        except Exception as exc:  # noqa: BLE001 - surface mid-stream failures to the user
            yield f"\n\n> ⚠️ Stream error: {exc}"

    return chunks()
