# 🎧 Interview Copilot (Gemini)

A local web app that listens to a **Google Meet** call, transcribes what the interviewer says with **Gemini**, detects questions, and streams answers suggested from your résumé and the job description.

```
Google Meet tab ──(tab audio)──► Browser (VAD splits speech into phrases, encodes WAV)
                                    │  POST /api/transcribe   ─► Gemini: transcript + "is this a question?"
                                    │  POST /api/answer (stream) ─► Gemini: suggested answer
                                    ▼
                         Live transcript + suggested answer
```

## Features
- Captures audio from the Meet tab directly. You don't need a virtual audio driver.
- Can also transcribe your own microphone, which gives Gemini context on what you've already said.
- Energy-based voice-activity detection cuts audio into phrases, so it transcribes quickly and doesn't send silence.
- Detects questions automatically and streams an answer. Follow-up phrases are merged into the same question.
- Click any transcript line, press **Ctrl/⌘ + Enter**, or type a question to get an answer on demand.
- Answer styles: Concise, Detailed, STAR (behavioural), Technical.
- **Languages**: English, **Roman Nepali** (Nepali written in Latin letters, with Nepali–English mixing handled) or Nepali in Devanagari. You set the transcript and answer languages separately in Settings. The 🌐 selector next to the answer style switches the answer language during the call.
- Personalised with your résumé, the job description, and your notes. These are stored only in your browser's localStorage.
- **Upload your CV** (PDF, DOCX, TXT or an image). Its text is extracted into the résumé field, where you can edit it.
- **Previous work references**: drag and drop project reports, portfolios, case studies, papers, source code or screenshots. Answers cite concrete projects, metrics and your role from them, and end with `📎 Sources: …`. Each document can be switched on/off or previewed.
- You can choose any Gemini model. *Load available models* fetches the list for your key.
- Low-latency mode reduces model "thinking" so answers arrive faster.
- Includes answer history, a copy button, and a regenerate button.

## Requirements
- Python 3.10+
- Node.js 20.19+ or 22.12+, used to build the React UI. If `npm` isn't on your PATH, `run.sh` picks up Node from nvm.
- **Google Chrome** or Edge. Tab-audio capture is a Chromium feature.
- A Gemini API key from <https://aistudio.google.com/apikey>

## Setup & run
```bash
cd gemini
cp .env.example .env        # then put your key in GEMINI_API_KEY=
./run.sh                    # first run: creates .venv, installs & builds the React UI, starts the server
```
Open **http://localhost:8000** in Chrome. If you don't want to use `.env`, you can paste the key in **⚙️ Settings** instead.
`run.sh` rebuilds the UI automatically whenever files in `frontend/` change.

Manual alternative:
```bash
python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
(cd frontend && npm install && npm run build)
.venv/bin/uvicorn server.main:app --host 127.0.0.1 --port 8000
```

## Using it in an interview
1. Before the call, open **⚙️ Settings**. Upload your CV, paste the job description, and drop in documents about your previous work.
2. Join the Google Meet in a Chrome tab.
3. In Interview Copilot, click **🖥️ Capture Meet tab**. Choose the **Chrome Tab** that has the Meet, and make sure **“Also share tab audio”** is switched on.
4. *(Optional)* Click **🎙️ My mic** to transcribe your own speech too. Wear headphones so the interviewer isn't picked up twice.
5. As the interviewer talks, phrases appear in the transcript and questions are answered on the right.

Tip: Put the Copilot in a separate window next to Meet. You will still hear the meeting audio while it is being captured.

## Tuning
| Setting | Effect |
|---|---|
| Speech sensitivity | Lower this if quiet speech is missed. Raise it if background noise gets transcribed. Watch the level meter in the top bar. |
| Pause before cutting a phrase | Raise it if sentences get split mid-way. Lower it for faster responses. |
| Transcription model | The default is `gemini-2.5-flash`. `flash-lite` is faster and cheaper. |
| Answer model | `flash` is fastest. `pro` gives deeper technical answers but is slower. |
| Interview / transcript language | For Nepali or Nepali–English interviews, choose **Roman Nepali**. It transcribes far more accurately than auto-detect. |
| Answer language | *Same as the question* follows the interviewer. Choose Roman Nepali or English to force one. |
| `REFERENCE_BUDGET_CHARS` (.env) | Maximum characters of reference documents sent with each answer (default 300000, about 75k tokens). Lower it for faster answers. |

## Supported uploads
PDF text is extracted locally. Scanned or image-only PDFs and images (PNG/JPG/WEBP) are read by Gemini. DOCX (including tables), Markdown/text, and source code files are also supported. Each file can be up to 15 MB, and up to 200k characters are kept per document.

## Project layout
```
server/                      FastAPI backend (Python)
  main.py                    App setup: registers routers, serves the built React UI
  config.py                  Settings from .env (models, limits, paths)
  gemini.py                  Gemini client, low-latency "thinking" config, retries, error mapping
  prompts.py                 All prompt text + answer-prompt builder (reference-doc budget)
  schemas.py                 Request/response models
  routes/                    HTTP endpoints (thin layer)
    meta.py                  GET  /api/health, /api/models
    transcription.py         POST /api/transcribe
    answers.py               POST /api/answer (streaming)
    documents.py             POST /api/extract
  services/                  Business logic
    transcription.py         Audio phrase → text + "is question?"
    answering.py             Streams suggested answers
    documents.py             PDF / DOCX / text / image text extraction

frontend/                    React + TypeScript UI (Vite)
  src/App.tsx                Wires hooks and components together, auto-answer logic
  src/components/            TopBar, TranscriptPanel, AnswerPanel, SettingsDialog,
                             DocumentLibrary, Markdown, ToastProvider
  src/hooks/                 useSettings, useTranscript, useAnswer, useAudioCapture, useToast, useLatest
  src/lib/api.ts             Typed API client
  src/lib/audio/             SpeechSegmenter (VAD) and WAV encoder
  src/lib/options.ts         Select options and shared constants
  src/types.ts               Shared types
run.sh                       One-command setup, UI build and start
```

## Development
Run the API and the Vite dev server (hot reload) side by side:
```bash
.venv/bin/uvicorn server.main:app --reload --port 8000   # terminal 1
cd frontend && npm run dev                               # terminal 2 → http://localhost:5173
```
Vite proxies `/api` to port 8000. Use `npm run lint` and `npm run build` in `frontend/` to lint and type-check.

## Privacy & fair use
Audio phrases and your profile text are sent to the Google Gemini API and nowhere else. The server only listens on `127.0.0.1`. Recording laws and interview rules vary, so get the consent you need and follow the interviewer's policies.
