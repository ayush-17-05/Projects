/** Browser neural TTS + Web Speech STT helpers for the meeting room. */

let ttsGen = 0;

function pickBestVoice(voices: SpeechSynthesisVoice[]): SpeechSynthesisVoice | null {
  const en = voices.filter((v) => v.lang.toLowerCase().startsWith("en"));
  const pool = en.length ? en : voices;
  const neural = /natural|neural|online|aria|jenny|sonia|samantha|google.*english/i;
  const female = /female|woman|aria|jenny|sonia|samantha|zira|neerja|priya|aditi/i;
  return (
    pool.find((v) => neural.test(`${v.name} ${v.voiceURI}`)) ||
    pool.find((v) => female.test(`${v.name} ${v.voiceURI}`)) ||
    pool[0] ||
    null
  );
}

function splitSentences(text: string): string[] {
  const clean = text.replace(/\[[^\]]+\]/g, "").replace(/\s+/g, " ").trim();
  if (!clean) return [];
  const parts = clean
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
  return parts.length ? parts : [clean];
}

export function primeBrowserTts(): void {
  if (typeof window === "undefined" || !window.speechSynthesis) return;
  window.speechSynthesis.getVoices();
  const u = new SpeechSynthesisUtterance(" ");
  u.volume = 0;
  window.speechSynthesis.speak(u);
  window.speechSynthesis.cancel();
}

export function stopSpeaking(): void {
  ttsGen += 1;
  if (typeof window !== "undefined" && window.speechSynthesis) {
    window.speechSynthesis.cancel();
  }
}

export function speakText(
  text: string,
  callbacks?: {
    onStart?: () => void;
    onEnd?: () => void;
    onWord?: () => void;
  },
): void {
  if (typeof window === "undefined" || !window.speechSynthesis) {
    callbacks?.onEnd?.();
    return;
  }

  const chunks = splitSentences(text);
  if (!chunks.length) {
    callbacks?.onEnd?.();
    return;
  }

  window.speechSynthesis.cancel();
  const myGen = ++ttsGen;
  const voices = window.speechSynthesis.getVoices();
  const voice = pickBestVoice(voices);

  let idx = 0;
  let started = false;

  const speakNext = () => {
    if (myGen !== ttsGen) return;
    if (idx >= chunks.length) {
      callbacks?.onEnd?.();
      return;
    }

    const utterance = new SpeechSynthesisUtterance(chunks[idx]);
    if (voice) utterance.voice = voice;
    utterance.rate = 1.03;
    utterance.pitch = 1.04;

    utterance.onstart = () => {
      if (myGen !== ttsGen) return;
      if (!started) {
        started = true;
        callbacks?.onStart?.();
      }
    };
    utterance.onboundary = () => {
      if (myGen !== ttsGen) return;
      callbacks?.onWord?.();
    };
    utterance.onend = () => {
      if (myGen !== ttsGen) return;
      idx += 1;
      speakNext();
    };
    utterance.onerror = () => {
      if (myGen !== ttsGen) return;
      idx += 1;
      speakNext();
    };

    window.speechSynthesis.speak(utterance);
  };

  speakNext();
}

export function isSpeechRecognitionSupported(): boolean {
  if (typeof window === "undefined") return false;
  const w = window as unknown as Record<string, unknown>;
  return Boolean(w.SpeechRecognition || w.webkitSpeechRecognition);
}

export function createSpeechRecognizer(): {
  start: () => void;
  stop: () => void;
  onInterim: (cb: (text: string) => void) => void;
  onFinal: (cb: (text: string) => void) => void;
  onError: (cb: (err: string) => void) => void;
} | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as {
    SpeechRecognition?: new () => SpeechRecognitionInstance;
    webkitSpeechRecognition?: new () => SpeechRecognitionInstance;
  };
  const Ctor = w.SpeechRecognition || w.webkitSpeechRecognition;
  if (!Ctor) return null;

  const rec = new Ctor();
  rec.continuous = true;
  rec.interimResults = true;
  rec.lang = "en-US";

  let active = false;
  let interimCb: ((t: string) => void) | null = null;
  let finalCb: ((t: string) => void) | null = null;
  let errorCb: ((e: string) => void) | null = null;

  rec.onresult = (event: SpeechRecognitionResultEvent) => {
    let interim = "";
    for (let i = event.resultIndex; i < event.results.length; i++) {
      const res = event.results[i];
      const transcript = res[0]?.transcript?.trim() || "";
      if (!transcript) continue;
      if (res.isFinal) {
        finalCb?.(transcript);
        interimCb?.("");
      } else {
        interim += (interim ? " " : "") + transcript;
      }
    }
    if (interim) interimCb?.(interim);
  };

  rec.onerror = (ev: { error?: string }) => {
    const code = ev?.error || "speech_error";
    if (code === "no-speech" || code === "aborted") return;
    errorCb?.(code);
  };

  rec.onend = () => {
    if (active) {
      try {
        rec.start();
      } catch {
        active = false;
      }
    }
  };

  return {
    start: () => {
      active = true;
      try {
        rec.start();
      } catch {
        /* already started */
      }
    },
    stop: () => {
      active = false;
      try {
        rec.stop();
      } catch {
        /* ignore */
      }
    },
    onInterim: (cb) => {
      interimCb = cb;
    },
    onFinal: (cb) => {
      finalCb = cb;
    },
    onError: (cb) => {
      errorCb = cb;
    },
  };
}

type SpeechRecognitionInstance = {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  start: () => void;
  stop: () => void;
  onresult: ((event: SpeechRecognitionResultEvent) => void) | null;
  onerror: ((event: { error?: string }) => void) | null;
  onend: (() => void) | null;
};

type SpeechRecognitionResultEvent = {
  resultIndex: number;
  results: ArrayLike<{
    isFinal: boolean;
    0?: { transcript?: string };
  }>;
};
