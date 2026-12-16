import asyncio
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from fastapi.testclient import TestClient

from app.main import app
from app.meeting.triggers import is_ai_chat_trigger, is_ai_voice_trigger, strip_trigger_prefix
from app.rag.chunker import chunk_text


def run_checks() -> None:
    # 1. Trigger & chunker unit checks
    assert is_ai_chat_trigger("@alex what is the roadmap?")
    assert is_ai_chat_trigger("@alec summarize")
    assert is_ai_chat_trigger("@ai summarize")
    assert not is_ai_chat_trigger("hello team")
    assert is_ai_voice_trigger("Hey Alex what is the launch date")
    assert is_ai_voice_trigger("hey alex")
    assert is_ai_voice_trigger("Hey, Alex what is the launch date?")
    assert is_ai_voice_trigger("hey alec tell me the roadmap")
    assert is_ai_voice_trigger("alex what is the pricing")
    assert strip_trigger_prefix("Hey Alex, what is the launch date?") == "what is the launch date?"
    assert strip_trigger_prefix("Hey Alex") == ""

    chunks = chunk_text("Hello world. " * 120, chunk_size=300, overlap=60)
    assert len(chunks) > 2

    # 2. FastAPI TestClient end-to-end checks
    with TestClient(app) as client:
        r_health = client.get("/api/health")
        assert r_health.status_code == 200, r_health.text
        health = r_health.json()
        print("HEALTH:", json.dumps(health, indent=2))
        assert health["documents_count"] >= 2

        r_search = client.post(
            "/api/rag/search",
            json={"query": "When is NexusOps Beta launching and what is the cold-start latency?", "top_k": 3},
        )
        assert r_search.status_code == 200, r_search.text
        results = r_search.json()["results"]
        print("SEARCH TOP RESULT:", json.dumps(results[0], indent=2))
        assert len(results) >= 1
        assert "November 15" in results[0]["text"] or "product_roadmap.md" in results[0]["filename"]

        if health["ollama"]["online"]:
            r_ask = client.post(
                "/api/rooms/smoke-room/ask",
                json={
                    "question": "@alex When is NexusOps launching Beta and who owns the SSO bug?",
                    "asked_by": "Tester",
                    "provider": "ollama",
                    "model": health["ollama"]["chat_models"][0],
                    "top_k": 3,
                    "speak": False,
                },
            )
            assert r_ask.status_code == 200, r_ask.text
            item = r_ask.json()["item"]
            print("AI ANSWER:", item["text"])
            print("CITATIONS:", [c["filename"] for c in item["citations"]])
            assert len(item["citations"]) >= 1
            assert "Priya" in item["text"] or "Nov" in item["text"] or "November" in item["text"]

            # 3. Test text document upload + delete
            print("STEP 3: add text document")
            r_add = client.post(
                "/api/documents/text",
                json={
                    "title": "sprint_retro.md",
                    "content": "Sprint 14 action item: migrate cache TTL from 60s to 180s by Friday.",
                    "room_id": "smoke-room",
                    "provider": "ollama",
                },
            )
            assert r_add.status_code == 200, r_add.text
            added_doc_id = r_add.json()["document"]["doc_id"]
            print("STEP 3: delete text document", added_doc_id)

            r_del = client.delete(f"/api/documents/{added_doc_id}")
            assert r_del.status_code == 200, r_del.text

            # 4. Test WebSocket room join + chat message + AI trigger + room summary
            print("STEP 4: connect websocket")
            with client.websocket_connect("/ws/smoke-ws?name=Ayush&participant_id=u1") as ws:
                state_msg = ws.receive_json()
                print("STEP 4: got state_msg", state_msg["type"])
                assert state_msg["type"] == "room:state"
                ws.send_json(
                    {
                        "type": "voice:transcript",
                        "text": "hey alex",
                        "provider": "ollama",
                        "model": health["ollama"]["chat_models"][0],
                        "top_k": 3,
                        "speak": False,
                    }
                )
                # Expect voice item + listening_followup status
                armed_ok = False
                for _ in range(4):
                    msg = ws.receive_json()
                    if msg.get("type") == "ai:status" and msg.get("status") == "listening_followup":
                        armed_ok = True
                        break
                assert armed_ok, "Standalone 'hey alex' did not arm follow-up listening"

                ws.send_json(
                    {
                        "type": "voice:transcript",
                        "text": "what is the target p95 API latency?",
                        "provider": "ollama",
                        "model": health["ollama"]["chat_models"][0],
                        "top_k": 3,
                        "speak": False,
                    }
                )
                print("STEP 4: sent chat:send, waiting for replies...")
                seen_types = []
                got_ai = False
                for _ in range(10):
                    msg = ws.receive_json()
                    print("STEP 4: ws recv:", msg.get("type"), msg.get("status") or msg.get("item", {}).get("kind"))
                    seen_types.append(msg.get("type"))
                    if msg.get("type") == "timeline:item" and msg["item"]["kind"] == "ai":
                        print("WS AI ANSWER:", msg["item"]["text"])
                        got_ai = True
                        break
                assert got_ai, f"Did not receive WS AI item; saw {seen_types}"

            print("STEP 5: summary")
            r_sum = client.post(
                "/api/rooms/smoke-ws/summary",
                json={"provider": "ollama", "model": health["ollama"]["chat_models"][0]},
            )
            assert r_sum.status_code == 200, r_sum.text
            print("SUMMARY PREVIEW:", r_sum.json()["summary"][:160])
        else:
            print("OLLAMA OFFLINE - skipped live LLM generation test")

    print("ALL BACKEND CHECKS PASSED")


if __name__ == "__main__":
    run_checks()
