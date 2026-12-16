from __future__ import annotations

import asyncio
import time
import uuid
from dataclasses import dataclass, field
from typing import Any

from fastapi import WebSocket

from app.config import RAG_TOP_K
from app.llm.providers import generate_chat_completion
from app.meeting.triggers import AI_DISPLAY_NAME, strip_trigger_prefix
from app.rag.vector_store import LocalVectorStore


@dataclass
class RoomState:
    room_id: str
    topic: str = "Product & Engineering Sync"
    participants: dict[str, dict[str, Any]] = field(default_factory=dict)
    timeline: list[dict[str, Any]] = field(default_factory=list)
    sockets: dict[str, WebSocket] = field(default_factory=dict)
    armed_until: dict[str, float] = field(default_factory=dict)


class RoomManager:
    def __init__(self, vector_store: LocalVectorStore) -> None:
        self.vector_store = vector_store
        self.rooms: dict[str, RoomState] = {}
        self._lock = asyncio.Lock()

    def get_or_create_room(self, room_id: str, topic: str | None = None) -> RoomState:
        rid = room_id.strip() or "demo-room"
        if rid not in self.rooms:
            self.rooms[rid] = RoomState(
                room_id=rid,
                topic=topic or "Product & Engineering Sync",
            )
        elif topic:
            self.rooms[rid].topic = topic
        return self.rooms[rid]

    async def connect(
        self,
        room_id: str,
        participant_id: str,
        name: str,
        websocket: WebSocket,
        topic: str | None = None,
    ) -> RoomState:
        await websocket.accept()
        room = self.get_or_create_room(room_id, topic=topic)
        async with self._lock:
            room.sockets[participant_id] = websocket
            room.participants[participant_id] = {
                "id": participant_id,
                "name": name,
                "joined_at": int(time.time() * 1000),
                "is_speaking": False,
                "mic_on": True,
            }
        await self.broadcast(
            room_id,
            {
                "type": "room:state",
                "room_id": room.room_id,
                "topic": room.topic,
                "participants": list(room.participants.values()),
                "timeline": room.timeline[-100:],
            },
        )
        return room

    async def disconnect(self, room_id: str, participant_id: str) -> None:
        room = self.rooms.get(room_id)
        if not room:
            return
        async with self._lock:
            room.sockets.pop(participant_id, None)
            room.participants.pop(participant_id, None)
        await self.broadcast(
            room_id,
            {
                "type": "room:participants",
                "participants": list(room.participants.values()),
            },
        )

    async def set_participant_media(
        self, room_id: str, participant_id: str, mic_on: bool | None = None, is_speaking: bool | None = None
    ) -> None:
        room = self.rooms.get(room_id)
        if not room or participant_id not in room.participants:
            return
        if mic_on is not None:
            room.participants[participant_id]["mic_on"] = mic_on
        if is_speaking is not None:
            room.participants[participant_id]["is_speaking"] = is_speaking
        await self.broadcast(
            room_id,
            {
                "type": "room:participants",
                "participants": list(room.participants.values()),
            },
        )

    async def broadcast(self, room_id: str, payload: dict[str, Any]) -> None:
        room = self.rooms.get(room_id)
        if not room:
            return
        stale: list[str] = []
        for pid, ws in list(room.sockets.items()):
            try:
                await ws.send_json(payload)
            except Exception:
                stale.append(pid)
        if stale:
            async with self._lock:
                for pid in stale:
                    room.sockets.pop(pid, None)
                    room.participants.pop(pid, None)

    def append_timeline_item(self, room_id: str, item: dict[str, Any]) -> dict[str, Any]:
        room = self.get_or_create_room(room_id)
        room.timeline.append(item)
        if len(room.timeline) > 250:
            room.timeline = room.timeline[-250:]
        return item

    def _build_recent_transcript_block(self, room: RoomState, limit: int = 12) -> str:
        recent = [
            t
            for t in room.timeline[-limit:]
            if t.get("kind") in ("voice", "chat", "ai") and t.get("text")
        ]
        if not recent:
            return "(No prior meeting discussion yet.)"
        lines = []
        for t in recent:
            tag = "voice" if t.get("kind") == "voice" else t.get("kind")
            lines.append(f"- [{tag}] {t.get('sender_name', 'Speaker')}: {t['text']}")
        return "\n".join(lines)

    async def answer_with_rag(
        self,
        room_id: str,
        question: str,
        asked_by: str,
        provider: str = "ollama",
        model: str | None = None,
        gemini_api_key: str | None = None,
        top_k: int = RAG_TOP_K,
        speak: bool = True,
    ) -> dict[str, Any]:
        room = self.get_or_create_room(room_id)
        core_query = strip_trigger_prefix(question)
        t0 = time.perf_counter()

        # Notify room clients that retrieval/generation has started
        await self.broadcast(
            room_id,
            {
                "type": "ai:status",
                "status": "retrieving",
                "message": "Searching knowledge base...",
            },
        )

        citations = await self.vector_store.search(
            core_query,
            top_k=top_k,
            room_id=room_id,
            gemini_api_key=gemini_api_key,
        )

        await self.broadcast(
            room_id,
            {
                "type": "ai:status",
                "status": "thinking",
                "message": f"Generating answer with {provider}...",
                "retrieved_count": len(citations),
            },
        )

        if citations:
            context_blocks = []
            for idx, c in enumerate(citations, start=1):
                page_str = f" p.{c['page']}" if c.get("page") else ""
                context_blocks.append(
                    f"[Source {idx}: {c['filename']}{page_str} | chunk {c['chunk_index']} | score {c['score']}]\n{c['text']}"
                )
            rag_context = "\n\n".join(context_blocks)
        else:
            rag_context = "(No documents uploaded to the Knowledge Base yet.)"

        transcript_context = self._build_recent_transcript_block(room)

        system_prompt = (
            f"You are {AI_DISPLAY_NAME}, an intelligent, concise AI meeting assistant in a live room.\n"
            f"Meeting topic: {room.topic}\n\n"
            "Instructions:\n"
            "1. Answer the user's question clearly in 2-5 concise sentences suitable for speaking aloud in a meeting.\n"
            "2. Prioritize facts from the RETRIEVED KNOWLEDGE BASE SOURCES below. When you use information from a source, cite it inline like [filename].\n"
            "3. Also consider the RECENT MEETING TRANSCRIPT for context about what participants just discussed.\n"
            "4. Never invent metrics, dates, or document facts not present in the sources or transcript. If the answer isn't in the docs or transcript, say so clearly."
        )

        user_prompt = (
            f"RETRIEVED KNOWLEDGE BASE SOURCES:\n{rag_context}\n\n"
            f"RECENT MEETING TRANSCRIPT:\n{transcript_context}\n\n"
            f"PARTICIPANT ({asked_by}) ASKED:\n{core_query}"
        )

        result = await generate_chat_completion(
            messages=[
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": user_prompt},
            ],
            provider=provider,
            model=model,
            gemini_api_key=gemini_api_key,
            temperature=0.25,
        )

        latency_ms = round((time.perf_counter() - t0) * 1000)

        ai_item = {
            "id": f"ai_{uuid.uuid4().hex[:10]}",
            "kind": "ai",
            "sender_id": "alex-ai",
            "sender_name": AI_DISPLAY_NAME,
            "text": result["text"],
            "ts": int(time.time() * 1000),
            "speak": speak,
            "citations": [
                {
                    "id": c["id"],
                    "filename": c["filename"],
                    "page": c.get("page"),
                    "chunk_index": c.get("chunk_index", 0),
                    "score": c["score"],
                    "dense_score": c["dense_score"],
                    "lexical_score": c["lexical_score"],
                    "embed_provider": c["embed_provider"],
                    "text": c["text"],
                }
                for c in citations
            ],
            "meta": {
                "provider": result["provider"],
                "model": result["model"],
                "latency_ms": latency_ms,
                "query": core_query,
            },
        }

        self.append_timeline_item(room_id, ai_item)
        await self.broadcast(room_id, {"type": "timeline:item", "item": ai_item})
        await self.broadcast(room_id, {"type": "ai:status", "status": "idle"})
        return ai_item

    async def summarize_room(
        self,
        room_id: str,
        provider: str = "ollama",
        model: str | None = None,
        gemini_api_key: str | None = None,
    ) -> dict[str, Any]:
        room = self.get_or_create_room(room_id)
        transcript = self._build_recent_transcript_block(room, limit=40)
        docs = self.vector_store.list_documents(room_id=room_id)
        doc_names = ", ".join(d["filename"] for d in docs) if docs else "None"

        system_prompt = (
            "You are an executive meeting note-taker. Produce a clean, structured summary with:\n"
            "1. **Key Takeaways** (bullet points)\n"
            "2. **Decisions Made**\n"
            "3. **Action Items**\n"
            "Only include information supported by the transcript."
        )
        user_prompt = (
            f"Meeting Topic: {room.topic}\n"
            f"Knowledge Base Docs Attached: {doc_names}\n\n"
            f"Transcript:\n{transcript}"
        )

        result = await generate_chat_completion(
            messages=[
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": user_prompt},
            ],
            provider=provider,
            model=model,
            gemini_api_key=gemini_api_key,
            temperature=0.2,
        )
        return {
            "summary": result["text"],
            "provider": result["provider"],
            "model": result["model"],
            "timeline_count": len(room.timeline),
        }
