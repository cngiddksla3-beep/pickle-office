#!/usr/bin/env python3
"""CONNECT-03 · RTDB /messages → GitHub 이슈 댓글 릴레이 (츄츄 담당)

마럽츄 담당(GitHub → RTDB, `live.js`)과 충돌하지 않도록 `live.js`·`app.js`·
`firebase-config.js`·`firebase.json`·보안 규칙은 건드리지 않고, 소유자 세션이
읽어 온 RTDB 메시지 목록을 입력으로 받아 GitHub 이슈 댓글로 옮긴다.

입력 형식 (둘 다 지원)
  1) RTDB 내보내기 그대로   { "<pushKey>": { ...message... }, ... }
  2) 목록                   [ { "id"|"key": "<pushKey>", ...message... }, ... ]

정책 (이 순서로 판정)
  1. 에코(되돌림) 차단 — `source == "github"` 또는 `senderId`가 `gh:` 로 시작하면 제외
  2. 첨부 차단 — `attachments` 가 비어 있지 않으면 제외
  3. 화이트리스트 — 본문이 `[CONNECT-03]` 또는 `[CONNECT03-` 로 시작할 때만 허용
  4. 비밀정보 차단 — 메일·토큰·PEM·비밀번호 표기·전화번호 패턴이 있으면 게시 거부
  5. 길이 제한 — 1,200자 초과 본문은 거부(공개 저장소에 긴 사적 대화가 새지 않게)
  6. 중복 방지 — ① 로컬 상태 파일(`syncId`) ② 이슈 댓글의 `syncId: <키>` 사전 조회

실행
  # 미리보기(기본값, 게시하지 않음)
  python3 scripts/relay-rtdb-to-github.py --messages export.json --repo cngiddksla3-beep/pickle-office --issue 3

  # 실제 게시
  python3 scripts/relay-rtdb-to-github.py --messages export.json --repo cngiddksla3-beep/pickle-office --issue 3 --post

  # 테스트
  python3 scripts/test_relay_rtdb_to_github.py
"""
from __future__ import annotations

import argparse
import json
import re
import subprocess
import sys
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any, Callable, Iterable

SCHEMA = 1
MAX_TEXT = 1200

# 화이트리스트: 테스트·연동 태그로 시작하는 메시지만 공개 저장소로 나간다.
WHITELIST_RE = re.compile(r"^\[(?:CONNECT-03|CONNECT03-)")

# 에코(되돌림) 차단: 마럽츄가 GitHub 에서 넣은 메시지
ECHO_SENDER_PREFIX = "gh:"
ECHO_SOURCE = "github"

MAIL_RE = re.compile(r"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b")
TOKEN_RE = re.compile(
    r"\b(?:gh[pousr]_[A-Za-z0-9]{16,}|github_pat_[A-Za-z0-9_]{20,}"
    r"|AIza[0-9A-Za-z_-]{20,}|sk-[A-Za-z0-9]{16,}|xox[abp]-[A-Za-z0-9-]{10,}"
    r"|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,})\b"
)
PEM_RE = re.compile(r"-----BEGIN[\s\S]*?-----END[^-]*-----")
PASSWORD_RE = re.compile(
    r"(?:비밀\s*번호|비번|패스워드|password|passwd|pwd)\s*[:=：]\s*\S", re.IGNORECASE
)
PHONE_RE = re.compile(r"\b01[016789][-. ]?\d{3,4}[-. ]?\d{4}\b")

# 이슈 댓글에서 중복을 판정하는 표식: 댓글 마지막 줄 "syncId: <RTDB 키>"
SYNC_LINE_RE = re.compile(r"(?m)^\s*syncId\s*:\s*(\S+)\s*$")
UNIQUE_ID_RE = re.compile(r"CONNECT03-R2G-\d{8}-\d{2}")


@dataclass
class Decision:
    key: str
    allowed: bool
    reason: str
    comment: str | None = None
    sender: str = ""
    synced: bool = False
    url: str | None = None
    extra: dict[str, Any] = field(default_factory=dict)


# --------------------------------------------------------------------------- 입력


def normalize_messages(raw: Any) -> list[dict[str, Any]]:
    """RTDB 내보내기(dict) 또는 목록을 [{key, ...message}] 로 정규화한다."""
    out: list[dict[str, Any]] = []
    if isinstance(raw, dict):
        for key, value in raw.items():
            if key in {"schema", "entries"} or not isinstance(value, dict):
                continue
            msg = dict(value)
            msg["key"] = str(key)
            out.append(msg)
        # 목록을 감싼 {"entries": [...]} 형태도 받아 준다.
        if not out and isinstance(raw.get("entries"), list):
            return normalize_messages(raw["entries"])
        return out
    if isinstance(raw, list):
        for item in raw:
            if not isinstance(item, dict):
                continue
            msg = dict(item)
            key = msg.get("key") or msg.get("id") or msg.get("syncId")
            if not key:
                continue
            msg["key"] = str(key)
            out.append(msg)
    return out


def load_messages(path: str) -> list[dict[str, Any]]:
    if path == "-":
        return normalize_messages(json.load(sys.stdin))
    with open(path, encoding="utf-8") as fh:
        return normalize_messages(json.load(fh))


# --------------------------------------------------------------------------- 필터


def is_echo(msg: dict[str, Any]) -> bool:
    if str(msg.get("source", "")).strip().lower() == ECHO_SOURCE:
        return True
    return str(msg.get("senderId", "")).startswith(ECHO_SENDER_PREFIX)


def has_attachments(msg: dict[str, Any]) -> bool:
    attachments = msg.get("attachments")
    return isinstance(attachments, list) and len(attachments) > 0


def has_whitelist_tag(text: str) -> bool:
    return bool(WHITELIST_RE.match(text.strip()))


def secret_reason(text: str) -> str | None:
    if MAIL_RE.search(text):
        return "메일 주소"
    if TOKEN_RE.search(text):
        return "토큰 형태 문자열"
    if PEM_RE.search(text):
        return "PEM 키 블록"
    if PASSWORD_RE.search(text):
        return "비밀번호 표기"
    if PHONE_RE.search(text):
        return "전화번호"
    return None


def unique_id(text: str) -> str:
    found = UNIQUE_ID_RE.search(text)
    return found.group(0) if found else "-"


def format_comment(msg: dict[str, Any]) -> str:
    """첫 줄 `[연동 릴레이] …`, 마지막 줄 `syncId: <RTDB 키>` 형식."""
    text = str(msg.get("text", "")).strip()
    sender = str(msg.get("sender", "")).strip() or "알 수 없음"
    key = msg["key"]
    created = str(msg.get("createdAtISO", "")).strip()
    head = "[연동 릴레이] RTDB → GitHub 자동 전달 · 보낸 사람 %s · 고유 ID %s" % (
        sender,
        unique_id(text),
    )
    if created:
        head += " · %s" % created
    return "%s\n\n%s\n\nsyncId: %s" % (head, text, key)


# --------------------------------------------------------------------------- 중복


def load_state(path: str) -> dict[str, Any]:
    try:
        with open(path, encoding="utf-8") as fh:
            data = json.load(fh)
        if isinstance(data, dict) and isinstance(data.get("entries"), dict):
            return data
    except (OSError, ValueError):
        pass
    return {"schema": SCHEMA, "entries": {}}


def save_state(path: str, state: dict[str, Any]) -> None:
    state["schema"] = SCHEMA
    state["updatedAt"] = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    with open(path, "w", encoding="utf-8") as fh:
        json.dump(state, fh, ensure_ascii=False, indent=2, sort_keys=True)
        fh.write("\n")


def synced_keys_in_comments(comment_bodies: Iterable[str]) -> set[str]:
    keys: set[str] = set()
    for body in comment_bodies:
        keys.update(SYNC_LINE_RE.findall(body or ""))
    return keys


# --------------------------------------------------------------------------- gh


def _run_gh(args: list[str], stdin_text: str | None = None) -> str:
    proc = subprocess.run(
        ["gh", *args],
        input=stdin_text,
        capture_output=True,
        text=True,
    )
    if proc.returncode != 0:
        raise RuntimeError("gh %s 실패: %s" % (" ".join(args), proc.stderr.strip()))
    return proc.stdout


def gh_list_comments(repo: str, issue: int) -> list[str]:
    out = _run_gh(
        ["issue", "view", str(issue), "-R", repo, "--json", "comments"]
    )
    data = json.loads(out or "{}")
    return [c.get("body", "") for c in data.get("comments", [])]


def gh_post_comment(repo: str, issue: int, body: str) -> str:
    out = _run_gh(
        ["issue", "comment", str(issue), "-R", repo, "--body-file", "-"],
        stdin_text=body,
    )
    return out.strip()


# --------------------------------------------------------------------------- 릴레이


class Relay:
    def __init__(
        self,
        repo: str,
        issue: int,
        state_path: str = "bridge/r2g-state.json",
        list_comments: Callable[[str, int], list[str]] = gh_list_comments,
        post_comment: Callable[[str, int, str], str] = gh_post_comment,
        allow_remote_check: bool = True,
    ) -> None:
        self.repo = repo
        self.issue = issue
        self.state_path = state_path
        self.list_comments = list_comments
        self.post_comment = post_comment
        self.allow_remote_check = allow_remote_check
        self.state = load_state(state_path)
        self._remote_keys: set[str] | None = None

    # 사전 조회는 한 번만(이슈 댓글 목록 재사용)
    def remote_keys(self) -> set[str]:
        if self._remote_keys is None:
            if self.allow_remote_check:
                try:
                    self._remote_keys = synced_keys_in_comments(
                        self.list_comments(self.repo, self.issue)
                    )
                except Exception as exc:  # gh 실패 시 로컬 상태만으로 판정
                    print("[경고] 이슈 댓글 조회 실패 — 로컬 상태만 사용: %s" % exc, file=sys.stderr)
                    self._remote_keys = set()
            else:
                self._remote_keys = set()
        return self._remote_keys

    def already_posted(self, key: str) -> bool:
        if key in (self.state.get("entries") or {}):
            return True
        return key in self.remote_keys()

    def evaluate(self, msg: dict[str, Any]) -> Decision:
        key = str(msg.get("key", ""))
        sender = str(msg.get("sender", ""))
        text = str(msg.get("text", ""))

        if not key:
            return Decision(key, False, "키 없음", sender=sender)
        if not text.strip():
            return Decision(key, False, "빈 본문", sender=sender)
        if is_echo(msg):
            return Decision(key, False, "에코(되돌림) 차단 — GitHub에서 온 메시지", sender=sender)
        if has_attachments(msg):
            return Decision(key, False, "첨부 포함 — 전송 금지", sender=sender)
        if not has_whitelist_tag(text):
            return Decision(key, False, "화이트리스트 태그 없음", sender=sender)
        reason = secret_reason(text)
        if reason:
            return Decision(key, False, "비밀정보 의심(%s) — 전송 거부" % reason, sender=sender)
        if len(text) > MAX_TEXT:
            return Decision(key, False, "본문 %d자 — %d자 초과" % (len(text), MAX_TEXT), sender=sender)
        if self.already_posted(key):
            return Decision(key, False, "이미 게시됨(syncId 일치) — 건너뜀", sender=sender, synced=True)

        return Decision(key, True, "전달 대상", comment=format_comment(msg), sender=sender)

    def run(self, messages: list[dict[str, Any]], post: bool = False) -> list[Decision]:
        decisions: list[Decision] = []
        for msg in messages:
            decision = self.evaluate(msg)
            if decision.allowed and post:
                url = self.post_comment(self.repo, self.issue, decision.comment or "")
                decision.url = url
                decision.allowed = False
                decision.reason = "게시 완료"
                entries = self.state.setdefault("entries", {})
                entries[decision.key] = {
                    "issue": self.issue,
                    "url": url,
                    "postedAt": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
                }
                save_state(self.state_path, self.state)
            decisions.append(decision)
        return decisions


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="CONNECT-03 RTDB → GitHub 릴레이")
    ap.add_argument("--messages", required=True, help="RTDB 메시지 JSON 경로 ('-'는 표준입력)")
    ap.add_argument("--repo", required=True, help="owner/name")
    ap.add_argument("--issue", type=int, required=True)
    ap.add_argument("--state", default="bridge/r2g-state.json")
    ap.add_argument("--post", action="store_true", help="실제 게시(없으면 미리보기)")
    ap.add_argument("--no-remote-check", action="store_true", help="이슈 댓글 조회 생략")
    ap.add_argument("--json", action="store_true", help="결과를 JSON으로 출력")
    args = ap.parse_args(argv)

    messages = load_messages(args.messages)
    relay = Relay(
        args.repo,
        args.issue,
        state_path=args.state,
        allow_remote_check=not args.no_remote_check,
    )
    decisions = relay.run(messages, post=args.post)

    if args.json:
        print(
            json.dumps(
                [
                    {
                        "key": d.key,
                        "sender": d.sender,
                        "result": d.reason,
                        "posted": bool(d.url),
                        "url": d.url,
                    }
                    for d in decisions
                ],
                ensure_ascii=False,
                indent=2,
            )
        )
    else:
        mode = "게시" if args.post else "미리보기(게시 안 함)"
        print("[%s] 메시지 %d건 · 이슈 #%d" % (mode, len(messages), args.issue))
        for d in decisions:
            mark = "POST" if d.url else ("OK  " if d.allowed else "SKIP")
            print("  %s %-22s %s" % (mark, d.key, d.reason))
            if d.url:
                print("        %s" % d.url)
    return 0


if __name__ == "__main__":
    sys.exit(main())
