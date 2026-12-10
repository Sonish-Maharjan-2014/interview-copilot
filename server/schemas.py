"""Request / response models shared by the API routes."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field

from . import config

Language = Literal["auto", "en", "ne-roman", "ne"]
AnswerStyle = Literal["concise", "detailed", "star", "technical"]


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
    model: str = config.ANSWER_MODEL
    style: AnswerStyle = "concise"
    language: Language = "auto"
    fast: bool = True


class Transcription(BaseModel):
    text: str
    is_question: bool


class ExtractedDocument(BaseModel):
    name: str
    text: str
    chars: int
    method: Literal["pdf", "docx", "text", "gemini"]
    truncated: bool


class Health(BaseModel):
    ok: bool
    server_key: bool
    transcribe_model: str
    answer_model: str


class ModelList(BaseModel):
    models: list[str]
