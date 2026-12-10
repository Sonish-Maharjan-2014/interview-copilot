import { useRef, useState } from "react";
import { useToast } from "../hooks/useToast";
import { extractDocument } from "../lib/api";
import { fmtChars, REFERENCE_ACCEPT } from "../lib/options";
import type { ReferenceDoc } from "../types";

interface Props {
  documents: ReferenceDoc[];
  apiKey: string;
  onChange: (update: (docs: ReferenceDoc[]) => ReferenceDoc[]) => void;
}

/** Upload, toggle, preview and remove previous-work reference documents. */
export function DocumentLibrary({ documents, apiKey, onChange }: Props) {
  const toast = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [loading, setLoading] = useState<string[]>([]);
  const [preview, setPreview] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);

  async function addFiles(files: File[]) {
    for (const file of files) {
      setLoading((l) => [...l, file.name]);
      try {
        const r = await extractDocument(file, apiKey);
        const doc: ReferenceDoc = {
          id: crypto.randomUUID(), name: r.name, text: r.text, chars: r.chars, method: r.method, enabled: true,
        };
        onChange((docs) => [...docs.filter((d) => d.name !== r.name), doc]);
        if (r.truncated) toast(`${r.name} was long; only the first ${fmtChars(r.chars)} are kept.`);
      } catch (err) {
        toast(`Could not read ${file.name}: ${(err as Error).message}`, true, 7000);
      } finally {
        setLoading((l) => l.filter((n) => n !== file.name));
      }
    }
  }

  const update = (id: string, patch: Partial<ReferenceDoc>) =>
    onChange((docs) => docs.map((d) => (d.id === id ? { ...d, ...patch } : d)));

  return (
    <>
      <div
        className={"dropzone" + (dragOver ? " over" : "")}
        tabIndex={0}
        onClick={() => input.current?.click()}
        onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && input.current?.click()}
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragOver(false);
          void addFiles([...e.dataTransfer.files]);
        }}
      >
        <b>Drop files here</b> or click to browse
        <br />
        <small className="muted">PDF, DOCX, TXT/MD, source code, images · up to 15 MB each</small>
        <input
          ref={input}
          type="file"
          multiple
          hidden
          accept={REFERENCE_ACCEPT}
          onClick={(e) => e.stopPropagation()}
          onChange={(e) => {
            void addFiles([...(e.target.files ?? [])]);
            e.target.value = "";
          }}
        />
      </div>

      <div className="doclist">
        {documents.map((d) => (
          <div key={d.id} className={"doc" + (d.enabled ? "" : " off")}>
            <div className="row">
              <input
                type="checkbox"
                checked={d.enabled}
                title="Use this document for answers"
                onChange={(e) => update(d.id, { enabled: e.target.checked })}
              />
              <span
                className="name"
                title="Click to preview extracted text"
                onClick={() => setPreview((p) => (p === d.id ? null : d.id))}
              >
                📎 {d.name}
              </span>
              <span className="meta">
                {fmtChars(d.chars)}
                {d.method === "gemini" ? " · read by Gemini" : ""}
              </span>
              <button
                type="button"
                className="ghost"
                title="Remove"
                onClick={() => onChange((docs) => docs.filter((x) => x.id !== d.id))}
              >
                ✕
              </button>
            </div>
            {preview === d.id && (
              <pre>{d.text.slice(0, 5000) + (d.text.length > 5000 ? "\n…" : "")}</pre>
            )}
          </div>
        ))}
        {loading.map((name) => (
          <div key={"loading-" + name} className="doc loading">
            <div className="row"><span className="name">📎 {name}</span></div>
          </div>
        ))}
      </div>
    </>
  );
}
