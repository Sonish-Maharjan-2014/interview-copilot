import { useLayoutEffect, useRef } from "react";
import type { TranscriptLine } from "../types";

interface Props {
  lines: TranscriptLine[];
  onSelect: (text: string) => void;
  onCopy: () => void;
  onClear: () => void;
}

export function TranscriptPanel({ lines, onSelect, onCopy, onClear }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const pending = lines.filter((l) => l.pending).length;

  // Auto-scroll only when the user is already near the bottom.
  const nearBottom = useRef(true);
  useLayoutEffect(() => {
    const el = box.current;
    if (el && nearBottom.current) el.scrollTop = el.scrollHeight;
  }, [lines]);

  return (
    <section className="panel transcript-panel">
      <div className="panel-head">
        <h2>Live transcript</h2>
        <div>
          <button className="ghost" title="Copy transcript" onClick={onCopy}>📋</button>
          <button className="ghost" title="Clear transcript" onClick={onClear}>🗑️</button>
        </div>
      </div>
      <div
        ref={box}
        className="transcript"
        onScroll={(e) => {
          const el = e.currentTarget;
          nearBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
        }}
      >
        {lines.length === 0 ? (
          <div className="empty">
            <p><b>How to start</b></p>
            <ol>
              <li>Open your Google Meet in another Chrome tab.</li>
              <li>
                Click <b>Capture Meet tab</b>, choose the <b>Chrome Tab</b> with the meeting and enable{" "}
                <b>“Also share tab audio”</b>.
              </li>
              <li>Questions are transcribed and answered automatically. Click any line to answer it manually.</li>
            </ol>
          </div>
        ) : (
          lines.map((line) => (
            <div
              key={line.id}
              className={"line" + (line.speaker === "Me" ? " me" : "") + (line.isQuestion ? " question" : "")}
              title={line.pending ? undefined : "Click to generate an answer for this line"}
              onClick={() => !line.pending && onSelect(line.text)}
            >
              {!line.pending && <span className="time">{line.time}</span>}
              <span className="who">{line.speaker === "Me" ? "You" : "Interviewer"}</span>
              {line.isQuestion && <span className="badge">QUESTION</span>}{" "}
              {line.pending ? <span className="text muted">…</span> : <span className="text">{line.text}</span>}
            </div>
          ))
        )}
      </div>
      {pending > 0 && (
        <div className="pending">⏳ Transcribing {pending} phrase{pending > 1 ? "s" : ""}…</div>
      )}
    </section>
  );
}
