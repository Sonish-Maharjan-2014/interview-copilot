from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from google import genai

from .. import config
from ..gemini import require_client, to_http_error
from ..schemas import Language, Transcription
from ..services.transcription import transcribe_audio

router = APIRouter(prefix="/api", tags=["transcription"])


@router.post("/transcribe", response_model=Transcription)
async def transcribe(
    audio: UploadFile = File(...),
    model: str = Form(config.TRANSCRIBE_MODEL),
    recent: str = Form(""),
    language: Language = Form("auto"),
    client: genai.Client = Depends(require_client),
) -> Transcription:
    data = await audio.read()
    if not data:
        raise HTTPException(status_code=400, detail="Empty audio")
    if len(data) > config.MAX_AUDIO_BYTES:
        raise HTTPException(status_code=413, detail="Audio clip too large")
    try:
        return await transcribe_audio(
            client, data, audio.content_type or "audio/wav", model, language, recent
        )
    except Exception as exc:  # noqa: BLE001
        raise to_http_error(exc) from exc
