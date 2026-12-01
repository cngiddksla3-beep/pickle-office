#!/usr/bin/env python3
"""CONNECT-03 · GitHub → bridge/inbox.json 수집 스크립트

- 입력: GitHub Actions 이벤트 페이로드(GITHUB_EVENT_PATH)
- 출력: bridge/inbox.json (최근 50건 유지)
- 원칙
  · 결정적 ID: 이슈 "gh-i<번호>", 댓글 "gh-c<댓글ID>"
    → 같은 이벤트를 여러 번 처리해도 항목이 늘지 않는다(중복 방지 1차).
  · 본문은 1,200자로 자르고 메일주소·토큰 모양 문자열·PEM 블록은 '[… 숨김]'으로 지운다.
  · 첨부·이미지·개인 지시는 애초에 담지 않는다(스키마에 필드가 없다).
  · 표준 라이브러리만 사용한다(설치 단계 없음).
"""
import json
import os
import re
import sys
from datetime import datetime, timezone

INBOX_PATH = "bridge/inbox.json"
MAX_ENTRIES = 50
MAX_TEXT = 1200

MAIL_RE = re.compile(r"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b")
TOKEN_RE = re.compile(
    r"\b(?:gh[pousr]_[A-Za-z0-9]{16,}|github_pat_[A-Za-z0-9_]{20,}"
    r"|AIza[0-9A-Za-z_-]{20,}|sk-[A-Za-z0-9]{16,}|xox[abp]-[A-Za-z0-9-]{10,})\b"
)
PEM_RE = re.compile(r"-----BEGIN[\s\S]*?-----END[^-]*-----")

# 되돌림(echo) 차단: 츄츄의 RTDB→GitHub 릴레이 댓글은 다시 수집하지 않는다.
#   릴레이 댓글은 첫 줄이 "[연동 릴레이]" 이고 끝에 "syncId: <RTDB 키>" 를 쓴다.
RELAY_RE = re.compile(r"^\s*`?\[연동 릴레이\]|^\s*syncId\s*:", re.MULTILINE)


def clean(value):
    text = "" if value is None else str(value)
    text = MAIL_RE.sub("[메일 숨김]", text)
    text = TOKEN_RE.sub("[키 숨김]", text)
    text = PEM_RE.sub("[키 숨김]", text)
    text = text.replace("\r\n", "\n").strip()
    return text[:MAX_TEXT]


def build_entry(event):
    comment = event.get("comment")
    issue = event.get("issue") or {}
    if comment:
        if not (comment.get("body") or "").strip():
            print("빈 댓글 — 수집 생략")
            return None
        if RELAY_RE.search(comment.get("body") or ""):
            print("RTDB→GitHub 릴레이 댓글 — 되돌림 방지를 위해 수집 생략")
            return None
        return {
            "id": "gh-c%s" % comment.get("id"),
            "kind": "comment",
            "issue": issue.get("number"),
            "issueTitle": clean(issue.get("title", ""))[:120],
            "author": (comment.get("user") or {}).get("login", ""),
            "createdAt": comment.get("created_at", ""),
            "url": comment.get("html_url", ""),
            "text": clean(comment.get("body", "")),
        }
    if issue:
        return {
            "id": "gh-i%s" % issue.get("number"),
            "kind": "issue",
            "issue": issue.get("number"),
            "issueTitle": clean(issue.get("title", ""))[:120],
            "author": (issue.get("user") or {}).get("login", ""),
            "createdAt": issue.get("created_at", ""),
            "url": issue.get("html_url", ""),
            "text": clean(issue.get("body", "")),
        }
    return None


def main():
    event_path = os.environ.get("GITHUB_EVENT_PATH")
    if not event_path or not os.path.exists(event_path):
        print("GITHUB_EVENT_PATH 없음 — 로컬 실행으로 보고 종료")
        return 0

    with open(event_path, encoding="utf-8") as fh:
        event = json.load(fh)

    entry = build_entry(event)
    if entry is None:
        print("이슈/댓글 이벤트가 아니거나 수집할 항목 없음")
        return 0

    inbox = {"schema": 1, "updatedAt": None, "entries": []}
    try:
        with open(INBOX_PATH, encoding="utf-8") as fh:
            inbox = json.load(fh)
    except (OSError, ValueError):
        print("inbox.json 새로 생성")

    entries = inbox.get("entries") if isinstance(inbox.get("entries"), list) else []
    entries = [e for e in entries if e.get("id") != entry["id"]]
    entries.append(entry)
    entries.sort(key=lambda e: str(e.get("createdAt", "")))

    out = {
        "schema": 1,
        "updatedAt": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "entries": entries[-MAX_ENTRIES:],
    }
    with open(INBOX_PATH, "w", encoding="utf-8") as fh:
        json.dump(out, fh, ensure_ascii=False, indent=2)
        fh.write("\n")
    print("수집 완료: %s (전체 %d건)" % (entry["id"], len(out["entries"])))
    return 0


if __name__ == "__main__":
    sys.exit(main())
