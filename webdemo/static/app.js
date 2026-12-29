/* ==========================================================================
   DVD Realtime Lab — frontend logic (vanilla JS, no build step)
   ========================================================================== */
(() => {
  "use strict";

  // ------------------------------------------------------------------ icons
  const svg = (paths) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${paths}</svg>`;
  const ICONS = {
    film: svg(`<rect x="3" y="4" width="18" height="16" rx="3"/><path d="M3 9h18M8 4v5M16 4v5"/><polygon points="10.5 12 15.5 14.8 10.5 17.6" fill="currentColor" stroke="none"/>`),
    frames: svg(`<rect x="3" y="3" width="7" height="7" rx="2"/><rect x="14" y="3" width="7" height="7" rx="2"/><rect x="3" y="14" width="7" height="7" rx="2"/><rect x="14" y="14" width="7" height="7" rx="2"/>`),
    scissors: svg(`<circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M8.1 8.1 20 20M8.1 15.9 20 4"/>`),
    sparkles: svg(`<path d="M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8L12 3z"/><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8L19 15z"/><path d="M5 15l.6 1.6L7 17.2l-1.4.6L5 19.4l-.6-1.6L3 17.2l1.4-.6L5 15z"/>`),
    vector: svg(`<path d="M8 4H6a2 2 0 0 0-2 2v3l-1 3 1 3v3a2 2 0 0 0 2 2h2M16 4h2a2 2 0 0 1 2 2v3l1 3-1 3v3a2 2 0 0 1-2 2h-2"/><path d="M9 9h6M9 12h6M9 15h4"/>`),
    database: svg(`<ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v6c0 1.66 3.58 3 8 3s8-1.34 8-3V5"/><path d="M4 11v6c0 1.66 3.58 3 8 3s8-1.34 8-3v-6"/>`),
    search: svg(`<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>`),
    globe: svg(`<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.5 2.6 3.8 5.7 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.7-3.8-9S9.5 5.6 12 3z"/>`),
    eye: svg(`<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>`),
    flag: svg(`<path d="M5 21V4M5 4h11l-2 4 2 4H5"/>`),
    wrench: svg(`<path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18v3h3l6.3-6.3a4 4 0 0 0 5.4-5.4l-2.4 2.4-2.4-2.4 2.4-2.4-.6-.6z"/>`),
  };

  // ------------------------------------------------------------------ constants
  const STAGE_DEFS = [
    { id: "probe", num: 1, title: "Đọc thông tin video", tech: "OpenCV · VideoCapture", desc: "Đọc thời lượng, độ phân giải, fps và dung lượng để biết cần xử lý bao nhiêu dữ liệu.", color: "#0284c7", icon: ICONS.film },
    { id: "frames", num: 2, title: "Trích khung hình", tech: "2 khung / giây", desc: "Cắt video thành ảnh tĩnh để VLM có thể “xem” nội dung.", color: "#2563eb", icon: ICONS.frames },
    { id: "segment", num: 3, title: "Chia clip 5 giây", tech: "5 giây / clip", desc: "Mỗi clip là một đơn vị tìm kiếm trong CSDL.", color: "#4f46e5", icon: ICONS.scissors },
    { id: "caption", num: 4, title: "Viết mô tả bằng VLM", tech: "mô tả clip + subject registry", desc: "VLM xem khung hình và viết mô tả cho từng clip. Clip mẫu được gọi VLM trực tiếp.", color: "#7c3aed", icon: ICONS.sparkles },
    { id: "embed", num: 5, title: "Nhúng vector ngữ nghĩa", tech: "Embedding API · vector", desc: "Biến mỗi mô tả thành vector số để tìm theo nghĩa, không theo từ khoá.", color: "#a21caf", icon: ICONS.vector },
    { id: "index", num: 6, title: "Lưu vào vector DB", tech: "NanoVectorDB · cosine", desc: "Ghi vector + mô tả vào database.json để các tool truy vấn.", color: "#047857", icon: ICONS.database },
  ];

  const TOOL_META = {
    clip_search_tool: { color: "#0284c7", icon: ICONS.search, desc: "Tìm clip theo mô tả sự kiện" },
    global_browse_tool: { color: "#7c3aed", icon: ICONS.globe, desc: "Subject registry + VLM xem khung toàn video" },
    frame_inspect_tool: { color: "#b45309", icon: ICONS.eye, desc: "Xem trực tiếp khung hình bằng VLM" },
    finish: { color: "#047857", icon: ICONS.flag, desc: "Chốt câu trả lời cuối cùng" },
    unknown: { color: "#64748b", icon: ICONS.wrench, desc: "Tool không xác định" },
  };

  const QTYPE_VI = {
    "key information retrieval": "truy xuất thông tin",
    "event understanding": "hiểu sự kiện",
    "summarization": "tóm tắt",
    "entity recognition": "nhận diện đối tượng",
    "reasoning": "suy luận",
    "temporal grounding": "mốc thời gian",
  };
  function qtypeVi(t) { return QTYPE_VI[String(t || "").toLowerCase()] || String(t || ""); }

  const LOG_COLORS = {
    cyan: "#0284c7", violet: "#7c3aed", amber: "#b45309", emerald: "#047857",
    rose: "#be123c", indigo: "#4f46e5", pink: "#a21caf", muted: "#71717a",
  };

  const TL_H = 88;

  // ------------------------------------------------------------------ helpers
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  function escapeHtml(v) {
    return String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }
  const pad2 = (n) => String(n).padStart(2, "0");
  function fmtInt(n) { return Number(n || 0).toLocaleString("en-US"); }
  function fmtHMS(sec, decimals = false) {
    sec = Math.max(0, Number(sec) || 0);
    const whole = Math.floor(sec);
    const h = Math.floor(whole / 3600), m = Math.floor((whole % 3600) / 60), s = whole % 60;
    let out = `${pad2(h)}:${pad2(m)}:${pad2(s)}`;
    if (decimals) {
      const f = Math.round((sec - whole) * 10);
      if (f > 0 && f < 10) out += `.${f}`;
    }
    return out;
  }
  function parseTimeFlex(str) {
    const parts = String(str || "").replace(",", ".").trim().split(":").map(Number);
    if (parts.some((p) => Number.isNaN(p))) return 0;
    let sec = 0;
    for (const p of parts) sec = sec * 60 + p;
    return sec;
  }
  function shortModel(model) { return String(model || "").replace(/^hosted_vllm\//, ""); }
  function normalizeYouTubeUrl(raw) {
    let url = String(raw || "").trim();
    if (!url) return null;
    if (!/^https?:\/\//i.test(url)) url = "https://" + url;
    try {
      const u = new URL(url);
      const host = u.hostname.toLowerCase();
      if (!(host === "youtu.be" || host.endsWith("youtube.com"))) return null;
      return u.toString();
    } catch (_) {
      return null;
    }
  }
  function fmtEta(sec) {
    if (sec == null || Number.isNaN(Number(sec))) return "—";
    sec = Math.max(0, Math.round(Number(sec)));
    if (sec < 60) return `${sec}s`;
    return `${Math.floor(sec / 60)}m ${String(sec % 60).padStart(2, "0")}s`;
  }
  function richText(text) {
    const esc = escapeHtml(text || "");
    return esc.replace(/\b(\d{1,2}:\d{2}(?::\d{2})?(?:\.\d+)?)\b/g, '<span class="ts-chip" data-ts="$1">$1</span>');
  }
  function normalizeRangesJS(raw) {
    if (!raw) return [];
    if (typeof raw === "string") {
      try { raw = JSON.parse(raw); } catch (_) { return raw.includes("-") ? [raw.split("-", 2)] : []; }
    }
    if (!Array.isArray(raw)) return [];
    if (raw.length === 2 && typeof raw[0] === "string" && typeof raw[1] === "string") return [raw];
    const out = [];
    for (const it of raw) {
      if (Array.isArray(it) && it.length >= 2) out.push([String(it[0]), String(it[1])]);
      else if (it && typeof it === "object" && it.start != null && it.end != null) out.push([String(it.start), String(it.end)]);
    }
    return out;
  }

  // ------------------------------------------------------------------ DOM refs
  const els = {
    topVideoTitle: $("#top-video-title"),
    videoKicker: $("#video-kicker"),
    railLibrary: $("#rail-library"),
    railPresets: $("#rail-presets"),
    railHelp: $("#rail-help"),
    libraryDrawer: $("#library-drawer"),
    drawerBackdrop: $("#drawer-backdrop"),
    btnCloseDrawer: $("#btn-close-drawer"),
    btnCurrentVideo: $("#btn-current-video"),
    agentHero: $("#agent-hero"),
    presetsSection: $("#presets-section"),
    btnTogglePresets: $("#btn-toggle-presets"),
    reportHead: $("#report-head"),
    reportKicker: $("#report-kicker"),
    reportQuestion: $("#report-question"),
    reportOptions: $("#report-options"),
    sourcesSection: $("#sources-section"),
    sourcesGrid: $("#sources-grid"),
    progressPanel: $("#progress-panel"),
    pbBar: $("#pb-bar"),
    pbCount: $("#pb-count"),
    composer: $("#composer"),
    clipDbSection: $("#clipdb-section"),
    clipDbBar: $("#clipdb-bar"),
    clipDbDetail: $("#clipdb-detail"),
    clipDbMeta: $("#clipdb-meta"),
    clipDbSearch: $("#clipdb-search"),
    clipDbSearchCount: $("#clipdb-search-count"),
    btnOpenClipDb: $("#btn-open-clipdb"),
    ytForm: $("#yt-form"),
    ytUrl: $("#yt-url"),
    btnYtImport: $("#btn-yt-import"),
    importNotice: $("#import-notice"),
    importNoticeKicker: $("#import-notice-kicker"),
    importNoticeTitle: $("#import-notice-title"),
    importNoticeSub: $("#import-notice-sub"),
    videoList: $("#video-list"),
    videoCount: $("#video-count"),
    presetList: $("#preset-list"),
    modelName: $("#model-name"),
    videoTitle: $("#video-title"),
    videoType: $("#video-type"),
    videoDuration: $("#video-duration"),
    videoClips: $("#video-clips"),
    videoRes: $("#video-res"),
    videoDesc: $("#video-desc"),
    phaseTabs: $("#phase-tabs"),
    tabBuildState: $("#tab-build-state"),
    tabAgentState: $("#tab-agent-state"),
    viewBuild: $("#view-build"),
    viewAgent: $("#view-agent"),
    stages: $("#stages"),
    buildCta: $("#build-cta"),
    ctaSummary: $("#cta-summary"),
    btnBuild: $("#btn-build"),
    btnGoAgent: $("#btn-go-agent"),
    buildCount: $("#build-count"),
    buildBarFill: $("#build-bar-fill"),
    questionInput: $("#question-input"),
    selectedQInfo: $("#selected-q-info"),
    iterLimitLabel: $("#iter-limit-label"),
    btnAsk: $("#btn-ask"),
    btnStop: $("#btn-stop"),
    btnNewQuestion: $("#btn-new-question"),
    runStatus: $("#run-status"),
    runStatusText: $("#run-status-text"),
    runTimer: $("#run-timer"),
    trace: $("#trace"),
    video: $("#video"),
    playerVid: $("#player-vid"),
    playerType: $("#player-type"),
    statClips: $("#stat-clips"),
    statSubjects: $("#stat-subjects"),
    statDim: $("#stat-dim"),
    statDb: $("#stat-db"),
    timelineWrap: $("#timeline-wrap"),
    canvas: $("#timeline"),
    timelineTip: $("#timeline-tip"),
    timeCurrent: $("#time-current"),
    timeTotal: $("#time-total"),
    legend: $("#legend"),
    legendClip: $("#legend-clip_search"),
    legendGlobal: $("#legend-global_browse"),
    legendFrame: $("#legend-frame_inspect"),
    nowClipTime: $("#now-clip-time"),
    nowClipText: $("#now-clip-text"),
    runStatIter: $("#run-stat-iter"),
    runStatTools: $("#run-stat-tools"),
    runStatTokens: $("#run-stat-tokens"),
    runStatTime: $("#run-stat-time"),
    log: $("#log"),
    btnClearLog: $("#btn-clear-log"),
    toastContainer: $("#toast-container"),
    helpModal: $("#help-modal"),
    btnHelp: $("#btn-help"),
    btnHelpClose: $("#btn-help-close"),
  };

  // ------------------------------------------------------------------ state
  const state = {
    config: null,
    videos: [],
    current: null,
    videoData: null,
    dataCache: new Map(),
    videoEpoch: 0,
    tab: "build",
    selectedQuestion: null,
    playhead: 0,
    hoverT: null,
    timelineDirty: true,
    lastClipIdx: undefined,
    build: {
      running: false, controller: null, done: false, completed: 0,
      currentStage: null, frames: [], refs: {}, summary: null, mode: "lvbench",
    },
    clipDb: {
      index: null, query: "", matches: [],
    },
    import: {
      running: false, controller: null, url: "", vid: "", title: "",
    },
    agent: {
      running: false, controller: null, iteration: 0, maxIter: 6, toolCalls: 0, tokens: 0,
      startTime: 0, timerId: null, elapsedMs: null, final: null, finalCard: null,
      questionMeta: null, sources: {}, sourceTargets: {},
      iters: new Map(), actions: new Map(),
    },
    overlays: {
      clip_search: [],
      global_browse: [],
      frame_inspect: { ranges: [], frames: [] },
    },
    baseLayer: null,
    baseLayerKey: "",
  };

  // ------------------------------------------------------------------ toast / log
  function toast(msg, kind = "error") {
    const el = document.createElement("div");
    el.className = "toast" + (kind === "info" ? " info" : "");
    el.textContent = msg;
    els.toastContainer.appendChild(el);
    setTimeout(() => {
      el.style.transition = "opacity .3s, transform .3s";
      el.style.opacity = "0";
      el.style.transform = "translateY(8px)";
      setTimeout(() => el.remove(), 320);
    }, 3800);
  }

  function log(text, color = "muted") {
    const line = document.createElement("div");
    line.className = "log-line";
    const now = new Date();
    const ts = `${pad2(now.getHours())}:${pad2(now.getMinutes())}:${pad2(now.getSeconds())}`;
    const hex = LOG_COLORS[color] || LOG_COLORS.muted;
    line.innerHTML = `<span class="log-time">${ts}</span><span class="log-dot" style="background:${hex};box-shadow:0 0 6px ${hex}"></span><span class="log-text">${escapeHtml(text)}</span>`;
    els.log.appendChild(line);
    while (els.log.children.length > 100) els.log.removeChild(els.log.firstChild);
    els.log.scrollTop = els.log.scrollHeight;
  }

  // ------------------------------------------------------------------ NDJSON stream
  async function streamNDJSON(url, body, onEvent, signal) {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal,
    });
    if (!res.ok) {
      let msg = `HTTP ${res.status}`;
      try { const j = await res.json(); msg = j.detail || msg; } catch (_) { /* ignore */ }
      throw new Error(msg);
    }
    if (!res.body) throw new Error("Trình duyệt không hỗ trợ streaming response");
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = "";
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      let idx;
      while ((idx = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, idx).trim();
        buf = buf.slice(idx + 1);
        if (!line) continue;
        let ev;
        try { ev = JSON.parse(line); } catch (e) { console.warn("Bad NDJSON line", line.slice(0, 200)); continue; }
        try { onEvent(ev); } catch (e) { console.error("Event handler error", e, ev); }
      }
    }
    const tail = buf.trim();
    if (tail) { try { onEvent(JSON.parse(tail)); } catch (e) { /* ignore */ } }
  }

  // ------------------------------------------------------------------ ===== TIMELINE / VIDEO =====
  const canvas = els.canvas;
  const ctx = canvas.getContext("2d");
  const video = els.video;

  function niceStep(duration) {
    const steps = [30, 60, 120, 300, 600, 900, 1800, 3600];
    for (const s of steps) if (duration / s <= 6) return s;
    return 3600;
  }
  function fmtTick(sec) {
    const w = Math.round(sec);
    const h = Math.floor(w / 3600), m = Math.floor((w % 3600) / 60), s = w % 60;
    return h > 0 ? `${h}:${pad2(m)}:${pad2(s)}` : `${m}:${pad2(s)}`;
  }
  function roundRect(c, x, y, w, h, r) {
    if (c.roundRect) { c.beginPath(); c.roundRect(x, y, w, h, r); return; }
    c.beginPath();
    c.moveTo(x + r, y);
    c.arcTo(x + w, y, x + w, y + h, r);
    c.arcTo(x + w, y + h, x, y + h, r);
    c.arcTo(x, y + h, x, y, r);
    c.arcTo(x, y, x + w, y, r);
    c.closePath();
  }

  function rebuildBaseLayer() {
    const w = canvas.clientWidth || 380;
    const h = TL_H;
    const dpr = window.devicePixelRatio || 1;
    const key = `${w}|${h}|${dpr}|${state.current?.id || ""}|${state.current?.duration_secs || 0}|${state.videoData?.clips?.length || 0}`;
    if (state.baseLayer && state.baseLayerKey === key) return;
    state.baseLayerKey = key;
    const off = document.createElement("canvas");
    off.width = Math.round(w * dpr);
    off.height = Math.round(h * dpr);
    const b = off.getContext("2d");
    b.setTransform(dpr, 0, 0, dpr, 0, 0);
    b.clearRect(0, 0, w, h);
    roundRect(b, 4, 4, w - 8, h - 8, 9);
    b.fillStyle = "#ffffff";
    b.fill();
    b.strokeStyle = "#e2e5ec";
    b.lineWidth = 1;
    b.stroke();
    const dur = state.current?.duration_secs || 0;
    const x0 = 6, trackW = w - 12;
    if (dur > 0 && state.videoData?.clips?.length) {
      const clips = state.videoData.clips;
      const bandY = 26, bandBottom = h - 22;
      for (let i = 0; i < clips.length; i++) {
        const c = clips[i];
        const x1 = x0 + (c.start / dur) * trackW;
        const x2 = x0 + (Math.min(c.end, dur) / dur) * trackW;
        const ww = Math.max(0.6, x2 - x1 - 0.4);
        b.fillStyle = i % 2 === 0 ? "rgba(15,23,42,0.06)" : "rgba(15,23,42,0.025)";
        b.fillRect(x1, bandY, ww, bandBottom - bandY);
      }
    }
    if (dur > 0) {
      const step = niceStep(dur);
      b.font = '9px "JetBrains Mono", monospace';
      b.textBaseline = "bottom";
      for (let t = 0; t <= dur + 0.001; t += step) {
        const x = x0 + (Math.min(t, dur) / dur) * trackW;
        b.strokeStyle = "rgba(15,23,42,0.07)";
        b.lineWidth = 1;
        b.beginPath();
        b.moveTo(x, 22);
        b.lineTo(x, h - 16);
        b.stroke();
        const label = fmtTick(t);
        const tw = b.measureText(label).width;
        const lx = Math.min(Math.max(x - (t === 0 ? 0 : tw / 2), 8), w - tw - 8);
        b.fillStyle = "rgba(15,23,42,0.55)";
        b.fillText(label, lx, h - 6);
      }
    } else {
      b.font = '10px "JetBrains Mono", monospace';
      b.fillStyle = "rgba(15,23,42,0.45)";
      b.textAlign = "center";
      b.fillText("Đang tải timeline…", w / 2, h / 2 + 4);
      b.textAlign = "left";
    }
    state.baseLayer = off;
  }

  function drawTimeline() {
    const w = canvas.clientWidth || 380;
    const h = TL_H;
    const dpr = window.devicePixelRatio || 1;
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      canvas.style.height = h + "px";
      state.baseLayerKey = "";
    }
    rebuildBaseLayer();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(state.baseLayer, 0, 0);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const dur = state.current?.duration_secs || 0;
    if (dur <= 0) return;
    const x0 = 6, trackW = w - 12;
    const toX = (t) => x0 + Math.max(0, Math.min(1, t / dur)) * trackW;
    const bandY = 26, bandH = h - 22 - bandY;

    // Global Browse: violet ticks at sampled frame times (or haze for legacy clip ranges)
    if (state.overlays.global_browse.length) {
      for (const o of state.overlays.global_browse) {
        const x1 = toX(o.start), x2 = toX(o.end);
        if (Math.abs(o.end - o.start) < 0.01) {
          ctx.fillStyle = "rgba(124,58,237,0.7)";
          ctx.fillRect(x1 - 0.75, bandY, 1.5, bandH);
        } else {
          ctx.fillStyle = "rgba(124,58,237,0.14)";
          ctx.fillRect(x1, bandY, Math.max(2, x2 - x1), bandH);
        }
      }
    }
    // Clip Search: cyan bars, stronger score = brighter
    if (state.overlays.clip_search.length) {
      const maxS = Math.max(...state.overlays.clip_search.map((o) => o.score), 0.0001);
      for (const o of state.overlays.clip_search) {
        const x1 = toX(o.start), x2 = toX(o.end);
        const alpha = 0.18 + 0.36 * Math.max(0, Math.min(1, o.score / maxS));
        const bw = Math.max(2.5, x2 - x1);
        ctx.fillStyle = `rgba(2,132,199,${alpha.toFixed(3)})`;
        roundRect(ctx, x1, bandY, bw, bandH, 2);
        ctx.fill();
        ctx.fillStyle = "rgba(3,105,161,0.95)";
        ctx.fillRect(x1, bandY, bw, 2.5);
      }
    }
    // Frame Inspect: amber ranges + frame dots
    const fi = state.overlays.frame_inspect;
    if (fi.ranges.length) {
      for (const r of fi.ranges) {
        const x1 = toX(r.start), x2 = toX(r.end);
        ctx.fillStyle = "rgba(180,83,9,0.10)";
        ctx.fillRect(x1, bandY, Math.max(2, x2 - x1), bandH);
        ctx.strokeStyle = "rgba(180,83,9,0.6)";
        ctx.lineWidth = 1.25;
        ctx.beginPath();
        ctx.moveTo(x1, bandY - 3); ctx.lineTo(x1, bandY + bandH + 3);
        ctx.moveTo(x2, bandY - 3); ctx.lineTo(x2, bandY + bandH + 3);
        ctx.stroke();
      }
    }
    if (fi.frames.length) {
      for (const t of fi.frames) {
        const x = toX(t);
        ctx.strokeStyle = "rgba(180,83,9,0.65)";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(x, bandY + bandH - 8);
        ctx.lineTo(x, bandY + bandH);
        ctx.stroke();
        ctx.fillStyle = "#b45309";
        ctx.beginPath();
        ctx.arc(x, bandY + bandH - 12, 2.1, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    // hover line
    if (state.hoverT != null) {
      const hx = toX(state.hoverT);
      ctx.strokeStyle = "rgba(15,23,42,0.35)";
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(hx, 18);
      ctx.lineTo(hx, h - 18);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    // playhead
    const px = toX(state.playhead || 0);
    ctx.save();
    ctx.shadowColor = "rgba(15,23,42,0.25)";
    ctx.shadowBlur = 8;
    ctx.strokeStyle = "#18181b";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(px, 16);
    ctx.lineTo(px, h - 14);
    ctx.stroke();
    ctx.fillStyle = "#18181b";
    ctx.beginPath();
    ctx.arc(px, 16, 3.6, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    ctx.strokeStyle = "rgba(8,145,178,0.8)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(px, 16, 6.5, 0, Math.PI * 2);
    ctx.stroke();
  }

  function findClipAt(t) {
    const clips = state.videoData?.clips || [];
    let lo = 0, hi = clips.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const c = clips[mid];
      if (t < c.start) hi = mid - 1;
      else if (t >= c.end) lo = mid + 1;
      else return c;
    }
    return null;
  }

  function updateTimeUI(t) {
    els.timeCurrent.textContent = fmtHMS(t);
  }

  function updateNowClip(t, force = false) {
    const clip = findClipAt(t);
    const idx = clip ? clip.i : -1;
    if (!force && idx === state.lastClipIdx) return;
    state.lastClipIdx = idx;
    if (!state.videoData) return;
    if (clip) {
      els.nowClipTime.textContent = `${clip.hms_start} → ${clip.hms_end}`;
      els.nowClipTime.style.color = "#0369a1";
      els.nowClipText.textContent = clip.text;
      els.nowClipText.classList.remove("expanded");
    } else {
      els.nowClipTime.textContent = `${fmtHMS(t)} → ${fmtHMS(t + 5)}`;
      els.nowClipTime.style.color = "#71717a";
      els.nowClipText.textContent = "Không có clip/caption tại thời điểm này.";
      els.nowClipText.classList.remove("expanded");
    }
  }

  function seekTo(t, play = false) {
    if (!state.current) return;
    const dur = state.current.duration_secs || video.duration || 0;
    t = Math.max(0, Math.min(Number(t) || 0, dur || Number(t) || 0));
    try { video.currentTime = t; } catch (_) { /* metadata chưa sẵn sàng */ }
    if (play) { video.play().catch(() => {}); } else { video.pause(); }
    state.playhead = t;
    state.timelineDirty = true;
    updateTimeUI(t);
    updateNowClip(t);
  }

  function showTimelineTip(t, clientXInWrap, wrapW) {
    const tip = els.timelineTip;
    const clip = findClipAt(t);
    const hms = fmtHMS(t);
    tip.innerHTML = `<b>${hms}</b><span>${clip ? escapeHtml(clip.text.slice(0, 180)) : "Không có caption"}</span>`;
    tip.classList.remove("hidden");
    const tipW = Math.min(250, wrapW - 12);
    let left = clientXInWrap + 12;
    if (left + tipW > wrapW - 4) left = Math.max(4, clientXInWrap - tipW - 12);
    tip.style.left = left + "px";
    tip.style.top = "8px";
    tip.style.maxWidth = tipW + "px";
  }

  let tlSeeking = false;

  function tlTimeFromEvent(e) {
    const rect = canvas.getBoundingClientRect();
    const frac = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const dur = state.current?.duration_secs || 0;
    return { t: frac * dur, rect };
  }

  // ------------------------------------------------------------------ rAF loop
  function rafLoop() {
    if (state.current && video && !video.paused && !video.ended) {
      const t = video.currentTime || 0;
      if (Math.abs(t - state.playhead) > 0.001) {
        state.playhead = t;
        state.timelineDirty = true;
        updateTimeUI(t);
        updateNowClip(t);
      }
    }
    if (state.timelineDirty) {
      state.timelineDirty = false;
      drawTimeline();
    }
    requestAnimationFrame(rafLoop);
  }

  // ------------------------------------------------------------------ overlays / legend
  function clearOverlays() {
    state.overlays.clip_search = [];
    state.overlays.global_browse = [];
    state.overlays.frame_inspect = { ranges: [], frames: [] };
    updateLegend();
    state.timelineDirty = true;
  }
  function updateLegend() {
    const cs = state.overlays.clip_search.length;
    const gb = state.overlays.global_browse.length;
    const fi = state.overlays.frame_inspect.frames.length;
    els.legendClip.textContent = cs ? String(cs) : "";
    els.legendGlobal.textContent = gb ? String(gb) : "";
    els.legendFrame.textContent = fi ? String(fi) : "";
    $$(".legend-item", els.legend).forEach((item) => {
      const kind = item.dataset.kind;
      if (!kind) return;
      const active = kind === "clip_search" ? cs > 0 : kind === "global_browse" ? gb > 0 : fi > 0;
      item.classList.toggle("active", active);
    });
  }
  function addClipSearchOverlay(results) {
    for (const r of results) {
      const existing = state.overlays.clip_search.find((o) => o.i === r.i);
      if (existing) {
        if (r.score > existing.score) { existing.score = r.score; existing.start = r.start; existing.end = r.end; }
      } else {
        state.overlays.clip_search.push({ i: r.i, start: r.start, end: r.end, score: r.score });
      }
    }
    updateLegend();
    state.timelineDirty = true;
  }
  function addGlobalBrowseOverlay(results) {
    for (const r of results) {
      const existing = state.overlays.global_browse.find((o) => o.i === r.i);
      if (!existing) state.overlays.global_browse.push({ i: r.i, start: r.start, end: r.end, score: r.score });
    }
    updateLegend();
    state.timelineDirty = true;
  }
  function addGlobalBrowseFrameOverlay(frames) {
    for (const f of frames || []) {
      const key = `f_${Number(f.t).toFixed(2)}`;
      if (!state.overlays.global_browse.some((o) => o.i === key)) {
        state.overlays.global_browse.push({ i: key, start: Number(f.t), end: Number(f.t), score: 1 });
      }
    }
    updateLegend();
    state.timelineDirty = true;
  }
  function addFrameInspectOverlay(frames, ranges) {
    const fi = state.overlays.frame_inspect;
    for (const r of ranges || []) {
      if (!fi.ranges.some((x) => Math.abs(x.start - r.start) < 0.01 && Math.abs(x.end - r.end) < 0.01)) {
        fi.ranges.push({ start: r.start, end: r.end });
      }
    }
    for (const f of frames || []) {
      if (!fi.frames.some((t) => Math.abs(t - f.t) < 0.01)) fi.frames.push(f.t);
    }
    fi.frames.sort((a, b) => a - b);
    updateLegend();
    state.timelineDirty = true;
  }

  // ------------------------------------------------------------------ sidebar
  function renderVideoList() {
    els.videoCount.textContent = state.videos.length;
    els.videoList.innerHTML = "";
    for (const v of state.videos) {
      const item = document.createElement("div");
      item.className = "video-item" + (state.current?.id === v.id ? " selected" : "");
      item.dataset.vid = v.id;
      const displayTitle = v.title && v.title !== v.id ? v.title : v.id;
      item.title = v.title && v.title !== v.id ? `${v.title} · ${v.id}` : v.id;
      const typeLabel = v.origin === "youtube" ? "YouTube" : v.type;
      item.innerHTML = `
        <img class="vid-cover" src="${v.cover_url}" alt="" loading="lazy" />
        <div class="vid-info">
          <div class="vid-id">${escapeHtml(displayTitle)}</div>
          <div class="vid-meta">
            <span>${escapeHtml(typeLabel)}</span><span class="sep">·</span>
            <span>${escapeHtml(v.duration_hms)}</span><span class="sep">·</span>
            <span>${fmtInt(v.clips_count)} clip</span>
          </div>
        </div>
        ${(v.built || v.db_cached) ? '<span class="vid-built" title="CSDL đã có trong cache"></span>' : ""}`;
      item.addEventListener("click", () => selectVideo(v.id));
      els.videoList.appendChild(item);
    }
  }

  function updateSidebarSelection() {
    $$(".video-item", els.videoList).forEach((item) => {
      item.classList.toggle("selected", item.dataset.vid === state.current?.id);
    });
  }

  function markVideoBuilt(vid) {
    const v = state.videos.find((x) => x.id === vid);
    if (v) v.built = true;
    const item = $(`.video-item[data-vid="${CSS.escape(vid)}"]`, els.videoList);
    if (item && !item.querySelector(".vid-built")) {
      const dot = document.createElement("span");
      dot.className = "vid-built";
      dot.title = "CSDL đã có trong cache";
      item.appendChild(dot);
    }
  }

  function clearPresetSelection() {
    $$(".preset-item", els.presetList).forEach((el) => el.classList.remove("selected"));
  }

  function renderPresets() {
    const qs = state.videoData?.questions || [];
    els.presetList.innerHTML = "";
    if (!qs.length) {
      els.presetList.innerHTML = '<div class="preset-empty">Video này chưa có câu hỏi mẫu — bạn vẫn có thể tự nhập câu hỏi ở ô phía trên.</div>';
      return;
    }
    qs.slice(0, 8).forEach((q) => {
      const item = document.createElement("div");
      item.className = "preset-item" + (state.selectedQuestion?.uid === q.uid ? " selected" : "");
      item.dataset.uid = q.uid;
      const type = (q.qtypes && q.qtypes[0]) || "question";
      item.innerHTML = `
        <div class="preset-top">
          <span class="preset-type" title="${escapeHtml(type)}">${escapeHtml(qtypeVi(type))}</span>
          <span class="preset-uid">#${escapeHtml(q.uid)}</span>
        </div>
        <div class="preset-stem">${escapeHtml(q.stem)}</div>`;
      item.addEventListener("click", () => choosePreset(q));
      els.presetList.appendChild(item);
    });
  }

  function renderSelectedQInfo() {
    const q = state.selectedQuestion;
    if (!q) {
      els.selectedQInfo.classList.add("hidden");
      els.selectedQInfo.innerHTML = "";
      return;
    }
    els.selectedQInfo.classList.remove("hidden");
    const tags = (q.qtypes || []).map((t) => `<span class="sel-tag" title="${escapeHtml(t)}">${escapeHtml(qtypeVi(t))}</span>`).join("");
    els.selectedQInfo.innerHTML = `<span class="sel-tag">Câu hỏi mẫu #${escapeHtml(q.uid)}</span>${tags}<span>Đáp án chuẩn và mốc bằng chứng sẽ hiện sau khi Agent trả lời.</span>`;
  }

  function autoResizeQuestion() {
    if (els.composer.classList.contains("compact")) return;
    const ta = els.questionInput;
    ta.style.height = "auto";
    const next = Math.min(Math.max(ta.scrollHeight + 2, 44), 300);
    ta.style.height = next + "px";
    ta.style.overflowY = ta.scrollHeight > 300 ? "auto" : "hidden";
  }

  function choosePreset(q) {
    state.selectedQuestion = q;
    els.questionInput.value = els.composer.classList.contains("compact") ? q.question.replace(/\s+/g, " ") : q.question;
    renderSelectedQInfo();
    clearPresetSelection();
    const item = $(`.preset-item[data-uid="${CSS.escape(String(q.uid))}"]`, els.presetList);
    if (item) item.classList.add("selected");
    updateAskButton();
    switchTab("agent");
    autoResizeQuestion();
    log(`📌 Đã điền câu hỏi mẫu #${q.uid} — bấm Chạy Agent Realtime để bắt đầu`, "cyan");
    setTimeout(() => { autoResizeQuestion(); els.questionInput.focus(); }, 60);
  }

  function updateAskButton() {
    els.btnAsk.disabled = state.agent.running || !state.current || !els.questionInput.value.trim();
  }

  function updateHeader() {
    const v = state.current;
    if (!v) return;
    const title = v.title && v.title !== v.id ? v.title : v.id;
    const shortTitle = title.length > 42 ? title.slice(0, 42) + "…" : title;
    const isYt = v.origin === "youtube";
    els.topVideoTitle.textContent = shortTitle;
    els.videoKicker.textContent = `VIDEO · ${isYt ? "YOUTUBE" : String(v.type).toUpperCase()} · ${v.duration_hms} · ${fmtInt(v.clips_count)} CLIP`;
    els.videoTitle.textContent = title;
    els.videoTitle.title = v.id;
    els.videoType.textContent = isYt ? "youtube" : v.type;
    els.videoDuration.textContent = `⏱ ${v.duration_hms}`;
    els.videoClips.textContent = `${fmtInt(v.clips_count)} clip`;
    els.videoRes.textContent = `${v.width}×${v.height} · ${v.size_mb} MB`;
    els.playerVid.textContent = v.id;
    els.playerType.textContent = isYt ? "youtube" : v.type;
    els.videoDesc.innerHTML = isYt
      ? `Video YouTube <b>${escapeHtml(shortTitle)}</b> · ${escapeHtml(v.duration_hms)}. CSDL riêng gồm <b>${fmtInt(v.clips_count)} clip ${v.clip_secs || 5} giây</b> do VLM mô tả trực tiếp và <b>${fmtInt(v.subjects_count)} đối tượng</b> theo dõi. Bạn có thể hỏi Agent bằng câu hỏi tự do.`
      : `CSDL gồm <b>${fmtInt(v.clips_count)} clip 5 giây</b> có mô tả của GPT-4.1 (LVBench 4.1) và <b>${fmtInt(v.subjects_count)} đối tượng</b> theo dõi xuyên suốt video. Agent dùng 3 tool để tìm bằng chứng và trả lời có căn cứ.`;
    els.statClips.textContent = fmtInt(v.clips_count);
    els.statSubjects.textContent = fmtInt(v.subjects_count);
    els.statDim.textContent = v.dim ? `${v.dim}d` : "–";
    els.statDb.textContent = v.db_cached && v.db_size_human ? v.db_size_human : "–";
    els.timeTotal.textContent = v.duration_hms;
    els.timeCurrent.textContent = "00:00:00";
  }

  // ------------------------------------------------------------------ rail / drawer / report helpers
  function syncRail() {
    const drawerOpen = els.libraryDrawer.classList.contains("open");
    const agentActive = state.tab === "agent" && !drawerOpen;
    els.railLibrary.classList.toggle("active", !agentActive);
    els.railPresets.classList.toggle("active", agentActive);
  }
  function openDrawer() {
    els.libraryDrawer.classList.add("open");
    els.drawerBackdrop.classList.remove("hidden");
    syncRail();
  }
  function closeDrawer() {
    els.libraryDrawer.classList.remove("open");
    els.drawerBackdrop.classList.add("hidden");
    syncRail();
  }
  function toggleDrawer() {
    if (els.libraryDrawer.classList.contains("open")) closeDrawer(); else openDrawer();
  }
  function setPresetsVisible(show) {
    els.presetsSection.classList.toggle("hidden", !show);
  }

  // ------------------------------------------------------------------ YouTube import
  function setImportNotice(show, title, sub, kind = "") {
    if (!els.importNotice) return;
    els.importNotice.classList.toggle("hidden", !show);
    els.importNotice.classList.remove("error");
    if (kind === "error") els.importNotice.classList.add("error");
    if (title != null) els.importNoticeTitle.textContent = title;
    if (sub != null) els.importNoticeSub.textContent = sub;
  }

  function abortImport() {
    if (state.import.controller) {
      try { state.import.controller.abort(); } catch (_) { /* ignore */ }
      state.import.controller = null;
    }
    if (state.import.running) log("■ Đã dừng import YouTube", "amber");
    state.import.running = false;
    if (els.btnYtImport) els.btnYtImport.disabled = false;
  }

  function renderDownloadSkeleton(ev) {
    const body = document.getElementById("body-probe");
    if (!body) return;
    const title = ev.title || state.import.title || "";
    const uploader = ev.uploader || "";
    body.innerHTML = `
      <div class="dl-box">
        <div class="dl-top">
          <span class="pill live">YouTube</span>
          <span class="mono" style="font-size:9.5px;color:var(--muted)">${escapeHtml(ev.video || state.import.vid || "")}</span>
          <span class="dl-title">${escapeHtml(title)}</span>
        </div>
        <div class="dl-meta muted small">${escapeHtml(uploader || "YouTube")} · ~${fmtHMS(ev.duration_est || 0)} · tải bằng yt-dlp (ưu tiên 360p)</div>
        <div class="progress-row">
          <div class="progress-track"><i id="dl-bar" style="width:0%"></i></div>
          <div class="progress-count" id="dl-pct">0%</div>
        </div>
        <div class="dl-stats" id="dl-stats">Đang kết nối tới YouTube…</div>
      </div>`;
  }

  function updateDownloadUI(ev) {
    const bar = document.getElementById("dl-bar");
    const pct = document.getElementById("dl-pct");
    const stats = document.getElementById("dl-stats");
    if (!bar || !pct || !stats) return;
    if (ev.pct != null) {
      bar.style.width = `${Math.max(0, Math.min(100, Number(ev.pct)))}%`;
      pct.textContent = `${Number(ev.pct).toFixed(0)}%`;
    }
    const parts = [];
    const dl = Number(ev.downloaded_mb || 0);
    const tot = Number(ev.total_mb || 0);
    parts.push(tot ? `${dl.toFixed(2)} / ${tot.toFixed(2)} MB` : `${dl.toFixed(2)} MB`);
    if (ev.speed_mbps) parts.push(`${Number(ev.speed_mbps).toFixed(2)} MB/s`);
    if (ev.eta_s != null) parts.push(`còn ~${fmtEta(ev.eta_s)}`);
    stats.textContent = "Đang tải video… " + parts.join(" · ");
  }

  async function refreshVideosAndSelect(vid) {
    try {
      const res = await fetch("/api/videos");
      if (res.ok) {
        const data = await res.json();
        state.videos = data.videos || [];
        renderVideoList();
      }
    } catch (_) { /* ignore */ }
    const target = state.videos.find((v) => v.id === vid);
    if (!target) return;
    if (state.current && state.current.id === vid && state.videoData) {
      updateHeader();
      updateSidebarSelection();
      switchTab("build");
    } else {
      await selectVideo(vid);
    }
  }

  function renderImportedCompletedBuild(ov, data) {
    const vid = ov.id;
    const clips = data.clips || [];
    const total = clips.length;
    const dim = ov.dim || data.overview?.dim || null;
    const clipSecs = ov.clip_secs || data.clip_secs || 5;
    const segTitle = document.querySelector("#stage-segment .stage-title");
    const segTech = document.querySelector("#stage-segment .stage-tech");
    const capDesc = document.querySelector("#stage-caption .stage-desc");
    const capTech = document.querySelector("#stage-caption .stage-tech");
    if (segTitle) segTitle.textContent = `Chia clip ${clipSecs} giây`;
    if (segTech) segTech.textContent = `${clipSecs} giây / clip · tự động`;
    if (capDesc) capDesc.textContent = "VLM xem khung hình và viết mô tả trực tiếp cho toàn bộ clip của video mới.";
    if (capTech) capTech.textContent = "VLM · mô tả từng clip";
    state.build.mode = "youtube";
    state.build.done = true;
    state.build.completed = STAGE_DEFS.length;
    state.build.summary = {
      video: vid, title: ov.title || vid, clips_count: total, subjects_count: ov.subjects_count,
      dim, db_size_human: ov.db_size_human, db_path: ov.db_file, clip_secs: clipSecs, origin: "youtube",
    };
    STAGE_DEFS.forEach((s) => setStageStatus(s.id, "done", "✓ đã xong"));
    updateBuildProgress();
    const bodyProbe = document.getElementById("body-probe");
    if (bodyProbe) {
      const tiles = [
        ["Thời lượng", ov.duration_hms], ["Khung hình", `${ov.width}×${ov.height}`],
        ["FPS gốc", String(ov.fps)], ["Dung lượng", `${ov.size_mb} MB`],
        ["Số clip", fmtInt(total)], ["Đối tượng", fmtInt(ov.subjects_count)],
      ];
      bodyProbe.innerHTML = `<div class="meta-grid">${tiles.map(([k, v]) => `<div class="meta-tile"><small>${escapeHtml(k)}</small><b>${escapeHtml(v)}</b></div>`).join("")}</div><div class="stage-note">Nguồn: <b>YouTube · ${escapeHtml(ov.title || vid)}</b> · đã tải bằng yt-dlp và xử lý trực tiếp khi import.</div>`;
    }
    const bodyFrames = document.getElementById("body-frames");
    if (bodyFrames) {
      const dur = ov.duration_secs || 1;
      const times = Array.from({ length: 12 }, (_, i) => Math.round(((i + 0.5) * dur / 12) * 100) / 100);
      bodyFrames.innerHTML = `<div class="filmstrip">${times.map((t) => `<div class="frame-thumb" data-seek="${t}" data-play="0" title="Xem khung ${fmtHMS(t)}"><img src="/api/frame/${encodeURIComponent(vid)}.jpg?t=${t}" loading="lazy" alt="" /><span class="frame-time">${fmtHMS(t)}</span></div>`).join("")}</div><div class="stage-note">Video YouTube đã được trích khung khi import. <b>Bấm vào khung để tua video.</b></div>`;
    }
    const bodySeg = document.getElementById("body-segment");
    if (bodySeg) {
      const blocks = Array.from({ length: 48 }, () => '<div class="seg-block"></div>').join("");
      const idxs = [...new Set([0, Math.floor(total / 4), Math.floor(total / 2), Math.floor((3 * total) / 4)])].filter((i) => i >= 0 && i < total);
      bodySeg.innerHTML = `<div class="segment-stats"><span class="stat-pill">Số clip <b>${fmtInt(total)}</b></span><span class="stat-pill">Độ dài clip <b>${clipSecs}s</b></span><span class="stat-pill">Độ phủ <b>100%</b></span></div><div class="segment-bar">${blocks}</div><div class="sample-list">${idxs.map((i) => { const c = clips[i]; return `<div class="sample-clip" data-seek="${c.start}" data-play="0"><span class="time-badge">${escapeHtml(c.hms_start)} → ${escapeHtml(c.hms_end)}</span><span class="sample-text">${escapeHtml(c.text.slice(0, 160))}</span></div>`; }).join("")}</div>`;
    }
    const bodyCap = document.getElementById("body-caption");
    if (bodyCap) {
      const sampleClips = clips.slice(0, 3);
      const subj = (data.subject_samples || []).slice(0, 8).map((s) => `<span class="chip">${escapeHtml(s.name)}</span>`).join("");
      bodyCap.innerHTML = `<div class="stage-note">Toàn bộ <b>${fmtInt(total)} clip</b> đã được VLM mô tả trực tiếp khi import (${clipSecs}s / clip).</div><div class="caption-feed">${sampleClips.map((c) => `<div class="feed-item" data-seek="${c.start}" data-play="0"><span class="time-badge">${escapeHtml(c.hms_start)} → ${escapeHtml(c.hms_end)}</span><span class="sample-text">${escapeHtml(c.text.slice(0, 200))}</span></div>`).join("")}</div>${subj ? `<div class="subject-chips">${subj}${ov.subjects_count > 8 ? `<span class="chip more">+${ov.subjects_count - 8} nữa</span>` : ""}</div>` : ""}`;
    }
    const bodyEmb = document.getElementById("body-embed");
    if (bodyEmb) {
      bodyEmb.innerHTML = `<div class="embed-wrap"><div class="progress-row"><div class="progress-track"><i style="width:100%"></i></div><div class="progress-count">${fmtInt(total)} / ${fmtInt(total)} clip</div></div><div class="embed-meta"><b>${dim || "?"} chiều</b><span>${escapeHtml(shortModel(state.config.embed_model))}</span><span class="pill cache">đã lưu cache</span></div></div>`;
    }
    const bodyIdx = document.getElementById("body-index");
    if (bodyIdx) {
      bodyIdx.innerHTML = `<div class="db-artifact"><div class="db-file-icon">${ICONS.database}</div><div class="db-file-meta"><div class="db-file-name">${escapeHtml(ov.db_file || "database.json")}</div><div class="db-file-sub">NanoVectorDB · cosine · ${fmtInt(total)} bản ghi</div></div><div class="db-stats-mini"><div><small>Kích thước</small><b>${escapeHtml(ov.db_size_human || "—")}</b></div><div><small>Chiều vector</small><b>${dim || "?"}d</b></div></div></div>`;
    }
    els.btnBuild.disabled = true;
    els.btnBuild.textContent = "✓ CSDL đã xây xong";
    setTabBuildState("✓");
    els.statDim.textContent = dim ? `${dim}d` : "–";
    els.statDb.textContent = ov.db_size_human || "–";
    els.buildCta.classList.remove("hidden");
    els.ctaSummary.textContent = `Video YouTube “${ov.title || vid}” · ${fmtInt(total)} clip (${clipSecs}s) · ${fmtInt(ov.subjects_count)} đối tượng · vector ${dim || "?"} chiều · DB ${ov.db_size_human || "—"}. Bạn có thể hỏi Agent bằng câu hỏi tự do.`;
    renderClipDb(true);
  }

  function showImportedCompletedBuild(ov, data) {
    renderImportedCompletedBuild(ov, data);
  }

  async function completeYouTubeImport(p, epoch) {
    state.build.done = true;
    state.build.summary = p;
    state.build.mode = "youtube";
    els.btnBuild.disabled = true;
    els.btnBuild.textContent = "✓ CSDL đã xây xong";
    setTabBuildState("✓");
    setImportNotice(true, `Đã thêm “${p.title || p.video}” từ YouTube`, "Đang mở video & bản đồ CSDL…");
    log(`🎉 Video YouTube sẵn sàng · ${fmtInt(p.clips_count)} clip · ${fmtInt(p.subjects_count)} đối tượng · ${p.db_size_human} · ${((p.elapsed_ms || 0) / 1000).toFixed(1)}s`, "emerald");
    try {
      const res = await fetch("/api/videos");
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (epoch !== state.videoEpoch) return;
      state.videos = data.videos || [];
      renderVideoList();
      const overview = state.videos.find((v) => v.id === p.video);
      if (!overview) throw new Error("Không tìm thấy video mới trong thư viện");
      const dres = await fetch(`/api/videos/${p.video}/data`);
      if (!dres.ok) throw new Error("Không tải được dữ liệu video mới");
      const vdata = await dres.json();
      if (epoch !== state.videoEpoch) return;
      // adopt the new video without resetting the completed build UI
      state.current = { ...overview, ...(vdata.overview || {}) };
      state.videoData = vdata;
      state.dataCache.set(p.video, vdata);
      state.clipDb = { index: null, query: "", matches: [] };
      if (els.clipDbSearch) els.clipDbSearch.value = "";
      state.selectedQuestion = null;
      state.playhead = 0;
      state.hoverT = null;
      state.lastClipIdx = undefined;
      state.baseLayerKey = "";
      state.timelineDirty = true;
      els.questionInput.value = "";
      els.selectedQInfo.classList.add("hidden");
      els.selectedQInfo.innerHTML = "";
      resetAgentUI();
      updateHeader();
      updateSidebarSelection();
      renderPresets();
      renderSelectedQInfo();
      updateAskButton();
      video.pause();
      video.src = `/api/video/${p.video}`;
      video.poster = overview.cover_url;
      video.load();
      updateTimeUI(0);
      updateNowClip(0, true);
      els.statDim.textContent = p.dim ? `${p.dim}d` : "–";
      els.statDb.textContent = p.db_size_human || "–";
      markVideoBuilt(p.video);
      els.buildCta.classList.remove("hidden");
      els.ctaSummary.textContent = `Video YouTube “${p.title || p.video}” · ${fmtInt(p.clips_count)} clip (${p.clip_secs || 5}s) · ${fmtInt(p.subjects_count)} đối tượng · vector ${p.dim} chiều · DB ${p.db_size_human}. Bạn có thể hỏi Agent bằng câu hỏi tự do.`;
      els.importNotice.classList.add("hidden");
      els.ytUrl.value = "";
      renderClipDb(true);
      log(`🗂 CSDL theo clip của “${p.title || p.video}” đã sẵn sàng`, "cyan");
      scrollStageIntoView("index");
      toast(`Đã thêm video YouTube “${p.title || p.video}” — CSDL sẵn sàng!`, "info");
    } catch (e) {
      if (epoch !== state.videoEpoch) return;
      setImportNotice(true, "Video đã xử lý nhưng chưa mở được trong giao diện", e.message, "error");
      toast("Không mở được video mới: " + e.message);
      log("✕ " + e.message, "rose");
    }
  }

  function handleImportEvent(ev, epoch) {
    if (epoch !== state.videoEpoch) return;
    switch (ev.type) {
      case "import_meta":
        state.import.vid = ev.video || "";
        state.import.title = ev.title || "";
        setImportNotice(true, `Đang thêm “${ev.title || ev.video}” từ YouTube`, `${ev.video} · ${ev.uploader || "YouTube"} · ~${fmtHMS(ev.duration_est || 0)}`);
        log(`▶ YouTube: ${ev.title || ev.video} · ${ev.video}`, "cyan");
        break;
      case "download_start":
        renderDownloadSkeleton(ev);
        break;
      case "download_progress":
        updateDownloadUI(ev);
        break;
      case "download_done":
        log(`⬇️ Tải xong video · ${(Number(ev.bytes || 0) / 1e6).toFixed(2)} MB`, "cyan");
        break;
      case "import_status":
        if (ev.label) setImportNotice(true, els.importNoticeTitle.textContent, ev.label);
        break;
      case "already_exists":
        state.import.running = false;
        if (els.btnYtImport) els.btnYtImport.disabled = false;
        els.importNotice.classList.add("hidden");
        els.btnBuild.disabled = false;
        els.btnBuild.textContent = "⚡ Xây dựng CSDL";
        setTabBuildState("");
        toast(ev.message || "Video đã có trong thư viện — đang mở video.", "info");
        log("ℹ " + (ev.message || "Video đã tồn tại"), "amber");
        refreshVideosAndSelect(ev.video);
        break;
      case "build_done":
        completeYouTubeImport(ev.payload || {}, epoch);
        break;
      case "error":
        handleBuildEvent(ev, epoch);
        setImportNotice(true, "Không import được video YouTube", ev.message || "Có lỗi xảy ra", "error");
        break;
      default:
        handleBuildEvent(ev, epoch);
        break;
    }
  }

  async function startYouTubeImport(rawUrl) {
    const url = normalizeYouTubeUrl(rawUrl);
    if (!url) {
      els.ytUrl.classList.remove("shake");
      void els.ytUrl.offsetWidth;
      els.ytUrl.classList.add("shake");
      toast("Link YouTube không hợp lệ. Hãy dán link dạng https://www.youtube.com/watch?v=… hoặc https://youtu.be/…", "info");
      els.ytUrl.focus();
      return;
    }
    if (state.import.running) {
      toast("Đang import một video khác — hãy đợi hoàn tất nhé.", "info");
      return;
    }
    closeDrawer();
    abortBuild();
    abortAgent();
    resetBuildUI();
    resetAgentUI();
    state.build.mode = "youtube";
    state.import.running = true;
    state.import.url = url;
    state.import.vid = "";
    state.import.title = "";
    const controller = new AbortController();
    state.import.controller = controller;
    const epoch = state.videoEpoch;
    els.btnYtImport.disabled = true;
    els.btnBuild.disabled = true;
    els.btnBuild.textContent = "⏳ Đang import…";
    setTabBuildState('<span class="tab-spinner"></span>');
    setImportNotice(true, "Đang thêm video từ YouTube…", url);
    switchTab("build");
    log("▶ Bắt đầu import video từ YouTube", "cyan");
    log(`🔗 ${url}`, "muted");
    window.scrollTo({ top: 0, behavior: "smooth" });
    try {
      await streamNDJSON(
        "/api/youtube/build",
        { url },
        (ev) => { if (epoch === state.videoEpoch) handleImportEvent(ev, epoch); },
        controller.signal
      );
    } catch (e) {
      if (e.name === "AbortError") {
        if (epoch === state.videoEpoch) log("■ Đã dừng import YouTube", "amber");
      } else if (epoch === state.videoEpoch) {
        toast("Không import được video YouTube: " + e.message);
        log("✕ Import YouTube lỗi: " + e.message, "rose");
        setImportNotice(true, "Không import được video YouTube", e.message, "error");
        if (state.build.currentStage) markStageError(state.build.currentStage);
      }
    } finally {
      if (epoch === state.videoEpoch) {
        state.import.running = false;
        state.import.controller = null;
        els.btnYtImport.disabled = false;
        if (!state.build.done) {
          els.btnBuild.disabled = false;
          els.btnBuild.textContent = "⚡ Xây dựng CSDL";
          setTabBuildState("");
        }
      }
    }
  }
  function showReportHead(question, qMeta) {
    const q = qMeta;
    els.reportOptions.innerHTML = "";
    if (q) {
      const tags = (q.qtypes || []).map(qtypeVi).filter(Boolean);
      els.reportKicker.textContent = `CÂU HỎI NGHIÊN CỨU · LVBENCH #${q.uid}${tags.length ? " · " + tags.join(" · ").toUpperCase() : ""}`;
      els.reportQuestion.textContent = q.stem || question;
      const opts = q.options || [];
      if (opts.length) {
        els.reportOptions.innerHTML = opts.map((o) => `<div class="option-card"><span class="opt-key mono">${escapeHtml(o.key)}</span><span class="opt-text">${escapeHtml(o.text)}</span></div>`).join("");
        els.reportOptions.classList.remove("hidden");
      } else {
        els.reportOptions.classList.add("hidden");
      }
      els.reportQuestion.classList.toggle("long", (q.stem || "").length > 105);
    } else {
      els.reportKicker.textContent = "CÂU HỎI TỰ DO · KHÔNG CÓ ĐÁP ÁN CHUẨN";
      els.reportQuestion.textContent = question;
      els.reportOptions.classList.add("hidden");
      els.reportQuestion.classList.toggle("long", question.length > 130);
    }
    els.reportHead.classList.remove("hidden");
  }
  function renderSourceCards() {
    const order = ["clip_search_tool", "global_browse_tool", "frame_inspect_tool"];
    const cards = [];
    for (const kind of order) {
      const data = state.agent.sources[kind];
      if (!data) continue;
      const meta = TOOL_META[kind];
      let title, sub, kindLabel;
      if (kind === "clip_search_tool") {
        title = "Tìm clip theo ngữ nghĩa";
        sub = `Top ${data.count} đoạn · cosine ${data.topScore != null ? Number(data.topScore).toFixed(3) : "—"} · ${Number(data.elapsed || 0).toFixed(1)}s`;
        kindLabel = "CLIP SEARCH";
      } else if (kind === "global_browse_tool") {
        title = "Tổng quan toàn video";
        sub = `${data.frameCount || data.count || 0} khung VLM toàn video${data.elapsed ? ` · ${Number(data.elapsed).toFixed(1)}s` : ""} · kèm subject registry`;
        kindLabel = "GLOBAL BROWSE";
      } else {
        title = "Quan sát khung hình";
        sub = `${data.count} khung${data.rangeText ? " · " + data.rangeText : ""}`;
        kindLabel = "FRAME INSPECT";
      }
      cards.push(`
        <div class="source-card" data-kind="${kind}" style="--tool-color:${meta.color}" title="Bấm để xem chi tiết tool này">
          <div class="sc-top"><span class="sc-icon">${meta.icon}</span><span class="sc-kind mono">${escapeHtml(kindLabel)}</span><span class="sc-count mono">${escapeHtml(String(data.count))}</span></div>
          <div class="sc-title">${escapeHtml(title)}</div>
          <div class="sc-sub">${escapeHtml(sub)}</div>
        </div>`);
    }
    els.sourcesGrid.innerHTML = cards.join("");
    $$(".source-card", els.sourcesGrid).forEach((el) => {
      el.addEventListener("click", () => {
        const target = state.agent.sourceTargets[el.dataset.kind];
        if (target && target.isConnected) {
          target.scrollIntoView({ behavior: "smooth", block: "center" });
          target.classList.remove("flash"); void target.offsetWidth; target.classList.add("flash");
        }
      });
    });
  }
  function updateSourceCard(kind, info) {
    state.agent.sources[kind] = { ...(state.agent.sources[kind] || {}), ...info };
    renderSourceCards();
    els.sourcesSection.classList.remove("hidden");
  }

  // ------------------------------------------------------------------ database clip bar (browse clip by clip)
  function clipDbClips() {
    return state.videoData?.clips || [];
  }

  function renderClipDb(reset = false) {
    const clips = clipDbClips();
    const clipSecs = state.current?.clip_secs || state.videoData?.clip_secs || 5;
    const dim = state.current?.dim || state.videoData?.overview?.dim || null;
    if (els.clipDbMeta) {
      els.clipDbMeta.textContent = clips.length
        ? `${fmtInt(clips.length)} clip · ${clipSecs}s / clip · ${dim ? dim + "D" : "chưa nhúng"}`
        : "chưa có dữ liệu clip";
    }
    if (!clips.length) {
      if (els.clipDbBar) els.clipDbBar.innerHTML = "";
      if (els.clipDbDetail) {
        els.clipDbDetail.innerHTML = `<div class="clipdb-empty">${state.current ? "Đang tải danh sách clip…" : "Chọn video để xem CSDL theo từng clip."}</div>`;
      }
      if (els.clipDbSearchCount) els.clipDbSearchCount.textContent = "";
      return;
    }
    if (reset || state.clipDb.index == null || state.clipDb.index < 0 || state.clipDb.index >= clips.length) {
      const firstWithSubjects = clips.findIndex((c) => (c.subjects || []).length > 0);
      state.clipDb.index = firstWithSubjects >= 0 ? firstWithSubjects : 0;
    }
    renderClipDbBar(true);
    renderClipDbDetail();
  }

  function clipDbFiltered() {
    const clips = clipDbClips();
    const q = (state.clipDb.query || "").trim().toLowerCase();
    if (!q) return clips.map((c, idx) => idx);
    const numMatch = q.match(/^#?\s*(\d+)$/);
    if (numMatch) {
      const wanted = Number(numMatch[1]);
      return clips.map((c, idx) => idx).filter((idx) => idx + 1 === wanted || Number(clips[idx].i) + 1 === wanted);
    }
    return clips.map((c, idx) => idx).filter((idx) => {
      const c = clips[idx];
      if ((c.text || "").toLowerCase().includes(q)) return true;
      return (c.subjects || []).some((s) => String(s.label || s.name || "").toLowerCase().includes(q));
    });
  }

  function scrollClipDbActive() {
    const bar = els.clipDbBar;
    if (!bar) return;
    const activeEl = bar.querySelector(".clipdb-item.active");
    if (!activeEl) return;
    const target = activeEl.offsetLeft - bar.clientWidth / 2 + activeEl.clientWidth / 2;
    bar.scrollLeft = Math.max(0, target);
  }

  function renderClipDbBar(scrollActive = false) {
    const bar = els.clipDbBar;
    if (!bar) return;
    const clips = clipDbClips();
    const matches = clipDbFiltered();
    state.clipDb.matches = matches;
    if (els.clipDbSearchCount) {
      const q = (state.clipDb.query || "").trim();
      els.clipDbSearchCount.textContent = q ? `${fmtInt(matches.length)} khớp` : `${fmtInt(clips.length)} clip`;
    }
    if (!matches.length) {
      bar.innerHTML = '<div class="clipdb-bar-empty">Không có clip khớp từ khoá — thử số clip hoặc từ khác.</div>';
      return;
    }
    bar.innerHTML = matches.map((idx) => {
      const c = clips[idx];
      const active = idx === state.clipDb.index;
      const subjCount = (c.subjects || []).length;
      const title = `#${idx + 1} · ${c.hms_start} → ${c.hms_end}${subjCount ? ` · ${subjCount} subject` : ""}`;
      return `<button type="button" class="clipdb-item${active ? " active" : ""}${subjCount ? " has-subjects" : ""}" data-clip-i="${idx}" role="tab" aria-selected="${active ? "true" : "false"}" title="${escapeHtml(title)}"><span class="clipdb-num">#${idx + 1}</span>${subjCount ? '<span class="clipdb-dot" aria-hidden="true"></span>' : ""}</button>`;
    }).join("");
    if (scrollActive) scrollClipDbActive();
  }

  function renderClipDbDetail() {
    const box = els.clipDbDetail;
    if (!box) return;
    const clips = clipDbClips();
    const idx = state.clipDb.index;
    const c = clips[idx];
    if (!c) {
      box.innerHTML = '<div class="clipdb-empty">Chọn một clip trên thanh để xem chi tiết.</div>';
      return;
    }
    const clipSecs = state.current?.clip_secs || state.videoData?.clip_secs || Math.round((c.end - c.start) || 5);
    const dim = state.current?.dim || state.videoData?.overview?.dim || null;
    const dbSize = state.current?.db_size_human || state.build.summary?.db_size_human || "";
    const subs = c.subjects || [];
    const isYoutube = (state.current?.origin || "lvbench") === "youtube";
    const subjHtml = subs.length
      ? `<div class="subject-chips">${subs.map((s) => `<span class="chip" title="${escapeHtml([s.id, s.name, s.first_seen].filter(Boolean).join(" · "))}">${escapeHtml(s.label || s.name || s.id || "")}</span>`).join("")}</div>`
      : `<div class="muted small">${isYoutube ? "Video YouTube mới chưa có subject_present theo clip." : "Không có subject nào được gắn cho clip này."}</div>`;
    box.innerHTML = `
      <div class="clipdb-detail-head">
        <div class="clipdb-detail-title">
          <div class="kicker mono">CLIP #${idx + 1} / ${fmtInt(clips.length)} · ID ${escapeHtml(String(c.i))}</div>
          <div class="clipdb-time-row">
            <span class="time-badge">${escapeHtml(c.hms_start)} → ${escapeHtml(c.hms_end)}</span>
            <span class="muted small">${escapeHtml(String(clipSecs))} giây</span>
          </div>
        </div>
        <button type="button" class="btn primary small" data-seek="${Number(c.start)}" data-play="1">▶ Xem clip</button>
      </div>
      <div class="clipdb-detail-body">
        <div class="clipdb-caption-block">
          <div class="clipdb-label mono">Mô tả · Caption</div>
          <div class="clipdb-caption">${escapeHtml(c.text || "")}</div>
        </div>
        <div class="clipdb-subjects-block">
          <div class="clipdb-label mono">Subject trong clip · ${subs.length}</div>
          <div class="clipdb-subjects-box">${subjHtml}</div>
        </div>
      </div>
      <div class="clipdb-stats">
        <span class="pill-stat">Clip <b>#${idx + 1}</b></span>
        <span class="pill-stat">Thời lượng <b>${escapeHtml(String(clipSecs))}s</b></span>
        <span class="pill-stat">Subject <b>${subs.length}</b></span>
        <span class="pill-stat">Vector <b>${dim ? dim + "D" : "—"}</b></span>
        ${dbSize ? `<span class="pill-stat">CSDL <b>${escapeHtml(dbSize)}</b></span>` : ""}
      </div>`;
  }

  function selectClipDb(index, opts = {}) {
    const clips = clipDbClips();
    if (index < 0 || index >= clips.length) return;
    state.clipDb.index = index;
    renderClipDbBar(false);
    renderClipDbDetail();
    if (opts.scrollActive) scrollClipDbActive();
  }

  // ------------------------------------------------------------------ video selection
  function abortBuild() {
    if (state.build.controller) {
      try { state.build.controller.abort(); } catch (_) { /* ignore */ }
      state.build.controller = null;
    }
    state.build.running = false;
  }
  function abortAgent() {
    if (state.agent.controller) {
      try { state.agent.controller.abort(); } catch (_) { /* ignore */ }
      state.agent.controller = null;
    }
    state.agent.running = false;
    stopTimer();
  }

  async function selectVideo(vid) {
    const existing = state.videos.find((v) => v.id === vid);
    if (!existing) return;
    if (state.current && state.current.id === vid && state.videoData) { closeDrawer(); return; }
    closeDrawer();
    abortImport();
    abortBuild();
    abortAgent();
    state.videoEpoch += 1;
    const epoch = state.videoEpoch;
    state.current = existing;
    state.videoData = null;
    state.clipDb = { index: null, query: "", matches: [] };
    if (els.clipDbSearch) els.clipDbSearch.value = "";
    renderClipDb(true);
    state.selectedQuestion = null;
    state.playhead = 0;
    state.hoverT = null;
    state.lastClipIdx = undefined;
    state.baseLayerKey = "";
    clearOverlays();
    state.timelineDirty = true;
    els.questionInput.value = "";
    autoResizeQuestion();
    els.selectedQInfo.classList.add("hidden");
    els.selectedQInfo.innerHTML = "";
    updateAskButton();
    resetBuildUI();
    resetAgentUI();
    updateHeader();
    updateSidebarSelection();
    setTabBuildState("");
    setTabAgentState("");

    video.pause();
    video.src = `/api/video/${vid}`;
    video.poster = existing.cover_url;
    video.load();
    updateTimeUI(0);

    els.presetList.innerHTML = '<div class="preset-empty">Đang tải dữ liệu video…</div>';
    els.nowClipText.textContent = "Đang tải caption…";

    let data = state.dataCache.get(vid);
    if (!data) {
      try {
        const res = await fetch(`/api/videos/${vid}/data`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        data = await res.json();
        state.dataCache.set(vid, data);
      } catch (e) {
        if (epoch === state.videoEpoch) toast("Không tải được dữ liệu video: " + e.message);
        return;
      }
    }
    if (epoch !== state.videoEpoch || state.current?.id !== vid) return;
    state.videoData = data;
    const ov = data.overview || existing;
    state.current = { ...existing, ...ov };
    updateHeader();
    renderClipDb(true);
    renderPresets();
    renderSelectedQInfo();
    state.lastClipIdx = undefined;
    updateNowClip(0, true);
    state.timelineDirty = true;
    if ((state.current.origin || "lvbench") === "youtube") {
      switchTab("build");
      showImportedCompletedBuild(state.current, data);
      return;
    }
    switchTab("build");
    startBuild();
  }

  // ------------------------------------------------------------------ ===== BUILD PIPELINE =====
  function resetBuildUI() {
    els.stages.innerHTML = STAGE_DEFS.map((s) => `
      <article class="stage" id="stage-${s.id}" data-stage="${s.id}" data-status="pending" style="--accent:${s.color}">
        <div class="stage-topline">
          <span class="stage-num mono">0${s.num} / 06</span>
          <span class="stage-status" id="status-${s.id}">Chờ</span>
        </div>
        <div class="stage-head">
          <div class="stage-icon">${s.icon}</div>
          <div class="stage-titles">
            <div class="stage-title">${escapeHtml(s.title)}</div>
            <div class="stage-tech">${escapeHtml(s.tech)}</div>
          </div>
        </div>
        <div class="stage-desc">${escapeHtml(s.desc)}</div>
        <div class="stage-body" id="body-${s.id}"></div>
      </article>`).join("");
    els.buildCta.classList.add("hidden");
    els.buildCount.textContent = "0";
    els.buildBarFill.style.width = "0%";
    els.btnBuild.disabled = false;
    els.btnBuild.textContent = "⚡ Xây dựng CSDL";
    state.build.running = false;
    state.build.done = false;
    state.build.completed = 0;
    state.build.currentStage = null;
    state.build.frames = [];
    state.build.refs = {};
    state.build.summary = null;
    state.build.mode = "lvbench";
    els.ctaSummary.textContent = "…";
    els.importNotice.classList.add("hidden");
  }

  function setTabBuildState(html) { els.tabBuildState.innerHTML = html; }
  function setTabAgentState(html) { els.tabAgentState.innerHTML = html; }

  function setStageStatus(stage, status, html) {
    const el = document.getElementById(`stage-${stage}`);
    if (!el) return;
    el.dataset.status = status;
    const st = document.getElementById(`status-${stage}`);
    if (st) st.innerHTML = html;
  }
  function markStageActive(stage) {
    setStageStatus(stage, "active", '<span class="spinner-mini"></span> Đang chạy…');
  }
  function markStageDone(stage, ms) {
    const secs = ((Number(ms) || 0) / 1000).toFixed(1);
    setStageStatus(stage, "done", `✓ ${secs}s`);
  }
  function markStageError(stage) {
    if (stage) setStageStatus(stage, "error", "✕ Lỗi");
  }
  function scrollStageIntoView(stage) {
    const el = document.getElementById(`stage-${stage}`);
    if (!el || state.tab !== "build") return;
    const rect = el.getBoundingClientRect();
    if (rect.bottom > window.innerHeight - 80 || rect.top < 140) {
      el.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
  }

  async function startBuild() {
    if (!state.current || state.build.running) return;
    const epoch = state.videoEpoch;
    const vid = state.current.id;
    abortBuild();
    resetBuildUI();
    state.build.running = true;
    state.build.controller = new AbortController();
    els.btnBuild.disabled = true;
    els.btnBuild.textContent = "⏳ Đang xây dựng…";
    setTabBuildState('<span class="tab-spinner"></span>');
    log(`▶ Bắt đầu xây dựng CSDL cho ${vid}`, "cyan");
    try {
      await streamNDJSON(
        `/api/videos/${vid}/build`,
        { live_caption: true, refresh_embed: false },
        (ev) => { if (epoch === state.videoEpoch) handleBuildEvent(ev, epoch); },
        state.build.controller.signal
      );
    } catch (e) {
      if (e.name !== "AbortError" && epoch === state.videoEpoch) {
        toast("Không xây dựng được CSDL: " + e.message + ". Kiểm tra kết nối model rồi thử lại.");
        log("✕ Lỗi build: " + e.message, "rose");
      }
    } finally {
      if (epoch === state.videoEpoch) {
        state.build.running = false;
        els.btnBuild.disabled = false;
        if (!state.build.done) {
          els.btnBuild.textContent = "⚡ Xây dựng CSDL";
          setTabBuildState("");
          if (state.build.currentStage) markStageError(state.build.currentStage);
        }
      }
    }
  }

  function updateBuildProgress() {
    const n = state.build.completed;
    els.buildCount.textContent = String(n);
    els.buildBarFill.style.width = `${(n / STAGE_DEFS.length) * 100}%`;
  }

  function handleBuildEvent(ev, epoch) {
    if (epoch !== state.videoEpoch) return;
    switch (ev.type) {
      case "build_start":
        state.build.mode = ev.mode || "lvbench";
        state.build.models = ev.models || {};
        if (state.build.mode === "youtube") {
          const capDesc = document.querySelector("#stage-caption .stage-desc");
          const capTech = document.querySelector("#stage-caption .stage-tech");
          if (capDesc) capDesc.textContent = "VLM xem khung hình và viết mô tả trực tiếp cho toàn bộ clip của video mới.";
          if (capTech) capTech.textContent = "VLM · mô tả từng clip";
        }
        log(`🧠 Model: LLM ${shortModel(state.config.llm_model)} · VLM ${shortModel(state.config.vlm_model)} · Embedding ${shortModel(state.config.embed_model)}`, "indigo");
        break;
      case "stage_start": {
        const def = STAGE_DEFS.find((s) => s.id === ev.stage);
        state.build.currentStage = ev.stage;
        markStageActive(ev.stage);
        const body = document.getElementById(`body-${ev.stage}`);
        if (body) {
          if (ev.stage === "probe") body.innerHTML = '<div class="shimmer-line" style="width:62%"></div><div class="shimmer-line" style="width:42%"></div>';
          if (ev.stage === "frames") body.innerHTML = '<div class="filmstrip" id="filmstrip"></div><div class="stage-note" id="frames-note">Đang trích khung hình từ video…</div>';
          if (ev.stage === "segment") body.innerHTML = '<div class="shimmer-line" style="width:55%"></div>';
          if (ev.stage === "caption") body.innerHTML = '<div id="caption-live"></div><div id="caption-prebuilt" class="hidden"></div><div id="caption-subjects" class="hidden"></div>';
          if (ev.stage === "embed") {
            const bars = Array.from({ length: 48 }, () => "<span></span>").join("");
            body.innerHTML = `
              <div class="embed-wrap">
                <div class="progress-row">
                  <div class="progress-track"><i id="emb-bar"></i></div>
                  <div class="progress-count" id="emb-progress">0 / 0</div>
                </div>
                <div class="vector-viz">
                  <div class="vector-bars" id="emb-bars">${bars}</div>
                  <div class="embed-info">
                    <div class="embed-meta"><b id="emb-dim">… chiều</b><span id="emb-model">${escapeHtml(shortModel(state.config.embed_model))}</span><span id="emb-cache"></span></div>
                    <div class="embed-sample-text" id="emb-sample">Đang chờ batch embedding đầu tiên…</div>
                  </div>
                </div>
              </div>`;
            state.build.refs = { embBars: Array.from(body.querySelectorAll("#emb-bars span")), embBar: body.querySelector("#emb-bar"), embProgress: body.querySelector("#emb-progress"), embDim: body.querySelector("#emb-dim"), embCache: body.querySelector("#emb-cache"), embSample: body.querySelector("#emb-sample") };
          }
          if (ev.stage === "index") {
            body.innerHTML = '<div class="db-progress-list" id="db-progress-list"><div class="db-progress-item"><span class="spinner-mini"></span> Đang khởi tạo NanoVectorDB…</div></div><div id="db-artifact-slot"></div>';
            state.build.refs.dbProgress = [];
            state.build.refs.dbList = body.querySelector("#db-progress-list");
            state.build.refs.dbSlot = body.querySelector("#db-artifact-slot");
          }
        }
        if (def) log(`▶ Bước ${def.num}: ${def.title}`, "cyan");
        scrollStageIntoView(ev.stage);
        break;
      }
      case "frame_sample": {
        const strip = document.getElementById("filmstrip");
        if (!strip) break;
        const div = document.createElement("div");
        div.className = "frame-thumb";
        div.dataset.seek = String(ev.t);
        div.dataset.play = "0";
        div.title = `Xem khung ${ev.hms}`;
        div.innerHTML = `<img src="${ev.url}" alt="frame ${ev.i}" loading="lazy" /><span class="frame-time">${escapeHtml(ev.hms)}</span>`;
        strip.appendChild(div);
        break;
      }
      case "segment_info": {
        const body = document.getElementById("body-segment");
        if (!body) break;
        const blocks = Array.from({ length: 48 }, () => '<div class="seg-block"></div>').join("");
        body.innerHTML = `
          <div class="segment-stats">
            <span class="stat-pill">Số clip <b>${fmtInt(ev.clips_count)}</b></span>
            <span class="stat-pill">Độ dài TB <b>${ev.avg_clip_secs}s</b></span>
            <span class="stat-pill">Độ phủ <b>${ev.coverage_pct}%</b></span>
          </div>
          <div class="segment-bar" title="Mô phỏng ${fmtInt(ev.clips_count)} đoạn clip 5 giây">${blocks}</div>
          <div class="sample-list">
            ${ev.sample.map((c) => `<div class="sample-clip" data-seek="${parseTimeFlex(c.hms_start)}" data-play="0" title="Bấm để xem đoạn này"><span class="time-badge">${escapeHtml(c.hms_start)} → ${escapeHtml(c.hms_end)}</span><span class="sample-text">${escapeHtml(c.preview)}</span></div>`).join("")}
          </div>`;
        if (state.build.mode === "youtube") {
          const segTitle = document.querySelector("#stage-segment .stage-title");
          const segTech = document.querySelector("#stage-segment .stage-tech");
          if (segTitle) segTitle.textContent = `Chia clip ${ev.clip_secs} giây`;
          if (segTech) segTech.textContent = `${ev.clip_secs} giây / clip · tự động`;
        }
        log(`✂️ Chia thành ${fmtInt(ev.clips_count)} clip ${ev.clip_secs}s (phủ ${ev.coverage_pct}% video)`, "indigo");
        break;
      }
      case "stage_done": {
        markStageDone(ev.stage, ev.elapsed_ms);
        state.build.completed = Math.min(STAGE_DEFS.length, state.build.completed + 1);
        updateBuildProgress();
        const p = ev.payload || {};
        if (ev.stage === "probe") {
          const body = document.getElementById("body-probe");
          if (body) {
            const tiles = [
              ["Thời lượng", p.duration_hms],
              ["Khung hình", `${p.width}×${p.height}`],
              ["FPS gốc", String(p.fps)],
              ["Dung lượng", `${p.size_mb} MB`],
              ["Số clip", fmtInt(p.clips_count)],
              ["Đối tượng", p.subjects_count != null ? fmtInt(p.subjects_count) : "—"],
            ];
            const noteHtml = p.source_note
              ? escapeHtml(p.source_note)
              : `Nguồn: <b>videos/${escapeHtml(p.id)}.mp4</b> · loại <b>${escapeHtml(p.type)}</b> · metadata đọc trực tiếp bằng OpenCV từ file local.`;
            body.innerHTML = `
              <div class="meta-grid">${tiles.map(([k, v], i) => `<div class="meta-tile" style="animation-delay:${i * 35}ms"><small>${escapeHtml(k)}</small><b>${escapeHtml(v)}</b></div>`).join("")}</div>
              <div class="stage-note">${noteHtml}</div>`;
          }
          log(`📹 Probe xong: ${p.duration_hms} · ${p.width}×${p.height} · ${p.fps} fps · ${p.size_mb} MB`, "cyan");
        }
        if (ev.stage === "frames") {
          const note = document.getElementById("frames-note");
          if (note) note.innerHTML = `${escapeHtml(p.note || "")} <b>Bấm vào khung để tua video.</b>`;
          log(`🖼 Trích ${p.sample_count} khung mẫu trực tiếp (2 fps ≈ ${fmtInt(p.estimated_frames)} khung đầy đủ)`, "cyan");
        }
        if (ev.stage === "caption") {
          const capLabel = state.build.mode === "youtube"
            ? `VLM mô tả trực tiếp ${fmtInt(p.clips_with_caption)} clip${p.failed_clips ? ` · ${p.failed_clips} clip lỗi` : ""}`
            : `clip mẫu ${p.live_sample?.source === "live_vlm" ? "VLM trực tiếp" : "prebuilt"}`;
          log(`✍️ Caption xong: ${fmtInt(p.clips_with_caption)} clip · ${fmtInt(p.subjects_count)} đối tượng · ${capLabel}`, "violet");
        }
        if (ev.stage === "embed") {
          els.statDim.textContent = `${p.dim}d`;
          const cacheAl = $("#emb-cache");
          if (cacheAl) cacheAl.innerHTML = `<span class="pill ${p.from_cache ? "cache" : "api"}">${p.from_cache ? "từ cache đĩa" : "gọi API thật"} · ${p.batches} batch</span>`;
          log(`🧮 Đã nhúng ${fmtInt(p.total_clips)} clip → vector ${p.dim} chiều (${p.from_cache ? "cache đĩa" : "API thật"})`, "pink");
        }
        if (ev.stage === "index") {
          log(`💾 Vector DB xong: ${p.records} bản ghi · ${p.dim} chiều · ${p.size_human}`, "emerald");
        }
        break;
      }
      case "caption_plan": {
        const live = document.getElementById("caption-live");
        if (live) {
          live.innerHTML = `
            <div class="live-caption-box caption-batch-box">
              <div class="live-head">
                <span class="pill live">VLM · TOÀN BỘ CLIP</span>
                <span class="live-title">${fmtInt(ev.total)} clip · ${ev.clip_secs}s / clip · ${ev.frames_per_clip} khung / clip</span>
                <span class="muted small">${escapeHtml(shortModel(ev.model))}</span>
              </div>
              <div class="progress-row">
                <div class="progress-track"><i id="cap-prog-bar"></i></div>
                <div class="progress-count" id="cap-prog-count">0 / ${fmtInt(ev.total)} clip</div>
              </div>
              <div class="stage-note" id="cap-prog-status">Chuẩn bị trích khung hình…</div>
              <div class="caption-feed" id="cap-prog-feed"></div>
            </div>`;
          state.build.refs.capProgBar = document.getElementById("cap-prog-bar");
          state.build.refs.capProgCount = document.getElementById("cap-prog-count");
          state.build.refs.capProgStatus = document.getElementById("cap-prog-status");
          state.build.refs.capProgFeed = document.getElementById("cap-prog-feed");
          state.build.refs.capStart = performance.now();
        }
        break;
      }
      case "caption_prep": {
        const st = state.build.refs.capProgStatus;
        if (st) st.textContent = ev.label || "Đang chuẩn bị…";
        break;
      }
      case "caption_progress": {
        const refs = state.build.refs;
        const total = Number(ev.total) || 1;
        const pct = Math.max(0, Math.min(100, (ev.done / total) * 100));
        if (refs.capProgBar) refs.capProgBar.style.width = `${pct.toFixed(1)}%`;
        if (refs.capProgCount) refs.capProgCount.textContent = `${fmtInt(ev.done)} / ${fmtInt(total)} clip`;
        if (refs.capProgStatus) {
          const elapsed = refs.capStart ? (performance.now() - refs.capStart) / 1000 : (Number(ev.done_ts) || 0);
          const eta = ev.done > 0 ? (elapsed / ev.done) * (total - ev.done) : null;
          refs.capProgStatus.textContent = `Đã xong ${fmtInt(ev.done)}/${fmtInt(total)} · ${elapsed.toFixed(0)}s${eta != null ? ` · còn ~${fmtEta(eta)}` : ""}`;
        }
        if (refs.capProgFeed) {
          const item = document.createElement("div");
          item.className = "feed-item";
          item.dataset.seek = String(parseTimeFlex(ev.hms_start));
          item.dataset.play = "0";
          const subjNames = (ev.subjects || [])
            .map((s) => (typeof s === "string" ? s : (s.label || s.name || s.id || "")))
            .filter(Boolean);
          const subjHtml = subjNames.length
            ? `<div class="subject-chips feed-subjects">${subjNames.map((n) => `<span class="chip">${escapeHtml(n)}</span>`).join("")}</div>`
            : "";
          item.innerHTML = `<span class="time-badge">${escapeHtml(ev.hms_start)} → ${escapeHtml(ev.hms_end)}</span><div class="feed-main"><span class="sample-text">${escapeHtml(ev.text || "")}</span>${subjHtml}</div>`;
          refs.capProgFeed.insertBefore(item, refs.capProgFeed.firstChild);
          while (refs.capProgFeed.children.length > 4) refs.capProgFeed.removeChild(refs.capProgFeed.lastChild);
        }
        break;
      }
      case "caption_live_start": {
        const live = document.getElementById("caption-live");
        if (!live) break;
        live.innerHTML = `
          <div class="live-caption-box">
            <div class="live-head">
              <span class="pill live">VLM TRỰC TIẾP</span>
              <span class="live-title">Clip mẫu #${ev.clip_index}</span>
              <span class="time-badge">${escapeHtml(ev.hms_start)} → ${escapeHtml(ev.hms_end)}</span>
              <span class="muted small">${escapeHtml(shortModel(ev.model))}</span>
            </div>
            <div class="mini-frames">${ev.frames.map((f) => `<div class="mini-frame" data-seek="${f.t}" data-play="0" title="${escapeHtml(f.hms)}"><img src="${f.url}" alt="" loading="lazy" /></div>`).join("")}</div>
            <div class="stream-box streaming" id="caption-stream">VLM đang xem ${ev.frames.length} khung hình và viết JSON…</div>
            <div id="caption-result"></div>
          </div>`;
        state.build.refs.captionStream = document.getElementById("caption-stream");
        state.build.refs.captionResult = document.getElementById("caption-result");
        state.build.refs.captionBuf = "";
        log(`🧪 VLM bắt đầu mô tả clip mẫu ${ev.hms_start} → ${ev.hms_end} (${ev.frames.length} khung)`, "violet");
        break;
      }
      case "caption_delta": {
        const stream = state.build.refs.captionStream;
        if (!stream) break;
        state.build.refs.captionBuf = (state.build.refs.captionBuf || "") + ev.delta;
        stream.textContent = state.build.refs.captionBuf;
        stream.scrollTop = stream.scrollHeight;
        break;
      }
      case "caption_sample": {
        const stream = state.build.refs.captionStream;
        if (stream) stream.classList.remove("streaming");
        const resultEl = state.build.refs.captionResult;
        if (resultEl) {
          const isLive = ev.source === "live_vlm";
          const subs = ev.subjects || [];
          const moreCount = Math.max(0, (ev.subject_count || subs.length) - subs.length);
          const subjHtml = subs.length
            ? `<div class="clip-subjects">
                <span class="clip-subjects-label">Subject trong clip${ev.subject_count ? ` · ${ev.subject_count}` : ""}</span>
                <div class="subject-chips">${subs.map((s) => `<span class="chip" title="${escapeHtml([s.id, s.name, s.first_seen].filter(Boolean).join(" · "))}">${escapeHtml(s.label || s.name || s.id || "")}</span>`).join("")}${moreCount ? `<span class="chip more">+${moreCount} nữa</span>` : ""}</div>
              </div>`
            : "";
          resultEl.innerHTML = `
            ${ev.error ? `<div class="caption-warn">${escapeHtml(ev.error)}</div>` : ""}
            <div class="caption-result">
              <div class="subject-chips">
                <span class="pill ${isLive ? "live" : "err"}">${isLive ? "VLM trả lời trực tiếp" : "Dùng caption có sẵn"}</span>
                ${ev.elapsed_ms ? `<span class="time-badge">${(ev.elapsed_ms / 1000).toFixed(1)}s</span>` : ""}
                ${ev.completion_tokens ? `<span class="chip more">~${ev.completion_tokens} token</span>` : ""}
              </div>
              <div class="caption-text">${richText(ev.text)}</div>
              ${subjHtml}
            </div>`;
        }
        log(`✓ Caption mẫu (${ev.source === "live_vlm" ? "VLM trực tiếp" : "prebuilt"}) · ${(ev.elapsed_ms / 1000).toFixed(1)}s`, ev.source === "live_vlm" ? "emerald" : "amber");
        break;
      }
      case "caption_prebuilt_start": {
        const pb = document.getElementById("caption-prebuilt");
        if (!pb) break;
        pb.classList.remove("hidden");
        pb.style.display = "flex";
        pb.style.flexDirection = "column";
        pb.style.gap = "8px";
        pb.innerHTML = `
          <div class="progress-row">
            <div class="progress-track"><i id="cap-bar" style="width:${((ev.loaded / ev.total) * 100).toFixed(1)}%"></i></div>
            <div class="progress-count" id="cap-progress">${fmtInt(ev.loaded)} / ${fmtInt(ev.total)} clip</div>
          </div>
          <div class="stage-note">📦 Nạp caption có sẵn cho ${fmtInt(ev.remaining)} clip còn lại — <b>${escapeHtml(ev.source)}</b></div>
          <div class="caption-feed" id="caption-feed"></div>`;
        state.build.refs.capBar = document.getElementById("cap-bar");
        state.build.refs.capProgress = document.getElementById("cap-progress");
        state.build.refs.capFeed = document.getElementById("caption-feed");
        log("📦 Bắt đầu nạp caption có sẵn (LVBench 4.1 · GPT-4.1)", "violet");
        break;
      }
      case "caption_batch": {
        const { capBar, capProgress, capFeed } = state.build.refs;
        if (capBar) capBar.style.width = `${((ev.loaded / ev.total) * 100).toFixed(1)}%`;
        if (capProgress) capProgress.textContent = `${fmtInt(ev.loaded)} / ${fmtInt(ev.total)} clip`;
        if (capFeed && ev.samples && ev.samples.length) {
          const html = ev.samples.slice().reverse().map((c) => {
            const subs = c.subjects || [];
            const more = Math.max(0, (c.subject_count || subs.length) - subs.length);
            const subjHtml = (subs.length || more)
              ? `<div class="subject-chips feed-subjects">${subs.map((s) => `<span class="chip" title="${escapeHtml([s.id, s.name, s.first_seen].filter(Boolean).join(" · "))}">${escapeHtml(s.label || s.name || s.id || "")}</span>`).join("")}${more ? `<span class="chip more">+${more}</span>` : ""}</div>`
              : "";
            return `
            <div class="feed-item" data-seek="${parseTimeFlex(c.hms_start)}" data-play="0" title="Bấm để xem đoạn này">
              <span class="time-badge">${escapeHtml(c.hms_start)} → ${escapeHtml(c.hms_end)}</span>
              <div class="feed-main">
                <span class="sample-text">${escapeHtml(c.text)}</span>
                ${subjHtml}
              </div>
            </div>`;
          }).join("");
          capFeed.insertAdjacentHTML("afterbegin", html);
          while (capFeed.children.length > 8) capFeed.removeChild(capFeed.lastChild);
        }
        break;
      }
      case "subjects_preview": {
        const el = document.getElementById("caption-subjects");
        if (!el) break;
        el.classList.remove("hidden");
        el.innerHTML = `
          <div class="subjects-block">
            <div class="subject-head">🧬 Subject Registry tổng hợp: <b>${fmtInt(ev.count)}</b> đối tượng / nhân vật được VLM theo dõi xuyên suốt video</div>
            <div class="subject-chips">
              ${ev.sample.slice(0, 10).map((s) => `<span class="chip" title="${escapeHtml([s.id, s.name, s.first_seen].filter(Boolean).join(" · "))}">${escapeHtml(s.label || s.name)}${s.first_seen ? " · " + escapeHtml(String(s.first_seen)) : ""}</span>`).join("")}
              ${ev.count > 10 ? `<span class="chip more">+${ev.count - 10} nữa</span>` : ""}
            </div>
          </div>`;
        break;
      }
      case "embed_batch": {
        const refs = state.build.refs;
        if (refs.embBar) refs.embBar.style.width = `${((ev.done_count / ev.total_clips) * 100).toFixed(1)}%`;
        if (refs.embProgress) refs.embProgress.textContent = `${fmtInt(ev.done_count)} / ${fmtInt(ev.total_clips)} · batch ${ev.batch}/${ev.total_batches}`;
        if (refs.embBars) {
          const preview = ev.preview || [];
          const maxAbs = Math.max(...preview.map((v) => Math.abs(v)), 0.0001);
          preview.forEach((v, i) => {
            const span = refs.embBars[i];
            if (!span) return;
            const h = 3 + (Math.abs(v) / maxAbs) * 34;
            span.style.height = `${h.toFixed(1)}px`;
            span.className = v >= 0 ? "pos" : "neg";
          });
        }
        if (refs.embDim) refs.embDim.textContent = `${ev.dim} chiều`;
        if (refs.embSample) refs.embSample.textContent = `“${ev.sample_text}…”`;
        if (refs.embCache) refs.embCache.innerHTML = ev.from_cache
          ? '<span class="pill cache">cache đĩa</span>'
          : `<span class="pill api">API thật · ${ev.elapsed_ms}ms</span>`;
        if (ev.batch === 1) log(`🧮 Embedding ${shortModel(state.config.embed_model)} · ${ev.dim} chiều · ${ev.from_cache ? "từ cache đĩa" : "gọi API thật"}`, "pink");
        break;
      }
      case "db_progress": {
        const refs = state.build.refs;
        if (!refs.dbList) break;
        const row = document.createElement("div");
        row.className = "db-progress-item";
        row.innerHTML = `✓ ${escapeHtml(ev.label)}${ev.total ? ` <b>${fmtInt(ev.done)}/${fmtInt(ev.total)}</b>` : ""}`;
        refs.dbList.innerHTML = "";
        refs.dbList.appendChild(row);
        break;
      }
      case "db_written": {
        const slot = state.build.refs.dbSlot || document.getElementById("db-artifact-slot");
        if (slot) {
          slot.innerHTML = `
            <div class="db-artifact">
              <div class="db-file-icon">${ICONS.database}</div>
              <div class="db-file-meta">
                <div class="db-file-name">${escapeHtml(ev.path)}</div>
                <div class="db-file-sub">NanoVectorDB · metric ${escapeHtml(ev.metric)} · ${fmtInt(ev.records)} bản ghi</div>
              </div>
              <div class="db-stats-mini">
                <div><small>Kích thước</small><b>${escapeHtml(ev.size_human)}</b></div>
                <div><small>Chiều vector</small><b>${ev.dim}d</b></div>
              </div>
            </div>`;
        }
        els.statDim.textContent = `${ev.dim}d`;
        els.statDb.textContent = ev.size_human;
        break;
      }
      case "build_done": {
        const p = ev.payload || {};
        state.build.done = true;
        state.build.summary = p;
        els.btnBuild.textContent = "↻ Xây lại CSDL";
        els.btnBuild.disabled = false;
        setTabBuildState("✓");
        els.buildCta.classList.remove("hidden");
        els.ctaSummary.textContent = `${fmtInt(p.clips_count)} clip · ${fmtInt(p.subjects_count)} đối tượng · vector ${p.dim} chiều · DB ${p.db_size_human}. ${p.source_note || ""}`;
        els.statDim.textContent = `${p.dim}d`;
        els.statDb.textContent = p.db_size_human;
        if (state.current) {
          state.current.dim = p.dim;
          state.current.db_size_human = p.db_size_human;
          state.current.db_cached = true;
          markVideoBuilt(state.current.id);
        }
        renderClipDb(false);
        log(`🎉 CSDL sẵn sàng · ${fmtInt(p.clips_count)} clip · ${fmtInt(p.subjects_count)} đối tượng · ${p.db_size_human} · ${(p.elapsed_ms / 1000).toFixed(1)}s`, "emerald");
        scrollStageIntoView("index");
        break;
      }
      case "error": {
        toast(ev.message || "Có lỗi xảy ra");
        log("✕ " + (ev.message || "Có lỗi xảy ra"), "rose");
        if (ev.detail) console.error(ev.detail);
        markStageError(state.build.currentStage);
        break;
      }
      default:
        break;
    }
  }

  // ------------------------------------------------------------------ ===== AGENT RUN =====
  function resetAgentUI() {
    state.agent.iteration = 0;
    state.agent.toolCalls = 0;
    state.agent.tokens = 0;
    state.agent.elapsedMs = null;
    state.agent.final = null;
    state.agent.finalCard = null;
    state.agent.questionMeta = null;
    state.agent.sources = {};
    state.agent.sourceTargets = {};
    state.agent.iters = new Map();
    state.agent.actions = new Map();
    els.btnStop.classList.add("hidden");
    els.btnAsk.classList.remove("working");
    stopTimer();
    els.trace.innerHTML = "";
    els.reportHead.classList.add("hidden");
    els.reportOptions.innerHTML = "";
    els.sourcesSection.classList.add("hidden");
    els.sourcesGrid.innerHTML = "";
    els.progressPanel.classList.add("hidden");
    els.progressPanel.classList.remove("collapsed", "running", "done", "error");
    els.pbCount.textContent = "(0 bước)";
    els.agentHero.classList.remove("hidden");
    setPresetsVisible(true);
    els.composer.classList.remove("compact");
    els.composer.style.left = "";
    els.composer.style.width = "";
    els.questionInput.setAttribute("wrap", "soft");
    autoResizeQuestion();
    els.runStatus.classList.add("hidden");
    els.runStatus.classList.remove("done", "error");
    els.runTimer.textContent = "0.0s";
    updateAgentStats();
    clearOverlays();
  }

  function updateAgentStats() {
    els.runStatIter.textContent = `${state.agent.iteration} / ${state.agent.maxIter}`;
    els.runStatTools.textContent = String(state.agent.toolCalls);
    els.runStatTokens.textContent = fmtInt(state.agent.tokens);
    els.pbCount.textContent = `(${state.agent.toolCalls} bước)`;
    if (!state.agent.running) {
      const text = state.agent.elapsedMs != null ? `${(state.agent.elapsedMs / 1000).toFixed(1)}s` : "0.0s";
      els.runStatTime.textContent = text;
      els.runTimer.textContent = text;
    }
  }

  function startTimer() {
    stopTimer();
    state.agent.startTime = performance.now();
    state.agent.timerId = setInterval(() => {
      const s = (performance.now() - state.agent.startTime) / 1000;
      els.runTimer.textContent = `${s.toFixed(1)}s`;
      els.runStatTime.textContent = `${s.toFixed(1)}s`;
    }, 100);
  }
  function stopTimer() {
    if (state.agent.timerId) {
      clearInterval(state.agent.timerId);
      state.agent.timerId = null;
    }
  }

  function showRunStatus(text) {
    els.runStatus.classList.remove("hidden", "done", "error");
    els.runStatusText.textContent = text;
    els.progressPanel.classList.remove("done", "error");
    els.progressPanel.classList.add("running");
  }
  function setRunStatus(text) {
    if (els.runStatus.classList.contains("hidden")) els.runStatus.classList.remove("hidden");
    if (!els.runStatus.classList.contains("done") && !els.runStatus.classList.contains("error")) {
      els.runStatusText.textContent = text;
    }
  }
  function finishRunStatus(text, kind = "done") {
    els.runStatus.classList.remove("hidden", "done", "error");
    els.runStatus.classList.add(kind);
    els.runStatusText.textContent = text;
    els.progressPanel.classList.remove("running", "done", "error");
    els.progressPanel.classList.add(kind === "error" ? "error" : "done");
  }
  function hideRunStatus() {
    els.runStatus.classList.add("hidden");
    els.runStatus.classList.remove("done", "error");
  }

  let scrollScheduled = false;
  let autoScroll = true;
  window.addEventListener("scroll", () => {
    autoScroll = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 160;
  }, { passive: true });
  function scrollTrace(force = false) {
    if (!force && !autoScroll) return;
    if (scrollScheduled) return;
    scrollScheduled = true;
    requestAnimationFrame(() => {
      scrollScheduled = false;
      window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "smooth" });
    });
  }

  function positionCompactComposer() {
    if (!els.composer.classList.contains("compact")) return;
    const rect = els.viewAgent.getBoundingClientRect();
    if (rect.width > 0) {
      els.composer.style.left = Math.max(12, rect.left) + "px";
      els.composer.style.width = rect.width + "px";
    }
  }

  function updateTabIndicator() {
    setTabAgentState(state.agent.running ? '<span class="tab-spinner"></span>' : (state.agent.final ? "✓" : ""));
  }

  function finalizeAgentUI() {
    state.agent.running = false;
    stopTimer();
    els.btnStop.classList.add("hidden");
    els.btnAsk.classList.remove("working");
    updateAskButton();
    updateTabIndicator();
    updateAgentStats();
  }

  async function startAsk() {
    const question = els.questionInput.value.trim();
    if (!question) {
      els.questionInput.classList.remove("shake");
      void els.questionInput.offsetWidth;
      els.questionInput.classList.add("shake");
      toast("Bạn chưa nhập câu hỏi. Hãy chọn một câu hỏi mẫu hoặc gõ câu hỏi của bạn.", "info");
      els.questionInput.focus();
      return;
    }
    if (!state.current || state.agent.running) return;

    // If the build pipeline is still streaming, pause it so the agent gets the stage.
    if (state.build.running) {
      abortBuild();
      const active = $('.stage[data-status="active"]');
      if (active) {
        active.dataset.status = "pending";
        const st = document.getElementById(`status-${active.dataset.stage}`);
        if (st) st.textContent = "Tạm dừng";
      }
      els.btnBuild.disabled = false;
      els.btnBuild.textContent = "⚡ Xây dựng CSDL";
      setTabBuildState("");
      log("⏸ Tạm dừng xây CSDL để ưu tiên chạy Agent", "amber");
    }

    switchTab("agent");
    const epoch = state.videoEpoch;
    const qMeta = state.selectedQuestion;
    const controller = new AbortController();
    state.agent.controller = controller;
    state.agent.running = true;
    resetAgentUI();
    state.agent.questionMeta = qMeta;
    els.composer.classList.add("compact");
    els.questionInput.setAttribute("wrap", "off");
    els.questionInput.value = question.replace(/\s+/g, " ");
    positionCompactComposer();
    els.agentHero.classList.add("hidden");
    setPresetsVisible(false);
    showReportHead(question, qMeta);
    els.progressPanel.classList.remove("hidden", "collapsed");
    clearOverlays();
    els.trace.innerHTML = "";
    hideRunStatus();
    els.btnAsk.disabled = true;
    els.btnAsk.classList.add("working");
    els.btnStop.classList.remove("hidden");
    showRunStatus("Agent đang khởi động…");
    startTimer();
    updateTabIndicator();
    log(`▶ Bắt đầu chạy Agent trên ${state.current.id}`, "indigo");
    log(`❓ ${question.slice(0, 90)}${question.length > 90 ? "…" : ""}`, "muted");
    window.scrollTo({ top: 0, behavior: "smooth" });

    try {
      await streamNDJSON(
        "/api/ask",
        { video: state.current.id, question, max_iterations: state.config.limits.max_iterations },
        (ev) => { if (epoch === state.videoEpoch) handleAgentEvent(ev, epoch); },
        controller.signal
      );
    } catch (e) {
      if (e.name === "AbortError") {
        if (epoch === state.videoEpoch) {
          finishRunStatus("■ Đã dừng bởi người dùng", "error");
          log("■ Đã dừng bởi người dùng", "amber");
        }
      } else if (epoch === state.videoEpoch) {
        toast("Agent gặp lỗi: " + e.message + " — thử chạy lại hoặc chọn câu hỏi khác.");
        log("✕ Lỗi Agent: " + e.message, "rose");
        finishRunStatus("Lỗi: " + e.message.slice(0, 120), "error");
      }
    } finally {
      if (epoch === state.videoEpoch) finalizeAgentUI();
    }
  }

  function stopAgent() {
    if (!state.agent.running) return;
    log("■ Người dùng bấm dừng", "amber");
    if (state.agent.controller) state.agent.controller.abort();
    finishRunStatus("■ Đã dừng bởi người dùng", "error");
    finalizeAgentUI();
  }

  function startNewQuestion() {
    if (state.agent.running) return;
    state.selectedQuestion = null;
    els.questionInput.value = "";
    clearPresetSelection();
    renderSelectedQInfo();
    resetAgentUI();
    updateAskButton();
    switchTab("agent");
    window.scrollTo({ top: 0, behavior: "smooth" });
    log("✦ Bắt đầu câu hỏi mới", "cyan");
    setTimeout(() => els.questionInput.focus(), 80);
  }

  // ------------------------------------------------------------------ agent rendering helpers
  function createIteration(iteration) {
    const root = document.createElement("div");
    root.className = "iter";
    root.dataset.iter = String(iteration);
    root.innerHTML = `
      <div class="iter-rail"><div class="iter-node">${iteration}</div><div class="iter-line"></div></div>
      <div class="iter-body">
        <div class="iter-head">
          <span class="iter-title">VÒNG ${iteration}</span>
          <span class="iter-chip">THINK → ACT → OBSERVE</span>
        </div>
        <div class="thought-card">
          <div class="card-head">
            <span class="badge thought">💭 THOUGHT</span>
            <span class="sub">Suy luận của Agent</span>
            <span class="thought-meta mono"></span>
          </div>
          <div class="thought-text"><span class="thinking-dots">Đang suy nghĩ<span>.</span><span>.</span><span>.</span></span></div>
        </div>
      </div>`;
    els.trace.appendChild(root);
    const ref = {
      root,
      iterBody: root.querySelector(".iter-body"),
      thoughtCard: root.querySelector(".thought-card"),
      thoughtText: root.querySelector(".thought-text"),
      thoughtMeta: root.querySelector(".thought-meta"),
      thoughtBuf: "",
    };
    state.agent.iters.set(iteration, ref);
    return ref;
  }

  function getIterRef(iteration) {
    return state.agent.iters.get(iteration) || createIteration(iteration);
  }

  function renderArgs(name, args, raw) {
    if (name === "finish") return "";
    let html = "";
    if (args && typeof args === "object") {
      if (name === "clip_search_tool") {
        const q = args.event_description ?? args.query ?? "";
        if (q) html += `<div class="arg-block"><div class="arg-label">Mô tả sự kiện cần tìm</div><div class="arg-query">${escapeHtml(q)}</div></div>`;
        if (args.top_k != null) html += `<span class="arg-chip">top_k = ${escapeHtml(args.top_k)}</span>`;
      } else if (name === "global_browse_tool") {
        const q = args.query ?? args.event_description ?? "";
        if (q) html += `<div class="arg-block"><div class="arg-label">Truy vấn tổng quan</div><div class="arg-query">${escapeHtml(q)}</div></div>`;
      } else if (name === "frame_inspect_tool") {
        const q = args.question ?? "";
        if (q) html += `<div class="arg-block"><div class="arg-label">Câu hỏi gửi VLM</div><div class="arg-query">${escapeHtml(q)}</div></div>`;
        const ranges = normalizeRangesJS(args.time_ranges_hhmmss ?? args.time_ranges ?? args.ranges);
        if (ranges.length) html += ranges.map((r) => `<span class="arg-chip">${escapeHtml(r[0])} → ${escapeHtml(r[1])}</span>`).join("");
      } else {
        for (const [k, v] of Object.entries(args).slice(0, 4)) {
          html += `<div class="arg-block"><div class="arg-label">${escapeHtml(k)}</div><div class="arg-query">${escapeHtml(typeof v === "string" ? v : JSON.stringify(v))}</div></div>`;
        }
      }
    }
    if (!html) {
      html += `<div class="arg-block"><div class="arg-label">Tham số</div><div class="arg-query">${escapeHtml(String(raw || "{}"))}</div></div>`;
    }
    const pretty = args && typeof args === "object" ? JSON.stringify(args, null, 2) : String(raw || "{}");
    html += `<details class="raw-args"><summary>Xem JSON gốc</summary><pre>${escapeHtml(pretty)}</pre></details>`;
    return html;
  }

  function createActionCard(iterRef, ev) {
    const meta = TOOL_META[ev.name] || TOOL_META.unknown;
    const root = document.createElement("div");
    root.className = "action-card";
    root.style.setProperty("--tool-color", meta.color);
    root.innerHTML = `
      <div class="action-head">
        <div class="tool-icon">${meta.icon}</div>
        <div class="tool-title-wrap">
          <div class="tool-desc">${escapeHtml(ev.description || meta.desc)}</div>
          <div class="tool-name">${escapeHtml(ev.name)}</div>
        </div>
        <div class="tool-status running"><span class="spinner-mini"></span><span class="status-label">Đang chạy…</span></div>
        <div class="chev">▾</div>
      </div>
      <div class="action-args">${renderArgs(ev.name, ev.args, ev.raw_arguments)}</div>
      <div class="action-body"></div>
      <div class="obs-slot"></div>`;
    iterRef.iterBody.appendChild(root);
    root.querySelector(".action-head").addEventListener("click", (e) => {
      if (e.target.closest("button, a")) return;
      root.classList.toggle("collapsed");
    });
    const ref = {
      root, ev, name: ev.name,
      statusEl: root.querySelector(".tool-status"),
      statusLabel: root.querySelector(".status-label"),
      body: root.querySelector(".action-body"),
      obsSlot: root.querySelector(".obs-slot"),
      phasesEl: null,
      phaseRows: new Map(),
      currentPhase: null,
      llmBox: null,
    };
    state.agent.actions.set(ev.call_id, ref);
    if (ev.name !== "finish" && TOOL_META[ev.name]) state.agent.sourceTargets[ev.name] = root;
    return ref;
  }

  function setActionStatus(ref, status, text) {
    ref.statusEl.className = `tool-status ${status}`;
    ref.statusEl.innerHTML = `<span class="status-label"></span>`;
    if (status === "running") {
      const sp = document.createElement("span");
      sp.className = "spinner-mini";
      ref.statusEl.insertBefore(sp, ref.statusEl.firstChild);
    }
    ref.statusEl.querySelector(".status-label").textContent = text;
  }

  function ensurePhases(ref) {
    if (!ref.phasesEl) {
      const wrap = document.createElement("div");
      wrap.className = "phases";
      ref.body.insertBefore(wrap, ref.body.firstChild);
      ref.phasesEl = wrap;
    }
    return ref.phasesEl;
  }

  function completeActivePhases(ref) {
    for (const prev of ref.phaseRows.values()) {
      if (prev.row.classList.contains("active")) {
        prev.row.classList.remove("active");
        prev.row.classList.add("done");
        prev.icon.innerHTML = "✓";
      }
    }
    ref.currentPhase = null;
  }

  function addPhase(ref, label, key) {
    const wrap = ensurePhases(ref);
    completeActivePhases(ref);
    const row = document.createElement("div");
    row.className = "phase-row active";
    row.innerHTML = `<span class="phase-icon"><span class="spinner-mini"></span></span><span class="phase-label"></span><span class="phase-extra"></span>`;
    row.querySelector(".phase-label").textContent = label;
    wrap.appendChild(row);
    const obj = {
      row,
      icon: row.querySelector(".phase-icon"),
      labelEl: row.querySelector(".phase-label"),
      extraEl: row.querySelector(".phase-extra"),
    };
    ref.phaseRows.set(key || `p${ref.phaseRows.size}`, obj);
    ref.currentPhase = obj;
    return obj;
  }

  function vectorStripHtml(preview) {
    const maxAbs = Math.max(...preview.map((v) => Math.abs(v)), 0.0001);
    return preview.slice(0, 32).map((v) => {
      const h = 3 + (Math.abs(v) / maxAbs) * 14;
      return `<span style="height:${h.toFixed(1)}px;opacity:${v < 0 ? 0.55 : 1}"></span>`;
    }).join("");
  }

  function rowHtml(r, opts = {}) {
    const maxScore = opts.maxScore || 1;
    const pct = Math.max(6, Math.min(100, Math.round((r.score / maxScore) * 100)));
    const compact = opts.compact;
    return `
      <div class="result-row${compact ? " compact" : ""}" data-seek="${r.start}" data-play="${compact ? "0" : "1"}" title="Bấm để tua video tới đoạn này">
        <div class="rank">#${r.rank}</div>
        <div class="result-main">
          <div class="result-meta">
            <span class="time-badge">${escapeHtml(r.hms_start)} → ${escapeHtml(r.hms_end)}</span>
            <span class="score-wrap" title="Độ tương đồng cosine — càng gần 1 càng liên quan"><span class="score-bar"><i style="width:${pct}%"></i></span>${Number(r.score).toFixed(3)}</span>
          </div>
          <div class="result-text" title="Bấm để mở rộng hoặc thu gọn mô tả">${escapeHtml(r.text)}</div>
        </div>
        ${compact ? "" : '<button class="seek-btn" type="button">▶ Xem</button>'}
      </div>`;
  }

  function renderClipResults(ref, ev) {
    const results = ev.results || [];
    if (!results.length) return;
    const maxScore = Math.max(...results.map((r) => r.score), 0.0001);
    const head = document.createElement("div");
    head.className = "results-head";
    head.innerHTML = `<span class="results-title">${results.length} đoạn liên quan nhất</span><span class="results-note">cosine · top_k=${ev.top_k} · bấm để xem</span>`;
    const list = document.createElement("div");
    list.className = "results-list";
    list.innerHTML = results.slice(0, 5).map((r) => rowHtml(r, { maxScore })).join("");
    ref.body.appendChild(head);
    ref.body.appendChild(list);
    if (results.length > 5) {
      const more = document.createElement("div");
      more.className = "results-more collapsed";
      more.innerHTML = results.slice(5).map((r) => rowHtml(r, { maxScore })).join("");
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "show-more-btn";
      btn.textContent = `Xem tất cả ${results.length} kết quả`;
      btn.addEventListener("click", () => {
        const collapsed = more.classList.toggle("collapsed");
        btn.textContent = collapsed ? `Xem tất cả ${results.length} kết quả` : "Thu gọn danh sách";
      });
      ref.body.appendChild(more);
      ref.body.appendChild(btn);
    }
  }

  function renderGlobalRetrieval(ref, ev) {
    const results = ev.results || [];
    if (!results.length) return;
    const maxScore = Math.max(...results.map((r) => r.score), 0.0001);
    const head = document.createElement("div");
    head.className = "results-head";
    head.innerHTML = `<span class="results-title">${ev.count} caption liên quan nhất</span><span class="results-note">${escapeHtml(ev.limit_note || "")} · bấm để xem</span>`;
    const list = document.createElement("div");
    list.className = "results-list";
    list.innerHTML = results.slice(0, 6).map((r) => rowHtml(r, { maxScore, compact: true })).join("");
    ref.body.appendChild(head);
    ref.body.appendChild(list);
    if (results.length > 6) {
      const more = document.createElement("div");
      more.className = "results-more collapsed";
      more.innerHTML = results.slice(6).map((r) => rowHtml(r, { maxScore, compact: true })).join("");
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "show-more-btn";
      btn.textContent = `Xem thêm ${results.length - 6} clip`;
      btn.addEventListener("click", () => {
        const collapsed = more.classList.toggle("collapsed");
        btn.textContent = collapsed ? `Xem thêm ${results.length - 6} clip` : "Thu gọn danh sách";
      });
      ref.body.appendChild(more);
      ref.body.appendChild(btn);
    }
  }

  function buildFinalCard(ev) {
    const card = document.createElement("div");
    card.className = "final-card";
    let compareHtml = "";
    const q = state.agent.questionMeta;
    if (q && q.answer) {
      const truth = String(q.answer).trim().toUpperCase();
      const ans = String(ev.answer || "");
      const match = ans.match(/\(([A-D])\)/) || ans.match(/\b([A-D])\b/);
      const got = match ? match[1].toUpperCase() : null;
      const truthOpt = (q.options || []).find((o) => String(o.key).toUpperCase() === truth);
      const truthText = truthOpt ? `${truth} — ${truthOpt.text}` : truth;
      if (got) {
        const ok = got === truth;
        compareHtml = `<div class="final-compare ${ok ? "correct" : "wrong"}">${ok ? "✓ Khớp đáp án chuẩn" : "≠ Khác đáp án chuẩn"} · LVBench: <b>${escapeHtml(truthText)}</b>${ok ? "" : `<small>Agent chọn ${escapeHtml(got)}</small>`}</div>`;
      } else {
        compareHtml = `<div class="final-compare neutral">Đáp án chuẩn LVBench: <b>${escapeHtml(truthText)}</b> · không trích được lựa chọn từ câu trả lời</div>`;
      }
    } else {
      compareHtml = '<div class="final-compare neutral">Câu hỏi tự do · không có đáp án chuẩn để đối chiếu</div>';
    }
    let evidenceHtml = "";
    if (q && q.time_reference) {
      const parts = String(q.time_reference).split("-");
      const start = parseTimeFlex(parts[0]);
      evidenceHtml = `<div class="evidence-row"><span>Mốc bằng chứng (LVBench):</span><span class="evidence-chip" data-seek="${start}" data-play="1" title="Bấm để xem đoạn bằng chứng trong video">▶ ${escapeHtml(q.time_reference)}</span></div>`;
    }
    const label = q ? "ĐÁP ÁN CUỐI CÙNG" : "CÂU TRẢ LỜI CUỐI CÙNG";
    card.innerHTML = `
      <div class="final-label">✦ ${label}</div>
      <div class="final-answer">${richText(ev.answer || "(trống)")}</div>
      ${compareHtml}
      <div class="final-stats"></div>
      ${evidenceHtml}`;
    fillFinalStats(card, {
      iterations: state.agent.iteration,
      max_iterations: state.agent.maxIter,
      tool_calls: state.agent.toolCalls,
      completion_tokens: state.agent.tokens,
      elapsed_ms: state.agent.startTime ? performance.now() - state.agent.startTime : 0,
    });
    return card;
  }

  function fillFinalStats(card, m) {
    const box = card.querySelector(".final-stats");
    if (!box) return;
    const maxIter = m.max_iterations || state.agent.maxIter;
    box.innerHTML = `
      <span class="final-stat">Vòng ReAct <b>${m.iterations ?? 0}/${maxIter}</b></span>
      <span class="final-stat">Tool calls <b>${m.tool_calls ?? 0}</b></span>
      <span class="final-stat">Token sinh ≈ <b>${fmtInt(m.completion_tokens || 0)}</b></span>
      <span class="final-stat">Thời gian <b>${((m.elapsed_ms || 0) / 1000).toFixed(1)}s</b></span>`;
  }

  function argSummary(name, args) {
    if (!args || typeof args !== "object") return "";
    if (name === "clip_search_tool") return `"${String(args.event_description ?? args.query ?? "").slice(0, 64)}"`;
    if (name === "global_browse_tool") return `"${String(args.query ?? args.event_description ?? "").slice(0, 64)}"`;
    if (name === "frame_inspect_tool") return normalizeRangesJS(args.time_ranges_hhmmss ?? args.time_ranges).map((r) => r.join("→")).join(", ").slice(0, 64);
    if (name === "finish") return "answer";
    return "";
  }

  function handleAgentEvent(ev, epoch) {
    if (epoch !== state.videoEpoch) return;
    switch (ev.type) {
      case "prep":
        setRunStatus(ev.label || "Đang chuẩn bị chỉ mục…");
        log("⏳ " + (ev.label || "prep"), "muted");
        break;
      case "run_start": {
        state.agent.maxIter = ev.max_iterations || state.agent.maxIter;
        els.iterLimitLabel.textContent = String(state.agent.maxIter);
        state.agent.iteration = 0;
        state.agent.toolCalls = 0;
        state.agent.tokens = 0;
        state.agent.elapsedMs = null;
        updateAgentStats();
        setRunStatus(`Agent khởi động · tối đa ${state.agent.maxIter} vòng`);
        log(`🧠 Orchestrator: ${shortModel(ev.model)} · VLM: ${shortModel(ev.vlm_model || "")}`, "indigo");
        break;
      }
      case "iteration_start": {
        state.agent.iteration = ev.iteration;
        createIteration(ev.iteration);
        updateAgentStats();
        setRunStatus(`Vòng ${ev.iteration}/${state.agent.maxIter} · 🧠 Agent đang suy luận…`);
        log(`○ Vòng ${ev.iteration} · LLM bắt đầu suy luận`, "violet");
        scrollTrace();
        break;
      }
      case "thought_delta": {
        const ref = getIterRef(ev.iteration);
        ref.thoughtBuf += ev.delta;
        ref.thoughtCard.classList.add("streaming");
        ref.thoughtText.textContent = ref.thoughtBuf;
        scrollTrace();
        break;
      }
      case "thought_done": {
        const ref = getIterRef(ev.iteration);
        ref.thoughtCard.classList.remove("streaming");
        const content = (ev.content || ref.thoughtBuf || "").trim();
        if (content) ref.thoughtText.innerHTML = richText(content);
        else ref.thoughtText.innerHTML = '<span class="muted" style="font-style: italic">(Không có lời suy luận — model gọi tool trực tiếp)</span>';
        ref.thoughtMeta.textContent = ev.elapsed_ms ? `${(ev.elapsed_ms / 1000).toFixed(1)}s · ~${ev.completion_tokens || 0} tok` : "";
        state.agent.tokens += Number(ev.completion_tokens || 0);
        updateAgentStats();
        break;
      }
      case "tool_call": {
        const iterRef = getIterRef(ev.iteration);
        const ref = createActionCard(iterRef, ev);
        state.agent.toolCalls += 1;
        updateAgentStats();
        if (ev.name === "finish") {
          ref.statusLabel.textContent = "Đang chốt…";
          setRunStatus("🏁 Agent đang chốt câu trả lời…");
          log("🏁 Agent gọi finish(answer)", "emerald");
        } else {
          const meta = TOOL_META[ev.name] || TOOL_META.unknown;
          const summary = argSummary(ev.name, ev.args);
          setRunStatus(`🔧 ${meta.desc}${summary ? " · " + summary : ""}`);
          log(`🔧 ${ev.name} · ${meta.desc}${summary ? " · " + summary : ""}`, ev.name === "clip_search_tool" ? "cyan" : ev.name === "global_browse_tool" ? "violet" : "amber");
        }
        scrollTrace();
        break;
      }
      case "tool_phase": {
        const ref = state.agent.actions.get(ev.call_id);
        if (!ref) break;
        addPhase(ref, ev.label || ev.phase, ev.phase);
        setRunStatus(`🔧 ${ref.name} · ${ev.label || ev.phase}`);
        break;
      }
      case "tool_query_vector": {
        const ref = state.agent.actions.get(ev.call_id);
        if (!ref) break;
        const phase = ref.phaseRows.get("embed") || ref.currentPhase;
        if (phase) {
          phase.extraEl.innerHTML = `<span class="vector-strip" title="48 chiều đầu của vector truy vấn">${vectorStripHtml(ev.preview || [])}</span><span>${ev.dim}d</span>`;
        }
        break;
      }
      case "tool_results": {
        const ref = state.agent.actions.get(ev.call_id);
        if (!ref) break;
        completeActivePhases(ref);
        setActionStatus(ref, "done", `✓ ${(ev.elapsed_ms / 1000).toFixed(1)}s`);
        renderClipResults(ref, ev);
        addClipSearchOverlay(ev.results || []);
        const topScore = ev.results && ev.results.length ? Number(ev.results[0].score).toFixed(3) : "0";
        updateSourceCard("clip_search_tool", { count: ev.count, topScore: ev.results?.[0]?.score, elapsed: (ev.elapsed_ms || 0) / 1000 });
        log(`🔎 clip_search_tool → ${ev.count} clip · cosine cao nhất ${topScore} · ${(ev.elapsed_ms / 1000).toFixed(1)}s`, "cyan");
        scrollTrace();
        break;
      }
      case "tool_retrieval": {
        const ref = state.agent.actions.get(ev.call_id);
        if (!ref) break;
        completeActivePhases(ref);
        renderGlobalRetrieval(ref, ev);
        addGlobalBrowseOverlay(ev.results || []);
        updateSourceCard("global_browse_tool", { count: ev.count, elapsed: (ev.elapsed_ms || 0) / 1000 });
        log(`🌐 global_browse_tool → lấy ${ev.count} caption · ${(ev.elapsed_ms / 1000).toFixed(1)}s`, "violet");
        scrollTrace();
        break;
      }
      case "tool_frames": {
        const ref = state.agent.actions.get(ev.call_id);
        if (!ref) break;
        completeActivePhases(ref);
        const isGlobal = ref.name === "global_browse_tool" || ev.tool === "global_browse_tool";
        const head = document.createElement("div");
        head.className = "frames-caption";
        if (isGlobal) {
          head.innerHTML = `<span>Event-centric · khung lấy mẫu đều toàn video:</span><span class="results-note">${ev.frames.length} khung · paper tối đa ${ev.paper_max_frames || 250} frame</span>`;
        } else {
          head.innerHTML = `<span>Khung lấy mẫu:</span>${(ev.ranges || []).map((r) => `<span class="arg-chip">${escapeHtml(r.hms_start)} → ${escapeHtml(r.hms_end)}</span>`).join("")}<span class="results-note">${ev.frames.length} khung · tối đa ${ev.max_frames} · ${ev.fps} fps</span>`;
        }
        const grid = document.createElement("div");
        grid.className = "frame-grid";
        grid.innerHTML = (ev.frames || []).map((f, i) => `
          <div class="frame-cell" data-seek="${f.t}" data-play="0" style="animation-delay:${Math.min(i * 22, 360)}ms" title="Bấm để xem khung ${escapeHtml(f.hms)}">
            <img src="${f.url}" loading="lazy" alt="frame ${escapeHtml(f.hms)}" />
            <span class="frame-time">${escapeHtml(f.hms)}</span>
          </div>`).join("");
        ref.body.appendChild(head);
        ref.body.appendChild(grid);
        if (isGlobal) {
          addGlobalBrowseFrameOverlay(ev.frames || []);
          updateSourceCard("global_browse_tool", { count: ev.frames.length, frameCount: ev.frames.length });
          log(`🌐 global_browse_tool → ${ev.frames.length} khung mẫu đều toàn video (paper: tối đa ${ev.paper_max_frames || 250} frame)`, "violet");
        } else {
          addFrameInspectOverlay(ev.frames || [], ev.ranges || []);
          updateSourceCard("frame_inspect_tool", { count: ev.frames.length, rangeText: (ev.ranges || []).map((r) => `${r.hms_start}–${r.hms_end}`).join(", ") });
          log(`👁 frame_inspect_tool → ${ev.frames.length} khung hình (${(ev.ranges || []).map((r) => `${r.hms_start}–${r.hms_end}`).join(", ")})`, "amber");
        }
        scrollTrace();
        break;
      }
      case "tool_llm_start": {
        const ref = state.agent.actions.get(ev.call_id);
        if (!ref) break;
        const isVlm = ev.tool === "frame_inspect_tool" || ev.tool === "global_browse_tool";
        const wrap = document.createElement("div");
        wrap.className = "llm-stream-wrap";
        wrap.innerHTML = `
          <div class="llm-stream-head">
            <span>${isVlm ? "👁" : "🧠"}</span>
            <span>${escapeHtml(ev.label || "Đang sinh phản hồi")}</span>
            <b>${escapeHtml(shortModel(ev.model || ""))}</b>
            <span class="llm-meta"></span>
          </div>
          <div class="llm-stream streaming"></div>`;
        ref.body.appendChild(wrap);
        ref.llmBox = {
          wrap,
          textEl: wrap.querySelector(".llm-stream"),
          metaEl: wrap.querySelector(".llm-meta"),
          buf: "",
        };
        setRunStatus(
          ev.tool === "global_browse_tool"
            ? `👁 VLM đang quan sát ${ev.frame_count || ""} khung hình toàn video…`
            : ev.tool === "frame_inspect_tool"
              ? `👁 VLM đang quan sát ${ev.frame_count || ""} khung hình…`
              : "🧠 LLM đang tổng hợp…"
        );
        scrollTrace();
        break;
      }
      case "tool_delta": {
        const ref = state.agent.actions.get(ev.call_id);
        if (!ref || !ref.llmBox) break;
        ref.llmBox.buf += ev.delta;
        ref.llmBox.textEl.textContent = ref.llmBox.buf;
        ref.llmBox.textEl.scrollTop = ref.llmBox.textEl.scrollHeight;
        scrollTrace();
        break;
      }
      case "tool_llm_done": {
        const ref = state.agent.actions.get(ev.call_id);
        if (!ref) break;
        const isFrame = ev.tool === "frame_inspect_tool";
        const isGlobal = ev.tool === "global_browse_tool";
        if (ref.llmBox) {
          ref.llmBox.textEl.classList.remove("streaming");
          ref.llmBox.textEl.innerHTML = richText(ev.content || "(rỗng)");
          ref.llmBox.metaEl.textContent = `${(ev.elapsed_ms / 1000).toFixed(1)}s · ~${ev.completion_tokens || 0} tok`;
        }
        if (isGlobal) {
          updateSourceCard("global_browse_tool", { elapsed: (ev.elapsed_ms || 0) / 1000, frameCount: ev.frame_count });
        }
        state.agent.tokens += Number(ev.completion_tokens || 0);
        updateAgentStats();
        log(isFrame
          ? `👁 VLM trả lời xong · ${(ev.elapsed_ms / 1000).toFixed(1)}s · ~${ev.completion_tokens || 0} tok`
          : isGlobal
            ? `🌐 VLM mô tả sự kiện toàn video xong · ${(ev.elapsed_ms / 1000).toFixed(1)}s · ~${ev.completion_tokens || 0} tok`
            : `🧠 LLM tổng hợp xong · ${(ev.elapsed_ms / 1000).toFixed(1)}s · ~${ev.completion_tokens || 0} tok`,
          isFrame ? "amber" : "violet");
        scrollTrace();
        break;
      }
      case "tool_error": {
        const ref = state.agent.actions.get(ev.call_id);
        if (!ref) break;
        completeActivePhases(ref);
        setActionStatus(ref, "error", "✕ Lỗi");
        const box = document.createElement("div");
        box.className = "tool-error-box";
        box.textContent = ev.message || "Tool lỗi";
        ref.body.appendChild(box);
        log(`⚠ ${ref.name}: ${String(ev.message || "").slice(0, 100)}`, "amber");
        setRunStatus(`⚠ ${ref.name} báo lỗi — Agent sẽ thử lại`);
        break;
      }
      case "observation": {
        const ref = state.agent.actions.get(ev.call_id);
        if (!ref) break;
        completeActivePhases(ref);
        if (ref.name !== "finish") {
          if (ref.statusEl.classList.contains("running")) {
            setActionStatus(ref, "done", `✓ ${(ev.elapsed_ms / 1000).toFixed(1)}s`);
          }
          const details = document.createElement("details");
          details.className = "obs-footer";
          details.innerHTML = `<summary>Xem kết quả gửi lại Agent · ${fmtInt(ev.chars)} ký tự · ${(ev.elapsed_ms / 1000).toFixed(1)}s</summary><pre></pre>`;
          details.querySelector("pre").textContent = ev.content || "";
          ref.obsSlot.appendChild(details);
          log(`↳ ${ev.name} trả kết quả cho Agent · ${fmtInt(ev.chars)} ký tự · ${(ev.elapsed_ms / 1000).toFixed(1)}s`, "muted");
        }
        scrollTrace();
        break;
      }
      case "final_answer": {
        state.agent.final = ev;
        for (const ref of state.agent.actions.values()) {
          if (ref.name === "finish") setActionStatus(ref, "done", "✓ Đã chốt");
        }
        const iterRef = state.agent.iters.get(ev.iteration) || Array.from(state.agent.iters.values()).pop();
        const card = buildFinalCard(ev);
        if (iterRef) iterRef.iterBody.appendChild(card);
        else els.trace.appendChild(card);
        state.agent.finalCard = card;
        updateTabIndicator();
        log("🏁 Đã có câu trả lời cuối cùng", "emerald");
        scrollTrace(true);
        break;
      }
      case "run_done": {
        const m = ev.metrics || {};
        state.agent.iteration = m.iterations ?? state.agent.iteration;
        state.agent.toolCalls = m.tool_calls ?? state.agent.toolCalls;
        state.agent.tokens = m.completion_tokens ?? state.agent.tokens;
        state.agent.elapsedMs = m.elapsed_ms ?? state.agent.elapsedMs;
        state.agent.running = false;
        stopTimer();
        updateAgentStats();
        if (state.agent.finalCard) fillFinalStats(state.agent.finalCard, m);
        if (m.aborted) {
          finishRunStatus("■ Đã dừng", "error");
        } else if (state.agent.final) {
          finishRunStatus(`✓ Hoàn tất · ${m.iterations} vòng · ${m.tool_calls} tool calls · ${((m.elapsed_ms || 0) / 1000).toFixed(1)}s`, "done");
          log(`✓ Hoàn tất · ${m.iterations} vòng · ${m.tool_calls} tool calls · ~${fmtInt(m.completion_tokens || 0)} token · ${((m.elapsed_ms || 0) / 1000).toFixed(1)}s`, "emerald");
        } else {
          finishRunStatus("Agent kết thúc nhưng chưa có câu trả lời", "error");
        }
        updateTabIndicator();
        break;
      }
      case "error": {
        toast(ev.message || "Có lỗi xảy ra");
        log("✕ " + (ev.message || "Có lỗi xảy ra"), "rose");
        if (ev.detail) console.error(ev.detail);
        finishRunStatus("Lỗi: " + String(ev.message || "").slice(0, 140), "error");
        const box = document.createElement("div");
        box.className = "final-card error-card";
        box.innerHTML = `
          <div class="final-label">⚠ LỖI</div>
          <div class="final-answer">${escapeHtml(ev.message || "Có lỗi xảy ra")}</div>
          <p class="error-help">Thử bấm <b>Chạy Agent Realtime</b> lần nữa. Nếu vẫn lỗi, kiểm tra kết nối model trong tệp <code>.env</code>.</p>`;
        els.trace.appendChild(box);
        scrollTrace();
        break;
      }
      default:
        break;
    }
  }

  // ------------------------------------------------------------------ tabs
  function switchTab(tab) {
    if (tab !== "build" && tab !== "agent") return;
    state.tab = tab;
    $$(".phase-tab", els.phaseTabs).forEach((b) => b.classList.toggle("active", b.dataset.tab === tab));
    els.viewBuild.classList.toggle("hidden", tab !== "build");
    els.viewAgent.classList.toggle("hidden", tab !== "agent");
    state.timelineDirty = true;
    syncRail();
    if (tab === "agent") {
      autoResizeQuestion();
      requestAnimationFrame(positionCompactComposer);
    }
    const finalCard = state.agent.finalCard;
    if (tab === "agent" && finalCard) {
      setTimeout(() => { if (finalCard.isConnected) finalCard.scrollIntoView({ behavior: "smooth", block: "nearest" }); }, 60);
    }
  }

  // ------------------------------------------------------------------ delegated clicks in panels
  document.addEventListener("click", (e) => {
    // clickable timestamps
    const ts = e.target.closest(".ts-chip");
    if (ts) {
      const t = parseTimeFlex(ts.dataset.ts || "0");
      seekTo(t, true);
      return;
    }
    // result text: expand/collapse caption instead of seeking
    const resultText = e.target.closest(".result-text");
    if (resultText) {
      const row = resultText.closest(".result-row");
      if (row) {
        if (!row.classList.contains("expanded") || resultText.scrollHeight > resultText.clientHeight + 2) {
          // if collapsed and overflowing, just toggle; if already expanded, collapse
          row.classList.toggle("expanded");
        }
        return;
      }
    }
    // generic seekable elements
    const seekEl = e.target.closest("[data-seek]");
    if (seekEl) {
      const t = parseFloat(seekEl.dataset.seek);
      if (!Number.isNaN(t)) {
        seekTo(t, seekEl.dataset.play === "1");
      }
      return;
    }
  });

  // ------------------------------------------------------------------ bind events
  function bindEvents() {
    $$(".phase-tab", els.phaseTabs).forEach((btn) => {
      btn.addEventListener("click", () => switchTab(btn.dataset.tab));
    });
    // icon rail + off-canvas video library
    els.railLibrary.addEventListener("click", toggleDrawer);
    els.btnCurrentVideo.addEventListener("click", openDrawer);
    els.btnCloseDrawer.addEventListener("click", closeDrawer);
    els.drawerBackdrop.addEventListener("click", closeDrawer);
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && els.libraryDrawer.classList.contains("open")) closeDrawer();
    });
    els.railPresets.addEventListener("click", () => {
      switchTab("agent");
      setPresetsVisible(true);
      closeDrawer();
      setTimeout(() => els.presetsSection.scrollIntoView({ behavior: "smooth", block: "nearest" }), 80);
    });
    els.railHelp.addEventListener("click", () => els.helpModal.showModal());
    els.btnTogglePresets.addEventListener("click", () => {
      const nowHidden = els.presetsSection.classList.toggle("hidden");
      if (!nowHidden) setTimeout(() => els.presetsSection.scrollIntoView({ behavior: "smooth", block: "nearest" }), 50);
    });
    // progress panel disclosure
    const toggleProgress = () => els.progressPanel.classList.toggle("collapsed");
    els.pbBar.addEventListener("click", toggleProgress);
    els.pbBar.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toggleProgress(); }
    });
    els.btnBuild.addEventListener("click", () => { if (!state.build.running && !state.import.running) startBuild(); });
    els.ytForm.addEventListener("submit", (e) => {
      e.preventDefault();
      startYouTubeImport(els.ytUrl.value);
    });
    els.btnGoAgent.addEventListener("click", () => {
      switchTab("agent");
      setTimeout(() => els.questionInput.focus(), 80);
    });
    els.btnAsk.addEventListener("click", startAsk);
    els.btnStop.addEventListener("click", stopAgent);
    els.btnNewQuestion.addEventListener("click", startNewQuestion);
    els.questionInput.addEventListener("input", () => {
      const val = els.questionInput.value;
      autoResizeQuestion();
      if (state.selectedQuestion && val !== state.selectedQuestion.question) {
        state.selectedQuestion = null;
        clearPresetSelection();
        renderSelectedQInfo();
      }
      updateAskButton();
    });
    els.questionInput.addEventListener("keydown", (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
        e.preventDefault();
        if (!state.agent.running && els.questionInput.value.trim()) startAsk();
      }
    });
    els.btnClearLog.addEventListener("click", () => { els.log.innerHTML = ""; });
    els.nowClipText.addEventListener("click", () => els.nowClipText.classList.toggle("expanded"));
    const openHelp = () => { closeDrawer(); els.helpModal.showModal(); };
    els.btnHelp.addEventListener("click", openHelp);
    els.btnHelpClose.addEventListener("click", () => els.helpModal.close());
    els.helpModal.addEventListener("click", (e) => { if (e.target === els.helpModal) els.helpModal.close(); });

    // video events
    video.addEventListener("timeupdate", () => {
      if (!state.current) return;
      state.playhead = video.currentTime || 0;
      state.timelineDirty = true;
      updateTimeUI(state.playhead);
      updateNowClip(state.playhead);
    });
    video.addEventListener("seeked", () => {
      if (!state.current) return;
      state.playhead = video.currentTime || 0;
      state.timelineDirty = true;
      updateTimeUI(state.playhead);
      updateNowClip(state.playhead);
    });
    video.addEventListener("loadedmetadata", () => { state.timelineDirty = true; });
    video.addEventListener("error", () => { if (state.current) toast("Không phát được video " + state.current.id); });

    // timeline interaction
    canvas.addEventListener("pointerdown", (e) => {
      if (!state.current) return;
      tlSeeking = true;
      canvas.setPointerCapture(e.pointerId);
      const { t } = tlTimeFromEvent(e);
      els.timelineTip.classList.add("hidden");
      seekTo(t, false);
    });
    canvas.addEventListener("pointermove", (e) => {
      if (!state.current) return;
      const { t, rect } = tlTimeFromEvent(e);
      state.hoverT = t;
      state.timelineDirty = true;
      if (tlSeeking) {
        els.timelineTip.classList.add("hidden");
        seekTo(t, false);
      } else {
        showTimelineTip(t, e.clientX - rect.left, rect.width);
      }
    });
    const endTlDrag = (e) => {
      if (!tlSeeking) return;
      tlSeeking = false;
      try { canvas.releasePointerCapture(e.pointerId); } catch (_) { /* ignore */ }
    };
    canvas.addEventListener("pointerup", endTlDrag);
    canvas.addEventListener("pointercancel", endTlDrag);
    canvas.addEventListener("pointerleave", () => {
      if (tlSeeking) return;
      state.hoverT = null;
      state.timelineDirty = true;
      els.timelineTip.classList.add("hidden");
    });

    let resizeTimer = null;
    window.addEventListener("resize", () => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => {
        state.baseLayerKey = "";
        state.timelineDirty = true;
        positionCompactComposer();
      }, 120);
    });

    // database clip bar events
    if (els.clipDbBar) {
      els.clipDbBar.addEventListener("click", (e) => {
        const btn = e.target.closest(".clipdb-item[data-clip-i]");
        if (!btn) return;
        selectClipDb(Number(btn.dataset.clipI));
      });
    }
    if (els.clipDbSearch) {
      els.clipDbSearch.addEventListener("input", () => {
        state.clipDb.query = els.clipDbSearch.value || "";
        renderClipDbBar(false);
      });
      els.clipDbSearch.addEventListener("keydown", (e) => {
        if (e.key !== "Enter") return;
        e.preventDefault();
        const matches = clipDbFiltered();
        if (matches.length) selectClipDb(matches[0], { scrollActive: true });
      });
    }
    if (els.btnOpenClipDb) {
      els.btnOpenClipDb.addEventListener("click", () => {
        els.clipDbSection?.scrollIntoView({ behavior: "smooth", block: "start" });
      });
    }
  }

  // ------------------------------------------------------------------ init
  async function init() {
    bindEvents();
    requestAnimationFrame(rafLoop);
    els.runStatIter.title = "Số vòng ReAct Agent đã chạy";
    els.runStatTools.title = "Số lần Agent gọi tool (kể cả bước finish)";
    els.runStatTokens.title = "Số token model sinh ra (ước lượng), không tính token đầu vào";
    els.runStatTime.title = "Thời gian chạy của lượt hỏi hiện tại";
    try {
      const res = await fetch("/api/videos");
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      state.videos = data.videos || [];
      state.config = data.config || {};
      els.modelName.textContent = shortModel(state.config.llm_model || "model");
      const maxIter = state.config.limits?.max_iterations || 6;
      state.agent.maxIter = maxIter;
      els.iterLimitLabel.textContent = String(maxIter);
      updateAgentStats();
      renderVideoList();
      if (state.videos.length) {
        await selectVideo(state.videos[0].id);
      } else {
        els.videoTitle.textContent = "Không tìm thấy video";
        els.nowClipText.textContent = "Thư mục dữ liệu chưa có video nào.";
        toast("Không có video nào trong thư mục dữ liệu", "info");
      }
    } catch (e) {
      console.error(e);
      toast("Không kết nối được server: " + e.message);
      els.modelName.textContent = "mất kết nối";
    }
  }

  init();
})();
