from collections.abc import AsyncIterator

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import StreamingResponse
from google import genai

from ..gemini import require_client, to_http_error
from ..schemas import AnswerRequest
from ..services.answering import stream_answer

router = APIRouter(prefix="/api", tags=["answers"])


@router.post("/answer", response_class=StreamingResponse)
async def answer(req: AnswerRequest, client: genai.Client = Depends(require_client)) -> StreamingResponse:
    if not req.question.strip():
        raise HTTPException(status_code=400, detail="Question is empty")
    try:
        chunks = await stream_answer(client, req)
    except Exception as exc:  # noqa: BLE001
        raise to_http_error(exc) from exc

    async def body() -> AsyncIterator[bytes]:
        async for text in chunks:
            yield text.encode()

    return StreamingResponse(body(), media_type="text/plain; charset=utf-8")
