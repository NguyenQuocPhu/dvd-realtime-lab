"""Streaming DVD agent (THINK -> ACT -> OBSERVE) for the realtime web demo.

Faithfully mirrors ``dvd/dvd_core.py`` and the tools in ``dvd/build_database.py``
(global_browse_tool, clip_search_tool, frame_inspect_tool, finish) while emitting
fine-grained events for the UI: streamed thoughts, tool arguments, retrieval
rankings, sampled frames, VLM tokens and observations.
"""
from __future__ import annotations

import base64
import json
import time
from typing import Any, Generator

import numpy as np

from . import config, llm
from .datastore import fmt_hms, hms_to_secs, store

TOOL_DESCRIPTIONS = {
    "global_browse_tool": "Subject registry + VLM xem khung hình toàn video",
    "clip_search_tool": "Tìm đoạn clip theo mô tả sự kiện (ngữ nghĩa)",
    "frame_inspect_tool": "Quan sát trực tiếp khung hình tại mốc thời gian (VLM)",
    "finish": "Chốt câu trả lời cuối cùng",
}

TOOL_SCHEMAS = [
    {
        "type": "function",
        "function": {
            "name": "global_browse_tool",
            "description": (
                "Returns two kinds of global information from the video database: (1) the pre-built "
                "subject registry (subject-centric), and (2) a VLM description of noteworthy events "
                "relevant to the query, produced from frames sampled evenly across the whole video "
                "(event-centric)."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "query": {
                        "type": "string",
                        "description": "A textual description or question to search for in the video.",
                    }
                },
                "required": ["query"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "clip_search_tool",
            "description": (
                "Searches for events in a video clip database based on a given event description and "
                "retrieves the top-k most relevant video clip captions (with timestamps)."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "event_description": {
                        "type": "string",
                        "description": "A textual description of the event to search for.",
                    },
                    "top_k": {
                        "type": "integer",
                        "description": "The maximum number of top results to retrieve. Just use the default value.",
                    },
                },
                "required": ["event_description"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "frame_inspect_tool",
            "description": (
                "Crop the video frames based on the time ranges and ask the model a detailed question "
                "about the cropped video clips. Returns the model's response to the question. If no "
                "relevant content is found within the time range, returns an error message."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "question": {
                        "type": "string",
                        "description": (
                            "The specific detailed question to ask about the video content during the "
                            "specified time ranges. No need to add time ranges in the question."
                        ),
                    },
                    "time_ranges_hhmmss": {
                        "type": "array",
                        "description": (
                            "A list of tuples [start, end] in HH:MM:SS format, e.g. "
                            "[[\"00:00:30\", \"00:00:40\"]]. If the time range is longer than 50 seconds, "
                            "the function samples frames evenly; otherwise it uses all frames in the range."
                        ),
                        "items": {
                            "type": "array",
                            "items": {"type": "string"},
                            "minItems": 2,
                            "maxItems": 2,
                        },
                    },
                },
                "required": ["question", "time_ranges_hhmmss"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "finish",
            "description": "Call this function after confirming the answer of the user's question, and finish the conversation.",
            "parameters": {
                "type": "object",
                "properties": {
                    "answer": {
                        "type": "string",
                        "description": "Answer to the user's question.",
                    }
                },
                "required": ["answer"],
            },
        },
    },
]

SYSTEM_PROMPT = """You are a helpful assistant who answers multi-step questions by sequentially invoking functions. Follow the THINK → ACT → OBSERVE loop:
  • THOUGHT Every turn that calls a function MUST start with a non-empty reasoning paragraph in your message content, beginning with "THOUGHT:". State what you already know, what information is still missing, and why you choose the next tool.
  • ACTION Call exactly one function that moves you closer to the final answer.
  • OBSERVATION Read and summarize the function's output before your next THOUGHT.
You MUST plan before each function call, and reflect on the outcomes of the previous function calls.
Only pass arguments that come verbatim from the user or from earlier function outputs—never invent them. Continue the loop until the user's query is fully resolved, then end your turn by calling `finish` with the final answer. If you are uncertain about code structure or video content, use the available tools to inspect rather than guessing. Plan carefully before each call and reflect on every result. Do not rely solely on blind function calls, as this degrades reasoning quality. Timestamps may be formatted as 'HH:MM:SS' or 'MM:SS'."""

USER_TEMPLATE = """Carefully read the timestamps and narration in the following script, paying attention to the causal order of events, object details and movements, and people's actions and poses.

Here are tools you can use to reveal your reasoning process whenever the provided information is insufficient.

• To get a global information about events and main subjects in the video, use `global_browse_tool`.
• To search without a specific timestamp, use `clip_search_tool`.
• If the retrieved material lacks precise, question-relevant detail (e.g., an unknown name), call `frame_inspect_tool` with a list of time ranges (list[tuple[HH:MM:SS, HH:MM:SS]]).
• Whenever you are uncertain of an answer after searching, inspect frames in the relevant intervals with `frame_inspect_tool`.
• After locating an answer in the script, always make a **CONFIRM** with `frame_inspect_tool` query.
• If the question has multiple-choice options (A)-(D), make sure your `finish` answer includes the best option letter and its text.

You can first use `global_browse_tool` to get global information about this video, then invoke multiple times of these tools to progressively find the answer.

Based on your observations and tool outputs, provide a concise answer that directly addresses the question.

Total video length: __VIDEO_LENGTH__ seconds.

Question: __QUESTION__"""

GLOBAL_BROWSE_SYSTEM = "You are a helpful assistant to answer questions."
GLOBAL_BROWSE_EVENT_PROMPT = (
    "Carefully watch these frames sampled evenly across the whole video. Pay attention to the cause "
    "and sequence of events, the detail and movement of objects and the action and pose of persons.\n\n"
    "Based on your observations, describe the noteworthy events in the video that are explicitly "
    "relevant to the following query. Reference timestamps and key subjects when possible. "
    "If no relevant content is found in the sampled frames, say so clearly.\n"
    "Query: __QUERY__\n"
)
FRAME_INSPECT_PROMPT = (
    "Carefully watch the video frames. Pay attention to the cause and sequence of events, the detail and "
    "movement of objects and the action and pose of persons.\n\nBased on your observations, if you find "
    "content that can answer the question. If no relevant content is found within the given time range, "
    "return: `Error: Cannot find corresponding result in the given time range.`. \nQuestion: __QUESTION__\n"
)


# --------------------------------------------------------------------------- #
# Parsing / sampling helpers
# --------------------------------------------------------------------------- #
def parse_hms_flexible(value: Any) -> float:
    text = str(value).strip().replace(",", ".")
    if not text:
        raise ValueError("empty time")
    if text.lower().endswith("s"):
        text = text[:-1]
    parts = text.split(":")
    if len(parts) == 2:
        hours, minutes, seconds = 0.0, float(parts[0]), float(parts[1])
    elif len(parts) == 3:
        hours, minutes, seconds = float(parts[0]), float(parts[1]), float(parts[2])
    elif len(parts) == 1:
        hours, minutes, seconds = 0.0, 0.0, float(parts[0])
    else:
        raise ValueError(f"invalid time: {value!r}")
    if minutes < 0 or seconds < 0:
        raise ValueError(f"invalid time: {value!r}")
    return hours * 3600.0 + minutes * 60.0 + seconds


def normalize_ranges(raw: Any) -> list[tuple[str, str]]:
    if raw is None:
        return []
    if isinstance(raw, str):
        try:
            raw = json.loads(raw)
        except Exception:
            if "-" in raw:
                a, b = raw.split("-", 1)
                return [(a.strip(), b.strip())]
            return []
    if isinstance(raw, dict):
        if "start" in raw and "end" in raw:
            return [(str(raw["start"]), str(raw["end"]))]
        for key in ("time_ranges_hhmmss", "time_ranges", "ranges"):
            if key in raw:
                return normalize_ranges(raw[key])
        return []
    if not isinstance(raw, list):
        return []
    if len(raw) == 2 and all(isinstance(x, str) for x in raw):
        return [(raw[0], raw[1])]
    out: list[tuple[str, str]] = []
    for item in raw:
        if isinstance(item, dict):
            start = item.get("start") or item.get("start_time") or item.get("from")
            end = item.get("end") or item.get("end_time") or item.get("to")
            if start is not None and end is not None:
                out.append((str(start), str(end)))
        elif isinstance(item, (list, tuple)) and len(item) >= 2:
            out.append((str(item[0]), str(item[1])))
        elif isinstance(item, str) and "-" in item:
            a, b = item.split("-", 1)
            out.append((a.strip(), b.strip()))
    return out


def sample_frame_times(
    ranges_secs: list[tuple[float, float]],
    video_length: float,
    fps: float,
    max_frames: int,
) -> list[float]:
    """Same uniform-on-flattened-timeline sampling as DVD's frame_inspect_tool."""
    total = sum(e - s for s, e in ranges_secs)
    if total <= 0 or max_frames <= 0:
        return []
    offsets = np.linspace(0, total, num=max_frames, endpoint=False, dtype=float)
    segs = sorted(ranges_secs, key=lambda x: x[0])
    prefixes = []
    acc = 0.0
    for s, e in segs:
        length = e - s
        prefixes.append((acc, s, length))
        acc += length
    timepoints: list[float] = []
    for off in offsets:
        for base, seg_start, seg_len in prefixes:
            if off < base + seg_len:
                timepoints.append(seg_start + (off - base))
                break
    max_frame_idx = max(int(video_length * fps) - 1, 0)
    frame_indices = sorted({min(max(int(round(ts * fps)), 0), max_frame_idx) for ts in timepoints})
    frame_indices = frame_indices[:max_frames]
    return [round(idx / fps, 2) for idx in frame_indices]


def compact_subjects(subjects: dict, limit: int = 60) -> dict:
    out: dict[str, Any] = {}
    if not isinstance(subjects, dict):
        return out
    for key, info in list(subjects.items()):
        if len(out) >= limit:
            break
        if not isinstance(info, dict):
            continue
        out[str(key)] = {
            "name": info.get("name", "unknown"),
            "appearance": (info.get("appearance") or [])[:2],
            "identity": (info.get("identity") or [])[:1],
            "first_seen": info.get("first_seen"),
        }
    return out


# --------------------------------------------------------------------------- #
# Agent
# --------------------------------------------------------------------------- #
class DVDLiveAgent:
    def __init__(self, vid: str, max_iterations: int | None = None) -> None:
        if not store.has_video(vid):
            raise ValueError(f"Không tìm thấy video {vid}")
        self.vid = vid
        self.db_data = store.get_db_data(vid)
        self.clips = self.db_data["clips"]
        self.subjects = self.db_data["subjects"]
        probe = store.probe(vid)
        self.duration = float(probe.get("duration") or self.db_data["video_length"])
        self.video_length = self.db_data["video_length"] or self.duration
        self.clips_by_i = {c["i"]: c for c in self.clips}
        try:
            requested = int(max_iterations) if max_iterations else config.MAX_ITERATIONS
        except Exception:
            requested = config.MAX_ITERATIONS
        self.max_iterations = max(1, min(requested, 10))
        self.tool_calls_count = 0
        self.tools_used: list[str] = []
        self.completion_tokens = 0
        self.prompt_tokens = 0
        self._impls = {
            "clip_search_tool": self._tool_clip_search,
            "global_browse_tool": self._tool_global_browse,
            "frame_inspect_tool": self._tool_frame_inspect,
        }

    # ------------------------------------------------------------------ helpers
    def _add_usage(self, usage: dict | None, fallback_chars: int = 0) -> None:
        if usage and (usage.get("completion_tokens") or usage.get("prompt_tokens")):
            self.completion_tokens += int(usage.get("completion_tokens") or 0)
            self.prompt_tokens += int(usage.get("prompt_tokens") or 0)
        elif fallback_chars:
            self.completion_tokens += max(1, fallback_chars // 4)

    def _metrics(self, started: float, iterations: int, aborted: bool = False) -> dict:
        return {
            "iterations": iterations,
            "max_iterations": self.max_iterations,
            "tool_calls": self.tool_calls_count,
            "tools_used": list(self.tools_used),
            "completion_tokens": int(self.completion_tokens),
            "prompt_tokens": int(self.prompt_tokens),
            "elapsed_ms": round((time.time() - started) * 1000),
            "aborted": aborted,
        }

    @staticmethod
    def _parse_args(raw: Any) -> dict | None:
        if isinstance(raw, dict):
            return raw
        if not isinstance(raw, str):
            return None
        text = raw.strip()
        if not text:
            return {}
        try:
            parsed = json.loads(text)
            return parsed if isinstance(parsed, dict) else None
        except Exception:
            pass
        start, end = text.find("{"), text.rfind("}")
        if start >= 0 and end > start:
            try:
                parsed = json.loads(text[start:end + 1])
                return parsed if isinstance(parsed, dict) else None
            except Exception:
                return None
        return None

    # ------------------------------------------------------------------ tool implementations
    def _tool_clip_search(self, iteration: int, call_id: str, args: dict) -> Generator[dict, None, str]:
        query = str(args.get("event_description") or args.get("query") or "").strip()
        if not query:
            msg = "Error: missing required argument `event_description`."
            yield {"type": "tool_error", "iteration": iteration, "call_id": call_id, "message": msg}
            return msg
        try:
            top_k = int(args.get("top_k", config.CLIP_SEARCH_TOPK))
        except Exception:
            top_k = config.CLIP_SEARCH_TOPK
        top_k = max(1, min(top_k, 32))
        yield {
            "type": "tool_phase",
            "iteration": iteration,
            "call_id": call_id,
            "phase": "embed",
            "label": "Nhúng mô tả sự kiện thành vector ngữ nghĩa (Embedding API)",
        }
        t0 = time.time()
        try:
            qv = store.embed_query(query)
        except Exception as exc:
            msg = f"Error: embedding query failed: {exc}"
            yield {"type": "tool_error", "iteration": iteration, "call_id": call_id, "message": msg}
            return msg
        yield {
            "type": "tool_query_vector",
            "iteration": iteration,
            "call_id": call_id,
            "dim": int(qv.shape[0]),
            "preview": [round(float(x), 3) for x in qv[:48]],
            "norm": round(float(np.linalg.norm(qv)), 3),
            "label": "Vector truy vấn",
        }
        yield {
            "type": "tool_phase",
            "iteration": iteration,
            "call_id": call_id,
            "phase": "search",
            "label": f"Tìm top-{top_k} clip gần nhất (NanoVectorDB · cosine)",
        }
        try:
            results = store.search(self.vid, query, top_k, query_vec=qv)
        except Exception as exc:
            msg = f"Error: vector search failed: {exc}"
            yield {"type": "tool_error", "iteration": iteration, "call_id": call_id, "message": msg}
            return msg
        elapsed_ms = round((time.time() - t0) * 1000)
        yield {
            "type": "tool_results",
            "iteration": iteration,
            "call_id": call_id,
            "tool": "clip_search_tool",
            "query": query,
            "top_k": top_k,
            "count": len(results),
            "elapsed_ms": elapsed_ms,
            "results": results,
        }
        ordered = sorted(results, key=lambda r: r["start"])
        captions = [self.clips_by_i[r["i"]]["caption"] for r in ordered if r["i"] in self.clips_by_i]
        return "Here is the searched video clip scripts:\n\n" + "\n".join(captions)

    def _tool_global_browse(self, iteration: int, call_id: str, args: dict) -> Generator[dict, None, str]:
        query = str(args.get("query") or args.get("event_description") or "").strip()
        if not query:
            msg = "Error: missing required argument `query`."
            yield {"type": "tool_error", "iteration": iteration, "call_id": call_id, "message": msg}
            return msg

        # Subject-centric global information: the pre-built subject registry S.
        yield {
            "type": "tool_phase",
            "iteration": iteration,
            "call_id": call_id,
            "phase": "subject",
            "label": f"Subject-centric: đọc subject registry có sẵn trong CSDL ({len(self.subjects)} đối tượng)",
        }

        # Event-centric global information (paper §3.2.1): sample frames across the whole video
        # and ask the VLM to describe noteworthy events explicitly relevant to the query.
        max_frames = config.GLOBAL_BROWSE_FRAMES
        paper_max = 250
        yield {
            "type": "tool_phase",
            "iteration": iteration,
            "call_id": call_id,
            "phase": "sample",
            "label": f"Event-centric: lấy mẫu {max_frames} khung đều toàn video (paper: tối đa {paper_max} frame)",
        }
        times = sample_frame_times([(0.0, self.duration)], self.duration, config.FRAME_FPS, max_frames)
        if not times:
            msg = "Error: no frames could be sampled from the video."
            yield {"type": "tool_error", "iteration": iteration, "call_id": call_id, "message": msg}
            return msg
        paths = store.extract_frames(self.vid, times)
        frames = []
        for t, path in zip(times, paths):
            if path is not None:
                frames.append({
                    "t": t,
                    "hms": fmt_hms(t, decimals=True),
                    "url": f"/api/frame/{self.vid}.jpg?t={t}",
                })
        if not frames:
            msg = "Error: could not decode frames from the video."
            yield {"type": "tool_error", "iteration": iteration, "call_id": call_id, "message": msg}
            return msg
        yield {
            "type": "tool_frames",
            "iteration": iteration,
            "call_id": call_id,
            "tool": "global_browse_tool",
            "frames": frames,
            "ranges": [],
            "max_frames": max_frames,
            "paper_max_frames": paper_max,
            "fps": config.FRAME_FPS,
            "scope": "whole_video",
        }
        yield {
            "type": "tool_phase",
            "iteration": iteration,
            "call_id": call_id,
            "phase": "vlm",
            "label": f"VLM quan sát {len(frames)} khung hình và mô tả sự kiện liên quan câu hỏi",
        }
        yield {
            "type": "tool_llm_start",
            "iteration": iteration,
            "call_id": call_id,
            "tool": "global_browse_tool",
            "model": config.VLM_MODEL,
            "label": f"VLM xem {len(frames)} khung hình toàn video",
            "frame_count": len(frames),
        }
        content_parts: list[dict] = [
            {"type": "text", "text": GLOBAL_BROWSE_EVENT_PROMPT.replace("__QUERY__", query)}
        ]
        for frame in frames:
            fp = store.frame_file(self.vid, frame["t"])
            if fp.exists():
                b64 = base64.b64encode(fp.read_bytes()).decode("ascii")
                content_parts.append({
                    "type": "image_url",
                    "image_url": {"url": "data:image/jpeg;base64," + b64},
                })
        messages = [
            {"role": "system", "content": GLOBAL_BROWSE_SYSTEM},
            {"role": "user", "content": content_parts},
        ]
        out_parts: list[str] = []
        usage: dict = {}
        llm_elapsed_ms = 0
        try:
            for ev in llm.stream_chat(messages, model=config.VLM_MODEL, max_tokens=512, temperature=0.0):
                if ev["type"] == "delta":
                    out_parts.append(ev["text"])
                    yield {"type": "tool_delta", "iteration": iteration, "call_id": call_id, "delta": ev["text"]}
                elif ev["type"] == "usage":
                    usage = ev["usage"] or usage
                elif ev["type"] == "done":
                    usage = ev.get("usage") or usage
                    llm_elapsed_ms = round(ev.get("elapsed", 0) * 1000)
        except Exception as exc:
            msg = f"Error: global browse VLM call failed: {exc}"
            yield {"type": "tool_error", "iteration": iteration, "call_id": call_id, "message": msg}
            return msg
        content = "".join(out_parts).strip()
        self._add_usage(usage, fallback_chars=len(content))
        completion_tokens = int(usage.get("completion_tokens") or max(1, len(content) // 4))
        yield {
            "type": "tool_llm_done",
            "iteration": iteration,
            "call_id": call_id,
            "tool": "global_browse_tool",
            "content": content,
            "elapsed_ms": llm_elapsed_ms,
            "completion_tokens": completion_tokens,
            "frame_count": len(frames),
            "subject_count": len(self.subjects),
        }
        if not content:
            msg = "Error: VLM returned an empty response."
            yield {"type": "tool_error", "iteration": iteration, "call_id": call_id, "message": msg}
            return msg
        observation = json.dumps(
            {
                "subject_registry": compact_subjects(self.subjects),
                "query_related_event": content,
            },
            ensure_ascii=False,
        )
        return observation

    def _tool_frame_inspect(self, iteration: int, call_id: str, args: dict) -> Generator[dict, None, str]:
        question = str(args.get("question") or "").strip()
        if not question:
            msg = "Error: missing required argument `question`."
            yield {"type": "tool_error", "iteration": iteration, "call_id": call_id, "message": msg}
            return msg
        raw_ranges = args.get("time_ranges_hhmmss")
        if raw_ranges is None:
            for key, value in args.items():
                if "range" in key.lower() or "time" in key.lower():
                    raw_ranges = value
                    break
        pairs = normalize_ranges(raw_ranges)
        if not pairs:
            msg = (
                "Error: invalid `time_ranges_hhmmss`. Pass a list of [start, end] pairs in HH:MM:SS "
                "format, e.g. [[\"00:00:30\", \"00:00:40\"]]."
            )
            yield {"type": "tool_error", "iteration": iteration, "call_id": call_id, "message": msg}
            return msg
        parsed_ranges: list[tuple[float, float]] = []
        bad: list[str] = []
        for raw_start, raw_end in pairs:
            try:
                start = parse_hms_flexible(raw_start)
                end = parse_hms_flexible(raw_end)
            except Exception:
                bad.append(f"{raw_start}-{raw_end}")
                continue
            if end <= start:
                bad.append(f"{raw_start}-{raw_end}")
                continue
            start = max(0.0, min(start, self.duration))
            end = min(end, self.duration)
            if end - start > 0.05:
                parsed_ranges.append((start, end))
        if not parsed_ranges:
            msg = f"Error: invalid time ranges {bad}. Use HH:MM:SS with start < end within the video length."
            yield {"type": "tool_error", "iteration": iteration, "call_id": call_id, "message": msg}
            return msg
        parsed_ranges.sort(key=lambda r: r[0])
        yield {
            "type": "tool_phase",
            "iteration": iteration,
            "call_id": call_id,
            "phase": "sample",
            "label": f"Lấy mẫu khung hình đều trên {len(parsed_ranges)} khoảng thời gian ({config.FRAME_FPS} fps, tối đa {config.FRAME_INSPECT_MAX} khung)",
        }
        times = sample_frame_times(parsed_ranges, self.duration, config.FRAME_FPS, config.FRAME_INSPECT_MAX)
        if not times:
            msg = "Error: no frames could be sampled from the given time ranges."
            yield {"type": "tool_error", "iteration": iteration, "call_id": call_id, "message": msg}
            return msg
        paths = store.extract_frames(self.vid, times)
        frames = []
        for t, path in zip(times, paths):
            if path is not None:
                frames.append({
                    "t": t,
                    "hms": fmt_hms(t, decimals=True),
                    "url": f"/api/frame/{self.vid}.jpg?t={t}",
                })
        if not frames:
            msg = "Error: could not decode frames from the video at the given time ranges."
            yield {"type": "tool_error", "iteration": iteration, "call_id": call_id, "message": msg}
            return msg
        ranges_info = [
            {
                "start": round(s, 2),
                "end": round(e, 2),
                "hms_start": fmt_hms(s),
                "hms_end": fmt_hms(e),
            }
            for s, e in parsed_ranges
        ]
        yield {
            "type": "tool_frames",
            "iteration": iteration,
            "call_id": call_id,
            "frames": frames,
            "ranges": ranges_info,
            "max_frames": config.FRAME_INSPECT_MAX,
            "fps": config.FRAME_FPS,
        }
        yield {
            "type": "tool_phase",
            "iteration": iteration,
            "call_id": call_id,
            "phase": "vlm",
            "label": f"VLM quan sát {len(frames)} khung hình và trả lời câu hỏi",
        }
        yield {
            "type": "tool_llm_start",
            "iteration": iteration,
            "call_id": call_id,
            "tool": "frame_inspect_tool",
            "model": config.VLM_MODEL,
            "label": f"VLM xem {len(frames)} khung hình",
            "frame_count": len(frames),
        }
        content_parts: list[dict] = [
            {"type": "text", "text": FRAME_INSPECT_PROMPT.replace("__QUESTION__", question)}
        ]
        for frame in frames:
            fp = store.frame_file(self.vid, frame["t"])
            if fp.exists():
                b64 = base64.b64encode(fp.read_bytes()).decode("ascii")
                content_parts.append({
                    "type": "image_url",
                    "image_url": {"url": "data:image/jpeg;base64," + b64},
                })
        messages = [
            {"role": "system", "content": "You are a helpful assistant to answer questions."},
            {"role": "user", "content": content_parts},
        ]
        out_parts: list[str] = []
        usage: dict = {}
        llm_elapsed_ms = 0
        try:
            for ev in llm.stream_chat(messages, model=config.VLM_MODEL, max_tokens=512, temperature=0.0):
                if ev["type"] == "delta":
                    out_parts.append(ev["text"])
                    yield {"type": "tool_delta", "iteration": iteration, "call_id": call_id, "delta": ev["text"]}
                elif ev["type"] == "usage":
                    usage = ev["usage"] or usage
                elif ev["type"] == "done":
                    usage = ev.get("usage") or usage
                    llm_elapsed_ms = round(ev.get("elapsed", 0) * 1000)
        except Exception as exc:
            msg = f"Error: frame inspect VLM call failed: {exc}"
            yield {"type": "tool_error", "iteration": iteration, "call_id": call_id, "message": msg}
            return msg
        content = "".join(out_parts).strip()
        self._add_usage(usage, fallback_chars=len(content))
        completion_tokens = int(usage.get("completion_tokens") or max(1, len(content) // 4))
        yield {
            "type": "tool_llm_done",
            "iteration": iteration,
            "call_id": call_id,
            "tool": "frame_inspect_tool",
            "content": content,
            "elapsed_ms": llm_elapsed_ms,
            "completion_tokens": completion_tokens,
            "frame_count": len(frames),
        }
        return content or "Error: VLM returned an empty response."

    # ------------------------------------------------------------------ main loop
    def run(self, question: str) -> Generator[dict, None, None]:
        started = time.time()
        question = (question or "").strip()
        yield {
            "type": "run_start",
            "video": self.vid,
            "model": config.LLM_MODEL,
            "vlm_model": config.VLM_MODEL,
            "embed_model": config.EMBED_MODEL,
            "question": question,
            "max_iterations": self.max_iterations,
            "video_length_hms": fmt_hms(self.duration),
            "limits": config.config_payload()["limits"],
            "paper_limits": config.config_payload()["paper_limits"],
        }
        if not question:
            yield {"type": "error", "message": "Câu hỏi đang trống."}
            yield {"type": "run_done", "metrics": self._metrics(started, 0, aborted=True)}
            return

        msgs: list[dict] = [
            {"role": "system", "content": SYSTEM_PROMPT},
            {
                "role": "user",
                "content": USER_TEMPLATE
                .replace("__VIDEO_LENGTH__", fmt_hms(self.duration))
                .replace("__QUESTION__", question),
            },
        ]
        last_content = ""
        iterations_done = 0

        for it in range(1, self.max_iterations + 1):
            if it == self.max_iterations:
                msgs.append({
                    "role": "user",
                    "content": "Please call the `finish` function to finish the task.",
                })
            yield {"type": "iteration_start", "iteration": it}
            iterations_done = it
            thought = ""
            usage: dict = {}
            done_msg: dict | None = None
            llm_elapsed = 0.0
            try:
                for ev in llm.stream_chat(
                    msgs,
                    model=config.LLM_MODEL,
                    tools=TOOL_SCHEMAS,
                    tool_choice="auto",
                    max_tokens=1400,
                    temperature=0.0,
                ):
                    if ev["type"] in ("delta", "reasoning"):
                        text = ev["text"]
                        thought += text
                        yield {"type": "thought_delta", "iteration": it, "delta": text}
                    elif ev["type"] == "usage":
                        usage = ev["usage"] or usage
                    elif ev["type"] == "done":
                        done_msg = ev["message"]
                        usage = ev.get("usage") or usage
                        llm_elapsed = float(ev.get("elapsed", time.time() - started))
            except Exception as exc:
                yield {"type": "error", "message": f"Lỗi gọi orchestrator LLM: {exc}"}
                yield {"type": "run_done", "metrics": self._metrics(started, it, aborted=True)}
                return

            if done_msg is None:
                yield {"type": "error", "message": "LLM không trả về phản hồi."}
                yield {"type": "run_done", "metrics": self._metrics(started, it, aborted=True)}
                return
            if not thought and done_msg.get("content"):
                thought = str(done_msg.get("content"))
            tool_calls = done_msg.get("tool_calls") or []
            self._add_usage(
                usage,
                fallback_chars=len(thought) + sum(
                    len(str((tc.get("function") or {}).get("arguments") or "")) for tc in tool_calls
                ),
            )
            yield {
                "type": "thought_done",
                "iteration": it,
                "content": thought.strip(),
                "elapsed_ms": round(llm_elapsed * 1000),
                "completion_tokens": int(usage.get("completion_tokens") or max(1, len(thought) // 4)),
            }

            assistant_msg: dict[str, Any] = {"role": "assistant", "content": done_msg.get("content")}
            if tool_calls:
                assistant_msg["tool_calls"] = tool_calls
            msgs.append(assistant_msg)
            content_text = (done_msg.get("content") or "").strip()
            if content_text:
                last_content = content_text

            if not tool_calls:
                if content_text and it >= self.max_iterations:
                    yield {"type": "final_answer", "answer": content_text, "iteration": it, "via": "assistant_content"}
                    yield {"type": "run_done", "metrics": self._metrics(started, it)}
                    return
                if content_text:
                    msgs.append({
                        "role": "user",
                        "content": "If you have enough evidence, call the `finish` function now with your final answer. Otherwise continue with a tool call.",
                    })
                else:
                    msgs.append({
                        "role": "user",
                        "content": "Please continue: call a tool or call `finish` with your final answer.",
                    })
                continue

            for call_idx, tc in enumerate(tool_calls):
                call_id = str(tc.get("id") or f"call_{it}_{call_idx}")
                fn = tc.get("function") or {}
                raw_name = str(fn.get("name") or "")
                name = raw_name.split(".")[-1].strip()
                raw_args = fn.get("arguments") or "{}"
                args = self._parse_args(raw_args)
                self.tool_calls_count += 1
                if name and name not in self.tools_used:
                    self.tools_used.append(name)

                if name == "finish":
                    answer = ""
                    if isinstance(args, dict):
                        answer = str(args.get("answer") or args.get("final_answer") or "").strip()
                    yield {
                        "type": "tool_call",
                        "iteration": it,
                        "call_id": call_id,
                        "name": "finish",
                        "args": {"answer": answer},
                        "description": TOOL_DESCRIPTIONS["finish"],
                        "raw_arguments": raw_args,
                    }
                    yield {"type": "final_answer", "answer": answer, "iteration": it, "via": "finish"}
                    yield {"type": "run_done", "metrics": self._metrics(started, it)}
                    return

                # unknown / malformed tool calls are fed back to the model as observations
                if args is None:
                    public_name = name or "unknown_tool"
                    yield {
                        "type": "tool_call", "iteration": it, "call_id": call_id,
                        "name": public_name, "args": {},
                        "description": TOOL_DESCRIPTIONS.get(name, "Tool không xác định"),
                        "raw_arguments": raw_args,
                    }
                    msg = (
                        f"Error: could not parse arguments as JSON. Please call `{public_name}` again with "
                        "valid JSON arguments."
                    )
                    yield {"type": "tool_error", "iteration": it, "call_id": call_id, "message": msg}
                    yield {
                        "type": "observation", "iteration": it, "call_id": call_id, "name": public_name,
                        "content": msg, "chars": len(msg), "elapsed_ms": 0,
                    }
                    msgs.append({"tool_call_id": call_id, "role": "tool", "name": public_name, "content": msg})
                    continue

                if name not in self._impls:
                    public_name = name or "unknown_tool"
                    yield {
                        "type": "tool_call", "iteration": it, "call_id": call_id,
                        "name": public_name, "args": args,
                        "description": TOOL_DESCRIPTIONS.get(name, "Tool không xác định"),
                        "raw_arguments": raw_args,
                    }
                    msg = (
                        f"Invalid function name: {name!r}. Available tools: global_browse_tool, "
                        "clip_search_tool, frame_inspect_tool, finish."
                    )
                    yield {"type": "tool_error", "iteration": it, "call_id": call_id, "message": msg}
                    yield {
                        "type": "observation", "iteration": it, "call_id": call_id, "name": public_name,
                        "content": msg, "chars": len(msg), "elapsed_ms": 0,
                    }
                    msgs.append({"tool_call_id": call_id, "role": "tool", "name": public_name, "content": msg})
                    continue

                yield {
                    "type": "tool_call",
                    "iteration": it,
                    "call_id": call_id,
                    "name": name,
                    "args": args,
                    "description": TOOL_DESCRIPTIONS.get(name, ""),
                    "raw_arguments": raw_args,
                }
                tool_started = time.time()
                try:
                    result_text = yield from self._impls[name](it, call_id, args)
                except Exception as exc:  # keep the loop alive
                    result_text = f"Error: tool {name} failed: {exc}"
                    yield {"type": "tool_error", "iteration": it, "call_id": call_id, "message": result_text}
                elapsed_ms = round((time.time() - tool_started) * 1000)
                msgs.append({"tool_call_id": call_id, "role": "tool", "name": name, "content": result_text})
                yield {
                    "type": "observation",
                    "iteration": it,
                    "call_id": call_id,
                    "name": name,
                    "content": result_text,
                    "chars": len(result_text),
                    "elapsed_ms": elapsed_ms,
                }

        # fallback: loop exhausted without finish
        if last_content:
            yield {"type": "final_answer", "answer": last_content, "iteration": iterations_done, "via": "assistant_content"}
        else:
            yield {"type": "error", "message": "Agent đã dùng hết số vòng cho phép mà chưa gọi `finish`."}
        yield {"type": "run_done", "metrics": self._metrics(started, iterations_done)}
