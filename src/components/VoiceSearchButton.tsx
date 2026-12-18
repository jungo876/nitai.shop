"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";

/** The part of the browser's Web Speech API used here (not in TypeScript's DOM types). */
interface Recognition {
  lang: string;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  abort(): void;
}
type SpeechWindow = { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition };

const speech = () => {
  const w = window as unknown as SpeechWindow;
  return w.SpeechRecognition ?? w.webkitSpeechRecognition;
};
const never = () => () => {};

/** Microphone button: speak a product name to search. Hidden where the phone or browser can't do it. */
export default function VoiceSearchButton({ onText }: { onText: (text: string) => void }) {
  const supported = useSyncExternalStore(never, () => Boolean(speech()), () => false);
  const [blocked, setBlocked] = useState(false);
  const [listening, setListening] = useState(false);
  const active = useRef<Recognition | null>(null);

  useEffect(() => () => active.current?.abort(), []);

  if (!supported || blocked) return null;

  function toggle() {
    if (listening) return active.current?.abort();
    const Speech = speech();
    if (!Speech) return;
    const r = new Speech();
    active.current = r;
    r.lang = "en-IN"; // product names are in English
    r.onresult = (e) => {
      const text = e.results[0]?.[0]?.transcript?.replace(/[.?!]+$/, "").trim();
      if (text) onText(text);
    };
    r.onerror = (e) => {
      // The browser has the button but no speech service behind it.
      if (e.error === "service-not-allowed" || e.error === "language-not-supported") setBlocked(true);
    };
    r.onend = () => setListening(false);
    try {
      r.start();
      setListening(true);
    } catch {
      setBlocked(true);
    }
  }

  return (
    <>
      <div className="h-6 w-px bg-card-border mx-2" />
      <button
        type="button"
        onClick={toggle}
        aria-pressed={listening}
        aria-label={listening ? "Stop listening" : "Voice search"}
        className={`p-1.5 transition-colors flex items-center justify-center rounded-full ${listening ? "bg-primary text-white animate-pulse" : "text-muted hover:text-primary"}`}
      >
        <svg aria-hidden="true" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M19 11a7 7 0 01-7 7m0 0a7 7 0 01-7-7m7 7v4m0 0H8m4 0h4m-4-8a3 3 0 01-3-3V5a3 3 0 116 0v6a3 3 0 01-3 3z" />
        </svg>
      </button>
    </>
  );
}
