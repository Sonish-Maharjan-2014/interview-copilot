from collections.abc import Callable

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from google import genai

from ..gemini import lazy_client, to_http_error
from ..schemas import ExtractedDocument
from ..services.documents import extract_document

router = APIRouter(prefix="/api", tags=["documents"])


@router.post("/extract", response_model=ExtractedDocument)
async def extract(
    file: UploadFile = File(...),
    get_client: Callable[[], genai.Client] = Depends(lazy_client),
) -> ExtractedDocument:
    """Extract text from a CV or reference document (PDF, DOCX, text/code, image)."""
    data = await file.read()
    try:
        return await extract_document(file.filename or "document", data, file.content_type, get_client)
    except HTTPException:
        raise
    except Exception as exc:  # noqa: BLE001
        raise to_http_error(exc) from exc
