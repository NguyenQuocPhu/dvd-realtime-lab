"""YouTube import pipeline for the DVD Realtime Lab demo.

Flow (streamed as NDJSON events):
  metadata (yt-dlp) → download 360p (yt-dlp + ffmpeg) → probe (OpenCV)
  → sample frames → clip plan (adaptive clip length, bounded number of clips)
  → VLM captions for ALL clips (parallel, ffmpeg frame extraction)
  → embeddings (API) → NanoVectorDB → build_done

Each imported video is stored under ``DATA_DIR/web_videos/yt_<youtube_id>/``
(video.mp4 + captions.json + meta.json) and becomes a normal library video that
can be queried by the DVD agent exactly like the LVBench videos.
"""
from __future__ import annotations

import base64
import json
import math
import queue
import re
import shutil
import subprocess
import tempfile
import threading
import time
import urllib.parse
from concurrent.futures import FIRST_COMPLETED, ThreadPoolExecutor, wait
from pathlib import Path
from typing import Generator

import cv2
import numpy as np

from . import config, llm
from .builder import CAPTION_PROMPT, _parse_json_loose
from .datastore import fmt_hms, store

STAGES = ["probe", "frames", "segment", "caption", "embed", "index"]
_ANSI_RE = re.compile(r"\x1b\[[0-9;]*m")


# --------------------------------------------------------------------------- #
# URL / yt-dlp helpers
# --------------------------------------------------------------------------- #
def normalize_url(raw: str) -> str:
    url = (raw or "").strip()
    if url and not re.match(r"^https?://", url, re.I):
        url = "https://" + url
    return url


def is_youtube_url(url: str) -> bool:
    try:
        parsed = urllib.parse.urlparse(url)
    except Exception:
        return False
    if parsed.scheme not in ("http", "https"):
        return False
    host = (parsed.hostname or "").lower()
    return host == "youtu.be" or host.endswith("youtube.com")


def make_user_vid(yt_id: str) -> str:
    safe = re.sub(r"[^A-Za-z0-9_-]", "_", str(yt_id or "").strip())[:40]
    return "yt_" + (safe or "video")


def friendly_error(exc: Exception | str) -> str:
    msg = _ANSI_RE.sub("", str(exc))
    low = msg.lower()
    if "video unavailable" in low or "not available" in low:
        return "Video không khả dụng hoặc đã bị xoá."
    if "private video" in low:
        return "Video ở chế độ riêng tư."
    if "age" in low and ("restrict" in low or "confirm" in low):
        return "Video bị giới hạn độ tuổi."
    if "sign in" in low or "bot" in low or "confirm you" in low:
        return "YouTube yêu cầu xác minh (đăng nhập/bot check). Thử lại sau hoặc dùng link khác."
    if "live" in low and ("stream" in low or "upcoming" in low or "premiere" in low):
        return "Không hỗ trợ livestream hoặc video đang/sắp phát trực tiếp."
    if "timed out" in low or "timeout" in low:
        return "Kết nối tới YouTube quá thời gian chờ."
    if "403" in low or "forbidden" in low:
        return "YouTube tạm chặn tải video (HTTP 403 Forbidden). Thử lại sau ít phút hoặc dùng link video khác."
    if "429" in low or "too many requests" in low:
        return "YouTube đang giới hạn tần suất tải (HTTP 429). Thử lại sau ít phút."
    if "unsupported url" in low:
        return "Link không phải video YouTube hợp lệ."
    return msg[:280]


def _extract_info(url: str) -> dict:
    import yt_dlp

    opts = {
        "quiet": True,
        "no_warnings": True,
        "noprogress": True,
        "skip_download": True,
        "noplaylist": True,
        "socket_timeout": 30,
        "retries": 2,
        "no_color": True,
    }
    with yt_dlp.YoutubeDL(opts) as ydl:
        info = ydl.extract_info(url, download=False)
    if isinstance(info, dict) and info.get("_type") == "playlist":
        entries = info.get("entries") or []
        info = entries[0] if entries else info
    return info or {}


def _yt_download_base_opts() -> dict:
    """Enable a JS runtime (if available) so yt-dlp can solve YouTube's JS challenges."""
    opts: dict = {}
    if shutil.which("node"):
        opts["js_runtimes"] = {"node": {}}
        opts["remote_components"] = ["ejs:github"]
    return opts


def _download_with_progress(url: str, vdir: Path, ctx: dict) -> Generator[dict, None, None]:
    import yt_dlp

    h264_sel = (
        "bestvideo[height<=360][vcodec^=avc1][ext=mp4]+bestaudio[ext=m4a]/"
        "best[height<=360][vcodec^=avc1][ext=mp4]/"
        "bestvideo[height<=360][vcodec^=avc1]+bestaudio/"
        "best[height<=360]/best"
    )
    format_sel = (
        "bestvideo[height<=360][ext=mp4]+bestaudio[ext=m4a]/"
        "best[height<=360][ext=mp4]/"
        "bestvideo[height<=360]+bestaudio/"
        "best[height<=360]/"
        "best[height<=480][ext=mp4]/best"
    )
    combined_sel = "best[height<=360][ext=mp4]/best[height<=360]/best"
    attempts = [
        ("H.264 360p", h264_sel, {}),
        ("MP4 360p", format_sel, {}),
        ("MP4 fallback", combined_sel, {}),
        ("web_safari", format_sel, {"extractor_args": {"youtube": {"player_client": ["web_safari"]}}}),
        ("android_vr", format_sel, {"extractor_args": {"youtube": {"player_client": ["android_vr"]}}}),
    ]
    base_extra = _yt_download_base_opts()
    last_error: Exception | None = None

    for attempt_idx, (label, fmt, extra) in enumerate(attempts):
        if attempt_idx:
            yield {
                "type": "import_status",
                "label": f"YouTube lỗi tải — thử lại cách {attempt_idx + 1}/{len(attempts)} ({label})…",
            }
            for stale in list(vdir.glob("source*")):
                try:
                    if stale.is_file():
                        stale.unlink()
                except OSError:
                    pass
            time.sleep(0.8)

        q: queue.Queue = queue.Queue()
        result: dict = {}

        def hook(d: dict, _q: queue.Queue = q) -> None:
            try:
                status = d.get("status")
                if status == "downloading":
                    _q.put(("progress", {
                        "downloaded_bytes": int(d.get("downloaded_bytes") or 0),
                        "total_bytes": int(d.get("total_bytes") or d.get("total_bytes_estimate") or 0),
                        "speed": float(d.get("speed") or 0.0),
                        "eta": d.get("eta"),
                    }))
                elif status == "finished":
                    _q.put(("finished", {}))
            except Exception:
                pass

        opts = {
            "quiet": True,
            "no_warnings": True,
            "noprogress": True,
            "noplaylist": True,
            "socket_timeout": 30,
            "retries": 3,
            "fragment_retries": 3,
            "format": fmt,
            "merge_output_format": "mp4",
            "outtmpl": str(vdir / "source.%(ext)s"),
            "progress_hooks": [hook],
            "overwrites": True,
            "no_color": True,
        }
        opts.update(base_extra)
        opts.update(extra)

        def worker(_opts: dict = opts, _q: queue.Queue = q, _result: dict = result) -> None:
            try:
                with yt_dlp.YoutubeDL(_opts) as ydl:
                    info = ydl.extract_info(url, download=True)
                if isinstance(info, dict) and info.get("_type") == "playlist":
                    entries = info.get("entries") or []
                    info = entries[0] if entries else info
                _result["info"] = info
                candidates = [
                    p for p in vdir.iterdir()
                    if p.is_file() and p.suffix.lower() in (".mp4", ".mkv", ".webm", ".mov", ".m4v")
                ]
                target = vdir / "source.mp4"
                if not target.exists() and candidates:
                    target = max(candidates, key=lambda p: p.stat().st_size)
                _result["path"] = target
            except Exception as exc:  # noqa: BLE001
                _result["error"] = exc
            finally:
                _q.put(("done", None))

        thread = threading.Thread(target=worker, daemon=True)
        thread.start()
        last_emit = 0.0
        while True:
            try:
                kind, data = q.get(timeout=0.35)
            except queue.Empty:
                if not thread.is_alive():
                    break
                continue
            if kind == "progress":
                now = time.time()
                if now - last_emit >= 0.3:
                    last_emit = now
                    dl = data["downloaded_bytes"]
                    total = data["total_bytes"]
                    pct = round(dl / total * 100.0, 1) if total else None
                    yield {
                        "type": "download_progress",
                        "pct": pct,
                        "downloaded_mb": round(dl / 1e6, 2),
                        "total_mb": round(total / 1e6, 2) if total else None,
                        "speed_mbps": round(data["speed"] / 1e6, 2),
                        "eta_s": data["eta"],
                    }
            elif kind == "done":
                break
        thread.join(timeout=2)

        if "error" not in result and result.get("info") and result.get("path"):
            ctx["info"] = result["info"]
            ctx["path"] = result["path"]
            path = Path(result["path"])
            yield {
                "type": "download_done",
                "bytes": path.stat().st_size if path.exists() else 0,
            }
            return

        err = result.get("error") or RuntimeError("Không nhận được tệp video sau khi tải.")
        last_error = err
        low = str(err).lower()
        if any(x in low for x in ("video unavailable", "private video", "sign in", "confirm you", "age")):
            raise err
        # otherwise retry with the next format/client strategy

    if last_error:
        raise last_error
    raise RuntimeError("Không nhận được tệp video sau khi tải.")


# --------------------------------------------------------------------------- #
# Clip plan + frame extraction
# --------------------------------------------------------------------------- #
def build_clip_plan(duration: float, clip_secs: int) -> list[dict]:
    clips: list[dict] = []
    t = 0.0
    idx = 0
    while t < duration - 1e-3:
        end = min(duration, t + clip_secs)
        if duration - t <= 0.75 and clips:
            clips[-1]["end"] = round(duration, 2)
            clips[-1]["hms_end"] = fmt_hms(duration)
            break
        clips.append({
            "i": idx,
            "start": round(t, 2),
            "end": round(end, 2),
            "hms_start": fmt_hms(t),
            "hms_end": fmt_hms(end),
        })
        t = end
        idx += 1
    return clips


def _fill_missing_frames_cv2(
    video_path: Path,
    plan: list[dict],
    groups: dict[int, list[Path]],
    k: int,
    tmp_dir: Path,
    max_width: int,
) -> dict[int, list[Path]]:
    missing = [c for c in plan if len(groups.get(c["i"], [])) < k]
    if missing:
        cap = cv2.VideoCapture(str(video_path))
        if not cap.isOpened():
            raise RuntimeError("Không mở được video để trích khung hình.")
        out_dir = tmp_dir / "cv2"
        out_dir.mkdir(parents=True, exist_ok=True)
        try:
            for clip in missing:
                lst = groups.setdefault(clip["i"], [])
                need = k - len(lst)
                dur = max(0.1, clip["end"] - clip["start"])
                for m in range(need):
                    t = clip["start"] + (m + 0.5) * dur / max(1, need)
                    cap.set(cv2.CAP_PROP_POS_MSEC, t * 1000.0)
                    ok, frame = cap.read()
                    if not ok or frame is None:
                        continue
                    h, w = frame.shape[:2]
                    if w > max_width:
                        nh = max(2, int(round(h * max_width / w)))
                        frame = cv2.resize(frame, (max_width, nh))
                    fp = out_dir / f"c_{clip['i']:04d}_{m:02d}.jpg"
                    cv2.imwrite(str(fp), frame, [cv2.IMWRITE_JPEG_QUALITY, 78])
                    lst.append(fp)
                if not lst:
                    cap.set(cv2.CAP_PROP_POS_MSEC, clip["start"] * 1000.0)
                    ok, frame = cap.read()
                    if ok and frame is not None:
                        h, w = frame.shape[:2]
                        if w > max_width:
                            nh = max(2, int(round(h * max_width / w)))
                            frame = cv2.resize(frame, (max_width, nh))
                        fp = out_dir / f"c_{clip['i']:04d}_fallback.jpg"
                        cv2.imwrite(str(fp), frame, [cv2.IMWRITE_JPEG_QUALITY, 78])
                        lst.append(fp)
        finally:
            cap.release()
    for c in plan:
        lst = groups.get(c["i"], [])
        if not lst:
            raise RuntimeError("Không trích được khung hình nào từ video đã tải.")
        while len(lst) < k:
            lst.append(lst[-1])
        if len(lst) > k:
            groups[c["i"]] = lst[:k]
    return groups


def extract_frames_for_plan(
    video_path: Path,
    plan: list[dict],
    clip_secs: int,
    k: int,
    tmp_dir: Path,
    max_width: int,
    probe: dict,
) -> dict[int, list[Path]]:
    """Extract k frames per clip. Uses ffmpeg (fast) with OpenCV fallback."""
    fps = k / float(clip_secs)
    groups: dict[int, list[Path]] = {c["i"]: [] for c in plan}
    ffmpeg = shutil.which("ffmpeg")
    if ffmpeg:
        out_dir = tmp_dir / "frames"
        out_dir.mkdir(parents=True, exist_ok=True)
        vf = f"fps={fps:.6f}"
        if int(probe.get("width") or 0) > max_width:
            vf += f",scale={max_width}:-2"
        cmd = [
            ffmpeg, "-y", "-loglevel", "error", "-i", str(video_path),
            "-vf", vf, "-q:v", "4", str(out_dir / "f_%06d.jpg"),
        ]
        try:
            res = subprocess.run(cmd, capture_output=True, timeout=1800)
            if res.returncode == 0:
                files = sorted(out_dir.glob("f_*.jpg"))
                for j, fp in enumerate(files):
                    t = j / fps
                    ci = min(int((t + 1e-6) // clip_secs), len(plan) - 1)
                    if len(groups[ci]) < k:
                        groups[ci].append(fp)
            else:
                print("[youtube] ffmpeg failed:", res.stderr.decode("utf-8", "replace")[:300])
        except Exception as exc:  # noqa: BLE001
            print("[youtube] ffmpeg exception:", exc)
    return _fill_missing_frames_cv2(video_path, plan, groups, k, tmp_dir, max_width)


# --------------------------------------------------------------------------- #
# Captioning
# --------------------------------------------------------------------------- #
def _caption_one_clip(vid: str, model: str, clip: dict, frame_files: list[Path]) -> dict:
    data_urls: list[str] = []
    for fp in frame_files:
        try:
            b64 = base64.b64encode(Path(fp).read_bytes()).decode("ascii")
            data_urls.append("data:image/jpeg;base64," + b64)
        except Exception:
            continue
    if not data_urls:
        return {
            "ok": False, "error": "no frames",
            "text": f"Không có khung hình cho đoạn {clip['hms_start']}–{clip['hms_end']}.",
            "registry": {}, "tokens": 0, "elapsed_ms": 0,
        }
    prompt = CAPTION_PROMPT.format(
        transcript="No transcript.",
        clip_start_time=json.dumps(clip["hms_start"]),
        clip_end_time=json.dumps(clip["hms_end"]),
    )
    content: list[dict] = [{"type": "text", "text": prompt}]
    content += [{"type": "image_url", "image_url": {"url": u}} for u in data_urls]
    messages = [
        {"role": "system", "content": "You are a helpful assistant that outputs strict JSON."},
        {"role": "user", "content": content},
    ]
    try:
        res = llm.complete_chat(
            messages,
            model=model,
            max_tokens=900,
            temperature=0.0,
            response_format={"type": "json_object"},
            max_retries=3,
        )
        raw = res.get("content") or ""
        parsed = _parse_json_loose(raw)
        desc = ""
        registry: dict = {}
        if isinstance(parsed, dict):
            desc = str(parsed.get("clip_description") or "").strip()
            reg = parsed.get("subject_registry")
            if isinstance(reg, dict):
                registry = reg
        if not desc:
            desc = re.sub(r"\s+", " ", raw).strip()[:900]
        if not desc:
            raise RuntimeError("VLM trả về nội dung rỗng")
        usage = res.get("usage") or {}
        return {
            "ok": True,
            "text": desc,
            "registry": registry,
            "tokens": int(usage.get("completion_tokens") or 0),
            "elapsed_ms": round(float(res.get("elapsed") or 0) * 1000),
        }
    except Exception as exc:  # noqa: BLE001
        return {
            "ok": False,
            "error": str(exc)[:200],
            "text": f"Không tạo được mô tả cho đoạn {clip['hms_start']}–{clip['hms_end']} (VLM lỗi).",
            "registry": {},
            "tokens": 0,
            "elapsed_ms": 0,
        }


def _subject_merge_key(info: dict) -> str:
    """Stable merge key for a per-clip VLM subject: name if named, else appearance."""
    name = str(info.get("name") or "").strip()
    if name and name.lower() not in ("unknown", "none", "n/a", "null"):
        return "name:" + name.lower()
    appearance = info.get("appearance") or []
    if isinstance(appearance, str):
        appearance = [appearance]
    app = str(appearance[0]).strip().lower() if appearance else ""
    if not app:
        identity = info.get("identity") or []
        if isinstance(identity, str):
            identity = [identity]
        app = str(identity[0]).strip().lower() if identity else ""
    return "unknown:" + (app[:70] or "object")


def _subject_short_label(info: dict) -> str:
    name = str(info.get("name") or "").strip()
    if name and name.lower() not in ("unknown", "none", "n/a", "null"):
        return name
    appearance = info.get("appearance") or []
    if isinstance(appearance, str):
        appearance = [appearance]
    app = str(appearance[0]).strip() if appearance else ""
    if app:
        return app[:48] + ("…" if len(app) > 48 else "")
    return "unknown"


def _merge_subjects(partials: list) -> dict:
    merged: dict[str, dict] = {}
    for reg in partials:
        if not isinstance(reg, dict):
            continue
        for _key, info in reg.items():
            if not isinstance(info, dict):
                continue
            merge_key = _subject_merge_key(info)
            name = str(info.get("name") or "").strip()
            if not name or name.lower() in ("unknown", "none", "n/a", "null"):
                name = "unknown"
            appearance = info.get("appearance") or []
            if isinstance(appearance, str):
                appearance = [appearance]
            identity = info.get("identity") or []
            if isinstance(identity, str):
                identity = [identity]
            entry = merged.get(merge_key)
            if entry is None:
                if len(merged) >= 80:
                    continue
                merged[merge_key] = {
                    "name": name[:80],
                    "appearance": [str(a)[:160] for a in appearance[:3]],
                    "identity": [str(i)[:160] for i in identity[:2]],
                    "first_seen": str(info.get("first_seen") or ""),
                }
            else:
                for a in appearance[:2]:
                    a = str(a)[:160]
                    if len(entry["appearance"]) < 4 and a not in entry["appearance"]:
                        entry["appearance"].append(a)
                for it in identity[:1]:
                    it = str(it)[:160]
                    if len(entry["identity"]) < 3 and it not in entry["identity"]:
                        entry["identity"].append(it)
                if not entry["first_seen"] and info.get("first_seen"):
                    entry["first_seen"] = str(info.get("first_seen"))
    return {f"subject_{idx}": value for idx, value in enumerate(merged.values(), start=1)}


def _subject_key_to_id(subjects: dict) -> dict[str, str]:
    out: dict[str, str] = {}
    for sid, info in (subjects or {}).items():
        if isinstance(info, dict):
            out[_subject_merge_key(info)] = str(sid)
    return out


def _clip_subject_present(registry: dict, key_to_id: dict[str, str]) -> list[str]:
    """Map a clip's VLM subject_registry entries to merged subject ids."""
    present: list[str] = []
    if not isinstance(registry, dict):
        return present
    for info in registry.values():
        if not isinstance(info, dict):
            continue
        sid = key_to_id.get(_subject_merge_key(info))
        if sid and sid not in present:
            present.append(sid)
    return present


# --------------------------------------------------------------------------- #
# Main streaming pipeline
# --------------------------------------------------------------------------- #
def build_youtube_events(raw_url: str) -> Generator[dict, None, None]:
    url = normalize_url(raw_url)
    started = time.time()
    if not is_youtube_url(url):
        yield {
            "type": "error",
            "message": "Link không hợp lệ. Hãy dán link YouTube dạng https://www.youtube.com/watch?v=… hoặc https://youtu.be/…",
        }
        return
    yield {
        "type": "build_start", "video": "", "mode": "youtube", "url": url, "stages": STAGES,
        "models": {"vlm": config.VLM_MODEL, "embed": config.EMBED_MODEL},
    }

    # ------------------------------------------------------------------ metadata
    try:
        info = _extract_info(url)
    except Exception as exc:  # noqa: BLE001
        yield {"type": "error", "message": f"Không đọc được thông tin video YouTube: {friendly_error(exc)}"}
        return
    yt_id = str(info.get("id") or "").strip()
    if not yt_id:
        yield {"type": "error", "message": "Không lấy được ID video từ link YouTube."}
        return
    live_status = str(info.get("live_status") or "")
    if info.get("is_live") or live_status in ("is_live", "is_upcoming"):
        yield {"type": "error", "message": "Không hỗ trợ livestream hoặc video đang/sắp phát trực tiếp."}
        return
    duration_est = float(info.get("duration") or 0)
    if duration_est <= 0:
        yield {"type": "error", "message": "Không xác định được thời lượng video (có thể là livestream hoặc link không hợp lệ)."}
        return
    if duration_est > config.YOUTUBE_MAX_DURATION:
        yield {
            "type": "error",
            "message": f"Video dài {fmt_hms(duration_est)}, vượt giới hạn demo {fmt_hms(config.YOUTUBE_MAX_DURATION)}. Hãy chọn video ngắn hơn.",
        }
        return
    vid = make_user_vid(yt_id)
    title = str(info.get("title") or "").strip() or yt_id
    uploader = str(info.get("uploader") or info.get("channel") or "").strip()

    if store.has_complete_user_video(vid):
        yield {
            "type": "already_exists", "video": vid, "title": title,
            "message": f"Video “{title}” đã có trong thư viện — đang mở video.",
        }
        return

    vdir = config.USER_VIDEOS_DIR / vid
    if vdir.exists():
        shutil.rmtree(vdir, ignore_errors=True)
    vdir.mkdir(parents=True, exist_ok=True)
    video_path = vdir / "video.mp4"
    meta_stub = {
        "id": vid, "youtube_id": yt_id, "title": title, "uploader": uploader,
        "type": "youtube", "origin": "youtube", "url": url,
    }
    store.register_user_video(vid, video_path, meta=meta_stub)
    yield {
        "type": "import_meta", "video": vid, "youtube_id": yt_id, "title": title,
        "uploader": uploader, "duration_est": round(duration_est, 1), "url": url,
    }

    # ------------------------------------------------------------------ 1. probe (download + metadata)
    yield {"type": "stage_start", "stage": "probe"}
    t0 = time.time()
    yield {
        "type": "download_start", "video": vid, "url": url, "title": title,
        "uploader": uploader, "duration_est": round(duration_est, 1),
    }
    ctx: dict = {}
    try:
        for ev in _download_with_progress(url, vdir, ctx):
            yield ev
    except Exception as exc:  # noqa: BLE001
        yield {"type": "error", "message": f"Không tải được video từ YouTube: {friendly_error(exc)}"}
        return
    src_path = ctx.get("path")
    if not src_path or not Path(src_path).exists():
        yield {"type": "error", "message": "Tải video xong nhưng không tìm thấy tệp media."}
        return
    try:
        if Path(src_path).resolve() != video_path.resolve():
            if video_path.exists():
                video_path.unlink()
            shutil.move(str(src_path), str(video_path))
        for p in vdir.iterdir():
            if p.is_file() and p.name != "video.mp4":
                try:
                    p.unlink()
                except OSError:
                    pass
    except Exception as exc:  # noqa: BLE001
        yield {"type": "error", "message": f"Không lưu được video đã tải: {exc}"}
        return

    try:
        probe = store.probe(vid)
    except Exception as exc:  # noqa: BLE001
        yield {"type": "error", "message": f"Không đọc được video đã tải: {exc}"}
        return
    duration = float(probe.get("duration") or 0) or duration_est
    clip_secs = config.choose_clip_secs(duration)
    plan = build_clip_plan(duration, clip_secs)
    total_clips = len(plan)
    source_note = (
        f"YouTube · {title}" + (f" · {uploader}" if uploader else "")
        + f" · tải bằng yt-dlp ({probe['width']}×{probe['height']}, {probe['size_mb']} MB)"
    )
    yield {
        "type": "stage_done", "stage": "probe",
        "elapsed_ms": round((time.time() - t0) * 1000),
        "payload": {
            "id": vid, "type": "youtube", "title": title,
            "size_mb": probe["size_mb"], "width": probe["width"], "height": probe["height"],
            "fps": probe["fps"], "duration": round(duration, 2), "duration_hms": fmt_hms(duration),
            "clips_count": total_clips, "subjects_count": None, "source_note": source_note,
        },
    }

    # ------------------------------------------------------------------ 2. frames
    yield {"type": "stage_start", "stage": "frames"}
    t0 = time.time()
    n_samples = 12
    times = [round((i + 0.5) * duration / n_samples, 2) for i in range(n_samples)]
    store.extract_frames(vid, times)
    for idx, t in enumerate(times):
        yield {
            "type": "frame_sample", "i": idx, "t": t, "hms": fmt_hms(t, decimals=True),
            "url": f"/api/frame/{vid}.jpg?t={t}",
        }
        time.sleep(0.03)
    yield {
        "type": "stage_done", "stage": "frames",
        "elapsed_ms": round((time.time() - t0) * 1000),
        "payload": {
            "sample_count": n_samples, "fps": config.FRAME_FPS,
            "estimated_frames": int(round(duration * config.FRAME_FPS)),
            "note": (
                f"Trích mẫu {n_samples} khung trực tiếp từ video YouTube. Video mới dùng clip "
                f"{clip_secs}s và {config.NEW_FRAMES_PER_CLIP} khung/clip để VLM mô tả."
            ),
        },
    }

    # ------------------------------------------------------------------ 3. segment
    yield {"type": "stage_start", "stage": "segment"}
    t0 = time.time()
    avg_clip = sum(c["end"] - c["start"] for c in plan) / max(1, total_clips)
    sample_idx = sorted({0, total_clips // 4, total_clips // 2, (3 * total_clips) // 4})
    sample = [
        {
            "hms_start": plan[i]["hms_start"], "hms_end": plan[i]["hms_end"],
            "preview": "VLM sẽ mô tả clip này ở bước 4.",
        }
        for i in sample_idx if 0 <= i < total_clips
    ]
    time.sleep(0.12)
    yield {
        "type": "segment_info", "clip_secs": clip_secs, "clips_count": total_clips,
        "avg_clip_secs": round(avg_clip, 2), "coverage_pct": 100.0, "sample": sample,
    }
    yield {
        "type": "stage_done", "stage": "segment",
        "elapsed_ms": round((time.time() - t0) * 1000),
        "payload": {
            "clips_count": total_clips, "clip_secs": clip_secs,
            "avg_clip_secs": round(avg_clip, 2), "coverage_pct": 100.0, "sample_count": len(sample),
        },
    }

    # ------------------------------------------------------------------ 4. caption (ALL clips)
    yield {"type": "stage_start", "stage": "caption"}
    t0 = time.time()
    k_frames = config.NEW_FRAMES_PER_CLIP
    workers = config.NEW_CAPTION_WORKERS
    yield {
        "type": "caption_plan", "mode": "youtube", "total": total_clips,
        "clip_secs": clip_secs, "frames_per_clip": k_frames, "workers": workers,
        "model": config.VLM_MODEL,
    }
    tmp_dir = Path(tempfile.mkdtemp(prefix=f"dvd_frames_{vid}_"))
    executor: ThreadPoolExecutor | None = None
    failed = 0
    subjects: dict = {}
    clips: list[dict] = []
    try:
        yield {
            "type": "caption_prep",
            "label": f"Đang trích {k_frames} khung hình cho mỗi clip ({total_clips} clip)…",
        }
        groups = extract_frames_for_plan(
            video_path, plan, clip_secs, k_frames, tmp_dir, config.NEW_FRAME_MAX_WIDTH, probe
        )
        yield {
            "type": "caption_prep",
            "label": f"Đang gọi VLM song song ({workers} luồng) để mô tả {total_clips} clip…",
        }
        executor = ThreadPoolExecutor(max_workers=workers)
        plan_iter = iter(plan)
        futures: dict = {}

        def submit_next() -> bool:
            try:
                clip = next(plan_iter)
            except StopIteration:
                return False
            fut = executor.submit(_caption_one_clip, vid, config.VLM_MODEL, clip, groups.get(clip["i"], []))
            futures[fut] = clip
            return True

        for _ in range(workers):
            if not submit_next():
                break
        results: list[dict | None] = [None] * total_clips
        done = 0
        while futures:
            done_set, _ = wait(list(futures.keys()), timeout=0.5, return_when=FIRST_COMPLETED)
            if not done_set:
                continue
            for fut in done_set:
                clip = futures.pop(fut)
                try:
                    res = fut.result()
                except Exception as exc:  # noqa: BLE001
                    res = {
                        "ok": False, "error": str(exc)[:200],
                        "text": f"Không tạo được mô tả cho đoạn {clip['hms_start']}–{clip['hms_end']}.",
                        "registry": {}, "tokens": 0, "elapsed_ms": 0,
                    }
                if not res.get("ok"):
                    failed += 1
                results[clip["i"]] = res
                done += 1
                preview_subjects: list[str] = []
                reg = res.get("registry") or {}
                if isinstance(reg, dict):
                    for _key, val in list(reg.items())[:4]:
                        if isinstance(val, dict):
                            nm = str(val.get("name") or "").strip()
                            if nm and nm.lower() not in ("unknown", "none", "n/a"):
                                preview_subjects.append(nm[:30])
                yield {
                    "type": "caption_progress", "done": done, "total": total_clips,
                    "clip_index": clip["i"], "hms_start": clip["hms_start"], "hms_end": clip["hms_end"],
                    "text": str(res.get("text") or "")[:240], "subjects": preview_subjects,
                    "failed": not res.get("ok"), "elapsed_ms": res.get("elapsed_ms", 0),
                    "done_ts": round(time.time() - t0, 2),
                }
                submit_next()

        if failed >= total_clips:
            yield {
                "type": "error",
                "message": "VLM không mô tả được clip nào — kiểm tra kết nối model rồi thử lại.",
            }
            return

        partial_regs: list = []
        clip_regs: list[dict] = []
        for clip in plan:
            res = results[clip["i"]] or {}
            desc = str(res.get("text") or "").strip() or "(không có mô tả)"
            reg = res.get("registry") or {}
            partial_regs.append(reg)
            clip_regs.append(reg if isinstance(reg, dict) else {})
            clips.append({
                "i": clip["i"], "start": clip["start"], "end": clip["end"],
                "hms_start": clip["hms_start"], "hms_end": clip["hms_end"],
                "caption": f"[From {clip['hms_start']} to {clip['hms_end']} seconds]\n{desc}",
                "text": desc,
                "subject_present": [],
            })
        subjects = _merge_subjects(partial_regs)
        key_to_id = _subject_key_to_id(subjects)
        for idx, reg in enumerate(clip_regs):
            clips[idx]["subject_present"] = _clip_subject_present(reg, key_to_id)
        source = f"YouTube · VLM captions ({config.VLM_MODEL})"
        db_data = {
            "video": vid, "video_length": round(duration, 2), "fps": config.FRAME_FPS,
            "clip_secs": clip_secs, "clips": clips, "subjects": subjects, "source": source,
        }
        meta = {
            **meta_stub, "duration": round(duration, 2), "width": probe["width"],
            "height": probe["height"], "fps": probe["fps"], "size_mb": probe["size_mb"],
            "clip_secs": clip_secs, "frames_per_clip": k_frames,
            "caption_model": config.VLM_MODEL, "failed_clips": failed, "created_at": time.time(),
        }
        store.save_user_video(vid, db_data, meta)
        subject_sample = [
            {
                "id": key,
                "name": str(val.get("name") or "unknown"),
                "label": _subject_short_label(val),
                "first_seen": str(val.get("first_seen") or ""),
            }
            for key, val in list(subjects.items())[:12] if isinstance(val, dict)
        ]
        yield {"type": "subjects_preview", "count": len(subjects), "sample": subject_sample}
        yield {
            "type": "stage_done", "stage": "caption",
            "elapsed_ms": round((time.time() - t0) * 1000),
            "payload": {
                "clips_with_caption": total_clips, "subjects_count": len(subjects),
                "failed_clips": failed, "mode": "youtube",
                "live_sample": {"source": "live_vlm", "model": config.VLM_MODEL},
                "source_note": f"VLM mô tả trực tiếp toàn bộ {total_clips} clip ({workers} luồng) · {source}",
            },
        }
    except Exception as exc:  # noqa: BLE001
        yield {"type": "error", "message": f"Lỗi bước caption: {exc}"}
        return
    finally:
        if executor is not None:
            executor.shutdown(wait=False, cancel_futures=True)
        shutil.rmtree(tmp_dir, ignore_errors=True)

    # ------------------------------------------------------------------ 5. embed
    yield {"type": "stage_start", "stage": "embed"}
    t0 = time.time()
    total = len(clips)
    batch_size = 32
    total_batches = max(1, math.ceil(total / batch_size))
    chunks: list[np.ndarray] = []
    dim = 0
    for b in range(total_batches):
        chunk = clips[b * batch_size:(b + 1) * batch_size]
        t_b = time.time()
        try:
            vecs = store.embed_documents([c["text"] for c in chunk])
        except Exception as exc:  # noqa: BLE001
            yield {"type": "error", "message": f"Lỗi embedding: {exc}"}
            return
        chunks.append(vecs)
        dim = int(vecs.shape[1])
        yield {
            "type": "embed_batch", "batch": b + 1, "total_batches": total_batches,
            "done_count": min((b + 1) * batch_size, total), "total_clips": total,
            "dim": dim, "preview": [round(float(x), 3) for x in vecs[0][:48]],
            "sample_text": chunk[0]["text"][:170], "from_cache": False,
            "elapsed_ms": round((time.time() - t_b) * 1000),
        }
    matrix = np.vstack(chunks).astype(np.float32)
    store.save_emb(vid, matrix)
    yield {
        "type": "stage_done", "stage": "embed",
        "elapsed_ms": round((time.time() - t0) * 1000),
        "payload": {
            "dim": dim, "model": config.EMBED_MODEL, "total_clips": total,
            "batches": total_batches, "from_cache": False,
        },
    }

    # ------------------------------------------------------------------ 6. index
    yield {"type": "stage_start", "stage": "index"}
    t0 = time.time()
    progress_events: list[tuple[int, int, str]] = []
    try:
        _, db_path = store.ensure_vdb(
            vid, matrix=matrix, rebuild=True,
            emit_progress=lambda d, t, l: progress_events.append((d, t, l)),
        )
    except Exception as exc:  # noqa: BLE001
        yield {"type": "error", "message": f"Không tạo được vector DB: {exc}"}
        return
    for d, t, label in progress_events:
        yield {"type": "db_progress", "done": d, "total": t, "label": label}
        time.sleep(0.04)
    size_bytes = db_path.stat().st_size
    try:
        db_display = "webdemo/" + str(db_path.relative_to(config.WEB_DIR)).replace("\\", "/")
    except ValueError:
        db_display = str(db_path)
    yield {
        "type": "db_written", "path": db_display, "size_bytes": size_bytes,
        "size_human": f"{size_bytes / 1e6:.2f} MB", "records": len(clips),
        "dim": dim, "metric": "cosine",
    }
    index_payload = {
        "db_path": db_display, "size_bytes": size_bytes,
        "size_human": f"{size_bytes / 1e6:.2f} MB", "records": len(clips),
        "dim": dim, "metric": "cosine",
    }
    yield {
        "type": "stage_done", "stage": "index",
        "elapsed_ms": round((time.time() - t0) * 1000),
        "payload": index_payload,
    }

    # ------------------------------------------------------------------ done
    yield {
        "type": "build_done",
        "payload": {
            "video": vid, "mode": "youtube", "origin": "youtube", "title": title,
            "uploader": uploader, "clips_count": len(clips), "subjects_count": len(subjects),
            "duration_hms": fmt_hms(duration), "dim": dim,
            "db_size_human": index_payload["size_human"], "db_path": index_payload["db_path"],
            "embed_model": config.EMBED_MODEL, "vlm_model": config.VLM_MODEL,
            "llm_model": config.LLM_MODEL, "clip_secs": clip_secs,
            "failed_clips": failed,
            "source_note": (
                f"YouTube · {title} — VLM mô tả trực tiếp {len(clips)} clip "
                f"(clip {clip_secs}s, {k_frames} khung/clip), embedding API thật, NanoVectorDB cosine."
            ),
            "elapsed_ms": round((time.time() - started) * 1000),
        },
    }
