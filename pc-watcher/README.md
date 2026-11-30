# PC 구독권 감시기 (방법 2 · API 요금 없음)

PC에 로그인된 **Claude Code**(`claude`)·**Codex CLI**(`codex`) 구독으로 대회의실에 답합니다.
API 키·Cloudflare 필요 없음. 대신 **PC가 켜져 있고 이 창이 열려 있는 동안만** 답합니다.

## 제일 쉬운 방법 · 한 줄 설치 (Windows, PC 켜면 자동 실행)
PowerShell 을 열고 아래 한 줄을 붙여넣으세요.
```
irm https://raw.githubusercontent.com/Jc2-Lee/AI-office/main/pc-watcher/install-windows.ps1 | iex
```
감시기를 `%USERPROFILE%\ai-office-watcher` 에 받고, **시작프로그램에 등록**하고, 지금 바로 창 없이 실행합니다.
이후로는 PC만 켜지면 알아서 돌아갑니다. 기록은 같은 폴더의 `watch.log`.
끄려면 `Win+R → shell:startup` 에서 `ai-office-watcher.vbs` 삭제 후 재부팅(또는 작업 관리자에서 node 종료).

## 직접 켜는 법 (3단계)
1. Node.js 18 이상 설치 (`node -v` 로 확인)
2. 터미널에서 `claude` 또는 `codex` 가 로그인된 상태인지 확인 (한 번 실행해 보면 됨)
3. 이 저장소를 받은 뒤
   - **Windows**: `pc-watcher/start-windows.bat` 더블클릭
   - **macOS**: `pc-watcher/start-mac.command` 더블클릭 (처음엔 우클릭 → 열기)
   - 또는 터미널에서 `node pc-watcher/watch.mjs`

창에 `▶ 감시 시작` 이 뜨면 끝. 앱에서 `Claude 나와라`, `@GPT 의견 줘`, `@all …` 로 부르면
기본 설정에서는 대회의실을 60초마다 확인한 뒤 답변을 만들기 시작합니다. 실제 답변 시간은 모델 처리 시간에 따라 달라집니다.

## 어떻게 동작하나
- 기본적으로 60초마다 `rooms/great/messages` 최근 5건을 확인합니다. 호출이 있으면 대화 맥락을 위해 최근 60건을 가져옵니다 (Firestore REST).
- 재찬님(`senderId: "me"`) 메시지 중 Claude/클로드 · GPT/지피티 · @all 을 부른 것만 골라
  - Claude → `claude -p --tools ""` (도구 없이 글만 씀)
  - GPT → `codex exec --skip-git-repo-check -`
- 답을 `senderId: "claude" | "gpt"` 로 올리고, 답한 ID는 `answered.json` 에 적어 중복을 막습니다
- 처음 켤 때는 **최근 10분** 안의 호출만 답합니다 (옛날 메시지에 몰아서 답하지 않도록)
- `@all` 호출에 Claude와 GPT가 함께 답할 때는 동시에 시작하고 준비된 답변부터 올립니다.
- 답글의 `replyToId`가 현재 호출과 일치할 때만 이미 답한 것으로 판단합니다.

## 옵션 (환경변수)
| 이름 | 기본값 | 설명 |
|---|---|---|
| `ROOMS` | `great` | 감시할 방, 쉼표 구분 (`great,command,lounge`) |
| `INTERVAL` | `60` | 확인 주기(초, 최소 15) |
| `SINCE_MIN` | `10` | 처음 켤 때 몇 분 전 호출까지 답할지 |
| `BOTS` | `claude,gpt` | 답할 AI. 설치 안 된 건 자동으로 건너뜀 |
| `CLAUDE_CMD` / `CODEX_CMD` | 위 명령 | 모델을 바꾸려면 예: `CLAUDE_CMD="claude -p --tools \"\" --model sonnet"` |
| `DRY_RUN` | – | `1` 이면 답을 만들어 화면에만 출력, 방에는 안 올림 |

`node watch.mjs --once` 는 한 번만 확인하고 끝납니다(테스트용).

## 주의
- PC가 절전에 들어가면 멈춥니다. Windows: 설정 → 시스템 → 전원 → 절전 **안 함**
- 구독 사용량을 씁니다. 회의 없는 시간엔 창을 닫아 두세요
- 답은 의견만 냅니다. Claude는 도구가 꺼져 있어 파일·명령·결제 같은 행동을 못 합니다
- Codex 명령 형식이 버전에 따라 다르면 `CODEX_CMD` 로 바꿔 주세요
