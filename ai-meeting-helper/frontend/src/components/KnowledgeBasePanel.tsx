import { useState, type ChangeEvent } from "react";
import { Database, FileText, Plus, Search, Trash2, Upload } from "lucide-react";
import type { Citation, ProviderName, RagDocument } from "../types";

type Props = {
  roomId: string;
  documents: RagDocument[];
  provider: ProviderName;
  geminiKey: string;
  onRefreshDocs: () => Promise<void>;
  onToast: (msg: string, isError?: boolean) => void;
};

export function KnowledgeBasePanel({
  roomId,
  documents,
  provider,
  geminiKey,
  onRefreshDocs,
  onToast,
}: Props) {
  const [uploading, setUploading] = useState(false);
  const [showPaste, setShowPaste] = useState(false);
  const [noteTitle, setNoteTitle] = useState("");
  const [noteBody, setNoteBody] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [searchResults, setSearchResults] = useState<Citation[] | null>(null);

  const handleFileUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;

    setUploading(true);
    try {
      const form = new FormData();
      form.append("file", file);
      form.append("room_id", roomId);
      form.append("provider", provider);
      if (geminiKey) form.append("gemini_api_key", geminiKey);

      const resp = await fetch("/api/documents/upload", {
        method: "POST",
        body: form,
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.detail || "Upload failed");

      onToast(
        `Indexed ${data.document.filename} (${data.document.chunk_count} chunks · ${data.document.embed_provider})`,
      );
      await onRefreshDocs();
    } catch (err: unknown) {
      onToast(err instanceof Error ? err.message : "Upload failed", true);
    } finally {
      setUploading(false);
    }
  };

  const handleAddNote = async () => {
    if (!noteTitle.trim() || noteBody.trim().length < 10) {
      onToast("Provide a title and at least 10 characters of text.", true);
      return;
    }
    setUploading(true);
    try {
      const resp = await fetch("/api/documents/text", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: noteTitle.trim(),
          content: noteBody.trim(),
          room_id: roomId,
          provider,
          gemini_api_key: geminiKey || null,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.detail || "Failed to index note");

      onToast(`Indexed "${data.document.filename}" (${data.document.chunk_count} chunks)`);
      setNoteTitle("");
      setNoteBody("");
      setShowPaste(false);
      await onRefreshDocs();
    } catch (err: unknown) {
      onToast(err instanceof Error ? err.message : "Failed to index note", true);
    } finally {
      setUploading(false);
    }
  };

  const handleDelete = async (docId: string, filename: string) => {
    try {
      const resp = await fetch(`/api/documents/${encodeURIComponent(docId)}`, {
        method: "DELETE",
      });
      if (!resp.ok) throw new Error("Delete failed");
      onToast(`Removed ${filename}`);
      await onRefreshDocs();
    } catch (err: unknown) {
      onToast(err instanceof Error ? err.message : "Delete failed", true);
    }
  };

  const handleSearchTest = async () => {
    if (!searchQuery.trim()) return;
    setSearching(true);
    try {
      const resp = await fetch("/api/rag/search", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          query: searchQuery.trim(),
          room_id: roomId,
          top_k: 4,
          gemini_api_key: geminiKey || null,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.detail || "Search failed");
      setSearchResults(data.results || []);
    } catch (err: unknown) {
      onToast(err instanceof Error ? err.message : "Search failed", true);
    } finally {
      setSearching(false);
    }
  };

  return (
    <div className="flex flex-col flex-1 min-h-0 h-full overflow-y-auto p-3 space-y-4">
      {/* Upload & Paste actions */}
      <div className="space-y-2">
        <label className="flex flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed border-violet-400/40 bg-violet-950/20 hover:bg-violet-950/35 px-3 py-4 cursor-pointer transition">
          <Upload className="w-5 h-5 text-violet-300" />
          <span className="text-xs font-semibold text-white">
            {uploading ? "Chunking & Embedding…" : "Upload PDF, TXT, MD, CSV, or JSON"}
          </span>
          <span className="text-[10px] text-slate-400">
            Automatically chunked & embedded for hybrid RAG retrieval
          </span>
          <input
            type="file"
            accept=".pdf,.txt,.md,.csv,.json"
            onChange={handleFileUpload}
            disabled={uploading}
            className="hidden"
          />
        </label>

        <button
          type="button"
          onClick={() => setShowPaste((v) => !v)}
          className="w-full py-1.5 px-3 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-xs text-slate-200 flex items-center justify-center gap-1.5 transition"
        >
          <Plus className="w-3.5 h-3.5" />
          {showPaste ? "Hide Note Editor" : "Paste Meeting Notes / Spec"}
        </button>

        {showPaste && (
          <div className="rounded-xl bg-black/30 border border-white/10 p-2.5 space-y-2">
            <input
              value={noteTitle}
              onChange={(e) => setNoteTitle(e.target.value)}
              placeholder="Title (e.g. Sprint-Goals.md)"
              className="w-full bg-white/5 border border-white/10 rounded-lg px-2.5 py-1.5 text-xs text-white outline-none focus:border-violet-400/60"
            />
            <textarea
              value={noteBody}
              onChange={(e) => setNoteBody(e.target.value)}
              rows={4}
              placeholder="Paste text to embed into the RAG vector store…"
              className="w-full bg-white/5 border border-white/10 rounded-lg px-2.5 py-1.5 text-xs text-white outline-none focus:border-violet-400/60"
            />
            <button
              type="button"
              onClick={handleAddNote}
              disabled={uploading}
              className="w-full py-1.5 rounded-lg bg-violet-600 hover:bg-violet-500 text-xs font-semibold text-white disabled:opacity-50"
            >
              Index Note into RAG
            </button>
          </div>
        )}
      </div>

      {/* Indexed Docs List */}
      <div className="space-y-2">
        <div className="flex items-center justify-between text-[11px] font-semibold text-slate-300">
          <span className="flex items-center gap-1.5">
            <Database className="w-3.5 h-3.5 text-violet-300" />
            Indexed Knowledge Base ({documents.length})
          </span>
        </div>

        {documents.length === 0 ? (
          <p className="text-xs text-slate-400 py-3 text-center">
            No documents indexed yet.
          </p>
        ) : (
          <ul className="space-y-1.5">
            {documents.map((doc) => (
              <li
                key={doc.doc_id}
                className="flex items-start justify-between gap-2 rounded-xl bg-white/5 border border-white/10 p-2.5"
              >
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-medium text-white truncate flex items-center gap-1.5">
                    <FileText className="w-3.5 h-3.5 text-violet-300 shrink-0" />
                    <span className="truncate">{doc.filename}</span>
                  </p>
                  <p className="text-[10px] text-slate-400 mt-0.5">
                    {doc.chunk_count} chunks · {doc.embed_provider} ({doc.embed_model})
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => handleDelete(doc.doc_id, doc.filename)}
                  className="p-1 text-slate-400 hover:text-rose-400 transition shrink-0"
                  title="Delete document"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Live Retrieval Inspector */}
      <div className="pt-2 border-t border-white/10 space-y-2">
        <p className="text-[11px] font-semibold text-slate-300">
          Test Vector + BM25 Retrieval
        </p>
        <div className="flex gap-1.5">
          <input
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") handleSearchTest();
            }}
            placeholder="Query chunks directly…"
            className="flex-1 min-w-0 bg-white/5 border border-white/10 rounded-lg px-2.5 py-1.5 text-xs text-white outline-none focus:border-violet-400/60"
          />
          <button
            type="button"
            onClick={handleSearchTest}
            disabled={searching || !searchQuery.trim()}
            className="px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-xs text-white flex items-center gap-1 disabled:opacity-50"
          >
            <Search className="w-3.5 h-3.5" />
            Search
          </button>
        </div>

        {searchResults && (
          <div className="space-y-1.5">
            {searchResults.length === 0 ? (
              <p className="text-[11px] text-slate-400">No matching chunks found.</p>
            ) : (
              searchResults.map((r) => (
                <div
                  key={r.id}
                  className="rounded-lg bg-black/35 border border-white/10 p-2 text-[10px] space-y-1"
                >
                  <div className="flex items-center justify-between gap-2 text-violet-200 font-semibold">
                    <span className="truncate">
                      {r.filename} · chunk #{r.chunk_index}
                    </span>
                    <span className="text-emerald-300 shrink-0">
                      {r.score.toFixed(2)} (cos {r.dense_score.toFixed(2)} / lex{" "}
                      {r.lexical_score.toFixed(2)})
                    </span>
                  </div>
                  <p className="text-slate-300 leading-snug">{r.text}</p>
                </div>
              ))
            )}
          </div>
        )}
      </div>
    </div>
  );
}
