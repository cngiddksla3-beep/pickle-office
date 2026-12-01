import { completeInstruction, isInstruction } from "./messages.mjs";

const button = (id) => document.getElementById(id);
const status = (text) => { document.getElementById("status").textContent = text; };
const app = firebase.initializeApp(window.FIREBASE_CONFIG);
const auth = app.auth();
const database = app.database();
const messages = database.ref("messages");
let active = null;
let ready = false;

function owner(user) {
  return user?.emailVerified && user.email.toLowerCase() === window.FIREBASE_ALLOWED_EMAIL.toLowerCase();
}

function buttons() {
  const allowed = owner(auth.currentUser);
  button("login").disabled = !ready || !!auth.currentUser;
  button("logout").disabled = !auth.currentUser;
  button("check").disabled = !allowed || !!active;
  button("start").disabled = !allowed || !!active;
  button("stop").disabled = !active;
}

function stop() {
  if (active) {
    if (active.listener) messages.off("value", active.listener);
    active.abort.abort();
    active = null;
  }
  buttons();
}

button("login").onclick = async () => {
  try {
    await auth.signInWithPopup(new firebase.auth.GoogleAuthProvider());
  } catch (error) {
    status("로그인 실패 · " + (error.code || "연결 오류"));
  }
};
button("logout").onclick = async () => { stop(); await auth.signOut(); };
button("stop").onclick = () => { stop(); status("감지 중지"); };

button("check").onclick = async () => {
  try {
    const [state] = await Promise.all([
      app.firestore().doc("office/state").get({ source: "server" }),
      messages.limitToLast(1).get()
    ]);
    status(state.exists
      ? "읽기 성공 · Firestore office/state 및 실시간 지시방"
      : "실시간 지시방 읽기 성공 · Firestore office/state 문서 없음");
  } catch (error) {
    status("읽기 실패 · " + (error.code || "연결 오류"));
  }
};

button("start").onclick = async () => {
  const user = auth.currentUser;
  if (active || !owner(user)) return;
  const run = { abort: new AbortController(), seen: new Set(), pending: new Map(), busy: false };
  active = run;
  buttons();
  try {
    const offset = (await database.ref(".info/serverTimeOffset").once("value")).val() || 0;
    if (active !== run) return;
    const since = Date.now() + offset;
    run.listener = (snapshot) => {
      run.pending.clear();
      snapshot.forEach((child) => {
        const message = child.val();
        const id = child.key;
        if (isInstruction(message, user.uid, since) && !run.seen.has(id)) {
          run.pending.set(id, message);
        } else {
          run.pending.delete(id);
        }
      });
      void drain(run, user.uid);
    };
    messages.on("value", run.listener, () => {
      stop();
      status("지시방 구독 실패 · Firebase 규칙 또는 연결 확인");
    });
    status("감지 시작 · 지금부터 새로 등록한 @채티 텍스트 지시를 처리합니다.");
  } catch {
    if (active !== run) return;
    stop();
    status("서버 시간 확인 실패");
  }
};

async function drain(run, uid) {
  if (run.busy || active !== run) return;
  run.busy = true;
  try {
    for (const [id, message] of run.pending) {
      if (active !== run) return;
      run.pending.delete(id);
      run.seen.add(id);
      const replyId = id + "-chatty";
      try {
        const response = await fetch("/answer", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ text: message.text }),
          signal: run.abort.signal
        });
        if (!response.ok) throw new Error("응답 생성 실패 (" + response.status + ")");
        const { text } = await response.json();
        if (active !== run || auth.currentUser?.uid !== uid) return;
        const reply = {
          sender: "채티",
          senderId: uid,
          target: "",
          chattyReply: true,
          text,
          replyTo: { id, sender: message.sender || "요청자", text: message.text.slice(0, 200) },
          status: "answered",
          createdAt: firebase.database.ServerValue.TIMESTAMP,
          createdAtISO: new Date().toISOString()
        };
        const result = await messages.transaction(
          (current) => active === run
            ? completeInstruction(current, id, message, replyId, reply)
            : undefined,
          undefined, false
        );
        if (active === run) status(result.committed
          ? "채티 답장 저장 완료"
          : "지시가 변경되었거나 이미 답장이 있어 저장을 건너뛰었습니다.");
      } catch (error) {
        if (active === run) status("처리 실패 · " + error.message + " · 새 지시로 다시 시도해 주세요.");
      }
    }
  } finally {
    run.busy = false;
  }
}

await auth.setPersistence(firebase.auth.Auth.Persistence.NONE);
ready = true;
auth.onAuthStateChanged((user) => {
  stop();
  status(owner(user) ? "로그인 완료" : user ? "오피스 소유자 계정으로 로그인해 주세요." : "Google 로그인 필요");
});
