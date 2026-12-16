import { useEffect, useRef } from "react";
import { Mic, MicOff, VideoOff } from "lucide-react";

type Props = {
  name: string;
  isLocal?: boolean;
  micOn: boolean;
  cameraStream?: MediaStream | null;
  isSpeaking?: boolean;
  interimCaption?: string;
};

export function ParticipantTile({
  name,
  isLocal = false,
  micOn,
  cameraStream,
  isSpeaking = false,
  interimCaption,
}: Props) {
  const videoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    if (cameraStream) {
      el.srcObject = cameraStream;
    } else {
      el.srcObject = null;
    }
  }, [cameraStream]);

  const initials = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() || "")
    .join("") || "U";

  return (
    <div
      className={`relative rounded-2xl overflow-hidden border bg-gradient-to-br from-slate-900 via-[#0d1633] to-[#080d22] flex items-center justify-center min-h-[260px] transition-all ${
        isSpeaking
          ? "border-emerald-400 shadow-[0_0_24px_rgba(52,211,153,0.28)]"
          : "border-white/10"
      }`}
    >
      {cameraStream ? (
        <video
          ref={videoRef}
          autoPlay
          playsInline
          muted
          className="absolute inset-0 w-full h-full object-cover scale-x-[-1]"
        />
      ) : (
        <div className="flex flex-col items-center justify-center gap-2.5">
          <div className="w-20 h-20 rounded-full bg-gradient-to-br from-indigo-500 to-sky-600 flex items-center justify-center text-2xl font-bold text-white shadow-lg border-2 border-white/20">
            {initials}
          </div>
          <span className="inline-flex items-center gap-1 text-[11px] text-slate-400">
            <VideoOff className="w-3 h-3" /> Camera off
          </span>
        </div>
      )}

      {interimCaption && (
        <div className="absolute bottom-12 left-3 right-3 px-3 py-1.5 rounded-lg bg-black/75 border border-white/10 text-xs text-emerald-200 text-center backdrop-blur">
          {interimCaption}
        </div>
      )}

      <div className="absolute bottom-3 left-3 px-2.5 py-1 rounded-lg bg-black/60 backdrop-blur text-xs font-medium text-white flex items-center gap-1.5">
        {micOn ? (
          <Mic className="w-3.5 h-3.5 text-emerald-400" />
        ) : (
          <MicOff className="w-3.5 h-3.5 text-rose-400" />
        )}
        <span>
          {name}
          {isLocal ? " (You)" : ""}
        </span>
      </div>
    </div>
  );
}
