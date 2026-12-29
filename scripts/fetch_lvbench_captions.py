#!/usr/bin/env python3
"""Download the LVBench 4.1 captions database into <repo>/data_dir/captions_db/.

Usage:
    python scripts/fetch_lvbench_captions.py [--dest PATH]

The file is ~1 GB. Videos are not included; see data_dir/README.md.
"""
from __future__ import annotations

import argparse
import sys
import urllib.request
from pathlib import Path

CAPTIONS_URL = (
    "https://huggingface.co/datasets/xyzhang626/LongVideoBenchmarkCaptions/"
    "resolve/main/LVBench_4.1.zip"
)


def download(url: str, dest: Path) -> None:
    dest.parent.mkdir(parents=True, exist_ok=True)
    tmp = dest.with_suffix(dest.suffix + ".part")
    req = urllib.request.Request(url, headers={"User-Agent": "dvd-realtime-lab/1.0"})
    with urllib.request.urlopen(req) as resp, open(tmp, "wb") as out:
        total = int(resp.headers.get("Content-Length") or 0)
        done = 0
        while True:
            chunk = resp.read(1024 * 1024)
            if not chunk:
                break
            out.write(chunk)
            done += len(chunk)
            if total:
                pct = done / total * 100
                print(f"\r{done / 1e6:8.1f} / {total / 1e6:.1f} MB ({pct:5.1f}%)", end="", flush=True)
    print()
    tmp.replace(dest)


def main() -> None:
    repo_root = Path(__file__).resolve().parent.parent
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument(
        "--dest",
        default=str(repo_root / "data_dir"),
        help="Data directory (default: <repo>/data_dir)",
    )
    ap.add_argument("--force", action="store_true", help="Re-download if the zip already exists")
    args = ap.parse_args()
    dest_dir = Path(args.dest).expanduser().resolve()
    target = dest_dir / "captions_db" / "LVBench_4.1.zip"
    if target.exists() and not args.force:
        print(f"Already exists: {target}")
    else:
        print(f"Downloading LVBench_4.1.zip -> {target}")
        download(CAPTIONS_URL, target)
    print()
    print("Next: place LVBench video files named <video_id>.mp4 in:", dest_dir / "videos")
    print("(see data_dir/README.md for details). Or just use YouTube import in the web UI.")


if __name__ == "__main__":
    try:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass
    main()
