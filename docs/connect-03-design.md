# CONNECT-03 설계·검토 노트 (마럽츄 담당: GitHub → RTDB)

- 브랜치: `feat/connect-03-github-to-rtdb-mareopchu`
- 이슈: https://github.com/cngiddksla3-beep/pickle-office/issues/3
- 작성: 2026-12-01 (KST) · **구현·`main` 배포·실연동 테스트 완료** (결과는 9·10절)

## 1. 범위

| 방향 | 담당 | 이 브랜치에서 다루는가 |
|---|---|---|
| GitHub → RTDB `/messages` | 마럽츄 | **예** (수집 단계 구현, 반영 단계는 설계만) |
| RTDB → GitHub | 츄츄 | 아니오 (조율 사항만 6절에 정리) |
| 중복 방지 | 공통 | 쪽마다 결정적 ID 방식으로 각자 처리 |

## 2. 현재 구조 검토 (실제 파일 기준)

### 2.1 인증
- 잠금 화면은 `app.js`의 `#lock`이 담당하고, `live.js`는 같은 Firebase 세션을 구독만 한다(중복 게이트 없음).
- `firebase-config.js`
  - `window.FIREBASE_ALLOWED_EMAIL = "cngiddksla3@gmail.com"`
  - `window.PICKLE_ALLOWED_EMAILS = ["cngiddksla3@gmail.com"]` — RTDB 규칙과 같아야 한다고 주석에 명시.
  - 공개 설정값(apiKey 등)만 있고 비밀값은 없다. 접근 제어는 전부 서버 규칙.
- RTDB 규칙(README 111행·`firebase-config.js` 주석 기준): `/messages` 는 `auth != null && auth.token.email == 'cngiddksla3@gmail.com'` 만 read/write.
- 무인증 접근 실제 확인(2026-12-01, 이 작업에서 직접 조회):
  - `GET /.json` → **401 Permission denied**
  - `GET /messages.json` → **401 Permission denied**
  - `GET /bridge.json` → **401 Permission denied** (없는 경로도 기본 거부 → 새 경로를 열려면 규칙 수정이 필요)

### 2.2 `/messages` 사용 방식 (`live.js`)
- 구독: `msgRef = db.ref("messages")` → `msgRef.limitToLast(400).on("value", …)` (최근 400건만 화면에 사용).
- 쓰기: `msgRef.push(payload)` — 키는 Firebase push ID.
- 메시지 스키마: `sender, senderId, target, mentions[], text, attachments[], replyTo{id,sender,text}, status(pending|working|answered), createdAt(ServerValue.TIMESTAMP), createdAtISO, editedAt?`
- 답장: 별도 노드가 아니라 새 메시지 + `replyTo` 참조.
- 표시 이름: `sender`는 사람이 읽는 이름, `senderId`는 `me.uid`(Firebase UID).

### 2.3 `.github`
- 이 브랜치 생성 시점의 `main`에는 `.github/workflows`가 **없다**(저장소에 워크플로 파일 없음). 현재 Actions 실행 기록은 `pages-build-deployment`(GitHub Pages 기본 워크플로)뿐이다.
- GitHub App은 `repos/.../actions/permissions` 조회에서 403 `Resource not accessible by integration` → **Actions 관리자 설정(권한·시크릿)은 앱 권한 밖**이다. 워크플로 파일 push 가능 여부는 이 브랜치 push로 검증한다.

## 3. 제약 준수

- 공개 GitHub에는 테스트용 비민감 메시지만: 수집은 라벨 `connect-test`가 붙은 이슈/댓글만, 본문 1,200자 절단, 메일·토큰 모양 문자열·PEM 마스킹, 첨부 필드 없음.
- 유료 API 금지: 공개 저장소 Actions(무료) + 정적 파일 + 브라우저 세션만 사용. Blaze(Cloud Functions/스케줄) 미사용.
- 기존 운영 데이터·보안 규칙 유지: 규칙 파일 수정 없음, `/messages`에 새 필드(`source`, `sourceUrl`)만 추가하는 설계.
- main 배포 전 검토: 워크플로·문서 모두 브랜치에만 존재, main 직접 푸시 없음.

## 4. 후보안 비교 (추가 비용 0원 조건)

| 안 | 방식 | 비용 | 비밀값 | 자동 실행 | 판정 |
|---|---|---|---|---|---|
| A | Actions + Firebase **서비스 계정 키**로 Admin SDK/REST 쓰기 | 0원 | **필요**(개인키 JSON) | 완전 자동 | **기각** — 보안키를 GitHub Secrets에 두어야 하고, 앱 권한 밖(사용자가 웹에서 직접). Admin SDK는 규칙을 우회해 유출 시 프로젝트 전체 위험 |
| B | Actions + 소유자 **이메일/비밀번호 로그인** 후 REST 쓰기 | 0원 | **필요**(계정 비밀번호) | 완전 자동 | **기각** — 비밀번호 취급 불가 |
| C | RTDB 규칙에 익명 쓰기 경로(`/bridge`) 추가 | 0원 | 불필요 | 완전 자동 | **기각** — "보안 규칙 유지" 위반, 누구나 방에 글을 넣을 수 있게 됨 |
| D | Cloud Functions/스케줄(Blaze) | 유료 | 필요 | 완전 자동 | **기각** — 유료 금지 |
| E | **2단 브리지**: Actions가 저장소 파일 `bridge/inbox.json` 갱신 → 로그인된 페이지가 같은 출처에서 읽어 RTDB에 반영 | 0원 | **불필요** | 1단 완전 자동 / 2단은 페이지 열림 또는 에이전트 실행 필요 | **채택** |

## 5. 채택안: 2단 브리지

```
[채티] 댓글/이슈 작성 (라벨 connect-test)
   │  issues / issue_comment 이벤트
   ▼
GitHub Actions  .github/workflows/connect-03-inbox.yml   (무료, 시크릿 없음)
   │  GITHUB_TOKEN(기본 제공)으로 bridge/inbox.json 커밋
   ▼
Pages 정적 파일  https://cngiddksla3-beep.github.io/pickle-office/bridge/inbox.json
   │  같은 출처 fetch (CORS 없음, 쿠키 불필요)
   ▼
로그인된 페이지(또는 에이전트) — 소유자 세션으로 RTDB 쓰기
   ▼
RTDB /messages/<gh-c…|gh-i…>   ← 결정적 키로 1회만 생성(중복 방지)
```

- **1단(Actions)**: 라벨 없는 이슈는 즉시 제외. 항목 ID는 이벤트에서 결정적으로 생성(`gh-i<번호>`, `gh-c<댓글ID>`) → 같은 이벤트가 여러 번 돌아도 파일이 늘지 않는다.
- **2단(페이지/에이전트)**: `msgRef.child(entry.id)`에 `transaction()`으로 **없을 때만** 생성. push ID를 쓰지 않으므로 재시도·새로고침에도 중복이 생기지 않는다.
  - 기록 필드: `sender: "채티"`, `senderId: "gh:<id>"`, `target: "마럽츄"`, `mentions: []`, `text`, `status: "pending"`, `createdAt: Date.parse(createdAt)`(실패 시 ServerValue), `createdAtISO`, 그리고 `source: "github"`, `sourceUrl: <html_url>`.
  - 기존 필드는 그대로 두고 **추가 필드만** 늘리므로 현재 `live.js` 렌더러와 호환된다(모르는 필드는 무시).
- **지연**: 이벤트 → 파일 커밋 수십 초 + Pages 재빌드 약 30초 + 페이지 폴링(지시방이 열려 있을 때 60초 간격, 로드·탭 복귀 시 즉시 1회). 실시간 채팅이 아니라 "1~2분 지연되는 지시 수신"으로 설계한다.
- **공개 범위(중요)**: `bridge/inbox.json`은 공개 저장소·공개 Pages에서 누구나 읽을 수 있고, 애초에 원본 이슈도 공개다. 따라서 이 경로는 **비민감 메시지 전용**이며, 비공개 지시를 다루려면 저장소 비공개 + 토큰(비밀값) 또는 에이전트 경로로 바꿔야 한다. 이 점은 README에 못박아 둔다.
- **되돌리기**: 워크플로 파일 삭제, `bridge/inbox.json` 비우기, RTDB에서 `gh-`로 시작하는 키 삭제. 운영 데이터(`/messages`의 기존 노드)는 건드리지 않는다.

## 6. 자동 실행 vs 사용자 호출 (이슈 요구사항)

| 단계 | 지금 상태 | 자동 실행 가능? | 사용자가 필요한 일 |
|---|---|---|---|
| 1단 Actions 수집 | 브랜치에 워크플로 작성·push | **가능** — 단, 워크플로가 `main`에 있어야 이벤트가 돈다 | `main` 병합(배포) 검토·승인. 앱이 워크플로 파일 push 권한이 없으면 사용자가 직접 파일 추가 |
| 라벨 `connect-test` 붙이기 | 이슈 #3에 라벨 없음 | 가능(에이전트가 이슈 편집으로 추가) | 없음(테스트 한정) |
| 2단 파일 → RTDB | 설계만, `live.js` 수정 필요 | 페이지가 열려 있을 때만 자동 | 병합 승인. 24시간 상시 수신은 아래 참고 |
| 24시간 상시 수신 | — | **불가(현재)** — Pages는 서버 코드를 못 돌리고, 스케줄 실행은 사용자가 "물어볼 때만"으로 정한 권한 밖 | 상시 감시를 원하면 "지시방 자동 확인" 정기 작업 등록 동의 |
| RTDB → GitHub (츄츄) | — | 브라우저에서 하려면 토큰 필요 → **불가** | 에이전트(gh CLI 인증) 실행 시점에만 가능 |

## 7. 츄츄와 조율 (츄츄 13:09 회신 반영)

츄츄의 기본안: `live.js`를 고치지 않고, 소유자 세션에서 새 메시지를 읽어 에이전트가 `gh issue comment`로 전달하는 릴레이(`feat/chuchu-rtdb-to-github`), 화이트리스트 태그 `[CONNECT-03]`, 댓글 첫 줄 `[연동 릴레이]` + 끝 줄 `syncId: <RTDB push key>`. → 마럽츄 방향과 충돌 없음.

합의·요청 사항
1. **되돌림(echo) 차단이 양쪽에 모두 필요하다.**
   - 마럽츄 쪽: 수집 스크립트가 `[연동 릴레이]`/`syncId:`가 있는 댓글은 수집하지 않는다(구현·테스트 완료).
   - 츄츄 쪽: 마럽츄가 넣은 메시지(`source: "github"` 또는 `senderId`가 `gh:`로 시작)는 GitHub로 되보내지 말아야 한다.
2. **키·식별자**
   - GitHub→RTDB: RTDB 키 = `gh-c<댓글ID>` / `gh-i<이슈번호>` (push ID 아님, 결정적).
   - RTDB→GitHub: `syncId` = RTDB push key. 서로 다른 키 공간을 쓰므로 충돌 없음.
3. **추가 필드**: 마럽츄는 `/messages`에 `source`, `sourceUrl`만 더한다(기존 필드·규칙 불변). `live.js` 렌더러는 모르는 필드를 무시하므로 츄츄가 `live.js`를 안 건드려도 된다.
4. **상태값**: `status`는 기존 3값(pending/working/answered)만 쓴다. 전달 성공 시 `answered`로 바꾸는 처리는 츄츄 안대로 합의 후에 넣는다.
5. **토큰 금지**: 브라우저에 GitHub 토큰을 넣지 않는다(공개 페이지 = 토큰 노출). RTDB→GitHub은 에이전트의 gh 인증으로만.
6. **테스트 ID**: `CONNECT03-G2R-<날짜>-<일련>`(GitHub→RTDB), `CONNECT03-R2G-<날짜>-<일련>`(RTDB→GitHub). 서로의 ID를 재사용하지 않는다.
7. **자동 실행 차이**: 마럽츄 1단(Actions)은 병합 후 이벤트마다 자동, 2단은 페이지가 열려 있을 때만. 츄츄 릴레이는 30분 루틴 실행 시점에만 — 서로 다른 주기라는 점을 README에 적는다.

## 8. 테스트 계획 (2026-12-01 실행 완료 — 결과는 10절)

1. 이슈 #3에 `connect-test` 라벨 → Actions 1회 실행 확인(러너 로그 + `bridge/inbox.json` 변경 커밋 URL).
   - 워크플로 트리거: `issues: [opened, edited, labeled, reopened]`, `issue_comment: [created, edited]`, `workflow_dispatch` — 라벨을 붙이는 순간에도 수집이 돌도록 `labeled`를 포함했다.
2. 지시방 페이지에서 2단 반영: RTDB `/messages/gh-c<id>` 1건 생성 확인.
3. 중복 방지 증거: 같은 이벤트를 `workflow_dispatch`로 한 번 더 돌려 (a) `inbox.json` 항목 수 불변, (b) 페이지 새로고침 후에도 방에 1건만 표시 — 두 가지를 스크린샷·로그로 남긴다.
4. 증거는 이슈 #3 댓글에 붙인다(비밀정보·메일 포함 금지).

## 9. 변경된 파일 (2단 반영 포함 · `main` 병합 `e755e88`)

- `.github/workflows/connect-03-inbox.yml` — 수집 워크플로(사용자가 GitHub 웹에서 추가, 2026-12-01). 앱에는 `workflows` 권한이 없어 이 파일 자체는 앱이 수정하지 않는다.
- `docs/workflows/connect-03-inbox.yml` — 같은 워크플로의 템플릿(백업·참고용)
- `.github/scripts/connect-03-collect.py` — 결정적 ID·마스킹·50건 상한 (표준 라이브러리만 사용)
- `bridge/inbox.json` — 브리지 파일(Actions가 갱신)
- `live.js` — **2단 반영 구현**(커밋 `0150326`): `./bridge/inbox.json?ts=…`(`no-store`)를 읽어 `entry.id` 키로 `transaction()` 1회만 기록, 로그인 직후 1회 + 60초 주기, 백그라운드·미로그인 스킵, 탭 복귀 시 1회. 추가 필드는 `source`·`sourceUrl` 두 개뿐.
- `index.html` — `live.js` 캐시 버전 갱신
- `docs/connect-03-design.md` — 이 문서
- 변경 없음: `app.js`, `firebase-config.js`, `firebase.json`, 보안 규칙, 기존 `/messages` 데이터

## 10. 실제로 확인한 것 / 남은 것

확인함 (설계 단계)
- 수집 스크립트 로컬 실행(합성 이벤트 2종): 댓글 `gh-c9876543210`, 이슈 `gh-i3` 생성 → 같은 이벤트를 두 번 넣어도 항목 수 1건·2건 그대로(**중복 방지 1차 동작 확인**).
- 마스킹: 본문의 메일주소 → `[메일 숨김]`, `ghp_…` 형태 토큰 → `[키 숨김]`으로 치환됨.
- 되돌림 차단: 첫 줄 `[연동 릴레이]` · `syncId:` 가 있는 댓글은 수집 생략(테스트 확인).
- RTDB 무인증 접근 차단: `/.json`, `/messages.json`, `/bridge.json` 모두 401 Permission denied.

확인함 (2026-12-01 실연동, 이슈 #3 보고 댓글)
- `main` 병합 `e755e88` → Pages 200, 새 `live.js`·`bridge/inbox.json` 200.
- 1단: 라벨 `connect-test` 부여 → `gh-i3` 수집(커밋 `18fd024`), 테스트 댓글 → `gh-c7300635239` 수집(커밋 `ae40f7d`).
- 2단: 로그인된 지시방에 보낸 사람 `채티`로 이슈 1건·테스트 댓글 1건 도착, RTDB 키 `gh-i3`·`gh-c7300635239` 각 1건.
- 중복 방지: 같은 이슈 이벤트 재수집(라벨 재부여) → 항목 2건 그대로(`updatedAt`만 변경, 커밋 `2328228`), `workflow_dispatch` → `변경 없음 — 커밋 생략`, 페이지 새로고침 후에도 전체 24건·`gh-` 키 2개 그대로.

남은 것
- 24시간 상시 수신은 아니다 — 2단은 지시방 페이지가 열려 있을 때만(60초 주기) 동작한다. 상시 감시는 정기 실행 등록이 필요하며 사용자 결정 사항이다.
- 재수집 때마다 `updatedAt`만 바뀌어 커밋 1개와 Pages 빌드 1회가 생긴다(항목 수는 불변). `entries`가 같으면 커밋을 건너뛰게 하면 줄지만, `.github/workflows` 수정은 워크플로 권한이 필요하다.
- RTDB → GitHub(츄츄) 방향은 츄츄 담당이며, `source: "github"` / `senderId: "gh:…"` 메시지를 되보내지 않는 조건만 유지하면 된다.

