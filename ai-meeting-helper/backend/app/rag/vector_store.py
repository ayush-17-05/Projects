from __future__ import annotations

import json
import math
import re
import threading
import time
from pathlib import Path
from typing import Any

import numpy as np

from app.config import RAG_STORE_PATH
from app.rag.embeddings import embed_texts, embed_with_gemini, embed_with_ollama

STOPWORDS = {
    "a", "an", "and", "are", "as", "at", "be", "by", "for", "from", "has", "have",
    "in", "is", "it", "of", "on", "or", "that", "the", "this", "to", "was", "were",
    "what", "when", "where", "which", "who", "why", "will", "with", "you", "your",
}


def tokenize(text: str) -> list[str]:
    tokens = re.findall(r"[a-z0-9_]+", text.lower())
    return [t for t in tokens if len(t) > 1 and t not in STOPWORDS]


def cosine_similarity(vec_a: list[float], vec_b: list[float]) -> float:
    a = np.asarray(vec_a, dtype=np.float32)
    b = np.asarray(vec_b, dtype=np.float32)
    denom = float(np.linalg.norm(a) * np.linalg.norm(b))
    if denom <= 1e-12:
        return 0.0
    score = float(np.dot(a, b) / denom)
    return max(0.0, min(1.0, score))


def lexical_overlap_score(
    query_tokens: list[str],
    doc_text: str,
    idf: dict[str, float],
) -> float:
    if not query_tokens:
        return 0.0
    doc_tokens = tokenize(doc_text)
    if not doc_tokens:
        return 0.0
    doc_counts: dict[str, int] = {}
    for tok in doc_tokens:
        doc_counts[tok] = doc_counts.get(tok, 0) + 1

    score = 0.0
    max_possible = 0.0
    k1 = 1.2
    b = 0.75
    avg_dl = 95.0
    dl = len(doc_tokens)

    for qt in set(query_tokens):
        w = idf.get(qt, 1.0)
        max_possible += w
        tf = doc_counts.get(qt, 0)
        if tf > 0:
            norm_tf = (tf * (k1 + 1.0)) / (tf + k1 * (1.0 - b + b * (dl / avg_dl)))
            score += w * min(1.4, norm_tf)

    if max_possible <= 1e-9:
        return 0.0
    return max(0.0, min(1.0, score / (max_possible * 1.15)))


class LocalVectorStore:
    """Thread-safe JSON-backed hybrid (dense cosine + BM25 lexical) RAG store."""

    def __init__(self, store_path: Path = RAG_STORE_PATH) -> None:
        self.store_path = store_path
        self._lock = threading.Lock()
        self.documents: dict[str, dict[str, Any]] = {}
        self.chunks: list[dict[str, Any]] = []
        self._load()

    def _load(self) -> None:
        if not self.store_path.exists():
            return
        try:
            raw = json.loads(self.store_path.read_text(encoding="utf-8"))
            self.documents = raw.get("documents", {})
            self.chunks = raw.get("chunks", [])
        except Exception:
            self.documents = {}
            self.chunks = []

    def _save(self) -> None:
        self.store_path.parent.mkdir(parents=True, exist_ok=True)
        payload = {
            "documents": self.documents,
            "chunks": self.chunks,
        }
        tmp = self.store_path.with_suffix(".tmp")
        tmp.write_text(json.dumps(payload), encoding="utf-8")
        tmp.replace(self.store_path)

    def list_documents(self, room_id: str | None = None) -> list[dict[str, Any]]:
        with self._lock:
            docs = list(self.documents.values())
        if room_id:
            docs = [d for d in docs if d.get("room_id") in (room_id, "global")]
        docs.sort(key=lambda d: d.get("created_at", 0), reverse=True)
        return docs

    def delete_document(self, doc_id: str) -> bool:
        with self._lock:
            if doc_id not in self.documents:
                return False
            del self.documents[doc_id]
            self.chunks = [c for c in self.chunks if c.get("doc_id") != doc_id]
            self._save()
            return True

    async def add_document(
        self,
        doc_id: str,
        filename: str,
        chunks: list[dict[str, Any]],
        room_id: str = "global",
        preferred_provider: str = "ollama",
        gemini_api_key: str | None = None,
    ) -> dict[str, Any]:
        texts = [c["text"] for c in chunks]
        vectors, actual_provider, actual_model = await embed_texts(
            texts,
            preferred_provider=preferred_provider,
            gemini_api_key=gemini_api_key,
        )

        enriched_chunks: list[dict[str, Any]] = []
        for idx, chunk in enumerate(chunks):
            vec = vectors[idx] if vectors and idx < len(vectors) else None
            enriched_chunks.append(
                {
                    **chunk,
                    "embedding": vec,
                    "embed_provider": actual_provider,
                    "embed_model": actual_model,
                }
            )

        doc_meta = {
            "doc_id": doc_id,
            "filename": filename,
            "room_id": room_id,
            "chunk_count": len(enriched_chunks),
            "char_count": sum(len(c["text"]) for c in enriched_chunks),
            "embed_provider": actual_provider,
            "embed_model": actual_model,
            "created_at": int(time.time() * 1000),
        }

        with self._lock:
            self.documents[doc_id] = doc_meta
            self.chunks = [c for c in self.chunks if c.get("doc_id") != doc_id]
            self.chunks.extend(enriched_chunks)
            self._save()

        return doc_meta

    async def search(
        self,
        query: str,
        top_k: int = 4,
        room_id: str | None = None,
        gemini_api_key: str | None = None,
    ) -> list[dict[str, Any]]:
        clean_query = query.strip()
        if not clean_query:
            return []

        with self._lock:
            candidates = [
                c
                for c in self.chunks
                if not room_id or c.get("room_id") in (room_id, "global")
            ]

        if not candidates:
            return []

        # Compute corpus IDF for BM25 lexical scoring
        query_tokens = tokenize(clean_query)
        n_docs = len(candidates)
        df: dict[str, int] = {}
        for c in candidates:
            seen = set(tokenize(c.get("text", "")))
            for t in seen:
                df[t] = df.get(t, 0) + 1
        idf = {
            t: math.log(1.0 + (n_docs - freq + 0.5) / (freq + 0.5))
            for t, freq in df.items()
        }

        # Embed the query with each distinct (embed_provider, embed_model) present in candidates
        embed_specs = {
            (c.get("embed_provider", "lexical"), c.get("embed_model", ""))
            for c in candidates
            if isinstance(c.get("embedding"), list) and len(c["embedding"]) > 0
        }
        query_vectors: dict[tuple[str, str], list[float]] = {}
        for prov, mod in embed_specs:
            try:
                if prov == "ollama":
                    vecs, _ = await embed_with_ollama([clean_query], model=mod or None)
                    query_vectors[(prov, mod)] = vecs[0]
                elif prov == "gemini":
                    vecs, _ = await embed_with_gemini(
                        [clean_query], api_key=gemini_api_key, model=mod or None
                    )
                    query_vectors[(prov, mod)] = vecs[0]
            except Exception:
                continue

        scored: list[dict[str, Any]] = []
        for c in candidates:
            lex = lexical_overlap_score(query_tokens, c.get("text", ""), idf)
            spec = (c.get("embed_provider", "lexical"), c.get("embed_model", ""))
            q_vec = query_vectors.get(spec)
            c_vec = c.get("embedding")
            if q_vec and isinstance(c_vec, list) and len(q_vec) == len(c_vec):
                dense = cosine_similarity(q_vec, c_vec)
                combined = 0.78 * dense + 0.22 * lex
            else:
                dense = 0.0
                combined = lex

            scored.append(
                {
                    "id": c["id"],
                    "doc_id": c["doc_id"],
                    "filename": c["filename"],
                    "room_id": c.get("room_id", "global"),
                    "page": c.get("page"),
                    "chunk_index": c.get("chunk_index", 0),
                    "text": c["text"],
                    "score": round(combined, 4),
                    "dense_score": round(dense, 4),
                    "lexical_score": round(lex, 4),
                    "embed_provider": c.get("embed_provider", "lexical"),
                    "embed_model": c.get("embed_model", "bm25-fallback"),
                }
            )

        scored.sort(key=lambda item: item["score"], reverse=True)
        return scored[: max(1, top_k)]
