# DVD Realtime Lab

A realtime, visual web demo for **Deep Video Discovery (DVD)** — agentic search with tool use for long-form video understanding.

Based on the paper *Deep Video Discovery: Agentic Search with Tool Use for Long-form Video Understanding* (NeurIPS 2025, arXiv:2505.18079) and the original [microsoft/DeepVideoDiscovery](https://github.com/microsoft/DeepVideoDiscovery) code.

The demo shows what happens **inside** DVD: how a long video is turned into a multi-granular database (captions, subjects, embeddings, vector index), and how the agent reasons in a THINK → ACT → OBSERVE loop with three tools (`clip_search_tool`, `global_browse_tool`, `frame_inspect_tool`).

## Features

- **Realtime database construction** — probe → sample frames → segment clips → VLM captioning → embeddings → NanoVectorDB, streamed step by step with live progress.
- **Multi-granular agent with live trace** — streaming thoughts, tool arguments, ranked clip results, sampled frame grids, VLM/LLM text and final answer.
- **Paper-style Global Browse** — returns the prebuilt subject registry plus a VLM summary of noteworthy events from frames sampled evenly across the whole video.
- **Clip inspector** — scrollable bar of clip numbers; click any clip to see its caption, time range, subjects present (`subject_present`) and stats, with search and click-to-seek.
- **YouTube import** — paste any YouTube URL, the app downloads it with `yt-dlp` (with multi-strategy fallback for 403s), captions all clips with the VLM, maps per-clip subjects, builds a fresh embeddings/NanoVectorDB database, and lets you query it with the agent. **No local dataset needed.**
- **Synchronized video + timeline** — evidence ranges from each tool are highlighted on the timeline; click any timestamp/frame/result to seek.
- **Light, Vietnamese-first UI** — Space Grotesk / Geist / Geist Mono, icon rail + library drawer, research-report layout, evidence dock.

## Quick start

Requirements: Python 3.11+, an OpenAI-compatible endpoint (chat/vision + embeddings). Optional but recommended: `ffmpeg` in PATH (faster frame extraction), Node.js 22+ (helps `yt-dlp` solve YouTube challenges).

```bash
git clone https://github.com/NguyenQuocPhu/dvd-realtime-lab.git
cd dvd-realtime-lab

python -m venv .venv
# Windows: .venv\Scripts\activate
# macOS/Linux: source .venv/bin/activate
pip install -r requirements.txt

# Windows: copy .env.example .env
# macOS/Linux: cp .env.example .env
# then edit .env with your endpoint, API key, models and embedding model
```

Edit `.env`:

```ini
OPENAI_BASE_URL=https://api.openai.com/v1
OPENAI_API_KEY=sk-...
OPENAI_MODEL_ID=gpt-4o-mini
DVD_EMBED_MODEL=text-embedding-3-small
```

Start the demo:

```bash
python webdemo/server.py
# or: python -m uvicorn webdemo.server:app --port 8787
```

Open **http://127.0.0.1:8787**.

On Windows you can also double-click `webdemo\run_webdemo.bat`; on macOS/Linux run `bash webdemo/run_webdemo.sh`.

### Try it without downloading any dataset

1. Open the **Video** drawer (left rail) → paste a YouTube link → **Tải & xây CSDL**.
2. Wait for the 6-step pipeline to finish; the video appears in the library with its own database.
3. Open the **Agent Realtime** tab, ask a question (free-form questions work; LVBench multiple-choice presets appear for LVBench videos), and watch the trace / evidence dock / timeline.

## Optional: LVBench demo videos

The 6 prebuilt LVBench demo videos (captions + `subject_present` + questions) are **not** included in git (large media files). The app starts fine without them. To enable them:

```
data_dir/
  captions_db/LVBench_4.1.zip      # ~1 GB, from the Microsoft DVD release / Hugging Face
  videos/<video_id>.mp4            # e.g. Cm73ma6Ibcs.mp4, evYm0cELO3I.mp4, ...
```

- Download the captions database: `python scripts/fetch_lvbench_captions.py` (or manually from the [LongVideoBenchmarkCaptions dataset](https://huggingface.co/datasets/xyzhang626/LongVideoBenchmarkCaptions)).
- Download LVBench videos and place them in `data_dir/videos/` named `<video_id>.mp4`.
- Questions/presets (`data/video_info.meta.jsonl`) are already included in this repo.
- Use another folder with `DVD_DATA_DIR=/path/to/data_dir` in `.env`.

See [`data_dir/README.md`](data_dir/README.md) for details.

## Configuration

All settings are environment variables (or `.env` in the repo root). See [`.env.example`](.env.example) and [`webdemo/README.md`](webdemo/README.md) for the full list of demo budgets (`DVD_WEB_MAX_ITER`, `DVD_WEB_BROWSE_FRAMES`, `DVD_WEB_FRAME_MAX`, YouTube import limits, etc.).

## Project structure

```
webdemo/               Realtime web demo (FastAPI + vanilla JS, no build step)
  server.py            FastAPI API + static server
  agent.py             Streaming ReAct agent + tools (clip search, global browse, frame inspect, finish)
  builder.py           LVBench build pipeline (probe → frames → segment → caption → embed → index)
  youtube_import.py    YouTube download → VLM caption all clips → embeddings → NanoVectorDB
  datastore.py         LVBench zip loader, user-video store, embeddings cache, NanoVectorDB
  llm.py               Streaming + non-streaming OpenAI-compatible client
  config.py            Portable config (.env + env vars)
  static/              index.html · style.css · app.js
  README.md            Detailed Vietnamese documentation of the web demo
dvd/                   Original DVD implementation (reference / manual CLI)
reproduce/             Original reproduction scripts
data/                  LVBench question metadata (video_info.meta.jsonl)
scripts/               Helper scripts (fetch LVBench captions)
data_dir/              Optional runtime data (gitignored; README included)
```

## Notes & honest limitations

- The demo runs with smaller budgets than the paper so it stays responsive: Global Browse samples 16 frames (paper: up to 250), Frame Inspect up to 16 (paper: 50), Agent up to 6 ReAct iterations (paper: 15); all can be overridden via env vars.
- LVBench videos reuse the captions released with LVBench 4.1 (GPT-4.1); only one sample clip is captioned live with the configured VLM to illustrate the pipeline. YouTube videos are captioned live with your VLM for every clip.
- Embeddings depend on your configured endpoint/model; any dimension supported by your provider works, but caches are keyed by model tag.
- YouTube downloading can occasionally hit rate limits (HTTP 403/429); the importer retries with alternate formats/clients. If all attempts fail, wait a few minutes and try again.

## Citation

If you find this useful, please cite the original DVD paper:

```bibtex
@article{zhang2025deep,
  title={Deep Video Discovery: Agentic Search with Tool Use for Long-form Video Understanding},
  author={Zhang, Xiaoyi and Jia, Zhaoyang and Guo, Zongyu and Li, Jiahao and Li, Bin and Li, Houqiang and Lu, Yan},
  journal={arXiv preprint arXiv:2505.18079},
  year={2025}
}
```

## License

MIT — see [LICENSE](LICENSE). Original code © Microsoft Corporation; web demo additions are provided under the same license.
