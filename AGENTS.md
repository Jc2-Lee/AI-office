# AGENTS.md — AI 오피스 작업 안내 (GPT·Codex·Claude 공용)

이 파일 하나만 읽고 바로 작업할 수 있게 정리했습니다. 더 자세한 설명은 `README.md`, `OFFICE_DATA.md`, `pc-watcher/README.md`, `CLOUDFLARE_SETUP.md` 에 있습니다.

## 0. 한 줄 요약
재찬님 전용 모바일 PWA "디지털노마드 AI 오피스". 빌드 도구 없는 **순수 HTML/CSS/JS** 정적 사이트이며, `main` 에 머지하면 GitHub Pages(https://jc2-lee.github.io/AI-office/)에 그대로 배포됩니다. 채팅·대시보드 데이터는 Firebase Firestore(`jaechans-ai-office`, Spark 무료 요금제)에 있습니다.

## 1. 작업 원칙 (꼭 지킬 것)
1. **화면 문구는 한국어**, 쉬운 말로 씁니다. 사용자는 비개발자입니다.
2. **빌드 단계·npm 의존성을 추가하지 않습니다.** 브라우저에서 바로 도는 바닐라 JS를 유지합니다. 외부 CDN 스크립트는 Firebase SDK(이미 쓰는 것)만 씁니다.
3. 앱 파일(`index.html`·`styles.css`·`app.js`·`data.js`·`firebase-config.js`·`manifest.json`·아이콘·폰트)을 바꾸면 **`sw.js` 의 `CACHE` 버전을 올립니다**(예: `digitalnomad-office-v1.6.7` → `v1.6.8`). 안 올리면 폰에 옛 화면이 남습니다. 새 정적 파일을 추가하면 `ASSETS` 목록에도 넣습니다.
4. 변경 후 **`node --test tests/*.test.mjs`** 가 통과해야 합니다(GitHub Actions `Regression tests` 와 동일). 버그를 고치면 `tests/regression.test.mjs` 에 회귀 테스트를 추가합니다.
5. **비밀값을 커밋하지 않습니다.** OpenAI·Anthropic 키, 공공데이터 키, GitHub 토큰 등은 절대 코드·문서·커밋에 넣지 않습니다. (`firebase-config.js` 의 `apiKey` 는 공개용 웹 키라 예외)
6. **Firestore 읽기 한도(하루 5만 건, 매일 17:00 KST 초기화)를 아낍니다.** 폴링 주기를 줄이거나 한 번에 많이 읽는 변경은 하지 마세요. 2026-11-29 한도 초과로 회의실이 멈춘 적이 있습니다.
7. **`firestore.rules` 와 Firebase 콘솔 설정은 바꾸지 않습니다**(재찬님 확인 필요). 규칙상 메시지는 생성만 되고 수정·삭제는 막혀 있습니다.
8. 사용자에게 보이는 데이터는 **HTML로 실행되지 않게** 이스케이프합니다(`esc()` 류 사용, 관련 테스트 있음).
9. 작은 단위로 커밋하고 PR 설명은 한국어로 "무엇이 바뀌어 사용자가 뭘 느끼는지" 위주로 씁니다.

## 2. 파일 지도
| 파일 | 역할 |
|---|---|
| `index.html` | 앱 셸: 헤더, 상단 6메뉴(맵·회의실·대시보드·캘린더·AI한도·로또), 하단 3탭(봇·대화·메모), 시트/모달 |
| `styles.css` | 디자인 시스템. 라이트/다크, 모바일 390px 기준(360px에서도 가로 스크롤 없어야 함) |
| `app.js` (~2000줄) | 모든 화면 렌더링, 로컬 저장, Firebase 실시간 구독, 멘션, AI 호출(Worker) |
| `data.js` | 멤버·방·대시보드·캘린더·한도·메모 **기본값** (Firestore 값이 없을 때 표시) |
| `firebase-config.js` | Firebase 웹 설정(`window.AI_OFFICE_FIREBASE_CONFIG`) |
| `sw.js` | 서비스 워커(앱 셸 캐시). 같은 도메인의 다른 앱 캐시는 지우지 않음 |
| `manifest.json`, `assets/` | PWA 매니페스트, Pretendard 폰트, 아이콘 |
| `firestore.rules` | 권장 보안 규칙(콘솔에 붙여넣는 용도, 자동 배포 안 됨) |
| `cloudflare-worker.js` | (선택) GPT·Claude API 즉답 중계 Worker. 현재 **미사용** — 실제 답변은 PC 감시기가 함 |
| `pc-watcher/watch.mjs` | **PC 감시기**: 재찬님 PC에서 회의실을 폴링해 구독 CLI(Claude Code·Codex)로 답글을 씀 |
| `pc-watcher/install-windows.ps1` 등 | 감시기 설치/실행 스크립트 |
| `tests/regression.test.mjs` | Node 내장 테스트. `vm` 으로 `data.js`+`app.js` 를 가짜 DOM에서 실행 |
| `.github/workflows/test.yml` | push·PR마다 Node 22로 테스트 실행 |

`app.js` 주요 함수 위치 찾기: `grep -n "^function\|^async function" app.js`
- 채팅: `initMessages` `subscribeRoom` `sendMessage` `renderMessages` `switchRoom` `highlightMentions` `parseMentions`
- AI 호출: `maybeAiReply` `callWorker` `receiveWorkerReply` (`AI_CALL_ALL` 정규식)
- 대시보드류: `subscribeOffice` `applyOffice` `renderDashboard` `renderCalendar` `renderLimits` `writeOfficeField`
- 기타: `renderMap` `renderBots` `renderMemos` `renderLotto` `openSettings` `bindEvents` `init`

## 3. 실행·확인
```bash
python3 -m http.server 8817      # 또는 npx serve
# http://127.0.0.1:8817/index.html          실시간 모드(실제 Firestore — 글 쓰면 진짜 회의실에 올라감!)
# http://127.0.0.1:8817/index.html?local=1  로컬 모드(샘플 대화, 안전한 미리보기)
node --test tests/*.test.mjs     # 회귀 테스트
```
- UI를 확인할 때는 **`?local=1`** 을 쓰세요. 실시간 모드에서 테스트 글을 쓰면 실제 회의실과 감시기 AI가 반응합니다.
- 화면 확인 기준: 390×844, 360px 폭, 라이트/다크 모두, 콘솔 에러 0건.

## 4. 데이터 구조 (Firestore)
```
rooms/{great|command|lounge}/messages/{id}   회의실 메시지 (생성만 가능)
office/{dashboard|limits|channels|calendar}  대시보드 카드 등 (필드 하나 = 카드 하나, 값은 JSON 문자열)
```
메시지 필드: `senderId`(`me`=재찬님, `pickle`·`subphone`·`sub2`·`sub3`=피클들, `claude`·`gpt`·`muse`), `senderName`, `text`(4000자 미만), `mentions`(string[]), `createdAt`(timestamp), `clientCreatedAt`(ms), 선택 `attachmentName`·`attachmentType`, 선택 `relay`(bool, 아래 참고).

`office/*` 갱신 규칙은 `OFFICE_DATA.md` 참고(`updateMask.fieldPaths` 로 자기 필드만 PATCH).

## 5. PC 감시기 (pc-watcher/watch.mjs) — 회의실 AI 답변의 실제 엔진
- 재찬님 PC(Windows)에서 시작프로그램으로 상시 실행. Firestore REST로 `rooms/great/messages` 를 주기적으로 읽음.
- 답할 글을 찾으면 `claude -p --tools ""` 또는 `codex exec --skip-git-repo-check -` 에 프롬프트를 stdin으로 넘기고, 결과를 `senderId: claude|gpt` 로 다시 씀. **API 키가 아니라 구독 로그인**으로 동작.
- **읽기 절약 구조**: 평소엔 최근 `POLL_SIZE`(5)개만 읽고, 답할 글이 있을 때만 60개를 읽음. HTTP 429(한도 초과)면 10분 쉼. `watch.lock` 으로 중복 실행 방지.
- **호출 규칙 (`callTargets`)**:
  - 재찬님(`me`) 글: "클로드"·"@GPT"·"코덱스"·"전원/모두/@all" 등으로 부른 AI가 답함. 아무도 안 불러도 Claude·GPT 둘 다 답함.
  - `relay: true` 글(재찬님 지시를 Claude가 대신 올린 글): 부른 AI만 답함.
  - 피클들(`PICKLE_IDS`): **`@이름`으로 부를 때만** 답함(서로 무한 대화 방지).
  - 그 밖(AI가 쓴 글 등)은 무시.
- 주요 환경변수: `INTERVAL`(초, 기본 60, 최소 15) `ROOMS` `HISTORY`(20) `MSG_CHARS`(4000) `POLL_SIZE`(5) `BOTS`(claude,gpt) `PICKLE_IDS` `CLAUDE_CMD` `CODEX_CMD` `DRY_RUN=1`(쓰기 없이 시험) `REPORT_LIMITS=0`.
- 10분마다 Codex 사용률·Claude 답변 횟수를 `office/limits` 에 보고.
- 감시기 코드를 바꾸면 **`DRY_RUN=1 node pc-watcher/watch.mjs`** 로 먼저 확인하고, 설치된 PC에는 재찬님이 새 파일을 받아 재시작해야 반영됨(PC 위치: `%USERPROFILE%\ai-office-watcher\watch.mjs`).
- 감시기는 앱(app.js)의 호출 인식과 **같은 호출어를 써야** 합니다. 한쪽 호출어를 바꾸면 다른 쪽도 맞추세요(`detectTargets`·`ALL` ↔ `AI_CALL_ALL`·`parseMentions`).

## 6. 배포
- `main` 머지 = 배포 끝. GitHub Pages(legacy, `main` / 루트)가 1~2분 안에 반영.
- 반영이 안 되면: `gh api -X POST repos/Jc2-Lee/AI-office/pages/builds`
- 사용자 폰은 서비스 워커 때문에 `CACHE` 버전을 올려야 새 화면을 받음(원칙 3).

## 7. 알려진 한계·주의
- Firestore 테스트 규칙 **2026-12-26 만료** → 그 전에 재찬님이 콘솔에서 `firestore.rules` 게시 필요(코드로 하지 말 것).
- 이미지 첨부는 실시간 모드에서 파일 이름만 저장(Storage 미연동).
- 메모·로또·봇 프로필은 기기 `localStorage` 저장.
- 감시기 답변은 PC가 켜져 있을 때만, 최대 1주기(약 1분) 지연.
- `cloudflare-worker.js` 즉답 경로는 키가 없어 꺼져 있음. 되살리려면 `CLOUDFLARE_SETUP.md`.

## 8. 작업 요청 받는 법 (재찬님 → GPT)
재찬님이 "OO 고쳐줘"처럼 짧게 말하면:
1. 관련 파일을 이 문서 2절에서 찾고 코드를 읽는다.
2. 고친다 → `sw.js` 버전 올림(앱 파일 변경 시) → `node --test tests/*.test.mjs` 통과 확인.
3. 브랜치에 커밋하고 PR을 연다. PR 본문에 **무엇이 달라졌는지 쉬운 말로 3줄 이내** + 테스트 결과.
4. 모호하면 추측으로 크게 바꾸지 말고, 가장 작은 안전한 변경을 하고 PR에 질문을 남긴다.
