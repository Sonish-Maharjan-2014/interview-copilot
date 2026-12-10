import { useCallback, useRef, useState, type RefObject } from "react";
import { streamAnswer } from "../lib/api";
import type { AnswerEntry, Settings, TranscriptLine } from "../types";
import { useToast } from "./useToast";

/** Streams suggested answers; asking a new question cancels the previous one and archives it. */
export function useAnswer(settingsRef: RefObject<Settings>, linesRef: RefObject<TranscriptLine[]>) {
  const toast = useToast();
  const [current, setCurrent] = useState<AnswerEntry | null>(null);
  const [history, setHistory] = useState<AnswerEntry[]>([]);
  const [streaming, setStreaming] = useState(false);
  const [error, setError] = useState("");
  const controller = useRef<AbortController | null>(null);
  const currentRef = useRef<AnswerEntry | null>(null);

  const ask = useCallback(async (rawQuestion: string) => {
    const question = rawQuestion.trim();
    if (!question) return;

    controller.current?.abort();
    const previous = currentRef.current;
    if (previous?.text.trim()) setHistory((h) => [previous, ...h]);

    const ctrl = new AbortController();
    controller.current = ctrl;
    currentRef.current = { question, text: "" };
    setCurrent(currentRef.current);
    setError("");
    setStreaming(true);

    try {
      await streamAnswer(question, linesRef.current, settingsRef.current, ctrl.signal, (text) => {
        if (controller.current !== ctrl) return;
        currentRef.current = { question, text };
        setCurrent(currentRef.current);
      });
    } catch (err) {
      if ((err as Error).name !== "AbortError") {
        setError((err as Error).message);
        toast("Answer failed: " + (err as Error).message, true);
      }
    } finally {
      if (controller.current === ctrl) {
        controller.current = null;
        setStreaming(false);
      }
    }
  }, [linesRef, settingsRef, toast]);

  const regenerate = useCallback(() => {
    if (currentRef.current) void ask(currentRef.current.question);
  }, [ask]);

  return { current, history, streaming, error, ask, regenerate };
}
