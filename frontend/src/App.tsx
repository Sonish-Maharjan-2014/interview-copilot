import { useCallback, useEffect, useRef, useState } from "react";
import { AnswerPanel } from "./components/AnswerPanel";
import { SettingsDialog } from "./components/SettingsDialog";
import { TopBar } from "./components/TopBar";
import { TranscriptPanel } from "./components/TranscriptPanel";
import { useAnswer } from "./hooks/useAnswer";
import { useAudioCapture } from "./hooks/useAudioCapture";
import { useSettings } from "./hooks/useSettings";
import { useToast } from "./hooks/useToast";
import { useTranscript } from "./hooks/useTranscript";
import { getHealth, listModels } from "./lib/api";
import type { Settings, TranscriptLine } from "./types";

const MAX_MERGED_PHRASES = 4;

function contextSummary(s: Settings): string {
  const refs = s.documents.filter((d) => d.enabled).length;
  const bits = [];
  if (s.resume.trim()) bits.push("CV ✓");
  if (s.job.trim()) bits.push("JD ✓");
  if (refs) bits.push(`📚 ${refs} reference${refs > 1 ? "s" : ""}`);
  return bits.length ? bits.join(" · ") : "➕ Add CV & references";
}

export default function App() {
  const toast = useToast();
  const { settings, settingsRef, update } = useSettings();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [serverHasKey, setServerHasKey] = useState(false);
  const [serverOffline, setServerOffline] = useState(false);
  const [models, setModels] = useState<string[]>([]);

  // Interviewer phrases since the last answered question, merged into one question.
  const pendingInterviewer = useRef<string[]>([]);
  const askRef = useRef<(q: string) => void>(() => {});

  const handleLine = useCallback((line: TranscriptLine) => {
    const s = settingsRef.current;
    const fromInterviewer = line.speaker !== "Me";
    if (fromInterviewer) {
      pendingInterviewer.current = [...pendingInterviewer.current, line.text].slice(-MAX_MERGED_PHRASES);
    }
    if (!s.autoAnswer || !line.isQuestion || (!fromInterviewer && !s.answerMyMic)) return;
    const question = fromInterviewer ? pendingInterviewer.current.join(" ") : line.text;
    pendingInterviewer.current = [];
    askRef.current(question);
  }, [settingsRef]);

  const transcript = useTranscript(settingsRef, handleLine);
  const answer = useAnswer(settingsRef, transcript.linesRef);
  const { ask } = answer;
  useEffect(() => {
    askRef.current = (q) => void ask(q);
  }, [ask]);
  const capture = useAudioCapture(settingsRef, transcript.addSegment);

  const loadModels = useCallback(async (showResult: boolean) => {
    if (!serverHasKey && !settingsRef.current.apiKey) return;
    try {
      const list = await listModels(settingsRef.current.apiKey);
      setModels(list);
      if (showResult) toast(`Loaded ${list.length} models`);
    } catch (err) {
      if (showResult) toast("Could not load models: " + (err as Error).message, true);
    }
  }, [serverHasKey, settingsRef, toast]);

  useEffect(() => {
    getHealth()
      .then((h) => {
        setServerHasKey(h.server_key);
        update((prev) => ({
          transcribeModel: prev.transcribeModel || h.transcribe_model,
          answerModel: prev.answerModel || h.answer_model,
        }));
        if (!h.server_key && !settingsRef.current.apiKey) {
          toast("Add your Gemini API key in Settings to get started.", true, 6000);
        }
      })
      .catch(() => setServerOffline(true));
  }, [settingsRef, toast, update]);

  useEffect(() => {
    void loadModels(false);
  }, [loadModels]);

  // Ctrl/Cmd+Enter: answer the latest interviewer utterances right now.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.key !== "Enter") return;
      const lastInterviewer = transcript.linesRef.current.filter((l) => l.speaker !== "Me" && !l.pending).at(-1);
      const question = pendingInterviewer.current.join(" ") || lastInterviewer?.text;
      pendingInterviewer.current = [];
      if (question) void ask(question);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [ask, transcript.linesRef]);

  const copy = (text: string, message: string) =>
    navigator.clipboard.writeText(text).then(() => toast(message));

  const live = capture.tabActive || capture.micActive;
  const status = serverOffline
    ? { text: "Server offline", tone: "error" as const }
    : live
      ? { text: capture.tabActive ? "Listening to meeting" : "Listening to mic", tone: "live" as const }
      : { text: "Idle", tone: "idle" as const };

  return (
    <>
      <TopBar
        status={status}
        contextSummary={contextSummary(settings)}
        meterRef={capture.meterRef}
        tabActive={capture.tabActive}
        micActive={capture.micActive}
        autoAnswer={settings.autoAnswer}
        onStartTab={() => void capture.startTab()}
        onToggleMic={() => void capture.toggleMic()}
        onStop={capture.stopAll}
        onAutoAnswerChange={(autoAnswer) => update({ autoAnswer })}
        onOpenSettings={() => setSettingsOpen(true)}
      />
      <main className="layout">
        <TranscriptPanel
          lines={transcript.lines}
          onSelect={(text) => void answer.ask(text)}
          onCopy={() =>
            void copy(
              transcript.lines
                .filter((l) => !l.pending)
                .map((l) => `${l.speaker === "Me" ? "You" : "Interviewer"}: ${l.text}`)
                .join("\n"),
              "Transcript copied",
            )
          }
          onClear={() => {
            transcript.clear();
            pendingInterviewer.current = [];
          }}
        />
        <AnswerPanel
          current={answer.current}
          history={answer.history}
          streaming={answer.streaming}
          error={answer.error}
          style={settings.style}
          language={settings.answerLanguage}
          onStyleChange={(style) => update({ style })}
          onLanguageChange={(answerLanguage) => update({ answerLanguage })}
          onRegenerate={answer.regenerate}
          onCopy={() => answer.current && void copy(answer.current.text, "Answer copied")}
          onAsk={(q) => void answer.ask(q)}
        />
      </main>
      <SettingsDialog
        open={settingsOpen}
        onClose={() => {
          setSettingsOpen(false);
          void loadModels(false);
        }}
        settings={settings}
        update={update}
        serverHasKey={serverHasKey}
        models={models}
        onLoadModels={() => void loadModels(true)}
      />
    </>
  );
}
