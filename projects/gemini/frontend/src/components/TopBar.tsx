import type { RefObject } from "react";

interface Props {
  status: { text: string; tone: "idle" | "live" | "error" };
  contextSummary: string;
  meterRef: RefObject<HTMLDivElement | null>;
  tabActive: boolean;
  micActive: boolean;
  autoAnswer: boolean;
  onStartTab: () => void;
  onToggleMic: () => void;
  onStop: () => void;
  onAutoAnswerChange: (value: boolean) => void;
  onOpenSettings: () => void;
}

export function TopBar(props: Props) {
  const { status, tabActive, micActive } = props;
  return (
    <header className="topbar">
      <div className="brand">
        🎧 Interview Copilot <span className="muted">· Gemini</span>
        <button className="ctx ghost" title="Background used for answers — click to edit" onClick={props.onOpenSettings}>
          {props.contextSummary}
        </button>
      </div>
      <div className="controls">
        <span className={"pill " + status.tone}>{status.text}</span>
        <div className="meter" title="Meeting audio level">
          <div ref={props.meterRef} />
        </div>
        <button className="primary" disabled={tabActive} onClick={props.onStartTab}>
          🖥️ Capture Meet tab
        </button>
        <button className={micActive ? "active" : ""} title="Also transcribe your own microphone" onClick={props.onToggleMic}>
          🎙️ My mic: {micActive ? "on" : "off"}
        </button>
        <button disabled={!tabActive && !micActive} onClick={props.onStop}>
          ⏹ Stop
        </button>
        <label className="toggle">
          <input
            type="checkbox"
            checked={props.autoAnswer}
            onChange={(e) => props.onAutoAnswerChange(e.target.checked)}
          />
          Auto-answer
        </label>
        <button onClick={props.onOpenSettings}>⚙️ Settings</button>
      </div>
    </header>
  );
}
