export type ProviderName = "ollama" | "gemini";

export type Citation = {
  id: string;
  filename: string;
  page?: number | null;
  chunk_index: number;
  score: number;
  dense_score: number;
  lexical_score: number;
  embed_provider: string;
  text: string;
};

export type TimelineItem = {
  id: string;
  kind: "voice" | "chat" | "ai" | "system";
  sender_id: string;
  sender_name: string;
  text: string;
  ts: number;
  speak?: boolean;
  citations?: Citation[];
  meta?: {
    provider?: string;
    model?: string;
    latency_ms?: number;
    query?: string;
  };
};

export type Participant = {
  id: string;
  name: string;
  joined_at: number;
  is_speaking: boolean;
  mic_on: boolean;
};

export type RagDocument = {
  doc_id: string;
  filename: string;
  room_id: string;
  chunk_count: number;
  char_count: number;
  embed_provider: string;
  embed_model: string;
  created_at: number;
};

export type AiStatusState =
  | "idle"
  | "listening_followup"
  | "retrieving"
  | "thinking"
  | "speaking";

export type HealthResponse = {
  ok: boolean;
  ollama: {
    online: boolean;
    base_url: string;
    models: string[];
    chat_models: string[];
    embed_models: string[];
    error?: string;
  };
  gemini: {
    configured: boolean;
    default_model: string;
    models: string[];
  };
  defaults: {
    ollama_chat_model: string;
    ollama_embed_model: string;
    chunk_size: number;
    chunk_overlap: number;
    top_k: number;
  };
  documents_count: number;
};
