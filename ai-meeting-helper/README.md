# Aria AI — Real-Time Meeting Helper + Hybrid RAG

Standalone full-stack Gen AI meeting assistant with **Retrieval-Augmented Generation (RAG)**, live microphone voice-to-text, browser neural text-to-speech, multi-tab WebSocket room sync, and hot-swappable **Ollama (local)** and **Google Gemini** support.

## Architecture

1. **Document Ingestion & Chunking (`backend/app/rag/chunker.py`)**
   - Extracts text from `.pdf` (`pypdf`), `.md`, `.txt`, `.csv`, and `.json` files (with page numbers for PDFs).
   - Splits documents into overlapping 650-character chunks (120-char overlap) along paragraph and sentence boundaries.
2. **Embeddings & Hybrid Retrieval (`backend/app/rag/embeddings.py`, `backend/app/rag/vector_store.py`)**
   - Generates dense embeddings via local **Ollama** (`nomic-embed-text:latest`) or **Google Gemini** (`text-embedding-004`), with an automatic BM25/lexical fallback if an embedder is offline.
   - Scores chunks using a weighted hybrid formula (`78%` dense cosine similarity + `22%` BM25 lexical term overlap) so both semantic queries and exact acronyms/codes (e.g., `RFC-014`, `OIDC`) match accurately.
3. **LLM Providers (`backend/app/llm/providers.py`)**
   - Switch between **Ollama** (`llama3.2:latest`, etc.) and **Gemini** (`gemini-2.5-flash`, etc.) live in the meeting UI.
4. **Live Meeting Room (`backend/app/meeting/room_manager.py`, `frontend/src/App.tsx`)**
   - Real-time WebSocket room (`/ws/{room_id}`) supporting multiple participants/tabs, live voice transcription (Web Speech API), `@aria` / wake-word detection (`"Hey Aria..."`), reactive speaking avatar tile (`AiAvatarTile.tsx`) + Neural TTS (`speech.ts`), expandable RAG citations with similarity scores, and one-click Meeting Summary.

## Quick Start

### 1. Backend
```powershell
cd D:\Projects\ai-meeting-helper\backend
copy .env.example .env   # optional: add GEMINI_API_KEY
.\.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8000 --reload
```

### 2. Frontend
```powershell
cd D:\Projects\ai-meeting-helper\frontend
npm run dev
```
Open http://localhost:5173 (or run `.\start.ps1` from `D:\Projects\ai-meeting-helper`).
