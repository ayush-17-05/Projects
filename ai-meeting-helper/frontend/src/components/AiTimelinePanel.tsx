import { useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronUp, FileText, Send, Sparkles } from "lucide-react";
import type { AiStatusState, TimelineItem } from "../types";

type Props = {
  items: TimelineItem[];
  myId: string;
  draft: string;
  aiStatus: AiStatusState;
  sending: boolean;
  onDraftChange: (v: string) => void;
  onSend: (forceAi?: boolean) => void;
};

export function AiTimelinePanel({
  items,
  myId,
  draft,
  aiStatus,
  sending,
  onDraftChange,
  onSend,
}: Props) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [items, aiStatus]);

  const toggleCitations = (id: string) => {
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  return (
    <div className="flex flex-col flex-1 min-h-0 h-full">
      <div className="px-3 py-2 border-b border-white/10 bg-[#0b1330]/70 text-[11px] text-slate-300 flex items-center justify-between gap-2">
        <span>
          Tip: prefix <code className="text-violet-300 font-semibold">@alex</code> or click{" "}
          <strong className="text-violet-300">Ask AI</strong>
        </span>
      </div>

      <div ref={scrollRef} className="flex-1 min-h-0 overflow-y-auto p-3 space-y-3">
        {items.length === 0 ? (
          <div className="text-center py-10 px-4">
            <Sparkles className="w-8 h-8 text-violet-400/70 mx-auto mb-2" />
            <p className="text-xs text-slate-300 font-medium">
              No messages or voice captions yet.
            </p>
            <p className="text-[11px] text-slate-400 mt-1">
              Turn on your mic or ask{" "}
              <code className="text-violet-300">@alex what is the launch date?</code>
            </p>
          </div>
        ) : (
          items.map((item) => {
            const isAi = item.kind === "ai";
            const isSystem = item.kind === "system";
            const isMine = item.sender_id === myId;
            const timeLabel = new Date(item.ts).toLocaleTimeString([], {
              hour: "2-digit",
              minute: "2-digit",
            });
            const hasCitations = Boolean(item.citations && item.citations.length > 0);
            const expanded = Boolean(expandedIds[item.id]);

            if (isSystem) {
              return (
                <div
                  key={item.id}
                  className="text-[11px] text-rose-200 bg-rose-950/50 border border-rose-500/30 rounded-xl px-3 py-2"
                >
                  {item.text}
                </div>
              );
            }

            return (
              <div
                key={item.id}
                className={`flex flex-col gap-1 max-w-[95%] ${
                  isMine ? "ml-auto items-end" : "mr-auto items-start"
                }`}
              >
                <div className="flex items-center gap-1.5 px-1 text-[10px] text-slate-400">
                  <span className={isAi ? "text-violet-300 font-semibold" : "font-medium"}>
                    {item.sender_name}
                  </span>
                  {item.kind === "voice" && (
                    <span className="px-1.5 py-0.2 rounded bg-emerald-500/15 text-emerald-300 text-[9px]">
                      voice
                    </span>
                  )}
                  {isAi && item.meta?.model && (
                    <span className="px-1.5 py-0.2 rounded bg-violet-500/20 text-violet-200 text-[9px]">
                      {item.meta.provider} · {item.meta.model}
                      {item.meta.latency_ms ? ` · ${item.meta.latency_ms}ms` : ""}
                    </span>
                  )}
                </div>

                <div
                  className={`rounded-2xl px-3 py-2 border text-xs leading-relaxed break-words ${
                    isAi
                      ? "bg-violet-950/60 border-violet-400/35 text-slate-100"
                      : isMine
                        ? "bg-indigo-600/35 border-indigo-400/35 text-white"
                        : "bg-white/5 border-white/10 text-slate-200"
                  }`}
                >
                  <p className="whitespace-pre-wrap">{item.text}</p>

                  {isAi && hasCitations && (
                    <div className="mt-2 pt-2 border-t border-white/10">
                      <button
                        type="button"
                        onClick={() => toggleCitations(item.id)}
                        className="inline-flex items-center gap-1 text-[10px] font-medium text-violet-300 hover:text-violet-200"
                      >
                        <FileText className="w-3 h-3" />
                        <span>
                          {item.citations!.length} RAG Source
                          {item.citations!.length > 1 ? "s" : ""}
                        </span>
                        {expanded ? (
                          <ChevronUp className="w-3 h-3" />
                        ) : (
                          <ChevronDown className="w-3 h-3" />
                        )}
                      </button>

                      {expanded && (
                        <div className="mt-2 space-y-1.5">
                          {item.citations!.map((c) => (
                            <div
                              key={c.id}
                              className="rounded-lg bg-black/35 border border-white/10 p-2 text-[10px] space-y-1"
                            >
                              <div className="flex items-center justify-between gap-2 text-violet-200 font-semibold">
                                <span className="truncate">
                                  {c.filename}
                                  {c.page ? ` · p.${c.page}` : ""} · chunk #{c.chunk_index}
                                </span>
                                <span className="shrink-0 text-emerald-300">
                                  score {c.score.toFixed(2)}
                                </span>
                              </div>
                              <p className="text-slate-300/90 leading-snug line-clamp-4">
                                {c.text}
                              </p>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  <p className="text-[9px] text-slate-400 mt-1">{timeLabel}</p>
                </div>
              </div>
            );
          })
        )}

        {(aiStatus === "retrieving" || aiStatus === "thinking") && (
          <div className="mr-auto bg-violet-950/45 border border-violet-400/25 rounded-2xl px-3 py-2 text-xs text-violet-200 flex items-center gap-2">
            <span className="w-2 h-2 rounded-full bg-violet-400 animate-ping" />
            <span>
              {aiStatus === "retrieving"
                ? "Retrieving matching RAG chunks…"
                : "Alex is generating a grounded answer…"}
            </span>
          </div>
        )}
      </div>

      <div className="p-2.5 border-t border-white/10 bg-[#0b1330]">
        <div className="flex gap-1.5">
          <input
            value={draft}
            onChange={(e) => onDraftChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                onSend(false);
              }
            }}
            placeholder="Message room, or @alex to ask RAG AI…"
            className="flex-1 min-w-0 bg-white/5 border border-white/10 rounded-xl px-3 py-2 text-xs text-white placeholder:text-slate-400 outline-none focus:border-violet-400/60"
          />
          <button
            type="button"
            onClick={() => onSend(true)}
            disabled={sending || !draft.trim()}
            title="Send directly to Alex AI (RAG)"
            className="px-2.5 py-2 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-xs font-semibold disabled:opacity-50 flex items-center gap-1 shrink-0 transition"
          >
            <Sparkles className="w-3.5 h-3.5" />
            Ask AI
          </button>
          <button
            type="button"
            onClick={() => onSend(false)}
            disabled={sending || !draft.trim()}
            title="Send chat message"
            className="p-2 rounded-xl bg-white/10 hover:bg-white/15 text-white disabled:opacity-50 shrink-0 transition"
          >
            <Send className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
}
