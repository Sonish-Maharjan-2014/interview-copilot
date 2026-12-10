import { useCallback, useEffect, useState } from "react";
import type { Settings } from "../types";
import { useLatest } from "./useLatest";
import { useToast } from "./useToast";

const STORE_KEY = "interview-copilot-settings";

export const DEFAULT_SETTINGS: Settings = {
  apiKey: "",
  transcribeModel: "",
  answerModel: "",
  style: "concise",
  transcriptLanguage: "auto",
  answerLanguage: "auto",
  vadThreshold: 0.01,
  silenceMs: 1000,
  fastMode: true,
  answerMyMic: false,
  autoAnswer: true,
  resume: "",
  job: "",
  notes: "",
  cvName: "",
  documents: [],
};

function load(): Settings {
  try {
    return { ...DEFAULT_SETTINGS, ...JSON.parse(localStorage.getItem(STORE_KEY) || "{}") };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export type UpdateSettings = (patch: Partial<Settings> | ((prev: Settings) => Partial<Settings>)) => void;

/**
 * Settings persisted in localStorage (debounced, since documents can be large).
 * `settingsRef` always holds the latest value for use inside audio/async callbacks.
 */
export function useSettings() {
  const toast = useToast();
  const [settings, setSettings] = useState<Settings>(load);
  const settingsRef = useLatest(settings);

  const update = useCallback<UpdateSettings>((patch) => {
    setSettings((prev) => {
      const next = { ...prev, ...(typeof patch === "function" ? patch(prev) : patch) };
      settingsRef.current = next;
      return next;
    });
  }, [settingsRef]);

  useEffect(() => {
    const t = window.setTimeout(() => {
      try {
        localStorage.setItem(STORE_KEY, JSON.stringify(settings));
      } catch {
        toast("Browser storage is full — remove some reference documents.", true, 7000);
      }
    }, 300);
    return () => window.clearTimeout(t);
  }, [settings, toast]);

  return { settings, settingsRef, update };
}
