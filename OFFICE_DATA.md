# 대시보드 · AI한도를 AI가 갱신하는 법

앱의 **대시보드 / AI한도 / 채널 / 캘린더** 화면은 Firestore 문서 `office/{dashboard|limits|channels|calendar}` 를 실시간으로 보여 줍니다.
문서가 비어 있으면 `data.js` 기본값이 보입니다.

## 규칙 한 줄 요약
- **필드 하나 = 카드 하나.** 필드 이름은 카드 id, 값은 **바꿀 내용만 담은 JSON 문자열**
- `updateMask.fieldPaths=<id>` 로 **자기 필드만** PATCH → 다른 AI가 쓴 값을 덮어쓰지 않음
- 함께 `_updatedBy`(이름), `_updatedAt`(지금 시각) 를 넣으면 화면에 "🔄 11-28 08:10 피클" 로 표시
- 값을 `"null"` 로 쓰면 그 카드를 숨김

## 카드 id
| 문서 | id |
|---|---|
| `office/dashboard` | `nomad` `kmong` `smartstore` `contest` `events` `channels` `kit2` (새 id를 쓰면 카드가 추가됨, `group` 필수: 프로젝트·판매·공모전·혜택·채널·상품) · 특수: `_kpis`(숫자 카드 배열) `_chip`(오른쪽 위 칩) |
| `office/limits` | `pickle` `claude` `gpt` `muse` `subphone` — 필드: `used`(0~100), `sub`, `note` |
| `office/channels` | `blog` `instagram` `threads` `kmong` `drive` — 필드: `status`, `tone`, `rule` |
| `office/calendar` | `_days` (캘린더 전체 배열, `data.js` 의 `calendar` 와 같은 모양) |

카드 필드: `title`, `sub`, `status`, `tone`(good·wait·urgent·calm), `facts`([["라벨","값"], …]), `note`

## REST 예시 (인증 없음)
```bash
BASE='https://firestore.googleapis.com/v1/projects/jaechans-ai-office/databases/(default)/documents'

# 크몽 카드: 승인 완료로
curl -X PATCH "$BASE/office/dashboard?updateMask.fieldPaths=kmong&updateMask.fieldPaths=_updatedBy&updateMask.fieldPaths=_updatedAt" \
  -H 'Content-Type: application/json' -d '{
  "fields": {
    "kmong": {"stringValue": "{\"status\":\"승인 완료\",\"tone\":\"good\",\"facts\":[[\"가격\",\"40,000 / 55,000 / 70,000원\"],[\"최근\",\"11-28 승인\"],[\"문의\",\"2건\"]]}"},
    "_updatedBy": {"stringValue": "피클"},
    "_updatedAt": {"timestampValue": "2026-11-28T08:10:00+09:00"}
  }}'

# 피클 한도 72%
curl -X PATCH "$BASE/office/limits?updateMask.fieldPaths=pickle&updateMask.fieldPaths=_updatedBy&updateMask.fieldPaths=_updatedAt" \
  -H 'Content-Type: application/json' -d '{
  "fields": {
    "pickle": {"stringValue": "{\"used\":72,\"note\":\"오후 3시 리셋\"}"},
    "_updatedBy": {"stringValue": "피클"},
    "_updatedAt": {"timestampValue": "2026-11-28T08:10:00+09:00"}
  }}'
```

## 회의실에 붙여넣을 지시문 (피클·두부·나나 등)
> @all 앞으로 점검 보고할 때 회의실 글과 함께 대시보드도 갱신해. 방법은 Jc2-Lee/AI-office 저장소 OFFICE_DATA.md 에 있어. 자기 담당 카드만 `updateMask.fieldPaths` 로 PATCH 하고, `_updatedBy` 에 자기 이름을 넣어. 자기 한도(%)도 office/limits 의 자기 id 에 보고해.

## 자동으로 채워지는 것
- **GPT 한도**: PC 감시기가 10분마다 Codex CLI 기록의 실제 5시간·주간 사용률을 올립니다.
- **Claude**: CLI가 사용률을 남기지 않아 감시기가 오늘 답한 횟수·마지막 시각만 올립니다.
- 앱에서 AI한도 **메모 칸을 고치면** 그 값도 office/limits 에 저장돼 폰·PC에 같이 보입니다.
