/* ===========================================================
   Pickle Office · app
   Single source of truth: Cloud Firestore office/state (로그인한 소유자만)
   =========================================================== */

(function () {
  "use strict";

  const POLL_MS = 30000;
  const LOCAL_KEY = "pickleOffice.local.v3";
  const TZ = "Asia/Seoul";
  const ALLOWED_EMAIL = (window.FIREBASE_ALLOWED_EMAIL || "cngiddksla3@gmail.com").toLowerCase();
  const COL = "office";
  const DOC = "state";

  /* 다섯 번째 멤버 클로드는 Firestore office/state 의 members[] 에 아직 없을 수 있어,
     없거나 이미지·좌석 값이 비어 있으면 화면에서 기본값으로 보강한다.
     (공개 저장소에 남겨도 되는 값만 쓴다 — 이름·역할·이미지 경로·좌표) */
  const CLAUDE_MEMBER = {
    id: "claude",
    name: "클로드",
    role: "Claude · 카드뉴스 기획·카피·리서치",
    status: "여유",
    statusType: "free",
    accent: "#d97757",
    avatar: "assets/claude.png",
    seat: { x: 44.0, y: 55.5, pose: "chair", figure: "assets/claude-cut.png" },
    summary: "이슈트렌드 카드뉴스의 뉴스 소싱·후킹·캡션 초안을 맡아요."
  };

  function ensureClaude(members) {
    const list = Array.isArray(members) ? members.slice() : [];
    const idx = list.findIndex((m) => m && !m.open && (m.id === "claude" || /클로드/.test(m.name || "")));
    if (idx === -1) {
      list.push({ ...CLAUDE_MEMBER, seat: { ...CLAUDE_MEMBER.seat } });
      return list;
    }
    const m = list[idx];
    const seat = m.seat ? { ...m.seat } : {};
    if (seat.x == null) seat.x = CLAUDE_MEMBER.seat.x;
    if (seat.y == null) seat.y = CLAUDE_MEMBER.seat.y;
    if (!seat.pose) seat.pose = CLAUDE_MEMBER.seat.pose;
    if (!seat.figure) seat.figure = CLAUDE_MEMBER.seat.figure;
    list[idx] = {
      ...m,
      name: m.name || CLAUDE_MEMBER.name,
      role: m.role || CLAUDE_MEMBER.role,
      accent: m.accent || CLAUDE_MEMBER.accent,
      avatar: m.avatar || CLAUDE_MEMBER.avatar,
      seat
    };
    return list;
  }

  /* ---------------------------------------------------------- fallback
     Public-safe shell only. The real data lives in Firestore (office/state)
     and is readable only by the signed-in owner account, so nothing private
     may ever be written here or into the repo. */
  const FALLBACK = {
    updatedAt: null,
    office: { name: "픽클 오피스", subtitle: "3D 오션뷰 합동 비서실", timezone: TZ, nightStart: 20, nightEnd: 6 },
    repo: { owner: "cngiddksla3-beep", name: "pickle-office", branch: "main", pagesUrl: "https://cngiddksla3-beep.github.io/pickle-office/" },
    members: [
      { id: "pickle", name: "마럽츄", role: "대표 · 리빙·블로그 총괄", status: "여유", statusType: "free", accent: "#7bbf3f", avatar: "assets/pickle.png", seat: { x: 62.6, y: 29.4, pose: "desk", figure: "assets/pickle-cut.png" }, summary: "상태를 불러오지 못했어요." },
      { id: "chatty", name: "채티", role: "ChatGPT · 전략기획·원고", status: "업무 중", statusType: "busy", accent: "#3b8fd8", avatar: "assets/chatty.png", seat: { x: 79.0, y: 61.3, pose: "chair", figure: "assets/chatty-cut.png" }, summary: "상태를 불러오지 못했어요." },
      { id: "seat-3", name: "츄츄", role: "개인 비서 · 일정·생활·업무", status: "여유", statusType: "free", accent: "#f29cb8", avatar: "assets/chuchu.png", seat: { x: 24.2, y: 73.9, pose: "chair", figure: "assets/chuchu-cut.png" }, summary: "상태를 불러오지 못했어요." },
      { id: "seat-4", name: "챗티츄츄", role: "ChatGPT Dot · 콘텐츠·업무 지원", status: "여유", statusType: "free", accent: "#8c6fbd", avatar: "assets/chatty-chuchu.png", seat: { x: 60, y: 83, pose: "chair", figure: "assets/chatty-chuchu-cut.png" }, summary: "상태를 불러오지 못했어요." },
      { id: "claude", name: "클로드", role: "Claude · 카드뉴스 기획·카피·리서치", status: "여유", statusType: "free", accent: "#d97757", avatar: "assets/claude.png", seat: { x: 44.0, y: 55.5, pose: "chair", figure: "assets/claude-cut.png" }, summary: "상태를 불러오지 못했어요." }
    ],
    feed: []
  };

  /* ---------------------------------------------------------- elements */
  const $ = (sel) => document.querySelector(sel);
  const stage = $("#stage");
  const scene = $("#scene");
  const seatsEl = $("#seats");
  const clockEl = $("#clock");
  const phaseEl = $("#phase");
  const stageBg = $("#stageBg");
  const stageBgSlot = $("#stageBgSlot");
  const bgBtn = $("#bgBtn");
  const bgBtnLabel = $("#bgBtnLabel");
  const syncNote = $("#syncNote");
  const dockAvatar = $("#dockAvatar").querySelector("img");
  const dockName = $("#dockName");
  const dockRole = $("#dockRole");
  const dockStatus = $("#dockStatus");
  const dockSummary = $("#dockSummary");
  const dockBtn = $("#dockBtn");
  const modal = $("#modal");
  const panelBody = $("#panelBody");
  const panelAvatar = $("#panelAvatar").querySelector("img");
  const panelName = $("#panelName");
  const panelRole = $("#panelRole");
  const panelStatus = $("#panelStatus");
  const footRepo = $("#footRepo");
  const footUpdated = $("#footUpdated");
  const shellEl = $("#shell");
  const lockEl = $("#lock");
  const lockTitle = $("#lockTitle");
  const lockDesc = $("#lockDesc");
  const lockGoogle = $("#lockGoogle");
  const lockGoogleLabel = $("#lockGoogleLabel");
  const lockStatus = $("#lockStatus");
  const lockOut = $("#lockOut");
  const footUser = $("#footUser");
  const footOut = $("#footOut");

  /* ---------------------------------------------------------- state */
  let state = null;
  let selectedId = null;
  let activeTab = "work";
  let lastCheck = null;
  let local = readLocal();
  let toastEl = null;

  /* ---------------------------------------------------------- helpers */
  function readLocal() {
    try {
      const raw = localStorage.getItem(LOCAL_KEY);
      if (!raw) return { pending: [] };
      const parsed = JSON.parse(raw);
      return { pending: Array.isArray(parsed.pending) ? parsed.pending : [] };
    } catch (e) {
      return { pending: [] };
    }
  }

  function writeLocal() {
    try {
      localStorage.setItem(LOCAL_KEY, JSON.stringify({ pending: local.pending }));
    } catch (e) { /* storage full or blocked: preview still works this session */ }
  }

  function tint(hex, amount) {
    if (!hex || hex[0] !== "#" || hex.length !== 7) return "#e8e3d6";
    const n = parseInt(hex.slice(1), 16);
    const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
    const mix = (c) => Math.round(c + (255 - c) * amount);
    return `rgb(${mix(r)}, ${mix(g)}, ${mix(b)})`;
  }

  function esc(str) {
    return String(str == null ? "" : str)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }

  function kstParts(date) {
    const fmt = new Intl.DateTimeFormat("en-GB", {
      timeZone: TZ, hour12: false,
      year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", second: "2-digit"
    });
    const out = {};
    for (const p of fmt.formatToParts(date)) out[p.type] = p.value;
    return out;
  }

  function fmtDateTime(iso) {
    const d = new Date(iso);
    if (isNaN(d)) return String(iso || "");
    return new Intl.DateTimeFormat("ko-KR", {
      timeZone: TZ, month: "long", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false
    }).format(d);
  }

  function fmtTime(iso) {
    const d = new Date(iso);
    if (isNaN(d)) return String(iso || "");
    return new Intl.DateTimeFormat("ko-KR", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hour12: false }).format(d);
  }

  function fmtRelative(iso) {
    const d = new Date(iso);
    if (isNaN(d)) return fmtDateTime(iso);
    const diff = (Date.now() - d.getTime()) / 1000;
    if (diff < 60) return "방금 전";
    if (diff < 3600) return `${Math.floor(diff / 60)}분 전`;
    if (diff < 86400) return `${Math.floor(diff / 3600)}시간 전`;
    if (diff < 172800) return `어제 ${fmtTime(iso)}`;
    return fmtDateTime(iso);
  }

  function statusClass(type) {
    const t = String(type || "").toLowerCase();
    if (t === "busy") return "status--busy";
    if (t === "wait") return "status--wait";
    if (t === "away") return "status--away";
    return "status--free";
  }

  function chipClass(label) {
    const s = String(label || "");
    if (s.startsWith("진행")) return "chip chip--진행";
    if (s.startsWith("대기")) return "chip chip--대기";
    if (s.startsWith("멈")) return "chip chip--멈춤";
    if (s.startsWith("완료")) return "chip chip--완료";
    return "chip";
  }

  function repoUrl() {
    const r = (state && state.repo) || {};
    return `https://github.com/${r.owner || ""}/${r.name || ""}`;
  }

  function pagesUrl() {
    const r = (state && state.repo) || {};
    return r.pagesUrl || (r.owner ? `https://${r.owner}.github.io/${r.name}/` : "");
  }

  function statePath() {
    return "office/state";
  }

  function escapeAttr(s) { return esc(s).replace(/\n/g, "&#10;"); }

  function nowIso() {
    const p = kstParts(new Date());
    return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}+09:00`;
  }

  /* ---------------------------------------------------------- toast */
  function toast(msg) {
    if (!toastEl) {
      toastEl = document.createElement("div");
      toastEl.className = "toast";
      document.body.appendChild(toastEl);
    }
    toastEl.textContent = msg;
    toastEl.classList.add("is-on");
    clearTimeout(toast._t);
    toast._t = setTimeout(() => toastEl.classList.remove("is-on"), 2400);
  }

  async function copyText(text, okMsg) {
    let done = false;
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
        done = true;
      }
    } catch (e) { done = false; }
    if (!done) {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "");
      ta.style.position = "fixed";
      ta.style.top = "-1000px";
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand("copy"); done = true; } catch (e) { done = false; }
      document.body.removeChild(ta);
    }
    toast(done ? (okMsg || "복사했어요") : "복사가 막혔어요. 직접 선택해 주세요.");
    return done;
  }

  /* ---------------------------------------------------------- clock */

  /* KST time-of-day background slots.
     The art itself is generated outside this repo (ChatGPT/채티) and dropped in as
     assets/bg-<key>.(png|jpg|jpeg|webp). When a slot has no file yet we keep the
     default assets/office-bg.jpg, so the live page never shows a broken image. */
  const BG_SLOTS = [
    { key: "morning", label: "아침", from: "06:00", to: "11:00", start: 6,  end: 11 },
    { key: "day",     label: "낮",   from: "11:00", to: "17:00", start: 11, end: 17 },
    { key: "sunset",  label: "노을", from: "17:00", to: "20:00", start: 17, end: 20 },
    { key: "night",   label: "밤",   from: "20:00", to: "06:00", start: 20, end: 6 }
  ];
  const BG_EXTS = ["png", "jpg", "jpeg", "webp"];
  const BG_RETRY_MS = 10 * 60 * 1000;   // re-check a missing slot art every 10 min
  const BG_PREVIEW_ORDER = [null, "morning", "day", "sunset", "night"];

  const bgLookup = new Map();           // key -> { src: string|null, triedAt: number }
  let bgPreview = null;                 // manual preview slot, null = follow KST
  let bgAppliedKey = null;
  let bgAppliedSrc = null;
  let bgToken = 0;

  function slotForHour(hour) {
    for (const s of BG_SLOTS) {
      if (hour >= s.start && hour < s.end) return s;
    }
    return BG_SLOTS[BG_SLOTS.length - 1]; // night wraps over midnight
  }

  function autoSlot() {
    return slotForHour(Number(kstParts(new Date()).hour));
  }

  function probeImage(src) {
    return new Promise((resolve) => {
      const img = new Image();
      img.onload = () => resolve(img.naturalWidth > 0 ? src : null);
      img.onerror = () => resolve(null);
      img.src = src;
    });
  }

  /* first existing extension wins; misses are cached (and retried after BG_RETRY_MS) */
  async function bgSrcFor(key) {
    const hit = bgLookup.get(key);
    const now = Date.now();
    if (hit && (hit.src || now - hit.triedAt < BG_RETRY_MS)) return hit.src;

    let found = null;
    for (const ext of BG_EXTS) {
      found = await probeImage(`assets/bg-${key}.${ext}`);
      if (found) break;
    }
    bgLookup.set(key, { src: found, triedAt: Date.now() });
    return found;
  }

  async function syncBackground() {
    const auto = autoSlot();
    const slot = bgPreview ? BG_SLOTS.find((s) => s.key === bgPreview) || auto : auto;
    const token = ++bgToken;
    const src = await bgSrcFor(slot.key);
    if (token !== bgToken) return; // a newer switch won

    if (src) {
      if (src !== bgAppliedSrc) {
        stageBgSlot.style.backgroundImage = `url("${src}")`;
      }
      stageBgSlot.classList.add("is-on");
      stage.dataset.slot = slot.key;
    } else {
      stageBgSlot.classList.remove("is-on");
      stage.dataset.slot = "default";
    }
    bgAppliedSrc = src;
    bgAppliedKey = slot.key;
  }

  function updateBgBtn() {
    const auto = autoSlot();
    const previewSlot = bgPreview ? BG_SLOTS.find((s) => s.key === bgPreview) : null;
    bgBtn.classList.toggle("is-preview", !!previewSlot);
    if (previewSlot) {
      bgBtnLabel.textContent = previewSlot.label;
      bgBtn.setAttribute("aria-pressed", "true");
      bgBtn.title = `${previewSlot.label} 배경 미리보기 중 · 누르면 다음 배경`;
      bgBtn.style.setProperty("--bg-dot", "#ffc27a");
      bgBtn.dataset.slotKey = previewSlot.key;
    } else {
      bgBtnLabel.textContent = "자동";
      bgBtn.setAttribute("aria-pressed", "false");
      bgBtn.title = `자동 · 지금은 ${auto.label} (${auto.from}–${auto.to} KST)`;
      bgBtn.style.setProperty("--bg-dot", "#9bd06a");
      bgBtn.dataset.slotKey = "auto";
    }
    return { auto, previewSlot };
  }

  function renderPhase(auto, previewSlot) {
    const shown = previewSlot || auto;
    phaseEl.textContent = previewSlot
      ? `${shown.label} ${shown.from}–${shown.to} · 미리보기`
      : `${shown.label} ${shown.from}–${shown.to} KST`;
    BG_SLOTS.forEach((s) => phaseEl.classList.toggle(`is-${s.key}`, s.key === shown.key));
    return shown;
  }

  function tickClock() {
    const p = kstParts(new Date());
    clockEl.textContent = `${p.hour}:${p.minute}:${p.second}`;
    const { auto, previewSlot } = updateBgBtn();
    const shown = renderPhase(auto, previewSlot);

    /* re-sync only when the shown slot changed, or to retry a missing slot art */
    if (shown.key !== bgAppliedKey) {
      syncBackground();
    } else if (!bgAppliedSrc) {
      const hit = bgLookup.get(shown.key);
      if (hit && Date.now() - hit.triedAt > BG_RETRY_MS) syncBackground();
    }
  }

  bgBtn.addEventListener("click", async () => {
    const i = BG_PREVIEW_ORDER.indexOf(bgPreview);
    bgPreview = BG_PREVIEW_ORDER[(i + 1) % BG_PREVIEW_ORDER.length];
    const { auto, previewSlot } = updateBgBtn();
    const slot = previewSlot || auto;
    renderPhase(auto, previewSlot);

    const known = bgLookup.get(slot.key);
    const src = known && known.src ? known.src : await bgSrcFor(slot.key);
    if (!src) {
      toast(`${slot.label} 배경이 아직 없어요. assets/bg-${slot.key}.png 를 넣으면 바로 보여요.`);
    }
    syncBackground();
  });

  /* ---------------------------------------------------------- render: seats */
  function renderSeats() {
    seatsEl.innerHTML = "";
    const members = (state && state.members) || [];

    members.forEach((m, i) => {
      const seat = m.seat || {};
      const accent = m.accent || "#9bc46f";
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "seat" + (m.open ? " seat--open" : "");
      btn.dataset.id = m.id;
      if (seat.pose) btn.dataset.pose = seat.pose;
      btn.style.setProperty("--x", seat.x != null ? seat.x : 50);
      btn.style.setProperty("--mx", mobileX(seat.x != null ? seat.x : 50));
      btn.style.setProperty("--y", seat.y != null ? seat.y : 50);
      btn.style.setProperty("--accent", accent);
      btn.style.setProperty("--accent-soft", tint(accent, 0.78));
      btn.style.animationDelay = `${i * 0.7}s`;
      btn.setAttribute("aria-label", `${m.name} ${m.role} · ${m.status}`);

      const figure = m.open
        ? `<span class="seat__fig" aria-hidden="true">+</span>`
        : `<span class="seat__fig" aria-hidden="true">
             <img src="${esc(seat.figure || m.avatar || "")}" alt="">
             <span class="seat__shadow"></span>
           </span>`;

      btn.innerHTML = `
        <span class="seat__badge">
          <span class="seat__avatar${m.avatar ? "" : " seat__avatar--empty"}">${m.avatar ? `<img src="${esc(m.avatar)}" alt="">` : `<span aria-hidden="true">+</span>`}</span>
          <span class="seat__meta">
            <span class="seat__name">${esc(m.name)}</span>
            <span class="seat__role">${esc(m.role)}</span>
          </span>
          <span class="status ${statusClass(m.statusType)}">${esc(m.status)}</span>
        </span>
        ${figure}`;

      btn.addEventListener("click", () => select(m.id, true));
      seatsEl.appendChild(btn);
    });

    markSelected();
  }

  /* On narrow screens the scene is cropped to 4:3 with a centred cover crop,
     so a seat at image x% lands at a different place on screen. */
  function mobileX(x) {
    const CROP = 6.35;      /* % of image width cropped on each side at 4:3 */
    const VISIBLE = 87.3;   /* % of image width still visible */
    return Math.min(97, Math.max(3, ((Number(x) - CROP) / VISIBLE) * 100));
  }

  function markSelected() {
    seatsEl.querySelectorAll(".seat").forEach((el) => {
      el.classList.toggle("is-selected", el.dataset.id === selectedId);
    });
  }

  function memberById(id) {
    return ((state && state.members) || []).find((m) => m.id === id) || null;
  }

  function select(id, openModal) {
    const m = memberById(id);
    if (!m) return;
    selectedId = id;
    markSelected();
    renderDock(m);
    if (openModal) openPanel(m);
  }

  function renderDock(m) {
    if (!m) return;
    dockAvatar.src = m.avatar || "";
    dockAvatar.alt = m.name;
    dockName.textContent = m.name;
    dockRole.textContent = m.role;
    dockStatus.className = "status " + statusClass(m.statusType);
    dockStatus.textContent = m.status;
    dockSummary.textContent = m.summary || "";
    const box = dockAvatar.parentElement;
    box.style.setProperty("--accent", m.accent || "#9bc46f");
    box.style.setProperty("--accent-soft", tint(m.accent || "#9bc46f", 0.78));
  }

  /* ---------------------------------------------------------- render: feed */
  function allFeed() {
    const remote = (state && Array.isArray(state.feed)) ? state.feed : [];
    const remoteIds = new Set(remote.map((f) => f.id));
    const pending = local.pending.filter((f) => !remoteIds.has(f.id));
    return pending.map((f) => ({ ...f, local: true })).concat(remote);
  }

  function dropSyncedLocal() {
    const remote = (state && Array.isArray(state.feed)) ? state.feed : [];
    const remoteIds = new Set(remote.map((f) => f.id));
    const kept = local.pending.filter((f) => !remoteIds.has(f.id));
    if (kept.length !== local.pending.length) {
      local.pending = kept;
      writeLocal();
    }
  }

  /* ---------------------------------------------------------- modal */
  function openPanel(m) {
    activeTab = "work";
    syncTabs();
    renderPanelHead(m);
    renderPanelBody(m);
    modal.hidden = false;
    document.body.classList.add("is-locked");
    const closeBtn = $("#panelClose");
    closeBtn.focus({ preventScroll: true });
  }

  function closePanel() {
    modal.hidden = true;
    document.body.classList.remove("is-locked");
    const sel = seatsEl.querySelector(`.seat[data-id="${selectedId}"]`);
    if (sel) sel.focus({ preventScroll: true });
  }

  function renderPanelHead(m) {
    panelAvatar.src = m.avatar || "";
    panelAvatar.alt = m.name;
    panelName.textContent = m.name;
    panelRole.textContent = m.role;
    panelStatus.className = "status " + statusClass(m.statusType);
    panelStatus.textContent = m.status;
    const head = modal.querySelector(".panel__head");
    head.style.setProperty("--accent", m.accent || "#9bc46f");
    head.style.setProperty("--accent-soft", tint(m.accent || "#9bc46f", 0.78));
    head.style.setProperty("--accent-wash", `rgba(${hexToRgb(m.accent || "#9bc46f")}, .16)`);
    const avatarBox = panelAvatar.parentElement;
    avatarBox.style.setProperty("--accent", m.accent || "#9bc46f");
    avatarBox.style.setProperty("--accent-soft", tint(m.accent || "#9bc46f", 0.78));
  }

  function hexToRgb(hex) {
    if (!hex || hex[0] !== "#" || hex.length !== 7) return "155, 196, 111";
    const n = parseInt(hex.slice(1), 16);
    return `${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}`;
  }

  function syncTabs() {
    modal.querySelectorAll(".tab").forEach((t) => {
      const on = t.dataset.tab === activeTab;
      t.classList.toggle("is-on", on);
      t.setAttribute("aria-selected", on ? "true" : "false");
    });
  }

  function renderPanelBody(m) {
    if (activeTab === "work") panelBody.innerHTML = workTab(m);
    else if (activeTab === "feed") panelBody.innerHTML = feedTab(m);
    else panelBody.innerHTML = connectTab();
    wirePanel(m);
    panelBody.scrollTop = 0;
  }

  /* --- work tab markup --- */
  function workTab(m) {
    const tasks = Array.isArray(m.tasks) ? m.tasks : [];
    const logs = Array.isArray(m.logs) ? m.logs : [];

    const taskHtml = tasks.length
      ? `<ul class="tasks">${tasks.map((t) => `
          <li class="task">
            <span>
              <span class="task__title">${esc(t.title)}</span>
              ${t.note ? `<span class="task__note">${esc(t.note)}</span>` : ""}
            </span>
            <span class="${chipClass(t.state)}">${esc(t.state || "메모")}</span>
          </li>`).join("")}</ul>`
      : `<p class="empty">아직 등록된 업무가 없어요. Firestore <code>${esc(statePath())}</code> 의 <code>members[]</code>에 넣으면 여기에 보여요.</p>`;

    const logHtml = logs.length
      ? `<ul class="logs">${logs.map((l) => `
          <li class="log">
            <span>
              <time datetime="${esc(l.time)}">${esc(fmtDateTime(l.time))}</time>
              <p>${esc(l.text)}</p>
            </span>
          </li>`).join("")}</ul>`
      : `<p class="empty">최근 기록이 없어요.</p>`;

    const openGuide = m.open
      ? `<div class="block">
           <div class="block__head"><h3>이 자리 쓰는 법</h3></div>
           <div class="summary-card">
             Firestore <code>${esc(statePath())}</code> 의 <code>members</code> 에서 이 항목(<code>${esc(m.id)}</code>)을 찾아
             <b>name</b>(이름) · <b>role</b>(역할) · <b>avatar</b>(이미지 경로) · <b>accent</b>(강조색)만 채우고
             <code>"open": true</code> 를 지우면 바로 앉아요.
             좌표는 <code>seat.x</code> / <code>seat.y</code> (화면 기준 %)로 바꿀 수 있어요.
           </div>
         </div>`
      : "";

    const what = m.open ? "초대 방법" : "하는 일";

    return `
      <div class="tabpane">
        <div class="block">
          <div class="block__head"><h3>${what}</h3><small>${esc(m.status)}</small></div>
          <div class="summary-card">${esc(m.summary || "—")}</div>
        </div>
        ${openGuide}
        <div class="block">
          <div class="block__head"><h3>지금 하는 일</h3><small>${tasks.length}건</small></div>
          ${taskHtml}
        </div>
        <div class="block">
          <div class="block__head"><h3>최근 기록</h3><small>${logs.length}건</small></div>
          ${logHtml}
        </div>
      </div>`;
  }

  /* --- feed tab markup --- */
  function feedTab(m) {
    const items = allFeed();
    const list = items.length
      ? `<ul class="feed">${items.map((f) => `
          <li class="feed__item${f.local ? " is-local" : ""}">
            <span class="feed__who" data-author="${esc(f.author)}">${esc(f.author)}</span>
            <span>
              <span class="feed__text">${esc(f.text)}</span>
              <time class="feed__time" datetime="${esc(f.time)}" title="${esc(fmtDateTime(f.time))}">${esc(fmtRelative(f.time))}</time>
            </span>
          </li>`).join("")}</ul>`
      : `<p class="empty">아직 메모가 없어요. 아래에서 첫 메모를 남겨 보세요.</p>`;

    const authors = ((state && state.members) || []).filter((x) => !x.open);
    const opts = authors.map((a) => `<option value="@${esc(a.name)}">@${esc(a.name)}</option>`).join("")
      + `<option value="@나">@나 (사람)</option>`;
    const me = m && !m.open ? `@${m.name}` : "@나";

    const pendingCount = local.pending.length;

    return `
      <div class="tabpane">
        <div class="block">
          <div class="block__head"><h3>공유 메모</h3><small>${items.length}개 · 30초마다 새로고침</small></div>
          ${list}
        </div>

        <div class="composer">
          <div class="composer__row">
            <label for="feedAuthor" style="font-size:11.5px;font-weight:800;color:#8a7561;letter-spacing:.06em;">보내는 사람</label>
            <select id="feedAuthor">${opts.replace(`value="${esc(me)}"`, `value="${esc(me)}" selected`)}</select>
          </div>
          <textarea id="feedText" placeholder="예) 오후 4시에 12월 키워드 회의하고, 5시까지 원고 초안 두 개 맞춰볼게요."></textarea>
          <div class="composer__actions">
            <button class="btn btn--primary" type="button" data-act="post-local">남기기</button>
            <span class="composer__hint">${pendingCount ? `아직 저장되지 않은 메모 ${pendingCount}개` : "남기면 Firestore에 바로 저장돼요"}</span>
          </div>
        </div>

        <div class="syncbar">
          <strong>같이 쓰는 방법</strong> — 비서실 상태는 Cloud Firestore의 <code>${esc(statePath())}</code> 문서 하나예요.
          여기서 남긴 메모는 바로 저장되고, 30초마다 자동으로 새로고침됩니다.
          <span class="syncbar__status" id="syncStatus">마지막 확인 ${lastCheck ? esc(fmtTime(lastCheck.toISOString())) : "—"}</span>
        </div>
      </div>`;
  }

  /* --- usage tab markup --- */
  function connectTab() {
    const repo = repoUrl();
    const site = pagesUrl();

    return `
      <div class="tabpane">
        <p class="connect-lead">
          이 페이지는 <b>지정된 구글 계정</b>으로 로그인한 사람에게만 열려요. 업무·기록·공유 메모는
          <b>Cloud Firestore</b>의 <code>office/state</code> 문서 하나에 있고, 페이지 소스나 공개 파일에는 남지 않습니다.
        </p>

        <div class="kv">
          <div class="kv__row">
            <span class="kv__k">사이트</span>
            <span class="kv__v"><a href="${esc(site)}" target="_blank" rel="noopener">${esc(site || "—")}</a></span>
            <button class="btn btn--ghost" type="button" data-act="copy" data-copy="${escapeAttr(site)}">복사</button>
          </div>
          <div class="kv__row">
            <span class="kv__k">저장소</span>
            <span class="kv__v"><a href="${esc(repo)}" target="_blank" rel="noopener">${esc(repo)}</a></span>
            <button class="btn btn--ghost" type="button" data-act="copy" data-copy="${escapeAttr(repo)}">복사</button>
          </div>
          <div class="kv__row">
            <span class="kv__k">데이터</span>
            <span class="kv__v">Firestore <code>office/state</code></span>
          </div>
        </div>

        <div class="block">
          <div class="block__head"><h3>사용 방법</h3></div>
          <ol class="steps">
            <li>처음 열면 오피스가 뿌옇게 가려지고 🔒 잠금 화면이 떠요.</li>
            <li><b>Google 계정으로 로그인</b>을 누르고 <b>cngiddksla3@gmail.com</b> 을 고르면 오피스가 선명하게 열립니다.</li>
            <li>다른 구글 계정이면 다시 잠기고, 그 자리에서 계정을 바꿀 수 있어요.</li>
            <li>공유 메모의 <b>남기기</b>는 Firestore에 바로 저장되고 30초마다 새로고침됩니다.</li>
            <li>업무·기록을 고치려면 Firebase Console → Firestore → <code>office/state</code> 문서를 수정해요.</li>
          </ol>
        </div>
      </div>`;
  }

  /* ---------------------------------------------------------- panel wiring */
  function wirePanel(m) {
    panelBody.querySelectorAll("[data-act]").forEach((btn) => {
      btn.addEventListener("click", () => handleAction(btn, m));
    });
  }

  async function handleAction(btn, m) {
    const act = btn.dataset.act;

    if (act === "copy") {
      await copyText(btn.dataset.copy || "", "복사했어요");
      return;
    }

    if (act === "post-local") {
      const ta = panelBody.querySelector("#feedText");
      const sel = panelBody.querySelector("#feedAuthor");
      const text = ta ? ta.value.trim() : "";
      if (!text) { toast("남길 내용을 적어 주세요"); if (ta) ta.focus(); return; }
      if (!fb.ready || !currentUser) { toast("로그인한 상태에서만 남길 수 있어요"); return; }
      const entry = {
        id: `memo-${Date.now()}`,
        author: sel ? sel.value : "@나",
        text,
        time: nowIso()
      };
      btn.disabled = true;
      try {
        const ref = fb.db.collection(COL).doc(DOC);
        const snap = await ref.get();
        const feed = (snap.exists && Array.isArray(snap.data().feed)) ? snap.data().feed : [];
        await ref.set({ feed: [entry, ...feed], updatedAt: nowIso() }, { merge: true });
        toast("저장했어요 · 모두에게 보여요");
        await loadState(false);
        renderPanelBody(m);
      } catch (err) {
        console.warn("[office] memo write failed", err);
        toast("저장하지 못했어요 · 잠시 후 다시 시도해 주세요");
      } finally {
        btn.disabled = false;
      }
      return;
    }

    if (act === "refresh") {
      await loadState(true);
      return;
    }
  }

  /* ---------------------------------------------------------- auth gate
     Firestore data is readable only by the owner account, so the gate here is
     about presentation first: until a verified session exists, the office stays
     blurred and no data is requested at all. */
  const fb = { auth: null, db: null, ready: false };
  let currentUser = null;
  let pollTimer = null;

  function initFirebase() {
    const cfg = window.FIREBASE_CONFIG;
    if (!window.firebase || !cfg || !cfg.apiKey || !cfg.projectId) return false;
    try {
      const app = (firebase.apps && firebase.apps.length) ? firebase.app() : firebase.initializeApp(cfg);
      fb.auth = app.auth();
      fb.db = app.firestore();
      fb.ready = true;
    } catch (err) {
      console.warn("[office] Firebase init failed", err);
      fb.ready = false;
    }
    return fb.ready;
  }

  function setLockStatus(msg, tone) {
    if (!msg) {
      lockStatus.hidden = true;
      lockStatus.textContent = "";
      lockStatus.classList.remove("is-info");
      return;
    }
    lockStatus.hidden = false;
    lockStatus.textContent = msg;
    lockStatus.classList.toggle("is-info", tone === "info");
  }

  function showLock(reason, email) {
    state = null;
    selectedId = null;
    if (!modal.hidden) closePanel();
    seatsEl.innerHTML = "";
    document.body.classList.add("is-locked");
    shellEl.setAttribute("aria-hidden", "true");
    lockEl.hidden = false;
    footUser.textContent = "";
    footOut.hidden = true;
    lockGoogle.hidden = false;
    lockOut.hidden = true;
    setLockStatus("");

    if (reason === "no-config") {
      lockTitle.textContent = "로그인 잠금을 준비하고 있어요";
      lockDesc.innerHTML = "Firebase 설정이 아직 연결되지 않았습니다.";
      lockGoogle.hidden = true;
      setLockStatus("관리자 설정이 끝나면 구글 로그인으로 열립니다.", "info");
    } else if (reason === "wrong-account") {
      lockTitle.textContent = "이 계정으로는 열 수 없습니다";
      lockDesc.innerHTML = `<b>${esc(email || "다른 계정")}</b> 으로 로그인되어 있어요.<br>지정된 계정으로 다시 로그인해 주세요.`;
      lockOut.hidden = !currentUser;
      lockGoogleLabel.textContent = "다른 Google 계정으로 로그인";
    } else if (reason === "error") {
      lockTitle.textContent = "지정된 계정만 열람할 수 있습니다";
      lockDesc.innerHTML = "로그인을 확인하지 못했어요. 다시 시도해 주세요.";
    } else {
      lockTitle.textContent = "지정된 계정만 열람할 수 있습니다";
      lockDesc.innerHTML = "츄츄님의 구글 계정으로 로그인하면 비서실이 열립니다.";
      lockGoogleLabel.textContent = "Google 계정으로 로그인";
    }
  }

  function unlockScreen() {
    lockEl.hidden = true;
    setLockStatus("");
    document.body.classList.remove("is-locked");
    shellEl.setAttribute("aria-hidden", "false");
    footUser.textContent = currentUser ? `로그인 ${currentUser.email}` : "";
    footOut.hidden = !currentUser;
  }

  async function handleUser(user) {
    currentUser = user || null;
    if (!user) { showLock("signed-out"); return; }
    const email = (user.email || "").toLowerCase();
    if (email !== ALLOWED_EMAIL) { showLock("wrong-account", user.email || email); return; }
    unlockScreen();
    await loadState(false);
    ensurePolling();
  }

  async function signInWithGoogle() {
    if (!fb.ready) {
      setLockStatus("Firebase 설정이 아직 없어 로그인할 수 없습니다.", "error");
      return;
    }
    const provider = new firebase.auth.GoogleAuthProvider();
    provider.setCustomParameters({ prompt: "select_account" });
    lockGoogle.disabled = true;
    setLockStatus("로그인 창을 여는 중…", "info");
    try {
      await fb.auth.signInWithPopup(provider);
    } catch (err) {
      const code = (err && err.code) || "";
      if (code === "auth/popup-blocked" ||
          code === "auth/operation-not-supported-in-this-environment" ||
          code === "auth/operation-not-supported-in-this-environment") {
        try { await fb.auth.signInWithRedirect(provider); return; } catch (e2) { /* report below */ }
      }
      if (code === "auth/popup-closed-by-user" || code === "auth/cancelled-popup-request") {
        setLockStatus("로그인이 취소되었습니다.", "info");
      } else if (code === "auth/unauthorized-domain") {
        setLockStatus("이 주소에서는 로그인이 아직 허용되지 않았습니다. (Firebase 승인 도메인 필요)", "error");
      } else if (code === "auth/operation-not-allowed") {
        setLockStatus("Firebase에서 Google 로그인이 아직 켜져 있지 않습니다.", "error");
      } else if (code === "auth/network-request-failed") {
        setLockStatus("네트워크가 막혀 로그인하지 못했어요. 잠시 후 다시 시도해 주세요.", "error");
      } else {
        setLockStatus("로그인하지 못했어요. 잠시 후 다시 시도해 주세요." + (code ? ` (${code})` : ""), "error");
      }
    } finally {
      lockGoogle.disabled = false;
    }
  }

  function ensurePolling() {
    if (pollTimer) return;
    pollTimer = setInterval(() => { if (currentUser) loadState(false); }, POLL_MS);
  }

  /* ---------------------------------------------------------- data loading */
  async function loadState(manual) {
    if (!fb.ready || !currentUser) return;
    try {
      const snap = await fb.db.collection(COL).doc(DOC).get();
      if (!snap.exists) throw new Error("office/state 문서가 없습니다");
      const data = snap.data() || {};
      if (!Array.isArray(data.members)) data.members = [];
      data.members = data.members.map((m) => {
        if (!m || m.open) return m;
        if (m.id === "seat-4" || /챗티츄츄/.test(m.name || "")) {
          const seat = m.seat ? { ...m.seat } : { x: 60, y: 83 };
          if (!seat.pose) seat.pose = "chair";
          if (!seat.figure) seat.figure = "assets/chatty-chuchu-cut.png";
          return {
            ...m,
            avatar: m.avatar || "assets/chatty-chuchu.png",
            seat
          };
        }
        return m;
      });
      data.members = ensureClaude(data.members);
      if (!Array.isArray(data.feed)) data.feed = [];
      const changed = !state || JSON.stringify(state.updatedAt) !== JSON.stringify(data.updatedAt);
      state = data;
      lastCheck = new Date();
      dropSyncedLocal();
      if (changed) {
        const keep = selectedId;
        renderSeats();
        const cur = memberById(keep) || memberById("pickle") || (state.members || [])[0];
        selectedId = cur ? cur.id : null;
        markSelected();
        if (cur) renderDock(cur);
        if (!modal.hidden && cur) {
          renderPanelHead(cur);
          renderPanelBody(cur);
        }
        if (manual) toast("새 내용을 받았어요");
      }
      hideNote();
      renderChrome();
      if (activeTab === "feed" && !modal.hidden) {
        const s = panelBody.querySelector("#syncStatus");
        if (s) s.textContent = `마지막 확인 ${fmtTime(lastCheck.toISOString())}`;
      }
    } catch (err) {
      console.warn("[office] Firestore load failed", err);
      if (!state) {
        state = FALLBACK;
        state.updatedAt = null;
        renderSeats();
        renderChrome();
        showNote("상태를 불러오지 못했어요 · Firestore office/state 를 확인해 주세요");
      } else {
        showNote("연결이 잠시 끊겼어요 · 다시 시도하는 중");
      }
    }
  }

  function showNote(msg) {
    syncNote.textContent = msg;
    syncNote.hidden = false;
  }

  function hideNote() {
    syncNote.hidden = true;
  }

  function renderChrome() {
    const r = (state && state.repo) || {};
    footRepo.href = repoUrl();
    footRepo.textContent = `${r.owner || "github"}/${r.name || "pickle-office"}`;
    footUpdated.textContent = state && state.updatedAt
      ? `상태 갱신 ${fmtRelative(state.updatedAt)}`
      : "데이터 없음";
    document.title = `${(state && state.office && state.office.name) || "픽클 오피스"} · 3D 오션뷰 합동 비서실`;
  }

  /* ---------------------------------------------------------- events */
  dockBtn.addEventListener("click", () => {
    const m = memberById(selectedId);
    if (m) openPanel(m);
  });

  $("#panelClose").addEventListener("click", closePanel);

  modal.addEventListener("click", (e) => {
    if (e.target === modal) closePanel();
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !modal.hidden) closePanel();
  });

  modal.querySelectorAll(".tab").forEach((tab) => {
    tab.addEventListener("click", () => {
      activeTab = tab.dataset.tab;
      syncTabs();
      const m = memberById(selectedId) || (state.members || [])[0];
      if (m) renderPanelBody(m);
    });
  });

  /* gentle parallax that keeps every badge aligned with the floor */
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
  stage.addEventListener("pointermove", (e) => {
    if (reduced.matches || window.innerWidth < 860) return;
    const r = stage.getBoundingClientRect();
    const dx = (e.clientX - r.left) / r.width - 0.5;
    const dy = (e.clientY - r.top) / r.height - 0.5;
    scene.style.transform = `translate3d(${(-dx * 12).toFixed(2)}px, ${(-dy * 8).toFixed(2)}px, 0) scale(1.03)`;
  });

  stage.addEventListener("pointerleave", () => {
    scene.style.transform = "translate3d(0, 0, 0) scale(1.001)";
  });

  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && currentUser) loadState(false);
  });

  lockGoogle.addEventListener("click", signInWithGoogle);
  lockOut.addEventListener("click", async () => {
    try { await fb.auth.signOut(); } catch (e) { /* stay locked */ }
  });
  footOut.addEventListener("click", async () => {
    try { await fb.auth.signOut(); } catch (e) { /* ignore */ }
  });

  /* ---------------------------------------------------------- boot */
  tickClock();
  setInterval(tickClock, 1000);

  if (!initFirebase()) {
    console.warn("[office] Firebase 설정(firebase-config.js)이 비어 있어 잠긴 상태로 시작합니다.");
    showLock("no-config");
    return;
  }

  fb.auth.setPersistence(firebase.auth.Auth.Persistence.LOCAL).catch(() => {});
  fb.auth.getRedirectResult().catch((err) => {
    if (err && err.code) console.warn("[office] redirect sign-in failed", err.code);
  });
  fb.auth.onAuthStateChanged((user) => {
    handleUser(user).catch((err) => {
      console.warn("[office] auth handling failed", err);
      showLock("error");
    });
  });
})();
