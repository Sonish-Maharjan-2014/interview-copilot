"""All prompt text sent to Gemini, plus the answer-prompt builder."""

from __future__ import annotations

from . import config
from .schemas import AnswerRequest

# --------------------------------------------------------------------------- transcription

TRANSCRIBE_PROMPT = """You are a meeting transcriber for a live job interview.
{language}
Rules:
- Return an empty string for "text" if there is no intelligible speech (silence, noise, music).
- Never invent words that are not spoken.
- Set "is_question" to true if the speaker is asking the candidate a question or giving
  them a task/prompt that expects a response (e.g. "Tell me about...", "Walk me through...",
  "Aafno barema bhannus", "Tapai le kasari garnu bhayo?").
{context}"""

TRANSCRIBE_SCHEMA = {
    "type": "object",
    "properties": {
        "text": {"type": "string"},
        "is_question": {"type": "boolean"},
    },
    "required": ["text", "is_question"],
}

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


def transcribe_prompt(language: str, recent: str) -> str:
    context = (
        f"\nRecent conversation (for spelling/context only, do NOT repeat it):\n{recent[-1500:]}"
        if recent.strip()
        else ""
    )
    return TRANSCRIBE_PROMPT.format(
        context=context, language=TRANSCRIPT_LANGUAGES.get(language, TRANSCRIPT_LANGUAGES["auto"])
    )


# --------------------------------------------------------------------------- document extraction

EXTRACT_PROMPT = """Extract ALL the text content of this document faithfully, preserving structure as Markdown
(headings, bullet lists, tables). For diagrams, screenshots or charts, add a short [Figure: ...] description.
Output only the extracted content, no commentary."""

# --------------------------------------------------------------------------- answering

STYLE_GUIDE = {
    "concise": "Keep it short: 3-5 bullet talking points, then a 2-4 sentence answer I can say out loud.",
    "detailed": "Give a thorough answer: key points, a well-structured spoken answer (~150-250 words), and likely follow-ups.",
    "star": "Structure behavioural answers with STAR (Situation, Task, Action, Result) using my real experience from the resume.",
    "technical": "Focus on technical depth: approach, trade-offs, complexity, and code (in a fenced block) when relevant.",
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

ANSWER_SYSTEM = """You are a real-time interview assistant helping a job candidate during a live interview.
You see the latest question from the interviewer plus recent transcript and the candidate's background.

Output format (Markdown):
1. First line: a **bold one-line gist** of the best answer.
2. Then the answer, written in the FIRST PERSON as the candidate, natural and conversational to speak aloud.
- Ground answers in the candidate's resume, notes and reference documents of previous work; never invent
  employers, degrees, projects or metrics that aren't there.
- Whenever relevant, cite a concrete example from the reference documents (project name, what I built,
  technologies, my role, measurable results) so the answer sounds specific and experienced.
  ONLY if you actually used a provided reference document, end with a small line
  `📎 Sources: <document names>`; never add this line otherwise.
  If background is missing, give a strong generic answer and mark placeholders like [your example]
  instead of inventing experience.
- For coding/system-design questions, outline the approach first, then concise code or a component list.
- If the "question" is just small talk or not actually a question, reply with a brief natural response.
- No preamble like "Great question" or "Here's an answer".
Style: {style}
Language: {language}"""


def answer_system_prompt(style: str, language: str) -> str:
    return ANSWER_SYSTEM.format(
        style=STYLE_GUIDE.get(style, STYLE_GUIDE["concise"]),
        language=ANSWER_LANGUAGES.get(language, ANSWER_LANGUAGES["auto"]),
    )


def _fit_documents(texts: list[str], budget: int) -> list[str]:
    """Trim documents to a shared character budget.

    Shortest documents are allocated first so their unused share flows to longer ones.
    """
    allotted = [""] * len(texts)
    order = sorted(range(len(texts)), key=lambda i: len(texts[i]))
    for n, i in enumerate(order):
        share = budget // (len(texts) - n)
        allotted[i] = texts[i][:share]
        budget -= len(allotted[i])
    return allotted


def build_answer_prompt(req: AnswerRequest) -> str:
    profile = req.profile
    parts: list[str] = []
    if profile.resume.strip():
        parts.append(f"## Candidate resume\n{profile.resume.strip()[:30000]}")

    docs = [d for d in profile.documents if d.text.strip()]
    if docs:
        texts = _fit_documents([d.text.strip() for d in docs], config.REFERENCE_BUDGET_CHARS)
        sections = [f"### {d.name}\n{text}" for d, text in zip(docs, texts)]
        parts.append("## Reference documents of the candidate's previous work\n" + "\n\n".join(sections))

    if profile.job.strip():
        parts.append(f"## Job description\n{profile.job.strip()[:8000]}")
    if profile.notes.strip():
        parts.append(f"## Extra notes from candidate\n{profile.notes.strip()[:5000]}")
    if req.transcript:
        lines = "\n".join(f"{t.speaker}: {t.text}" for t in req.transcript[-30:])
        parts.append(f"## Recent transcript\n{lines}")
    parts.append(f"## Interviewer's question to answer now\n{req.question.strip()}")
    return "\n\n".join(parts)
