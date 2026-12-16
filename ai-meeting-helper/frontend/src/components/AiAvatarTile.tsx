import { Sparkles, Volume2, VolumeX } from "lucide-react";
import type { AiStatusState } from "../types";

type Props = {
  status: AiStatusState;
  providerLabel: string;
  modelLabel: string;
  lastLine?: string;
  onStopSpeaking: () => void;
};

export function AiAvatarTile({
  status,
  providerLabel,
  modelLabel,
  lastLine,
  onStopSpeaking,
}: Props) {
  const isSpeaking = status === "speaking";
  const isBusy = status === "retrieving" || status === "thinking";
  const isArmed = status === "listening_followup";

  const badgeText =
    status === "listening_followup"
      ? "Ask your question…"
      : status === "retrieving"
        ? "Searching RAG…"
        : status === "thinking"
          ? "Thinking…"
          : status === "speaking"
            ? "Speaking"
            : "Listening";

  return (
    <div
      className={`relative rounded-2xl overflow-hidden border transition-all duration-300 bg-gradient-to-b from-[#17123a] via-[#0e1738] to-[#080d22] flex flex-col items-center justify-center p-5 min-h-[260px] ${
        isSpeaking
          ? "border-violet-400 shadow-[0_0_32px_rgba(139,92,246,0.35)]"
          : isArmed
            ? "border-emerald-400 shadow-[0_0_26px_rgba(52,211,153,0.28)]"
          : isBusy
            ? "border-indigo-400/70 shadow-[0_0_24px_rgba(99,102,241,0.22)]"
            : "border-white/10"
      }`}
    >
      {/* Top badges */}
      <div className="absolute top-3 left-3 right-3 flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium bg-black/45 border border-white/10 text-slate-200">
          <span
            className={`w-2 h-2 rounded-full ${
              isSpeaking || isArmed
                ? "bg-emerald-400 animate-ping"
                : isBusy
                  ? "bg-amber-400 animate-pulse"
                  : "bg-violet-400"
            }`}
          />
          {badgeText}
        </span>

        <span className="px-2.5 py-0.5 rounded-full bg-violet-600/80 border border-violet-400/40 text-[10px] font-bold tracking-wide uppercase text-white">
          AI · {providerLabel}
        </span>
      </div>

      {/* Reactive Avatar Core */}
      <div className="relative flex items-center justify-center my-4">
        <div
          className={`absolute w-36 h-36 rounded-full border border-violet-400/25 transition-transform duration-500 ${
            isSpeaking ? "scale-125 opacity-90 animate-pulse" : "scale-100 opacity-40"
          }`}
        />
        <div
          className={`absolute w-28 h-28 rounded-full border border-indigo-400/30 transition-transform duration-300 ${
            isBusy ? "animate-spin border-t-violet-300" : ""
          }`}
        />
        <div
          className={`relative w-24 h-24 rounded-full bg-gradient-to-br from-violet-500 via-indigo-600 to-purple-800 flex items-center justify-center shadow-xl border-2 ${
            isSpeaking ? "border-violet-200 scale-105" : "border-violet-300/40"
          } transition-transform`}
        >
          {/* Stylized AI face / wave emblem */}
          <svg
            viewBox="0 0 80 80"
            className="w-16 h-16 text-white"
            fill="none"
            aria-hidden="true"
          >
            <circle cx="28" cy="32" r="3.5" fill="currentColor" opacity="0.95" />
            <circle cx="52" cy="32" r="3.5" fill="currentColor" opacity="0.95" />
            {isSpeaking ? (
              <g className="animate-pulse">
                <rect x="26" y="46" width="4" height="10" rx="2" fill="currentColor" />
                <rect x="33" y="43" width="4" height="16" rx="2" fill="currentColor" />
                <rect x="40" y="45" width="4" height="12" rx="2" fill="currentColor" />
                <rect x="47" y="43" width="4" height="16" rx="2" fill="currentColor" />
              </g>
            ) : (
              <path
                d="M29 48 C34 53, 46 53, 51 48"
                stroke="currentColor"
                strokeWidth="3.2"
                strokeLinecap="round"
              />
            )}
          </svg>
        </div>
      </div>

      {/* Caption preview */}
      <div className="text-center max-w-md px-3">
        <p className="text-xs font-semibold text-violet-200 flex items-center justify-center gap-1.5">
          <Sparkles className="w-3.5 h-3.5 text-violet-300" />
          Alex AI Assistant
          <span className="text-[10px] font-normal text-slate-400">({modelLabel})</span>
        </p>
        <p className="mt-1.5 text-xs text-slate-300/90 line-clamp-2 min-h-[32px]">
          {lastLine || 'Say "Hey Alex..." on mic or type @alex in chat to query your Knowledge Base.'}
        </p>
      </div>

      {/* Bottom controls */}
      <div className="absolute bottom-3 left-3 right-3 flex items-center justify-between">
        <div className="px-2.5 py-1 rounded-lg bg-black/50 backdrop-blur text-xs font-medium text-white flex items-center gap-1.5">
          <Volume2 className="w-3.5 h-3.5 text-violet-300" />
          <span>Alex AI (RAG)</span>
        </div>

        {isSpeaking && (
          <button
            type="button"
            onClick={onStopSpeaking}
            className="px-2.5 py-1 rounded-lg bg-rose-500/80 hover:bg-rose-500 text-white text-xs font-medium flex items-center gap-1 transition"
          >
            <VolumeX className="w-3.5 h-3.5" />
            Stop Voice
          </button>
        )}
      </div>
    </div>
  );
}
