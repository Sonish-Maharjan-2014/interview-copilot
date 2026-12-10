import { useEffect, useRef, useState } from "react";
import type { UpdateSettings } from "../hooks/useSettings";
import { useToast } from "../hooks/useToast";
import { extractDocument } from "../lib/api";
import { ANSWER_LANGUAGES, ANSWER_STYLES, CV_ACCEPT, fmtChars, TRANSCRIPT_LANGUAGES } from "../lib/options";
import type { AnswerStyle, Language, Settings } from "../types";
import { DocumentLibrary } from "./DocumentLibrary";

interface Props {
  open: boolean;
  onClose: () => void;
  settings: Settings;
  update: UpdateSettings;
  serverHasKey: boolean;
  models: string[];
  onLoadModels: () => void;
}

export function SettingsDialog({ open, onClose, settings, update, serverHasKey, models, onLoadModels }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const cvInput = useRef<HTMLInputElement>(null);
  const toast = useToast();
  const [cvLoading, setCvLoading] = useState(false);

  useEffect(() => {
    const el = dialog.current;
    if (!el) return;
    if (open && !el.open) el.showModal();
    if (!open && el.open) el.close();
  }, [open]);

  async function uploadCv(file: File) {
    setCvLoading(true);
    try {
      const r = await extractDocument(file, settings.apiKey);
      update({ resume: r.text, cvName: r.name });
      toast(`CV loaded (${fmtChars(r.chars)})`);
    } catch (err) {
      toast(`Could not read CV: ${(err as Error).message}`, true, 7000);
    } finally {
      setCvLoading(false);
    }
  }

  const text = (key: "apiKey" | "transcribeModel" | "answerModel" | "job" | "notes") => ({
    value: settings[key],
    onChange: (e: { target: { value: string } }) => update({ [key]: e.target.value }),
  });

  return (
    <dialog ref={dialog} onClose={onClose}>
      <form method="dialog" className="settings">
        <h2>Settings</h2>
        <div className="grid">
          <label>
            Gemini API key
            <input type="password" placeholder="Leave empty to use GEMINI_API_KEY from .env" {...text("apiKey")} />
            <small className="muted">
              {serverHasKey
                ? "A server key is configured in .env — this field is optional."
                : "No server key found. Enter your key (get one at aistudio.google.com/apikey)."}
            </small>
          </label>
          <label>
            Transcription model
            <input list="modelList" {...text("transcribeModel")} />
          </label>
          <label>
            Answer model
            <input list="modelList" {...text("answerModel")} />
          </label>
          <datalist id="modelList">
            {models.map((m) => <option key={m} value={m} />)}
          </datalist>
          <label>
            Answer style
            <select value={settings.style} onChange={(e) => update({ style: e.target.value as AnswerStyle })}>
              {ANSWER_STYLES.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          </label>
          <label>
            Interview / transcript language
            <select
              value={settings.transcriptLanguage}
              onChange={(e) => update({ transcriptLanguage: e.target.value as Language })}
            >
              {TRANSCRIPT_LANGUAGES.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          </label>
          <label>
            Answer language
            <select
              value={settings.answerLanguage}
              onChange={(e) => update({ answerLanguage: e.target.value as Language })}
            >
              {ANSWER_LANGUAGES.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          </label>
          <label>
            <span>Speech sensitivity <span className="muted">(lower = more sensitive)</span></span>
            <input
              type="range" min={0.002} max={0.05} step={0.001}
              value={settings.vadThreshold}
              onChange={(e) => update({ vadThreshold: Number(e.target.value) })}
            />
          </label>
          <label>
            Pause before cutting a phrase (ms)
            <input
              type="number" min={300} max={4000} step={100}
              value={settings.silenceMs}
              onChange={(e) => update({ silenceMs: Number(e.target.value) })}
            />
          </label>
          <label className="row">
            <input type="checkbox" checked={settings.fastMode} onChange={(e) => update({ fastMode: e.target.checked })} />
            Low-latency mode (minimal model “thinking”)
          </label>
          <label className="row">
            <input type="checkbox" checked={settings.answerMyMic} onChange={(e) => update({ answerMyMic: e.target.checked })} />
            Also auto-answer questions detected on my mic
          </label>
        </div>

        <h3>Your background <span className="muted">(used to personalise answers, stored only in this browser)</span></h3>
        <div className="label-row">
          <span>
            Resume / CV {settings.cvName && <small className="muted">· {settings.cvName}</small>}
          </span>
          <button type="button" className="ghost" disabled={cvLoading} onClick={() => cvInput.current?.click()}>
            {cvLoading ? "⏳ Reading CV…" : "📄 Upload CV (PDF / DOCX / TXT)"}
          </button>
          <input
            ref={cvInput}
            type="file"
            hidden
            accept={CV_ACCEPT}
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void uploadCv(file);
              e.target.value = "";
            }}
          />
        </div>
        <textarea
          rows={7}
          placeholder="Upload your CV above or paste the text here…"
          value={settings.resume}
          onChange={(e) => update({ resume: e.target.value, ...(e.target.value ? {} : { cvName: "" }) })}
        />
        <label>
          Job description
          <textarea rows={5} placeholder="Paste the job description here…" {...text("job")} />
        </label>
        <label>
          Extra notes (projects, stories, salary expectations, company research…)
          <textarea rows={4} {...text("notes")} />
        </label>

        <h3>
          Previous work references{" "}
          <span className="muted">(project reports, portfolio, case studies, papers, code, screenshots)</span>
        </h3>
        <DocumentLibrary
          documents={settings.documents}
          apiKey={settings.apiKey}
          onChange={(fn) => update((prev) => ({ documents: fn(prev.documents) }))}
        />

        <div className="actions">
          <button type="button" className="ghost" onClick={onLoadModels}>↻ Load available models</button>
          <button value="close" className="primary">Save &amp; close</button>
        </div>
      </form>
    </dialog>
  );
}
