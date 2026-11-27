# ☁️ Cloudflare Worker 연결 가이드 — GPT · Claude 즉답(1~2초)

「디지털노마드 AI 오피스」에서 `@GPT` / `@Claude`에게 물으면 **1~2초 안에 답이 오도록** 만드는 설정입니다.
비개발자 기준 **5분**, 복잡한 프로그램 설치 없이 브라우저만으로 끝납니다.

> **왜 Worker를 쓰나요?**
> API 키를 웹앱(브라우저)에 넣으면 누구나 볼 수 있습니다. Worker는 키를 **Cloudflare 안에만** 보관하고,
> 오피스 앱은 Worker에게만 물어봅니다. 무료 플랜으로 하루 10만 번까지 충분합니다.
>
> `오피스 앱  →  Cloudflare Worker(키 보관)  →  OpenAI / Anthropic`

---

## 0. 준비물 (3가지)

| 준비물 | 어디서 | 비용 |
|---|---|---|
| Cloudflare 계정 | https://dash.cloudflare.com/sign-up | 무료 |
| OpenAI API 키 (`sk-...`) | https://platform.openai.com/api-keys | 종량 과금(최소 $5 충전) |
| Anthropic(Claude) API 키 (`sk-ant-...`) | https://console.anthropic.com/settings/keys | 종량 과금(최소 $5 충전) |

- **ChatGPT Plus · Claude Pro 구독과 API 크레딧은 별개입니다.** 구독을 쓰고 있어도 API는 따로 충전해야 합니다.
- 키는 **만들 때 한 번만** 보입니다. 메모장에 잠깐 붙여 두고 4단계에서 바로 넣으세요.
- 둘 중 하나만 써도 됩니다(예: GPT만). 없는 키는 4단계에서 건너뛰면 그 AI만 답하지 않습니다.

### 대략 얼마 드나요? (2026-11 단가 기준, 환율 1,400원/$)

| 모델(기본값) | 입력 / 출력 (100만 토큰당) | 답변 1회(입력 1,500 + 출력 400토큰) | $5로 |
|---|---|---|---|
| `gpt-5.4-mini` | $0.75 / $4.50 | 약 4원 | 약 1,500회 |
| `claude-haiku-5-5` | $0.10 / $0.50 | 약 0.5원 | 약 10,000회 |

값은 모델·대화 길이에 따라 달라지며, 제공사가 단가를 바꾸면 달라질 수 있습니다. 두 AI를 함께 부르면 두 번 과금됩니다.

---

## 1. Worker 만들기 (1분)

1. https://dash.cloudflare.com 에 로그인 → 왼쪽 **Workers & Pages**
2. **Create**(또는 Create application) → **Hello World** 템플릿 선택
   - 화면에 `Start with Hello World!` 라고 적혀 있으면 그걸 누르면 됩니다.
   - Git 연결 화면이 먼저 나오면 **Hello World / Quick edit** 쪽을 고르세요.
3. 이름 입력 — 예: `ai-office` → **Deploy**
4. 배포되면 주소가 나옵니다. 이 주소를 메모하세요.
   ```
   https://ai-office.<내계정이름>.workers.dev
   ```

> ⚠️ 템플릿을 잘못 골라 `addEventListener('fetch', ...)` 형태라면, 그 Worker는 지우고 **Hello World**로 다시 만드는 게 빠릅니다.
> 이 가이드의 코드는 `export default { fetch }` 형식(ES 모듈)입니다.

---

## 2. 코드 붙여넣기 (1분)

1. 만든 Worker 화면에서 **Edit code**(코드 편집) 클릭
2. 왼쪽 파일 트리의 `worker.js`(또는 `src/worker.js`)를 열고 **전체 선택(Ctrl/Cmd+A) → 삭제**
3. 이 저장소의 **`ai-office/cloudflare-worker.js`** 파일 내용을 **통째로 복사**해 붙여넣기
4. 오른쪽 위 **Deploy**

붙여넣은 코드가 하는 일:

| 경로 | 역할 |
|---|---|
| `POST /chat` | `{ target, roomName, messages, userText }` 를 받아 GPT·Claude에게 묻고 답변 반환 |
| `GET /health` | 키가 잘 들어갔는지 확인(키 값은 절대 노출하지 않음) |

---

## 3. API 키 넣기 — Variables and Secrets (1분)

Worker 화면 → **Settings** → **Variables and Secrets** → **Add**

| 이름(Name) | 형식 | 값 | 필수 |
|---|---|---|---|
| `OPENAI_API_KEY` | Secret | `sk-...` | GPT 쓸 때 |
| `ANTHROPIC_API_KEY` | Secret | `sk-ant-...` | Claude 쓸 때 |
| `OFFICE_SECRET` | Secret | 길고 복잡한 아무 문자열(예: 32자) | **권장** |
| `OPENAI_MODEL` | Text | `gpt-5.4-mini` (기본값, 바꿀 때만) | 선택 |
| `ANTHROPIC_MODEL` | Text | `claude-haiku-5-5` (기본값, 바꿀 때만) | 선택 |

- 넣은 뒤 아래 **Deploy**(또는 Save and Deploy)를 눌러야 반영됩니다.
- `OFFICE_SECRET`은 **비밀번호** 역할입니다. 아무나 Worker 주소를 알아내도 이 값이 없으면 호출할 수 없습니다. 앱에 입력할 값이니 메모하세요.

---

## 4. 잘 됐는지 확인 (30초)

브라우저 주소창에 Worker 주소 + `/health` 를 입력:

```
https://ai-office.<내계정>.workers.dev/health
```

- `OFFICE_SECRET`을 **안 넣었을 때** — 아래처럼 나오면 성공:
  ```json
  {"ok":true,"service":"digitalnomad-ai-office","gpt":true,"claude":true,
   "models":{"gpt":"gpt-5.4-mini","claude":"claude-haiku-5-5"},
   "secretRequired":false,"time":"..."}
  ```
- `OFFICE_SECRET`을 **넣었을 때** — `{"ok":false,"error":"비밀번호(X-Office-Secret)가 맞지 않습니다."}` 가 나오는 게 **정상**입니다.
  (비밀번호는 앱에서만 넣을 수 있습니다.) 확인은 5단계의 **연결 테스트**로 하세요.

---

## 5. 오피스 앱에 주소 연결 (1분)

1. 오피스 앱(https://jc2-lee.github.io/AI-office/) 상단의 **⚙ AI** 배지 클릭
2. 맨 아래 **Cloudflare Worker · @GPT / @Claude 즉답** 칸에
   - **주소**: `https://ai-office.<내계정>.workers.dev`
   - **비밀번호**: 3단계의 `OFFICE_SECRET` 값 (설정한 경우만)
3. **저장** → **연결 테스트**
   - `연결됨 · GPT · Claude 사용 가능` 토스트가 뜨면 끝입니다.
4. **AI 자동응답** 토글
   - **끄기(기본)**: `@GPT` 또는 `@Claude`를 부를 때만 답합니다. (평소 권장 — 비용 절약)
   - **켜기**: 멘션이 없어도 모든 메시지에 GPT·Claude가 함께 답합니다.

> 주소·비밀번호는 **그 기기의 브라우저(localStorage)** 에만 저장됩니다. 폰과 PC에서 각각 한 번씩 넣어 주세요.

---

## 6. 실제로 불러 보기

회의실(또는 지휘실)에서:

```
@GPT 오늘 할 일 세 가지로 정리해 줘
```
```
@Claude 이 계획에서 빠진 조건만 짚어 줘
```
```
@GPT @Claude 둘 다 의견 줘
```

- 보내면 입력창 위에 **`GPT 답변 작성 중…`** 이 뜨고, 1~2초 뒤 GPT 말풍선이 도착합니다.
- **실시간 모드**(⚙ AI 실시간)라면 Firestore `rooms/{방}/messages`에 `senderId: "gpt"` / `"claude"` 로 저장되어 다른 기기에도 함께 보입니다.
- 대화 맥락은 **최근 10개 메시지**를 함께 보냅니다. 그래서 "그거 더 짧게" 같은 후속 지시도 알아듣습니다.

---

## 7. 안 될 때 (증상별 해결)

| 앱에 보이는 메시지 | 원인 | 해결 |
|---|---|---|
| `Worker에 닿지 않았습니다` | 주소 오타 / Deploy 전 / 앱을 https://jc2-lee.github.io 또는 localhost가 아닌 곳에서 열었음 | 주소 다시 복사, Worker Deploy 확인. 다른 곳에서 쓴다면 `ALLOWED_ORIGINS` 환경변수에 그 주소 추가 |
| `비밀번호(X-Office-Secret)가 맞지 않습니다` | 앱에 넣은 값 ≠ `OFFICE_SECRET` | Secret 값을 다시 확인하거나 앱 칸을 비우기(단, Secret을 지운 뒤 Deploy) |
| `OPENAI_API_KEY 가 설정되지 않았습니다` | 변수 이름 오타 / Deploy 안 함 | 이름 철자 확인 후 Deploy |
| `Incorrect API key provided` / `invalid x-api-key` | 키 복사 실수 또는 폐기된 키 | 콘솔에서 새 키 발급 |
| `insufficient_quota` / `credit balance is too low` | API 크레딧 0 | OpenAI Billing / Anthropic Plans & Billing 에서 $5 충전 |
| `model not found` / `does not exist` | `OPENAI_MODEL`·`ANTHROPIC_MODEL` 값 오타 | 변수를 지우면 기본값으로 돌아갑니다 |
| `Unsupported parameter` | 모델이 그 파라미터를 거부 | Worker가 자동으로 한 번 더 시도합니다. 계속되면 `OPENAI_MODEL` 값을 확인하세요 |
| 답이 5초 넘게 걸림 | 모델이 무거움 / 대화가 김 | `OPENAI_MODEL=gpt-5.4-nano`, `ANTHROPIC_MODEL=claude-haiku-5-5` 로 가볍게 |
| 앱에 설정 칸이 안 보임 | 이전 버전이 캐시됨 | 앱 새로고침 1~2회(서비스워커 캐시 v1.4.0부터 반영) |

Worker 자체 로그는 Cloudflare 대시보드 → 해당 Worker → **Logs** 에서 볼 수 있습니다.

---

## 8. 보안 · 비용 메모

- Worker 주소(`*.workers.dev`)는 **공개 주소**입니다. `OFFICE_SECRET`을 꼭 설정하세요.
- OpenAI·Anthropic 키는 **앱(브라우저)에 저장되지 않습니다.** Worker Secret으로만 보관됩니다.
- 키가 노출된 것 같으면 각 콘솔에서 **폐기(Revoke)** 후 새 키로 교체하고 Worker Secret만 바꾸면 됩니다(앱 수정 불필요).
- 무료 플랜: **하루 10만 요청**, 호출당 CPU 10ms. AI 응답을 기다리는 시간은 CPU에 포함되지 않아 이 용도로는 충분합니다.
- 예상치 못한 과금을 막으려면 Cloudflare 계정에 지출 한도/알림을 걸어 두세요.

---

## 9. 나중에 코드를 고칠 때

1. Cloudflare → Worker → **Edit code** → 수정(또는 `cloudflare-worker.js` 새 버전 통째로 붙여넣기) → **Deploy**
2. 앱은 주소만 알고 있으므로 **앱은 손댈 필요 없습니다.**

CLI를 쓰는 경우(선택):

```bash
npm i -g wrangler
wrangler login
# ai-office/cloudflare-worker.js 를 worker.js 로 두고
wrangler deploy worker.js --name ai-office --compatibility-date 2026-11-26
wrangler secret put OPENAI_API_KEY
wrangler secret put ANTHROPIC_API_KEY
wrangler secret put OFFICE_SECRET
```
