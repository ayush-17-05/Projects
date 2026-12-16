from __future__ import annotations

import httpx

from app.config import (
    GEMINI_API_KEY,
    GEMINI_EMBED_MODEL,
    OLLAMA_BASE_URL,
    OLLAMA_EMBED_MODEL,
)


async def embed_with_ollama(
    texts: list[str],
    model: str | None = None,
    base_url: str | None = None,
) -> tuple[list[list[float]], str]:
    """Generate dense embeddings via local Ollama (/api/embed with fallback to /api/embeddings)."""
    target_model = (model or OLLAMA_EMBED_MODEL).strip()
    url_base = (base_url or OLLAMA_BASE_URL).rstrip("/")

    async with httpx.AsyncClient(timeout=45.0) as client:
        resp = await client.post(
            f"{url_base}/api/embed",
            json={"model": target_model, "input": texts},
        )
        if resp.status_code == 200:
            data = resp.json()
            vectors = data.get("embeddings")
            if isinstance(vectors, list) and len(vectors) == len(texts):
                return vectors, target_model

        # Fallback for older Ollama versions supporting only /api/embeddings one-by-one
        if resp.status_code == 404:
            vectors = []
            for item in texts:
                r_single = await client.post(
                    f"{url_base}/api/embeddings",
                    json={"model": target_model, "prompt": item},
                )
                r_single.raise_for_status()
                vec = r_single.json().get("embedding")
                if not isinstance(vec, list):
                    raise RuntimeError("Ollama /api/embeddings missing 'embedding' field")
                vectors.append(vec)
            return vectors, target_model

        resp.raise_for_status()
        raise RuntimeError(f"Unexpected Ollama embed response: {resp.status_code}")


async def embed_with_gemini(
    texts: list[str],
    api_key: str | None = None,
    model: str | None = None,
) -> tuple[list[list[float]], str]:
    """Generate dense embeddings via Google Gemini API."""
    key = (api_key or GEMINI_API_KEY).strip()
    if not key:
        raise RuntimeError("GEMINI_API_KEY is not configured")

    candidate_models = [
        m
        for m in dict.fromkeys(
            [
                (model or GEMINI_EMBED_MODEL).strip(),
                "text-embedding-004",
                "gemini-embedding-001",
            ]
        )
        if m
    ]

    last_err: Exception | None = None
    async with httpx.AsyncClient(timeout=45.0) as client:
        for candidate in candidate_models:
            try:
                requests_payload = [
                    {
                        "model": f"models/{candidate}",
                        "content": {"parts": [{"text": text}]},
                    }
                    for text in texts
                ]
                resp = await client.post(
                    f"https://generativelanguage.googleapis.com/v1beta/models/{candidate}:batchEmbedContents",
                    params={"key": key},
                    json={"requests": requests_payload},
                )
                if resp.status_code == 200:
                    data = resp.json()
                    embeddings = [
                        item["values"] for item in data.get("embeddings", []) if "values" in item
                    ]
                    if len(embeddings) == len(texts):
                        return embeddings, candidate
                last_err = RuntimeError(
                    f"Gemini embed ({candidate}) failed ({resp.status_code}): {resp.text[:240]}"
                )
            except Exception as exc:
                last_err = exc

    raise last_err or RuntimeError("Gemini embedding failed")


async def embed_texts(
    texts: list[str],
    preferred_provider: str = "ollama",
    gemini_api_key: str | None = None,
    embed_model: str | None = None,
) -> tuple[list[list[float]] | None, str, str]:
    """
    Attempt dense embedding using the preferred provider, falling back cleanly
    to the alternate provider if available, or lexical-only mode if neither works.
    Returns (vectors_or_None, actual_provider, actual_model).
    """
    if not texts:
        return [], "none", "none"

    order = (
        ["gemini", "ollama"]
        if preferred_provider == "gemini"
        else ["ollama", "gemini"]
    )
    key = (gemini_api_key or GEMINI_API_KEY).strip()

    for prov in order:
        if prov == "gemini":
            if not key:
                continue
            try:
                vecs, used_model = await embed_with_gemini(
                    texts,
                    api_key=key,
                    model=embed_model if preferred_provider == "gemini" else None,
                )
                return vecs, "gemini", used_model
            except Exception:
                continue
        else:
            try:
                vecs, used_model = await embed_with_ollama(
                    texts,
                    model=embed_model if preferred_provider == "ollama" else None,
                )
                return vecs, "ollama", used_model
            except Exception:
                continue

    return None, "lexical", "bm25-fallback"
