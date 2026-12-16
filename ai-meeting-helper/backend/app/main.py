from __future__ import annotations

import asyncio
import time
import uuid
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any

from fastapi import FastAPI, File, Form, HTTPException, UploadFile, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

from app.config import (
    BASE_DIR,
    CORS_ORIGINS,
    GEMINI_API_KEY,
    GEMINI_CHAT_MODEL,
    OLLAMA_CHAT_MODEL,
    OLLAMA_EMBED_MODEL,
    RAG_CHUNK_SIZE,
    RAG_CHUNK_OVERLAP,
    RAG_TOP_K,
)
from app.llm.providers import GEMINI_MODELS, get_ollama_status, warmup_ollama
from app.meeting.room_manager import RoomManager
from app.meeting.triggers import is_ai_chat_trigger, is_ai_voice_trigger
from app.rag.chunker import build_document_chunks, extract_pages_from_bytes
from app.rag.vector_store import LocalVectorStore

vector_store = LocalVectorStore()
room_manager = RoomManager(vector_store)

SAMPLE_DOCS_DIR = BASE_DIR / "sample_docs"


async def seed_sample_docs_if_empty() -> None:
    """Seed sample knowledge-base files on first run so RAG works immediately."""
    if vector_store.list_documents():
        return
    if not SAMPLE_DOCS_DIR.exists():
        return
    for file_path in sorted(SAMPLE_DOCS_DIR.iterdir()):
        if not file_path.is_file():
            continue
        raw = file_path.read_bytes()
        pages = extract_pages_from_bytes(file_path.name, raw)
        if not pages:
            continue
        doc_id, chunks = build_document_chunks(
            filename=file_path.name,
            pages=pages,
            room_id="global",
            chunk_size=RAG_CHUNK_SIZE,
            overlap=RAG_CHUNK_OVERLAP,
        )
        if chunks:
            await vector_store.add_document(
                doc_id=doc_id,
                filename=file_path.name,
                chunks=chunks,
                room_id="global",
                preferred_provider="ollama",
            )


@asynccontextmanager
async def lifespan(_: FastAPI):
    await seed_sample_docs_if_empty()
    asyncio.create_task(warmup_ollama())
    yield


app = FastAPI(
    title="AI Meeting Helper + RAG API",
    version="1.0.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=CORS_ORIGINS or ["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


class TextDocumentIn(BaseModel):
    title: str = Field(..., min_length=1, max_length=120)
    content: str = Field(..., min_length=10)
    room_id: str = "global"
    provider: str = "ollama"
    gemini_api_key: str | None = None


class RagSearchIn(BaseModel):
    query: str = Field(..., min_length=1)
    room_id: str | None = None
    top_k: int = RAG_TOP_K
    gemini_api_key: str | None = None


class AskAiIn(BaseModel):
    question: str = Field(..., min_length=1)
    asked_by: str = "Host"
    provider: str = "ollama"
    model: str | None = None
    gemini_api_key: str | None = None
    top_k: int = RAG_TOP_K
    speak: bool = True


class SummarizeIn(BaseModel):
    provider: str = "ollama"
    model: str | None = None
    gemini_api_key: str | None = None


@app.get("/api/health")
async def health() -> dict[str, Any]:
    ollama = await get_ollama_status()
    return {
        "ok": True,
        "ollama": ollama,
        "gemini": {
            "configured": bool(GEMINI_API_KEY),
            "default_model": GEMINI_CHAT_MODEL,
            "models": GEMINI_MODELS,
        },
        "defaults": {
            "ollama_chat_model": OLLAMA_CHAT_MODEL,
            "ollama_embed_model": OLLAMA_EMBED_MODEL,
            "chunk_size": RAG_CHUNK_SIZE,
            "chunk_overlap": RAG_CHUNK_OVERLAP,
            "top_k": RAG_TOP_K,
        },
        "documents_count": len(vector_store.list_documents()),
    }


@app.get("/api/documents")
async def list_documents(room_id: str | None = None) -> dict[str, Any]:
    docs = vector_store.list_documents(room_id=room_id)
    return {"documents": docs}


@app.post("/api/documents/upload")
async def upload_document(
    file: UploadFile = File(...),
    room_id: str = Form("global"),
    provider: str = Form("ollama"),
    gemini_api_key: str = Form(""),
) -> dict[str, Any]:
    filename = Path(file.filename or "document.txt").name
    allowed = (".pdf", ".txt", ".md", ".csv", ".json")
    if not filename.lower().endswith(allowed):
        raise HTTPException(
            status_code=400,
            detail=f"Unsupported file format. Supported: {', '.join(allowed)}",
        )
    raw = await file.read()
    if not raw:
        raise HTTPException(status_code=400, detail="Uploaded file is empty")

    pages = extract_pages_from_bytes(filename, raw)
    if not pages:
        raise HTTPException(
            status_code=400,
            detail="Could not extract readable text from file",
        )

    doc_id, chunks = build_document_chunks(
        filename=filename,
        pages=pages,
        room_id=room_id,
        chunk_size=RAG_CHUNK_SIZE,
        overlap=RAG_CHUNK_OVERLAP,
    )
    if not chunks:
        raise HTTPException(status_code=400, detail="No text chunks produced")

    meta = await vector_store.add_document(
        doc_id=doc_id,
        filename=filename,
        chunks=chunks,
        room_id=room_id,
        preferred_provider=provider,
        gemini_api_key=gemini_api_key or None,
    )
    return {"ok": True, "document": meta}


@app.post("/api/documents/text")
async def add_text_document(body: TextDocumentIn) -> dict[str, Any]:
    filename = body.title if "." in body.title else f"{body.title}.md"
    doc_id, chunks = build_document_chunks(
        filename=filename,
        pages=[(None, body.content)],
        room_id=body.room_id,
        chunk_size=RAG_CHUNK_SIZE,
        overlap=RAG_CHUNK_OVERLAP,
    )
    if not chunks:
        raise HTTPException(status_code=400, detail="Content produced no chunks")

    meta = await vector_store.add_document(
        doc_id=doc_id,
        filename=filename,
        chunks=chunks,
        room_id=body.room_id,
        preferred_provider=body.provider,
        gemini_api_key=body.gemini_api_key,
    )
    return {"ok": True, "document": meta}


@app.delete("/api/documents/{doc_id}")
async def delete_document(doc_id: str) -> dict[str, Any]:
    deleted = vector_store.delete_document(doc_id)
    if not deleted:
        raise HTTPException(status_code=404, detail="Document not found")
    return {"ok": True}


@app.post("/api/rag/search")
async def rag_search(body: RagSearchIn) -> dict[str, Any]:
    results = await vector_store.search(
        body.query,
        top_k=body.top_k,
        room_id=body.room_id,
        gemini_api_key=body.gemini_api_key,
    )
    return {"query": body.query, "results": results}


@app.post("/api/rooms/{room_id}/ask")
async def ask_room_ai(room_id: str, body: AskAiIn) -> dict[str, Any]:
    try:
        ai_item = await room_manager.answer_with_rag(
            room_id=room_id,
            question=body.question,
            asked_by=body.asked_by,
            provider=body.provider,
            model=body.model,
            gemini_api_key=body.gemini_api_key,
            top_k=body.top_k,
            speak=body.speak,
        )
        return {"ok": True, "item": ai_item}
    except Exception as exc:
        await room_manager.broadcast(room_id, {"type": "ai:status", "status": "idle"})
        raise HTTPException(status_code=502, detail=str(exc)) from exc


@app.post("/api/rooms/{room_id}/summary")
async def summarize_room(room_id: str, body: SummarizeIn) -> dict[str, Any]:
    try:
        return await room_manager.summarize_room(
            room_id=room_id,
            provider=body.provider,
            model=body.model,
            gemini_api_key=body.gemini_api_key,
        )
    except Exception as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc


@app.post("/api/rooms/{room_id}/index-transcript")
async def index_room_transcript(
    room_id: str,
    provider: str = "ollama",
    gemini_api_key: str = "",
) -> dict[str, Any]:
    """Snapshot the live meeting transcript into the RAG vector store."""
    room = room_manager.get_or_create_room(room_id)
    lines = [
        f"{t.get('sender_name', 'Speaker')}: {t.get('text', '')}"
        for t in room.timeline
        if t.get("kind") in ("voice", "chat") and t.get("text")
    ]
    if not lines:
        raise HTTPException(status_code=400, detail="No transcript lines to index yet")

    content = "\n".join(lines)
    doc_id, chunks = build_document_chunks(
        filename=f"meeting-transcript-{room_id}.txt",
        pages=[(None, content)],
        room_id=room_id,
        chunk_size=RAG_CHUNK_SIZE,
        overlap=RAG_CHUNK_OVERLAP,
        doc_id=f"transcript_{room_id}",
    )
    meta = await vector_store.add_document(
        doc_id=doc_id,
        filename=f"meeting-transcript-{room_id}.txt",
        chunks=chunks,
        room_id=room_id,
        preferred_provider=provider,
        gemini_api_key=gemini_api_key or None,
    )
    return {"ok": True, "document": meta}


@app.websocket("/ws/{room_id}")
async def room_websocket(
    websocket: WebSocket,
    room_id: str,
    name: str = "Participant",
    participant_id: str = "",
    topic: str = "Product & Engineering Sync",
) -> None:
    pid = participant_id.strip() or f"user_{uuid.uuid4().hex[:8]}"
    display_name = name.strip() or "Participant"
    await room_manager.connect(room_id, pid, display_name, websocket, topic=topic)

    async def run_ai_reply(
        question_text: str,
        provider: str,
        model: str | None,
        gemini_key: str | None,
        top_k: int,
        speak: bool,
    ) -> None:
        try:
            await room_manager.answer_with_rag(
                room_id=room_id,
                question=question_text,
                asked_by=display_name,
                provider=provider,
                model=model,
                gemini_api_key=gemini_key,
                top_k=top_k,
                speak=speak,
            )
        except Exception as exc:
            err_item = {
                "id": f"err_{uuid.uuid4().hex[:8]}",
                "kind": "system",
                "sender_id": "system",
                "sender_name": "System",
                "text": f"AI error ({provider}): {exc}",
                "ts": int(time.time() * 1000),
                "speak": False,
            }
            room_manager.append_timeline_item(room_id, err_item)
            await room_manager.broadcast(room_id, {"type": "timeline:item", "item": err_item})
            await room_manager.broadcast(room_id, {"type": "ai:status", "status": "idle"})

    try:
        while True:
            data = await websocket.receive_json()
            msg_type = data.get("type")

            if msg_type == "media:update":
                await room_manager.set_participant_media(
                    room_id,
                    pid,
                    mic_on=data.get("mic_on"),
                    is_speaking=data.get("is_speaking"),
                )
                continue

            if msg_type == "room:topic":
                new_topic = str(data.get("topic") or "").strip()
                if new_topic:
                    room = room_manager.get_or_create_room(room_id, topic=new_topic)
                    await room_manager.broadcast(
                        room_id, {"type": "room:topic", "topic": room.topic}
                    )
                continue

            if msg_type in ("chat:send", "voice:transcript"):
                text = str(data.get("text") or "").strip()
                if not text:
                    continue
                kind = "voice" if msg_type == "voice:transcript" else "chat"
                item = {
                    "id": f"msg_{uuid.uuid4().hex[:10]}",
                    "kind": kind,
                    "sender_id": pid,
                    "sender_name": display_name,
                    "text": text,
                    "ts": int(time.time() * 1000),
                }
                room_manager.append_timeline_item(room_id, item)
                await room_manager.broadcast(room_id, {"type": "timeline:item", "item": item})

                force_ai = bool(data.get("force_ai"))
                room = room_manager.get_or_create_room(room_id)
                now = time.time()
                is_armed = kind == "voice" and room.armed_until.get(pid, 0.0) > now
                triggered = force_ai or is_armed or (
                    is_ai_voice_trigger(text) if kind == "voice" else is_ai_chat_trigger(text)
                )
                if triggered:
                    from app.meeting.triggers import strip_trigger_prefix

                    stripped = strip_trigger_prefix(text)
                    if kind == "voice" and not force_ai and not is_armed and len(stripped) < 3:
                        # User said only the wake word (e.g., "Hey Arya"); arm the next spoken sentence
                        room.armed_until[pid] = now + 15.0
                        await room_manager.broadcast(
                            room_id,
                            {
                                "type": "ai:status",
                                "status": "listening_followup",
                                "message": "Listening for your question...",
                            },
                        )
                        continue

                    room.armed_until.pop(pid, None)
                    provider = str(data.get("provider") or "ollama")
                    model = data.get("model") or None
                    gemini_key = data.get("gemini_api_key") or None
                    top_k = int(data.get("top_k") or RAG_TOP_K)
                    speak = bool(data.get("speak", True))
                    asyncio.create_task(
                        run_ai_reply(stripped or text, provider, model, gemini_key, top_k, speak)
                    )
    except WebSocketDisconnect:
        await room_manager.disconnect(room_id, pid)
    except Exception:
        await room_manager.disconnect(room_id, pid)
