"""FastAPI server for the DVD Realtime Lab web demo.

Run from the DeepVideoDiscovery repo root:
    py -3.11 webdemo/server.py
or:
    py -3.11 -m uvicorn webdemo.server:app --port 8787
"""
from __future__ import annotations

import json
import sys
import time
import traceback
from pathlib import Path
from typing import Generator

if __package__ in (None, ""):  # allow `python webdemo/server.py` from the repo root
    sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
    __package__ = "webdemo"

from fastapi import FastAPI, HTTPException, Query
from fastapi.responses import FileResponse, JSONResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from . import builder, config, youtube_import
from .agent import DVDLiveAgent
from .datastore import fmt_hms, store

try:  # Windows consoles default to cp1252
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")
except Exception:
    pass

WEB_DIR = config.WEB_DIR
STATIC_DIR = WEB_DIR / "static"

app = FastAPI(title="DVD Realtime Lab", docs_url="/api/docs", redoc_url=None)


class BuildRequest(BaseModel):
    live_caption: bool = True
    refresh_embed: bool = False


class AskRequest(BaseModel):
    video: str
    question: str
    max_iterations: int | None = None


class YouTubeRequest(BaseModel):
    url: str


def _ndjson(events: Generator[dict, None, None]) -> Generator[str, None, None]:
    for event in events:
        try:
            yield json.dumps(event, ensure_ascii=False, default=_json_default) + "\n"
        except Exception as exc:  # never break the stream on serialization
            yield json.dumps({"type": "error", "message": f"serialize error: {exc}"}) + "\n"


def _json_default(obj):
    try:
        import numpy as np

        if isinstance(obj, np.generic):
            return obj.item()
        if isinstance(obj, np.ndarray):
            return obj.tolist()
    except Exception:
        pass
    return str(obj)


def _streaming_response(events: Generator[dict, None, None]) -> StreamingResponse:
    def wrapped() -> Generator[str, None, None]:
        started = time.time()
        try:
            for event in events:
                yield json.dumps(event, ensure_ascii=False, default=_json_default) + "\n"
        except GeneratorExit:  # client disconnected
            return
        except Exception as exc:
            traceback.print_exc()
            yield json.dumps(
                {"type": "error", "message": f"{type(exc).__name__}: {exc}", "detail": traceback.format_exc()},
                ensure_ascii=False,
            ) + "\n"
        finally:
            print(f"[stream closed after {time.time() - started:.1f}s]")

    return StreamingResponse(
        wrapped(),
        media_type="application/x-ndjson",
        headers={
            "Cache-Control": "no-cache",
            "X-Accel-Buffering": "no",
        },
    )


def _ensure_index_events(vid: str) -> Generator[dict, None, None]:
    """Make sure embeddings + vector DB exist before the agent starts."""
    clips = store.clips(vid)
    matrix = store.load_emb(vid)
    if matrix is None:
        import math

        batch_size = 32
        total_batches = max(1, math.ceil(len(clips) / batch_size))
        chunks = []
        t0 = time.time()
        for b in range(total_batches):
            chunk = clips[b * batch_size:(b + 1) * batch_size]
            yield {
                "type": "prep",
                "label": f"Chưa có embedding — đang tạo vector {b + 1}/{total_batches} (tự động)",
                "batch": b + 1,
                "total_batches": total_batches,
            }
            try:
                vecs = store.embed_documents([c["text"] for c in chunk])
            except Exception as exc:
                yield {"type": "error", "message": f"Không tạo được embedding: {exc}"}
                return
            chunks.append(vecs)
        import numpy as np

        matrix = np.vstack(chunks).astype(np.float32)
        store.save_emb(vid, matrix)
        yield {
            "type": "prep",
            "label": f"Đã tạo embedding {matrix.shape[1]} chiều trong {time.time() - t0:.1f}s",
        }
    try:
        yield {"type": "prep", "label": "Đang nạp chỉ mục NanoVectorDB…"}
        store.ensure_vdb(vid, matrix=matrix)
    except Exception as exc:
        yield {"type": "error", "message": f"Không nạp được vector DB: {exc}"}
        return


def _ask_events(vid: str, question: str, max_iterations: int | None) -> Generator[dict, None, None]:
    if not store.has_video(vid):
        yield {"type": "error", "message": f"Không tìm thấy video {vid}"}
        return
    yield from _ensure_index_events(vid)
    try:
        agent = DVDLiveAgent(vid, max_iterations)
    except Exception as exc:
        yield {"type": "error", "message": str(exc)}
        return
    yield from agent.run(question)


# --------------------------------------------------------------------------- #
# API
# --------------------------------------------------------------------------- #
@app.get("/api/health")
def health() -> dict:
    return {
        "ok": True,
        "videos": store.video_ids(),
        "config": config.config_payload(),
        "data_dir": str(config.DATA_DIR),
    }


@app.get("/api/videos")
def api_videos() -> dict:
    videos = []
    for vid in store.video_ids():
        try:
            videos.append(store.overview(vid))
        except Exception as exc:
            print(f"[overview error] {vid}: {exc}")
    return {"videos": videos, "config": config.config_payload()}


@app.get("/api/videos/{vid}/data")
def api_video_data(vid: str):
    if not store.has_video(vid):
        raise HTTPException(status_code=404, detail="Video không tồn tại")
    return JSONResponse(store.video_payload(vid), headers={"Cache-Control": "no-store"})


@app.post("/api/videos/{vid}/build")
def api_build(vid: str, payload: BuildRequest | None = None):
    if not store.has_video(vid):
        raise HTTPException(status_code=404, detail="Video không tồn tại")
    if store.is_user_video(vid):
        raise HTTPException(
            status_code=400,
            detail="Video YouTube đã có CSDL riêng. Dán lại link YouTube nếu bạn muốn tạo lại từ đầu.",
        )
    body = payload or BuildRequest()
    events = builder.build_video_events(
        vid,
        live_caption=body.live_caption,
        refresh_embed=body.refresh_embed,
    )
    return _streaming_response(events)


@app.post("/api/youtube/build")
def api_youtube_build(payload: YouTubeRequest):
    url = (payload.url or "").strip()
    if not url:
        raise HTTPException(status_code=400, detail="Link YouTube đang trống.")
    if len(url) > 1000:
        raise HTTPException(status_code=400, detail="Link quá dài.")
    events = youtube_import.build_youtube_events(url)
    return _streaming_response(events)


@app.post("/api/ask")
def api_ask(payload: AskRequest):
    question = (payload.question or "").strip()
    if not question:
        raise HTTPException(status_code=400, detail="Câu hỏi đang trống")
    if len(question) > 4000:
        raise HTTPException(status_code=400, detail="Câu hỏi quá dài")
    if not store.has_video(payload.video):
        raise HTTPException(status_code=404, detail="Video không tồn tại")
    events = _ask_events(payload.video, question, payload.max_iterations)
    return _streaming_response(events)


@app.get("/api/videos/{vid}/atlas")
def api_atlas(vid: str):
    if not store.has_video(vid):
        raise HTTPException(status_code=404, detail="Video không tồn tại")
    try:
        payload = store.get_atlas(vid)
    except RuntimeError as exc:
        raise HTTPException(status_code=409, detail=str(exc))
    except Exception as exc:
        traceback.print_exc()
        raise HTTPException(status_code=500, detail=f"Không tạo được bản đồ CSDL: {exc}")
    return JSONResponse(payload, headers={"Cache-Control": "no-store"})


@app.get("/api/video/{vid}")
def api_video_file(vid: str):
    if not store.has_video(vid):
        raise HTTPException(status_code=404, detail="Video không tồn tại")
    path = store.video_path(vid)
    return FileResponse(path, media_type="video/mp4", filename=path.name)


@app.get("/api/frame/{vid}.jpg")
def api_frame(vid: str, t: float = Query(0.0, ge=0.0)):
    if not store.has_video(vid):
        raise HTTPException(status_code=404, detail="Video không tồn tại")
    path = store.extract_frame(vid, t)
    if path is None or not path.exists():
        raise HTTPException(status_code=404, detail="Không trích được khung hình tại thời điểm này")
    return FileResponse(
        path,
        media_type="image/jpeg",
        headers={"Cache-Control": "public, max-age=86400"},
    )


# --------------------------------------------------------------------------- #
# Static frontend
# --------------------------------------------------------------------------- #
app.mount("/static", StaticFiles(directory=str(STATIC_DIR)), name="static")


@app.get("/")
def index():
    return FileResponse(STATIC_DIR / "index.html", headers={"Cache-Control": "no-cache"})


def main() -> None:
    import os

    import uvicorn

    host = os.environ.get("DVD_WEB_HOST", "127.0.0.1")
    port = int(os.environ.get("DVD_WEB_PORT", "8787"))
    print("=" * 70)
    print("  DVD Realtime Lab")
    print(f"  Local URL   : http://{host}:{port}")
    print(f"  Data dir    : {config.DATA_DIR}")
    print(f"  LLM model   : {config.LLM_MODEL}")
    print(f"  VLM model   : {config.VLM_MODEL}")
    print(f"  Embed model : {config.EMBED_MODEL}")
    print(f"  Videos      : {', '.join(store.video_ids())}")
    print("=" * 70)
    uvicorn.run(app, host=host, port=port, log_level="warning")


if __name__ == "__main__":
    main()
