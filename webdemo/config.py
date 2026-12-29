"""Configuration for the DVD Realtime Lab web demo.

Reads credentials / endpoint from ``.env`` at the repository root (or from real
environment variables, which always win). All data paths are relative to the
repository unless ``DVD_DATA_DIR`` is set.
"""
from __future__ import annotations

import math
import os
import re
from pathlib import Path

WEB_DIR = Path(__file__).resolve().parent          # <repo>/webdemo
REPO_DIR = WEB_DIR.parent                          # <repo>


def _load_dotenv(path: Path) -> None:
    if not path.exists():
        return
    try:
        text = path.read_text(encoding="utf-8")
    except UnicodeDecodeError:
        text = path.read_text(encoding="utf-8", errors="replace")
    for line in text.splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        os.environ.setdefault(key.strip(), value.strip().strip('"').strip("'"))


for _dotenv in (REPO_DIR / ".env", Path.cwd() / ".env"):
    _load_dotenv(_dotenv)


def _env(*names: str, default: str | None = None) -> str | None:
    for name in names:
        value = os.environ.get(name)
        if value:
            return value
    return default


def _default_data_dir() -> Path:
    explicit = _env("DVD_DATA_DIR")
    if explicit:
        p = Path(explicit).expanduser()
        return p if p.is_absolute() else (REPO_DIR / p).resolve()
    return REPO_DIR / "data_dir"


DATA_DIR = _default_data_dir()
VIDEOS_DIR = DATA_DIR / "videos"
USER_VIDEOS_DIR = DATA_DIR / "web_videos"   # imported YouTube videos (each in its own folder)
CAPTION_ZIP = DATA_DIR / "captions_db" / "LVBench_4.1.zip"


def _default_meta_path() -> Path:
    for p in (DATA_DIR / "data" / "video_info.meta.jsonl", REPO_DIR / "data" / "video_info.meta.jsonl"):
        if p.exists():
            return p
    return REPO_DIR / "data" / "video_info.meta.jsonl"


META_PATH = _default_meta_path()

CACHE_DIR = Path(_env("DVD_WEB_CACHE", default=str(WEB_DIR / ".cache")))
FRAMES_CACHE = CACHE_DIR / "frames"
CLIPS_CACHE = CACHE_DIR / "clips"
EMB_CACHE = CACHE_DIR / "emb"
DB_CACHE = CACHE_DIR / "db"
ATLAS_CACHE = CACHE_DIR / "atlas"

API_KEY = _env("DVD_API_KEY", "OPENAI_API_KEY", default="")
BASE_URL = (_env("DVD_BASE_URL", "OPENAI_BASE_URL", default="https://api.openai.com/v1") or "").rstrip("/")
LLM_MODEL = _env("DVD_LLM_MODEL", "OPENAI_MODEL_ID", default="gpt-4o-mini") or "gpt-4o-mini"
VLM_MODEL = _env("DVD_VLM_MODEL", default=LLM_MODEL) or LLM_MODEL
EMBED_MODEL = _env("DVD_EMBED_MODEL", default="text-embedding-3-small") or "text-embedding-3-small"

TIMEOUT = 600
CLIP_SECS = 5            # LVBench 4.1 captions are 5-second clips
FRAME_FPS = 2            # DVD decodes frames at 2 fps

# Demo-tuned budgets (original paper values in comments)
MAX_ITERATIONS = int(_env("DVD_WEB_MAX_ITER", default="6") or 6)
CLIP_SEARCH_TOPK = int(_env("DVD_WEB_CLIP_TOPK", default="16") or 16)        # DVD default 16
GLOBAL_BROWSE_FRAMES = int(_env("DVD_WEB_BROWSE_FRAMES", default="16") or 16)  # paper: up to 250 frames
FRAME_INSPECT_MAX = int(_env("DVD_WEB_FRAME_MAX", default="16") or 16)       # paper 50

# YouTube import pipeline (new videos get VLM captions for ALL clips)
YOUTUBE_MAX_DURATION = int(_env("DVD_WEB_YT_MAX_DURATION", default=str(4 * 3600)) or (4 * 3600))
NEW_MAX_CLIPS = int(_env("DVD_WEB_NEW_MAX_CLIPS", default="120") or 120)
NEW_FRAMES_PER_CLIP = int(_env("DVD_WEB_NEW_FRAMES_PER_CLIP", default="8") or 8)
NEW_CAPTION_WORKERS = int(_env("DVD_WEB_NEW_CAPTION_WORKERS", default="4") or 4)
NEW_FRAME_MAX_WIDTH = int(_env("DVD_WEB_NEW_FRAME_WIDTH", default="512") or 512)


def choose_clip_secs(duration: float) -> int:
    """Pick a clip length so a long video stays within NEW_MAX_CLIPS VLM calls."""
    duration = max(1.0, float(duration))
    for step in (5, 10, 15, 20, 30, 45, 60, 90, 120, 180, 300):
        if math.ceil(duration / step) <= NEW_MAX_CLIPS:
            return step
    return int(math.ceil(duration / max(1, NEW_MAX_CLIPS) / 60.0) * 60)


def embed_prefixes(model: str | None = None) -> tuple[str, str]:
    """(query_prefix, document_prefix) expected by the embedding model."""
    name = (model or EMBED_MODEL).lower()
    if "e5" in name:
        return "query: ", "passage: "
    if "nomic" in name:
        return "search_query: ", "search_document: "
    return "", ""


def embed_tag(model: str | None = None) -> str:
    name = (model or EMBED_MODEL).lower()
    if "nomic" in name:
        return "nomic"
    if "e5" in name:
        return "e5"
    return re.sub(r"[^a-z0-9]+", "_", name).strip("_")[:24] or "embed"


def config_payload() -> dict:
    return {
        "llm_model": LLM_MODEL,
        "vlm_model": VLM_MODEL,
        "embed_model": EMBED_MODEL,
        "base_url": BASE_URL,
        "limits": {
            "max_iterations": MAX_ITERATIONS,
            "clip_search_topk": CLIP_SEARCH_TOPK,
            "global_browse_frames": GLOBAL_BROWSE_FRAMES,
            "frame_inspect_max_frames": FRAME_INSPECT_MAX,
            "clip_secs": CLIP_SECS,
            "frame_fps": FRAME_FPS,
        },
        "paper_limits": {
            "global_browse_frames": 250,
            "frame_inspect_max_frames": 50,
        },
        "new_video": {
            "max_clips": NEW_MAX_CLIPS,
            "frames_per_clip": NEW_FRAMES_PER_CLIP,
            "caption_workers": NEW_CAPTION_WORKERS,
            "max_duration_secs": YOUTUBE_MAX_DURATION,
        },
    }
