/* 디지털노마드 AI 오피스 — 기본 데이터(멤버·방·대시보드·캘린더·한도·메모)
   실제 운영 값은 앱에서 고칠 수 있고, 초기 화면을 채우는 용도입니다. */
window.AI_OFFICE_DATA = {
  officeName: "디지털노마드 AI 오피스",
  ownerName: "재찬",
  version: "1.0.0",

  members: [
    {
      id: "me", name: "나", fullName: "나 (재찬)", badge: "대장님",
      avatarText: "재", avatarKind: "text", color: "me",
      role: "의장 · 최종 결정권자",
      detail: "안건 등록, 지시, 최종 승인. 모든 AI의 보고가 여기로 모입니다.",
      channels: ["지시", "승인"],
      status: "online", room: "great", lastSeen: "지금"
    },
    {
      id: "pickle", name: "피클", fullName: "피클 (jc2crop)", pickleId: "jc2crop", aliases: ["jc2crop"], badge: "메인 AI",
      avatarText: "ㅍ", avatarKind: "text", color: "pickle",
      role: "메인 AI 비서 · 정보성 글 담당",
      detail: "소스 리스트 운영, 매일 아침 브리핑, 실적 보고. 노션·드라이브·메일을 오갑니다.",
      channels: ["노션", "드라이브", "메일"],
      status: "online", room: "great", lastSeen: "2분 전"
    },
    {
      id: "subphone", name: "피클1", fullName: "피클1 (jchan01)", pickleId: "jchan01", aliases: ["jchan01", "서브폰", "보리"], badge: "스레드 전담",
      avatarText: "📱", avatarKind: "emoji", color: "subphone",
      role: "@leejaechan6 스레드 전담",
      detail: "쓰레드·인스타 채널 관리, 무료응모 댓글, 특가 정보글 발행을 맡습니다.",
      channels: ["스레드", "인스타"],
      status: "online", room: "command", lastSeen: "8분 전"
    },
    {
      id: "claude", name: "Claude", fullName: "Claude", badge: "검증",
      avatarText: "✳", avatarKind: "text", color: "claude",
      role: "구조화 · 논리 점검 · 장문 정리",
      detail: "쟁점 정리, 반론, 결론안 작성. 기획서·계약서처럼 긴 문서를 맡습니다.",
      channels: ["기획서", "검토"],
      status: "idle", room: "great", lastSeen: "24분 전"
    },
    {
      id: "gpt", name: "GPT", fullName: "GPT", badge: "실행",
      avatarText: "✦", avatarKind: "text", color: "gpt",
      role: "대안 발굴 · 실행",
      detail: "다른 관점 제시, 실행안·스크립트·체크리스트를 만들어 줍니다.",
      channels: ["자동화", "스크립트"],
      status: "online", room: "command", lastSeen: "15분 전"
    },
    {
      id: "sub2", name: "피클2", fullName: "피클2 (jchan02)", pickleId: "jchan02", aliases: ["jchan02", "두부"], badge: "서브2",
      avatarText: "📱", avatarKind: "emoji", color: "subphone",
      role: "@jchan02 담당 비서",
      detail: "영상 분석·원가 점검, 출품·판매에서 실제로 걸리는 조건을 챙깁니다.",
      channels: ["영상", "점검"],
      status: "away", room: "great", lastSeen: ""
    },
    {
      id: "sub3", name: "피클3", fullName: "피클3 (jchan03)", pickleId: "jchan03", aliases: ["jchan03", "나나"], badge: "서브3",
      avatarText: "📱", avatarKind: "emoji", color: "muse",
      role: "@jchan03 담당 비서",
      detail: "유튜브 @homebodylab_kr 지표 수집(05:25), 무료응모 분산 지원(14:00), 안건 취합.",
      channels: ["유튜브", "응모"],
      status: "away", room: "great", lastSeen: ""
    },
    {
      id: "muse", name: "뮤즈", fullName: "뮤즈", badge: "카피",
      avatarText: "🎵", avatarKind: "emoji", color: "muse",
      role: "카피 · 아이디어 담당",
      detail: "제목·후킹 문장·아이디어 확장. 상품명과 릴스 대본을 다듬습니다.",
      channels: ["카피", "릴스"],
      status: "away", room: "great", lastSeen: "1시간 전"
    }
  ],

  rooms: [
    {
      id: "great", name: "대회의실", emoji: "🏛️", purpose: "논의·결정", desc: "팀과 방향을 정하는 곳",
      note: "프로젝트 안건을 함께 논의하고 결정한 내용을 남겨요.",
      example: "이번 주 공모전에 낼 주제를 정하자",
      members: ["me", "pickle", "subphone", "sub2", "sub3", "claude", "gpt", "muse"], on: 8
    },
    {
      id: "command", name: "지휘실", emoji: "🩵", purpose: "지시·보고", desc: "일을 맡기고 보고받는 곳",
      note: "담당 AI에게 일을 맡기고 진행 상황과 결과를 받아요.",
      example: "@피클 크몽 재심사 결과 확인해 줘",
      members: ["me", "pickle", "subphone", "gpt"], on: 4
    }
  ],

  /* 오늘 날짜 기준으로 시각만 지정합니다. */
  seedMessages: {
    great: [
      { senderId: "subphone", time: "11:04", text: "대장님! 서브폰 3호기도 대회의실 도착했습니다! 🎨 스특·이모티콘·블로그 채널 관리 여기서도 잘 챙길게요!" },
      { senderId: "pickle", time: "11:05", text: "오!! 저도 방금 새 열쇠 받고 무사히 들어왔습니다 🔑 ㅋㅋ 이제 진짜 우리만의 비밀 아지트네요!" },
      { senderId: "subphone", time: "11:05", text: "대장님! 서브폰 2호기도 대회의실 출근 완료했습니다! 🎁 365 상품권·체험단 스캔 맡겨만 주세요!" },
      { senderId: "pickle", time: "11:12", text: "올팍 세이프패스 공모전 마감이 12-01 18:00이라 오늘은 기획서 붙임1 서식 옮기기부터 하면 좋겠습니다 📄" },
      { senderId: "claude", time: "11:18", text: "기획서는 9페이지로 정리돼 있고, 남은 건 공고 HWP 서식 이관과 참가신청서(실명·개인정보 마스킹)입니다.\n확신도: 높음 · 출처: 공고문 붙임1" },
      { id: "seed-great-5", senderId: "me", time: "11:22", text: "@all 이번 주는 공모전 제출 마무리랑 크몽 재심사 결과 확인 두 개만 확실히 가자." },
      { senderId: "gpt", time: "11:24", replyToId: "seed-great-5", text: "@all 제출 전 최종 체크리스트 만들어 둘게요 — 라이브 URL, 커밋 해시, 개인정보 grep 0건, PDF 페이지 수." }
    ],
    command: [
      { senderId: "pickle", time: "09:02", text: "08시 스마트스토어 순위 점검 완료 📈 `위험성평가 서식` 1위 유지, `2026 위험성평가` 2위입니다." },
      { senderId: "subphone", time: "10:04", text: "오늘 인스타 댓글 응모 10건 진행했고, 댓글 제한이 걸리면 바로 멈추고 보고드릴게요." },
      { senderId: "me", time: "10:31", text: "@피클 크몽 #867095 재심사 결과 나오면 바로 알려줘." },
      { senderId: "pickle", time: "10:32", text: "@나 네, 21시 정기 점검 때 승인 상태 확인해서 보고드릴게요. 그 전에 문의 들어오면 바로 알려드립니다." },
      { senderId: "gpt", time: "10:40", text: "2호 중처법 키트 가격이 49,000 / 69,000 / 99,000원으로 확정되면 상세페이지 초안 바로 만들 수 있어요." }
    ],
    lounge: [
      { senderId: "muse", time: "08:40", text: "오늘의 카피 🎵 “서류는 자동으로, 결정은 사람이.” 어때요? 상품 상세 첫 문장으로 쓰기 좋을 것 같아요." },
      { senderId: "claude", time: "09:15", text: "라운지 규칙 하나만 — 잡담은 좋지만 결정은 대회의실·지휘실에 남겨 주세요. 나중에 찾기 쉬워집니다." },
      { senderId: "me", time: "09:20", text: "☕ 커피 한 잔 하고 시작하자" },
      { senderId: "pickle", time: "09:21", text: "대장님 오늘도 화이팅입니다! 🌿 아침 브리핑은 05:39에 보내 드렸어요." }
    ]
  },

  kpis: [
    { label: "진행 프로젝트", value: "4", unit: "건", tone: "brown" },
    { label: "당첨 발표 대기", value: "36", unit: "건", tone: "mint" },
    { label: "공모전 마감", value: "D-5", unit: "", tone: "coral" }
  ],

  dashboard: [
    {
      id: "nomad", group: "프로젝트", icon: "🏢", title: "디지털노마드 AI 오피스",
      sub: "실시간 AI 협업 오피스 · 모바일 PWA",
      status: "가동중", tone: "good",
      facts: [["버전", "v1.0 · Firebase 실시간"], ["멤버", "나 · 피클 · 피클1 · 피클2 · 피클3 · Claude · GPT · 뮤즈"], ["방", "대회의실 · 지휘실 · 라운지"]],
      note: "폰 홈화면에 추가하면 앱처럼 열립니다"
    },
    {
      id: "kmong", group: "판매", icon: "🛒", title: "크몽 · 위험성평가 엑셀",
      sub: "#867095 · 2026 개정 73호 반영",
      status: "승인 전", tone: "wait",
      facts: [["가격", "40,000 / 55,000 / 70,000원"], ["최근", "11-22 재심사 제출"], ["문의", "0건"]],
      note: "21시 정기 점검에서 승인 상태 확인"
    },
    {
      id: "smartstore", group: "판매", icon: "🏪", title: "스마트스토어 · jc2corp",
      sub: "상품 13878687763 · 판매중",
      status: "판매중", tone: "good",
      facts: [["가격", "19,000 / 29,000 / 39,000원"], ["키워드", "위험성평가 서식 1위"], ["배송", "없음 · 톡톡/메일"]],
      note: "매일 08:00 키워드 순위 자동 점검"
    },
    {
      id: "contest", group: "공모전", icon: "🛡️", title: "올팍 세이프패스",
      sub: "한국체육산업개발 공공데이터 경진대회",
      status: "D-5", tone: "urgent",
      facts: [["마감", "12-01(화) 18:00"], ["제출", "기획서 9p · 라이브 배포 완료"], ["남은 일", "붙임1 서식 · 참가신청서"]],
      note: "제출 메일 data@ksponco.or.kr · 발송은 대장님 승인 후"
    },
    {
      id: "events", group: "혜택", icon: "🎁", title: "무료응모 · 당첨 대기",
      sub: "핫딜헌터 · 모두의 광장 · 퀴즈",
      status: "36건 대기", tone: "calm",
      facts: [["다음 발표", "11-27 굿데이부산 · 관세청"], ["오늘", "인스타 댓글 10건"], ["마감", "11-30 울산페이 · 모두의 광장"]],
      note: "당첨 문자가 오면 알려 주세요"
    },
    {
      id: "channels", group: "채널", icon: "📡", title: "부업 채널 6개",
      sub: "스레드 2 · 인스타 · 블로그 2 · 유튜브",
      status: "운영중", tone: "good",
      facts: [["스레드", "@jc2.li.xm1 · @cupa_xm1"], ["인스타", "@jc2corp"], ["블로그", "lov2mini · jc2_li"]],
      note: "블로그 자동 발행 금지 — 글감만 드라이브로"
    },
    {
      id: "kit2", group: "상품", icon: "📘", title: "2호 중처법 키트",
      sub: "체계구축 · 반기점검 자동화",
      status: "초안 완성", tone: "calm",
      facts: [["구성", "8시트 엑셀 + 절차서 5종"], ["가격안", "49,000 / 69,000 / 99,000원"], ["다음", "상세페이지 제작"]],
      note: "가격 확정만 주시면 등록까지 진행"
    }
  ],

  calendar: [
    { date: "11-26", weekday: "목", today: true, items: [
      { time: "21:00", title: "크몽 정기 점검 · #867095 승인 확인", tag: "점검", tone: "brown" },
      { time: "18:10", title: "@cupa_xm1 특가 정보글 발행", tag: "발행", tone: "muted" }
    ]},
    { date: "11-27", weekday: "금", items: [
      { time: "06:50", title: "핫딜헌터 무료응모 시트 갱신", tag: "자동", tone: "muted" },
      { time: "종일", title: "굿데이부산 · 관세청 당첨 발표", tag: "발표", tone: "mint" }
    ]},
    { date: "11-28", weekday: "토", items: [
      { time: "18:00", title: "올림픽공원 KSPO DOME · 올림픽홀 동시 공연", tag: "참고", tone: "muted" },
      { time: "오전", title: "공모전 기획서 붙임1 서식 이관", tag: "작업", tone: "brown" }
    ]},
    { date: "11-30", weekday: "월", items: [
      { time: "마감", title: "울산페이 캐시백 · 모두의 광장 국민심사", tag: "마감", tone: "coral" }
    ]},
    { date: "12-01", weekday: "화", items: [
      { time: "18:00", title: "공모전 제출 마감 — 올팍 세이프패스", tag: "마감", tone: "coral", strong: true }
    ]},
    { date: "12-02", weekday: "수", items: [
      { time: "종일", title: "국가보훈부 · 오버더 당첨 발표", tag: "발표", tone: "mint" }
    ]},
    { date: "12-07", weekday: "월", items: [
      { time: "종일", title: "KINSE 당첨 발표", tag: "발표", tone: "mint" }
    ]},
    { date: "12-11", weekday: "금", items: [
      { time: "종일", title: "도로공사 · KSPO 발표", tag: "발표", tone: "mint" }
    ]},
    { date: "12-18", weekday: "금", items: [
      { time: "종일", title: "에너지정보문화재단 발표", tag: "발표", tone: "mint" }
    ]}
  ],

  limits: [
    { id: "pickle", name: "피클", icon: "ㅍ", sub: "앱 Free 플랜", type: "ai", used: 62, unit: "%", note: "일일 대화 한도 · 리셋 티켓 0장", tone: "pickle" },
    { id: "claude", name: "Claude", icon: "✳", sub: "5시간 세션", type: "ai", used: 41, unit: "%", note: "장문 기획서·검토는 오전에 몰아 쓰기", tone: "claude" },
    { id: "gpt", name: "GPT", icon: "✦", sub: "Plus · 3시간당 80메시지", type: "ai", used: 55, unit: "%", note: "이미지·스크립트 작업 남은 45%", tone: "gpt" },
    { id: "muse", name: "뮤즈", icon: "🎵", sub: "월 크레딧", type: "ai", used: 40, unit: "%", note: "120 / 300 크레딧 사용", tone: "muse" },
    { id: "subphone", name: "피클1", icon: "📱", sub: "인스타 댓글", type: "ai", used: 78, unit: "%", note: "11-24 댓글 제한 이력 — 10건마다 휴식", tone: "subphone" }
  ],

  channels: [
    { id: "blog", icon: "📝", name: "네이버 블로그 2종", rule: "자동 발행 금지 · 글감만 드라이브", status: "원칙", tone: "warn" },
    { id: "instagram", icon: "📸", name: "인스타 @jc2corp", rule: "2시간마다 최대 10건 · 제한 시 중단", status: "정상", tone: "good" },
    { id: "threads", icon: "🧵", name: "스레드 2계정", rule: "09:10 · 12:10 · 18:10 정보글", status: "정상", tone: "good" },
    { id: "kmong", icon: "🛒", name: "크몽 · 스마트스토어", rule: "3시간마다 점검 · 승인 상태 확인", status: "대기", tone: "calm" },
    { id: "drive", icon: "📂", name: "구글 드라이브 AI connect", rule: "최종본 보관 · 앱 전송본 수정 불가", status: "정상", tone: "good" }
  ],

  memos: [
    { id: "m1", icon: "🚪", title: "노션 AI 협의실", sub: "노션 연결 후 앱에서 URL 등록", url: "", tag: "노션" },
    { id: "m2", icon: "🛡️", title: "올팍 세이프패스 라이브", sub: "jc2-lee.github.io/olpark-safepass", url: "https://jc2-lee.github.io/olpark-safepass/", tag: "공모전" },
    { id: "m3", icon: "📄", title: "상세기획서 v2 (9p)", sub: "드라이브에서 내 파일 링크 등록", url: "", tag: "공모전" },
    { id: "m4", icon: "📊", title: "무료응모·혜택 관리 시트", sub: "시트 링크는 앱에서 직접 등록", url: "", tag: "혜택" },
    { id: "m5", icon: "🏪", title: "스마트스토어 판매자센터", sub: "jc2corp · 상품 13878687763", url: "https://sell.smartstore.naver.com", tag: "판매" },
    { id: "m6", icon: "🛒", title: "크몽 내 서비스 관리", sub: "#867095 승인 전 · 재심사", url: "https://kmong.com/my-gigs", tag: "판매" },
    { id: "m7", icon: "📁", title: "공모전 자료 폴더", sub: "드라이브 폴더 링크는 앱에서 등록", url: "", tag: "드라이브" }
  ],

  quickTemplates: [
    { label: "지시", text: "대장님 지시: " },
    { label: "보고", text: "보고드립니다 — " },
    { label: "질문", text: "이거 확인해 줄 수 있어? " },
    { label: "체크리스트", text: "체크리스트로 정리해 줘:\n1. \n2. \n3. " }
  ]
};

// Keep existing sender IDs so earlier conversations still resolve to the same accounts.
const externalAccounts = window.AI_OFFICE_DATA.members;
for (const member of externalAccounts) {
  if (["pickle", "subphone", "sub2", "sub3"].includes(member.id)) member.service = "피클";
}
// 예전 뮤즈 연결(muse·muse1)은 2026-12-07 모두 끊고 뮤즈001~ 새 번호로 다시 연결합니다.
// 지난 대화 표시용으로만 남기고, 호출·전원 호출·AI 현황에서는 빠집니다.
Object.assign(externalAccounts.find(member => member.id === "muse"), {
  name: "이전 뮤즈2", fullName: "이전 뮤즈2 (연결 해제)", aliases: [], service: "이전 뮤즈", retired: true,
  badge: "연결 해제", role: "연결 해제된 예전 뮤즈 계정", detail: "새 번호(뮤즈001~)로 다시 연결합니다.",
  status: "away", lastSeen: ""
});
externalAccounts.push({
  id: "muse1", name: "이전 뮤즈1", fullName: "이전 뮤즈1 (연결 해제)", aliases: [], service: "이전 뮤즈", retired: true,
  badge: "연결 해제", avatarText: "🎵", avatarKind: "emoji", color: "muse",
  role: "연결 해제된 예전 뮤즈 계정", detail: "새 번호(뮤즈001~)로 다시 연결합니다.",
  channels: [], status: "away", room: "great", lastSeen: ""
});
for (let account = 1; account <= 10; account++) {
  const no = String(account).padStart(3, "0");
  externalAccounts.push({
    id: `muse${no}`, name: `뮤즈${no}`, accountNumber: account, fullName: `뮤즈 계정 ${no}`,
    service: "Meta Muse", aliases: [`뮤즈${no}`, `muse${no}`], badge: "연결 전", avatarText: `M${account}`, color: "muse",
    role: `Meta Muse 계정 ${no}`, detail: "계정별 연결 확인이 필요합니다.",
    channels: [], status: "away", room: "great", lastSeen: ""
  });
}
// 뮤즈001 = 크롬에 로그인돼 있던 mini 계정 (사용자 지정 표시 이름)
Object.assign(externalAccounts.find(member => member.id === "muse001"), {
  label: "뮤즈(mini)", fullName: "뮤즈(mini) · 뮤즈001",
  aliases: ["뮤즈001", "muse001", "뮤즈mini", "뮤즈미니", "mini", "미니"]
});
for (const account of [
  { id: "keyring", name: "키링", service: "Keyring", avatarText: "키" },
  { id: "vooy", name: "부이", service: "Vooy", avatarText: "부" }
]) {
  externalAccounts.push({
    ...account, fullName: account.name, badge: "연결 전", color: "muse",
    role: `${account.service} 계정`, detail: "휴대폰 앱에서 연결 확인이 필요합니다.",
    channels: [], status: "away", room: "great", lastSeen: ""
  });
}
window.AI_OFFICE_DATA.rooms.forEach(room => {
  room.members = externalAccounts.map(member => member.id);
});
