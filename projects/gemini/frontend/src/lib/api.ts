import type { ExtractedDocument, Health, Settings, Transcription, TranscriptLine } from "../types";

function headers(apiKey: string, extra: Record<string, string> = {}): Record<string, string> {
  return apiKey ? { ...extra, "X-Gemini-Key": apiKey } : extra;
}

async function errorMessage(res: Response): Promise<string> {
  try {
    const body = await res.json();
    const detail = body.detail;
    if (Array.isArray(detail)) return detail.map((d: { msg: string }) => d.msg).join("; ");
    return detail || JSON.stringify(body);
  } catch {
    return `${res.status} ${res.statusText}`;
  }
}

async function json<T>(res: Response): Promise<T> {
  if (!res.ok) throw new Error(await errorMessage(res));
  return res.json() as Promise<T>;
}

export async function getHealth(): Promise<Health> {
  return json(await fetch("/api/health"));
}

export async function listModels(apiKey: string): Promise<string[]> {
  const { models } = await json<{ models: string[] }>(await fetch("/api/models", { headers: headers(apiKey) }));
  return models;
}

export async function transcribe(audio: Blob, settings: Settings, recent: string): Promise<Transcription> {
  const fd = new FormData();
  fd.append("audio", audio, "phrase.wav");
  if (settings.transcribeModel) fd.append("model", settings.transcribeModel);
  fd.append("recent", recent);
  fd.append("language", settings.transcriptLanguage);
  return json(await fetch("/api/transcribe", { method: "POST", body: fd, headers: headers(settings.apiKey) }));
}

export async function extractDocument(file: File, apiKey: string): Promise<ExtractedDocument> {
  const fd = new FormData();
  fd.append("file", file, file.name);
  return json(await fetch("/api/extract", { method: "POST", body: fd, headers: headers(apiKey) }));
}

/** Streams the answer, calling onChunk with the accumulated text so far. */
export async function streamAnswer(
  question: string,
  transcript: TranscriptLine[],
  settings: Settings,
  signal: AbortSignal,
  onChunk: (fullText: string) => void,
): Promise<string> {
  const res = await fetch("/api/answer", {
    method: "POST",
    signal,
    headers: headers(settings.apiKey, { "Content-Type": "application/json" }),
    body: JSON.stringify({
      question,
      transcript: transcript
        .filter((t) => !t.pending)
        .slice(-30)
        .map(({ speaker, text }) => ({ speaker: speaker === "Me" ? "Candidate" : "Interviewer", text })),
      profile: {
        resume: settings.resume,
        job: settings.job,
        notes: settings.notes,
        documents: settings.documents.filter((d) => d.enabled).map(({ name, text }) => ({ name, text })),
      },
      model: settings.answerModel || undefined,
      style: settings.style,
      language: settings.answerLanguage,
      fast: settings.fastMode,
    }),
  });
  if (!res.ok || !res.body) throw new Error(await errorMessage(res));

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let text = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    text += decoder.decode(value, { stream: true });
    onChunk(text);
  }
  return text;
}
