import { X } from "lucide-react";
import type { HealthResponse, ProviderName } from "../types";

type Props = {
  open: boolean;
  onClose: () => void;
  health: HealthResponse | null;
  provider: ProviderName;
  onProviderChange: (p: ProviderName) => void;
  model: string;
  onModelChange: (m: string) => void;
  geminiKey: string;
  onGeminiKeyChange: (k: string) => void;
  autoSpeak: boolean;
  onAutoSpeakChange: (v: boolean) => void;
  topK: number;
  onTopKChange: (k: number) => void;
};

export function SettingsModal({
  open,
  onClose,
  health,
  provider,
  onProviderChange,
  model,
  onModelChange,
  geminiKey,
  onGeminiKeyChange,
  autoSpeak,
  onAutoSpeakChange,
  topK,
  onTopKChange,
}: Props) {
  if (!open) return null;

  const ollamaModels = health?.ollama.chat_models?.length
    ? health.ollama.chat_models
    : [health?.defaults.ollama_chat_model || "llama3.2:latest"];
  const geminiModels = health?.gemini.models?.length
    ? health.gemini.models
    : ["gemini-2.5-flash", "gemini-2.5-flash-lite", "gemini-2.0-flash"];

  const modelOptions = provider === "gemini" ? geminiModels : ollamaModels;

  return (
    <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-md rounded-2xl bg-[#0e1532] border border-white/15 shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-4 py-3 border-b border-white/10">
          <h2 className="text-sm font-semibold text-white">
            LLM & RAG Settings
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-slate-400 hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-4 text-xs">
          {/* Provider Switch */}
          <div className="space-y-1.5">
            <label className="text-slate-300 font-medium block">
              LLM Provider
            </label>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  onProviderChange("ollama");
                  onModelChange(ollamaModels[0]);
                }}
                className={`py-2 px-3 rounded-xl border text-left transition ${
                  provider === "ollama"
                    ? "bg-violet-600/30 border-violet-400 text-white"
                    : "bg-white/5 border-white/10 text-slate-300"
                }`}
              >
                <div className="font-semibold">Ollama (Local)</div>
                <div className="text-[10px] text-slate-400">
                  {health?.ollama.online ? "Online" : "Offline"} ·{" "}
                  {ollamaModels[0]}
                </div>
              </button>

              <button
                type="button"
                onClick={() => {
                  onProviderChange("gemini");
                  onModelChange(geminiModels[0]);
                }}
                className={`py-2 px-3 rounded-xl border text-left transition ${
                  provider === "gemini"
                    ? "bg-violet-600/30 border-violet-400 text-white"
                    : "bg-white/5 border-white/10 text-slate-300"
                }`}
              >
                <div className="font-semibold">Google Gemini</div>
                <div className="text-[10px] text-slate-400">
                  {health?.gemini.configured || geminiKey
                    ? "Key Ready"
                    : "Needs API Key"}
                </div>
              </button>
            </div>
          </div>

          {/* Model Select */}
          <div className="space-y-1.5">
            <label className="text-slate-300 font-medium block">Model</label>
            <select
              value={model}
              onChange={(e) => onModelChange(e.target.value)}
              className="w-full bg-[#090e24] border border-white/15 rounded-xl px-3 py-2 text-white outline-none focus:border-violet-400"
            >
              {modelOptions.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          </div>

          {/* Gemini Key (session only) */}
          <div className="space-y-1.5">
            <label className="text-slate-300 font-medium block">
              Gemini API Key (optional override)
            </label>
            <input
              type="password"
              value={geminiKey}
              onChange={(e) => onGeminiKeyChange(e.target.value)}
              placeholder={
                health?.gemini.configured
                  ? "Configured in backend/.env (leave blank to use .env)"
                  : "AIza..."
              }
              className="w-full bg-white/5 border border-white/15 rounded-xl px-3 py-2 text-white outline-none focus:border-violet-400"
            />
          </div>

          {/* Top-K */}
          <div className="space-y-1.5">
            <div className="flex justify-between text-slate-300">
              <span className="font-medium">RAG Top-K Chunks</span>
              <span className="text-violet-300 font-semibold">{topK}</span>
            </div>
            <input
              type="range"
              min={1}
              max={8}
              value={topK}
              onChange={(e) => onTopKChange(Number(e.target.value))}
              className="w-full accent-violet-500"
            />
          </div>

          {/* Auto-speak */}
          <label className="flex items-center justify-between gap-3 py-1 cursor-pointer">
            <span className="text-slate-300 font-medium">
              Speak AI replies aloud (Browser Neural TTS)
            </span>
            <input
              type="checkbox"
              checked={autoSpeak}
              onChange={(e) => onAutoSpeakChange(e.target.checked)}
              className="w-4 h-4 accent-violet-500"
            />
          </label>
        </div>

        <div className="px-4 py-3 border-t border-white/10 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-xs font-semibold"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
