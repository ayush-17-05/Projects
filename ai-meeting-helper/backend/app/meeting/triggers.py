from __future__ import annotations

import re

AI_DISPLAY_NAME = "Alex AI"
MENTION_ALIASES = {"alex", "alec", "ai", "assistant", "helper", "bot"}
VOICE_NAME_VARIANTS = {
    "alex",
    "alec",
    "alecs",
    "alexis",
    "assistant",
}
GREETING_PREFIX_RE = re.compile(
    r"\b(?:hey|hi|hello|ok|okay|he|hay|yo)[,\s]+([a-zA-Z]+)\b",
    re.IGNORECASE,
)
LEADING_NAME_RE = re.compile(
    r"^\s*(?:alex|alec|assistant)\b",
    re.IGNORECASE,
)
ANY_ALEX_RE = re.compile(
    r"\b(?:alex|alec)\b",
    re.IGNORECASE,
)


def _levenshtein(a: str, b: str) -> int:
    if a == b:
        return 0
    if not a:
        return len(b)
    if not b:
        return len(a)
    prev = list(range(len(b) + 1))
    for i, ca in enumerate(a):
        cur = [i + 1]
        for j, cb in enumerate(b):
            cur.append(
                min(
                    prev[j + 1] + 1,
                    cur[j] + 1,
                    prev[j] + (0 if ca == cb else 1),
                )
            )
        prev = cur
    return prev[-1]


def _token_matches_alex(token: str) -> bool:
    t = re.sub(r"[^a-z]", "", token.lower())
    if not t:
        return False
    if t in VOICE_NAME_VARIANTS:
        return True
    if len(t) >= 4 and _levenshtein(t, "alex") <= 1:
        return True
    if len(t) >= 6 and _levenshtein(t, "assistant") <= 2:
        return True
    return False


def is_ai_chat_trigger(text: str) -> bool:
    """Detect @alex / @ai / @assistant mentions (including slight typos)."""
    cleaned = (text or "").strip()
    if not cleaned:
        return False
    for match in re.finditer(r"@\s*([a-zA-Z0-9_]+)", cleaned):
        token = match.group(1).lower()
        if token in MENTION_ALIASES or _token_matches_alex(token):
            return True
    return False


def is_ai_voice_trigger(text: str) -> bool:
    """Detect wake phrases like 'Hey Alex ...', 'Hey, Alex', or 'Alex ...'."""
    cleaned = (text or "").strip()
    if not cleaned:
        return False
    if is_ai_chat_trigger(cleaned):
        return True
    if ANY_ALEX_RE.search(cleaned) or LEADING_NAME_RE.search(cleaned):
        return True
    for match in GREETING_PREFIX_RE.finditer(cleaned):
        if _token_matches_alex(match.group(1)):
            return True
    return False


def strip_trigger_prefix(text: str) -> str:
    """Clean @alex / Hey Alex prefix before sending the core question to RAG."""
    cleaned = re.sub(r"@\s*[a-zA-Z0-9_]+", "", text).strip()
    cleaned = re.sub(
        r"^(?:hey|hi|hello|ok|okay|he|hay|yo)?[,\s]*(?:alex|alec|alecs|alexis|assistant)\b[,:\s-]*",
        "",
        cleaned,
        flags=re.IGNORECASE,
    ).strip()
    return cleaned
