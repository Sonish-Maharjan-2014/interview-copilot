import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { SpeechSegmenter } from "../lib/audio/SpeechSegmenter";
import type { Settings, Speaker } from "../types";
import { useLatest } from "./useLatest";
import { useToast } from "./useToast";

/**
 * Captures meeting (tab) audio and optionally the user's microphone.
 * Attach `meterRef` to an element to show the live input level without re-rendering React.
 */
export function useAudioCapture(
  settingsRef: RefObject<Settings>,
  onSegment: (wav: Blob, speaker: Speaker) => void,
) {
  const toast = useToast();
  const tab = useRef<SpeechSegmenter | null>(null);
  const mic = useRef<SpeechSegmenter | null>(null);
  const meterRef = useRef<HTMLDivElement>(null);
  const [tabActive, setTabActive] = useState(false);
  const [micActive, setMicActive] = useState(false);
  const onSegmentRef = useLatest(onSegment);

  const getOptions = useCallback(
    () => ({ threshold: settingsRef.current.vadThreshold, silenceMs: settingsRef.current.silenceMs }),
    [settingsRef],
  );

  const showLevel = useCallback((rms: number) => {
    const bar = meterRef.current;
    if (!bar) return;
    const threshold = Math.max(settingsRef.current.vadThreshold, 0.001);
    bar.style.width = Math.min(100, (rms / threshold) * 35) + "%";
    bar.style.background = rms > threshold ? "var(--ok)" : "var(--muted)";
  }, [settingsRef]);

  const stopTab = useCallback(() => {
    tab.current?.stop();
    tab.current = null;
    setTabActive(false);
    if (meterRef.current) meterRef.current.style.width = "0";
  }, []);

  const startTab = useCallback(async () => {
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: true, // Chrome requires video to offer tab audio sharing
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
        // Chromium-specific hints for a cleaner picker.
        ...({ preferCurrentTab: false, selfBrowserSurface: "exclude", surfaceSwitching: "include", systemAudio: "include" } as object),
      });
      if (!stream.getAudioTracks().length) {
        stream.getTracks().forEach((t) => t.stop());
        toast("No audio shared. Pick the Meet tab and tick “Also share tab audio”.", true, 7000);
        return;
      }
      const seg = new SpeechSegmenter(stream, {
        onSegment: (wav) => onSegmentRef.current(wav, "Interviewer"),
        onLevel: showLevel,
        getOptions,
      });
      await seg.start();
      tab.current = seg;
      setTabActive(true);
      stream.getTracks().forEach((t) => t.addEventListener("ended", stopTab));
      toast("Capturing meeting audio ✔");
    } catch (err) {
      if ((err as Error).name !== "NotAllowedError") toast("Could not capture tab: " + (err as Error).message, true);
    }
  }, [getOptions, onSegmentRef, showLevel, stopTab, toast]);

  const toggleMic = useCallback(async () => {
    if (mic.current) {
      mic.current.stop();
      mic.current = null;
      setMicActive(false);
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
      const seg = new SpeechSegmenter(stream, {
        onSegment: (wav) => onSegmentRef.current(wav, "Me"),
        // Only drive the meter from the mic when the meeting isn't being captured.
        onLevel: (rms) => !tab.current && showLevel(rms),
        getOptions,
      });
      await seg.start();
      mic.current = seg;
      setMicActive(true);
    } catch (err) {
      toast("Microphone error: " + (err as Error).message, true);
    }
  }, [getOptions, onSegmentRef, showLevel, toast]);

  const stopAll = useCallback(() => {
    stopTab();
    mic.current?.stop();
    mic.current = null;
    setMicActive(false);
  }, [stopTab]);

  useEffect(() => {
    window.addEventListener("beforeunload", stopAll);
    return () => {
      window.removeEventListener("beforeunload", stopAll);
      stopAll();
    };
  }, [stopAll]);

  return { tabActive, micActive, meterRef, startTab, stopTab, toggleMic, stopAll };
}
