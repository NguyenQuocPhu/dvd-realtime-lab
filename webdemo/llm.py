"""Minimal streaming client for the OpenAI-compatible endpoint used by the demo.

Yields incremental events so the web UI can show tokens as they arrive:

    {"type": "delta", "text": ...}          # assistant message content
    {"type": "reasoning", "text": ...}      # optional reasoning_content
    {"type": "usage", "usage": {...}}       # token usage (when provided)
    {"type": "done", "message": {...}, "usage": {...}, "elapsed": seconds}
"""
from __future__ import annotations

import json
import time
from typing import Any, Generator

import requests

from . import config


def _headers() -> dict:
    headers = {"Content-Type": "application/json"}
    if config.API_KEY:
        headers["Authorization"] = "Bearer " + config.API_KEY
    return headers


def stream_chat(
    messages: list[dict],
    *,
    model: str | None = None,
    tools: list[dict] | None = None,
    tool_choice: str = "auto",
    max_tokens: int = 1024,
    temperature: float = 0.0,
    response_format: dict | None = None,
    timeout: int = config.TIMEOUT,
) -> Generator[dict, None, None]:
    payload: dict[str, Any] = {
        "model": model or config.LLM_MODEL,
        "messages": messages,
        "max_tokens": max_tokens,
        "temperature": temperature,
        "stream": True,
        "stream_options": {"include_usage": True},
    }
    if tools:
        payload["tools"] = tools
        payload["tool_choice"] = tool_choice
    if response_format:
        payload["response_format"] = response_format

    url = f"{config.BASE_URL}/chat/completions"
    started = time.time()
    last_error: Exception | None = None

    for attempt in range(3):
        emitted = False
        try:
            with requests.post(
                url,
                headers=_headers(),
                json=payload,
                stream=True,
                timeout=(20, timeout),
            ) as resp:
                if resp.status_code != 200:
                    body = resp.text[:1000]
                    if resp.status_code == 400 and "stream_options" in body and "stream_options" in payload:
                        payload.pop("stream_options", None)
                        continue
                    raise RuntimeError(f"LLM API trả về lỗi {resp.status_code}: {body}")

                content_parts: list[str] = []
                reasoning_parts: list[str] = []
                tool_slots: dict[int, dict[str, str]] = {}
                usage: dict = {}

                for raw_line in resp.iter_lines(decode_unicode=True):
                    if not raw_line:
                        continue
                    line = raw_line.strip()
                    if not line.startswith("data:"):
                        continue
                    data = line[5:].strip()
                    if data == "[DONE]":
                        break
                    try:
                        chunk = json.loads(data)
                    except json.JSONDecodeError:
                        continue
                    if chunk.get("usage"):
                        usage = chunk["usage"]
                        yield {"type": "usage", "usage": usage}
                    choices = chunk.get("choices") or []
                    if not choices:
                        continue
                    delta = choices[0].get("delta") or {}
                    text = delta.get("content")
                    if isinstance(text, str) and text:
                        emitted = True
                        content_parts.append(text)
                        yield {"type": "delta", "text": text}
                    reason = delta.get("reasoning_content") or delta.get("reasoning")
                    if isinstance(reason, str) and reason:
                        emitted = True
                        reasoning_parts.append(reason)
                        yield {"type": "reasoning", "text": reason}
                    for tc in delta.get("tool_calls") or []:
                        idx = int(tc.get("index", 0) or 0)
                        slot = tool_slots.setdefault(idx, {"id": "", "name": "", "arguments": ""})
                        if tc.get("id"):
                            slot["id"] = tc["id"]
                        fn = tc.get("function") or {}
                        name = fn.get("name")
                        if isinstance(name, str) and name and slot["name"] != name:
                            slot["name"] += name
                        args = fn.get("arguments")
                        if isinstance(args, str) and args:
                            emitted = True
                            slot["arguments"] += args

                content = "".join(content_parts)
                reasoning = "".join(reasoning_parts)
                message: dict[str, Any] = {"role": "assistant", "content": content or None}
                if reasoning:
                    message["reasoning_content"] = reasoning
                if tool_slots:
                    calls = []
                    for idx in sorted(tool_slots):
                        slot = tool_slots[idx]
                        calls.append({
                            "id": slot["id"] or f"call_{idx}",
                            "type": "function",
                            "function": {"name": slot["name"], "arguments": slot["arguments"]},
                        })
                    message["tool_calls"] = calls
                yield {
                    "type": "done",
                    "message": message,
                    "usage": usage,
                    "elapsed": time.time() - started,
                }
                return
        except Exception as exc:  # retry only if nothing was streamed yet
            last_error = exc
            if emitted or attempt == 2:
                raise
            time.sleep(1.5 * (attempt + 1))

    if last_error:
        raise last_error


def complete_chat(
    messages: list[dict],
    *,
    model: str | None = None,
    max_tokens: int = 1024,
    temperature: float = 0.0,
    response_format: dict | None = None,
    timeout: int | None = None,
    max_retries: int = 3,
) -> dict:
    """Non-streaming chat completion (used by batch captioning of imported videos).

    Returns {"content": str, "usage": dict, "elapsed": seconds}.
    """
    payload: dict[str, Any] = {
        "model": model or config.LLM_MODEL,
        "messages": messages,
        "max_tokens": max_tokens,
        "temperature": temperature,
    }
    if response_format:
        payload["response_format"] = response_format
    url = f"{config.BASE_URL}/chat/completions"
    started = time.time()
    last_error: Exception | None = None
    for attempt in range(max_retries):
        try:
            resp = requests.post(
                url,
                headers=_headers(),
                json=payload,
                timeout=(20, timeout or config.TIMEOUT),
            )
            if resp.status_code != 200:
                body = resp.text[:600]
                raise RuntimeError(f"LLM API trả về lỗi {resp.status_code}: {body}")
            data = resp.json()
            message = data["choices"][0]["message"]
            content = message.get("content") or ""
            usage = data.get("usage") or {}
            return {"content": content, "usage": usage, "elapsed": time.time() - started}
        except Exception as exc:
            last_error = exc
            if attempt == max_retries - 1:
                raise
            time.sleep(1.2 * (attempt + 1))
    if last_error:
        raise last_error
    raise RuntimeError("LLM call failed")
