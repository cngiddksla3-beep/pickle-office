# CONNECT-03 설계·검토 노트 (츄츄 담당: RTDB → GitHub)

- 브랜치: `feat/chuchu-rtdb-to-github` (기준: `origin/main` `3d93cfa`)
- 이슈: https://github.com/cngiddksla3-beep/pickle-office/issues/3
- 상대 노트: `docs/connect-03-design.md` (마럽츄 담당, GitHub → RTDB)
- 작성: 2026-12-01 (KST) · **구현·실연동 1건·중복 방지 검증 완료** (결과는 7절)

## 1. 범위

| 방향 | 담당 | 이 브랜치에서 다루는가 |
|---|---|---|
| RTDB `/messages` → GitHub 이슈 댓글 | 츄츄 | **예** |
| GitHub → RTDB (Actions + `live.js` 2단 브리지) | 마럽츄 | 아니오 (에코 차단 조건만 맞춤) |
| 중복 방지 | 공통 | 쪽마다 결정적 ID: G2R `gh-i…`/`gh-c…`, R2G `syncId`(RTDB push key) |
| 권한·보안 검토 | 츄츄 | **예** (4·5절) |

`live.js`·`app.js`·`firebase-config.js`·`firebase.json`·보안 규칙·기존 운영 데이터·`main`은 **수정하지 않는다**. 릴레이는 페이지 코드와 분리된 단독 스크립트(`scripts/relay-rtdb-to-github.py`)라 마럽츄의 GitHub→RTDB 작업과 파일이 겹치지 않는다.

## 2. 구조

```
RTDB /messages/<pushKey>          (소유자 계정만 읽기/쓰기 — 보안 규칙 그대로)
   │  소유자 세션이 읽은 메시지 목록(JSON)을 입력으로 준다
   ▼
scripts/relay-rtdb-to-github.py   필터 6단계 + 중복 방지 2단계
   │  gh issue comment (에이전트의 gh 인증, 브라우저에는 토큰 없음)
   ▼
이슈 #3 댓글   첫 줄 "[연동 릴레이] …" / 끝 줄 "syncId: <pushKey>"
   │
   └─ 마럽츄 수집기(connect-03-collect.py)가 이 댓글을 다시 수집하지 않음 → 에코 없음
```

- 왜 브라우저에서 직접 쏘지 않는가: 공개 페이지에 GitHub 토큰을 넣으면 누구나 읽는다(토큰 노출). 게시는 `gh` 인증이 있는 에이전트 실행 시점에만 한다.
- 왜 RTDB를 직접 읽지 않는가: `/messages` 는 소유자 계정만 읽을 수 있고(규칙 유지), 서비스 계정 키를 만들면 비밀값 관리가 필요해진다(유료 금지·보안 규칙 유지 조건에 어긋남). 무인증 `GET /messages.json` 은 401 이다.

## 3. 입력 형식

```jsonc
// RTDB 내보내기 그대로
{ "-P7juTjrvC20NKEBiM18": { "sender": "추향아", "text": "[CONNECT-03 …]", "attachments": [] } }

// 또는 목록
[ { "id": "-P7juTjrvC20NKEBiM18", "sender": "추향아", "text": "[CONNECT-03 …]" } ]
```

`key`(또는 `id`/`syncId`)가 RTDB push key 로 쓰인다. `createdAtISO` 가 있으면 댓글 첫 줄에 함께 적는다.

## 4. 정책 (판정 순서)

1. **에코(되돌림) 차단** — `source === "github"` 또는 `senderId`가 `gh:` 로 시작하면 제외. 마럽츄가 넣은 메시지가 GitHub 으로 되돌아가지 않는다.
2. **첨부 차단** — `attachments` 가 비어 있지 않으면 제외. 공개 저장소에 파일·이미지를 올리지 않는다.
3. **화이트리스트** — 본문이 `[CONNECT-03]` 또는 `[CONNECT03-` 로 시작할 때만 허용. 개인 지시·잡담은 태그가 없어 전달되지 않는다.
4. **비밀정보 거부** — 메일 주소, `ghp_…`/`github_pat_…`/`AIza…`/`sk-…`/`xox…`/JWT 형태 토큰, PEM 블록, `비밀번호:`/`password=` 표기, 휴대폰 번호가 있으면 **게시하지 않는다**(마스킹해서 보내는 대신 거부 — 공개 게시물은 되돌릴 수 없으므로 기본값을 보수적으로 둔다).
5. **길이 제한** — 1,200자 초과 본문은 거부(긴 사적 대화가 통째로 공개되는 것을 막는다).
6. **중복 방지(2단)**
   - ① 로컬 상태 파일 `bridge/r2g-state.json` — `entries[<syncId>] = {issue, url, postedAt}` 만 저장한다(**메시지 본문은 저장하지 않음**). 이 파일은 `.gitignore` 대상이라 커밋되지 않는다.
   - ② 게시 전 `gh issue view <n> --json comments` 로 **이슈 댓글의 `syncId: <키>` 를 조회** — 상태 파일이 없거나 다른 실행 환경이어도 두 번 게시되지 않는다. 상태 파일이 없어도 동작하므로 이쪽이 실제 안전망이다.
   - 둘 중 하나라도 걸리면 "이미 게시됨(syncId 일치) — 건너뜀"으로 끝나고 댓글 수가 늘지 않는다.

## 5. 권한·보안 검토

| 항목 | 확인한 사실 |
|---|---|
| RTDB 접근 | `/messages` 는 `auth.token.email == 'cngiddksla3@gmail.com'` 만 read/write. 규칙 파일은 이 작업에서 수정하지 않았다. 무인증 `GET /messages.json` → 401 |
| GitHub 토큰 | 브라우저·공개 페이지·댓글 어디에도 넣지 않는다. `gh` 인증은 에이전트 실행 환경에만 있다 |
| 공개 범위 | 이슈 #3과 저장소는 공개다. 따라서 릴레이는 **화이트리스트 태그가 붙은 비민감 테스트 메시지 전용**이며, 비공개 지시를 옮기는 용도로 쓰면 안 된다 |
| 개인정보 | 첨부·메일·전화번호·토큰 패턴은 게시 거부. 상태 파일에는 syncId·댓글 URL·시각만 남는다 |
| 유료 API | 없음. GitHub REST/`gh` 와 Firebase 무료 한도만 사용 |
| 되돌림 | G2R 수집기(`connect-03-collect.py`)는 `[연동 릴레이]`/`syncId:` 댓글을 건너뛰고, 이 릴레이는 `source:"github"`·`gh:` 메시지를 건너뛴다 → 양쪽에서 에코 차단 |

## 6. 자동 실행 vs 사용자 호출

| 단계 | 지금 상태 | 자동? | 사용자가 필요한 일 |
|---|---|---|---|
| 릴레이 코드 | 이 브랜치에 구현 | — | `main` 병합 검토(배포 전 검토 원칙) |
| RTDB 읽기 | 소유자 세션/에이전트가 읽어 JSON 으로 전달 | 에이전트 실행 시 | 없음 |
| GitHub 게시 | `gh issue comment` | **에이전트 실행 시점에만** | 상시 자동 전달을 원하면 정기 실행 등록 동의 |
| 상시(24시간) 감시 | — | 불가 | 정기 작업 등록 여부는 사용자 결정 |
| 기존 메시지 일괄 전달 | 화이트리스트 태그가 붙은 것만 | — | 없다(태그 없는 메시지는 대상 아님) |

`live.js`(브라우저)로 하려면 GitHub 토큰이 필요하므로 **페이지에서는 자동 전달하지 않는다.** 이 점이 마럽츄 방향(1~2분 지연 자동)과 다르다.

## 7. 실행·테스트 결과 (2026-12-01)

### 7.1 단위 테스트 — 15개 전부 통과

```
python3 scripts/test_relay_rtdb_to_github.py
Ran 15 tests … OK
```

포함 항목: 입력 정규화(RTDB 내보내기·목록), 에코 차단(2종), 첨부 차단, 화이트리스트(2개 태그·앞 공백), 비밀정보 거부(메일·토큰·비밀번호·전화번호), 길이 제한, 댓글 포맷(첫 줄/끝 줄), 중복 방지(상태 파일·이슈 댓글), 게시 1회 후 재실행 시 건너뜀, 미리보기에서 게시 안 함, 상태 파일에 본문 미저장.

### 7.2 실연동 1건 — `CONNECT03-R2G-20261201-01`

1. 로그인된 지시방(`https://pickle-office-chuchu.web.app/`)에서 테스트 메시지 1건 전송(13:43 KST). 방 전체 25 → **26건**(정확히 1건 증가).
2. 저장된 RTDB 키 확인: `-P7juTjrvC20NKEBiM18`. 페이지를 완전히 새로고침한 뒤에도 같은 키로 **1건만** 렌더링 → RTDB 실제 저장 확인.
3. 릴레이 실행(미리보기 → 게시): 댓글 https://github.com/cngiddksla3-beep/pickle-office/issues/3#issuecomment-7301034360
   - 첫 줄 `[연동 릴레이] RTDB → GitHub 자동 전달 · 보낸 사람 추향아 · 고유 ID CONNECT03-R2G-20261201-01`
   - 끝 줄 `syncId: -P7juTjrvC20NKEBiM18`

### 7.3 중복 방지 검증 — 같은 메시지로 2회 더 실행

| 실행 | 상태 파일 | 판정 |
|---|---|---|
| 1차 | 없음 | 게시 1건 (위 댓글) |
| 2차 | 있음 | `이미 게시됨(syncId 일치) — 건너뜀` |
| 3차 | 비움(`--state /tmp/…`) | `이미 게시됨(syncId 일치) — 건너뜀` (이슈 댓글 조회만으로 판정) |

이슈 #3 댓글 수: 게시 직후 6개 → 2·3차 실행 후에도 **6개**(증가 없음).

### 7.4 에코 차단 확인

- 단위 테스트: `source: "github"` 메시지와 `senderId: "gh:c7300635239"` 메시지 모두 게시 거부.
- 실제 데이터로도 확인: 당시 방의 GitHub 유래 메시지 4건(`gh-i3`, `gh-c7300635239`, `gh-c7300703149`, `gh-c7301053216`)을 그대로 넣어 실행 → 4건 모두 `SKIP 에코(되돌림) 차단 — GitHub에서 온 메시지`.
- 반대 방향도 확인: 이 릴레이가 게시한 댓글(`7301034360`, 첫 줄 `[연동 릴레이]`)은 마럽츄 수집기가 `bridge/inbox.json` 에 넣지 않았다(같은 시각 수집된 항목은 일반 보고 댓글 `gh-c7301053216` 하나뿐). → 되돌림 고리 없음.

## 8. 파일

- `scripts/relay-rtdb-to-github.py` — 릴레이(필터·중복 방지·게시). 표준 라이브러리만 사용
- `scripts/test_relay_rtdb_to_github.py` — 단위 테스트 15개
- `docs/r2g-state.example.json` — 상태 파일 형식 예시(커밋용, 실제 상태는 `bridge/r2g-state.json` 로컬 전용)
- `docs/connect-03-r2g-design.md` — 이 문서
- `.gitignore` — `bridge/r2g-state.json` 추가
- 변경 없음: `live.js`, `app.js`, `firebase-config.js`, `firebase.json`, 보안 규칙, 기존 `/messages` 데이터, `main`

## 9. 남은 것 / 다음

- 이 브랜치는 **머지 전 검토 대기**다(PR·머지는 사용자·채티 검토 후).
- 상시 자동 전달은 정기 실행 등록(사용자 결정)이 있어야 한다. 지금은 에이전트가 실행될 때만 동작한다.
- 화이트리스트 태그를 운영용으로 넓히려면(예: `[CONNECT-03]` 외 태그) 공개 범위·개인정보 정책을 다시 검토해야 한다. 태그를 넓히지 않는 한 개인 지시는 전달되지 않는다.
