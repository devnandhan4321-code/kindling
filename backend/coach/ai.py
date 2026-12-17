import json
import logging
import re

import requests
from django.conf import settings

from coach.engine import (
    ALLOWED_CATEGORIES,
    ALLOWED_PRIORITIES,
    build_chat_system_prompt,
    build_recommendation_prompt,
    build_recommendations,
    fallback_chat_reply,
    sanitize_route,
)

logger = logging.getLogger("coach")


class AIConfigurationError(RuntimeError):
    """Raised when an AI call is attempted without a configured provider."""


def get_ai_config():
    """Resolve the configured provider without ever exposing its API key."""
    provider = (getattr(settings, "AI_PROVIDER", "auto") or "auto").lower()
    if provider == "rules":
        return None
    if provider in {"auto", "gemini"} and getattr(settings, "GEMINI_API_KEY", ""):
        model = getattr(settings, "GEMINI_MODEL", "gemini-2.5-flash")
        return {
            "provider": "gemini",
            "api_key": settings.GEMINI_API_KEY,
            "model": model,
            "label": f"Gemini · {model}",
        }
    if provider in {"auto", "openai", "openai_compatible"} and getattr(settings, "AI_API_KEY", ""):
        model = getattr(settings, "AI_MODEL", "gpt-4o-mini")
        return {
            "provider": "openai",
            "api_key": settings.AI_API_KEY,
            "base_url": getattr(settings, "AI_BASE_URL", "https://api.openai.com/v1"),
            "model": model,
            "label": f"AI · {model}",
        }
    return None


def get_ai_status() -> dict:
    """Safe status payload for the coach UI and health checks."""
    config = get_ai_config()
    if config is None:
        return {
            "configured": False,
            "provider": "rules",
            "label": "Local coach",
            "model": None,
            "detail": "No AI key is configured. The local rules coach is active.",
        }
    return {
        "configured": True,
        "provider": config["provider"],
        "label": config["label"],
        "model": config["model"],
        "detail": "Replies are generated from your study data by the configured provider.",
    }


def _normalise_messages(messages):
    """Keep the last 12 valid messages and ensure Gemini receives a user-first history."""
    cleaned = []
    for message in messages:
        role = message.get("role")
        content = (message.get("content") or "").strip()
        if role not in {"user", "assistant"} or not content:
            continue
        cleaned.append({"role": role, "content": content[:4000]})
    cleaned = cleaned[-12:]
    while cleaned and cleaned[0]["role"] != "user":
        cleaned.pop(0)
    return cleaned


def _call_gemini(config, system: str, messages: list[dict]) -> str:
    url = (
        "https://generativelanguage.googleapis.com/v1beta/models/"
        f"{config['model']}:generateContent"
    )
    contents = [
        {
            "role": "user" if message["role"] == "user" else "model",
            "parts": [{"text": message["content"]}],
        }
        for message in messages
    ]
    payload = {
        "system_instruction": {"parts": [{"text": system}]},
        "contents": contents,
        "generationConfig": {"temperature": 0.45, "maxOutputTokens": 700},
    }
    response = requests.post(
        url,
        json=payload,
        headers={"x-goog-api-key": config["api_key"], "Content-Type": "application/json"},
        timeout=getattr(settings, "AI_TIMEOUT_SECONDS", 20),
    )
    response.raise_for_status()
    data = response.json()
    candidates = data.get("candidates") or []
    if not candidates:
        raise RuntimeError("Gemini returned no candidates.")
    parts = (candidates[0].get("content") or {}).get("parts") or []
    text = "".join(part.get("text", "") for part in parts).strip()
    if not text:
        raise RuntimeError("Gemini returned an empty reply.")
    return text


def _call_openai_compatible(config, system: str, messages: list[dict]) -> str:
    url = f"{config['base_url'].rstrip('/')}/chat/completions"
    payload = {
        "model": config["model"],
        "messages": [{"role": "system", "content": system}, *messages],
        "temperature": 0.45,
        "max_tokens": 700,
    }
    response = requests.post(
        url,
        json=payload,
        headers={
            "Authorization": f"Bearer {config['api_key']}",
            "Content-Type": "application/json",
        },
        timeout=getattr(settings, "AI_TIMEOUT_SECONDS", 20),
    )
    response.raise_for_status()
    data = response.json()
    choices = data.get("choices") or []
    if not choices:
        raise RuntimeError("The AI provider returned no choices.")
    content = ((choices[0].get("message") or {}).get("content") or "").strip()
    if not content:
        raise RuntimeError("The AI provider returned an empty reply.")
    return content


def call_llm(system: str, messages: list[dict], config=None) -> str:
    """Dispatch a chat completion to the configured provider."""
    config = config or get_ai_config()
    if config is None:
        raise AIConfigurationError("No AI provider is configured.")
    messages = _normalise_messages(messages)
    if not messages:
        raise ValueError("At least one user message is required.")
    if config["provider"] == "gemini":
        return _call_gemini(config, system, messages)
    return _call_openai_compatible(config, system, messages)


def _parse_json_object(raw: str) -> dict:
    """Parse a model response that should be JSON, tolerating a markdown code fence."""
    text = (raw or "").strip()
    text = re.sub(r"^```(?:json)?\s*", "", text, flags=re.IGNORECASE)
    text = re.sub(r"\s*```$", "", text)
    start, end = text.find("{"), text.rfind("}")
    if start == -1 or end == -1 or end <= start:
        raise ValueError("The AI reply did not contain a JSON object.")
    return json.loads(text[start : end + 1])


def _clean_ai_recommendations(payload: dict, limit: int) -> list[dict]:
    """Validate model output field-by-field before it reaches the frontend."""
    items = payload.get("recommendations")
    if not isinstance(items, list):
        raise ValueError("AI recommendations were not a list.")
    cleaned = []
    for index, item in enumerate(items):
        if not isinstance(item, dict):
            continue
        title = " ".join(str(item.get("title", "")).split())[:90]
        message = " ".join(str(item.get("message", "")).split())[:320]
        if not title or not message:
            continue
        category = str(item.get("category", "focus")).lower()
        priority = str(item.get("priority", "medium")).lower()
        action_label = " ".join(str(item.get("action_label", "Open")).split())[:30] or "Open"
        cleaned.append(
            {
                "id": f"ai-{index + 1}",
                "title": title,
                "message": message,
                "category": category if category in ALLOWED_CATEGORIES else "focus",
                "priority": priority if priority in ALLOWED_PRIORITIES else "medium",
                "action_label": action_label,
                "action_route": sanitize_route(item.get("action_route", "/coach")),
            }
        )
    if not cleaned:
        raise ValueError("AI recommendations were empty after validation.")
    return cleaned[:limit]


def generate_recommendations(snapshot: dict, rules: list[dict], limit: int = 4) -> list[dict]:
    """Ask the configured provider for refined recommendations; raises on any failure."""
    config = get_ai_config()
    if config is None:
        raise AIConfigurationError("No AI provider is configured.")
    prompt = build_recommendation_prompt(snapshot, rules)
    raw = call_llm(prompt, [{"role": "user", "content": "Write today's study nudges as JSON."}], config)
    return _clean_ai_recommendations(_parse_json_object(raw), limit)


def recommendation_response(snapshot: dict, limit: int = 4) -> dict:
    """Return AI-refined nudges when available, otherwise the deterministic rules coach."""
    rules = build_recommendations(snapshot, limit=max(limit, 5))
    config = get_ai_config()
    if config is not None:
        try:
            items = generate_recommendations(snapshot, rules, limit=limit)
            return {
                "source": "ai",
                "provider": config["label"],
                "recommendations": items,
            }
        except Exception as exc:  # network, quota, malformed JSON - all fall back safely
            logger.warning("AI recommendations failed; using rules: %s", exc)
    return {
        "source": "rules",
        "provider": "Local coach",
        "recommendations": rules[:limit],
    }


def chat_response(snapshot: dict, history: list[dict]) -> dict:
    """Generate a simple chat reply, falling back to the local intent engine on any failure."""
    config = get_ai_config()
    if config is not None:
        try:
            system = build_chat_system_prompt(snapshot)
            text = call_llm(system, history, config)
            return {
                "content": text.strip()[:4000],
                "source": "ai",
                "provider": config["label"],
                "model": config["model"],
            }
        except Exception as exc:
            logger.warning("AI chat failed; using rules: %s", exc)
    last_user_message = next(
        (message["content"] for message in reversed(history) if message["role"] == "user"), ""
    )
    return {
        "content": fallback_chat_reply(snapshot, last_user_message),
        "source": "rules",
        "provider": "Local coach",
        "model": None,
    }
