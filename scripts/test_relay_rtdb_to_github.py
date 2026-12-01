#!/usr/bin/env python3
"""CONNECT-03 RTDB → GitHub 릴레이 단위 테스트 (표준 라이브러리만 사용)

실행: python3 scripts/test_relay_rtdb_to_github.py
"""
from __future__ import annotations

import importlib.util
import json
import os
import sys
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
MODULE_PATH = os.path.join(HERE, "relay-rtdb-to-github.py")

spec = importlib.util.spec_from_file_location("relay_r2g", MODULE_PATH)
relay = importlib.util.module_from_spec(spec)
sys.modules["relay_r2g"] = relay
spec.loader.exec_module(relay)

TEST_TEXT = (
    "[CONNECT-03 · R2G 실연동 테스트 1건] 고유 ID: CONNECT03-R2G-20261201-01 / "
    "RTDB → GitHub 단방향 전달 및 syncId 중복 방지 검증용 비민감 메시지입니다."
)


def msg(key="pushKey001", text=TEST_TEXT, **over):
    base = {
        "key": key,
        "sender": "츄츄",
        "senderId": "uid-owner",
        "target": "",
        "mentions": [],
        "text": text,
        "attachments": [],
        "status": "pending",
        "createdAt": 1764560000000,
        "createdAtISO": "2026-12-01T04:40:00Z",
    }
    base.update(over)
    return base


class RelayCase(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.state = os.path.join(self.tmp.name, "r2g-state.json")
        self.posted: list[tuple[str, int, str]] = []
        self.comments: list[str] = []

    def tearDown(self):
        self.tmp.cleanup()

    def make(self, post=None, comments=None, remote=True):
        self.posted = []
        store = self.posted

        def fake_post(repo, issue, body):
            store.append((repo, issue, body))
            return "https://github.com/cngiddksla3-beep/pickle-office/issues/%d#issuecomment-9%02d" % (
                issue,
                len(store),
            )

        return relay.Relay(
            "cngiddksla3-beep/pickle-office",
            3,
            state_path=self.state,
            list_comments=lambda repo, issue: list(self.comments if comments is None else comments),
            post_comment=post or fake_post,
            allow_remote_check=remote,
        )

    # --- 입력 정규화 -------------------------------------------------------
    def test_normalize_rtdb_export(self):
        raw = {"a1": {"text": "x", "sender": "추향아"}, "b2": {"text": "y"}}
        out = relay.normalize_messages(raw)
        self.assertEqual([m["key"] for m in out], ["a1", "b2"])

    def test_normalize_list(self):
        out = relay.normalize_messages([{"id": "k1", "text": "x"}, {"key": "k2", "text": "y"}])
        self.assertEqual([m["key"] for m in out], ["k1", "k2"])

    # --- 필터 --------------------------------------------------------------
    def test_echo_blocked_by_source(self):
        d = self.make().evaluate(msg(source="github"))
        self.assertFalse(d.allowed)
        self.assertIn("에코", d.reason)

    def test_echo_blocked_by_sender_prefix(self):
        d = self.make().evaluate(msg(senderId="gh:c7300635239"))
        self.assertFalse(d.allowed)
        self.assertIn("에코", d.reason)

    def test_attachment_blocked(self):
        d = self.make().evaluate(msg(attachments=[{"name": "a.png"}]))
        self.assertFalse(d.allowed)
        self.assertIn("첨부", d.reason)

    def test_whitelist_required(self):
        d = self.make().evaluate(msg(text="안녕하세요 개인 지시입니다"))
        self.assertFalse(d.allowed)
        self.assertIn("화이트리스트", d.reason)
        self.assertFalse(d.allowed)

    def test_whitelist_accepts_both_tags(self):
        for text in (
            "[CONNECT-03] 테스트",
            "[CONNECT03-R2G-20261201-01] 테스트",
            "  [CONNECT-03 · R2G] 앞 공백 허용",
        ):
            d = self.make(comments=[]).evaluate(msg(text=text))
            self.assertTrue(d.allowed, text)

    def test_secret_patterns_denied(self):
        cases = {
            "메일": "[CONNECT-03] 연락처 cngiddksla3@gmail.com",
            "토큰": "[CONNECT-03] ghp_abcdefghijklmnopqrstuvwx1234",
            "비밀번호": "[CONNECT-03] password: hunter2",
            "전화번호": "[CONNECT-03] 010-8175-9134",
        }
        for name, text in cases.items():
            d = self.make().evaluate(msg(text=text))
            self.assertFalse(d.allowed, name)
            self.assertIn("비밀정보", d.reason, name)

    def test_long_text_denied(self):
        d = self.make().evaluate(msg(text="[CONNECT-03] " + "가" * 1300))
        self.assertFalse(d.allowed)
        self.assertIn("초과", d.reason)

    # --- 포맷 --------------------------------------------------------------
    def test_comment_format(self):
        body = relay.format_comment(msg())
        lines = body.splitlines()
        self.assertTrue(lines[0].startswith("[연동 릴레이]"), lines[0])
        self.assertIn("CONNECT03-R2G-20261201-01", lines[0])
        self.assertEqual(lines[-1], "syncId: pushKey001")
        self.assertIn(TEST_TEXT, body)

    # --- 중복 방지 ---------------------------------------------------------
    def test_duplicate_by_state_file(self):
        r = self.make()
        r.state["entries"]["pushKey001"] = {"issue": 3, "url": "u"}
        d = r.evaluate(msg())
        self.assertFalse(d.allowed)
        self.assertIn("이미 게시됨", d.reason)

    def test_duplicate_by_issue_comments(self):
        comments = ["[연동 릴레이] 다른 메시지\n\n본문\n\nsyncId: otherKey"]
        d = self.make(comments=comments).evaluate(msg())
        self.assertTrue(d.allowed)
        self.comments = ["[연동 릴레이] RTDB → GitHub\n\n본문\n\nsyncId: pushKey001"]
        d = self.make(comments=self.comments).evaluate(msg())
        self.assertFalse(d.allowed)
        self.assertTrue(d.synced)

    def test_post_once_then_skip(self):
        r = self.make()
        first = r.run([msg()], post=True)
        self.assertEqual(len(self.posted), 1)
        self.assertTrue(first[0].url)
        with open(self.state, encoding="utf-8") as fh:
            state = json.load(fh)
        self.assertIn("pushKey001", state["entries"])
        # 상태 파일에는 메시지 본문이 남지 않는다(공개 저장소 유출 방지)
        self.assertNotIn("R2G 실연동", json.dumps(state, ensure_ascii=False))

        # 같은 메시지로 두 번째 실행 → 게시 안 함
        second = self.make().run([msg()], post=True)
        self.assertEqual(len(self.posted), 0)
        self.assertIn("이미 게시됨", second[0].reason)

    def test_dry_run_does_not_post(self):
        r = self.make()
        out = r.run([msg()], post=False)
        self.assertEqual(self.posted, [])
        self.assertTrue(out[0].allowed)
        self.assertFalse(os.path.exists(self.state))

    def test_run_mixed(self):
        r = self.make()
        out = r.run(
            [
                msg("k1"),
                msg("k2", source="github"),
                msg("k3", text="개인 지시"),
            ],
            post=True,
        )
        self.assertEqual([d.key for d in out], ["k1", "k2", "k3"])
        self.assertEqual(len(self.posted), 1)


if __name__ == "__main__":
    unittest.main(verbosity=2)
