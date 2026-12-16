from __future__ import annotations

from typing import Any
import httpx

from app.config import (
    GEMINI_API_KEY,
    GEMINI_CHAT_MODEL,
    OLLAMA_BASE_URL,
    OLLAMA_CHAT_MODEL,
)

GEMINI_MODELS = [
    "gemini-2.5-flash",
    "gemini-2.5-flash-lite",
    "gemini-2.0-flash",
]


async def get_ollama_status(base_url: str | None = None) -> dict[str, Any]:
    """Probe local Ollama server and return installed chat & embed models."""
    url_base = (base_url or OLLAMA_BASE_URL).rstrip("/")
    try:
        async with httpx.AsyncClient(timeout=4.0) as client:
            resp = await client.get(f"{url_base}/api/tags")
            resp.raise_for_status()
            models = [m.get("name", "") for m in resp.json().get("models", []) if m.get("name")]
            embed_models = [m for m in models if "embed" in m.lower()]
            chat_models = [m for m in models if "embed" not in m.lower()]
            return {
                "online": True,
                "base_url": url_base,
                "models": models,
                "chat_models": chat_models or models,
                "embed_models": embed_models,
            }
    except Exception as exc:
        return {
            "online": False,
            "base_url": url_base,
            "models": [],
            "chat_models": [],
            "embed_models": [],
            "error": str(exc),
        }


async def warmup_ollama(
    model: str | None = None,
    base_url: str | None = None,
) -> None:
    """Preload chat model into Ollama memory so the first query doesn't cold-stall."""
    target_model = (model or OLLAMA_CHAT_MODEL).strip()
    url_base = (base_url or OLLAMA_BASE_URL).rstrip("/")
    try:
        async with httpx.AsyncClient(timeout=45.0) as client:
            await client.post(
                f"{url_base}/api/chat",
                json={
                    "model": target_model,
                    "messages": [],
                    "keep_alive": "30m",
                },
            )
    except Exception:
        pass


async def generate_with_ollama(
    messages: list[dict[str, str]],
    model: str | None = None,
    temperature: float = 0.3,
    base_url: str | None = None,
) -> dict[str, Any]:
    target_model = (model or OLLAMA_CHAT_MODEL).strip()
    url_base = (base_url or OLLAMA_BASE_URL).rstrip("/")

    async with httpx.AsyncClient(timeout=120.0) as client:
        resp = await client.post(
            f"{url_base}/api/chat",
            json={
                "model": target_model,
                "messages": messages,
                "stream": False,
                "keep_alive": "30m",
                "options": {
                    "temperature": temperature,
                    "num_ctx": 2048,
                    "num_predict": 220,
                },
            },
        )
        if resp.status_code != 200:
            raise RuntimeError(
                f"Ollama error ({resp.status_code}): {resp.text[:300]}"
            )
        data = resp.json()
        text = (data.get("message") or {}).get("content", "").strip()
        if not text:
            raise RuntimeError("Ollama returned an empty response")
        return {
            "text": text,
            "provider": "ollama",
            "model": target_model,
        }


async def generate_with_gemini(
    messages: list[dict[str, str]],
    model: str | None = None,
    api_key: str | None = None,
    temperature: float = 0.3,
) -> dict[str, Any]:
    key = (api_key or GEMINI_API_KEY).strip()
    if not key:
        raise RuntimeError(
            "GEMINI_API_KEY is missing. Add it to backend/.env or enter it in Settings."
        )

    system_parts = [m["content"] for m in messages if m.get("role") == "system" and m.get("content")]
    contents = []
    for m in messages:
        role = m.get("role")
        if role == "system":
            continue
        contents.append(
            {
                "role": "model" if role == "assistant" else "user",
                "parts": [{"text": m.get("content", "")}],
            }
        )

    payload: dict[str, Any] = {
        "contents": contents,
        "generationConfig": {
            "temperature": temperature,
            "maxOutputTokens": 1200,
        },
    }
    if system_parts:
        payload["systemInstruction"] = {
            "parts": [{"text": "\n\n".join(system_parts)}]
        }

    candidates = [
        m for m in dict.fromkeys([(model or GEMINI_CHAT_MODEL).strip(), *GEMINI_MODELS]) if m
    ]
    last_err: Exception | None = None

    async with httpx.AsyncClient(timeout=60.0) as client:
        for candidate in candidates:
            resp = await client.post(
                f"https://generativelanguage.googleapis.com/v1beta/models/{candidate}:generateContent",
                params={"key": key},
                json=payload,
            )
            if resp.status_code == 200:
                data = resp.json()
                cands = data.get("candidates") or []
                parts = ((cands[0].get("content") or {}).get("parts") or []) if cands else []
                text = "\n".join(p.get("text", "") for p in parts if p.get("text")).strip()
                if text:
                    return {
                        "text": text,
                        "provider": "gemini",
                        "model": candidate,
                    }
                last_err = RuntimeError(f"Gemini ({candidate}) returned empty response")
            else:
                last_err = RuntimeError(
                    f"Gemini ({candidate}) error {resp.status_code}: {resp.text[:240]}"
                )
                # Only retry next model on model-not-found / quota / overload
                if resp.status_code not in (404, 429, 500, 503):
                    break

    raise last_err or RuntimeError("Gemini generation failed")


async def generate_chat_completion(
    messages: list[dict[str, str]],
    provider: str = "ollama",
    model: str | None = None,
    gemini_api_key: str | None = None,
    temperature: float = 0.3,
) -> dict[str, Any]:
    if provider == "gemini":
        return await generate_with_gemini(
            messages,
            model=model,
            api_key=gemini_api_key,
            temperature=temperature,
        )
    return await generate_with_ollama(
        messages,
        model=model,
        temperature=temperature,
    )
