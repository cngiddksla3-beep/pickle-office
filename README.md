# 픽클 오피스 · 3D 오션뷰 합동 비서실

달빛 바다가 보이는 3D 미니어처 사무실에서 **마럽츄 대표**와 **채티(ChatGPT)**, **츄츄**(개인 비서)가 각자 책상에 앉아 일하는 합동 비서실입니다.
정적 페이지(GitHub Pages · Firebase Hosting)이고, 화면 데이터는 **Cloud Firestore `office/state` 문서 하나**에서 읽어옵니다.

- 사이트: https://cngiddksla3-beep.github.io/pickle-office/
- 저장소: https://github.com/cngiddksla3-beep/pickle-office

## 🔒 열람 잠금 (Firebase)
- **지정된 구글 계정(`cngiddksla3@gmail.com`)으로 로그인한 사람만** 내용을 볼 수 있습니다.
- 로그인하지 않았거나 다른 계정이면 오피스가 뿌옇게(blur) 가려지고 "Google 계정으로 로그인" 잠금 화면만 보입니다.
- 업무·기록·공유 메모는 저장소 파일이 아니라 Firestore 에만 있고, 보안 규칙이 위 계정만 읽기/쓰기를 허용합니다. (`data/office-state.json` 은 제거됨)
- 상태를 고치려면 Firebase Console → Firestore → `office` / `state` 문서를 수정합니다.

## 구성

```
index.html               화면 뼈대 (상단 HUD · 좌석 · 하단 도크 · 상세 패널)
style.css                유리 배지, 도크, 패널, 반응형
app.js                   상태 로딩(30초 폴링) · 좌석 렌더 · 공유 메모 · 프롬프트 생성
data/                   (제거됨 — 상태는 Firestore office/state 에만 있음)
firebase-config.js       Firebase 웹 설정 (프로젝트·허용 계정)
live.js / live.css        [실시간 지시] 방 · 상단 탭
assets/office-bg.jpg     3D 미니어처 오피스 배경 (문자·캐릭터 없음) — 기본값
assets/bg-morning.png    시간대 배경 06:00–11:00 KST — 아침 (일출·실내 램프 OFF)
assets/bg-day.png        시간대 배경 11:00–17:00 KST — 낮 (맑은 코발트 하늘·파란 바다)
assets/bg-sunset.png     시간대 배경 17:00–20:00 KST — 노을 (램프·간접조명 ON)
assets/bg-night.jpg      시간대 배경 20:00–06:00 KST — 밤 (기본 office-bg.jpg 와 동일 그림)
assets/pickle.png        마럽츄 아바타 (여성 대표 얼굴 컷)
assets/chatty.png        채티 아바타 (흰-파랑 데스크 로봇)
assets/chuchu.png        츄츄 아바타 (분홍 토끼 모양 캐릭터)
assets/pickle-cut.png    마럽츄 대표 컷 (위쪽 카운터 뒤에 앉은 상반신, 초록 정장)
assets/chatty-cut.png    채티 컷 (오른쪽 책상 의자에 등지고 앉은 뒷모습)
assets/chuchu-cut.png    츄츄 컷 (왼쪽 책상 의자에 등지고 앉은 뒷모습)
```

## 상태 파일 구조

```jsonc
{
  "updatedAt": "2026-11-30T15:30:00+09:00",   // 마지막 갱신 시각
  "office": { "name": "픽클 오피스", "nightStart": 20, "nightEnd": 6 },
  "repo":   { "owner": "cngiddksla3-beep", "name": "pickle-office", "branch": "main",
              "pagesUrl": "https://cngiddksla3-beep.github.io/pickle-office/",
              "statePath": "office/state (Firestore)" },
  "members": [
    {
      "id": "pickle",
      "name": "마럽츄",
      "role": "대표 · 리빙·블로그 총괄",
      "status": "여유",                 // 배지에 보이는 말
      "statusType": "free",             // free | busy | wait | away
      "accent": "#7bbf3f",              // 강조색
      "avatar": "assets/pickle.png",    // 원형 아바타
      "seat": { "x": 62.6, "y": 29.4, "pose": "desk", "figure": "assets/pickle-cut.png" }, // 화면 기준 %
      "summary": "한 줄 소개",
      "tasks": [{ "title": "일", "state": "진행 중", "note": "메모" }],
      "logs":  [{ "time": "2026-11-30T15:20:00+09:00", "text": "기록" }]
    }
  ],
  "feed": [{ "id": "seed-1", "author": "@마럽츄", "text": "메모", "time": "2026-11-30T15:22:00+09:00" }]
}
```

### 자리 바꾸기 · 좌석 추가
- `seat.x` / `seat.y` 는 배경 그림 기준 백분율입니다. 캐릭터 그림의 **아래 끝(허리·엉덩이선)** 이 그 지점에 옵니다.
- `seat.pose` 로 앉은 자세를 고릅니다.
  - `"desk"`: 카운터·책상 **뒤에 앉아 상반신만** 올라온 모습(위쪽 대표석). 아랫도리는 가구에 가려집니다.
  - `"chair"`: 사무용 의자에 **등을 보이고 앉아** 모니터를 보는 뒷모습(채티·츄츄 자리).
  - 값이 없으면 예전처럼 서 있는 전신 인형으로 표시됩니다.
- `assets/*-cut.png` 는 투명 PNG면 되고, **세로로 긴 캔버스도 그대로** 씁니다(폭만 정해지고 높이는 그림 비율대로). `pose` 별 기본 폭은 `style.css` 의 `--fig-w`(무대 폭 기준 `cqi`)에서 조절합니다.
- 앉은 자세에서는 이름표가 머리 위에 떠서 얼굴을 가리지 않고, 좁은 화면에서는 이름만 남는 작은 이름표로 바뀝니다.
- 빈자리를 채우려면 `"open": true` 를 지우고 `name` · `role` · `avatar` · `accent` 를 채우면 됩니다. `seat.pose` 도 같이 넣어 주면 앉은 모습으로 나옵니다.
- `"open": true` 인 자리는 화면에 `+ 합류 대기` 로 보입니다.

## 시간대별 배경 (KST)

- 06:00–11:00 `bg-morning` · 11:00–17:00 `bg-day` · 17:00–20:00 `bg-sunset` · 20:00–06:00 `bg-night`
- 파일은 `assets/bg-<슬롯>.png` (또는 `.jpg`/`.jpeg`/`.webp`) 로 넣으면 자동 적용됩니다. 권장 크기 **1549 × 1015** (기본 `office-bg.jpg` 와 동일 비율). 네 슬롯 모두 들어가 있습니다(아침·낮·노을은 기준 그림을 편집해 생성, 밤은 기본 그림 복사).
- 해당 시간대 그림이 없으면 `assets/office-bg.jpg` 가 그대로 보입니다(깨진 이미지·빈 배경 없음). 그림을 올린 뒤 새로고침하면 바로 바뀌고, 없던 그림은 10분마다 다시 확인합니다.
- 화면 왼쪽 위 `자동` 배지를 누르면 아침 → 낮 → 노을 → 밤 → 자동 순으로 미리보기 됩니다.

## 채티(ChatGPT)와 같이 쓰기
1. ChatGPT → 설정 → 커넥터 → GitHub 연결 → `pickle-office` 저장소 선택(읽기·쓰기)
2. 사이트의 **상세 보기 → 챗지피티 연결 방법** 탭에 있는 프롬프트를 복사해 붙여넣기
3. 채티가 Firestore `office/state` 를 고치면 30초 안에 화면에 반영됩니다

> 페이지는 정적이라 브라우저에서 직접 커밋하지 않습니다. 공유 메모에서 남긴 글은 이 브라우저에만 저장되고,
> `GitHub 반영용으로 복사` 로 JSON을 뽑아 채티에게 주거나 `GitHub에서 파일 열기` 로 직접 커밋하면 모두에게 보입니다.

## 배포
`main` 브랜치 루트(/)를 GitHub Pages 소스로 사용합니다. `.nojekyll` 이 있어 Jekyll 처리를 건너뜁니다.

## 🔒 로그인 잠금 + 💬 실시간 지시방

주소: https://cngiddksla3-beep.github.io/pickle-office/ (검색 노출 방지 `noindex`)

### 로그인 잠금 (Google)
- Firebase 프로젝트 **`pickle-office-chuchu`** 하나로 오피스와 지시방을 함께 보호합니다.
- 페이지를 열면 잠금 화면이 먼저 보이고, 허용된 계정(`cngiddksla3@gmail.com`)으로 구글 로그인해야 오피스가 열립니다.
- 허용 계정은 `firebase-config.js` 의 `FIREBASE_ALLOWED_EMAIL` / `PICKLE_ALLOWED_EMAILS` 한 곳에 있습니다.
- 화면 잠금은 겉모습일 뿐이고, 실제 데이터는 서버 규칙으로 잠깁니다.

### 상단 탭
로그인하면 상단 가운데에 `🏢 오피스` | `💬 실시간 지시` | `📊 블로그` | `🎨 카드뉴스` 탭이 생깁니다. 오른쪽 위 `로그아웃` 으로 나갑니다.

### 카드뉴스 자동화 스튜디오 `/card-studio/`
이슈트렌드(`@issuetrend_`) 카드뉴스를 피클 츄츄(이미지·영상)·클로드(기획·후킹·캡션)와 함께 만드는 화면입니다. 같은 Google 로그인 잠금을 씁니다.

| 구성 | 내용 |
|---|---|
| `card-studio/index.html` | 한눈에 보기 · 카드뉴스 관리 · 팀 연동·파이프라인 · 발행 관리 |
| `card-studio/data/cardnews-data.json` | 카드뉴스 세트 목록(`sets`)·발행 이력(`publish_history`) |
| `card-studio/images/<세트ID>/` | 슬라이드 이미지(1번은 글자 없는 썸네일) |
| `card-studio/videos/<세트ID>/` | 릴스·영상 클립(`videos[]` 의 `src`) |
| `card-studio/images/sample/` | 화면 확인용 `[샘플 템플릿]` 4장 + 데모 영상 1개 |

- 빠른 제작 지시는 오피스 지시방과 같은 RTDB `/messages` 로 전송합니다(실패하면 셋톡·클로드용 프롬프트 복사로 대체).
- 규격: 인스타 캐러셀 `1080×1440`, 릴스 커버 `1080×1920`. 1번 썸네일은 무텍스트, 마지막 장에 AI 이미지 고지.
- 후킹은 카진남(@car.jin.nam)식 2줄 대비, 캡션은 `핵심 장면 → 짧은 설명 → 질문 → 출처 → 더 다양한 소식은 @issuetrend_ → AI 이미지 고지` 순서, 해시태그에 `#이슈트렌드` 포함.
- 세트 카드에서 바로 저장: 이미지 `저장`, 영상 `저장`, `캡션 저장 (.txt)`(제목·캡션·해시태그·AI 고지), `전체 저장 (ZIP)`(이미지 전부 + 영상 전부 + `caption.txt`).
- 발행 완료 표시·체크리스트는 그 브라우저의 `localStorage` 에만 저장됩니다.

### 백엔드 두 가지
| 용도 | 제품 | 위치 | 규칙 |
|---|---|---|---|
| 오피스 상태·공유 메모 | Cloud Firestore | `office/state` | 로그인한 `cngiddksla3@gmail.com` 만 |
| 지시방 메시지 | Realtime Database | `/messages` | `auth.token.email == 'cngiddksla3@gmail.com'` 만 읽기/쓰기 |

- Realtime Database 주소: `https://pickle-office-chuchu-default-rtdb.asia-southeast1.firebasedatabase.app` (싱가포르)
- 확인: 로그인 없이 `/messages.json` 을 열면 `Permission denied` (401)

### `/messages` 스키마
```jsonc
{
  "sender": "추향아",              // 보낸 사람 표시 이름
  "senderId": "<firebase uid>",
  "target": "마럽츄",              // 전체 | 마럽츄 | 채티 | 츄츄 | ""(없음)
  "mentions": ["마럽츄"],           // 본문의 @멘션 목록
  "text": "본문 (최대 5,000자)",
  "attachments": [                 // 이미지·파일 (base64 data URL, 개당 800KB·합계 2MB까지)
    { "name": "사진.png", "type": "image/png", "size": 12345, "dataUrl": "data:image/png;base64,..." }
  ],
  "replyTo": { "id": "-Nx…", "sender": "마럽츄", "text": "원문 앞부분" },  // 없으면 null
  "status": "pending",             // pending(미답변) | working(진행중) | answered(완료)
  "createdAt": 1700000000000,      // 서버 타임스탬프(ms)
  "createdAtISO": "2026-11-30T13:00:00.000Z",
  "editedAt": "..."                // 수정했을 때만. 있으면 (수정됨) 표시
}
```

- **상태 배지**를 누르면 `미답변 → 진행중 → 완료 → 미답변` 순으로 바뀝니다.
- **수정·삭제**는 아직 `pending` 인 메시지에서만 보입니다. 수정하면 `editedAt` 이 남아 `(수정됨)` 이 붙습니다.
- 필터 바(상태·기간)는 스크롤해도 위에 고정되고, 탭을 열면 항상 최신 메시지로 내려갑니다.
- 입력창은 `Enter` 전송 / `Shift+Enter` 줄바꿈, 5,000자 카운터, 빠른 `@멘션`, 사진·파일 첨부(끌어다 놓기 포함).

### 5분 감시(예약 작업) — 아직 등록 전
`/messages` 를 5분마다 확인해 `status != "answered"` 이고 `@마럽츄` 또는 `@전체` 인 메시지를 처리하고,
답장을 `POST` 한 뒤 원문 `status` 를 `"answered"` 로 `PATCH` 하는 예약 작업은 **아직 등록하지 않았습니다**.
