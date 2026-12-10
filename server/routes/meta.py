from fastapi import APIRouter, Depends
from google import genai

from .. import config
from ..gemini import require_client
from ..schemas import Health, ModelList

router = APIRouter(prefix="/api", tags=["meta"])

# Model families that can't be used for text answers / transcription.
EXCLUDED_MODEL_KEYWORDS = ("tts", "image", "embedding", "live", "native-audio")


@router.get("/health", response_model=Health)
def health() -> Health:
    return Health(
        ok=True,
        server_key=bool(config.GEMINI_API_KEY),
        transcribe_model=config.TRANSCRIBE_MODEL,
        answer_model=config.ANSWER_MODEL,
    )


@router.get("/models", response_model=ModelList)
async def list_models(client: genai.Client = Depends(require_client)) -> ModelList:
    names: list[str] = []
    try:
        async for m in await client.aio.models.list():
            actions = getattr(m, "supported_actions", None) or []
            name = (m.name or "").removeprefix("models/")
            if (
                "generateContent" in actions
                and name.startswith("gemini")
                and not any(bad in name for bad in EXCLUDED_MODEL_KEYWORDS)
            ):
                names.append(name)
    except Exception:  # noqa: BLE001 - listing is best-effort
        names = []
    return ModelList(models=sorted(set(names)) or config.FALLBACK_MODELS)
