# Data directory (optional for LVBench sample videos)

The web demo runs immediately **without any files here**: start the server, open
`http://127.0.0.1:8787`, and import any YouTube video from the library drawer.

To enable the 6 prebuilt LVBench demo videos (captions + subject registry +
questions), use this layout:

```
data_dir/
  captions_db/
    LVBench_4.1.zip          # LVBench 4.1 captions database (from Microsoft DVD release)
  videos/
    Cm73ma6Ibcs.mp4          # file name must match the video id in the zip
    evYm0cELO3I.mp4
    T1yhBv1ytzw.mp4
    vaL_vSdZKZo.mp4
    16Z-XQh9jhk.mp4
    JTa_Ue2MSwc.mp4
  web_videos/                # created automatically by YouTube imports
```

- Captions zip: https://huggingface.co/datasets/xyzhang626/LongVideoBenchmarkCaptions/resolve/main/LVBench_4.1.zip
  (download into `data_dir/captions_db/LVBench_4.1.zip`, or run `python scripts/fetch_lvbench_captions.py`).
- Videos: LVBench dataset videos (e.g. from https://huggingface.co/datasets/AIWinter/LVBench or
  https://huggingface.co/datasets/zai-org/LVBench); put the `.mp4` files in `data_dir/videos/`
  named `<video_id>.mp4`.
- `data/video_info.meta.jsonl` (questions/presets) is already included at the repo root and
  automatically picked up.
- Set `DVD_DATA_DIR=/path/to/data_dir` (or any directory with the same layout) to use a different
  location.
