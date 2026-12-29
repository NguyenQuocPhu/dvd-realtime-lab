"""Data layer for the DVD demo: LVBench captions, embeddings, NanoVectorDB, frames.

Reuses the exact artifacts produced by the DVD authors (captions + subject
registry stored in LVBench_4.1.zip) and the local 360p videos. Embeddings and
the NanoVectorDB index are built live (and cached on disk) so the web demo can
show the real database construction process.
"""
from __future__ import annotations

import json
import os
import re
import threading
import time
import zipfile
from pathlib import Path
from typing import Any

import cv2
import numpy as np
import requests
from nano_vectordb import NanoVectorDB

from . import config

_PREFIX_RE = re.compile(r"^\s*\[From [^\]]*\]\s*", re.S)


# --------------------------------------------------------------------------- #
# Time helpers
# --------------------------------------------------------------------------- #
def hms_to_secs(value: Any) -> float:
    if isinstance(value, (int, float)):
        return float(value)
    text = str(value or "").strip()
    if not text:
        return 0.0
    try:
        parts = [float(p) for p in text.split(":")]
    except ValueError:
        return 0.0
    secs = 0.0
    for p in parts:
        secs = secs * 60.0 + p
    return secs


def fmt_hms(secs: float, decimals: bool = False) -> str:
    secs = max(0.0, float(secs))
    whole = int(secs)
    h, rem = divmod(whole, 3600)
    m, s = divmod(rem, 60)
    if decimals and abs(secs - whole) > 1e-6:
        return f"{h:02d}:{m:02d}:{s:02d}.{int(round((secs - whole) * 10)) % 10}"
    return f"{h:02d}:{m:02d}:{s:02d}"


def _subject_display(info: dict, key: str) -> tuple[str, bool]:
    name = str(info.get("name") or "").strip()
    named = name.lower() not in ("", "unknown", "none", "n/a", "null")
    if named:
        return name, True
    appearance = info.get("appearance") or []
    if isinstance(appearance, str):
        appearance = [appearance]
    app = str(appearance[0]).strip() if appearance else ""
    if app:
        return (app[:48] + "…" if len(app) > 48 else app), False
    return str(key), False


# --------------------------------------------------------------------------- #
# Video store
# --------------------------------------------------------------------------- #
class VideoStore:
    def __init__(self) -> None:
        for folder in (config.FRAMES_CACHE, config.CLIPS_CACHE, config.EMB_CACHE, config.DB_CACHE, config.ATLAS_CACHE):
            folder.mkdir(parents=True, exist_ok=True)
        config.USER_VIDEOS_DIR.mkdir(parents=True, exist_ok=True)
        self._meta = self._load_meta()
        self._zip_names = self._list_zip_names()
        self._zip: zipfile.ZipFile | None = None
        self._zip_lock = threading.RLock()
        self._videos: dict[str, Path] = self._discover_videos()
        self._clips_lock = threading.RLock()
        self._db_data: dict[str, dict] = {}
        self._probe_cache: dict[str, dict] = {}
        self._vdb_cache: dict[str, NanoVectorDB] = {}
        self._vdb_lock = threading.RLock()
        self._user_lock = threading.RLock()
        self._user_videos: dict[str, dict] = {}   # vid -> {dir, video, captions, meta}
        self._refresh_user_videos()

    # ------------------------------------------------------------------ meta
    @staticmethod
    def _load_meta() -> dict[str, dict]:
        meta: dict[str, dict] = {}
        if not config.META_PATH.exists():
            return meta
        with open(config.META_PATH, encoding="utf-8") as fh:
            for line in fh:
                line = line.strip()
                if not line:
                    continue
                try:
                    row = json.loads(line)
                except json.JSONDecodeError:
                    continue
                qa_rows = []
                for qa in row.get("qa", []):
                    qa_rows.append({
                        "uid": str(qa.get("uid", "")),
                        "question": qa.get("question", ""),
                        "answer": (qa.get("answer") or "").strip(),
                        "qtypes": qa.get("question_type") or [],
                        "time_reference": qa.get("time_reference", ""),
                    })
                meta[row["key"]] = {
                    "type": row.get("type", "video"),
                    "video_info": row.get("video_info", {}),
                    "qa": qa_rows,
                }
        return meta

    def _list_zip_names(self) -> dict[str, str]:
        names: dict[str, str] = {}
        if not config.CAPTION_ZIP.exists():
            return names
        with zipfile.ZipFile(config.CAPTION_ZIP) as zf:
            for name in zf.namelist():
                if name.endswith(".json") and "/" in name:
                    vid = Path(name).stem
                    names[vid] = name
        return names

    def _discover_videos(self) -> dict[str, Path]:
        files: dict[str, Path] = {}
        if config.VIDEOS_DIR.exists():
            for path in config.VIDEOS_DIR.glob("*.mp4"):
                vid = path.stem
                if vid in self._zip_names:
                    files[vid] = path
        ordered: dict[str, Path] = {}
        for vid in self._meta.keys():
            if vid in files:
                ordered[vid] = files[vid]
        for vid in sorted(files):
            if vid not in ordered:
                ordered[vid] = files[vid]
        return ordered

    # ------------------------------------------------------------------ user-imported videos (YouTube)
    def _refresh_user_videos(self) -> None:
        root = config.USER_VIDEOS_DIR
        if not root.exists():
            return
        with self._user_lock:
            try:
                dirs = sorted(root.iterdir(), key=lambda p: p.name)
            except OSError:
                return
            for d in dirs:
                if not d.is_dir():
                    continue
                vid = d.name
                existing = self._user_videos.get(vid)
                if existing and existing.get("captions") and Path(existing["captions"]).exists():
                    continue
                caps = d / "captions.json"
                meta_p = d / "meta.json"
                video_p = d / "video.mp4"
                if not (caps.exists() and meta_p.exists() and video_p.exists()):
                    continue
                try:
                    meta = json.loads(meta_p.read_text(encoding="utf-8"))
                except Exception:
                    continue
                self._user_videos[vid] = {"dir": d, "video": video_p, "captions": caps, "meta": meta}
                self._videos[vid] = video_p
                m = self._meta.setdefault(vid, {"type": "youtube", "video_info": {}, "qa": []})
                m["type"] = "youtube"
                m["title"] = meta.get("title") or vid

    def register_user_video(self, vid: str, video_path: Path, meta: dict | None = None) -> None:
        """Register a provisional (still downloading/building) user video."""
        video_path = Path(video_path)
        with self._user_lock:
            entry = self._user_videos.get(vid, {})
            entry["dir"] = video_path.parent
            entry["video"] = video_path
            if meta is not None:
                entry["meta"] = meta
            entry.setdefault("meta", {})
            self._user_videos[vid] = entry
            self._videos[vid] = video_path
            m = self._meta.setdefault(vid, {"type": "youtube", "video_info": {}, "qa": []})
            m["type"] = "youtube"
            if meta and meta.get("title"):
                m["title"] = meta["title"]
            self._probe_cache.pop(vid, None)

    def save_user_video(self, vid: str, db_data: dict, meta: dict) -> None:
        """Persist captions.json + meta.json for a user-imported video."""
        with self._user_lock:
            entry = self._user_videos.get(vid)
            if not entry:
                raise RuntimeError("Video chưa được đăng ký để lưu CSDL.")
            folder = Path(entry["dir"])
            folder.mkdir(parents=True, exist_ok=True)
            caps = folder / "captions.json"
            meta_p = folder / "meta.json"
            tmp_c = caps.with_suffix(".tmp")
            tmp_c.write_text(json.dumps(db_data, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
            tmp_c.replace(caps)
            tmp_m = meta_p.with_suffix(".tmp")
            tmp_m.write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")
            tmp_m.replace(meta_p)
            entry["captions"] = caps
            entry["meta"] = meta
            self._user_videos[vid] = entry
            m = self._meta.setdefault(vid, {"type": "youtube", "video_info": {}, "qa": []})
            m["type"] = "youtube"
            m["title"] = meta.get("title") or vid
            self._db_data[vid] = db_data

    def is_user_video(self, vid: str) -> bool:
        self._refresh_user_videos()
        with self._user_lock:
            return vid in self._user_videos

    def user_entry(self, vid: str) -> dict | None:
        self._refresh_user_videos()
        with self._user_lock:
            return self._user_videos.get(vid)

    def user_meta(self, vid: str) -> dict:
        self._refresh_user_videos()
        with self._user_lock:
            entry = self._user_videos.get(vid)
            return dict(entry.get("meta") or {}) if entry else {}

    def has_complete_user_video(self, vid: str) -> bool:
        self._refresh_user_videos()
        with self._user_lock:
            entry = self._user_videos.get(vid)
            return bool(entry and entry.get("captions") and Path(entry["captions"]).exists() and entry.get("video") and Path(entry["video"]).exists())

    def video_ids(self) -> list[str]:
        self._refresh_user_videos()
        return list(self._videos.keys())

    def has_video(self, vid: str) -> bool:
        self._refresh_user_videos()
        return vid in self._videos

    def video_path(self, vid: str) -> Path:
        self._refresh_user_videos()
        return self._videos[vid]

    # ------------------------------------------------------------------ probe
    def probe(self, vid: str) -> dict:
        if vid in self._probe_cache:
            return self._probe_cache[vid]
        path = self.video_path(vid)
        cap = cv2.VideoCapture(str(path))
        try:
            fps = float(cap.get(cv2.CAP_PROP_FPS) or 0.0) or 25.0
            nframes = float(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0.0)
            width = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH) or 0)
            height = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT) or 0)
        finally:
            cap.release()
        duration = nframes / fps if fps > 0 and nframes > 0 else 0.0
        if duration <= 0:
            duration = self.get_db_data(vid)["video_length"]
        info = {
            "path": str(path),
            "size_bytes": path.stat().st_size,
            "size_mb": round(path.stat().st_size / 1e6, 2),
            "width": width,
            "height": height,
            "fps": round(fps, 3),
            "nframes": int(nframes),
            "duration": duration,
            "duration_hms": fmt_hms(duration),
        }
        self._probe_cache[vid] = info
        return info

    # ------------------------------------------------------------------ captions
    def get_db_data(self, vid: str) -> dict:
        """Lightweight per-video data: clips, subject registry, length."""
        self._refresh_user_videos()
        with self._clips_lock:
            if vid in self._db_data:
                return self._db_data[vid]
            if vid in self._user_videos:
                entry = self._user_videos[vid]
                caps = entry.get("captions")
                if not caps or not Path(caps).exists():
                    raise RuntimeError("CSDL của video này chưa được tạo xong.")
                data = json.loads(Path(caps).read_text(encoding="utf-8"))
                self._db_data[vid] = data
                return data
            cache_file = config.CLIPS_CACHE / f"{vid}.json"
            data: dict | None = None
            if cache_file.exists():
                try:
                    cached = json.loads(cache_file.read_text(encoding="utf-8"))
                    # schema 2 adds per-clip subject_present (from the LVBench 4.1 zip)
                    if cached.get("schema") == 2:
                        data = cached
                except Exception:
                    data = None
            if data is None:
                data = self._build_db_data_from_zip(vid)
                tmp = cache_file.with_suffix(".tmp")
                tmp.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
                tmp.replace(cache_file)
            self._db_data[vid] = data
            return data

    def _zip_handle(self) -> zipfile.ZipFile:
        if self._zip is None:
            self._zip = zipfile.ZipFile(config.CAPTION_ZIP)
        return self._zip

    def _build_db_data_from_zip(self, vid: str) -> dict:
        member = self._zip_names[vid]
        with self._zip_lock:
            raw = json.loads(self._zip_handle().read(member))
        add = raw.get("additional_data") or {}
        subjects = add.get("subject_registry") or {}
        clips_raw = raw.get("data") or []
        clips: list[dict] = []
        for item in clips_raw:
            caption = str(item.get("caption") or "")
            text = _PREFIX_RE.sub("", caption).strip()
            if not text:
                continue
            start = float(item.get("time_start_secs", 0.0))
            end = float(item.get("time_end_secs", start + config.CLIP_SECS))
            subject_present = item.get("subject_present") or []
            if not isinstance(subject_present, list):
                subject_present = []
            clips.append({
                "start": start,
                "end": end,
                "caption": caption,
                "text": text,
                "subject_present": [str(s) for s in subject_present],
            })
        clips.sort(key=lambda c: (c["start"], c["end"]))
        for idx, clip in enumerate(clips):
            clip["i"] = idx
            clip["hms_start"] = fmt_hms(clip["start"])
            clip["hms_end"] = fmt_hms(clip["end"])
        video_length = hms_to_secs(add.get("video_length"))
        if video_length <= 0 and clips:
            video_length = max(c["end"] for c in clips)
        return {
            "schema": 2,
            "video": vid,
            "video_length": video_length,
            "fps": add.get("fps", config.FRAME_FPS),
            "clip_secs": config.CLIP_SECS,
            "clips": clips,
            "subjects": subjects,
            "source": "LVBench 4.1 captions (GPT-4.1, do tác giả DVD công bố)",
        }

    def clips(self, vid: str) -> list[dict]:
        return self.get_db_data(vid)["clips"]

    def subjects(self, vid: str) -> dict:
        return self.get_db_data(vid)["subjects"]

    def questions_for(self, vid: str) -> list[dict]:
        out = []
        for qa in self._meta.get(vid, {}).get("qa", []):
            question = qa["question"]
            options = [
                {"key": k, "text": v.strip()}
                for k, v in re.findall(r"\(([A-D])\)\s*([^\n]*)", question)
            ]
            stem = question.split("\n(A)")[0].strip()
            out.append({
                "uid": qa["uid"],
                "question": question,
                "stem": stem,
                "options": options,
                "answer": qa["answer"],
                "qtypes": qa["qtypes"],
                "time_reference": qa["time_reference"],
            })
        return out

    # ------------------------------------------------------------------ overview / payloads
    def emb_path(self, vid: str) -> Path:
        return config.EMB_CACHE / f"{vid}_{config.embed_tag()}.npy"

    def db_path(self, vid: str) -> Path:
        return config.DB_CACHE / f"{vid}_{config.embed_tag()}.json"

    def atlas_path(self, vid: str) -> Path:
        return config.ATLAS_CACHE / f"{vid}_{config.embed_tag()}.json"

    # ------------------------------------------------------------------ atlas (database visualisation)
    def get_atlas(self, vid: str, rebuild: bool = False) -> dict:
        """2D semantic map of all clip vectors + clusters + nearest neighbours.

        Uses t-SNE when scikit-learn is available (fallback: truncated SVD/PCA),
        KMeans on PCA-reduced vectors for semantic clusters, and cosine top-5
        neighbours for every clip. Result is cached on disk per video.
        """
        path = self.atlas_path(vid)
        if path.exists() and not rebuild:
            try:
                return json.loads(path.read_text(encoding="utf-8"))
            except Exception:
                pass
        matrix = self.load_emb(vid)
        if matrix is None:
            raise RuntimeError("Chưa có CSDL cho video này. Hãy bấm “Xây dựng CSDL” trước.")
        clips = self.clips(vid)
        n = len(clips)
        if n == 0:
            raise RuntimeError("Không có clip nào trong CSDL.")
        X = matrix.astype(np.float32)
        dim = int(X.shape[1])
        method = "pca"
        explained: list[float] = []
        coords: np.ndarray | None = None
        labels: np.ndarray | None = None
        reduced: np.ndarray | None = None

        if n >= 3:
            try:
                from sklearn.cluster import KMeans
                from sklearn.decomposition import PCA
                from sklearn.manifold import TSNE

                n_comp = min(50, n - 1, dim)
                pca50 = PCA(n_components=n_comp, random_state=0).fit_transform(X)
                pca10 = pca50[:, : min(10, n_comp)]
                perplexity = float(min(30.0, max(5.0, (n - 1) / 3.0)))
                tsne = TSNE(
                    n_components=2,
                    perplexity=perplexity,
                    init="pca",
                    learning_rate="auto",
                    random_state=0,
                    max_iter=800,
                )
                coords = tsne.fit_transform(pca50).astype(np.float32)
                method = "tsne"
                reduced = pca10
                k = int(min(8, max(3, n // 60)))
                labels = KMeans(n_clusters=k, n_init=10, random_state=0).fit_predict(pca10)
            except Exception as exc:  # sklearn missing or numerical issue → PCA fallback
                print(f"[atlas] sklearn unavailable/failed for {vid}: {exc}")
                coords = None

        if coords is None:
            Xc = X - X.mean(axis=0, keepdims=True)
            u, s, _vt = np.linalg.svd(Xc, full_matrices=False)
            coords = (u[:, :2] * s[:2]).astype(np.float32)
            total = float((s ** 2).sum()) or 1.0
            explained = [round(float(v * 100.0), 1) for v in (s[:2] ** 2) / total]
            method = "pca"
            reduced = coords
            labels = np.zeros(n, dtype=int)

        # clip extreme t-SNE outliers (1st–99th percentile), then normalise to 0..1
        if method == "tsne":
            lo = np.percentile(coords, 1, axis=0)
            hi = np.percentile(coords, 99, axis=0)
            coords = np.clip(coords, lo, hi)
        mn = coords.min(axis=0)
        mx = coords.max(axis=0)
        span = np.where(mx - mn == 0, 1.0, mx - mn)
        norm = (coords - mn) / span

        # cosine nearest neighbours (vectors are already normalised)
        topk = min(5, n - 1)
        sims = X @ X.T
        np.fill_diagonal(sims, -np.inf)
        if topk > 0:
            part = np.argpartition(-sims, topk - 1, axis=1)[:, :topk]
            neighbors: list[list[list]] = []
            for i in range(n):
                idxs = part[i]
                order = idxs[np.argsort(-sims[i, idxs])]
                neighbors.append([[int(j), round(float(sims[i, j]), 4)] for j in order])
        else:
            neighbors = [[] for _ in range(n)]

        # semantic clusters + representative (medoid) clip
        clusters = []
        if labels is not None and len(set(labels.tolist())) > 1:
            for cid in sorted(set(int(c) for c in labels.tolist())):
                members = np.where(labels == cid)[0]
                if len(members) == 0:
                    continue
                space = reduced if reduced is not None else norm
                centre = space[members].mean(axis=0)
                dist = np.linalg.norm(space[members] - centre, axis=1)
                medoid = int(members[int(np.argmin(dist))])
                clusters.append({
                    "id": cid,
                    "name": f"Cụm {len(clusters) + 1}",
                    "count": int(len(members)),
                    "medoid": medoid,
                    "time": clips[medoid]["hms_start"],
                })
            # re-index cluster ids to compact 0..K-1 in display order
            remap = {c["id"]: idx for idx, c in enumerate(clusters)}
            labels = np.array([remap.get(int(c), 0) for c in labels.tolist()], dtype=int)
            for idx, c in enumerate(clusters):
                c["id"] = idx
        else:
            labels = np.zeros(n, dtype=int)
            clusters = [{"id": 0, "name": "Cụm 1", "count": n, "medoid": 0, "time": clips[0]["hms_start"]}]

        points = [
            {
                "i": int(i),
                "x": round(float(norm[i, 0]), 4),
                "y": round(float(norm[i, 1]), 4),
                "c": int(labels[i]),
            }
            for i in range(n)
        ]
        payload = {
            "video": vid,
            "method": method,
            "explained_pct": explained,
            "count": n,
            "dim": dim,
            "clusters": clusters,
            "points": points,
            "neighbors": neighbors,
            "source": "LVBench 4.1 captions · embedding " + config.EMBED_MODEL,
        }
        tmp = path.with_name(f"{path.stem}.{os.getpid()}.{threading.get_ident()}.tmp")
        tmp.write_text(json.dumps(payload, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
        tmp.replace(path)
        return payload

    def emb_dim(self, vid: str) -> int | None:
        path = self.emb_path(vid)
        if not path.exists():
            return None
        try:
            return int(np.load(path, mmap_mode="r").shape[1])
        except Exception:
            return None

    def overview(self, vid: str) -> dict:
        db = self.get_db_data(vid)
        probe = self.probe(vid)
        meta = self._meta.get(vid, {})
        is_user = self.is_user_video(vid)
        cover_t = min(max(probe["duration"] * 0.12, 2.0), 120.0)
        db_file = self.db_path(vid)
        db_size = db_file.stat().st_size if db_file.exists() else 0
        try:
            db_display = "webdemo/" + db_file.relative_to(config.WEB_DIR).as_posix()
        except ValueError:
            db_display = str(db_file)
        return {
            "id": vid,
            "title": meta.get("title") or vid,
            "origin": "youtube" if is_user else "lvbench",
            "type": meta.get("type", "video"),
            "duration_secs": round(probe["duration"], 2),
            "duration_hms": probe["duration_hms"],
            "clips_count": len(db["clips"]),
            "clip_secs": db.get("clip_secs") or config.CLIP_SECS,
            "subjects_count": len(db["subjects"]),
            "size_mb": probe["size_mb"],
            "width": probe["width"],
            "height": probe["height"],
            "fps": probe["fps"],
            "questions_count": len(meta.get("qa", [])),
            "cover_url": f"/api/frame/{vid}.jpg?t={cover_t:.2f}",
            "cover_t": round(cover_t, 2),
            "emb_cached": self.emb_path(vid).exists(),
            "db_cached": db_file.exists(),
            "dim": self.emb_dim(vid),
            "db_size_bytes": db_size,
            "db_size_human": f"{db_size / 1e6:.2f} MB" if db_size else None,
            "db_file": db_display if db_size else None,
            "source": db["source"],
            "youtube_id": self.user_meta(vid).get("youtube_id") if is_user else None,
        }

    def video_payload(self, vid: str) -> dict:
        db = self.get_db_data(vid)
        probe = self.probe(vid)
        overview = self.overview(vid)
        subjects = db["subjects"]
        subject_samples = []
        for key, info in list(subjects.items())[:24]:
            if isinstance(info, dict):
                subject_samples.append({
                    "id": key,
                    "name": str(info.get("name") or "unknown"),
                    "first_seen": str(info.get("first_seen") or ""),
                })
        clips = []
        for c in db["clips"]:
            present_ids = [str(s) for s in (c.get("subject_present") or [])]
            present_subjects = []
            for sid in present_ids:
                info = subjects.get(sid)
                if not isinstance(info, dict):
                    continue
                label, named = _subject_display(info, sid)
                present_subjects.append({
                    "id": sid,
                    "name": str(info.get("name") or "unknown"),
                    "label": label,
                    "named": named,
                    "first_seen": str(info.get("first_seen") or ""),
                })
            clips.append({
                "i": c["i"],
                "start": c["start"],
                "end": c["end"],
                "hms_start": c["hms_start"],
                "hms_end": c["hms_end"],
                "text": c["text"],
                "subject_present": present_ids,
                "subjects": present_subjects,
            })
        return {
            "overview": overview,
            "origin": overview.get("origin", "lvbench"),
            "title": overview.get("title", vid),
            "video": {
                "width": probe["width"],
                "height": probe["height"],
                "fps": probe["fps"],
                "duration": probe["duration"],
                "duration_hms": probe["duration_hms"],
            },
            "clips": clips,
            "clip_secs": overview.get("clip_secs") or config.CLIP_SECS,
            "subjects_count": len(subjects),
            "subject_samples": subject_samples,
            "questions": self.questions_for(vid),
            "limits": config.config_payload()["limits"],
        }

    # ------------------------------------------------------------------ embeddings
    @staticmethod
    def _normalize_rows(matrix: np.ndarray) -> np.ndarray:
        matrix = np.asarray(matrix, dtype=np.float32)
        norms = np.linalg.norm(matrix, axis=1, keepdims=True)
        norms[norms == 0] = 1.0
        return matrix / norms

    @staticmethod
    def _headers() -> dict:
        headers = {"Content-Type": "application/json"}
        if config.API_KEY:
            headers["Authorization"] = "Bearer " + config.API_KEY
        return headers

    def _embeddings_call(self, inputs: list[str]) -> np.ndarray:
        url = f"{config.BASE_URL}/embeddings"
        payload = {"model": config.EMBED_MODEL, "input": inputs}
        last_error: Exception | None = None
        for attempt in range(4):
            try:
                resp = requests.post(url, headers=self._headers(), json=payload, timeout=(15, 180))
                if resp.status_code != 200:
                    raise RuntimeError(f"Embedding API lỗi {resp.status_code}: {resp.text[:400]}")
                rows = sorted(resp.json().get("data", []), key=lambda d: d.get("index", 0))
                if len(rows) != len(inputs):
                    raise RuntimeError(f"Embedding API trả về {len(rows)} vector cho {len(inputs)} input")
                matrix = np.array([row["embedding"] for row in rows], dtype=np.float32)
                return self._normalize_rows(matrix)
            except Exception as exc:
                last_error = exc
                if attempt == 3:
                    raise
                time.sleep(1.2 * (attempt + 1))
        raise last_error or RuntimeError("Embedding thất bại")

    def embed_documents(self, texts: list[str]) -> np.ndarray:
        """Embed raw document texts (adds the model's document prefix)."""
        _, doc_prefix = config.embed_prefixes()
        prefixed = [doc_prefix + t for t in texts] if doc_prefix else list(texts)
        return self._embeddings_call(prefixed)

    def embed_query(self, text: str) -> np.ndarray:
        query_prefix, _ = config.embed_prefixes()
        prefixed = [query_prefix + text] if query_prefix else [text]
        return self._embeddings_call(prefixed)[0]

    def load_emb(self, vid: str) -> np.ndarray | None:
        path = self.emb_path(vid)
        if not path.exists():
            return None
        try:
            matrix = np.load(path).astype(np.float32)
        except Exception:
            return None
        if matrix.ndim != 2 or matrix.shape[0] != len(self.clips(vid)):
            return None
        return matrix

    def save_emb(self, vid: str, matrix: np.ndarray) -> Path:
        path = self.emb_path(vid)
        tmp = path.with_name(f"{path.stem}.{os.getpid()}.{threading.get_ident()}.tmp.npy")
        np.save(tmp, matrix.astype(np.float32))
        tmp.replace(path)
        return path

    # ------------------------------------------------------------------ vector DB
    def ensure_vdb(self, vid: str, matrix: np.ndarray | None = None, rebuild: bool = False,
                   emit_progress=None) -> tuple[NanoVectorDB, Path]:
        if matrix is None:
            matrix = self.load_emb(vid)
        if matrix is None:
            raise RuntimeError("Chưa có embedding cho video này. Hãy chạy bước xây dựng CSDL trước.")
        dim = int(matrix.shape[1])
        path = self.db_path(vid)
        with self._vdb_lock:
            if rebuild and path.exists():
                path.unlink()
                self._vdb_cache.pop(vid, None)
            if not rebuild and vid in self._vdb_cache and path.exists():
                return self._vdb_cache[vid], path

            db_data = self.get_db_data(vid)
            clips = db_data["clips"]
            if path.exists():
                try:
                    vdb = NanoVectorDB(dim, storage_file=str(path))
                    # sanity check: query must work
                    if len(vdb) == len(clips):  # type: ignore[arg-type]
                        self._vdb_cache[vid] = vdb
                        return vdb, path
                except Exception:
                    pass
                try:
                    path.unlink()
                except OSError:
                    pass
            if emit_progress:
                emit_progress(0, len(clips), "Khởi tạo NanoVectorDB (cosine)")
            vdb = NanoVectorDB(dim, storage_file=str(path))
            rows = []
            for i, clip in enumerate(clips):
                rows.append({
                    "__vector__": matrix[i].astype(np.float32),
                    "time_start_secs": clip["start"],
                    "time_end_secs": clip["end"],
                    "caption": clip["caption"],
                    "clip_index": i,
                })
                if emit_progress and (i + 1) % 200 == 0:
                    emit_progress(i + 1, len(clips), "Đang ghi vector + caption")
            vdb.upsert(rows)
            vdb.store_additional_data(
                subject_registry=db_data["subjects"],
                video_length=db_data["video_length"],
                video_file_root=str(config.VIDEOS_DIR),
                fps=db_data.get("fps", config.FRAME_FPS),
            )
            vdb.save()
            if emit_progress:
                emit_progress(len(clips), len(clips), "Đã lưu database.json")
            self._vdb_cache[vid] = vdb
            return vdb, path

    def search(self, vid: str, query: str, top_k: int, query_vec: np.ndarray | None = None) -> list[dict]:
        qv = query_vec if query_vec is not None else self.embed_query(query)
        vdb, _ = self.ensure_vdb(vid)
        results = vdb.query(qv, top_k=int(top_k))
        clips = self.clips(vid)
        out = []
        for item in results:
            idx = item.get("clip_index")
            if not isinstance(idx, (int, np.integer)) or idx < 0 or idx >= len(clips):
                start = float(item.get("time_start_secs", 0.0))
                idx = next((c["i"] for c in clips if abs(c["start"] - start) < 1e-3), 0)
            clip = clips[int(idx)]
            out.append({
                "score": round(float(item.get("__metrics__", 0.0)), 4),
                "i": int(clip["i"]),
                "start": clip["start"],
                "end": clip["end"],
                "hms_start": clip["hms_start"],
                "hms_end": clip["hms_end"],
                "text": clip["text"],
            })
        out.sort(key=lambda r: -r["score"])
        for rank, row in enumerate(out, start=1):
            row["rank"] = rank
        return out

    # ------------------------------------------------------------------ frames
    def frame_file(self, vid: str, t: float) -> Path:
        ms = int(round(max(0.0, float(t)) * 1000))
        return config.FRAMES_CACHE / vid / f"f_{ms:09d}.jpg"

    def extract_frames(self, vid: str, times: list[float]) -> list[Path | None]:
        folder = config.FRAMES_CACHE / vid
        folder.mkdir(parents=True, exist_ok=True)
        results: list[Path | None] = []
        cap = None
        try:
            for t in times:
                t = max(0.0, float(t))
                fp = self.frame_file(vid, t)
                if not fp.exists():
                    if cap is None:
                        cap = cv2.VideoCapture(str(self.video_path(vid)))
                    if cap is not None and cap.isOpened():
                        cap.set(cv2.CAP_PROP_POS_MSEC, t * 1000.0)
                        ok, frame = cap.read()
                        if ok and frame is not None:
                            cv2.imwrite(str(fp), frame, [cv2.IMWRITE_JPEG_QUALITY, 82])
                results.append(fp if fp.exists() else None)
        finally:
            if cap is not None:
                cap.release()
        return results

    def extract_frame(self, vid: str, t: float) -> Path | None:
        return self.extract_frames(vid, [t])[0]


store = VideoStore()
