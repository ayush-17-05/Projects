import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  BookOpen,
  Copy,
  Database,
  FileCheck2,
  Mic,
  MicOff,
  Radio,
  Settings,
  Sparkles,
  Users,
  Video,
  VideoOff,
} from "lucide-react";
import { AiAvatarTile } from "./components/AiAvatarTile";
import { AiTimelinePanel } from "./components/AiTimelinePanel";
import { KnowledgeBasePanel } from "./components/KnowledgeBasePanel";
import { ParticipantTile } from "./components/ParticipantTile";
import { SettingsModal } from "./components/SettingsModal";
import {
  createSpeechRecognizer,
  isSpeechRecognitionSupported,
  primeBrowserTts,
  speakText,
  stopSpeaking,
} from "./lib/speech";
import type {
  AiStatusState,
  HealthResponse,
  Participant,
  ProviderName,
  RagDocument,
  TimelineItem,
} from "./types";

type SidebarTab = "ai" | "kb" | "summary";

function getRoomIdFromUrl(): string {
  const params = new URLSearchParams(window.location.search);
  return (params.get("room") || "product-sync").trim() || "product-sync";
}

function getOrCreateUserId(): string {
  const key = "aria_meeting_uid";
  let val = sessionStorage.getItem(key);
  if (!val) {
    val = `user_${Math.random().toString(36).slice(2, 9)}`;
    sessionStorage.setItem(key, val);
  }
  return val;
}

export default function App() {
  const [roomId] = useState<string>(() => getRoomIdFromUrl());
  const [myId] = useState<string>(() => getOrCreateUserId());
  const [userName, setUserName] = useState<string>(
    () => localStorage.getItem("aria_meeting_name") || "Ayush",
  );
  const [topic, setTopic] = useState("Q3 NexusOps Architecture & Launch Sync");

  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [provider, setProvider] = useState<ProviderName>("ollama");
  const [model, setModel] = useState<string>("llama3.2:latest");
  const [geminiKey, setGeminiKey] = useState<string>("");
  const [topK, setTopK] = useState<number>(4);
  const [autoSpeak, setAutoSpeak] = useState<boolean>(true);
  const [settingsOpen, setSettingsOpen] = useState<boolean>(false);

  const [participants, setParticipants] = useState<Participant[]>([]);
  const [timeline, setTimeline] = useState<TimelineItem[]>([]);
  const [documents, setDocuments] = useState<RagDocument[]>([]);
  const [aiStatus, setAiStatus] = useState<AiStatusState>("idle");
  const [wsConnected, setWsConnected] = useState<boolean>(false);

  const [sidebarTab, setSidebarTab] = useState<SidebarTab>("ai");
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);

  const [micOn, setMicOn] = useState(false);
  const [interimCaption, setInterimCaption] = useState("");
  const [camStream, setCamStream] = useState<MediaStream | null>(null);

  const [summaryText, setSummaryText] = useState<string>("");
  const [summaryMeta, setSummaryMeta] = useState<string>("");
  const [summarizing, setSummarizing] = useState<boolean>(false);
  const [toast, setToast] = useState<{ msg: string; isError?: boolean } | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const recognizerRef = useRef<ReturnType<typeof createSpeechRecognizer>>(null);
  const autoSpeakRef = useRef(autoSpeak);
  const providerRef = useRef(provider);
  const modelRef = useRef(model);
  const geminiKeyRef = useRef(geminiKey);
  const topKRef = useRef(topK);

  useEffect(() => {
    autoSpeakRef.current = autoSpeak;
  }, [autoSpeak]);
  useEffect(() => {
    providerRef.current = provider;
  }, [provider]);
  useEffect(() => {
    modelRef.current = model;
  }, [model]);
  useEffect(() => {
    geminiKeyRef.current = geminiKey;
  }, [geminiKey]);
  useEffect(() => {
    topKRef.current = topK;
  }, [topK]);

  const showToast = useCallback((msg: string, isError = false) => {
    setToast({ msg, isError });
    window.setTimeout(() => setToast(null), 4000);
  }, []);

  const refreshHealth = useCallback(async () => {
    try {
      const resp = await fetch("/api/health");
      if (!resp.ok) return;
      const data = (await resp.json()) as HealthResponse;
      setHealth(data);
      if (!data.ollama.online && data.gemini.configured) {
        setProvider("gemini");
        setModel(data.gemini.default_model);
      } else if (data.ollama.chat_models?.length) {
        setModel((prev) =>
          data.ollama.chat_models.includes(prev) ? prev : data.ollama.chat_models[0],
        );
      }
    } catch {
      /* backend starting */
    }
  }, []);

  const refreshDocs = useCallback(async () => {
    try {
      const resp = await fetch(`/api/documents?room_id=${encodeURIComponent(roomId)}`);
      if (!resp.ok) return;
      const data = await resp.json();
      setDocuments(data.documents || []);
    } catch {
      /* ignore */
    }
  }, [roomId]);

  useEffect(() => {
    void refreshHealth();
    void refreshDocs();
  }, [refreshHealth, refreshDocs]);

  // Arm browser TTS on first interaction
  useEffect(() => {
    const arm = () => {
      primeBrowserTts();
      window.removeEventListener("pointerdown", arm, true);
    };
    window.addEventListener("pointerdown", arm, true);
    return () => window.removeEventListener("pointerdown", arm, true);
  }, []);

  // WebSocket Room Connection with automatic reconnect
  useEffect(() => {
    let disposed = false;
    let ws: WebSocket | null = null;
    let reconnectTimer: number | null = null;

    const connect = () => {
      if (disposed) return;
      const proto = window.location.protocol === "https:" ? "wss" : "ws";
      const wsUrl = `${proto}://${window.location.host}/ws/${encodeURIComponent(roomId)}?name=${encodeURIComponent(userName)}&participant_id=${encodeURIComponent(myId)}&topic=${encodeURIComponent(topic)}`;
      ws = new WebSocket(wsUrl);
      wsRef.current = ws;

      ws.onopen = () => {
        if (!disposed) setWsConnected(true);
      };
      ws.onclose = () => {
        if (disposed) return;
        setWsConnected(false);
        wsRef.current = null;
        reconnectTimer = window.setTimeout(connect, 1500);
      };

      ws.onmessage = (ev) => {
        try {
          const payload = JSON.parse(ev.data);
          if (payload.type === "room:state") {
            setParticipants(payload.participants || []);
            setTimeline(payload.timeline || []);
            if (payload.topic) setTopic(payload.topic);
          } else if (payload.type === "room:participants") {
            setParticipants(payload.participants || []);
          } else if (payload.type === "room:topic" && payload.topic) {
            setTopic(payload.topic);
          } else if (payload.type === "ai:status") {
            if (
              payload.status === "listening_followup" ||
              payload.status === "retrieving" ||
              payload.status === "thinking"
            ) {
              setAiStatus(payload.status);
            } else if (payload.status === "idle") {
              setAiStatus((curr) => (curr === "speaking" ? "speaking" : "idle"));
            }
          } else if (payload.type === "timeline:item" && payload.item) {
            const item = payload.item as TimelineItem;
            setTimeline((prev) =>
              prev.some((x) => x.id === item.id) ? prev : [...prev, item],
            );
            if (item.kind === "ai" && item.speak && autoSpeakRef.current) {
              speakText(item.text, {
                onStart: () => setAiStatus("speaking"),
                onEnd: () => setAiStatus("idle"),
              });
            }
          }
        } catch {
          /* ignore malformed ws frame */
        }
      };
    };

    connect();

    return () => {
      disposed = true;
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
      ws?.close();
      wsRef.current = null;
    };
  }, [roomId, myId, userName, topic]);

  // Mic Speech-to-Text setup
  const toggleMic = () => {
    if (micOn) {
      recognizerRef.current?.stop();
      recognizerRef.current = null;
      setMicOn(false);
      setInterimCaption("");
      wsRef.current?.send(
        JSON.stringify({ type: "media:update", mic_on: false, is_speaking: false }),
      );
      return;
    }

    if (!isSpeechRecognitionSupported()) {
      showToast(
        "Web Speech API requires Chrome or Edge. You can still use @alex chat!",
        true,
      );
      return;
    }

    primeBrowserTts();
    const rec = createSpeechRecognizer();
    if (!rec) return;
    recognizerRef.current = rec;

    rec.onInterim((txt) => {
      setInterimCaption(txt);
    });
    rec.onFinal((finalText) => {
      setInterimCaption("");
      if (wsRef.current?.readyState === WebSocket.OPEN) {
        wsRef.current.send(
          JSON.stringify({
            type: "voice:transcript",
            text: finalText,
            provider: providerRef.current,
            model: modelRef.current,
            gemini_api_key: geminiKeyRef.current || null,
            top_k: topKRef.current,
            speak: autoSpeakRef.current,
          }),
        );
      } else {
        showToast("Backend WebSocket is disconnected — check backend server on port 8000.", true);
      }
    });
    rec.onError((code) => {
      if (code === "not-allowed") {
        showToast("Microphone permission denied in browser.", true);
        setMicOn(false);
      }
    });

    rec.start();
    setMicOn(true);
    wsRef.current?.send(
      JSON.stringify({ type: "media:update", mic_on: true, is_speaking: true }),
    );
  };

  const toggleCamera = async () => {
    if (camStream) {
      camStream.getTracks().forEach((t) => t.stop());
      setCamStream(null);
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
      setCamStream(stream);
    } catch {
      showToast("Camera unavailable or permission denied.", true);
    }
  };

  const sendMessage = async (forceAi = false) => {
    const clean = draft.trim();
    if (!clean) return;
    primeBrowserTts();
    setSending(true);
    try {
      if (wsRef.current?.readyState === WebSocket.OPEN) {
        wsRef.current.send(
          JSON.stringify({
            type: "chat:send",
            text: clean,
            force_ai: forceAi,
            provider,
            model,
            gemini_api_key: geminiKey || null,
            top_k: topK,
            speak: autoSpeak,
          }),
        );
        setDraft("");
      } else {
        // REST fallback if WebSocket is reconnecting
        setAiStatus("thinking");
        const resp = await fetch(`/api/rooms/${encodeURIComponent(roomId)}/ask`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            question: clean,
            asked_by: userName,
            provider,
            model,
            gemini_api_key: geminiKey || null,
            top_k: topK,
            speak: autoSpeak,
          }),
        });
        const data = await resp.json();
        if (!resp.ok) throw new Error(data.detail || "AI request failed");
        const userItem: TimelineItem = {
          id: `local_${Date.now()}`,
          kind: "chat",
          sender_id: myId,
          sender_name: userName,
          text: clean,
          ts: Date.now(),
        };
        setTimeline((prev) => [...prev, userItem, data.item]);
        setDraft("");
        if (autoSpeak && data.item?.text) {
          speakText(data.item.text, {
            onStart: () => setAiStatus("speaking"),
            onEnd: () => setAiStatus("idle"),
          });
        } else {
          setAiStatus("idle");
        }
      }
    } catch (err: unknown) {
      setAiStatus("idle");
      showToast(err instanceof Error ? err.message : "Failed to send message", true);
    } finally {
      setSending(false);
    }
  };

  const handleGenerateSummary = async () => {
    setSidebarTab("summary");
    setSummarizing(true);
    try {
      const resp = await fetch(`/api/rooms/${encodeURIComponent(roomId)}/summary`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider,
          model,
          gemini_api_key: geminiKey || null,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.detail || "Summary failed");
      setSummaryText(data.summary);
      setSummaryMeta(`${data.provider} · ${data.model}`);
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : "Failed to summarize", true);
    } finally {
      setSummarizing(false);
    }
  };

  const handleIndexTranscript = async () => {
    try {
      const params = new URLSearchParams({ provider });
      if (geminiKey) params.set("gemini_api_key", geminiKey);
      const resp = await fetch(
        `/api/rooms/${encodeURIComponent(roomId)}/index-transcript?${params.toString()}`,
        { method: "POST" },
      );
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.detail || "Indexing failed");
      showToast(
        `Indexed meeting transcript (${data.document.chunk_count} chunks) into RAG!`,
      );
      await refreshDocs();
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : "Indexing failed", true);
    }
  };

  const copyRoomLink = async () => {
    const url = `${window.location.origin}/?room=${encodeURIComponent(roomId)}`;
    await navigator.clipboard.writeText(url);
    showToast("Room link copied — open in another tab to demo multi-user sync!");
  };

  const lastAiLine = useMemo(() => {
    for (let i = timeline.length - 1; i >= 0; i--) {
      if (timeline[i].kind === "ai") return timeline[i].text;
    }
    return undefined;
  }, [timeline]);

  const remoteParticipants = participants.filter((p) => p.id !== myId);

  return (
    <div className="h-screen flex flex-col bg-[#070b1a] text-slate-100 overflow-hidden">
      {/* Header */}
      <header className="shrink-0 h-14 px-4 border-b border-white/10 bg-[#0a1026] flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-violet-500 to-indigo-600 flex items-center justify-center shadow">
            <Sparkles className="w-4 h-4 text-white" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h1 className="text-sm font-bold text-white truncate">{topic}</h1>
              <span
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                  wsConnected
                    ? "bg-emerald-500/15 text-emerald-300 border border-emerald-500/30"
                    : "bg-rose-500/15 text-rose-300 border border-rose-500/30"
                }`}
              >
                <Radio className="w-2.5 h-2.5" />
                {wsConnected ? "LIVE" : "OFFLINE"}
              </span>
            </div>
            <p className="text-[11px] text-slate-400">
              Room: <code className="text-slate-300">{roomId}</code> ·{" "}
              {participants.length + 1} in room (incl. Alex AI)
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setSidebarTab("kb")}
            className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs text-slate-200"
          >
            <Database className="w-3.5 h-3.5 text-violet-300" />
            <span>{documents.length} RAG Docs</span>
          </button>

          <button
            type="button"
            onClick={() => setSettingsOpen(true)}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-violet-600/25 hover:bg-violet-600/35 border border-violet-400/35 text-xs font-medium text-violet-100"
          >
            <Settings className="w-3.5 h-3.5" />
            <span>
              {provider === "ollama" ? "Ollama" : "Gemini"} · {model}
            </span>
          </button>

          <button
            type="button"
            onClick={copyRoomLink}
            className="hidden md:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs text-slate-200"
          >
            <Copy className="w-3.5 h-3.5" />
            <span>Invite Tab</span>
          </button>
        </div>
      </header>

      {/* Main Content */}
      <div className="flex-1 min-h-0 flex flex-col lg:flex-row">
        {/* Left: Video/Participant Grid + Controls */}
        <div className="flex-1 min-w-0 flex flex-col p-3 sm:p-4 gap-3">
          <div
            className={`flex-1 min-h-0 grid gap-3 ${
              remoteParticipants.length > 0
                ? "grid-cols-1 sm:grid-cols-2 lg:grid-cols-3"
                : "grid-cols-1 md:grid-cols-2"
            }`}
          >
            <AiAvatarTile
              status={aiStatus}
              providerLabel={provider === "ollama" ? "Ollama" : "Gemini"}
              modelLabel={model}
              lastLine={lastAiLine}
              onStopSpeaking={() => {
                stopSpeaking();
                setAiStatus("idle");
              }}
            />

            <ParticipantTile
              name={userName}
              isLocal
              micOn={micOn}
              cameraStream={camStream}
              isSpeaking={Boolean(interimCaption)}
              interimCaption={interimCaption}
            />

            {remoteParticipants.map((p) => (
              <ParticipantTile
                key={p.id}
                name={p.name}
                micOn={p.mic_on}
                isSpeaking={p.is_speaking}
              />
            ))}
          </div>

          {/* Bottom Control Bar */}
          <div className="shrink-0 flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 rounded-2xl bg-[#0b122b] border border-white/10">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={toggleMic}
                className={`px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center gap-2 transition ${
                  micOn
                    ? "bg-emerald-600 hover:bg-emerald-500 text-white"
                    : "bg-white/10 hover:bg-white/15 text-slate-200"
                }`}
              >
                {micOn ? <Mic className="w-4 h-4" /> : <MicOff className="w-4 h-4" />}
                <span>{micOn ? "Mic Live (STT On)" : "Start Voice Mic"}</span>
              </button>

              <button
                type="button"
                onClick={toggleCamera}
                className={`px-3 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition ${
                  camStream
                    ? "bg-indigo-600 hover:bg-indigo-500 text-white"
                    : "bg-white/10 hover:bg-white/15 text-slate-200"
                }`}
              >
                {camStream ? (
                  <Video className="w-4 h-4" />
                ) : (
                  <VideoOff className="w-4 h-4" />
                )}
                <span className="hidden sm:inline">
                  {camStream ? "Cam On" : "Cam Off"}
                </span>
              </button>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleIndexTranscript}
                className="px-3 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs text-slate-200 flex items-center gap-1.5"
                title="Save current meeting transcript into RAG vector store"
              >
                <FileCheck2 className="w-3.5 h-3.5 text-emerald-300" />
                <span className="hidden sm:inline">Index Transcript</span>
              </button>

              <button
                type="button"
                onClick={handleGenerateSummary}
                className="px-3 py-2 rounded-xl bg-violet-600/25 hover:bg-violet-600/40 border border-violet-400/40 text-xs font-semibold text-violet-100 flex items-center gap-1.5"
              >
                <BookOpen className="w-3.5 h-3.5" />
                <span>Summarize</span>
              </button>
            </div>
          </div>
        </div>

        {/* Right Sidebar */}
        <aside className="w-full lg:w-[400px] xl:w-[430px] shrink-0 border-t lg:border-t-0 lg:border-l border-white/10 bg-[#0a1026] flex flex-col min-h-[340px] lg:min-h-0">
          {/* Tabs */}
          <div className="shrink-0 grid grid-cols-3 border-b border-white/10 bg-[#080d20]">
            <button
              type="button"
              onClick={() => setSidebarTab("ai")}
              className={`py-2.5 text-xs font-semibold flex items-center justify-center gap-1.5 border-b-2 transition ${
                sidebarTab === "ai"
                  ? "border-violet-400 text-white bg-white/5"
                  : "border-transparent text-slate-400 hover:text-slate-200"
              }`}
            >
              <Sparkles className="w-3.5 h-3.5" />
              AI & Chat
            </button>
            <button
              type="button"
              onClick={() => setSidebarTab("kb")}
              className={`py-2.5 text-xs font-semibold flex items-center justify-center gap-1.5 border-b-2 transition ${
                sidebarTab === "kb"
                  ? "border-violet-400 text-white bg-white/5"
                  : "border-transparent text-slate-400 hover:text-slate-200"
              }`}
            >
              <Database className="w-3.5 h-3.5" />
              RAG Docs ({documents.length})
            </button>
            <button
              type="button"
              onClick={() => setSidebarTab("summary")}
              className={`py-2.5 text-xs font-semibold flex items-center justify-center gap-1.5 border-b-2 transition ${
                sidebarTab === "summary"
                  ? "border-violet-400 text-white bg-white/5"
                  : "border-transparent text-slate-400 hover:text-slate-200"
              }`}
            >
              <Users className="w-3.5 h-3.5" />
              Summary
            </button>
          </div>

          {sidebarTab === "ai" && (
            <AiTimelinePanel
              items={timeline}
              myId={myId}
              draft={draft}
              aiStatus={aiStatus}
              sending={sending}
              onDraftChange={setDraft}
              onSend={(forceAi) => void sendMessage(forceAi)}
            />
          )}

          {sidebarTab === "kb" && (
            <KnowledgeBasePanel
              roomId={roomId}
              documents={documents}
              provider={provider}
              geminiKey={geminiKey}
              onRefreshDocs={refreshDocs}
              onToast={showToast}
            />
          )}

          {sidebarTab === "summary" && (
            <div className="flex-1 min-h-0 overflow-y-auto p-3 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-xs font-semibold text-white">
                    Meeting Notes & Action Items
                  </h3>
                  {summaryMeta && (
                    <p className="text-[10px] text-slate-400">{summaryMeta}</p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={handleGenerateSummary}
                  disabled={summarizing}
                  className="px-3 py-1.5 rounded-lg bg-violet-600 hover:bg-violet-500 text-xs font-semibold text-white disabled:opacity-50"
                >
                  {summarizing ? "Generating…" : "Generate"}
                </button>
              </div>

              {summaryText ? (
                <div className="rounded-xl bg-white/5 border border-white/10 p-3 text-xs text-slate-200 whitespace-pre-wrap leading-relaxed">
                  {summaryText}
                </div>
              ) : (
                <p className="text-xs text-slate-400 py-8 text-center">
                  Click <strong>Generate</strong> to summarize the live meeting transcript
                  and attached documents.
                </p>
              )}

              <div className="pt-3 border-t border-white/10 space-y-1.5">
                <label className="text-[11px] text-slate-400 block">
                  Your Display Name
                </label>
                <input
                  value={userName}
                  onChange={(e) => {
                    setUserName(e.target.value);
                    localStorage.setItem("aria_meeting_name", e.target.value);
                  }}
                  className="w-full bg-white/5 border border-white/10 rounded-lg px-2.5 py-1.5 text-xs text-white outline-none focus:border-violet-400"
                />
              </div>
            </div>
          )}
        </aside>
      </div>

      {/* Toast */}
      {toast && (
        <div
          className={`fixed bottom-4 left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-xl text-xs font-medium shadow-xl border ${
            toast.isError
              ? "bg-rose-950/90 border-rose-500/50 text-rose-100"
              : "bg-slate-900/95 border-violet-400/40 text-slate-100"
          }`}
        >
          {toast.msg}
        </div>
      )}

      <SettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        health={health}
        provider={provider}
        onProviderChange={setProvider}
        model={model}
        onModelChange={setModel}
        geminiKey={geminiKey}
        onGeminiKeyChange={setGeminiKey}
        autoSpeak={autoSpeak}
        onAutoSpeakChange={setAutoSpeak}
        topK={topK}
        onTopKChange={setTopK}
      />
    </div>
  );
}
