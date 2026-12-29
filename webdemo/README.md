# DVD Realtime Lab — web demo trực quan hoá Agent & CSDL

Web demo realtime cho **Deep Video Discovery (DVD)**: không chỉ gửi câu hỏi → nhận đáp án, mà
hiển thị **từng bước** quá trình tạo cơ sở dữ liệu và quá trình Agent suy luận / gọi tool / quan sát kết quả,
kèm video + timeline được highlight theo từng tool.

## Nghiên cứu UI & bố cục (đã khảo sát trên GitHub)

| Repo | Sao | Điểm học được & áp dụng |
|---|---|---|
| [ItzCrazyKns/Vane](https://github.com/ItzCrazyKns/Vane) (Perplexica) | 38.6k | icon rail, heading câu hỏi cỡ lớn, grid "Sources" card, thanh "Research Progress" collapsible, input nổi dưới đáy → **khung layout chính** |
| [miurla/morphic](https://github.com/miurla/morphic) | 9.4k | sidebar offcanvas, "Research Process (N steps)", bố cục answer + panel bằng chứng bên phải |
| [assistant-ui/assistant-ui](https://github.com/assistant-ui/assistant-ui) | 13.7k | tool-call gọn với nhãn "Used tool", nút primary trắng–đen, composer bo tròn |
| [vercel/chatbot](https://github.com/vercel/chatbot) | 21.1k | hệ thống shadcn/ui tối giản (radius, border, spacing) |
| [langfuse/langfuse](https://github.com/langfuse/langfuse) | 38.7k | trace/span cho agent, số liệu realtime |

Layout hiện tại (**Research Report**):

- **Icon rail 68px** bên trái + **drawer thư viện video** trượt ra (mở bằng nút Video hoặc pill video trên top bar).
- **Cột tài liệu**: heading video → tab gạch chân → (Build) heading editorial + **bento 12 cột** cho 6 bước CSDL; (Agent) hero + composer dạng search box → **heading câu hỏi lớn** + option cards A–D → **Nguồn & bằng chứng** (3 source card, bấm để nhảy tới tool tương ứng) → **Tiến trình nghiên cứu** collapsible chứa toàn bộ trace ReAct.
- **Composer nổi**: khi đang/đã chạy, composer co thành thanh pill cố định dưới đáy (có nút "＋ Câu hỏi mới"), luôn hỏi tiếp được.
- **Evidence dock** bên phải: một panel thống nhất gồm video, timeline, caption hiện tại, stats, log.
- **Typography**: Space Grotesk (display/heading), Geist (body), Geist Mono (số liệu/nhãn) — cả ba đều có bộ dấu tiếng Việt.

## Nghiên cứu thiết kế nội dung (Content design)

Tham khảo: GOV.UK content design (plain language, front-load), IBM Carbon content (sentence case, actionable UI copy), Mailchimp voice & tone (voice cố định — tone đổi theo trạng thái, active voice), Google developer style (active voice), NN/g (người dùng scan chứ không đọc từng chữ; progressive disclosure; error message đặt gần nguồn lỗi + cách khắc phục).

Nguyên tắc đã áp dụng trong demo:

- **Ngắn, chủ động, đặt kết quả lên trước**: tiêu đề bước dạng động từ + kết quả ("Đọc thông tin video", "Chia clip 5 giây", "Viết mô tả bằng VLM"); mô tả 1 câu nói rõ "để làm gì".
- **Tiếng Việt là chính, tên kỹ thuật là nhãn phụ**: tool card hiển thị việc tool làm ("Tìm clip theo mô tả sự kiện") cỡ lớn, tên hàm `clip_search_tool` là mono nhỏ bên dưới; tham số có nhãn tiếng Việt ("Mô tả sự kiện cần tìm", "Câu hỏi gửi VLM") và JSON gốc ẩn trong "Xem JSON gốc".
- **Progressive disclosure**: trace nằm trong panel Tiến trình nghiên cứu (thu gọn được); kết quả tool tóm tắt ở source card; observation nguyên văn ẩn trong "Xem kết quả gửi lại Agent"; log kỹ thuật tách riêng ở dock; JSON/chi tiết chỉ mở khi cần.
- **Voice cố định – tone theo trạng thái**: idle hướng dẫn ngắn; đang chạy báo "đang làm gì" (phase + vòng + thời gian); xong chốt "✓ Hoàn tất · N vòng · M tool calls"; lỗi nói rõ lỗi + việc cần làm ("thử chạy lại… kiểm tra .env"); nút dừng xác nhận "Đã dừng bởi người dùng".
- **Nhãn nút = động từ + đối tượng**: "Xây dựng CSDL", "Xây lại CSDL", "Chạy Agent Realtime", "Câu hỏi mới", "Đổi video"; trạng thái rỗng nói rõ bước tiếp theo ("Video này chưa có câu hỏi mẫu — bạn vẫn có thể tự nhập câu hỏi ở ô phía trên.").
- **Scan-friendly**: câu ngắn, số liệu tabular mono kèm đơn vị, chip thời gian bấm được, nhãn A–D rõ ràng, câu hỏi mẫu phân loại bằng tiếng Việt ("suy luận", "tóm tắt", "nhận diện đối tượng"…).
- **Giải thích thuật ngữ ngay tại chỗ**: tooltip cho score cosine, token, số vòng; ghi chú rõ "paper: 250 frame / 50 frame" cạnh giới hạn demo.

Toàn bộ giao diện là HTML/CSS/JS thuần (không cần build), backend FastAPI + SSE-style NDJSON streaming.

## Chạy nhanh

Yêu cầu: Python 3.11+, cài dependencies bằng `pip install -r requirements.txt` (ở thư mục gốc repo:
`fastapi`, `uvicorn`, `requests`, `numpy`, `opencv-python-headless`, `nano-vectordb`, `yt-dlp`, ...),
và tạo file `.env` ở thư mục gốc repo từ `.env.example` chứa endpoint OpenAI-compatible
(`OPENAI_BASE_URL`, `OPENAI_API_KEY`, `OPENAI_MODEL_ID`, `DVD_EMBED_MODEL`).

Từ thư mục gốc repo:

```bash
python webdemo/server.py
# hoặc: python -m uvicorn webdemo.server:app --port 8787
```

Windows có thể double-click `webdemo\run_webdemo.bat`; macOS/Linux chạy `bash webdemo/run_webdemo.sh`.
Sau đó mở:

**http://127.0.0.1:8787**

Demo chạy được **ngay cả khi chưa có dữ liệu LVBench**: chỉ cần dán link YouTube trong mục **Video**
để tải và tự tạo CSDL. Dữ liệu LVBench (tuỳ chọn) đặt trong `./data_dir`:
`data_dir/captions_db/LVBench_4.1.zip` và `data_dir/videos/<video_id>.mp4`;
file câu hỏi mẫu `data/video_info.meta.jsonl` đã có sẵn trong repo.
Xem `data_dir/README.md` để tải dữ liệu LVBench. Có thể đổi bằng biến môi trường:

| Biến | Mặc định | Ý nghĩa |
|---|---|---|
| `DVD_DATA_DIR` | `./data_dir` | Thư mục chứa `videos/`, `captions_db/`, `web_videos/` |
| `DVD_WEB_HOST` / `DVD_WEB_PORT` | `127.0.0.1` / `8787` | Địa chỉ server |
| `DVD_WEB_CACHE` | `webdemo/.cache` | Cache caption nhẹ, embeddings, frames, DB |
| `DVD_WEB_MAX_ITER` | `6` | Số vòng ReAct tối đa |
| `DVD_WEB_BROWSE_FRAMES` | `16` | Số khung `global_browse_tool` lấy mẫu đều toàn video cho VLM (paper: tối đa 250 frame) |
| `DVD_WEB_FRAME_MAX` | `16` | Số khung tối đa của `frame_inspect_tool` (bài báo: 50) |
| `DVD_WEB_EMBED_MODEL` | `text-embedding-3-small` | Model embedding (hỗ trợ OpenAI, nomic, e5 hoặc model tương thích) |
| `DVD_WEB_YT_MAX_DURATION` | `14400` (4 giờ) | Độ dài tối đa của video YouTube được import |
| `DVD_WEB_NEW_MAX_CLIPS` | `120` | Số clip tối đa của video mới (clip dài ra tự động nếu video dài) |
| `DVD_WEB_NEW_FRAMES_PER_CLIP` | `8` | Số khung hình gửi VLM cho mỗi clip khi caption video mới |
| `DVD_WEB_NEW_CAPTION_WORKERS` | `4` | Số luồng gọi VLM song song khi caption video mới |

LLM/VLM/Embedding dùng chung endpoint trong `.env`; có thể override riêng bằng
`DVD_LLM_MODEL`, `DVD_VLM_MODEL`, `DVD_EMBED_MODEL`. Nếu dùng endpoint OpenAI-compatible dạng proxy,
đặt `DVD_EMBED_MODEL` tương ứng (vd. `hosted_vllm/nomic-ai/nomic-embed-text-v1.5`).

## Demo có gì?

### 1) Xây dựng CSDL (Database Construction) — stream realtime

Chọn video ở cột trái → pipeline tự chạy và stream từng bước:

1. **Nạp & phân tích video** — đọc metadata thật bằng `cv2.VideoCapture` (thời lượng, độ phân giải, fps, dung lượng).
2. **Trích khung hình** — trích mẫu 12 khung thật từ video (2 fps ≈ 7.331 khung cho bản đầy đủ); bấm khung để tua video.
3. **Phân đoạn clip** — thống kê các clip 5 giây + độ phủ + ví dụ.
4. **Sinh caption bằng VLM** — **1 clip mẫu được gọi VLM trực tiếp** (gửi 10 khung hình thật + prompt caption của DVD, stream JSON từng token);
   các clip còn lại nạp caption có sẵn của LVBench 4.1 (GPT-4.1, do tác giả DVD công bố) để demo nhanh/ổn định.
   Hiển thị cả `subject_registry` tổng hợp.
5. **Nhúng vector (Embedding)** — gọi API embedding thật theo batch 32, hiển thị vector dạng waveform + tiến độ;
   lần sau đọc từ cache đĩa (`webdemo/.cache/emb`).
6. **Lưu vào Vector DB** — ghi file `NanoVectorDB` thật (cosine) vào `webdemo/.cache/db/{video}_nomic.json`,
   hiển thị đường dẫn, kích thước, số bản ghi, số chiều.
7. **CSDL theo từng clip** — thanh số clip ở cuối tab Xây dựng CSDL: bấm một số clip để xem
   caption, subject trong clip (`subject_present` + nhãn tên/ngoại hình), thời gian, số subject và vector/DB;
   có ô tìm theo số clip hoặc từ khoá trong caption và nút **▶ Xem clip** để tua video.

### 2) Agent Realtime — THINK → ACT → OBSERVE

- **THOUGHT**: stream từng token phần suy luận của orchestrator LLM.
- **ACTION**: card tool có màu riêng, hiển thị arguments + JSON gốc.
- **OBSERVATION**: kết quả trả về cho LLM (có thể mở xem nguyên văn) + hình ảnh hoá:
  - `clip_search_tool`: vector truy vấn (768d), top-16 clip xếp hạng kèm điểm cosine, thanh điểm, caption;
    highlight **xanh cyan** trên timeline.
  - `global_browse_tool`: **đúng paper §3.2.1** — trả `subject_registry` có sẵn trong CSDL (subject-centric)
    + lấy mẫu **16 khung đều toàn video** (paper: tối đa 250 frame) gửi VLM mô tả sự kiện liên quan câu hỏi
    (event-centric), stream từng token, hiển thị lưới ảnh thật; highlight **tím** trên timeline + marker từng khung.
  - `frame_inspect_tool`: lấy mẫu tối đa 16 khung (bài báo: 50) đều theo khoảng thời gian, hiển thị **lưới ảnh thật**
    từ video, VLM xem ảnh và trả lời stream từng token; highlight **vàng** trên timeline + marker từng khung.
  - `finish`: thẻ đáp án cuối cùng, đối chiếu đáp án chuẩn LVBench (nếu chọn câu hỏi mẫu), mốc bằng chứng bấm để xem,
    thống kê số vòng / tool calls / token / thời gian.
- **Video + timeline bên phải**: luôn đồng bộ; bấm clip/kết quả/khung hình/mốc thời gian để tua video tới đúng bằng chứng;
  caption tại thời điểm phát hiển thị liên tục; legend đếm số vùng highlight theo tool.
- **Nhật ký realtime**: log kỹ thuật từng sự kiện (model, latency, số ký tự observation…).

### 3) CSDL theo từng clip — Database Clip Inspector

Cuối tab Xây dựng CSDL (dưới CTA "CSDL đã sẵn sàng!") là **thanh CSDL theo từng clip**:

- **Thanh clip** `#1 … #N` cuộn ngang; clip có subject được đánh dấu chấm tím. Bấm một số clip để xem chi tiết.
- **Chi tiết clip**: số clip / tổng số clip, `hms_start → hms_end`, caption đầy đủ, **subject trong clip**
  (từ `subject_present` của LVBench 4.1 — có tên thì hiện tên, `unknown` thì hiện mô tả ngoại hình),
  thống kê thời lượng / số subject / số chiều vector / dung lượng CSDL, nút **▶ Xem clip** để tua video.
- **Tìm nhanh**: nhập số clip (vd `352` hoặc `#352`) hoặc từ khoá trong caption/subject để lọc thanh clip;
  nhấn Enter để chọn clip khớp đầu tiên.

### 4) Thêm video YouTube — tự tải & tự xây CSDL mới (`POST /api/youtube/build`)

Trong **Thư viện video** (icon rail → Video) có form **YouTube**: dán link
(`https://www.youtube.com/watch?v=…`, `https://youtu.be/…`, Shorts…) rồi bấm **Tải & xây CSDL**.
Hệ thống tạo một **CSDL riêng hoàn toàn mới** cho video đó, không đụng tới CSDL LVBench:

1. **Tải video** bằng `yt-dlp` (ưu tiên 360p, mp4; có thanh tiến độ %/MB/s/ETA) — giới hạn mặc định 4 giờ,
   từ chối livestream/playlist/private.
2. **Probe** bằng OpenCV: thời lượng thật, độ phân giải, fps, dung lượng.
3. **Chia clip thích ứng**: chọn độ dài clip nhỏ nhất trong `[5, 10, 15, 20, 30, 45, 60, 90, 120, 180, 300]s`
   sao cho tổng số clip ≤ `DVD_WEB_NEW_MAX_CLIPS` (mặc định 120) — video 19s → clip 5s (4 clip);
   video 1 giờ → clip 30s (120 clip). Tránh nổ số lời gọi VLM với video dài.
4. **VLM mô tả TOÀN BỘ clip** (không phải chỉ clip mẫu như LVBench): trích `8` khung/clip bằng **ffmpeg**
   (fallback OpenCV nếu không có ffmpeg), gọi VLM song song `4` luồng theo đúng `CAPTION_PROMPT` của DVD
   (`clip_description` + `subject_registry`), stream tiến độ từng clip + ETA + caption vừa sinh.
   Subject registry được gộp theo tên (subject `unknown` gộp theo mô tả ngoại hình); mỗi clip lưu thêm
   `subject_present` ánh xạ từ registry riêng của clip đó sang registry chung; clip lỗi được đếm và fallback an toàn.
5. **Lưu CSDL riêng**: `DATA_DIR/web_videos/yt_<youtube_id>/` gồm `video.mp4`, `captions.json`, `meta.json`;
   embeddings / NanoVectorDB / frames / atlas dùng cache key `yt_<id>` như mọi video khác.
6. **Embedding → NanoVectorDB** rồi video tự xuất hiện trong thư viện (kèm thanh CSDL theo clip)
   (tiêu đề YouTube thay cho ID), chọn được như video bình thường, hỏi Agent bằng câu hỏi tự do
   (không có câu hỏi mẫu LVBench nên phần gợi ý sẽ báo trống), kết quả không đối chiếu đáp án chuẩn.
7. Dán lại cùng link → báo video đã có trong thư viện và mở luôn video đó.

Muốn xoá một video YouTube đã import: xoá thư mục `DATA_DIR/web_videos/yt_<id>/` và các file cache
`webdemo/.cache/{emb,db}/yt_<id>_*`, `webdemo/.cache/frames/yt_<id>/` rồi khởi động lại server.

## Kiến trúc thư mục

```
webdemo/
  server.py        FastAPI: /api/videos, /api/videos/{id}/data, /build, /api/ask, /api/videos/{id}/atlas, /api/youtube/build, /api/video, /api/frame
  agent.py         DVDLiveAgent: vòng ReAct streaming + 3 tool + finish (prompt & sampling theo dvd/dvd_core.py, dvd/build_database.py)
  builder.py       Pipeline tạo CSDL streaming cho video LVBench (probe → frames → segment → caption → embed → index)
  youtube_import.py Pipeline import YouTube: yt-dlp download → ffmpeg frames → VLM caption toàn bộ clip → embed → index
  datastore.py     Đọc caption LVBench 4.1, embeddings API + cache, NanoVectorDB, trích frame OpenCV
  llm.py           Client streaming OpenAI-compatible (content / tool_calls / usage)
  config.py        Đọc .env ở thư mục gốc repo + cấu hình giới hạn demo
  static/          index.html · style.css · app.js (UI thuần, không build)
  run_webdemo.bat  Launcher Windows
  .cache/          Cache (gitignored): clips/, emb/, db/, frames/
```

## Ghi chú trung thực cho demo

- **Captions**: tái sử dụng caption LVBench 4.1 (GPT-4.1) để không phải caption lại hàng trăm clip mỗi lần chạy;
  riêng clip mẫu ở bước 4 được VLM hiện tại mô tả **trực tiếp** để minh hoạ pipeline thật.
- **Embeddings**: gọi API thật theo model cấu hình (`DVD_EMBED_MODEL`; mặc định `text-embedding-3-small`).
  Bản gốc bài báo dùng `text-embedding-3-large` 3072 chiều; chỉ số cosine / top-K / cơ chế truy vấn giữ nguyên.
- **Giới hạn demo nhỏ hơn paper**: `global_browse_tool` lấy mẫu 16 khung thay vì tối đa 250 frame (paper §A.3.1),
  `frame_inspect_tool` tối đa 16 khung thay vì 50, Agent tối đa 6 vòng thay vì 15; có thể chỉnh qua biến môi trường.
- **Video LVBench**: file 360p local trong `DATA_DIR/videos`; frame được trích on-demand bằng OpenCV và cache lại.
- **YouTube**: video mới được caption bằng VLM thật cho mọi clip (không dùng caption có sẵn); do đó video càng dài
  càng lâu — độ dài clip tự tăng để giới hạn ≤120 lời gọi VLM, và giới hạn mặc định 4 giờ. Video YouTube không có
  bộ câu hỏi trắc nghiệm LVBench nên Agent chỉ nhận câu hỏi tự do, không đối chiếu đáp án chuẩn.
  Cần `yt-dlp` (có trong `requirements.txt`); nên có `ffmpeg` trong PATH để trích khung nhanh (không có vẫn chạy nhờ OpenCV)
  và Node.js 22+ để yt-dlp dễ vượt qua challenge của YouTube hơn.
- **Cache**: lần chạy đầu của một video sẽ gọi embedding API (~7–15s tuỳ độ dài); các lần sau đọc cache nên nhanh hơn.
  Xoá `webdemo/.cache` nếu muốn build lại từ đầu.
