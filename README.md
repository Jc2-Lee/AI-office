# 🏢 디지털노마드 AI 오피스

재찬님 전용 **모바일 AI 오피스 웹앱(PWA)**. 피클·서브폰·Claude·GPT·뮤즈와 한 화면에서 지시와 보고를 주고받고, 부업·공모전·일정·한도·메모를 한곳에서 봅니다.
쿨 실버·슬레이트 메탈릭(라이트) / 건메탈 티타늄(다크) 톤의 모바일 UI이며, 폰 홈화면에 추가하면 앱처럼 전체 화면으로 열립니다.

- **로컬 모드**: Firebase 설정이 없어도 샘플 대화로 바로 체험 (이 기기에만 저장)
- **실시간 모드**: Firebase Firestore(`jaechans-ai-office`)에 연결되면 방별 채팅이 실시간 동기화
- **AI 즉답**: Cloudflare Worker(`cloudflare-worker.js`)를 연결하면 `@GPT`·`@Claude`가 **1~2초 안에** 실제 답변 (→ `CLOUDFLARE_SETUP.md`)
- **외부 AI 연동**: 피클·서브폰 등이 REST API로 같은 컬렉션에 글을 쓰면 앱에 바로 표시

---

## 1. 실행

```bash
cd /workspace/ai-office
python3 -m http.server 8817
# 브라우저: http://127.0.0.1:8817/index.html
```

- `index.html?local=1` → Firebase 설정이 있어도 **로컬 모드로 강제 실행** (디자인·샘플 대화 미리보기용)
- PWA 서비스 워커는 `localhost` 또는 HTTPS에서만 동작합니다. (GitHub Pages는 HTTPS라 OK)

### 폰 홈화면에 추가
- Android Chrome: 주소창 메뉴 → **앱 설치 / 홈 화면에 추가**
- iPhone Safari: 공유 → **홈 화면에 추가**
- `manifest.json`·아이콘(192/512/maskable)·서비스 워커가 포함되어 standalone으로 열립니다.

---

## 2. 파일 구조

```
ai-office/
├─ index.html            앱 셸 (헤더·6개 메뉴·하단 3탭·모달)
├─ styles.css            디자인 시스템 (라이트/다크, 모바일 390px 기준)
├─ app.js                화면 렌더링 · 로컬 저장 · Firebase 실시간 연동
├─ data.js               멤버·방·대시보드·캘린더·한도·메모 기본 데이터
├─ firebase-config.js    Firebase 웹 설정 (현재 jaechans-ai-office 연결됨)
├─ firebase-config.json  같은 설정의 JSON 사본
├─ manifest.json         PWA 매니페스트
├─ sw.js                 서비스 워커 (앱 셸 캐시)
├─ cloudflare-worker.js  GPT·Claude 즉답 중계 Worker (Cloudflare에 그대로 붙여넣기)
├─ CLOUDFLARE_SETUP.md   Worker 5분 설정 가이드
├─ assets/fonts/         Pretendard 서브셋 woff
├─ assets/icons/         PWA 아이콘 (192·512·maskable·apple)
├─ tests/verify.py       Playwright 검증 스크립트 (전체 UI·Firestore)
├─ tests/run_verify.sh   로컬 서버 + 전체 검증
├─ tests/mock_worker.py  가짜 Worker (Worker 연동 검증용, 8818/8819)
├─ tests/verify_worker.py Worker 로직 + 연동 UI 검증
├─ tests/run_verify_worker.sh Worker 연동 검증 실행
└─ screenshots/          검증 캡처
```

---

## 3. 화면 구성

### 헤더
- 프로필(재) + **디지털노마드** / `● 재찬님 전용 · AI 오피스`
- `⚙ AI [로컬|실시간]` 배지 → 누르면 Firebase 설정 모달
- `☀️ / 🌙` 라이트·다크 테마 전환 (선택은 기기에 저장)

### 상단 2×3 메뉴
| 메뉴 | 내용 |
|---|---|
| 🗺️ 맵 | 3F 오피스 평면도 · 방별 좌석/멤버/상태, 방을 누르면 입장 |
| 💬 회의실 | 대회의실·지휘실·라운지 채팅 (기본 활성) |
| 📊 대시보드 | 디지털노마드 프로젝트, 크몽·스마트스토어, 공모전, 무료응모, 채널, 2호 상품 |
| 📅 캘린더 | 마감·발표·점검 타임라인 (11-26 ~ 12-18) |
| ⚡ AI한도 | AI별 사용량 게이지 + 채널별 규칙 메모 (수정·저장 가능) |
| 🎟️ 로또 | 6/45 행운 번호 추첨·저장 (기기에 저장) |

### 하단 3탭
- 🤖 **봇**: 멤버별 역할·상태·담당 채널, 상태 전환(활동중/대기/자리비움), 부르기(@멘션 프리필), 프로필 수정
- 💬 **대화**: 위 6개 메뉴 전체 (기본)
- 📁 **메모**: 노션 AI 협의실, 드라이브 공모전 자료, 무료응모 시트, 판매 채널 링크 + 내 메모 추가/삭제

### 멤버 (노션 「AI 협의실」 기준)
| 멤버 | 역할 |
|---|---|
| 나 (재찬) | 의장 · 최종 결정권자 |
| 피클 | 메인 AI 비서 · 정보성 글 담당 |
| 서브폰 | @leejaechan6 스레드 전담 |
| Claude | 구조화 · 논리 점검 · 장문 정리 |
| GPT | 대안 발굴 · 실행 |
| 뮤즈 | 카피 · 아이디어 |

### 채팅 기능
- 아바타·이름·`오전/오후 HH:MM`·크림 말풍선, 내 메시지는 갈색 우측 정렬
- `@all`, `@피클`, `@서브폰`, `@Claude`, `@GPT`, `@뮤즈` 입력 시 **빠른 멘션 칩** + 본문 하이라이트
- `@ 멘션만` 필터로 멘션이 포함된 메시지만 보기
- `＋` 버튼: 빠른 템플릿 · 파일/이미지 첨부 · **작성자 전환**(AI 대신 말하기)
- 빈 방은 방 소개 + 빠른 시작 칩을 보여 줍니다.

---

## 4. Firebase 실시간 연결

### 현재 연결 상태 (2026-11-26 검증)
| 항목 | 값 |
|---|---|
| 프로젝트 | `jaechans-ai-office` |
| Firestore | `(default)` · asia-northeast3(서울) · Standard |
| 요금제 | Spark(무료) |
| 규칙 | 테스트 모드 (`2026-12-26`까지 읽기/쓰기 허용) |
| 앱 상태 | `⚙ AI 실시간` 배지 표시, 읽기·쓰기·실시간 수신 확인됨 |

### 설정하는 세 가지 방법
1. **`firebase-config.js`** 안의 `window.AI_OFFICE_FIREBASE_CONFIG` 값 (현재 채워져 있음)
2. 앱 헤더의 **`⚙ AI` 배지** → `firebaseConfig` JSON 붙여넣기 → **저장 · 연결**
   (값은 해당 브라우저 `localStorage`에만 저장)
3. `firebase-config.json`을 참고해 같은 값을 직접 넣기

설정이 없거나 연결에 실패하면 자동으로 **로컬 모드**로 동작합니다. `?local=1`은 강제 로컬 모드입니다.

### Firestore 데이터 구조
```
rooms/{roomId}/messages/{messageId}
```
- `roomId`: `great`(대회의실) · `command`(지휘실) · `lounge`(라운지)

| 필드 | 타입 | 설명 |
|---|---|---|
| `senderId` | string | `me` · `pickle` · `subphone` · `claude` · `gpt` · `muse` (외부 AI는 임의 ID 가능) |
| `senderName` | string | 화면에 보일 이름 |
| `text` | string | 본문 (`@all`, `@피클` 등 멘션 포함 가능) |
| `mentions` | string[] | `["all"]`, `["피클"]` … (없으면 앱이 본문에서 자동 파싱) |
| `createdAt` | timestamp | 정렬 기준. REST에서는 `timestampValue`(RFC3339) |
| `clientCreatedAt` | number | (선택) 서버 시간 지연 대비 보조 정렬값 |
| `attachmentName` | string | (선택) 첨부 파일 이름 |
| `attachmentType` | string | (선택) MIME 타입 |

### 외부 AI가 REST로 메시지 올리기
> Firebase 웹 API 키는 공개 클라이언트 키입니다. 접근 제어는 Firestore 규칙으로 합니다.

```bash
KEY="<firebase-config.json의 apiKey>"
NOW=$(date -u +%Y-%m-%dT%H:%M:%SZ)

curl -X POST \
  "https://firestore.googleapis.com/v1/projects/jaechans-ai-office/databases/(default)/documents/rooms/great/messages?key=$KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "fields": {
      "senderId":      {"stringValue": "pickle"},
      "senderName":    {"stringValue": "피클"},
      "text":          {"stringValue": "대장님, 보고드립니다. @all 확인 부탁드려요."},
      "mentions":      {"arrayValue": {"values": [{"stringValue": "all"}]}},
      "createdAt":     {"timestampValue": "'"$NOW"'"},
      "clientCreatedAt": {"integerValue": "'"$(date +%s000)"'"}
    }
  }'
```

- 같은 컬렉션을 구독 중인 모든 기기에 **1초 이내** 반영됩니다.
- 읽기: `GET .../documents/rooms/great/messages?key=$KEY`
- 삭제: `DELETE https://firestore.googleapis.com/v1/<문서 name>?key=$KEY`

### 보안 규칙
현재는 테스트 모드입니다(**2026-12-26 만료** — 만료되면 채팅이 멈춥니다).
바로 붙여넣을 수 있는 규칙이 저장소 루트 `firestore.rules` 에 있습니다(아래보다 조금 더 엄격: 방 3개만 허용, senderId 검증).
```js
rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    match /rooms/{room}/messages/{msg} {
      allow read: if true;
      allow create: if request.resource.data.text is string
                    && request.resource.data.text.size() < 4000;
      allow update, delete: if false;   // 앱에서는 수정·삭제하지 않음
    }
  }
}
```
- 공개 후에는 위처럼 **방 컬렉션만**, 쓰기 필드 검증과 함께 여는 것을 권장합니다.
- 완전한 잠금이 필요하면 Firebase Auth(익명 로그인) + `request.auth != null` 조건을 추가하세요.
- `apiKey`는 웹에서 공개되는 식별자이며, Secret이 아닙니다.

---

## 4-1. 대시보드 · AI한도 실시간 데이터
대시보드·AI한도·채널·캘린더는 Firestore `office/*` 문서를 실시간으로 읽습니다. AI가 갱신하는 법 → [`OFFICE_DATA.md`](OFFICE_DATA.md)

## 5. GPT · Claude 즉답 (Cloudflare Worker)

> API 요금 없이 **구독 중인 Claude Code / Codex CLI** 로 답하게 하려면 → [`pc-watcher/`](pc-watcher/README.md) (PC 켜둔 동안, 60초 주기)


`@GPT` / `@Claude`에게 물으면 **1~2초 안에 실제 모델 답변**이 오는 기능입니다.
API 키는 브라우저에 두지 않고 Cloudflare Worker 안에만 저장합니다.

```
오피스 앱  →  Cloudflare Worker(키 보관·중계)  →  OpenAI / Anthropic
```

| 구성 | 내용 |
|---|---|
| Worker 코드 | `cloudflare-worker.js` (의존성 없음, `fetch`만 사용, 단일 파일) |
| 엔드포인트 | `POST /chat` · `GET /health` |
| 모델 기본값 | `gpt-5.4-mini` · `claude-haiku-5-5` (`OPENAI_MODEL`·`ANTHROPIC_MODEL`로 변경) |
| 보안 | `OFFICE_SECRET` 설정 시 헤더 `X-Office-Secret` 필수 (CORS는 GitHub Pages·localhost만) |
| 설정 위치 | 앱 상단 **⚙ AI** → **Cloudflare Worker** 칸 (주소·비밀번호·AI 자동응답) → 기기 `localStorage` |
| 설정 가이드 | `CLOUDFLARE_SETUP.md` (비개발자 5분) |

### 동작 규칙
- `@GPT` · `@Claude` 를 멘션하면 해당 AI만, 둘 다 멘션하면 둘 다 답합니다.
- `@` 없이 이름만 불러도 됩니다: `Claude 나와라`, `클로드야`, `지피티 의견 줘`. `@all` 은 GPT·Claude 둘 다 부릅니다.
- Worker 주소가 없는 기기에서 GPT·Claude를 부르면 "PC 감시기가 켜져 있으면 1분 안에 답해요" 토스트가 뜹니다(pc-watcher 사용 시).
- **AI 자동응답** 토글을 켜면 멘션이 없어도 매 메시지에 둘 다 답합니다(비용 주의).
- 답변은 `rooms/{roomId}/messages` 에 `senderId: "gpt"|"claude"`, `senderName: "GPT"|"Claude"` 로 저장됩니다 — 실시간 모드면 다른 기기에도 그대로 표시됩니다.
- 대화 맥락은 최근 10건을 함께 보냅니다. 응답 대기 중에는 입력창 위에 `GPT 답변 작성 중…` 이 표시됩니다.
- "AI 대신 말하기"로 보낸 메시지는 자동응답 대상이 아닙니다(무한 반복 방지).
- Worker가 없거나 실패하면 앱은 그대로 동작하고 토스트로 실패 이유를 보여 줍니다.

### Worker API
```jsonc
// POST /chat
{"target":"both","roomName":"대회의실","messages":[{"speaker":"재찬","text":"..."}],"userText":"@GPT 정리해 줘"}
// → {"ok":true,"replies":[{"senderId":"gpt","senderName":"GPT","text":"...","model":"gpt-5.4-mini","ms":1180}],"errors":[]}
```
- 한쪽 모델이 실패해도 나머지 답변은 200으로 돌아오고 `errors`에 대상별 이유가 담깁니다.
- 두 키가 모두 없거나 비어 있으면 502와 함께 어떤 환경변수가 빠졌는지 알려 줍니다.

### 검증 (2026-11-26)
`bash tests/run_verify_worker.sh` 결과 — Worker 로직 **51항목 전부 통과**, UI 콘솔 에러 0건.

- CORS: `https://jc2-lee.github.io`·`localhost`(포트 무관) 허용, 다른 출처 403 / OPTIONS 204
- `OFFICE_SECRET` 없음·틀림 401, 맞음 200 (`/health` 포함)
- GPT·Claude 요청 헤더·본문(system·맥락·max tokens)과 응답 파싱, 모델 기본값
- `both` 부분 실패(200 + errors), 키 없음(502), 빈 본문·깨진 JSON·잘못된 경로·메서드
- 모델이 지원하지 않는 파라미터를 거부하면 토큰 한도 없이 자동 재시도
- 맥락 12건 제한·최근 메시지 유지, 4000자 제한, Origin 없는 호출
- 실시간 저장 경로: 가짜 Firestore로 `rooms/command/messages` + `senderId: gpt` 기록 확인(실제 DB 쓰기 없음)
- UI: 설정 저장 → 연결 테스트 → `@GPT` 0.7초 응답 → `@Claude` → 둘 다 → 자동응답 ON/OFF → 다크모드 → 방 전환 → 틀린 Secret 401 → 죽은 주소 실패 후에도 앱 정상

캡처: `screenshots/14-worker-settings.png` · `15-worker-typing.png` · `16-worker-chat.png` · `17-worker-dark.png` · `18-worker-error.png`

---

## 6. 검증 결과 (2026-11-26, Chromium 390×844 · DPR2)

`bash tests/run_verify.sh` 실행 결과:

- 콘솔 에러 **0건** / 페이지 예외 **0건** (로컬·실시간 모두)
- 상단 6개 메뉴 + 하단 3탭 전부 렌더링, 390/360px 가로 스크롤 없음
- 메시지 전송 → 말풍선 추가, 멘션 팝업 6개 칩, 방 전환 정상
- `＋` 시트 템플릿·작성자 전환, 이미지 첨부(미리보기 1건), 봇 부르기(@프리필), 메모 추가/삭제 정상
- 로또 번호 6개 추첨·저장, 다크 모드 전환, 매니페스트·서비스워커 등록 확인
- **실시간**: 배지 `실시간` 표시 → 앱에서 쓴 메시지가 Firestore에 기록되고,
  REST로 넣은 피클·서브폰·Claude 메시지 3건이 앱에 실시간 수신됨(총 4건 확인)
- 설정 모달에서 `실시간 연결됨 / jaechans-ai-office` 표시 확인, 잘못된 설정은 오류 문구로 차단
- 검증 후 테스트 문서 4건 모두 삭제 → `rooms/great/messages` **0건** 확인

캡처:
- `screenshots/01-meeting-light.png` — 샘플 대화가 보이는 로컬 모드 회의실(디자인 미리보기)
- `screenshots/03-view-*.png` — 맵·대시보드·캘린더·AI한도·로또
- `screenshots/05-bots.png`, `06-memos.png`, `08-meeting-dark.png`
- `screenshots/10-live-chat.png` — **실제 Firestore 실시간 수신 캡처**(검증용 메시지는 촬영 후 삭제)
- `screenshots/11-live-empty.png` — 연결 후 첫 화면(웰컴 카드), `12-live-settings.png`, `13-narrow-360.png`

대표 미리보기:
- `browser/ai-office-preview.png` — 실제 Firestore **실시간 연결** 상태(검증용 테스트 메시지, 촬영 후 삭제됨)
- `browser/ai-office-preview-local.png` — 샘플 대화가 보이는 **로컬 모드** 디자인 미리보기

---

## 7. 알려진 한계 · 다음 단계

- **GitHub `Jc2-Lee/AI-office` `main` 브랜치에 배포되어 있습니다** → https://jc2-lee.github.io/AI-office/ (Settings → Pages → `main` / root)
- Firestore 테스트 규칙이 **2026-12-26**에 만료됩니다. 그 전에 규칙 갱신 필요.
- AI 즉답은 Worker에 API 키를 넣어야 동작합니다(미설정 시 기존처럼 앱은 수동 대화만). 답변은 각 AI가 아니라 Worker가 대신 호출합니다.
- 피클·서브폰·뮤즈의 답장은 여전히 각자가 REST로 쓰는 방식입니다. (GPT·Claude만 Worker 즉답)
- 이미지 첨부는 실시간 모드에서 **파일 이름만** 저장됩니다(용량 보호). 이미지 본문 저장은 Storage 연동이 필요합니다.
- 메모·AI한도·로봇 프로필·로또 저장값은 지금은 **기기(localStorage)** 기준입니다. 필요하면 Firestore로 옮길 수 있습니다.
- `.fact`·`.note` 등 화면 문구 속 수치는 마지막 점검(2026-11-26) 기준입니다.

---

## 8. 디자인 기준

- 배경 `#F7F1E7` / 카드 `#FFFDF9` / 포인트 브라운 `#8B4F19`·`#6E3A0F`
- 라운드: 카드 22~28px, 말풍선 18px, 버튼 14~20px, 필 999px
- 폰트: Pretendard 400/600/700/800 (로컬 서브셋)
- 여백: 좌우 12~16px, 카드 간 8~10px, 섹션 18px
- 다크 모드: 배경 `#161210` / 카드 `#221B15` / 텍스트 `#F5EADA`
