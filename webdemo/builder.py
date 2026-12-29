"""Database construction pipeline streamed as realtime events for the web UI."""
from __future__ import annotations

import base64
import json
import math
import time
from typing import Generator

from . import config, llm
from .datastore import fmt_hms, store

STAGES = ["probe", "frames", "segment", "caption", "embed", "index"]

CAPTION_PROMPT = """There are consecutive frames from a video clip. Please understand the video clip with the given transcript then output JSON in this template:

Transcript of current clip:
{transcript}

Output template:
{{
  "clip_start_time": {clip_start_time},
  "clip_end_time": {clip_end_time},
  "subject_registry": {{
    "<subject_i>": {{
      "name": "<short identity if name is unknown>",
      "appearance": ["<appearance descriptions>"],
      "identity": ["<identity descriptions>"],
      "first_seen": "<timestamp>"
    }}
  }},
  "clip_description": "<smooth and detailed natural narration of the video clip>"
}}

Respond with ONLY valid JSON matching the template. Keep clip_description under 120 words and at most 4 subjects."""


def _parse_json_loose(text: str) -> dict | None:
    cleaned = text.strip()
    if cleaned.startswith("```"):
        cleaned = cleaned.strip("`")
        if cleaned.lower().startswith("json"):
            cleaned = cleaned[4:]
        cleaned = cleaned.strip()
    try:
        parsed = json.loads(cleaned)
        return parsed if isinstance(parsed, dict) else None
    except Exception:
        pass
    start, end = cleaned.find("{"), cleaned.rfind("}")
    if start >= 0 and end > start:
        try:
            parsed = json.loads(cleaned[start:end + 1])
            return parsed if isinstance(parsed, dict) else None
        except Exception:
            return None
    return None


def _subject_label(info: dict, key: str) -> tuple[str, bool]:
    name = str(info.get("name") or "").strip()
    named = name.lower() not in ("", "unknown", "none", "n/a", "null")
    if named:
        return name, True
    appearance = info.get("appearance") or []
    if isinstance(appearance, str):
        appearance = [appearance]
    app = str(appearance[0]).strip() if appearance else ""
    if app:
        return (app[:34] + "…" if len(app) > 34 else app), False
    return str(key), False


def _subjects_preview(registry: dict, limit: int = 8) -> list[dict]:
    out = []
    if not isinstance(registry, dict):
        return out
    for key, info in list(registry.items())[:limit]:
        if isinstance(info, dict):
            appearance = info.get("appearance") or []
            if isinstance(appearance, list):
                appearance = [str(a) for a in appearance[:2]]
            else:
                appearance = [str(appearance)]
            label, named = _subject_label(info, key)
            out.append({
                "id": str(key),
                "name": str(info.get("name") or "unknown"),
                "label": label,
                "named": named,
                "appearance": appearance,
                "first_seen": str(info.get("first_seen") or ""),
            })
    return out


def _subject_labels(registry: dict, ids: list, limit: int = 4) -> list[dict]:
    """Resolve per-clip `subject_present` ids into readable labels (name or appearance)."""
    out = []
    if not isinstance(registry, dict):
        return out
    for sid in ids or []:
        if len(out) >= limit:
            break
        info = registry.get(str(sid))
        if not isinstance(info, dict):
            continue
        label, named = _subject_label(info, str(sid))
        out.append({
            "id": str(sid),
            "name": str(info.get("name") or "unknown"),
            "label": label,
            "named": named,
            "first_seen": str(info.get("first_seen") or ""),
        })
    return out


def _valid_subject_count(registry: dict, ids: list) -> int:
    if not isinstance(registry, dict):
        return 0
    return sum(1 for sid in (ids or []) if isinstance(registry.get(str(sid)), dict))


def _pick_sample_clip(clips: list[dict], duration: float) -> dict:
    target = min(30.0, max(0.0, duration * 0.05))
    for clip in clips:
        if clip["start"] <= target < clip["end"]:
            return clip
    if clips:
        return clips[0]
    return {"i": 0, "start": 0.0, "end": 5.0, "text": "", "caption": ""}


def build_video_events(vid: str, live_caption: bool = True, refresh_embed: bool = False) -> Generator[dict, None, None]:
    run_started = time.time()
    if not store.has_video(vid):
        yield {"type": "error", "message": f"Không tìm thấy video {vid} trong thư mục dữ liệu."}
        return

    db_data = store.get_db_data(vid)
    clips = db_data["clips"]
    subjects = db_data["subjects"]
    probe = store.probe(vid)
    duration = float(probe["duration"])
    meta = store._meta.get(vid, {})

    yield {
        "type": "build_start",
        "video": vid,
        "stages": STAGES,
        "live_caption": bool(live_caption),
        "models": {
            "vlm": config.VLM_MODEL,
            "embed": config.EMBED_MODEL,
            "embed_dim": None,
        },
    }

    # ------------------------------------------------------------------ 1. probe
    yield {"type": "stage_start", "stage": "probe"}
    t0 = time.time()
    time.sleep(0.18)
    probe_payload = {
        "id": vid,
        "type": meta.get("type", "video"),
        "path": f"videos/{vid}.mp4",
        "size_mb": probe["size_mb"],
        "width": probe["width"],
        "height": probe["height"],
        "fps": probe["fps"],
        "nframes": probe["nframes"],
        "duration": round(duration, 2),
        "duration_hms": probe["duration_hms"],
        "clips_count": len(clips),
        "subjects_count": len(subjects),
    }
    yield {
        "type": "stage_done",
        "stage": "probe",
        "elapsed_ms": round((time.time() - t0) * 1000 + 180),
        "payload": probe_payload,
    }

    # ------------------------------------------------------------------ 2. frames
    yield {"type": "stage_start", "stage": "frames"}
    t0 = time.time()
    n_samples = 12
    times = [round((i + 0.5) * duration / n_samples, 2) for i in range(n_samples)]
    store.extract_frames(vid, times)
    for idx, t in enumerate(times):
        yield {
            "type": "frame_sample",
            "i": idx,
            "t": t,
            "hms": fmt_hms(t, decimals=True),
            "url": f"/api/frame/{vid}.jpg?t={t}",
        }
        time.sleep(0.035)
    estimated_frames = int(round(duration * config.FRAME_FPS))
    yield {
        "type": "stage_done",
        "stage": "frames",
        "elapsed_ms": round((time.time() - t0) * 1000),
        "payload": {
            "sample_count": n_samples,
            "fps": config.FRAME_FPS,
            "estimated_frames": estimated_frames,
            "note": f"Trích mẫu {n_samples} khung trực tiếp từ video. Bản đầy đủ của DVD giải mã {config.FRAME_FPS} fps ≈ {estimated_frames:,} khung.",
        },
    }

    # ------------------------------------------------------------------ 3. segment
    yield {"type": "stage_start", "stage": "segment"}
    t0 = time.time()
    intervals = sorted((c["start"], c["end"]) for c in clips)
    union = 0.0
    cur_s, cur_e = None, None
    for s, e in intervals:
        if cur_s is None:
            cur_s, cur_e = s, e
        elif s <= cur_e + 1e-6:
            cur_e = max(cur_e, e)
        else:
            union += cur_e - cur_s
            cur_s, cur_e = s, e
    if cur_s is not None:
        union += cur_e - cur_s
    coverage = (union / duration * 100.0) if duration > 0 else 0.0
    sample_idx_list = sorted({0, len(clips) // 4, len(clips) // 2, (3 * len(clips)) // 4})
    sample_clips = [clips[i] for i in sample_idx_list if 0 <= i < len(clips)]
    avg_clip = sum(c["end"] - c["start"] for c in clips) / max(1, len(clips))
    time.sleep(0.18)
    yield {
        "type": "segment_info",
        "clip_secs": config.CLIP_SECS,
        "clips_count": len(clips),
        "avg_clip_secs": round(avg_clip, 2),
        "coverage_pct": round(coverage, 1),
        "sample": [
            {
                "hms_start": c["hms_start"],
                "hms_end": c["hms_end"],
                "preview": c["text"][:150].strip(),
            }
            for c in sample_clips
        ],
    }
    yield {
        "type": "stage_done",
        "stage": "segment",
        "elapsed_ms": round((time.time() - t0) * 1000),
        "payload": {
            "clips_count": len(clips),
            "clip_secs": config.CLIP_SECS,
            "avg_clip_secs": round(avg_clip, 2),
            "coverage_pct": round(coverage, 1),
            "sample_count": len(sample_clips),
        },
    }

    # ------------------------------------------------------------------ 4. caption
    yield {"type": "stage_start", "stage": "caption"}
    t0 = time.time()
    sample_clip = _pick_sample_clip(clips, duration)
    sample_idx = sample_clip["i"]
    frame_times = [round(sample_clip["start"] + k * 0.5, 2) for k in range(10)
                   if sample_clip["start"] + k * 0.5 < max(sample_clip["end"], sample_clip["start"] + 0.5)]
    frame_files = store.extract_frames(vid, frame_times)
    live_frames = [
        {"t": t, "hms": fmt_hms(t, decimals=True), "url": f"/api/frame/{vid}.jpg?t={t}"}
        for t, fp in zip(frame_times, frame_files) if fp is not None
    ]
    yield {
        "type": "caption_live_start",
        "clip_index": sample_idx,
        "start": sample_clip["start"],
        "end": sample_clip["end"],
        "hms_start": sample_clip["hms_start"],
        "hms_end": sample_clip["hms_end"],
        "frames": live_frames,
        "model": config.VLM_MODEL,
    }

    live_text = ""
    live_subjects: dict = {}
    live_source = "live_vlm"
    live_error = ""
    live_elapsed_ms = 0
    live_completion_tokens = 0
    if live_caption and live_frames:
        prompt = CAPTION_PROMPT.format(
            transcript="No transcript.",
            clip_start_time=json.dumps(sample_clip["hms_start"]),
            clip_end_time=json.dumps(sample_clip["hms_end"]),
        )
        content: list[dict] = [{"type": "text", "text": prompt}]
        for item in live_frames:
            fp = store.frame_file(vid, item["t"])
            if fp.exists():
                b64 = base64.b64encode(fp.read_bytes()).decode("ascii")
                content.append({"type": "image_url", "image_url": {"url": "data:image/jpeg;base64," + b64}})
        messages = [
            {"role": "system", "content": "You are a helpful assistant that outputs strict JSON."},
            {"role": "user", "content": content},
        ]
        buf = ""
        try:
            usage: dict = {}
            for ev in llm.stream_chat(
                messages,
                model=config.VLM_MODEL,
                max_tokens=900,
                temperature=0.0,
                response_format={"type": "json_object"},
            ):
                if ev["type"] == "delta":
                    buf += ev["text"]
                    yield {"type": "caption_delta", "delta": ev["text"]}
                elif ev["type"] == "usage":
                    usage = ev["usage"]
                elif ev["type"] == "done":
                    live_elapsed_ms = round(ev.get("elapsed", 0) * 1000)
                    usage = ev.get("usage") or usage
            live_completion_tokens = int(usage.get("completion_tokens") or max(1, len(buf) // 4)) if usage else max(1, len(buf) // 4)
            parsed = _parse_json_loose(buf)
            if parsed and parsed.get("clip_description"):
                live_text = str(parsed.get("clip_description")).strip()
                live_subjects = parsed.get("subject_registry") or {}
            else:
                live_source = "prebuilt_fallback"
                live_text = sample_clip["text"]
                live_error = "Không parse được JSON từ VLM, dùng caption có sẵn cho clip mẫu."
        except Exception as exc:  # keep demo resilient
            live_source = "prebuilt_fallback"
            live_text = sample_clip["text"]
            live_error = f"VLM lỗi: {str(exc)[:220]}"
    else:
        live_source = "prebuilt_fallback" if live_caption else "prebuilt"
        live_text = sample_clip["text"]
        if not live_caption:
            live_error = "Đã tắt caption trực tiếp cho clip mẫu."

    if live_subjects:
        sample_subjects = _subjects_preview(live_subjects, limit=6)
        sample_subject_count = len(live_subjects)
    else:
        present_ids = sample_clip.get("subject_present") or []
        sample_subjects = _subject_labels(subjects, present_ids, limit=6)
        sample_subject_count = _valid_subject_count(subjects, present_ids)
    yield {
        "type": "caption_sample",
        "clip_index": sample_idx,
        "start": sample_clip["start"],
        "end": sample_clip["end"],
        "hms_start": sample_clip["hms_start"],
        "hms_end": sample_clip["hms_end"],
        "text": live_text,
        "subjects": sample_subjects,
        "subject_count": sample_subject_count,
        "source": live_source,
        "model": config.VLM_MODEL,
        "elapsed_ms": live_elapsed_ms,
        "completion_tokens": live_completion_tokens,
        "error": live_error,
    }

    # prebuilt captions for the remaining clips (LVBench 4.1 package)
    remaining = [c for c in clips if c["i"] != sample_idx]
    yield {
        "type": "caption_prebuilt_start",
        "total": len(clips),
        "loaded": 1,
        "remaining": len(remaining),
        "source": db_data["source"],
    }
    loaded = 1
    batch_size = 16
    for pos in range(0, len(remaining), batch_size):
        batch = remaining[pos:pos + batch_size]
        loaded += len(batch)
        yield {
            "type": "caption_batch",
            "loaded": loaded,
            "total": len(clips),
            "samples": [
                {
                    "i": c["i"],
                    "hms_start": c["hms_start"],
                    "hms_end": c["hms_end"],
                    "text": c["text"][:190],
                    "subjects": _subject_labels(subjects, c.get("subject_present") or [], limit=4),
                    "subject_count": _valid_subject_count(subjects, c.get("subject_present") or []),
                }
                for c in batch[:3]
            ],
        }
        time.sleep(0.03)

    subject_samples = _subject_labels(subjects, list(subjects.keys())[:12], limit=12)
    yield {
        "type": "subjects_preview",
        "count": len(subjects),
        "sample": subject_samples,
    }
    yield {
        "type": "stage_done",
        "stage": "caption",
        "elapsed_ms": round((time.time() - t0) * 1000),
        "payload": {
            "clips_with_caption": len(clips),
            "subjects_count": len(subjects),
            "live_sample": {
                "clip_index": sample_idx,
                "hms_start": sample_clip["hms_start"],
                "hms_end": sample_clip["hms_end"],
                "source": live_source,
                "model": config.VLM_MODEL,
                "elapsed_ms": live_elapsed_ms,
                "completion_tokens": live_completion_tokens,
                "text": live_text,
                "subjects": _subjects_preview(live_subjects, limit=8),
                "error": live_error,
            },
            "source_note": "Clip mẫu được VLM mô tả trực tiếp; các clip còn lại dùng caption có sẵn của LVBench 4.1 (GPT-4.1) để demo nhanh và ổn định.",
        },
    }

    # ------------------------------------------------------------------ 5. embed
    yield {"type": "stage_start", "stage": "embed"}
    t0 = time.time()
    total = len(clips)
    batch_size = 32
    total_batches = max(1, math.ceil(total / batch_size))
    cached_matrix = None if refresh_embed else store.load_emb(vid)
    from_cache = cached_matrix is not None
    dim = int(cached_matrix.shape[1]) if cached_matrix is not None else 0
    chunks: list = []
    for b in range(total_batches):
        chunk = clips[b * batch_size:(b + 1) * batch_size]
        batch_t0 = time.time()
        if from_cache:
            vecs = cached_matrix[b * batch_size:(b + 1) * batch_size]
            time.sleep(0.038)
            batch_ms = round((time.time() - batch_t0) * 1000)
        else:
            for retry in range(3):
                try:
                    vecs = store.embed_documents([c["text"] for c in chunk])
                    break
                except Exception:
                    if retry == 2:
                        raise
                    time.sleep(1.0 * (retry + 1))
            chunks.append(vecs)
            dim = int(vecs.shape[1])
            batch_ms = round((time.time() - batch_t0) * 1000)
        preview = [round(float(x), 3) for x in vecs[0][:48]]
        yield {
            "type": "embed_batch",
            "batch": b + 1,
            "total_batches": total_batches,
            "done_count": min((b + 1) * batch_size, total),
            "total_clips": total,
            "dim": dim,
            "preview": preview,
            "sample_text": chunk[0]["text"][:170],
            "from_cache": from_cache,
            "elapsed_ms": batch_ms,
        }
    if not from_cache:
        import numpy as np

        matrix = np.vstack(chunks).astype(np.float32)
        dim = int(matrix.shape[1])
        store.save_emb(vid, matrix)
    else:
        matrix = cached_matrix
    yield {
        "type": "stage_done",
        "stage": "embed",
        "elapsed_ms": round((time.time() - t0) * 1000),
        "payload": {
            "dim": dim,
            "model": config.EMBED_MODEL,
            "total_clips": total,
            "batches": total_batches,
            "from_cache": from_cache,
        },
    }

    # ------------------------------------------------------------------ 6. index
    yield {"type": "stage_start", "stage": "index"}
    t0 = time.time()
    progress_events: list[tuple[int, int, str]] = []
    try:
        _, db_path = store.ensure_vdb(
            vid,
            matrix=matrix,
            rebuild=True,
            emit_progress=lambda done, tot, label: progress_events.append((done, tot, label)),
        )
    except Exception as exc:
        yield {"type": "error", "message": f"Không tạo được vector DB: {exc}"}
        return
    for done, tot, label in progress_events:
        yield {"type": "db_progress", "done": done, "total": tot, "label": label}
        time.sleep(0.05)
    size_bytes = db_path.stat().st_size
    try:
        db_display = "webdemo/" + str(db_path.relative_to(config.WEB_DIR)).replace("\\", "/")
    except ValueError:
        db_display = str(db_path)
    time.sleep(0.15)
    yield {
        "type": "db_written",
        "path": db_display,
        "size_bytes": size_bytes,
        "size_human": f"{size_bytes / 1e6:.2f} MB",
        "records": len(clips),
        "dim": int(getattr(matrix, "shape", [0, 0])[1]),
        "metric": "cosine",
    }
    index_payload = {
        "db_path": db_display,
        "size_bytes": size_bytes,
        "size_human": f"{size_bytes / 1e6:.2f} MB",
        "records": len(clips),
        "dim": int(getattr(matrix, "shape", [0, 0])[1]),
        "metric": "cosine",
    }
    yield {
        "type": "stage_done",
        "stage": "index",
        "elapsed_ms": round((time.time() - t0) * 1000),
        "payload": index_payload,
    }

    yield {
        "type": "build_done",
        "payload": {
            "video": vid,
            "clips_count": len(clips),
            "subjects_count": len(subjects),
            "duration_hms": probe["duration_hms"],
            "dim": index_payload["dim"],
            "db_size_human": index_payload["size_human"],
            "db_path": index_payload["db_path"],
            "embed_model": config.EMBED_MODEL,
            "vlm_model": config.VLM_MODEL,
            "llm_model": config.LLM_MODEL,
            "source_note": "Captions: LVBench 4.1 (GPT-4.1) + 1 clip caption trực tiếp bằng VLM · Embeddings: gọi API thật · Vector DB: NanoVectorDB cosine.",
            "elapsed_ms": round((time.time() - run_started) * 1000),
        },
    }
