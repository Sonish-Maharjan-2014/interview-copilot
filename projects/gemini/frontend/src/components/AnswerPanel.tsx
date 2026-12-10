import { useState } from "react";
import type { AnswerEntry, AnswerStyle, Language } from "../types";
import { ANSWER_STYLES, QUICK_ANSWER_LANGUAGES } from "../lib/options";
import { Markdown } from "./Markdown";

interface Props {
  current: AnswerEntry | null;
  history: AnswerEntry[];
  streaming: boolean;
  error: string;
  style: AnswerStyle;
  language: Language;
  onStyleChange: (style: AnswerStyle) => void;
  onLanguageChange: (language: Language) => void;
  onRegenerate: () => void;
  onCopy: () => void;
  onAsk: (question: string) => void;
}

export function AnswerPanel(props: Props) {
  const { current, history, streaming, error } = props;
  const [draft, setDraft] = useState("");

  return (
    <section className="panel answer-panel">
      <div className="panel-head">
        <h2>Suggested answer</h2>
        <div>
          <select title="Answer style" value={props.style} onChange={(e) => props.onStyleChange(e.target.value as AnswerStyle)}>
            {ANSWER_STYLES.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>{" "}
          <select title="Answer language" value={props.language} onChange={(e) => props.onLanguageChange(e.target.value as Language)}>
            {QUICK_ANSWER_LANGUAGES.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
          <button className="ghost" title="Regenerate" onClick={props.onRegenerate}>🔄</button>
          <button className="ghost" title="Copy answer" onClick={props.onCopy}>📋</button>
        </div>
      </div>

      <div className={"question" + (current ? "" : " muted")}>
        {current ? "❓ " + current.question : "Waiting for a question…"}
      </div>
      <article className={"answer" + (streaming ? " streaming" : "")}>
        {error ? <p style={{ color: "var(--err)" }}>⚠️ {error}</p> : current && <Markdown text={current.text} />}
      </article>

      <details className="history">
        <summary>Previous answers ({history.length})</summary>
        {history.map((item, i) => (
          <div className="item" key={history.length - i}>
            <div className="q">{item.question}</div>
            <Markdown text={item.text} />
          </div>
        ))}
      </details>

      <form
        className="ask"
        onSubmit={(e) => {
          e.preventDefault();
          props.onAsk(draft);
          setDraft("");
        }}
      >
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder="Type a question manually and press Enter…"
          autoComplete="off"
        />
        <button type="submit" className="primary">Ask</button>
      </form>
    </section>
  );
}
