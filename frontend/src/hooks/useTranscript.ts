import { useCallback, useState, type RefObject } from "react";
import { transcribe } from "../lib/api";
import type { Settings, Speaker, TranscriptLine } from "../types";
import { useLatest } from "./useLatest";
import { useToast } from "./useToast";

const now = () => new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

/** Holds the live transcript and turns audio phrases into transcript lines via Gemini. */
export function useTranscript(
  settingsRef: RefObject<Settings>,
  onLine: (line: TranscriptLine) => void,
) {
  const toast = useToast();
  const [lines, setLines] = useState<TranscriptLine[]>([]);
  const linesRef = useLatest(lines);
  const onLineRef = useLatest(onLine);

  const setAndSync = useCallback(
    (fn: (prev: TranscriptLine[]) => TranscriptLine[]) => setLines((prev) => (linesRef.current = fn(prev))),
    [linesRef],
  );

  const addSegment = useCallback(async (wav: Blob, speaker: Speaker) => {
    const id = crypto.randomUUID();
    setAndSync((prev) => [...prev, { id, speaker, text: "", isQuestion: false, pending: true, time: now() }]);

    const recent = linesRef.current
      .filter((l) => !l.pending)
      .slice(-6)
      .map((l) => `${l.speaker}: ${l.text}`)
      .join("\n");
    try {
      const { text, is_question } = await transcribe(wav, settingsRef.current, recent);
      if (!text) {
        setAndSync((prev) => prev.filter((l) => l.id !== id));
        return;
      }
      const line: TranscriptLine = { id, speaker, text, isQuestion: is_question, pending: false, time: now() };
      setAndSync((prev) => prev.map((l) => (l.id === id ? line : l)));
      onLineRef.current(line);
    } catch (err) {
      setAndSync((prev) => prev.filter((l) => l.id !== id));
      toast("Transcription failed: " + (err as Error).message, true);
    }
  }, [linesRef, onLineRef, setAndSync, settingsRef, toast]);

  const clear = useCallback(() => setAndSync(() => []), [setAndSync]);

  return { lines, linesRef, addSegment, clear };
}
