/* ===========================================================
   Pickle Office · [실시간 지시] 방
   -----------------------------------------------------------
   · 로그인 잠금은 app.js 의 #lock 이 담당합니다 (중복 게이트 없음).
     여기서는 같은 Firebase 세션을 구독해서, 허용된 계정일 때만
     Realtime Database /messages 를 실시간으로 읽고 씁니다.
   · 메시지 스키마:
       { sender, senderId, target, mentions, text, attachments,
         replyTo, status, createdAt, createdAtISO, editedAt? }
     status: "pending"(미답변) | "working"(진행중) | "answered"(완료)
   · CONNECT-03 2단 브리지(docs/connect-03-design.md 5절):
     GitHub Actions 가 갱신하는 같은 출처 파일 bridge/inbox.json 을 읽어
     결정적 키(gh-c<댓글ID> / gh-i<이슈번호>)로 /messages 에 "없을 때만" 씁니다.
     기존 필드·규칙·UI 는 그대로이고, 추가 필드는 source·sourceUrl 두 개뿐입니다.
   =========================================================== */

(function () {
  "use strict";

  const CFG = window.FIREBASE_CONFIG || null;
  const ALLOWED = (window.PICKLE_ALLOWED_EMAILS ||
    (window.FIREBASE_ALLOWED_EMAIL ? [window.FIREBASE_ALLOWED_EMAIL] : []))
    .map(function (e) { return String(e).toLowerCase(); });
  const TZ = "Asia/Seoul";

  const MAX_LEN = 5000;
  const MAX_FILES = 3;
  const MAX_FILE_BYTES = 800 * 1024;
  const MAX_TOTAL_BYTES = 2 * 1024 * 1024;
  const MENTION_NAMES = ["마럽츄", "채티", "츄츄", "챗티츄츄", "클로드", "전체"];

  /* CONNECT-03 브리지 — GitHub Actions 가 갱신하는 같은 출처 정적 파일 */
  const BRIDGE_URL = "./bridge/inbox.json";
  const BRIDGE_INTERVAL_MS = 60 * 1000;
  const BRIDGE_ID_RE = /^gh-[ci][A-Za-z0-9_-]{1,64}$/;
  const BRIDGE_SENDER = "채티";
  const BRIDGE_TARGET = "마럽츄";

  const PERSONAS = {
    pickle: { key: "pickle", name: "마럽츄", avatar: "assets/pickle.png", role: "대표 · 리빙·블로그" },
    chatty: { key: "chatty", name: "채티", avatar: "assets/chatty.png", role: "ChatGPT · 전략·원고" },
    chuchu: { key: "chuchu", name: "츄츄", avatar: "assets/chuchu.png", role: "개인 비서 · 일정·생활" },
    chattyChuchu: { key: "chatty-chuchu", name: "챗티츄츄", avatar: "assets/chatty-chuchu.png", role: "ChatGPT Dot · 콘텐츠·업무" },
    claude: { key: "claude", name: "클로드", avatar: "assets/claude.png", role: "Claude · 카드뉴스 기획·카피" }
  };

  function resolvePersona(m) {
    if (!m) return null;
    if (m.source === "github") return PERSONAS.chatty;
    const sender = String(m.sender || "");
    if (/챗티츄츄/.test(sender)) return PERSONAS.chattyChuchu;
    if (/클로드|claude/i.test(sender)) return PERSONAS.claude;
    if (/마럽츄|피클/.test(sender)) return PERSONAS.pickle;
    if (/채티/.test(sender)) return PERSONAS.chatty;
    if (/츄츄/.test(sender)) return PERSONAS.chuchu;
    const text = String(m.text || "");
    const hit = text.match(/^\s*(?:[`*\s]*)?\[(챗티츄츄|마럽츄|피클|채티|츄츄|클로드)\]/);
    if (hit) {
      if (hit[1] === "챗티츄츄") return PERSONAS.chattyChuchu;
      if (hit[1] === "클로드") return PERSONAS.claude;
      if (hit[1] === "채티") return PERSONAS.chatty;
      if (hit[1] === "츄츄") return PERSONAS.chuchu;
      return PERSONAS.pickle;
    }
    return null;
  }

  function safeHttpUrl(u) {
    const s = String(u || "").trim();
    return /^https?:\/\//i.test(s) ? s : "";
  }

  const $ = function (sel) { return document.querySelector(sel); };

  /* ---------------------------------------------------------- elements */
  const el = {
    appbar: $("#appbar"),
    navOffice: $("#navOffice"),
    navLive: $("#navLive"),
    viewOffice: $("#viewOffice"),
    viewLive: $("#viewLive"),
    meName: $("#meName"),
    barOut: $("#barOut"),
    conn: $("#liveConn"),
    connText: $("#liveConnText"),
    thread: $("#thread"),
    composer: $("#composer"),
    input: $("#input"),
    counter: $("#counter"),
    sendBtn: $("#sendBtn"),
    attachBtn: $("#attachBtn"),
    fileInput: $("#fileInput"),
    attachList: $("#attachList"),
    replyBar: $("#replyBar"),
    replyText: $("#replyText"),
    replyCancel: $("#replyCancel"),
    liveUpdated: $("#liveUpdated")
  };

  /* ---------------------------------------------------------- state */
  let db = null;
  let auth = null;
  let msgRef = null;   // /messages (쓰기용 Reference)
  let msgQuery = null; // /messages limitToLast(400) (구독용 Query)
  let me = null;
  const myName = function () {
    return (me && (me.displayName || (me.email || "").split("@")[0])) || "나";
  };

  let messages = [];
  let filter = { status: "all", period: "today" };
  let replyTo = null;
  let pendingFiles = [];
  let editing = null;
  let view = "office";
  let isConnected = false;
  let hasRenderedOnce = false;
  let lastRenderedCount = 0;
  let bridgeTimer = null;
  let bridgeBusy = false;

  /* ---------------------------------------------------------- start */
  boot();

  function boot() {
    bindUI();
    updateCounter();

    if (!CFG || !window.firebase) {
      setConn("연결 준비 안 됨");
      return;
    }

    try {
      const app = (window.firebase.apps && window.firebase.apps.length)
        ? window.firebase.app()
        : window.firebase.initializeApp(CFG);
      auth = app.auth();
      db = CFG.databaseURL ? app.database() : null;
    } catch (err) {
      setConn("연결 준비 안 됨");
      return;
    }

    auth.onAuthStateChanged(onAuth);

    if (db) {
      db.ref(".info/connected").on("value", function (snap) {
        isConnected = snap.val() === true;
        paintConn();
      });
    } else {
      setConn("주소 없음");
    }

    watchLock();
  }

  /* ---------------------------------------------------------- lock ↔ tabs */
  function watchLock() {
    const apply = function () {
      const locked = document.body.classList.contains("is-locked");
      if (el.appbar) el.appbar.hidden = locked;
      if (locked && view === "live") setView("office", true);
    };
    apply();
    const mo = new MutationObserver(apply);
    mo.observe(document.body, { attributes: true, attributeFilter: ["class"] });
  }

  /* ---------------------------------------------------------- auth */
  function onAuth(user) {
    if (!user) { me = null; stopSync(); return; }
    const email = String(user.email || "").toLowerCase();
    if (ALLOWED.length && ALLOWED.indexOf(email) === -1) { me = null; stopSync(); return; }
    me = user;
    if (el.meName) el.meName.textContent = myName();
    startSync();
  }

  /* ---------------------------------------------------------- views */
  function setView(next, silent) {
    view = next;
    const isLive = next === "live";
    document.body.setAttribute("data-view", next);
    if (el.viewOffice) el.viewOffice.hidden = isLive;
    if (el.viewLive) el.viewLive.hidden = !isLive;
    if (el.navOffice) {
      el.navOffice.classList.toggle("is-on", !isLive);
      el.navOffice.setAttribute("aria-selected", String(!isLive));
    }
    if (el.navLive) {
      el.navLive.classList.toggle("is-on", isLive);
      el.navLive.setAttribute("aria-selected", String(isLive));
    }
    if (isLive) {
      window.scrollTo({ top: 0, behavior: "auto" });
      render();
      scrollToLatest(true);
      if (!silent) setTimeout(function () { if (el.input) el.input.focus(); }, 60);
    } else {
      closeEditing();
    }
  }

  /* ---------------------------------------------------------- data */
  function startSync() {
    if (!db || msgQuery) return;
    paintConn();
    msgRef = db.ref("messages");
    msgQuery = msgRef.limitToLast(400);
    msgQuery.on("value", onData, onDataError);
    startBridgeSync();
  }

  function stopSync() {
    if (msgQuery) {
      msgQuery.off("value", onData);
      msgQuery = null;
    }
    stopBridgeSync();
    messages = [];
    if (view === "live") render();
  }

  function onDataError(err) {
    const code = err && err.message ? err.message : String(err);
    if (/permission/i.test(code)) setConn("권한 없음");
    else setConn("연결 오류");
  }

  /* ---------------------------------------------------------- CONNECT-03 bridge */
  /* GitHub → RTDB 2단: 같은 출처 bridge/inbox.json → /messages/<결정적 키>
     · 로그인(허용 계정) 상태에서만 돈다. 미로그인·백그라운드 탭은 건너뛴다.
     · 항목 키는 entry.id 로 고정되어 있어 재시도·새로고침·재수집에도 중복이 생기지 않는다.
     · transaction 은 그 키가 없을 때만 생성하고, 이미 있으면 아무것도 바꾸지 않는다. */
  function startBridgeSync() {
    if (!db || !msgRef) return;
    syncBridgeOnce();
    if (bridgeTimer) return;
    bridgeTimer = setInterval(syncBridgeOnce, BRIDGE_INTERVAL_MS);
  }

  function stopBridgeSync() {
    if (bridgeTimer) {
      clearInterval(bridgeTimer);
      bridgeTimer = null;
    }
  }

  function syncBridgeOnce() {
    if (bridgeBusy || !me || !msgRef) return;
    if (document.hidden) return;
    bridgeBusy = true;
    let result;
    try {
      result = fetch(BRIDGE_URL + "?ts=" + Date.now(), { cache: "no-store" });
    } catch (err) {
      bridgeBusy = false;
      return;
    }
    result
      .then(function (res) {
        if (!res.ok) throw new Error("HTTP " + res.status);
        return res.json();
      })
      .then(function (data) {
        const entries = data && Array.isArray(data.entries) ? data.entries : [];
        return entries.reduce(function (chain, entry) {
          return chain.then(function () { return applyBridgeEntry(entry); });
        }, Promise.resolve());
      })
      .catch(function (err) {
        /* 파일이 아직 없거나(워크플로 첫 실행 전) 네트워크가 끊긴 경우 — 방 화면은 그대로 둔다 */
        if (window.console && console.warn) {
          console.warn("[bridge] 동기화 건너뜀: " + (err && err.message ? err.message : err));
        }
      })
      .then(function () { bridgeBusy = false; });
  }

  function applyBridgeEntry(entry) {
    if (!entry || !msgRef) return Promise.resolve();
    const id = String(entry.id || "");
    if (!BRIDGE_ID_RE.test(id)) return Promise.resolve();
    const text = typeof entry.text === "string" ? entry.text.trim() : "";
    if (!text) return Promise.resolve();

    const parsed = entry.createdAt ? Date.parse(entry.createdAt) : NaN;
    const createdAt = isNaN(parsed) ? Date.now() : parsed;
    const ISO = new Date(createdAt).toISOString();

    /* 기존 live.js 렌더러가 읽는 필드는 그대로, GitHub 출처 표시용 두 필드만 추가 */
    const payload = {
      sender: BRIDGE_SENDER,
      senderId: "gh:" + id,
      target: BRIDGE_TARGET,
      mentions: [],
      text: text.slice(0, MAX_LEN),
      attachments: [],
      status: "pending",
      createdAt: createdAt,
      createdAtISO: ISO,
      source: "github",
      sourceUrl: typeof entry.url === "string" ? entry.url : ""
    };

    return msgRef.child(id).transaction(function (curr) {
      return curr === null ? payload : undefined; /* 이미 있으면 덮어쓰지 않는다 */
    }).catch(function (err) {
      if (window.console && console.warn) {
        console.warn("[bridge] 반영 실패 " + id + ": " + (err && err.message ? err.message : err));
      }
    });
  }

  function onData(snap) {
    const list = [];
    snap.forEach(function (child) {
      const v = child.val() || {};
      list.push({
        id: child.key,
        sender: v.sender || "",
        senderId: v.senderId || "",
        target: v.target || "",
        mentions: Array.isArray(v.mentions) ? v.mentions : [],
        text: typeof v.text === "string" ? v.text : "",
        attachments: Array.isArray(v.attachments) ? v.attachments : [],
        replyTo: v.replyTo && typeof v.replyTo === "object" ? v.replyTo : null,
        status: normStatus(v.status),
        createdAt: typeof v.createdAt === "number" ? v.createdAt : (Date.parse(v.createdAtISO) || 0),
        createdAtISO: v.createdAtISO || "",
        editedAt: v.editedAt || v.editedAtISO || null,
        source: typeof v.source === "string" ? v.source : "",
        sourceUrl: typeof v.sourceUrl === "string" ? v.sourceUrl : ""
      });
    });
    list.sort(function (a, b) { return (a.createdAt || 0) - (b.createdAt || 0); });
    messages = list;

    const nearBottom = isNearBottom();
    const grew = list.length > lastRenderedCount;
    render();

    if (!hasRenderedOnce || grew || nearBottom) scrollToLatest(!hasRenderedOnce || grew);
    hasRenderedOnce = true;
    lastRenderedCount = list.length;
    paintConn();
  }

  function normStatus(s) {
    const v = String(s || "").toLowerCase();
    if (v === "working" || v === "in_progress" || v === "progress" || v === "진행중") return "working";
    if (v === "answered" || v === "done" || v === "완료") return "answered";
    return "pending";
  }

  const STATUS_LABEL = { pending: "미답변", working: "진행중", answered: "완료" };
  const STATUS_CLASS = { pending: "badge--pending", working: "badge--working", answered: "badge--answered" };

  /* ---------------------------------------------------------- render */
  function startOfTodayKST() {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit"
    }).formatToParts(new Date()).reduce(function (acc, p) { acc[p.type] = p.value; return acc; }, {});
    return Date.parse(parts.year + "-" + parts.month + "-" + parts.day + "T00:00:00+09:00");
  }

  function visibleMessages() {
    const from = filter.period === "today" ? startOfTodayKST() : 0;
    return messages.filter(function (m) {
      if ((m.createdAt || 0) < from) return false;
      if (filter.status === "all") return true;
      return m.status === filter.status;
    });
  }

  function render() {
    updateCounts();
    if (!el.thread) return;

    const list = visibleMessages();
    el.thread.innerHTML = "";

    if (!list.length) {
      el.thread.appendChild(emptyNode());
      renderAttachChips();
      return;
    }

    const frag = document.createDocumentFragment();
    let lastDay = "";
    list.forEach(function (m) {
      const day = dayKey(m.createdAt);
      if (day !== lastDay) {
        const sep = document.createElement("div");
        sep.className = "daysep";
        sep.textContent = dayLabel(m.createdAt);
        frag.appendChild(sep);
        lastDay = day;
      }
      frag.appendChild(messageNode(m));
    });

    el.thread.appendChild(frag);
    renderAttachChips();
  }

  function emptyNode() {
    const wrap = document.createElement("div");
    wrap.className = "thread__empty";

    const icon = document.createElement("span");
    icon.className = "thread__emptyicon";
    icon.textContent = "💬";
    wrap.appendChild(icon);

    const strong = document.createElement("strong");
    const p = document.createElement("p");
    const from = filter.period === "today" ? startOfTodayKST() : 0;
    const inPeriod = messages.filter(function (m) { return (m.createdAt || 0) >= from; }).length;

    if (filter.status !== "all" && inPeriod) {
      strong.textContent = "이 상태의 지시가 없어요";
      p.textContent = "다른 필터를 눌러 보세요.";
      wrap.appendChild(strong);
      wrap.appendChild(p);
      wrap.appendChild(linkish("전체 보기", function () { setStatus("all"); }));
      return wrap;
    }
    if (messages.length && filter.period === "today") {
      strong.textContent = "오늘은 아직 지시가 없어요";
      p.textContent = "지난 지시는 전체기간에서 볼 수 있어요.";
      wrap.appendChild(strong);
      wrap.appendChild(p);
      wrap.appendChild(linkish("전체기간 보기", function () { setPeriod("all"); }));
      return wrap;
    }
    if (messages.length) {
      strong.textContent = "이 상태의 지시가 없어요";
      p.textContent = "다른 필터를 눌러 보세요.";
      wrap.appendChild(strong);
      wrap.appendChild(p);
      wrap.appendChild(linkish("전체 보기", function () { setStatus("all"); }));
      return wrap;
    }
    strong.textContent = "아직 지시가 없어요";
    p.textContent = "아래에 하고 싶은 일을 적으면 마럽츄·채티·츄츄·챗티츄츄·클로드에게 바로 전달돼요.";
    wrap.appendChild(strong);
    wrap.appendChild(p);
    return wrap;
  }

  function linkish(text, onClick) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "linkish";
    b.textContent = text;
    b.addEventListener("click", onClick);
    return b;
  }

  function messageNode(m) {
    const persona = resolvePersona(m);
    const isMe = !persona && !!(me && m.senderId === me.uid);
    const art = document.createElement("article");
    art.className = "msg" + (persona ? " is-agent" : "") + (isMe ? " is-me" : "") + (m.status === "answered" ? " is-answered" : "");
    art.dataset.id = m.id;
    if (persona) art.dataset.persona = persona.key;

    if (persona) {
      const av = document.createElement("span");
      av.className = "msg__avatar";
      const img = document.createElement("img");
      img.src = persona.avatar;
      img.alt = persona.name;
      img.loading = "lazy";
      av.appendChild(img);
      art.appendChild(av);
    }

    const card = persona ? document.createElement("div") : art;
    if (persona) {
      card.className = "msg__card";
      art.appendChild(card);
    }

    const top = document.createElement("div");
    top.className = "msg__top";

    const who = document.createElement("span");
    who.className = "msg__who";
    who.textContent = persona ? persona.name : (m.sender || "알 수 없음");
    top.appendChild(who);

    if (persona && persona.role) {
      const role = document.createElement("span");
      role.className = "msg__role";
      role.textContent = persona.role;
      top.appendChild(role);
    }

    const time = document.createElement("span");
    time.className = "msg__time";
    time.textContent = hhmm(m.createdAt);
    top.appendChild(time);

    const badge = document.createElement("button");
    badge.type = "button";
    badge.className = "badge " + (STATUS_CLASS[m.status] || "");
    badge.textContent = STATUS_LABEL[m.status] || "미답변";
    badge.title = "눌러서 상태 바꾸기 (미답변 → 진행중 → 완료)";
    badge.addEventListener("click", function () { cycleStatus(m); });
    top.appendChild(badge);

    if (m.editedAt) {
      const ed = document.createElement("span");
      ed.className = "msg__edited";
      ed.textContent = "(수정됨)";
      top.appendChild(ed);
    }
    card.appendChild(top);

    if (m.replyTo && (m.replyTo.text || m.replyTo.sender)) {
      const q = document.createElement("div");
      q.className = "msg__reply";
      const b = document.createElement("b");
      b.textContent = (m.replyTo.sender || "이전 메시지") + ": ";
      q.appendChild(b);
      q.appendChild(document.createTextNode(String(m.replyTo.text || "").slice(0, 140)));
      q.title = "원문으로 이동";
      q.addEventListener("click", function () { jumpTo(m.replyTo && m.replyTo.id); });
      card.appendChild(q);
    }

    if (editing && editing.id === m.id) {
      card.appendChild(editNode(m));
    } else {
      const body = document.createElement("div");
      body.className = "msg__text";
      appendMentionedText(body, m.text);
      card.appendChild(body);
    }

    if (m.attachments.length) {
      const files = document.createElement("div");
      files.className = "msg__files";
      m.attachments.forEach(function (a) { files.appendChild(attachmentNode(a)); });
      card.appendChild(files);
    }

    const acts = document.createElement("div");
    acts.className = "msg__actions";

    const replyBtn = document.createElement("button");
    replyBtn.type = "button";
    replyBtn.className = "msg__act";
    replyBtn.textContent = "↩ 답장";
    replyBtn.addEventListener("click", function () { setReply(m); });
    acts.appendChild(replyBtn);

    if (m.status === "pending" && (isMe || isOwner())) {
      const editBtn = document.createElement("button");
      editBtn.type = "button";
      editBtn.className = "msg__act";
      editBtn.textContent = "수정";
      editBtn.addEventListener("click", function () {
        editing = { id: m.id, draft: m.text };
        render();
        const box = el.thread.querySelector('.msg[data-id="' + cssEscape(m.id) + '"] textarea');
        if (box) { box.focus(); box.setSelectionRange(box.value.length, box.value.length); }
      });
      acts.appendChild(editBtn);

      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "msg__act is-danger";
      delBtn.textContent = "삭제";
      delBtn.addEventListener("click", function () { removeMessage(m); });
      acts.appendChild(delBtn);
    }

    const srcUrl = safeHttpUrl(m.sourceUrl);
    if (srcUrl) {
      const srcLink = document.createElement("a");
      srcLink.className = "msg__source";
      srcLink.href = srcUrl;
      srcLink.target = "_blank";
      srcLink.rel = "noopener";
      srcLink.textContent = "GitHub ↗";
      acts.appendChild(srcLink);
    }
    card.appendChild(acts);

    return art;
  }

  function editNode(m) {
    const wrap = document.createElement("div");
    wrap.className = "msg__editbox";

    const ta = document.createElement("textarea");
    ta.value = editing.draft;
    ta.maxLength = MAX_LEN;
    ta.addEventListener("input", function () { editing.draft = ta.value; });
    ta.addEventListener("keydown", function (e) {
      if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); saveEdit(m); }
      if (e.key === "Escape") { closeEditing(); }
    });
    wrap.appendChild(ta);

    const foot = document.createElement("div");
    foot.className = "msg__editfoot";

    const save = document.createElement("button");
    save.type = "button";
    save.className = "btn-mini btn-mini--primary";
    save.textContent = "저장";
    save.addEventListener("click", function () { saveEdit(m); });
    foot.appendChild(save);

    const cancel = document.createElement("button");
    cancel.type = "button";
    cancel.className = "btn-mini";
    cancel.textContent = "취소";
    cancel.addEventListener("click", closeEditing);
    foot.appendChild(cancel);

    const spacer = document.createElement("span");
    spacer.className = "spacer";
    foot.appendChild(spacer);

    const note = document.createElement("span");
    note.className = "msg__edited";
    note.textContent = "저장하면 (수정됨) 표시가 남아요";
    foot.appendChild(note);

    wrap.appendChild(foot);
    return wrap;
  }

  function closeEditing() {
    if (!editing) return;
    editing = null;
    render();
  }

  function saveEdit(m) {
    if (!editing || editing.id !== m.id || !msgRef) return;
    const text = editing.draft.replace(/\s+$/, "");
    if (!text.trim() && !m.attachments.length) { closeEditing(); return; }
    const nowISO = new Date().toISOString();
    const mentions = findMentions(text);
    msgRef.child(m.id).update({
      text: text,
      mentions: mentions,
      target: pickTarget(mentions),
      edited: true,
      editedAt: nowISO,
      editedAtISO: nowISO
    }).catch(function (err) { toast("수정하지 못했어요: " + err.message); });
    closeEditing();
  }

  function removeMessage(m) {
    if (!msgRef) return;
    const preview = (m.text || "").slice(0, 60);
    if (!window.confirm("이 메시지를 삭제할까요?\n\n" + preview + ((m.text || "").length > 60 ? "…" : ""))) return;
    msgRef.child(m.id).remove().catch(function (err) { toast("삭제하지 못했어요: " + err.message); });
  }

  function cycleStatus(m) {
    if (!msgRef) return;
    const next = m.status === "pending" ? "working" : m.status === "working" ? "answered" : "pending";
    const nowISO = new Date().toISOString();
    const patch = { status: next, statusUpdatedAt: nowISO, statusUpdatedISO: nowISO };
    if (next === "answered") { patch.answeredAt = nowISO; patch.answeredAtISO = nowISO; }
    msgRef.child(m.id).update(patch).catch(function (err) { toast("상태를 바꾸지 못했어요: " + err.message); });
  }

  function isOwner() {
    return !!(me && isAllowedEmail(me.email));
  }

  function isAllowedEmail(email) {
    const e = String(email || "").toLowerCase();
    return !ALLOWED.length || ALLOWED.indexOf(e) !== -1;
  }

  /* ---------------------------------------------------------- text */
  function findMentions(text) {
    const out = [];
    MENTION_NAMES.forEach(function (n) {
      if (new RegExp("@\\s?" + n).test(text)) out.push(n);
    });
    return out;
  }

  function pickTarget(mentions) {
    if (mentions.indexOf("전체") !== -1) return "전체";
    return mentions.length ? mentions[0] : "";
  }

  function appendMentionedText(parent, text) {
    const re = new RegExp("@(챗티츄츄|마럽츄|채티|츄츄|클로드|전체)", "g");
    let last = 0;
    let m;
    while ((m = re.exec(text)) !== null) {
      if (m.index > last) parent.appendChild(document.createTextNode(text.slice(last, m.index)));
      const chip = document.createElement("span");
      chip.className = "mention" + (m[1] === "전체" ? " mention--all" : "");
      chip.textContent = "@" + m[1];
      parent.appendChild(chip);
      last = m.index + m[0].length;
    }
    if (last < text.length) parent.appendChild(document.createTextNode(text.slice(last)));
  }

  function attachmentNode(a) {
    const name = a && a.name ? String(a.name) : "파일";
    const dataUrl = a && a.dataUrl ? String(a.dataUrl) : "";
    const isImage = (a && /^image\//.test(a.type || "")) || /^data:image\//.test(dataUrl);

    if (isImage && dataUrl) {
      const link = document.createElement("a");
      link.className = "msg__img";
      link.href = dataUrl;
      link.target = "_blank";
      link.rel = "noopener";
      link.title = name;
      const img = document.createElement("img");
      img.src = dataUrl;
      img.alt = name;
      img.loading = "lazy";
      link.appendChild(img);
      return link;
    }
    const link = document.createElement("a");
    link.className = "msg__file";
    link.href = dataUrl || "#";
    link.download = name;
    link.target = "_blank";
    link.rel = "noopener";
    const icon = document.createElement("em");
    icon.textContent = "📄";
    const span = document.createElement("span");
    span.textContent = name;
    const size = document.createElement("em");
    size.textContent = a && a.size ? fmtBytes(a.size) : "";
    link.appendChild(icon);
    link.appendChild(span);
    link.appendChild(size);
    return link;
  }

  /* ---------------------------------------------------------- time */
  function hhmm(ts) {
    if (!ts) return "";
    return new Intl.DateTimeFormat("ko-KR", {
      timeZone: TZ, hour: "2-digit", minute: "2-digit", hour12: false
    }).format(new Date(ts));
  }

  function dayKey(ts) {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit"
    }).format(new Date(ts || Date.now()));
  }

  function dayLabel(ts) {
    const key = dayKey(ts);
    const today = dayKey(Date.now());
    const md = new Intl.DateTimeFormat("ko-KR", {
      timeZone: TZ, month: "long", day: "numeric", weekday: "short"
    }).format(new Date(ts || Date.now()));
    return key === today ? "오늘 · " + md : md;
  }

  /* ---------------------------------------------------------- counts */
  function updateCounts() {
    const from = filter.period === "today" ? startOfTodayKST() : 0;
    const c = { all: 0, pending: 0, working: 0, answered: 0 };
    messages.forEach(function (m) {
      if ((m.createdAt || 0) < from) return;
      c.all++;
      c[m.status] = (c[m.status] || 0) + 1;
    });
    document.querySelectorAll("[data-count]").forEach(function (n) {
      n.textContent = String(c[n.dataset.count] || 0);
    });
    if (el.liveUpdated) {
      const last = messages.length ? messages[messages.length - 1] : null;
      el.liveUpdated.textContent = last
        ? "마지막 메시지 " + dayLabel(last.createdAt) + " " + hhmm(last.createdAt)
        : "—";
    }
  }

  /* ---------------------------------------------------------- filter UI */
  function setStatus(s) {
    filter.status = s;
    document.querySelectorAll("[data-status]").forEach(function (b) {
      b.classList.toggle("is-on", b.dataset.status === s);
    });
    render();
    scrollToLatest(true);
  }

  function setPeriod(p) {
    filter.period = p;
    document.querySelectorAll("[data-period]").forEach(function (b) {
      b.classList.toggle("is-on", b.dataset.period === p);
    });
    render();
    scrollToLatest(true);
  }

  /* ---------------------------------------------------------- composer */
  function bindUI() {
    if (el.navOffice) el.navOffice.addEventListener("click", function () { setView("office"); });
    if (el.navLive) el.navLive.addEventListener("click", function () { setView("live"); });

    if (el.barOut) {
      el.barOut.addEventListener("click", function () {
        if (auth) auth.signOut().catch(function () {});
      });
    }

    document.querySelectorAll("[data-status]").forEach(function (b) {
      b.addEventListener("click", function () { setStatus(b.dataset.status); });
    });
    document.querySelectorAll("[data-period]").forEach(function (b) {
      b.addEventListener("click", function () { setPeriod(b.dataset.period); });
    });
    document.querySelectorAll("[data-mention]").forEach(function (b) {
      b.addEventListener("click", function () { insertMention(b.dataset.mention); });
    });

    if (el.input) {
      el.input.addEventListener("input", function () { updateCounter(); autoGrow(); });
      el.input.addEventListener("keydown", function (e) {
        if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
          e.preventDefault();
          if (el.composer && el.composer.requestSubmit) el.composer.requestSubmit();
          else send();
        }
      });
      el.input.addEventListener("paste", function (e) {
        const files = (e.clipboardData && e.clipboardData.files) || [];
        if (files.length) { e.preventDefault(); addFiles(files); }
      });
    }

    if (el.composer) {
      el.composer.addEventListener("submit", function (e) { e.preventDefault(); send(); });
    }

    if (el.attachBtn && el.fileInput) {
      el.attachBtn.addEventListener("click", function () { el.fileInput.click(); });
      el.fileInput.addEventListener("change", function () {
        addFiles(el.fileInput.files);
        el.fileInput.value = "";
      });
    }

    if (el.replyCancel) el.replyCancel.addEventListener("click", clearReply);

    if (el.thread) {
      el.thread.addEventListener("dragover", function (e) {
        e.preventDefault();
        el.thread.classList.add("is-drop");
      });
      el.thread.addEventListener("dragleave", function (e) {
        if (e.target === el.thread) el.thread.classList.remove("is-drop");
      });
      el.thread.addEventListener("drop", function (e) {
        e.preventDefault();
        el.thread.classList.remove("is-drop");
        if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length) addFiles(e.dataTransfer.files);
      });
    }

    window.addEventListener("dragover", function (e) { e.preventDefault(); });
    window.addEventListener("drop", function (e) { e.preventDefault(); });

    /* 탭으로 돌아오면 60초를 기다리지 않고 한 번 더 맞춘다 */
    document.addEventListener("visibilitychange", function () {
      if (!document.hidden) syncBridgeOnce();
    });
  }

  function insertMention(name) {
    if (!el.input) return;
    const token = "@" + name + " ";
    const start = el.input.selectionStart || 0;
    const end = el.input.selectionEnd || 0;
    const value = el.input.value;
    const next = value.slice(0, start) + token + value.slice(end);
    el.input.value = next.slice(0, MAX_LEN);
    const pos = Math.min(start + token.length, el.input.value.length);
    el.input.focus();
    el.input.setSelectionRange(pos, pos);
    updateCounter();
    autoGrow();
  }

  function updateCounter() {
    if (!el.counter || !el.input) return;
    const n = el.input.value.length;
    el.counter.textContent = n.toLocaleString("en-US") + " / " + MAX_LEN.toLocaleString("en-US");
    el.counter.classList.toggle("is-near", n > MAX_LEN * 0.9 && n < MAX_LEN);
    el.counter.classList.toggle("is-full", n >= MAX_LEN);
  }

  function autoGrow() {
    if (!el.input) return;
    el.input.style.height = "auto";
    el.input.style.height = Math.min(el.input.scrollHeight, 160) + "px";
  }

  function setReply(m) {
    replyTo = { id: m.id, sender: m.sender || "이전 메시지", text: (m.text || "").slice(0, 200) };
    el.replyText.textContent = "↩ " + replyTo.sender + " · " + (replyTo.text || "(파일)");
    el.replyBar.hidden = false;
    if (el.input) el.input.focus();
  }

  function clearReply() {
    replyTo = null;
    if (el.replyBar) el.replyBar.hidden = true;
  }

  function jumpTo(id) {
    if (!id || !el.thread) return;
    const node = el.thread.querySelector('.msg[data-id="' + cssEscape(id) + '"]');
    if (!node) return;
    node.scrollIntoView({ behavior: "smooth", block: "center" });
    node.style.transition = "box-shadow .3s ease";
    node.style.boxShadow = "0 0 0 2px rgba(111,191,60,.6)";
    setTimeout(function () { node.style.boxShadow = ""; }, 1200);
  }

  /* ---------------------------------------------------------- attachments */
  function addFiles(fileList) {
    const files = Array.prototype.slice.call(fileList || []);
    if (!files.length) return;

    files.forEach(function (file) {
      if (pendingFiles.length >= MAX_FILES) { toast("파일은 한 번에 " + MAX_FILES + "개까지 붙일 수 있어요."); return; }
      if (file.size > MAX_FILE_BYTES) { toast(file.name + " 이(가) 너무 커요. 800KB 이하만 붙일 수 있어요."); return; }
      const total = pendingFiles.reduce(function (s, f) { return s + f.size; }, 0) + file.size;
      if (total > MAX_TOTAL_BYTES) { toast("첨부 합계가 2MB를 넘어요. 조금 줄여 주세요."); return; }

      const reader = new FileReader();
      reader.onload = function () {
        pendingFiles.push({
          name: file.name || ("첨부-" + Date.now()),
          type: file.type || "application/octet-stream",
          size: file.size,
          dataUrl: String(reader.result || "")
        });
        renderAttachChips();
      };
      reader.onerror = function () { toast(file.name + " 을(를) 읽지 못했어요."); };
      reader.readAsDataURL(file);
    });
  }

  function renderAttachChips() {
    if (!el.attachList) return;
    el.attachList.innerHTML = "";
    if (!pendingFiles.length) {
      el.attachList.hidden = true;
      return;
    }
    el.attachList.hidden = false;
    pendingFiles.forEach(function (f, i) {
      const chip = document.createElement("span");
      chip.className = "attachchip";
      if (/^image\//.test(f.type)) {
        const img = document.createElement("img");
        img.src = f.dataUrl;
        img.alt = "";
        chip.appendChild(img);
      }
      const span = document.createElement("span");
      span.textContent = f.name + " (" + fmtBytes(f.size) + ")";
      chip.appendChild(span);
      const x = document.createElement("button");
      x.type = "button";
      x.textContent = "✕";
      x.setAttribute("aria-label", f.name + " 빼기");
      x.addEventListener("click", function () {
        pendingFiles.splice(i, 1);
        renderAttachChips();
      });
      chip.appendChild(x);
      el.attachList.appendChild(chip);
    });
  }

  /* ---------------------------------------------------------- send */
  function send() {
    if (!msgRef || !me) return;
    const text = (el.input.value || "").replace(/\s+$/, "");
    if (!text.trim() && !pendingFiles.length) { el.input.focus(); return; }

    const mentions = findMentions(text);
    const payload = {
      sender: myName(),
      senderId: me.uid,
      target: pickTarget(mentions),
      mentions: mentions,
      text: text.slice(0, MAX_LEN),
      attachments: pendingFiles.map(function (f) {
        return { name: f.name, type: f.type, size: f.size, dataUrl: f.dataUrl };
      }),
      replyTo: replyTo || null,
      status: "pending",
      createdAt: window.firebase.database.ServerValue.TIMESTAMP,
      createdAtISO: new Date().toISOString()
    };

    el.sendBtn.disabled = true;
    let sending;
    try {
      sending = msgRef.push(payload);
    } catch (err) {
      el.sendBtn.disabled = false;
      toast("보내지 못했어요: " + (err && err.message ? err.message : err));
      return;
    }
    sending.then(function () {
      el.input.value = "";
      pendingFiles = [];
      clearReply();
      renderAttachChips();
      updateCounter();
      autoGrow();
      el.input.focus();
      el.sendBtn.disabled = false;
      setTimeout(function () { scrollToLatest(true); }, 80);
    }).catch(function (err) {
      el.sendBtn.disabled = false;
      toast("보내지 못했어요: " + (err && err.message ? err.message : err));
    });
  }

  /* ---------------------------------------------------------- scroll */
  function isNearBottom() {
    if (!el.thread) return true;
    return el.thread.scrollHeight - el.thread.scrollTop - el.thread.clientHeight < 140;
  }

  function scrollToLatest(force) {
    if (!el.thread || force === false) return;
    const go = function () {
      if (el.thread) el.thread.scrollTo({ top: el.thread.scrollHeight, behavior: "auto" });
    };
    requestAnimationFrame(go);
    setTimeout(go, 140);
  }

  /* ---------------------------------------------------------- misc */
  function paintConn() {
    if (!el.conn || !el.connText) return;
    el.conn.classList.remove("is-off", "is-wait");
    if (!db) { el.connText.textContent = "주소 없음"; el.conn.classList.add("is-off"); return; }
    if (!me) { el.connText.textContent = "로그인 후 연결"; el.conn.classList.add("is-off"); return; }
    if (isConnected) { el.connText.textContent = "실시간 연결됨"; return; }
    el.connText.textContent = "연결 중…";
    el.conn.classList.add("is-wait");
  }

  function setConn(label) {
    if (!el.conn || !el.connText) return;
    el.connText.textContent = label;
    el.conn.classList.remove("is-wait");
    el.conn.classList.add("is-off");
  }

  function fmtBytes(n) {
    if (!n && n !== 0) return "";
    if (n < 1024) return n + "B";
    if (n < 1024 * 1024) return (n / 1024).toFixed(0) + "KB";
    return (n / 1024 / 1024).toFixed(1) + "MB";
  }

  function cssEscape(s) {
    if (window.CSS && window.CSS.escape) return window.CSS.escape(s);
    return String(s).replace(/["\\]/g, "\\$&");
  }

  let toastTimer = null;
  function toast(text) {
    let t = document.getElementById("liveToast");
    if (!t) {
      t = document.createElement("div");
      t.id = "liveToast";
      t.style.cssText = "position:fixed;left:50%;bottom:24px;transform:translateX(-50%);z-index:500;" +
        "max-width:min(420px,90vw);padding:10px 14px;border-radius:12px;background:rgba(36,28,21,.94);" +
        "color:#f8f3e9;font-size:12.5px;line-height:1.5;box-shadow:0 18px 40px -20px rgba(0,0,0,.7);" +
        "opacity:0;transition:opacity .18s ease;pointer-events:none;";
      document.body.appendChild(t);
    }
    t.textContent = text;
    requestAnimationFrame(function () { t.style.opacity = "1"; });
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.style.opacity = "0"; }, 2600);
  }

  /* 다른 스크립트/콘솔에서 탭을 열 수 있게 */
  window.PickleLive = {
    open: function () { setView("live"); },
    office: function () { setView("office"); }
  };
})();
