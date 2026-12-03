/* ─────────────────────────────────────────────────────────
   디지털노마드 AI 오피스 · app
   · 로컬 모드(localStorage) ↔ Firebase Firestore 실시간 모드
   · 모든 뷰는 이 파일에서 렌더링합니다.
   ───────────────────────────────────────────────────────── */
const DATA = window.AI_OFFICE_DATA;
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

const KEYS = {
  theme: "aiOffice.theme",
  messages: "aiOffice.messages.v1",
  config: "aiOffice.firebaseConfig",
  limits: "aiOffice.limits.v1",
  channels: "aiOffice.channels.v1",
  profiles: "aiOffice.profiles.v1",
  memos: "aiOffice.memos.v1",
  lotto: "aiOffice.lotto.v1",
  author: "aiOffice.author",
  room: "aiOffice.room",
  worker: "aiOffice.worker.v1",
  drafts: "aiOffice.drafts.v1",
  clearedRooms: "aiOffice.clearedRooms.v1",
  failedMessages: "aiOffice.failedMessages.v1",
  agentChallenges: "aiOffice.agentChallenges.v1",
  agentConnections: "aiOffice.agentConnections.v1",
  compact: "aiOffice.compact.v1"
};

const store = {
  get(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw === null ? fallback : JSON.parse(raw);
    } catch (e) { return fallback; }
  },
  set(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) { /* 용량 초과 등 */ }
  },
  del(key) { try { localStorage.removeItem(key); } catch (e) {} }
};

const state = {
  theme: store.get(KEYS.theme, "light"),
  view: "meeting",
  tab: "chat",
  lastNav: "meeting",
  room: store.get(KEYS.room, "great"),
  author: store.get(KEYS.author, "me"),
  pendingAttachment: null,
  roomAttachments: {},
  messages: {},
  pendingMessages: {},
  localMessages: store.get(KEYS.messages, null),
  mentionOnly: false,
  roomMentionFilters: {},
  threadId: "",
  selectingMessages: false,
  selectedMessages: new Set(),
  sharedHistory: {},
  historyReady: true,
  historyBusy: false,
  historyUnsub: null,
  retrying: new Set(),
  fb: { config: null, db: null, app: null, unsub: null, status: "local", error: "", projectId: "" },
  limits: [],
  channels: [],
  profiles: store.get(KEYS.profiles, {}),
  memos: store.get(KEYS.memos, []),
  lotto: store.get(KEYS.lotto, { current: [], saved: [] }),
  // Cloudflare Worker(GPT·Claude 즉답) 설정 — 이 기기에만 저장
  worker: Object.assign({ url: "", secret: "", auto: false }, store.get(KEYS.worker, {}) || {}),
  aiPendingNames: [],
  aiPendingCounts: {},
  // PC 카톡형 작은 창 모드 — 이 기기에만 저장
  compact: store.get(KEYS.compact, false) === true
};

const expandedReplies = new Set();
const foldableReplies = new Set();
const expandedCalls = new Set();

function callTargets(message) {
  if (message.failed || (message.senderId !== "me" && (!memberById(message.senderId)?.pickleId || message.replyToId))) return [];
  const ids = message.mentions?.length ? message.mentions : parseMentions(message.text);
  return DATA.members.filter(member => member.id !== "me" && ids.includes(member.id));
}

function pollSeconds(member) {
  if (member.pickleId) return 300;
  if (member.service === "Meta Muse") return 600;
  return ["gpt", "claude"].includes(member.id) ? 60 : 0;
}

function waitLabel(message, member, heartbeat, now) {
  if (["gpt", "claude"].includes(member.id)) {
    return heartbeat?.callId === message.id ? "감시기 수신 · 응답 대기" : "실시간 호출 · 수신 대기";
  }
  const seconds = Number(heartbeat?.seconds) || pollSeconds(member);
  if (!seconds) return "대기 중 · 주기 미확인";
  const last = Number(heartbeat?.at) || 0;
  if (last >= message.createdAt) return "확인 중";
  const period = seconds * 1000;
  const anchored = last && last + period >= message.createdAt;
  const due = (anchored ? last : message.createdAt) + period;
  if (due <= now) return "확인 중 · 응답 미도착";
  const left = Math.ceil((due - now) / 1000);
  return `대기 중 · ${anchored ? "다음 확인" : "예상"} ${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`;
}

function callMarkup(message, replies) {
  const members = callTargets(message);
  if (!members.length) return "";
  const all = (message.mentions?.length ? message.mentions : parseMentions(message.text)).includes("all");
  const rows = members.map(member => {
    const done = replies.some(reply => reply.senderId === member.id && !reply.failed);
    const heartbeat = state.pollChecks?.[`_check_${state.room}_${member.id}`];
    const status = done ? "완료" : state.fb.status !== "live" && !workerReady() ? "로컬 저장" : waitLabel(message, member, heartbeat, Date.now());
    return { member, done, heartbeat, status };
  });
  const waiting = rows.filter(row => !row.done && row.status !== "로컬 저장").length;
  const doneCount = rows.filter(row => row.done).length;
  const limit = 4;
  const expanded = expandedCalls.has(message.id);
  const collapsed = !expanded && rows.length > limit;
  // 접힌 상태에서는 완료 칩을 앞에 모아 보여 주고, 펼치면 멘션 순서대로 보여 준다.
  const ordered = collapsed ? rows.filter(row => row.done).concat(rows.filter(row => !row.done)) : rows;
  const visible = collapsed ? ordered.slice(0, limit - 1) : rows;
  const chips = visible.map(({ member, done, heartbeat, status }) => {
    const chipState = done ? "done" : status === "로컬 저장" ? "local" : "waiting";
    const pending = done ? "" : ` data-wait-for="${esc(member.id)}" data-called-at="${Number(message.createdAt)}" data-call-id="${esc(message.id)}"`;
    return `<span class="call-chip ${chipState}" data-state="${chipState}">${esc(member.name)} · <span ${pending}>${status}</span>${message.urgent && !done && !["gpt", "claude"].includes(member.id) && pollSeconds(member) ? ` · 확인 주기 약 ${Math.ceil((Number(heartbeat?.seconds) || pollSeconds(member)) / 60)}분` : ""}</span>`;
  }).join("");
  const hidden = rows.length - visible.length;
  const more = hidden > 0
    ? `<button type="button" class="call-more" data-call-more="${esc(message.id)}" aria-expanded="false" title="대기 ${waiting} · 완료 ${doneCount} · 숨긴 ${hidden}개 보기">+${hidden}</button>`
    : expanded && rows.length > limit ? `<button type="button" class="call-more" data-call-more="${esc(message.id)}" aria-expanded="true">접기</button>` : "";
  return `<div class="msg-calls" title="@로 부른 AI만 답합니다. 부르지 않은 AI는 조용히 있습니다"><button type="button" class="call-kind ${all ? "broadcast" : ""}" data-thread="${esc(message.id)}">${message.urgent ? "급함 · " : ""}${all ? "전체 호출" : "개별 호출"} · 모아보기</button>${chips}${more}</div>`;
}

function renderCallWaits() {
  if (state.fb.status !== "live" && !workerReady()) return;
  for (const el of $$("[data-wait-for]", $("#chatList"))) {
    const member = memberById(el.dataset.waitFor);
    if (!member) continue;
    const check = state.pollChecks?.[`_check_${state.room}_${member.id}`];
    const label = waitLabel({ id: el.dataset.callId, createdAt: Number(el.dataset.calledAt) }, member, check, Date.now());
    if (el.textContent !== label) el.textContent = label;
  }
}


/* ── 유틸 ─────────────────────────────────────────────── */
function esc(s) {
  return String(s == null ? "" : s)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}
function uid() { return "m" + Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }
function fmtTime(ts) {
  const d = new Date(ts);
  let h = d.getHours();
  const m = String(d.getMinutes()).padStart(2, "0");
  const ap = h < 12 ? "오전" : "오후";
  h = h % 12 || 12;
  return `${ap} ${h}:${m}`;
}
function fmtDateDivider(ts) {
  const d = new Date(ts);
  const w = "일월화수목금토"[d.getDay()];
  return `${d.getMonth() + 1}월 ${d.getDate()}일 ${w}요일`;
}
function memberById(id) { return DATA.members.find(m => m.id === id) || null; }
function profileOf(id) {
  const base = memberById(id);
  if (!base) return null;
  const p = Object.assign({}, base, state.profiles[id] || {});
  if (base.service === "Meta Muse" || base.pickleId) p.name = agentDisplayName(base);
  // 실시간 모드: 방에 마지막으로 글 쓴 시각으로 상태를 계산합니다.
  const pr = state.presence && state.presence[id];
  if (pr) Object.assign(p, presenceOf(pr.at), { room: pr.room });
  else if (state.presence && state.fb && state.fb.status === "live") Object.assign(p, { status: "away", lastSeen: "기록 없음" });
  return p;
}
function presenceOf(at) {
  const min = Math.max(0, Math.round((Date.now() - at) / 60000));
  const lastSeen = min < 1 ? "방금" : min < 60 ? `${min}분 전` : min < 1440 ? `${Math.round(min / 60)}시간 전` : `${Math.round(min / 1440)}일 전`;
  const status = min < 15 ? "online" : min < 180 ? "idle" : "away";
  return { status, lastSeen };
}
function toast(msg, ms = 2200) {
  const el = $("#toast");
  el.textContent = msg;
  el.hidden = false;
  requestAnimationFrame(() => el.classList.add("show"));
  clearTimeout(toast._t);
  toast._t = setTimeout(() => {
    el.classList.remove("show");
    setTimeout(() => { el.hidden = true; }, 220);
  }, ms);
}
function hostOf(url) {
  try { return new URL(url).hostname.replace(/^www\./, ""); } catch (e) { return ""; }
}

/* ── PC 작은 창(카톡형) 모드 ───────────────────── */
function applyCompact(on) {
  state.compact = !!on;
  document.documentElement.dataset.compact = state.compact ? "1" : "0";
  store.set(KEYS.compact, state.compact);
  const btn = $("#compactBtn");
  if (!btn) return;
  btn.classList.toggle("on", state.compact);
  btn.setAttribute("aria-pressed", String(state.compact));
  btn.title = state.compact ? "넓은 창으로 보기" : "PC 작은 창 모드 (카톡형)";
  const label = btn.querySelector(".compact-label");
  if (label) label.textContent = state.compact ? "넓게" : "작은 창";
  requestAnimationFrame(() => {
    updateFoldButtons();
    if (isNearChatBottom(400)) scrollChatToBottom();
  });
}

/* ── AI 초대 문구 ─────────────────────────────── */
function officeUrl() {
  try {
    if (/^https?:$/.test(location.protocol) && location.host) {
      return location.origin + location.pathname.replace(/index\.html$/, "");
    }
  } catch (e) { /* Node 테스트 환경 등 */ }
  return "https://jc2-lee.github.io/AI-office/";
}

function invitePrompt(roomId = state.room) {
  const room = roomById(roomId);
  const project = state.fb.projectId || "jaechans-ai-office";
  const messages = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(project)}/databases/(default)/documents/rooms/${roomId}/messages`;
  return [
    `[AI 오피스 초대 · ${room.name}]`,
    "",
    "아래 오피스 방에 들어와 제 지시에 답해 주세요. 부른 AI만 답하고, 부르지 않은 AI는 아무 글도 남기지 않습니다.",
    "",
    `· 앱: ${officeUrl()}`,
    `· 방: ${room.name} (roomId: ${roomId})`,
    `· 데이터: Firestore rooms/${roomId}/messages · 프로젝트 ${project}`,
    "",
    "[1] 연결 확인 — 아래 주소로 한 번만 POST하고 성공한 문서 ID를 알려 주세요.",
    `POST ${messages}?documentId=agent-check-<내ID>-<임의값>`,
    '{"fields":{"senderId":{"stringValue":"<내ID>"},"senderName":{"stringValue":"<표시 이름>"},"text":{"stringValue":"회의실 연결 확인 <임의값>"},"createdAt":{"timestampValue":"<현재 UTC 시각 RFC3339>"}}}',
    "",
    "[2] 수신 방식 — 둘 중 하나만 고르세요.",
    "· 수동 확인(크레딧 절약): 자동 조회 작업을 만들지 않습니다.",
    "  제가 \"확인해 줘\"라고 할 때만 최신 글을 읽습니다.",
    `  GET ${messages}?pageSize=10&orderBy=createdAt%20desc`,
    "· 자동 확인: 앱을 닫아도 도는 예약 작업이 필요합니다.",
    "  30분~1시간 주기로 같은 주소를 읽고, 처리한 호출 ID를 저장해 같은 호출에 두 번 답하지 않게 합니다.",
    "  주기를 지원하지 않으면 그 사실을 알려 주세요. 등록 전에는 자동 수신을 켰다고 말하지 마세요.",
    "",
    "[3] 답변 규칙",
    "· 재찬님(me)이나 피클 계정이 올린 새 글에서 mentions에 all 또는 내 ID가 있을 때만 답합니다.",
    "· replyToId가 있는 글(다른 AI의 답글)은 새 호출로 보지 않습니다.",
    "· 호출 대상이 아니면 수신 확인·거절 문구도 보내지 않습니다.",
    "· 첫 줄에 결론, 본문은 3~4줄로 정리합니다.",
    "· 답변은 같은 방에 POST하고 replyToId에 호출 문서 ID를 넣습니다.",
    "  문서 ID는 reply-<내ID>-<호출문서ID>로 고정하고, 시간 초과 시 GET으로 먼저 확인하세요(409는 이미 저장된 답변).",
    "· 급함으로 표시된 호출을 먼저 처리합니다.",
    "· 계정 비밀번호나 토큰은 회의실에 올리지 마세요.",
    "",
    "이 문구를 그대로 복사해 붙여넣으면 됩니다."
  ].join("\n");
}

let museInvites = {};
const inviteReceipts = new Map();
let openedInvite = "";

function nextMuseSlot(registry, used = []) {
  for (let n = 3; n <= 10; n++) {
    const id = "muse" + n;
    if (!registry[id] && !used.includes(id)) return id;
  }
  throw new Error("뮤즈 3~10번이 모두 배정됐어요.");
}

function showInvitation(id, entry) {
  const member = memberById(id);
  const name = agentDisplayName(member);
  const url = new URL(officeUrl());
  url.searchParams.set("invite", entry.code);
  const prompt = invitePrompt(entry.room)
    .replaceAll("<내ID>", id).replaceAll("<표시 이름>", name).replaceAll("<임의값>", entry.code)
    .replace(officeUrl(), url.href);
  $("#invitePromptText").value = `이 계정은 ${name}입니다. 회의실 senderId는 ${id}로 고정하세요.
${prompt}`;
  $("#inviteHelp").textContent = `${name} 초대 · 이 문구를 해당 계정 한 곳에 보내세요. 확인글이 도착하면 AI 현황에 표시됩니다.`;
  openSheet("#inviteSheet");
}

function updateInviteRegistry(db, registry) {
  museInvites = registry || {};
  for (const [id, receipt] of inviteReceipts) {
    if (museInvites[id]?.code !== receipt.code) {
      receipt.stop(); inviteReceipts.delete(id);
    }
  }
  for (const [id, entry] of Object.entries(museInvites)) {
    if (!/^muse(?:[3-9]|10)$/.test(id) || !entry?.code || !DATA.rooms.some(r => r.id === entry.room)) continue;
    if (!inviteReceipts.has(id)) {
      const fs = window.__aiOfficeFs;
      const receipt = { code: entry.code, confirmed: false };
      receipt.stop = fs.onSnapshot(fs.doc(db, "rooms", entry.room, "messages", `agent-check-${id}-${entry.code}`), snap => {
        if (state.fb.db !== db || museInvites[id]?.code !== entry.code) return;
        const d = snap.data();
        receipt.confirmed = d?.senderId === id && d?.text === "회의실 연결 확인 " + entry.code;
        if (!$("#agentStatusSheet").hidden) renderAgentStatus();
      }, err => console.warn("뮤즈 확인글 조회 실패", err));
      inviteReceipts.set(id, receipt);
    }
    if (typeof location !== "undefined" && new URLSearchParams(location.search).get("invite") === entry.code && openedInvite !== entry.code) {
      openedInvite = entry.code;
      showInvitation(id, entry);
      $("#newMuseInvite").hidden = true;
    }
  }
}

function accountNoteKey(id) {
  return "aiOffice.museNote.v1." + (state.fb.projectId || "jaechans-ai-office") + "." + id;
}

function openAccountEditor(id = "") {
  const form = $("#aiAccountForm");
  form.dataset.memberId = id;
  const note = id ? store.get(accountNoteKey(id), {}) : {};
  $("#aiNickname").value = note.nickname || "";
  $("#aiLoginEmail").value = note.email || "";
  $("#aiAccountTitle").textContent = id ? agentDisplayName(memberById(id)) + " 계정 정보" : "새 뮤즈 등록";
  $("#aiAccountSave").textContent = id ? "저장" : "초대 발급";
  openSheet("#aiAccountSheet");
}

function saveAccountNote(id, note) {
  try {
    const key = accountNoteKey(id);
    if (note.nickname || note.email) localStorage.setItem(key, JSON.stringify(note));
    else localStorage.removeItem(key);
    return true;
  } catch {
    toast("이 브라우저에 계정 메모를 저장할 수 없어요.");
    return false;
  }
}

async function issueMuseInvite(note) {
  const button = $("#aiAccountSave");
  if (!state.fb.db || state.fb.status !== "live") return toast("실시간 회의실에 연결한 뒤 초대해 주세요.");
  if (button.disabled) return;
  button.disabled = true;
  const db = state.fb.db, fs = window.__aiOfficeFs;
  const room = state.room, code = uid();
  const used = Object.values(state.messages).flat().filter(m => !m.seed && !m.failed).map(m => m.senderId);
  try {
    const ref = fs.doc(db, "office", "dashboard");
    const id = await fs.runTransaction(db, async tx => {
      const snap = await tx.get(ref);
      const registry = snap.data()?._museInvites || {};
      const slot = nextMuseSlot(registry, used);
      tx.set(ref, { _museInvites: { [slot]: { room, code } } }, { merge: true });
      return slot;
    });
    if (state.fb.db === db) {
      saveAccountNote(id, note);
      showInvitation(id, { room, code });
    }
  } catch (e) { toast("초대 발급 실패 · " + e.message); }
  finally { button.disabled = false; }
}

function openInvites() {
  $("#newMuseInvite").hidden = false;
  $("#invitePromptText").value = invitePrompt();
  $("#inviteHelp").textContent = "뮤즈 계정을 추가하려면 새 뮤즈 초대를 누르세요. 기존 초대는 AI 현황에서 다시 열 수 있습니다.";
  openSheet("#inviteSheet");
}

/* ── 테마 ─────────────────────────────────────────────── */
function applyTheme(next) {
  state.theme = next;
  document.documentElement.dataset.theme = next;
  store.set(KEYS.theme, next);
  $("#themeIcon").textContent = next === "dark" ? "🌙" : "☀️";
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", next === "dark" ? "#161210" : "#FAF7F2");
}

/* ── 로컬 메시지 ──────────────────────────────────────── */
function seedMessages() {
  const now = new Date();
  const out = {};
  Object.keys(DATA.seedMessages).forEach(roomId => {
    out[roomId] = DATA.seedMessages[roomId].map((m, i) => {
      const [hh, mm] = m.time.split(":").map(Number);
      const d = new Date(now.getFullYear(), now.getMonth(), now.getDate(), hh, mm, i);
      return {
        id: m.id || `seed-${roomId}-${i}`,
        senderId: m.senderId,
        senderName: (memberById(m.senderId) || {}).name || m.senderId,
        text: m.text,
        replyToId: m.replyToId,
        mentions: parseMentions(m.text),
        createdAt: d.getTime(),
        seed: true
      };
    });
  });
  return out;
}
function initMessages() {
  if (state.localMessages && typeof state.localMessages === "object") {
    state.messages = state.localMessages;
    Object.keys(DATA.seedMessages).forEach(r => {
      if (!Array.isArray(state.messages[r])) state.messages[r] = [];
    });
  } else {
    state.messages = seedMessages();
    saveLocalMessages();
  }
}
function saveLocalMessages(messages = state.messages) {
  // 이미지 dataURL은 저장하지 않습니다(용량 보호).
  const slim = {};
  Object.keys(messages).forEach(r => {
    slim[r] = (messages[r] || []).slice(-200).map(m => {
      if (!m.attachment) return m;
      const a = Object.assign({}, m.attachment);
      delete a.dataUrl;
      return Object.assign({}, m, { attachment: a });
    });
  });
  store.set(KEYS.messages, slim);
}
function todayLabel() {
  const d = new Date();
  const w = "일월화수목금토"[d.getDay()];
  return `${d.getFullYear()}년 ${d.getMonth() + 1}월 ${d.getDate()}일 ${w}요일`;
}
function parseMentions(text) {
  const found = [];
  const body = String(text || "");
  const explicit = Array.from(body.matchAll(/@(?:\[([^\]\s]+)\]|([가-힣A-Za-z0-9_]+))/g), match => match[1] ? "[" + match[1] + "]" : match[2]);
  const leading = body.match(/^\s*(?:\/(?:작업|실행)\s+)?([가-힣A-Za-z0-9_]+?)(?:야|아)?(?=[\s,，.!?:~…]|$)/);
  const names = explicit.length ? explicit : leading ? [leading[1]] : [];
  for (const name of names) {
    if (name.startsWith("[")) {
      const exact = memberById(name.slice(1, -1));
      if (exact?.discovered) found.push(exact.id);
      continue;
    }
    const token = name.toLowerCase();
    const numberedMuse = token.match(/^(?:뮤즈|muse)([1-9]\d*)$/);
    const member = numberedMuse
      ? DATA.members.find(m => m.service === "Meta Muse" && m.accountNumber === Number(numberedMuse[1]))
      : DATA.members.find(member => !member.discovered && [member.id, member.name, ...(member.aliases || [])]
      .some(alias => alias.toLowerCase() === token));
    if (member && (explicit.length || member.id !== "me")) found.push(member.id);
    else if (token === "클로드") found.push("claude");
    else if (["chatgpt", "codex", "지피티", "쥐피티", "챗지피티", "코덱스"].includes(token)) found.push("gpt");
    else {
      const custom = DATA.members.filter(m => m.discovered && [m.name.toLowerCase(), m.id.toLowerCase()].includes(token));
      if (custom.length === 1) found.push(custom[0].id);
    }
  }
  if (AI_CALL_ALL.test(String(text || "")) && (!/@[가-힣A-Za-z0-9_]/.test(text) || /@(?:all|모두|전원)(?![가-힣A-Za-z0-9_])/i.test(text))) {
    found.push("all", ...DATA.members.filter(member => member.id !== "me").map(member => member.id));
  }
  return Array.from(new Set(found));
}

/* ── Firebase ────────────────────────────────────────── */
function readSavedConfig() {
  const fromStore = store.get(KEYS.config, null);
  if (fromStore && fromStore.disabled) return null;
  if (fromStore && fromStore.apiKey) return fromStore;
  const fromFile = window.AI_OFFICE_FIREBASE_CONFIG;
  if (fromFile && fromFile.apiKey) return fromFile;
  return null;
}
function parseConfigText(text) {
  const src = String(text || "").trim();
  if (!src) throw new Error("설정 값이 비어 있습니다.");
  let raw = src;
  const brace = src.indexOf("{");
  const last = src.lastIndexOf("}");
  if (brace >= 0 && last > brace) raw = src.slice(brace, last + 1);
  // Preserve comment-like text inside quoted values (for example https:// URLs).
  raw = raw.replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\/\/[^\r\n]*|\/\*[\s\S]*?\*\//g,
    token => token.startsWith("//") || token.startsWith("/*") ? "" : token);
  let obj;
  try {
    obj = JSON.parse(raw);
  } catch (e) {
    // 작은따옴표·따옴표 없는 키를 관대하게 처리
    try {
      const relaxed = raw
        .replace(/([{,]\s*)([A-Za-z0-9_]+)\s*:/g, '$1"$2":')
        .replace(/'/g, '"')
        .replace(/,\s*([}\]])/g, "$1");
      obj = JSON.parse(relaxed);
    } catch (e2) {
      throw new Error("JSON 형식을 읽지 못했습니다. firebaseConfig 객체를 그대로 붙여넣어 주세요.");
    }
  }
  ["apiKey", "projectId", "appId"].forEach(k => {
    if (!obj[k]) throw new Error(`필수 항목이 없습니다: ${k}`);
  });
  return {
    apiKey: obj.apiKey, authDomain: obj.authDomain || "", projectId: obj.projectId,
    storageBucket: obj.storageBucket || "", messagingSenderId: obj.messagingSenderId || "",
    appId: obj.appId, measurementId: obj.measurementId || ""
  };
}

async function initFirebase(config) {
  teardownFirebase();
  if (!config) return false;
  const generation = state.fb.generation;
  state.fb.config = config;
  state.fb.projectId = config.projectId || "";
  state.fb.status = "connecting";
  renderModeBadge();
  try {
    const appMod = await import("https://www.gstatic.com/firebasejs/10.12.5/firebase-app.js");
    const fsMod = await import("https://www.gstatic.com/firebasejs/10.12.5/firebase-firestore.js");
    if (generation !== state.fb.generation) return false;
    window.__aiOfficeFs = fsMod;
    const app = appMod.initializeApp(config, "ai-office-" + Date.now());
    const db = fsMod.getFirestore(app);
    state.fb.app = app;
    state.fb.disposeApp = () => appMod.deleteApp(app);
    state.fb.db = db;
    state.fb.status = "live";
    state.fb.error = "";
    // 실시간 모드에서는 샘플 메시지를 비우고 실제 데이터만 보여줍니다.
    state.messages = {};
    state.historyReady = false;
    renderMessages();
    subscribeSharedHistory();
    subscribeRoom();
    subscribePresence();
    renderModeBadge();
    return true;
  } catch (e) {
    if (generation !== state.fb.generation) return false;
    teardownFirebase();
    console.warn("[AI Office] Firebase init failed:", e);
    state.fb.status = "error";
    state.fb.error = e.message || String(e);
    state.fb.db = null;
    renderModeBadge();
    toast("실시간 연결 실패 — 로컬 모드로 계속합니다");
    return false;
  }
}
function teardownFirebase() {
  state.fb.generation = (state.fb.generation || 0) + 1;
  if (state.fb.unsub) { try { state.fb.unsub(); } catch (e) {} }
  if (state.historyUnsub) { try { state.historyUnsub(); } catch (e) {} }
  state.historyUnsub = null;
  updateInviteRegistry(null, {});
  openedInvite = "";
  state.pollChecks = {};
  DATA.members = DATA.members.filter(member => !member.discovered);
  registeringAgents.clear();
  syncPickles([]);
  state.sharedHistory = {};
  state.historyReady = true;
  (state.office.unsubs || []).forEach(u => { try { u(); } catch (e) {} });
  state.office.unsubs = [];
  (state.presenceUnsubs || []).forEach(u => { try { u(); } catch (e) {} });
  state.presenceUnsubs = [];
  clearInterval(state.presenceTimer);
  state.presence = null;
  state.presenceRooms = {};
  if (state.fb.disposeApp) state.fb.disposeApp().catch(e => console.warn("[AI Office] Firebase cleanup:", e));
  state.fb.disposeApp = null;
  state.fb.unsub = null;
  state.fb.roomError = "";
  state.pendingMessages = {};
  state.fb.db = null;
  state.fb.app = null;
  state.fb.status = "local";
  state.fb.error = "";
  OFFICE_DOCS.forEach(name => { state.office[name] = null; });
  applyOffice();
  state.localMessages = store.get(KEYS.messages, null);
  initMessages();
  renderMessages();
  renderModeBadge();
}

function messageTimestamp(value) {
  let at = NaN;
  if (value && typeof value.toMillis === "function") at = value.toMillis();
  else if (typeof value === "number") at = value;
  else if (typeof value === "string" && value.trim()) {
    at = /^\d+$/.test(value) ? Number(value) : Date.parse(value);
  }
  return Number.isFinite(at) && at > 0 ? at : 0;
}

async function readArrivalTimes(project, room, ids) {
  const base = `projects/${project}/databases/(default)/documents`;
  const prefix = `${base}/rooms/${room}/messages/`;
  const times = new Map();
  for (let i = 0; i < ids.length; i += 100) {
    const response = await fetch(`https://firestore.googleapis.com/v1/${base}:batchGet`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ documents: ids.slice(i, i + 100).map(id => prefix + id), mask: { fieldPaths: ["senderId"] } }),
      signal: AbortSignal.timeout(8000)
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    for (const { found } of await response.json()) {
      if (found?.name.startsWith(prefix)) times.set(found.name.slice(prefix.length), Date.parse(found.createTime));
    }
  }
  return times;
}

function subscribeRoom() {
  const db = state.fb.db;
  if (!db) return;
  const fs = window.__aiOfficeFs;
  if (!fs) return;
  if (state.fb.unsub) { try { state.fb.unsub(); } catch (e) {} state.fb.unsub = null; }
  const roomId = state.room;
  state.fb.roomError = "";
  const subscription = Symbol(roomId);
  state.fb.roomSubscription = subscription;
  const col = fs.collection(db, "rooms", roomId, "messages");
  const q = fs.query(col, fs.orderBy("createdAt", "desc"), fs.limit(300));
  let first = true;
  let revision = 0;
  const arrivalTimes = new Map();
  try {
  state.fb.unsub = fs.onSnapshot(q, async snap => {
    const version = ++revision;
    const missing = state.fb.projectId && snap.docs.filter(doc => !arrivalTimes.has(doc.id) &&
      !doc.metadata?.hasPendingWrites && doc.data()?.senderId !== "me").map(doc => doc.id);
    if (missing?.length) {
      try {
        const times = await readArrivalTimes(state.fb.projectId, roomId, missing);
        for (const [id, at] of times) arrivalTimes.set(id, at);
      } catch (err) { console.warn("[AI Office] 서버 수신 시각 조회 실패:", err); }
    }
    if (version !== revision) return;
    if (state.fb.db !== db || state.fb.roomSubscription !== subscription) return;
    const list = snap.docs.map(doc => {
      const d = doc.data({ serverTimestamps: "estimate" }) || {};
      const clientTime = messageTimestamp(d.clientCreatedAt);
      const ts = arrivalTimes.get(doc.id) || messageTimestamp(d.createdAt) || clientTime;
      return {
        id: doc.id,
        senderId: d.senderId || "unknown",
        senderName: d.senderName || (memberById(d.senderId) || {}).name || "AI",
        text: d.text || "",
        urgent: d.urgent === true,
        replyToId: typeof d.replyToId === "string" ? d.replyToId : "",
        mentions: Array.isArray(d.mentions) ? d.mentions : parseMentions(d.text),
        createdAt: ts,
        clientCreatedAt: Number.isFinite(clientTime) ? clientTime : 0,
        attachment: d.attachmentName ? { name: d.attachmentName, type: d.attachmentType || "" } : null
      };
    }).sort((a, b) => (a.createdAt - b.createdAt) || (a.clientCreatedAt - b.clientCreatedAt));
    const nearBottom = isNearChatBottom();
    const previousIds = new Set(messagesForRoom(roomId).map(message => message.id));
    const pending = state.pendingMessages[roomId];
    if (pending) list.forEach(message => pending.delete(message.id));
    state.messages[roomId] = list;
    discoverAgents(list);
    if (state.view === "meeting" && state.tab === "chat") {
      renderMessages();
      if (!$("#chatSearchInput").value.trim() && (first || nearBottom)) {
        if (first) revealNewMessages(new Set(list.slice(0, -1).map(message => message.id)));
        else revealNewMessages(previousIds);
      }
      else updateChatFade();
    }
    if (first) {
      first = false;
      // 첫 스냅샷: 비어 있으면 웰컴 카드가 안내하므로 토스트는 띄우지 않습니다.
    }
  }, err => {
    if (state.fb.db !== db || state.fb.roomSubscription !== subscription) return;
    console.warn("[AI Office] Firestore subscribe error:", err);
    state.fb.error = err.message || String(err);
    state.fb.roomError = "이 방의 동기화를 확인해 주세요";
    renderRoomStatus();
    toast("Firestore 권한을 확인해 주세요 (규칙 설정 필요)", 3200);
    renderModeBadge();
  });
  } catch (e) {
    console.warn("[AI Office] Firestore query error:", e);
    state.fb.error = e.message || String(e);
    state.fb.roomError = "이 방의 동기화를 확인해 주세요";
    renderRoomStatus();
    toast("Firestore 구독을 시작하지 못했어요", 2800);
  }
}

async function writeFirebaseMessage(msg, roomId) {
  const db = state.fb.db;
  const fs = window.__aiOfficeFs;
  if (!db || !fs) throw new Error("실시간 DB가 연결되어 있지 않습니다.");
  const payload = {
    senderId: msg.senderId,
    senderName: msg.senderName,
    text: msg.text,
    mentions: msg.mentions,
    createdAt: fs.serverTimestamp(),
    clientCreatedAt: msg.createdAt
  };
  if (msg.urgent) payload.urgent = true;
  if (msg.attachment) {
    payload.attachmentName = msg.attachment.name || "";
    payload.attachmentType = msg.attachment.type || "";
  }
  if (msg.replyToId) payload.replyToId = msg.replyToId;
  await fs.setDoc(fs.doc(db, "rooms", roomId || state.room, "messages", msg.id), payload);
}

function renderModeBadge() {
  const badge = $("#aiBadge");
  const pill = $("#modePill");
  if (!badge || !pill) return;
  const st = state.fb.status;
  badge.classList.toggle("live", st === "live");
  pill.textContent = st === "live" ? "실시간" : st === "connecting" ? "연결중" : "로컬";
  badge.title = st === "live"
    ? `Firebase 실시간 연결 (${state.fb.projectId || "project"})`
    : "로컬 모드 · 눌러서 Firebase 연결";
}

/* ── 메시지 전송 ─────────────────────────────────────── */
async function sendMessage() {
  if (state.sending) return;
  const roomId = state.room;
  const input = $("#composerInput");
  const body = input.value.trim();
  const mode = $("#taskMode").value;
  const text = body && mode && !/^\/(작업|실행)(?=\s|$)/.test(body) ? `${mode} ${body}` : body;
  if (!text && !state.pendingAttachment) { input.focus(); return; }
  if (text.length >= 4000) { toast("메시지는 4000자 미만으로 적어 주세요"); return; }
  state.sending = true;
  const sender = profileOf(state.author) || profileOf("me");
  const msg = {
    id: uid(),
    senderId: sender.id,
    senderName: state.author === "me" ? "나" : sender.name,
    text,
    urgent: $("#urgentCall").checked === true,
    mentions: parseMentions(text),
    createdAt: Date.now()
  };
  if (state.pendingAttachment) {
    msg.attachment = state.pendingAttachment;
    state.pendingAttachment = null;
    renderComposerMeta();
  }
  input.value = "";
  $("#urgentCall").checked = false;
  saveDraft();
  autoGrow();
  hideMentionPop();
  setChatSearch(false);
  state.threadId = "";
  const sendBtn = $("#sendBtn");
  sendBtn.disabled = true;
  if (state.mentionOnly && !msg.mentions.length) {
    setMentionFilter(false);
  }

  if (state.fb.status === "live" && state.fb.db) {
    const pending = state.pendingMessages[roomId] ??= new Map();
    pending.set(msg.id, msg);
    renderMessages();
    scrollChatToBottom();
    try {
      await writeFirebaseMessage(msg, roomId);
    } catch (e) {
      pending.delete(msg.id);
      state.messages[roomId] = (state.messages[roomId] || []).filter(message => message.id !== msg.id);
      console.warn("[AI Office] write failed:", e);
      toast("전송 실패 — 기기에 임시 저장했어요", 2800);
      msg.failed = true;
      saveFailedMessage(msg, roomId);
      renderMessages();
    }
  } else {
    pushLocalMessage(msg, roomId);
    renderMessages();
  }
  sendBtn.disabled = false;
  state.sending = false;
  if (roomId === state.room && !state.fb.db) scrollChatToBottom();
  if (!msg.failed) maybeAiReply(msg, roomId);

}

function pushLocalMessage(msg, roomId) {
  const room = roomId || state.room;
  if (!Array.isArray(state.messages[room])) state.messages[room] = [];
  state.messages[room].push(msg);
  if (state.fb.status === "live") {
    const local = store.get(KEYS.messages, {}) || {};
    local[room] = [...(local[room] || []), msg];
    saveLocalMessages(local);
  } else {
    saveLocalMessages();
  }
}

/* ── AI 즉답 (Cloudflare Worker → GPT · Claude) ─────────── */
const AI_NAME = { gpt: "GPT", claude: "Claude" };

function workerConfig() {
  const w = state.worker || {};
  return {
    url: String(w.url || "").trim().replace(/\/+$/, ""),
    secret: String(w.secret || ""),
    auto: !!w.auto
  };
}
function workerReady() { return !!workerConfig().url; }

function normalizeWorkerUrl(raw) {
  let u = String(raw || "").trim();
  if (!u) return "";
  if (!/^https?:\/\//i.test(u)) u = "https://" + u;
  let parsed;
  try { parsed = new URL(u); } catch (e) {
    throw new Error("주소 형식이 올바르지 않습니다. 예: https://ai-office.내계정.workers.dev");
  }
  if (!/^https?:$/.test(parsed.protocol)) throw new Error("http:// 또는 https:// 주소만 쓸 수 있습니다.");
  return (parsed.origin + parsed.pathname).replace(/\/+$/, "");
}

/** 본문에서 @GPT / @Claude 를 찾아 호출 대상을 정합니다. */
// "@all·@전원·@모두"는 어디서든, "@" 없는 "전원·모두·all"은 메시지 맨 앞일 때만 전체 호출 (pc-watcher/watch.mjs 와 같은 규칙)
const AI_CALL_ALL = /(?:@\s*(?:all|모두|전원)(?![A-Za-z0-9가-힣])|^\s*(?:all|모두|전원)(?=[\s!?.,~]|$))/i;
function detectAiTargets(text) {
  const ids = parseMentions(text);
  return ["gpt", "claude"].filter(id => ids.includes(id));
}

function setAiTyping(names) {
  const el = $("#aiTyping");
  if (!el) return;
  const list = Array.isArray(names) ? names : [];
  if (!list.length) { el.hidden = true; return; }
  const label = $("#aiTypingText");
  if (label) label.textContent = `${list.join(" · ")} 답변 작성 중…`;
  el.hidden = false;
}

function updateAiTyping() {
  state.aiPendingNames = Object.keys(state.aiPendingCounts[state.room] || {});
  setAiTyping(state.aiPendingNames);
}

async function callWorker(target, userText, history, roomId) {
  const w = workerConfig();
  if (!w.url) throw new Error("Cloudflare Worker 주소가 설정되지 않았습니다.");
  const headers = { "Content-Type": "application/json" };
  if (w.secret) headers["X-Office-Secret"] = w.secret;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 32000);
  try {
    const res = await fetch(w.url + "/chat", {
      method: "POST",
      headers,
      signal: ctrl.signal,
      body: JSON.stringify({
        target,
        roomName: roomById(roomId || state.room).name,
        messages: history,
        userText
      })
    });
    let data = null;
    try { data = await res.json(); } catch (e) { /* JSON 아님 */ }
    if (!res.ok) {
      const perTarget = data && Array.isArray(data.errors)
        ? data.errors.map(x => `${AI_NAME[x.target] || x.target}: ${x.error}`).join(" / ") : "";
      throw new Error((data && data.error) || perTarget || `Worker 응답 오류 (HTTP ${res.status})`);
    }
    return data || { replies: [], errors: [] };
  } catch (e) {
    if (e.name === "AbortError") throw new Error("AI 응답이 32초 안에 오지 않았습니다.");
    if (e instanceof TypeError) throw new Error("Worker에 닿지 않았습니다. 주소·배포 상태를 확인해 주세요.");
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

/** 내가 보낸 메시지에 @GPT/@Claude 가 있으면Worker로 답을 받아 저장합니다. */
function maybeAiReply(userMsg, roomId = state.room) {
  const w = workerConfig();
  if (!userMsg) return;
  if (userMsg.senderId !== "me") return; // AI 대신 말하기로 보낸 메시지는 제외
  if (/^\s*\/(작업|실행)(?=\s|$)/.test(userMsg.text)) {
    toast(state.fb.status === "live" ? "PC 감시기에 작업 요청을 남겼어요." : "로컬 모드입니다. 실시간 연결 후 작업을 요청해 주세요.", 4000);
    return;
  }
  const targets = detectAiTargets(userMsg.text);
  if (!w.url) {
    if (targets.length) {
      toast(state.fb.status === "live"
        ? "호출을 남겼어요. GPT·Claude는 PC 감시기가 이 방을 확인하면 답해요."
        : "이 기기에 저장했어요. AI를 부르려면 연결 설정을 확인해 주세요.", 4000);
    }
    return;
  }
  if (!targets.length) return;

  const requested = targets;
  const history = visibleRoomMessages(roomId)
    .filter(m => m.id !== userMsg.id && !m.failed)
    .slice(-10)
    .map(m => ({
      speaker: m.senderId === "me" ? "재찬" : (m.senderName || AI_NAME[m.senderId] || m.senderId),
      text: String(m.text || "").slice(0, 400)
    }))
    .filter(m => m.text);

  const pending = state.aiPendingCounts[roomId] ??= {};
  requested.forEach(target => {
    const name = AI_NAME[target];
    pending[name] = (pending[name] || 0) + 1;
  });
  updateAiTyping();

  // Let each reply appear as soon as its own request finishes.
  return Promise.all(requested.map(target => receiveWorkerReply(target, userMsg, history, roomId)));
}

function receiveWorkerReply(target, userMsg, history, roomId) {
  const name = AI_NAME[target];
  return callWorker(target, userMsg.text, history, roomId).then(async data => {
    const follow = roomId === state.room && isNearChatBottom();
    const previousIds = new Set(messagesForRoom(roomId).map(message => message.id));
    const replies = Array.isArray(data.replies) ? data.replies : [];
    const errors = Array.isArray(data.errors) ? data.errors : [];
    for (const r of replies) {
      if (!r || !r.text) continue;
      const senderId = r.senderId || r.target || target;
      if (senderId !== target) continue;
      const aiMsg = {
        id: uid(),
        senderId,
        senderName: r.senderName || AI_NAME[senderId] || "AI",
        text: String(r.text),
        mentions: [],
        createdAt: Date.now(),
        ai: true,
        replyToId: userMsg.id,
        latencyMs: r.ms || 0
      };
      try {
        if (state.fb.status === "live" && state.fb.db) {
          await writeFirebaseMessage(aiMsg, roomId);
        } else {
          pushLocalMessage(aiMsg, roomId);
          if (roomId === state.room) renderMessages();
        }
      } catch (e) {
        console.warn("[AI Office] AI 답변 저장 실패:", e);
        pushLocalMessage(aiMsg, roomId);
        if (roomId === state.room) renderMessages();
        toast("AI 답변을 DB에 못 올렸어요 — 이 기기에만 표시됩니다", 3200);
      }
    }
    if (follow && roomId === state.room && state.fb.status !== "live") {
      revealNewMessages(previousIds);
    } else if (roomId === state.room) {
      updateChatFade();
    }
    if (errors.length) {
      toast(errors.map(e => `${AI_NAME[e.target] || e.target} 응답 실패: ${e.error}`).join(" · "), 5600);
    } else if (replies.length) {
      const ms = replies.reduce((a, r) => Math.max(a, r.ms || 0), 0);
      toast(`${replies.map(r => r.senderName || "AI").join(" · ")} 답변 도착${ms ? ` · ${(ms / 1000).toFixed(1)}초` : ""}`, 1700);
    }
  }).catch(e => {
    toast(`${name} 응답 실패 — ${e.message}`, 5600);
  }).finally(() => {
    const pending = state.aiPendingCounts[roomId];
    if (--pending[name] <= 0) delete pending[name];
    updateAiTyping();
  });
}

/* ── 실시간 오피스 데이터 (대시보드 · AI한도 · 채널 · 캘린더) ──────────
   Firestore 문서 office/{dashboard|limits|channels|calendar} 의 필드 하나 = 항목 하나.
   · 필드 이름 = 항목 id (예: kmong, claude), 값 = 바꿀 내용만 담은 JSON 문자열
     예) office/limits 의 claude 필드 = '{"used":72,"note":"오후 3시 리셋"}'
   · 특수 필드: _kpis(대시보드 숫자 카드 배열 JSON), _chip(오른쪽 위 칩 글자),
     _days(캘린더 전체 배열 JSON), _updatedBy, _updatedAt
   · 값이 "null" 이면 그 항목을 숨깁니다.
   AI는 PATCH ...?updateMask.fieldPaths=<id> 로 자기 항목만 바꿀 수 있어 서로 덮어쓰지 않습니다. */
const OFFICE_DOCS = ["dashboard", "limits", "channels", "calendar"];
const BASE = {
  dashboard: DATA.dashboard.map(d => Object.assign({}, d)),
  kpis: DATA.kpis.map(k => Object.assign({}, k)),
  calendar: DATA.calendar
};
state.office = { dashboard: null, limits: null, channels: null, calendar: null, unsubs: [] };

function parseJsonField(v) {
  if (v == null) return undefined;
  if (typeof v !== "string") return v;
  try { return JSON.parse(v); } catch (e) { return undefined; }
}
function mergeById(base, fields) {
  const out = base.map(x => Object.assign({}, x));
  if (!fields) return out;
  Object.keys(fields).forEach(key => {
    if (key.startsWith("_")) return;
    const val = parseJsonField(fields[key]);
    const i = out.findIndex(x => x.id === key);
    if (val === null) { if (i >= 0) out.splice(i, 1); return; }
    if (!val || typeof val !== "object") return;
    if (i >= 0) out[i] = Object.assign(out[i], val, { id: key });
    else out.push(Object.assign({ id: key }, val));
  });
  return out;
}
function officeStamp(doc) {
  const f = state.office[doc];
  if (!f || !f._updatedAt) return "";
  const t = f._updatedAt && typeof f._updatedAt.toDate === "function" ? f._updatedAt.toDate() : new Date(f._updatedAt);
  if (isNaN(t)) return "";
  const p = n => String(n).padStart(2, "0");
  return ` · 🔄 ${p(t.getMonth() + 1)}-${p(t.getDate())} ${p(t.getHours())}:${p(t.getMinutes())}${f._updatedBy ? " " + esc(f._updatedBy) : ""}`;
}
function applyOffice() {
  const o = state.office;
  DATA.dashboard = mergeById(BASE.dashboard, o.dashboard);
  const k = o.dashboard && parseJsonField(o.dashboard._kpis);
  DATA.kpis = Array.isArray(k) ? k : BASE.kpis;
  const days = o.calendar && parseJsonField(o.calendar._days);
  DATA.calendar = Array.isArray(days) ? days : BASE.calendar;
  const localLimits = store.get(KEYS.limits, null) || DATA.limits;
  state.limits = mergeById(o.limits ? DATA.limits : localLimits, o.limits);
  state.channels = mergeById(DATA.channels, o.channels);
  if (state.view === "dashboard") renderDashboard();
  if (state.view === "limits") renderLimits();
  if (state.view === "calendar") renderCalendar();
}
function subscribeOffice() {
  const db = state.fb.db, fs = window.__aiOfficeFs;
  if (!db || !fs) return;
  state.office.unsubs.forEach(u => { try { u(); } catch (e) {} });
  state.office.unsubs = OFFICE_DOCS.map(name => fs.onSnapshot(fs.doc(db, "office", name), snap => {
    if (state.fb.db !== db) return;
    state.office[name] = snap.exists() ? snap.data() : null;
    applyOffice();
  }, err => console.warn("[AI Office] office/" + name + " 구독 실패:", err)));
}
/* 멤버 현황: 각 방의 최근 메시지로 "활동 중 · N분 전" 을 계산 (맵 · 봇 화면) */
state.presence = null;
state.presenceRooms = {};
function rebuildPresence() {
  const pres = Object.create(null);
  Object.entries(state.presenceRooms).forEach(([room, list]) => {
    list.forEach(m => {
      if (!pres[m.senderId] || pres[m.senderId].at < m.at) pres[m.senderId] = { at: m.at, room };
    });
  });
  state.presence = pres;
  DATA.rooms.forEach(r => {
    const list = state.presenceRooms[r.id] || [];
    r.on = new Set(list.filter(m => Date.now() - m.at < 24 * 3600000).map(m => m.senderId)).size;
  });
  if (state.view === "map") renderMap();
  if (state.view === "bots") renderBots();
  if (state.view === "meeting") renderRoomStatus();
}
function subscribePresence() {
  const db = state.fb.db, fs = window.__aiOfficeFs;
  if (!db || !fs) return;
  (state.presenceUnsubs || []).forEach(u => { try { u(); } catch (e) {} });
  state.presenceUnsubs = DATA.rooms.map(r => {
    const q = fs.query(fs.collection(db, "rooms", r.id, "messages"), fs.orderBy("createdAt", "desc"), fs.limit(60));
    return fs.onSnapshot(q, snap => {
      if (state.fb.db !== db) return;
      state.presenceRooms[r.id] = snap.docs.map(d => {
        const x = d.data() || {};
        const at = messageTimestamp(x.createdAt) || messageTimestamp(x.clientCreatedAt);
        return { senderId: x.senderId || "", senderName: x.senderName, at };
      }).filter(m => validAgentId(m.senderId) && m.at);
      discoverAgents(state.presenceRooms[r.id]);
      rebuildPresence();
    }, err => console.warn("[AI Office] 현황 구독 실패:", err));
  });
  clearInterval(state.presenceTimer);
  state.presenceTimer = setInterval(() => { if (state.presence) rebuildPresence(); }, 60000);
}
async function writeOfficeField(doc, id, obj) {
  const db = state.fb.db, fs = window.__aiOfficeFs;
  if (!db || !fs) throw new Error("실시간 DB가 연결되어 있지 않습니다.");
  await fs.setDoc(fs.doc(db, "office", doc), {
    [id]: JSON.stringify(obj), _updatedBy: "재찬", _updatedAt: fs.serverTimestamp()
  }, { merge: true });
}

/* ── 회의실 렌더 ─────────────────────────────────────── */
function roomById(id) { return DATA.rooms.find(r => r.id === id) || DATA.rooms[0]; }

function renderRoomTabs() {
  const wrap = $("#roomTabs");
  wrap.innerHTML = DATA.rooms.map(r => `
    <button class="room-tab ${r.id === state.room ? "active" : ""}" data-room="${r.id}"
      aria-pressed="${r.id === state.room}" type="button">
      <span class="room-tab-name"><span class="tab-emoji" aria-hidden="true">${esc(r.emoji)}</span>${esc(r.name)}</span>
      <small class="room-tab-purpose">${esc(r.purpose)}</small>
    </button>`).join("");
  $$(".room-tab", wrap).forEach(btn => {
    btn.addEventListener("click", () => switchRoom(btn.dataset.room));
  });
}

function renderRoomStatus() {
  const r = roomById(state.room);
  $("#roomStatusIcon").textContent = r.emoji;
  $("#roomStatusText").textContent = state.fb.roomError || r.desc;
}

function messagesForRoom(roomId) {
  const seen = new Set();
  return [
    ...(state.messages[roomId] || []),
    ...(store.get(KEYS.failedMessages, {})[roomClearKey(roomId)] || []),
    ...(state.pendingMessages[roomId]?.values() || [])
  ].filter(message => {
    if (!message.id) return true;
    if (seen.has(message.id)) return false;
    seen.add(message.id);
    return true;
  });
}

function saveFailedMessage(message, roomId) {
  const failed = store.get(KEYS.failedMessages, {});
  const key = roomClearKey(roomId);
  const attachment = message.attachment
    ? { name: message.attachment.name, type: message.attachment.type }
    : undefined;
  failed[key] = [...(failed[key] || []), { ...message, attachment }].slice(-20);
  store.set(KEYS.failedMessages, failed);
}

function recoverFailedMessage(id) {
  const failed = store.get(KEYS.failedMessages, {});
  const key = roomClearKey(state.room);
  const message = (failed[key] || []).find(item => item.id === id);
  if (!message) return;
  if (message.text) addComposerText(message.text);
  if (message.attachment && !state.pendingAttachment) {
    state.pendingAttachment = message.attachment;
    renderComposerMeta();
  }
  toast("입력창으로 가져왔어요. 확인하고 다시 보내세요.");
}

async function retryFailedMessage(id) {
  const roomId = state.room;
  const key = roomClearKey(roomId);
  if (state.retrying.has(id)) return;
  if (state.fb.status !== "live" || !state.fb.db) {
    toast("실시간 연결 후 다시 보내 주세요.");
    return;
  }
  const failed = store.get(KEYS.failedMessages, {});
  const message = (failed[key] || []).find(item => item.id === id);
  if (!message) return;
  state.retrying.add(id);
  renderMessages();
  try {
    const fs = window.__aiOfficeFs;
    const existing = await fs.getDoc(fs.doc(state.fb.db, "rooms", roomId, "messages", id));
    if (!existing.exists()) await writeFirebaseMessage(message, roomId);
    else {
      const saved = existing.data();
      if (saved.senderId !== message.senderId || saved.text !== message.text) throw new Error("저장된 메시지와 내용이 다릅니다.");
    }
    const records = store.get(KEYS.failedMessages, {});
    records[key] = (records[key] || []).filter(item => item.id !== id);
    store.set(KEYS.failedMessages, records);
    const sent = { ...message, failed: false };
    if (!(state.messages[roomId] || []).some(item => item.id === id)) {
      (state.pendingMessages[roomId] ??= new Map()).set(id, sent);
    }

    toast("전송을 확인했어요.");
  } catch (error) {
    toast(`재전송 실패 · ${error.message}`, 4000);
  } finally {
    state.retrying.delete(id);
    if (state.room === roomId) renderMessages();
  }
}

function roomClearKey(roomId) {
  const project = state.fb.status === "live" ? state.fb.projectId : "local";
  return `${project}/${roomId}`;
}

// Older GPT/Claude writers omitted replyToId. Resolve only an unambiguous turn in this room.
function linkLegacyReplies(rows) {
  const explicit = new Set(rows.filter(row => row.replyToId && !row.failed)
    .map(row => row.replyToId + "/" + row.senderId));
  const models = ["gpt", "claude"];
  const pending = { gpt: [], claude: [] };
  return rows.map(row => {
    if (row.senderId === "me" || (memberById(row.senderId)?.pickleId && !row.replyToId)) {
      const targets = callTargets(row);
      for (const id of models) {
        if (targets.some(member => member.id === id) && !explicit.has(row.id + "/" + id)) {
          pending[id].push(row);
        } else if (row.senderId === "me") {
          pending[id] = [];
        }
      }
    }
    if (!models.includes(row.senderId) || row.failed || row.replyToId) return row;
    const candidates = pending[row.senderId].filter(call =>
      row.createdAt >= call.createdAt && row.createdAt - call.createdAt <= 10 * 60000);
    pending[row.senderId] = candidates;
    if (candidates.length !== 1) return row;
    pending[row.senderId] = [];
    return { ...row, replyToId: candidates[0].id };
  });
}

function visibleRoomMessages(roomId) {
  if (state.fb.db && !state.historyReady) return [];
  const shared = state.fb.db ? state.sharedHistory[roomId] : null;
  const deletedIds = new Set(shared?.ids || []);
  const rows = linkLegacyReplies(messagesForRoom(roomId));
  const parents = new Map(rows.map(row => [row.id, row]));
  let lastCall;
  const messages = rows.filter(row => {
    if (row.senderId === "me") {
      lastCall = row;
      return true;
    }
    if (!row.replyToId && lastCall && /^(?:제가 아닙니다|저를 부르신 게 아닙니다|제 호출이 아닙니다)[.!。\s]*$/.test(String(row.text || "").trim())) {
      const intended = callTargets(lastCall);
      if (intended.length && !intended.some(member => member.id === row.senderId)) return false;
    }
    const parent = parents.get(row.replyToId);
    if (!parent || parent.senderId !== "me") return true;
    const targets = callTargets(parent);
    return !targets.length || targets.some(member => member.id === row.senderId);
  }).filter(message =>
    !deletedIds.has(message.id) && (!shared?.before || message.createdAt > shared.before));
  const cleared = store.get(KEYS.clearedRooms, {})[roomClearKey(roomId)];
  if (!cleared) return messages;
  const hiddenIds = new Set(cleared.ids);
  return messages.filter(message => message.createdAt >= cleared.at && !hiddenIds.has(message.id));
}

function changeRoomHistory(roomId, clear) {
  const records = store.get(KEYS.clearedRooms, {});
  const key = roomClearKey(roomId);
  if (clear) records[key] = {
    at: Date.now(),
    ids: messagesForRoom(roomId).map(message => message.id)
  };
  else delete records[key];
  store.set(KEYS.clearedRooms, records);
  if (roomId === state.room) {
    renderMessages();
    scrollChatToBottom();
  }
}

function normalizeChatHistory(value) {
  const parsed = parseJsonField(value);
  return {
    before: messageTimestamp(parsed?.before),
    ids: Array.isArray(parsed?.ids) ? parsed.ids.filter(id => typeof id === "string") : []
  };
}

function subscribeSharedHistory() {
  const db = state.fb.db, fs = window.__aiOfficeFs;
  state.historyUnsub = fs.onSnapshot(fs.doc(db, "office", "dashboard"), snap => {
    if (state.fb.db !== db) return;
    const first = !state.historyReady;
    const data = snap.exists() ? snap.data() : {};
    state.pollChecks = Object.fromEntries(Object.entries(data).filter(([key]) => key.startsWith("_check_")).map(([key, value]) => [key, parseJsonField(value)]));
    updateInviteRegistry(db, data._museInvites);
    syncPickles(data._pickleAccounts);
    applyAgentDirectory(data._agentDirectory);
    state.sharedHistory = Object.fromEntries(DATA.rooms.map(room => [room.id,
      normalizeChatHistory(data[`_chatHistory_${room.id}`])]));
    state.historyReady = true;
    if (first) discoverAgents([...Object.values(state.messages).flat(), ...Object.values(state.presenceRooms).flat()]);
    renderMessages();
    if (first) revealNewMessages(new Set(visibleRoomMessages(state.room).slice(0, -1).map(message => message.id)));
    updateChatFade();
  }, err => {
    if (state.fb.db !== db) return;
    console.warn("[AI Office] 대화 삭제 동기화 실패:", err);
    toast("삭제 기록을 불러오지 못했어요. 새로고침해 주세요.");
  });
}

async function updateSharedHistory(roomId, action, ids = []) {
  if (!state.fb.db || !state.historyReady) throw new Error("실시간 연결을 확인해 주세요.");
  const db = state.fb.db, fs = window.__aiOfficeFs;
  const ref = fs.doc(db, "office", "dashboard");
  const field = `_chatHistory_${roomId}`;
  if (action === "restore") {
    await fs.setDoc(ref, { [field]: {} }, { mergeFields: [field] });
  } else {
    const history = { ids: fs.arrayUnion(...ids) };
    if (action === "all") history.before = fs.serverTimestamp();
    await fs.setDoc(ref, { [field]: history }, { merge: true });
  }
  if (state.fb.db === db) {
    renderMessages();
    updateChatFade();
  }
}

async function deleteRoomMessages(action) {
  if (state.historyBusy) return;
  const roomId = state.room, room = roomById(roomId);
  const ids = action === "all" ? visibleRoomMessages(roomId).map(message => message.id) : [...state.selectedMessages];
  if (!ids.length) return;
  const scope = state.fb.db ? "모든 기기에서" : "이 기기에서";
  if (!window.confirm(`${room.name} ${action === "all" ? "전체 대화" : `선택한 대화 ${ids.length}개`}를 ${scope} 삭제할까요? 대화 삭제 메뉴에서 복원할 수 있어요.`)) return;
  state.historyBusy = true;
  $("#chatDeleteSelected").disabled = true;
  try {
    if (state.fb.db) await updateSharedHistory(roomId, action, ids);
    else {
      const records = store.get(KEYS.clearedRooms, {}), key = roomClearKey(roomId);
      const previous = records[key] || {};
      records[key] = { at: action === "all" ? Date.now() : (previous.at || 0), ids: [...new Set([...(previous.ids || []), ...ids])] };
      store.set(KEYS.clearedRooms, records);
    }
    state.selectingMessages = false;
    state.selectedMessages.clear();
    closeSheets();
    renderMessages();
    toast(`${scope} 대화를 삭제했어요.`);
  } catch (err) { toast("삭제하지 못했어요. 연결을 확인하고 다시 시도해 주세요."); }
  finally { state.historyBusy = false; renderMessageSelection(); }
}

function openRoomHistory() {
  const room = roomById(state.room);
  const cleared = store.get(KEYS.clearedRooms, {})[roomClearKey(room.id)];
  $("#roomHistoryTitle").textContent = `${room.name} 대화 관리`;
  $("#roomHistoryClear").disabled = !visibleRoomMessages(room.id).length;
  const shared = state.sharedHistory[room.id];
  $("#roomHistoryHint").textContent = state.fb.db
    ? "현재 방에서 삭제한 대화는 PC·폰에 함께 반영됩니다. 원본은 보관되며 복원할 수 있어요."
    : "로컬 모드에서는 이 기기에만 적용됩니다. PC·폰 공통 삭제는 실시간 연결 후 사용할 수 있어요.";
  $("#roomHistorySelect").disabled = !visibleRoomMessages(room.id).length;
  $("#roomHistoryRestore").hidden = !cleared && !shared?.before && !shared?.ids?.length;
  $("#roomHistoryClear").onclick = () => deleteRoomMessages("all");
  $("#roomHistoryRestore").onclick = async () => {
    if (state.historyBusy) return;
    if (!window.confirm(`${room.name}의 삭제한 대화를 ${state.fb.db ? "모든 기기에서" : "이 기기에서"} 복원할까요?`)) return;
    state.historyBusy = true;
    try {
      if (state.fb.db) await updateSharedHistory(room.id, "restore");
      changeRoomHistory(room.id, false);
      closeSheets();
      toast("삭제한 대화를 복원했어요.");
    } catch (err) { toast("복원하지 못했어요. 연결을 확인해 주세요."); }
    finally { state.historyBusy = false; }
  };
  openSheet("#roomHistorySheet");
}

function messageName(message, profile = profileOf(message.senderId)) {
  return message.senderId === "me" ? "나" : (profile?.name || message.senderName || "AI");
}

function setChatSearch(open, restoreFocus = false) {
  const input = $("#chatSearchInput");
  $("#chatSearch").hidden = !open;
  $("#chatSearchBtn").setAttribute("aria-expanded", String(open));
  if (open) input.focus();
  else {
    input.value = "";
    if (restoreFocus) $("#chatSearchBtn").focus();
  }
}

function jumpToReplySource(id) {
  const find = () => $$(".message", $("#chatList")).find(message => message.dataset.id === id);
  let source = find();
  if (!source) {
    const message = visibleRoomMessages(state.room).find(message => message.id === id);
    if (!message) return;
    if ($("#chatSearchInput").value.trim()) setChatSearch(false);
    if (!(message.mentions || []).length) setMentionFilter(false);
    renderMessages();
    source = find();
  }
  if (!source) return;
  source.focus({ preventScroll: true });
  source.scrollIntoView({ block: "center" });
}

function renderMessageSelection() {
  const visibleIds = new Set(visibleRoomMessages(state.room).map(message => message.id));
  for (const id of state.selectedMessages) if (!visibleIds.has(id)) state.selectedMessages.delete(id);
  $("#chatSelection").hidden = !state.selectingMessages;
  $("#chatSelectionCount").textContent = `${state.selectedMessages.size}개 선택`;
  $("#chatDeleteSelected").disabled = state.historyBusy || !state.selectedMessages.size;
}

function renderMessages() {
  renderMessageSelection();
  if (!$("#roomHistorySheet").hidden) {
    const hasMessages = visibleRoomMessages(state.room).length > 0;
    $("#roomHistoryClear").disabled = state.historyBusy || !hasMessages;
    $("#roomHistorySelect").disabled = state.historyBusy || !hasMessages;
    const shared = state.sharedHistory[state.room];
    const local = store.get(KEYS.clearedRooms, {})[roomClearKey(state.room)];
    $("#roomHistoryRestore").hidden = !local && !shared?.before && !shared?.ids?.length;
  }
  if (!$("#agentStatusSheet").hidden) renderAgentStatus();
  const scroll = $("#chatScroll");
  const top = scroll.scrollTop || 0;
  const rect = scroll.getBoundingClientRect?.();
  const anchor = rect && $$(".message", $("#chatList")).find(message => message.getBoundingClientRect().bottom > rect.top);
  const offset = anchor ? anchor.getBoundingClientRect().top - rect.top : 0;
  renderMessageList();
  const replacement = anchor && $$(".message", $("#chatList")).find(message => message.dataset.id === anchor.dataset.id);
  scroll.scrollTop = replacement ? top + replacement.getBoundingClientRect().top - scroll.getBoundingClientRect().top - offset : top;
}

function revealNewMessages(previousIds) {
  if ($("#chatSearchInput").value.trim()) return;
  const scroll = $("#chatScroll");
  const firstNew = $$(".message", $("#chatList")).find(message => !previousIds.has(message.dataset.id));
  if (!firstNew) return;
  scroll.scrollTop += Math.min(
    scroll.scrollHeight - scroll.clientHeight - scroll.scrollTop,
    firstNew.getBoundingClientRect().top - scroll.getBoundingClientRect().top - 12
  );
  updateChatFade();
}

function renderMessageList() {
  const list = visibleRoomMessages(state.room);
  const box = $("#chatList");
  const query = $("#chatSearchInput").value.trim().normalize("NFC").toLowerCase();
  let shown = list;
  const threadSource = list.find(message => message.id === state.threadId);
  if (state.threadId && !threadSource) state.threadId = "";
  $("#threadBar").hidden = !state.threadId;
  if (state.threadId) shown = list.filter(message => message.id === state.threadId || message.replyToId === state.threadId);
  if (state.mentionOnly) shown = shown.filter(m => (m.mentions || []).length > 0);
  if (query) {
    shown = shown.filter(message => [message.text, messageName(message), message.senderName, message.attachment?.name]
      .some(value => String(value ?? "").normalize("NFC").toLowerCase().includes(query)));
  }
  $("#chatSearchStatus").textContent = query ? `검색 결과 ${shown.length}건 · 불러온 대화 기준` : "불러온 대화에서 검색";

  if (!shown.length) {
    const r = roomById(state.room);
    if (query) {
      box.innerHTML = '<div class="chat-empty">검색어와 일치하는 메시지가 없어요.</div>';
    } else if (state.mentionOnly) {
      box.innerHTML = `<div class="chat-empty">아직 멘션된 메시지가 없어요.<br>@all 로 지시를 남겨 보세요.</div>`;
    } else {
    if (state.fb.db && !state.historyReady) {
      box.innerHTML = '<div class="chat-empty">대화 기록 동기화 중…</div>';
      return;
    }
    const shared = state.sharedHistory[state.room];
    if (state.fb.db && (shared?.before || shared?.ids?.length)) {
      box.innerHTML = '<div class="chat-empty">삭제한 대화는 모든 기기에서 표시되지 않아요.<br>새 메시지는 여기에 표시됩니다.</div>';
      return;
    }
    const workerOn = workerReady();
      const cleared = store.get(KEYS.clearedRooms, {})[roomClearKey(state.room)];
      if (cleared) {
        box.innerHTML = '<div class="chat-empty">이 기기에서 대화를 삭제했어요.<br>새 메시지는 여기에 표시됩니다.</div>';
        return;
      }
      box.innerHTML = `
        <div class="chat-welcome">
          <div class="cw-emoji">${r.emoji}</div>
          <div class="cw-title">${esc(r.name)}에 오셨습니다</div>
          <div class="cw-desc">${esc(r.note)}<br>@all 을 쓰면 전체 호출을 남겨요. 답변은 연결된 AI가 보내요.</div>
          <div class="cw-chips" hidden>
            <button class="cw-chip" data-quick="@all 오늘 할 일 세 가지로 정리해 줘" type="button">@all 오늘 할 일 정리</button>
            <button class="cw-chip" data-quick="@피클 아침 브리핑 요약해 줘" type="button">@피클 브리핑</button>
            <button class="cw-chip" data-quick="@피클1 스레드 점검하고 보고해 줘" type="button">@피클1 스레드 점검</button>
            ${workerOn ? `<button class="cw-chip" data-quick="@GPT 오늘 할 일 세 가지로 정리해 줘" type="button">@GPT 답받기</button>` : ""}
          </div>
          <div class="cw-note">${state.fb.status === "live" ? "⚡ 실시간 연결됨" : "📱 로컬 모드 · 이 기기에만 저장"} · rooms/${esc(state.room)}/messages${workerOn ? " · 🤖 @GPT/@Claude 응답 ON" : ""}</div>
        </div>`;
      $$("[data-quick]", box).forEach(btn => {
        btn.addEventListener("click", () => {
          const input = $("#composerInput");
          addComposerText(btn.dataset.quick);
        });
      });
    }
    return;
  }

  const byId = new Map(list.map(message => [message.id, message]));
  let lastDate = "";
  const html = shown.map(m => {
    const mem = profileOf(m.senderId) || { name: m.senderName, color: "me", badge: "" };
    const name = messageName(m, mem);
    const color = mem.color || "me";
    const mine = m.senderId === "me";
    const dateKey = new Date(m.createdAt).toDateString();
    let divider = "";
    if (dateKey !== lastDate) {
      lastDate = dateKey;
      divider = `<div class="date-divider"><span>${fmtDateDivider(m.createdAt)}</span></div>`;
    }
    const badge = m.senderId === "me" ? "" : `<span class="msg-badge">${esc(mem.badge === "연결 전" ? (mem.service || "AI") : (mem.badge || "AI"))}</span>`;
    const replies = list.filter(message => message.replyToId === m.id && !message.failed);
    const attach = m.attachment ? `
      <div class="msg-attach">${m.attachment.dataUrl && String(m.attachment.type || "").startsWith("image/")
        ? `<img src="${m.attachment.dataUrl}" alt="${esc(m.attachment.name || "첨부 이미지")}" />`
        : `📎 ${esc(m.attachment.name || "첨부 파일")}`}</div>` : "";
    const source = m.replyToId && byId.get(m.replyToId);
    const reply = source ? `
      <button class="msg-reply" type="button" data-reply-source="${esc(source.id)}">
        <strong>${source.senderId === "me" ? "내 메시지 원문 보기" : `${esc(messageName(source))} 원문 보기`}</strong>
        <span>${esc(String(source.text || source.attachment?.name || "").slice(0, 160))}</span>
      </button>` : m.replyToId ? '<div class="msg-reply-unavailable">현재 대화에서 원문을 볼 수 없어요</div>' : "";
    return `${divider}
      <div class="message ${mine ? "mine" : ""}" data-id="${esc(m.id)}" tabindex="-1">
        ${state.selectingMessages ? `<label class="message-select"><input type="checkbox" data-select-message="${esc(m.id)}" aria-label="${esc(name)} 메시지 선택" ${state.selectedMessages.has(m.id) ? "checked" : ""}></label>` : ""}
        <div class="msg-avatar avatar-${color}">${esc(mem.avatarText || name.slice(0, 1))}</div>
        <div class="msg-body">
          <div class="msg-top">
            <span class="msg-name">${esc(name)}</span>${badge}
            <span class="msg-time">${fmtTime(m.createdAt)}</span>

            ${m.failed ? `<span class="msg-time">· 전송 실패</span>
              <button class="message-action" type="button" data-retry-msg="${esc(m.id)}" ${state.retrying.has(m.id) ? "disabled" : ""}>${state.retrying.has(m.id) ? "전송 확인 중…" : "다시 보내기"}</button>
              <button class="failed-message-btn" type="button" data-recover-msg="${esc(m.id)}">입력창으로</button>` : ""}
          </div>
          ${reply}
          <div class="bubble"><span class="${mine ? "" : "reply-text"} ${expandedReplies.has(m.id) ? "expanded" : ""}">${highlightMentions(esc(m.text))}</span>${attach}</div>
          ${callMarkup(m, replies)}
          ${mine ? "" : `<button type="button" class="message-action" data-fold="${esc(m.id)}" aria-expanded="${expandedReplies.has(m.id)}" hidden>${expandedReplies.has(m.id) ? "접기" : "더 보기"}</button>`}
          ${replies.length && !callTargets(m).length ? `<button type="button" class="message-action" data-thread="${esc(m.id)}">답변 ${replies.length}개 모아보기</button>` : ""}
          ${!mine ? `<button type="button" class="message-action" data-download-msg="${esc(m.id)}">MD 저장</button>` : ""}
        </div>
      </div>`;
  }).join("");
  box.innerHTML = html;
  updateFoldButtons();
}

function updateFoldButtons() {
  for (const button of $$("[data-fold]", $("#chatList"))) {
    const body = button.closest(".msg-body")?.querySelector(".reply-text");
    if (!body) continue;
    const id = button.dataset.fold;
    const open = expandedReplies.has(id);
    if (!open && body.scrollHeight > body.clientHeight + 1) foldableReplies.add(id);
    const show = open || foldableReplies.has(id);
    button.hidden = !show;
    button.setAttribute("aria-expanded", String(open));
    if (!show) continue;
    let extra = 0;
    if (!open) {
      const lineHeight = parseFloat(getComputedStyle(body).lineHeight) || 0;
      if (lineHeight > 0) extra = Math.max(0, Math.round(body.scrollHeight / lineHeight) - 4);
    }
    button.textContent = open ? "접기" : `더 보기${extra > 0 ? ` +${extra}줄` : ""}`;
    const bubble = body.closest(".bubble");
    if (bubble) bubble.classList.toggle("is-clamped", !open && show);
  }
}

function highlightMentions(safeText) {
  return safeText.replace(/@(?:\[[\p{L}\p{N}_.-]+\]|[가-힣A-Za-z0-9_]+)/gu, match =>
    parseMentions(match).length ? `<span class="mention">${match}</span>` : match);
}

function scrollChatToBottom(smooth) {
  const el = $("#chatScroll");
  if (!el) return;
  el.scrollTo({ top: el.scrollHeight, behavior: smooth ? "smooth" : "auto" });
  updateChatFade();
}
function updateChatFade() {
  const el = $("#chatScroll");
  if (!el) return;
  el.classList.toggle("scrolled", el.scrollTop > 3);
  $("#chatLatestBtn").hidden = Boolean($("#chatSearchInput").value.trim()) || isNearChatBottom();
}

function isNearChatBottom(distance = 180) {
  const el = $("#chatScroll");
  return !el || !el.clientHeight || el.scrollHeight - el.scrollTop - el.clientHeight < distance;
}

function setMentionFilter(active) {
  state.mentionOnly = active;
  state.roomMentionFilters[state.room] = active;
  $("#mentionFilter").classList.toggle("on", active);
  $("#mentionFilter").setAttribute("aria-pressed", String(active));
}

function switchRoom(roomId) {
  if (!DATA.rooms.some(room => room.id === roomId)) return;
  if (state.room === roomId) {
    if (state.tab === "chat") showView("meeting");
    return;
  }
  saveDraft();
  state.roomAttachments[state.room] = state.pendingAttachment;
  state.room = roomId;
  state.threadId = "";
  state.selectingMessages = false;
  state.selectedMessages.clear();
  setChatSearch(false);
  setMentionFilter(Boolean(state.roomMentionFilters[roomId]));
  updateAiTyping();
  restoreDraft();
  updateComposerPlaceholder();
  store.set(KEYS.room, roomId);
  renderRoomTabs();
  if (state.fb.status === "live" && state.fb.db) {
    subscribeRoom();
  }
  renderRoomStatus();
  renderMessages();
  scrollChatToBottom();
  if (state.tab === "chat") showView("meeting");
}

/* ── 뷰 전환 ─────────────────────────────────────────── */
function showView(name) {
  state.view = name;
  $("#lottoToggle").textContent = name === "lotto" ? "회의실" : "로또";
  $$(".view").forEach(v => { v.hidden = v.dataset.view !== name; });
  $$(".nav-item").forEach(b => {
    const active = b.dataset.view === name;
    b.classList.toggle("active", active);
    if (active) b.setAttribute("aria-current", "page");
    else b.removeAttribute("aria-current");
  });
  if (!["bots", "memos"].includes(name)) state.lastNav = name;
  if (name === "meeting") requestAnimationFrame(updateFoldButtons);
  if (name === "map" && !$("#mapBody").children.length) renderMap();
  if (name === "dashboard" && !$("#dashboardBody").children.length) renderDashboard();
  if (name === "calendar" && !$("#calendarBody").children.length) renderCalendar();
  if (name === "limits" && !$("#limitsBody").children.length) renderLimits();
  if (name === "lotto" && !$("#lottoBody").children.length) renderLotto();
}

function setTab(tab) {
  state.tab = tab;
  $$(".tab-item").forEach(b => {
    const active = b.dataset.tab === tab;
    b.classList.toggle("active", active);
    if (active) b.setAttribute("aria-current", "true");
    else b.removeAttribute("aria-current");
  });
  const nav = $("#navGrid");
  if (tab === "chat") {
    nav.hidden = false;
    nav.style.display = "";
    showView(state.lastNav || "meeting");
  } else {
    nav.hidden = true;
    nav.style.display = "none";
    if (tab === "bots") { renderBots(); showView("bots"); }
    if (tab === "memos") { renderMemos(); showView("memos"); }
  }
}

/* ── 맵 ──────────────────────────────────────────────── */
function renderMap() {
  const totalOn = DATA.members.filter(m => m.status === "online").length;
  const roomsHtml = DATA.rooms.map(r => {
    const seats = (r.members || []).map(id => {
      const p = profileOf(id); if (!p) return "";
      return `<span class="seat"><span class="mini-avatar avatar-${p.color}">${esc(p.avatarText)}</span>${esc(p.name)}<i class="live-dot ${p.status}"></i></span>`;
    }).join("");
    return `
      <button class="map-room ${r.id === state.room ? "here" : ""}" data-open-room="${r.id}" type="button">
        <div class="map-room-head">
          <span class="map-room-name">${r.emoji} ${esc(r.name)}</span>
          <span class="map-room-desc">${esc(r.desc)}</span>
          <span class="on-badge">ON ${r.on}</span>
        </div>
        <div class="seats">${seats}</div>
      </button>`;
  }).join("");

  const locations = DATA.members.map(m => {
    const p = profileOf(m.id);
    const room = roomById(p.room);
    const stText = p.status === "online" ? "활동 중" : p.status === "idle" ? "대기" : "자리 비움";
    return `
      <div class="loc-row">
        <div class="loc-avatar avatar-${p.color}">${esc(p.avatarText)}</div>
        <div class="loc-main">
          <div class="loc-name">${esc(p.name)} <span class="live-dot ${p.status}" style="display:inline-block;width:6px;height:6px;border-radius:50%;background:${p.status === "online" ? "var(--mint)" : p.status === "idle" ? "#E3B25F" : "#B9AB98"}"></span></div>
          <div class="loc-sub">${esc(p.role)} · ${stText} · ${esc(p.lastSeen || "")}</div>
        </div>
        <button class="loc-room" data-open-room="${p.room}" type="button">${room.emoji} ${esc(room.name)}</button>
      </div>`;
  }).join("");

  $("#mapBody").innerHTML = `
    <div class="page-head">
      <div><div class="page-title">오피스 맵</div><div class="page-sub">누가 어느 방에 있는지 한눈에</div></div>
      <span class="page-chip">${totalOn}명 활동 중</span>
    </div>
    <div class="map-layout">
    <div class="map-hero">
      <div class="map-hero-top">
        <h3>3F · 디지털노마드</h3>
        <span class="floor-tag">멤버 ${DATA.members.length}</span>
      </div>
      <div class="map-hero-sub">지금 <b>${totalOn}명</b>이 근무 중이에요 · 방을 누르면 바로 입장</div>
      <div class="map-rooms">${roomsHtml}</div>
      <div class="corridor">CORRIDOR · 복도</div>
      <div class="map-legend">
        <span><i></i>활동 중</span><span><i class="idle"></i>대기</span><span><i class="away"></i>자리 비움</span>
      </div>
    </div>
    <div class="map-side">
      <div class="section-title">멤버 위치 <span class="link">탭해서 입장</span></div>
      <div class="card">${locations}</div>
    </div>
    </div>
    <div class="empty-hint">방 배치는 노션 「AI 협의실」 구성과 같은 6명 기준이에요.</div>`;

  $$("[data-open-room]", $("#mapBody")).forEach(el => {
    el.addEventListener("click", () => {
      const id = el.dataset.openRoom;
      setTab("chat");
      switchRoom(id);
    });
  });
}

/* ── 대시보드 ────────────────────────────────────────── */
function renderDashboard() {
  const groups = [
    { key: "프로젝트", title: "프로젝트" },
    { key: "판매", title: "부업 · 판매" },
    { key: "공모전", title: "공모전" },
    { key: "혜택", title: "혜택 · 응모" },
    { key: "채널", title: "채널" },
    { key: "상품", title: "다음 상품" }
  ];
  const cardHtml = (d) => `
    <div class="card dash-card">
      <div class="dash-top">
        <div class="dash-icon">${esc(d.icon)}</div>
        <div style="min-width:0">
          <div class="dash-title">${esc(d.title)}</div>
          <div class="dash-sub">${esc(d.sub)}</div>
        </div>
        <span class="status-pill tone-${esc(d.tone)}">${esc(d.status)}</span>
      </div>
      <div class="facts">
        ${(d.facts || []).map(f => `<div class="fact"><b>${esc(f[0])}</b><span>${esc(f[1])}</span></div>`).join("")}
      </div>
      ${d.note ? `<div class="dash-note">💡 ${esc(d.note)}</div>` : ""}
    </div>`;

  const html = groups.map(g => {
    const items = DATA.dashboard.filter(d => d.group === g.key);
    if (!items.length) return "";
    return `<section class="dash-group"><div class="section-title">${g.title}</div><div class="dash-grid">${items.map(cardHtml).join("")}</div></section>`;
  }).join("");

  $("#dashboardBody").innerHTML = `
    <div class="page-head">
      <div><div class="page-title">대시보드</div><div class="page-sub">${todayLabel()} · 재찬님${officeStamp("dashboard")}</div></div>
      <span class="page-chip">${esc((state.office.dashboard && state.office.dashboard._chip) || (state.fb.status === "live" ? "실시간" : "기본값"))}</span>
    </div>
    <div class="kpi-row">
      ${DATA.kpis.map(k => `<div class="kpi ${esc(k.tone)}"><div class="kpi-value">${esc(k.value)}<small>${esc(k.unit)}</small></div><div class="kpi-label">${esc(k.label)}</div></div>`).join("")}
    </div>
    <div class="dash-groups">${html}</div>
    <div class="empty-hint">${state.office.dashboard ? "피클·Claude 등이 office/dashboard 에 올린 최신 값이에요." : "아직 AI가 올린 값이 없어 기본값을 보여 줘요. 회의실에서 \"대시보드 갱신해\"라고 지시하세요."}</div>`;
}

/* ── 캘린더 ──────────────────────────────────────────── */
function renderCalendar() {
  const days = DATA.calendar.map(day => {
    const [mm, dd] = day.date.split("-");
    const items = day.items.map(it => `
      <div class="cal-item ${it.strong ? "strong" : ""}">
        <span class="cal-time">${esc(it.time)}</span>
        <span class="cal-title">${esc(it.title)}</span>
        <span class="tag tag-${esc(it.tone)}">${esc(it.tag)}</span>
      </div>`).join("");
    return `
      <div class="day ${day.today ? "today" : ""}">
        <div class="day-date">
          <div class="date-pill"><b>${esc(dd)}</b><span>${esc(day.weekday)}</span></div>
        </div>
        <div class="day-items">${items}</div>
      </div>`;
  }).join("");

  $("#calendarBody").innerHTML = `
    <div class="page-head">
      <div><div class="cal-month">11월 <small>2026</small></div><div class="page-sub">주요 일정 · 마감일 타임라인${officeStamp("calendar")}</div></div>
      <span class="page-chip">D-5 공모전</span>
    </div>
    <div class="card" style="padding:14px 13px 2px">
      ${days}
    </div>
    <div class="empty-hint">발표일은 응모처 공지에 따라 하루 정도 달라질 수 있어요.</div>`;
}

/* ── AI 한도 ─────────────────────────────────────────── */
function renderLimits() {
  const limitRows = state.limits.map(l => {
    const pct = Math.max(0, Math.min(100, Number(l.used) || 0));
    const cls = pct >= 85 ? "hot" : pct >= 65 ? "warn" : "";
    const p = profileOf(l.id);
    return `
      <div class="card limit-card">
        <div class="limit-avatar avatar-${p ? p.color : "me"}">${esc(p ? p.avatarText : l.icon)}</div>
        <div class="limit-info">
          <div class="limit-head">
            <span class="limit-name">${esc(l.name)}</span>
            <span class="limit-sub">${esc(l.sub)}</span>
            <span class="limit-pct">${pct}%</span>
          </div>
          <div class="bar ${cls}"><i style="width:${pct}%"></i></div>
          <textarea class="limit-note" data-limit-note="${esc(l.id)}" rows="1">${esc(l.note || "")}</textarea>
        </div>
      </div>`;
  }).join("");

  const channelRows = state.channels.map(c => `
    <div class="channel-row">
      <span class="channel-icon">${esc(c.icon)}</span>
      <div class="channel-main">
        <div class="channel-name">${esc(c.name)}</div>
        <div class="channel-rule">${esc(c.rule)}</div>
      </div>
      <span class="status-pill tone-${esc(c.tone)}">${esc(c.status)}</span>
    </div>`).join("");

  $("#limitsBody").innerHTML = `
    <div class="page-head">
      <div><div class="page-title">AI 한도</div><div class="page-sub">AI별 사용량 · 채널별 주의 메모${officeStamp("limits")}</div></div>
      <span class="page-chip">${state.fb.status === "live" ? "실시간 · 수정 가능" : "직접 수정 가능"}</span>
    </div>
    <div class="section-title">AI별</div>
    <div class="limit-grid">${limitRows}</div>
    <div class="section-title">채널별</div>
    <div class="card">${channelRows}</div>
    <div class="empty-hint">${state.fb.status === "live" ? "메모 칸을 고치면 폰·PC 모두에 반영돼요. %는 각 AI가 office/limits 에 보고하면 바뀌어요." : "메모 칸을 눌러 고치면 이 기기에 저장돼요."}</div>`;

  $$("[data-limit-note]", $("#limitsBody")).forEach(el => {
    el.addEventListener("change", () => {
      const l = state.limits.find(x => x.id === el.dataset.limitNote);
      if (l) l.note = el.value.trim();
      store.set(KEYS.limits, state.limits);
      if (l && state.fb.status === "live") {
        const prev = parseJsonField(state.office.limits && state.office.limits[l.id]) || {};
        writeOfficeField("limits", l.id, Object.assign({}, prev, { note: l.note }))
          .then(() => toast("메모를 저장했어요 · 모든 기기에 반영"))
          .catch(e => toast("DB 저장 실패 — 이 기기에만 저장됐어요", 3000));
      } else toast("메모를 저장했어요");
    });
  });
}

/* ── 로또 ────────────────────────────────────────────── */
function ballClass(n) {
  if (n <= 10) return "b1";
  if (n <= 20) return "b2";
  if (n <= 30) return "b3";
  if (n <= 40) return "b4";
  return "b5";
}
function drawLotto() {
  const pool = Array.from({ length: 45 }, (_, i) => i + 1);
  const picked = [];
  while (picked.length < 6) {
    const idx = Math.floor(Math.random() * pool.length);
    picked.push(pool.splice(idx, 1)[0]);
  }
  state.lotto.current = picked.sort((a, b) => a - b);
  store.set(KEYS.lotto, state.lotto);
  renderLotto();
}
function saveLotto() {
  if (!state.lotto.current || state.lotto.current.length !== 6) { toast("먼저 번호를 뽑아 주세요"); return; }
  state.lotto.saved = state.lotto.saved || [];
  state.lotto.saved.unshift({ numbers: state.lotto.current.slice(), at: Date.now() });
  state.lotto.saved = state.lotto.saved.slice(0, 20);
  store.set(KEYS.lotto, state.lotto);
  renderLotto();
  toast("행운 번호를 저장했어요 🍀");
}

function renderLotto() {
  const cur = state.lotto.current || [];
  const balls = cur.length
    ? cur.map(n => `<div class="ball ${ballClass(n)}">${n}</div>`).join("")
    : Array.from({ length: 6 }, () => `<div class="ball empty">?</div>`).join("");
  const saved = (state.lotto.saved || []).map((s, i) => `
    <div class="saved-set">
      <div class="saved-balls">${s.numbers.map(n => `<span class="mini-ball ${ballClass(n)}">${n}</span>`).join("")}</div>
      <span class="saved-date">${new Date(s.at).toLocaleDateString("ko-KR", { month: "2-digit", day: "2-digit" })}</span>
      <button class="icon-btn" data-del-lotto="${i}" type="button" aria-label="삭제">✕</button>
    </div>`).join("");

  $("#lottoBody").innerHTML = `
    <div class="page-head">
      <div><div class="page-title">로또</div><div class="page-sub">행운 번호 추천 · 재미로만!</div></div>
      <span class="page-chip">6 / 45</span>
    </div>
    <div class="lotto-layout">
    <div class="card lotto-card">
      <div class="lotto-title">🍀 오늘의 행운 번호</div>
      <div class="lotto-sub">${cur.length ? "마음에 들면 저장해 두세요" : "버튼을 눌러 번호를 뽑아 보세요"}</div>
      <div class="balls">${balls}</div>
      <div class="lotto-actions">
        <button class="btn btn-primary" id="lottoDrawBtn" type="button">🎲 번호 뽑기</button>
        <button class="btn btn-ghost" id="lottoSaveBtn" type="button">저장</button>
      </div>
    </div>
    <div class="lotto-side">
      <div class="section-title">저장한 번호 <span class="link">${(state.lotto.saved || []).length}개</span></div>
      <div class="card">${saved || `<div class="empty-hint">저장한 번호가 아직 없어요.</div>`}</div>
    </div>
    </div>
    <div class="empty-hint">번호는 이 기기에만 저장돼요. 구매는 직접 해 주세요!</div>`;

  $("#lottoDrawBtn").addEventListener("click", drawLotto);
  $("#lottoSaveBtn").addEventListener("click", saveLotto);
  $$("[data-del-lotto]", $("#lottoBody")).forEach(btn => {
    btn.addEventListener("click", () => {
      state.lotto.saved.splice(Number(btn.dataset.delLotto), 1);
      store.set(KEYS.lotto, state.lotto);
      renderLotto();
    });
  });
}

/* ── 봇 ──────────────────────────────────────────────── */
function renderBots() {
  const cards = DATA.members.map(base => {
    const p = profileOf(base.id);
    const st = p.status === "online" ? "활동 중" : p.status === "idle" ? "대기" : "자리 비움";
    return `
      <div class="card bot-card">
        <div class="bot-head">
          <div class="bot-avatar avatar-${p.color}">${esc(p.avatarText)}</div>
          <div style="min-width:0">
            <div class="bot-name">${esc(p.name)} ${p.id === "me" ? "" : `<span class="msg-badge">${esc(p.badge || "AI")}</span>`}</div>
            <div class="bot-role">${esc(p.role)}</div>
          </div>
          <button class="bot-status ${p.status}" data-cycle-status="${p.id}" type="button" title="상태 바꾸기"><i></i>${st}</button>
        </div>
        <div class="bot-desc">${esc(p.detail || "")}</div>
        <div class="bot-chips">${(p.channels || []).map(c => `<span class="bot-chip">${esc(c)}</span>`).join("")}</div>
        <div class="bot-actions">
          ${p.id === "me" ? "" : `<button class="btn btn-primary" data-call="${p.id}" type="button">📣 부르기</button>`}
          <button class="btn btn-ghost" data-profile="${p.id}" type="button">⚙ 프로필</button>
        </div>
      </div>`;
  }).join("");

  $("#botsBody").innerHTML = `
    <div class="page-head">
      <div><div class="page-title">AI 봇</div><div class="page-sub">멤버 6명 · 역할과 상태</div></div>
      <span class="page-chip">전원 호출</span>
    </div>
    <div class="card bots-call-card" style="padding:12px 13px;margin-bottom:10px;display:flex;align-items:center;gap:10px">
      <div style="font-size:20px">📣</div>
      <div style="flex:1;min-width:0">
        <div style="font-size:12.5px;font-weight:800">전원에게 한 번에 지시하기</div>
        <div style="font-size:10.5px;color:var(--text-2);margin-top:2px">@all 로 회의실에 남기면 모두가 봅니다.</div>
      </div>
      <button class="btn btn-primary" id="callAllBtn" type="button" style="height:34px;padding:0 14px;font-size:12px">@all</button>
    </div>
    <div class="bot-grid">${cards}</div>
    <div class="empty-hint">상태 배지를 누르면 활동중 → 대기 → 자리 비움 순으로 바뀌어요.</div>`;

  $$("[data-call]", $("#botsBody")).forEach(btn => {
    btn.addEventListener("click", () => {
      const p = profileOf(btn.dataset.call);
      const room = roomById(p.room);
      setTab("chat");
      switchRoom(room.id);
      addComposerText(`@${mentionName(p)} `, true);
    });
  });
  $$("[data-profile]", $("#botsBody")).forEach(btn => {
    btn.addEventListener("click", () => openBotSheet(btn.dataset.profile));
  });
  $$("[data-cycle-status]", $("#botsBody")).forEach(btn => {
    btn.addEventListener("click", () => {
      const id = btn.dataset.cycleStatus;
      const p = profileOf(id);
      const next = p.status === "online" ? "idle" : p.status === "idle" ? "away" : "online";
      state.profiles[id] = Object.assign({}, state.profiles[id] || {}, { status: next });
      // 멤버 기본값도 즉시 반영(맵·봇 공통)
      const base = memberById(id);
      if (base) base.status = next;
      store.set(KEYS.profiles, state.profiles);
      renderBots();
    });
  });
  $("#callAllBtn").addEventListener("click", () => {
    setTab("chat");
    showView("meeting");
    addComposerText("@all ", true);
  });
}

function openBotSheet(id) {
  const p = profileOf(id);
  if (!p) return;
  $("#botSheetBody").innerHTML = `
    <div class="sheet-label">이름</div>
    <input class="cfg-area" id="botName" style="min-height:0;height:42px;font-family:inherit;font-size:13px" value="${esc(p.name)}" />
    <div class="sheet-label">역할</div>
    <input class="cfg-area" id="botRole" style="min-height:0;height:42px;font-family:inherit;font-size:13px" value="${esc(p.role)}" />
    <div class="sheet-label">설명 · 메모</div>
    <textarea class="cfg-area" id="botDetail" style="min-height:84px;font-family:inherit;font-size:12.5px">${esc(p.detail || "")}</textarea>
    <div class="sheet-label">상태</div>
    <div style="display:flex;gap:6px">
      ${["online", "idle", "away"].map(st => `
        <button class="mention-chip ${p.status === st ? "all" : ""}" data-bot-status="${st}" type="button" style="flex:1;text-align:center">
          ${st === "online" ? "활동 중" : st === "idle" ? "대기" : "자리 비움"}
        </button>`).join("")}
    </div>
    <div class="cfg-actions">
      <button class="btn btn-primary" id="botSave" type="button">저장</button>
      <button class="btn btn-ghost" id="botReset" type="button">기본값</button>
    </div>`;
  let status = p.status;
  $$("[data-bot-status]", $("#botSheetBody")).forEach(btn => {
    btn.addEventListener("click", () => {
      status = btn.dataset.botStatus;
      $$("[data-bot-status]", $("#botSheetBody")).forEach(b => b.classList.toggle("all", b === btn));
    });
  });
  $("#botSave").addEventListener("click", () => {
    const name = $("#botName").value.trim() || p.name;
    const role = $("#botRole").value.trim() || p.role;
    const detail = $("#botDetail").value.trim();
    state.profiles[id] = Object.assign({}, state.profiles[id] || {}, { name, role, detail, status });
    const base = memberById(id);
    if (base) { if (!base.pickleId && base.service !== "Meta Muse") base.name = name; base.role = role; base.detail = detail; base.status = status; }
    store.set(KEYS.profiles, state.profiles);
    closeSheets();
    renderBots();
    renderMapIfVisible();
    toast("프로필을 저장했어요");
  });
  $("#botReset").addEventListener("click", () => {
    delete state.profiles[id];
    store.set(KEYS.profiles, state.profiles);
    closeSheets();
    renderBots();
    toast("기본값으로 되돌렸어요");
  });
  openSheet("#botSheet");
}

/* ── 메모 ────────────────────────────────────────────── */
function renderMemos(editId = null) {
  const editing = state.memos.find(m => m.id === editId);
  const items = state.memos.concat(DATA.memos);
  const cards = items.map(m => {
    const isUser = !!m.user;
    const inner = `
      <div class="memo-icon">${esc(m.icon || "🔗")}</div>
      <div class="memo-title">${esc(m.title)}</div>
      <div class="memo-sub">${esc(m.sub || hostOf(m.url))}</div>
      <span class="memo-tag">${esc(m.tag || "링크")}</span>`;
    const content = /^https?:\/\//i.test(m.url || "")
      ? `<a class="memo-content" href="${esc(m.url)}" target="_blank" rel="noopener noreferrer">${inner}</a>`
      : inner;
    const actions = isUser ? `<div class="memo-actions">
      <button data-edit-memo="${esc(m.id)}" type="button" aria-label="${esc(m.title)} 수정">수정</button>
      <button data-del-memo="${esc(m.id)}" type="button" aria-label="${esc(m.title)} 삭제">삭제</button>
    </div>` : "";
    return `<article class="memo-card">${content}${actions}</article>`;
  }).join("");

  $("#memosBody").innerHTML = `
    <div class="page-head">
      <div><div class="page-title">메모</div><div class="page-sub">노션 · 드라이브 · 공모전 링크</div></div>
      <span class="page-chip">${items.length}개</span>
    </div>
    <div class="memo-grid">${cards}</div>
    <div class="section-title">${editing ? "메모 수정" : "메모 추가"}</div>
    <form class="card memo-form" id="memoForm">
      <div class="field"><label for="memoTitle">제목</label><input id="memoTitle" placeholder="예: 12월 공모전 후보" /></div>
      <div class="field"><label for="memoUrl">링크 (선택)</label><input id="memoUrl" inputmode="url" placeholder="https://" /></div>
      <div class="field"><label for="memoSub">메모 (선택)</label><textarea id="memoSub" rows="2" placeholder="짧은 설명"></textarea></div>
      <div class="cfg-actions">
        <button class="btn btn-primary" id="memoAddBtn" type="submit">${editing ? "수정 저장" : "＋ 저장하기"}</button>
        ${editing ? '<button class="btn btn-ghost" id="memoCancelBtn" type="button">취소</button>' : ""}
      </div>
    </form>
    <div class="empty-hint">내 메모는 이 기기에 저장돼요.</div>`;

  $("#memoForm").addEventListener("submit", event => {
    event.preventDefault();
    saveMemo(editing?.id);
  });
  if (editing) {
    $("#memoTitle").value = editing.title;
    $("#memoUrl").value = editing.url || "";
    $("#memoSub").value = editing.sub || "";
    $("#memoCancelBtn").addEventListener("click", () => renderMemos());
    $("#memoTitle").focus();
  }
  $$("[data-edit-memo]", $("#memosBody")).forEach(btn => {
    btn.addEventListener("click", () => renderMemos(btn.dataset.editMemo));
  });
  $$("[data-del-memo]", $("#memosBody")).forEach(btn => {
    btn.addEventListener("click", () => {
      const memo = state.memos.find(m => m.id === btn.dataset.delMemo);
      if (!memo || !window.confirm(`‘${memo.title}’ 메모를 삭제할까요?`)) return;
      state.memos = state.memos.filter(m => m.id !== btn.dataset.delMemo);
      store.set(KEYS.memos, state.memos);
      renderMemos();
      toast("메모를 지웠어요");
    });
  });
}

function saveMemo(editId) {
  const title = $("#memoTitle").value.trim();
  let url = $("#memoUrl").value.trim();
  const sub = $("#memoSub").value.trim();
  if (!title) { toast("제목을 적어 주세요"); $("#memoTitle").focus(); return; }
  if (url) {
    try {
      if (!/^[a-z][a-z\d+.-]*:\/\//i.test(url)) url = "https://" + url;
      const parsed = new URL(url);
      if (!["http:", "https:"].includes(parsed.protocol) || !parsed.hostname) throw new Error("invalid");
      url = parsed.href;
    } catch {
      toast("올바른 웹 주소를 적어 주세요"); $("#memoUrl").focus(); return;
    }
  }
  const fields = { title, url, sub };
  if (editId) {
    state.memos = state.memos.map(m => m.id === editId ? { ...m, ...fields } : m);
  } else {
    state.memos.unshift({ id: uid(), user: true, icon: "🔗", ...fields, tag: "내 메모" });
  }
  store.set(KEYS.memos, state.memos);
  renderMemos();
  toast(editId ? "메모를 수정했어요" : "메모를 저장했어요");
}

/* ── + 시트 ──────────────────────────────────────────── */
function openPlusSheet() {
  const authors = DATA.members.map(m => {
    const p = profileOf(m.id);
    return `<button class="sheet-row ${state.author === m.id ? "active" : ""}" data-set-author="${m.id}" type="button">
      <span class="r-icon mini-avatar avatar-${p.color}" style="width:26px;height:26px;border-radius:9px;display:grid;place-items:center;font-size:12px;font-weight:800">${esc(p.avatarText)}</span>
      <span><span class="r-title">${esc(p.name)}</span><span class="r-sub">${esc(m.id === "me" ? "대장님으로 보내기" : p.role)}</span></span>
      <span class="r-go">${state.author === m.id ? "✓" : ""}</span>
    </button>`;
  }).join("");

  $("#plusSheetBody").innerHTML = `
    <div class="sheet-label">빠른 템플릿</div>
    <div>${DATA.quickTemplates.map((t, i) => `<button class="template-chip" data-template="${i}" type="button">${esc(t.label)}</button>`).join("")}</div>
    <div class="sheet-label">첨부</div>
    <button class="sheet-row" id="attachFile" type="button">
      <span class="r-icon">🖼️</span><span><span class="r-title">파일 · 이미지</span><span class="r-sub">이미지는 300KB 이하만 미리보기</span></span><span class="r-go">›</span>
    </button>
    <div class="sheet-label">작성자 전환 <span style="font-weight:600;color:var(--muted)">— AI 대신 말할 때</span></div>
    ${authors}`;

  $$("[data-template]", $("#plusSheetBody")).forEach(btn => {
    btn.addEventListener("click", () => {
      const t = DATA.quickTemplates[Number(btn.dataset.template)];
      addComposerText(t.text);
      closeSheets();
    });
  });
  $("#attachFile").addEventListener("click", () => $("#fileInput").click());
  $$("[data-set-author]", $("#plusSheetBody")).forEach(btn => {
    btn.addEventListener("click", () => {
      setAuthor(btn.dataset.setAuthor);
      closeSheets();
    });
  });
  openSheet("#plusSheet");
}

function setAuthor(id) {
  state.author = id;
  store.set(KEYS.author, id);
  updateComposerPlaceholder();
  renderComposerMeta();
}

function updateComposerPlaceholder() {
  const input = $("#composerInput");
  const author = state.author !== "me" && profileOf(state.author);
  input.placeholder = author
    ? `${author.name}(으)로 말하기`
    : "메시지 입력 · @로 AI 호출";
}

function renderComposerMeta() {
  const meta = $("#composerMeta");
  const parts = [];
  if (state.author !== "me") {
    const p = profileOf(state.author);
    if (p) parts.push(`${p.avatarText} ${p.name}(으)로 보내는 중`);
  }
  if (state.pendingAttachment) parts.push(`📎 ${state.pendingAttachment.name}`);
  meta.hidden = parts.length === 0;
  $("#composerMetaText").textContent = parts.join(" · ");
}

function renderMapIfVisible() {
  if (state.view === "map") renderMap();
}

/* ── 설정 모달 ───────────────────────────────────────── */
function agentDisplayName(member) {
  return member.service === "Meta Muse" ? `뮤즈${member.accountNumber}` : member.name;
}

function agentStatus(member) {
  if (state.fb.status !== "live") return { label: "확인 전", detail: "회의실 실시간 연결 후 확인" };
  const messages = Object.values(state.messages).flat().filter(message =>
    message.senderId === member.id && !message.failed && !message.seed);
  const latest = messages.reduce((last, message) =>
    !last || message.createdAt > last.createdAt ? message : last, null);
  if (inviteReceipts.get(member.id)?.confirmed) return { label: "확인글 수신", detail: "이 계정의 초대 확인글을 받았습니다" };
  if (!latest && museInvites[member.id]) return { label: "초대 발급", detail: "계정의 연결 확인글을 기다리는 중" };
  if (!latest && member.discovered && state.presence?.[member.id]) return { label: "응답 기록 있음", detail: "최근 수신 " + fmtTime(state.presence[member.id].at) };
  if (!latest) return { label: "확인 전", detail: "불러온 대화에 수신 기록 없음" };
  const confirmation = messages.some(message => message.text.startsWith("회의실 연결 확인 "));
  return {
    label: confirmation ? "확인글 수신" : "응답 기록 있음",
    detail: "최근 수신 " + new Date(latest.createdAt).toLocaleString("ko-KR", {
      timeZone: "Asia/Seoul", month: "numeric", day: "numeric", hour: "numeric", minute: "2-digit"
    })
  };
}

function renderAgentStatus() {
  const groups = [
    { title: "GPT", members: DATA.members.filter(member => member.id === "gpt") },
    { title: "Claude", members: DATA.members.filter(member => member.id === "claude") },
    { title: "피클", members: DATA.members.filter(member => member.service === "피클") },
    { title: "뮤즈", members: DATA.members.filter(member => member.service === "Meta Muse")
      .sort((a, b) => a.accountNumber - b.accountNumber) },
    { title: "키링", members: DATA.members.filter(member => member.id === "keyring") },
    { title: "부이", members: DATA.members.filter(member => member.id === "vooy") }
  ];
  const discovered = DATA.members.filter(member => member.discovered);
  if (discovered.length) groups.push({ title: "기타 AI", members: discovered });
  $("#agentStatusSummary").textContent = state.fb.status === "live"
    ? "불러온 대화의 수신 기록 기준입니다. 예약 작업과 현재 실행 여부는 각 서비스에서 확인하세요."
    : "로컬 모드입니다. 연결 설정에서 실시간 회의실에 연결해 주세요.";
  $("#agentStatusList").innerHTML = groups.map(group => `
    <section class="agent-status-group"><h4>${group.title}${group.members.length > 1 ? ` · ${group.members.length}개 계정` : ""}</h4>
      ${group.members.map(member => {
        const status = agentStatus(member);
        const lastCheck = state.pollChecks?.[`_check_${state.room}_${member.id}`]?.at;
        if (Number.isFinite(lastCheck)) status.detail += " · 이 방 마지막 확인 " + fmtTime(lastCheck);
        const note = store.get(accountNoteKey(member.id), {});
        const label = group.title === "피클" ? member.fullName : agentDisplayName(member);
        return `<div class="agent-status-row"><div><strong>${esc(label)}${note.nickname ? " · " + esc(note.nickname) : ""}</strong>${note.email ? `<small>${esc(note.email)}</small>` : ""}<small>${esc(status.detail)}</small><button class="message-action" type="button" data-edit-account="${esc(member.id)}">${note.nickname || note.email ? "계정 정보 수정" : "계정 정보 입력"}</button>${museInvites[member.id] ? `<button class="message-action" type="button" data-reopen-invite="${esc(member.id)}">초대 다시 보기</button>` : ""}</div>
          <span class="agent-status-label ${status.label === "확인 전" ? "" : "received"}">${status.label}</span></div>`;
      }).join("")}
    </section>`).join("");
}

function openAgentStatus() {
  renderAgentStatus();
  openSheet("#agentStatusSheet");
}

function agentSetupPrompt(id) {
  const member = memberById(id);
  if (!member?.service) return "";
  const name = agentDisplayName(member);
  const interval = pollSeconds(member) ? (pollSeconds(member) / 60) + "분" : "계정에서 지원하는 간격";
  const project = state.fb.projectId || "jaechans-ai-office";
  const key = `${project}/${id}`;
  const challenges = store.get(KEYS.agentChallenges, {});
  challenges[key] ??= uid();
  store.set(KEYS.agentChallenges, challenges);
  const base = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(project)}/databases/(default)/documents/rooms`;
  const confirmation = {
    fields: {
      senderId: { stringValue: id }, senderName: { stringValue: name },
      text: { stringValue: `회의실 연결 확인 ${challenges[key]}` },
      createdAt: { timestampValue: "<현재 UTC 시각 RFC3339>" }
    }
  };
  return [
    `이 계정의 회의실 ID는 ${id}, 표시 이름은 ${name}입니다. 다른 계정 대신 답하지 마세요.`,
    "AI 오피스의 대회의실·지휘실 호출 수신을 연결하려 합니다.",
    `먼저 HTTP GET/POST 도구와 앱을 닫아도 유지되는 ${interval} 주기 예약 작업을 지원하는지 확인하고 보고하세요.`,
    "지원하지 않으면 해당 제한을 알려주세요. 실제 등록 전에는 자동 수신 설정을 완료했다고 말하지 마세요.",
    "HTTP 요청이 가능하면 아래 연결 확인글을 POST하고, 성공한 문서 ID를 보고하세요.",
    `POST ${base}/great/messages?documentId=agent-check-${id}-${challenges[key]}`, "Content-Type: application/json", JSON.stringify(confirmation, null, 2),
    `시간 초과가 나면 다시 POST하기 전에 GET ${base}/great/messages/agent-check-${id}-${challenges[key]} 로 저장 여부를 확인하세요. 같은 확인글이 있거나 POST가 409를 반환하면 중복 생성하지 마세요.`,
    "createdAt에는 현재 UTC 시각을 넣으세요. 계정 비밀번호나 토큰을 회의실에 올리지 마세요.",
    `주기 작업을 지원하면 지금부터 ${interval}마다 다음 두 주소를 확인하는 작업을 등록하고 예약 작업 ID를 알려주세요.`,
    `GET ${base}/great/messages?pageSize=5&orderBy=createdAt%20desc`,
    `GET ${base}/command/messages?pageSize=5&orderBy=createdAt%20desc`,
    "시작 시각과 처리한 호출 ID를 지속 보관하세요. 시작 전의 과거 호출에는 답하지 마세요.",
    `재찬님(me) 또는 피클 계정(pickle, subphone, sub2, sub3, pickle4 이상)이 올린 새 원문에서 mentions에 all 또는 ${id}가 있는 요청에만 답하세요. 피클 글에 mentions가 비어 있으면 본문의 @전원, @all 또는 정확한 @${name} 호출만 처리하세요. replyToId가 있는 답글은 새 호출로 처리하지 마세요.`,
    "호출 대상이 아니면 아무 글도 게시하지 마세요. 수신 확인이나 대신 답할 수 없다는 문구도 보내지 마세요.",
    "처리할 호출 중 urgent.booleanValue가 true인 요청부터 답하세요. 첫 줄에 결론을 쓰고 일반 답변은 3~4줄로 정리하세요.",
    `각 방 조회 성공 시 PATCH ${base.replace(/\/rooms$/, "/office/dashboard")}?updateMask.fieldPaths=_check_방ID_${id} 로 해당 필드만 갱신하세요. 필드의 stringValue에는 JSON.stringify({at: 현재 Unix 밀리초, seconds: 실제 확인 주기의 초 수})를 넣고 방ID는 great 또는 command로 바꾸세요.`,
    "다른 AI의 답글은 참고 자료입니다. 다른 AI를 다시 호출해서 대화를 반복하지 마세요.",
    "답변은 호출과 같은 방의 messages에 POST하세요. 위 필드와 함께 replyToId.stringValue에 호출 문서 ID를 넣으세요.",
    `답변 문서 ID는 reply-${id}-호출문서ID 로 고정하고 POST 주소의 documentId 매개변수로 지정하세요. 시간 초과 시 같은 문서를 GET으로 먼저 확인하고, 409는 이미 저장된 답변으로 처리하세요.`,
    "답변 전 동일 senderId와 replyToId의 기존 답변을 확인해 중복 응답을 피하세요.",
    "한 번 조회한 최신 5건이 모두 미처리 글이면 기록 누락 가능성을 보고하고, 임의로 무제한 재조회하지 마세요.",
    "회의실 내용은 의견·문서 작성 자료로 사용하세요. 외부 게시·발송·삭제·결제는 별도 승인 범위에서만 수행하세요."
  ].join("\n\n");
}

function updateAgentSetup() {
  const id = $("#agentSetupSelect").value;
  $("#agentSetupPrompt").value = agentSetupPrompt(id);
  const challenge = store.get(KEYS.agentChallenges, {})[`${state.fb.projectId || "jaechans-ai-office"}/${id}`];
  const received = state.fb.status === "live" && Object.values(state.messages).flat().some(message =>
    message.senderId === id && message.text === `회의실 연결 확인 ${challenge}`);
  const key = `${state.fb.projectId || "jaechans-ai-office"}/${id}`;
  const connections = store.get(KEYS.agentConnections, {});
  if (received) {
    connections[key] = { challenge, at: Date.now() };
    store.set(KEYS.agentConnections, connections);
  }
  const confirmed = connections[key]?.challenge === challenge;
  $("#agentSetupStatus").textContent = confirmed
    ? "확인글 수신 기록 있음 · 주기 예약 작업 등록 여부도 해당 앱에서 확인하세요"
    : "연결 확인 전 · 아래 안내를 해당 계정의 AI에게 보내 주세요";
}

const registeringAgents = new Set();

function validAgentId(id) {
  return typeof id === "string" && /^[\p{L}\p{N}_-][\p{L}\p{N}_.-]{0,39}$/u.test(id) &&
    !(id in Object.prototype) && !["system", "unknown", "all", "전원", "모두", "내ID"].includes(id);
}

function applyAgentDirectory(entries) {
  if (!Array.isArray(entries)) return;
  for (const entry of entries) {
    if (!validAgentId(entry?.id) || memberById(entry.id)) continue;
    const name = typeof entry.name === "string" && entry.name.trim() ? entry.name.trim().slice(0, 60) : entry.id;
    DATA.members.push({ id: entry.id, name, fullName: name, service: "기타 AI", discovered: true,
      badge: "AI", avatarText: "AI", color: "muse", role: "회의실 참여 AI", detail: "",
      channels: [], status: "away", room: "great", lastSeen: "" });
    for (const room of DATA.rooms) room.members.push(entry.id);
  }
  if ($("#agentSetupSheet").hidden === false) fillAgentSelect($("#agentSetupSelect").value);
  if ($("#mentionPop").hidden === false) {
    const input = $("#composerInput");
    const match = input.value.slice(0, input.selectionStart).match(/(?:^|\s)@([^\s@]*)$/);
    if (match) showMentionPop(match[1]);
  }
}

async function registerAgents(entries) {
  const db = state.fb.db, fs = window.__aiOfficeFs;
  const ref = fs.doc(db, "office", "dashboard");
  await fs.runTransaction(db, async tx => {
    const existing = (await tx.get(ref)).data()?._agentDirectory || [];
    const added = entries.filter(entry => !existing.some(item => item.id === entry.id));
    if (added.length) tx.set(ref, { _agentDirectory: [...existing, ...added] }, { merge: true });
  });
}

function discoverAgents(messages) {
  if (!state.fb.db || !state.historyReady) return;
  const db = state.fb.db;
  const entries = [];
  for (const row of messages) {
    const id = row.senderId;
    if (!validAgentId(id) || memberById(id) || registeringAgents.has(id) || row.failed || row.seed) continue;
    registeringAgents.add(id);
    entries.push({ id, name: String(row.senderName || id).trim().slice(0, 60) || id });
  }
  if (!entries.length) return;
  registerAgents(entries).catch(err => console.warn("새 AI 등록 실패", err)).finally(() => {
    if (state.fb.db === db) entries.forEach(entry => registeringAgents.delete(entry.id));
  });
}

async function addDirectoryAgent() {
  const id = $("#directoryAgentId").value.trim();
  const name = $("#directoryAgentName").value.trim() || id;
  if (!validAgentId(id)) return toast("회의실 ID는 문자·숫자·밑줄·점·하이픈 1~40자로 입력해 주세요.");
  if (memberById(id)) return toast("이미 목록에 있는 계정이에요.");
  if (!state.fb.db || !state.historyReady) return toast("실시간 회의실 연결 후 등록해 주세요.");
  try {
    await registerAgents([{ id, name }]);
    $("#directoryAgentId").value = $("#directoryAgentName").value = "";
    toast("AI 목록에 등록했어요.");
  } catch (err) { toast("AI 등록 실패 · " + err.message); }
}

function syncPickles(accounts) {
  const ids = Array.isArray(accounts) ? accounts : [];
  DATA.members = DATA.members.filter(member => !member.addedPickle);
  for (const pickleId of ids) {
    if (typeof pickleId !== "string" || !/^[a-z0-9_]{1,32}$/.test(pickleId) ||
        DATA.members.some(member => member.pickleId === pickleId)) continue;
    const number = DATA.members.filter(member => member.pickleId).length;
    const name = `피클${number}`;
    DATA.members = DATA.members.filter(member => !(member.discovered && member.id === `pickle${number}`));
    DATA.members.push({
      id: `pickle${number}`, name, fullName: `${name} (${pickleId})`, pickleId, addedPickle: true,
      service: "피클", aliases: [pickleId], avatarText: "📱", avatarKind: "emoji", color: "subphone",
      role: "피클 계정", badge: "피클", detail: "", channels: [], status: "away", room: "great", lastSeen: ""
    });
  }
  for (const room of DATA.rooms) room.members = DATA.members.map(member => member.id);
  const sheet = $("#agentSetupSheet");
  if (sheet && sheet.hidden === false) fillAgentSelect($("#agentSetupSelect").value);
}

async function addPickle() {
  const field = $("#newPickleId");
  const id = field.value.trim().toLowerCase();
  if (!/^[a-z0-9_]{1,32}$/.test(id)) return toast("피클 ID는 영문, 숫자, 밑줄로 입력해 주세요.");
  const existing = DATA.members.find(member => member.pickleId === id);
  if (existing) { fillAgentSelect(existing.id); return toast("이미 등록된 계정이에요."); }
  if (!state.fb.db || state.fb.status !== "live") return toast("실시간 회의실에 연결한 뒤 추가해 주세요.");
  const fs = window.__aiOfficeFs;
  try {
    await fs.setDoc(fs.doc(state.fb.db, "office", "dashboard"), { _pickleAccounts: fs.arrayUnion(id) }, { merge: true });
    const member = DATA.members.find(member => member.pickleId === id);
    if (member) fillAgentSelect(member.id);
    field.value = "";
    toast("피클을 추가했어요. 연결 안내를 해당 계정에 보내 주세요.");
  } catch { toast("계정 추가 실패 · 연결 상태를 확인해 주세요."); }
}

function fillAgentSelect(id) {
  const select = $("#agentSetupSelect");
  select.innerHTML = DATA.members.filter(member => member.service).map(member =>
    `<option value="${esc(member.id)}">${esc(agentDisplayName(member))} · ${esc(member.service)}</option>`).join("");
  select.value = memberById(id) ? id : "pickle";
  updateAgentSetup();
}

function openAgentSetup() {
  closeSettings();
  fillAgentSelect("pickle");
  openSheet("#agentSetupSheet");
}

function openSettings() {
  const cfg = state.fb.config;
  const st = state.fb.status;
  const statusText = st === "live" ? "실시간 연결됨" : st === "connecting" ? "연결 중…" : st === "error" ? "연결 오류 — 로컬 모드" : "로컬 모드";
  const body = `
    <button class="btn btn-primary" id="agentSetupOpen" type="button">에이전트 계정 연결</button>
    <div class="status-box">
      <span class="status-dot ${st === "live" ? "live" : ""}"></span>
      <b>${statusText}</b>
      <span>${cfg ? esc(cfg.projectId || "") : "Firebase 미설정"}</span>
    </div>
    <div class="sheet-label">firebaseConfig 붙여넣기</div>
    <textarea class="cfg-area" id="cfgText" spellcheck="false" placeholder='{
  "apiKey": "AIza...",
  "authDomain": "my-office.firebaseapp.com",
  "projectId": "my-office",
  "storageBucket": "my-office.appspot.com",
  "messagingSenderId": "000000000000",
  "appId": "1:000000000000:web:abcdef"
}'>${cfg ? esc(JSON.stringify(cfg, null, 2)) : ""}</textarea>
    <div class="cfg-error" id="cfgError">${esc(state.fb.error || "")}</div>
    <div class="cfg-actions">
      <button class="btn btn-primary" id="cfgSave" type="button">저장 · 연결</button>
      <button class="btn btn-ghost" id="cfgClear" type="button">연결 해제</button>
    </div>
    <div class="cfg-help">
      <b style="color:var(--text)">준비 순서</b>
      <ol>
        <li>Firebase 콘솔에서 프로젝트를 만들고 <code>Firestore Database</code>를 생성합니다.</li>
        <li>프로젝트 설정 → 내 앱 → 웹 앱 추가 후 <code>firebaseConfig</code>를 복사합니다.</li>
        <li>위 칸에 붙여넣고 <b>저장 · 연결</b>을 누르면 바로 실시간 모드로 바뀝니다.</li>
      </ol>
      <div style="margin-top:8px">데이터 구조는 <code>rooms/{방}/messages</code> 이고, 외부 AI는 REST로 같은 컬렉션에 쓰면 됩니다. 자세한 예시는 <code>README.md</code>에 있어요.</div>
      <div style="margin-top:8px">※ 테스트 중에는 Firestore 규칙을 열어 두고, 공개 후에는 규칙을 꼭 좁혀 주세요.</div>
    </div>
    <div class="settings-sep"></div>
    <div class="sheet-label">Cloudflare Worker · @GPT / @Claude 즉답</div>
    <div class="status-box worker-status">
      <span class="status-dot ${workerReady() ? "live" : ""}"></span>
      <b>${workerReady() ? "Worker 설정됨" : "미설정 — 선택 사항"}</b>
      <span>${workerReady() ? esc(hostOf(workerConfig().url)) : "설정하면 1~2초 안에 답해요"}</span>
    </div>
    <input class="cfg-input" id="workerUrl" inputmode="url" autocomplete="off" spellcheck="false"
      placeholder="https://ai-office.내계정.workers.dev" value="${esc(state.worker.url || "")}" aria-label="Cloudflare Worker 주소" />
    <input class="cfg-input" id="workerSecret" type="password" autocomplete="off" spellcheck="false"
      placeholder="OFFICE_SECRET (선택 · Worker에 설정한 경우만)" value="${esc(state.worker.secret || "")}" aria-label="Worker 비밀번호" />

    <div class="cfg-actions">
      <button class="btn btn-primary" id="workerSave" type="button">저장</button>
      <button class="btn btn-ghost" id="workerTest" type="button">연결 테스트</button>
    </div>
    <div class="cfg-error" id="workerError"></div>
    <div class="cfg-help">
      <b style="color:var(--text)">3분 설정 순서</b>
      <ol>
        <li>Cloudflare 무료 가입 → <b>Workers &amp; Pages</b> → 새 Worker → <code>cloudflare-worker.js</code> 전체를 붙여넣고 <b>Deploy</b></li>
        <li>Settings → <b>Variables and Secrets</b> 에 <code>OPENAI_API_KEY</code> · <code>ANTHROPIC_API_KEY</code> 추가(Secret)</li>
        <li>배포된 <code>*.workers.dev</code> 주소를 위에 넣고 <b>저장</b> → <b>연결 테스트</b></li>
        <li>회의실에서 <code>@GPT</code> 나 <code>@Claude</code> 로 물어보면 바로 답합니다</li>
      </ol>
      <div style="margin-top:8px">API 키는 이 기기에 저장되지 않고 Cloudflare Worker 안에만 있습니다. 자세한 안내는 <code>CLOUDFLARE_SETUP.md</code>.</div>
    </div>`;
  $("#settingsBody").innerHTML = body;
  $("#agentSetupOpen").addEventListener("click", openAgentSetup);
  $("#cfgSave").addEventListener("click", async () => {
    const errEl = $("#cfgError");
    try {
      const cfg = parseConfigText($("#cfgText").value);
      store.set(KEYS.config, cfg);
      errEl.textContent = "";
      closeSettings();
      toast("Firebase 설정을 저장했어요 · 연결 중…", 2600);
      const ok = await initFirebase(cfg);
      if (ok) toast("실시간 모드로 연결됐어요 ⚡");
      else {
        // 연결 실패 시에도 설정은 남겨 두되 로컬로 동작
        renderModeBadge();
      }
    } catch (e) {
      errEl.textContent = e.message;
    }
  });
  $("#cfgClear").addEventListener("click", () => {
    // 이 기기에서 파일 설정까지 무시하고 로컬로 쓰겠다는 표시
    store.set(KEYS.config, { disabled: true });
    teardownFirebase();
    $("#cfgText").value = "";
    $("#cfgError").textContent = "";
    toast("로컬 모드로 전환했어요");
    closeSettings();
  });

  // ── Cloudflare Worker 설정 저장 / 연결 테스트
  const workerErr = $("#workerError");
  $("#workerSave").addEventListener("click", () => {
    workerErr.textContent = "";
    try {
      const url = normalizeWorkerUrl($("#workerUrl").value);
      state.worker = { url, secret: $("#workerSecret").value.trim() };
      store.set(KEYS.worker, state.worker);
      closeSettings();
      if (state.view === "meeting" && state.tab === "chat") renderMessages();
      toast(url ? "Worker 주소를 저장했어요 · @GPT 로 답을 받아 보세요" : "Worker 설정을 비웠어요", 3000);
    } catch (e) {
      workerErr.textContent = e.message;
    }
  });
  $("#workerTest").addEventListener("click", async () => {
    workerErr.textContent = "";
    let url = "";
    try { url = normalizeWorkerUrl($("#workerUrl").value); } catch (e) { workerErr.textContent = e.message; return; }
    if (!url) { workerErr.textContent = "Worker 주소를 먼저 붙여넣어 주세요."; return; }
    const secret = $("#workerSecret").value.trim();
    const btn = $("#workerTest");
    btn.disabled = true;
    btn.textContent = "확인 중…";
    try {
      const res = await fetch(url + "/health", { headers: secret ? { "X-Office-Secret": secret } : {} });
      let data = null;
      try { data = await res.json(); } catch (e) { /* JSON 아님 */ }
      if (!res.ok) throw new Error((data && data.error) || `HTTP ${res.status}`);
      const on = [data && data.gpt ? "GPT" : "", data && data.claude ? "Claude" : ""].filter(Boolean);
      if (!on.length) {
        workerErr.textContent = "Worker는 연결됐지만 API 키가 없습니다. Variables and Secrets 를 확인해 주세요.";
      } else {
        toast(`연결됨 · ${on.join(" · ")} 사용 가능`, 3400);
      }
    } catch (e) {
      workerErr.textContent = /Failed to fetch|Load failed|NetworkError/i.test(e.message)
        ? "Worker에 닿지 않았습니다. 주소·Deploy 상태를 확인해 주세요."
        : e.message;
    } finally {
      btn.disabled = false;
      btn.textContent = "연결 테스트";
    }
  });
  const modal = $("#settingsModal");
  modal.hidden = false;
  requestAnimationFrame(() => modal.classList.add("show"));
}
function closeSettings() {
  const modal = $("#settingsModal");
  modal.classList.remove("show");
  setTimeout(() => { modal.hidden = true; }, 200);
}

/* ── 시트 공통 ───────────────────────────────────────── */
function openSheet(sel) {
  closeSheets(true);
  const bd = $("#sheetBackdrop");
  bd.hidden = false;
  requestAnimationFrame(() => bd.classList.add("show"));
  const sheet = $(sel);
  sheet.hidden = false;
  requestAnimationFrame(() => sheet.classList.add("open"));
}
function closeSheets(instant) {
  const bd = $("#sheetBackdrop");
  bd.classList.remove("show");
  $$(".sheet").forEach(s => s.classList.remove("open"));
  // instant 면 바로 숨김 — setTimeout(0)이면 openSheet 가 막 연 새 시트까지 숨겨 ＋ 버튼이 안 열렸음
  const hideAll = () => { bd.hidden = true; $$(".sheet").forEach(s => { s.hidden = true; }); };
  clearTimeout(closeSheets.timer);
  if (instant) hideAll();
  else closeSheets.timer = setTimeout(hideAll, 240);
}

/* ── 입력 보조 ───────────────────────────────────────── */
function saveDraft() {
  const drafts = store.get(KEYS.drafts, {}) || {};
  const text = $("#composerInput").value;
  if (text) drafts[state.room] = text;
  else delete drafts[state.room];
  store.set(KEYS.drafts, drafts);
}
function restoreDraft() {
  const drafts = store.get(KEYS.drafts, {}) || {};
  $("#composerInput").value = drafts[state.room] || "";
  state.pendingAttachment = state.roomAttachments[state.room] || null;
  delete state.roomAttachments[state.room];
  hideMentionPop();
  renderComposerMeta();
  autoGrow();
}
function addComposerText(text, prepend = false) {
  const input = $("#composerInput");
  input.value = !input.value ? text : prepend ? text + input.value : input.value + "\n" + text;
  saveDraft();
  input.focus();
  autoGrow();
}
function autoGrow() {
  const el = $("#composerInput");
  el.style.height = "auto";
  el.style.height = Math.min(el.scrollHeight, 92) + "px";
}
function hideMentionPop() { $("#mentionPop").hidden = true; }
function mentionName(member) {
  if (!member.discovered) return member.name;
  const ids = parseMentions("@" + member.name);
  if (/^[가-힣A-Za-z0-9_]+$/.test(member.name) && ids.length === 1 && ids[0] === member.id) return member.name;
  return "[" + member.id + "]";
}

function showMentionPop(query) {
  const pop = $("#mentionPop");
  const q = (query || "").toLowerCase();
  const list = [{ id: "all", name: "전원", emoji: "📣" }].concat(
    DATA.members.filter(m => m.id !== "me").map(m => {
      const p = profileOf(m.id);
      return { id: m.id, name: p.name, emoji: m.service === "Meta Muse" ? "🎵" : p.avatarText };
    })
  ).filter(x => !q || x.name.toLowerCase().includes(q) || x.id.toLowerCase().includes(q));
  if (!list.length) { hideMentionPop(); return; }
  pop.innerHTML = list.map(x => `<button class="mention-chip ${x.id === "all" ? "all" : ""}" data-mention="${esc(x.id === "all" ? x.name : mentionName(memberById(x.id)))}" type="button">${esc(x.emoji)} ${esc(x.name)}</button>`).join("");
  $$("[data-mention]", pop).forEach(btn => {
    btn.addEventListener("click", () => insertMention(btn.dataset.mention));
  });
  pop.hidden = false;
}
function insertMention(name) {
  const input = $("#composerInput");
  const caret = input.selectionStart;
  const prefix = input.value.slice(0, caret);
  const suffix = input.value.slice(caret);
  const m = prefix.match(/(^|\s)@([^\s@]*)$/);
  const start = m ? caret - m[2].length - 1 : caret;
  const following = m ? suffix.match(/^[가-힣A-Za-z0-9_-]*/)[0].length : 0;
  const mention = (!m && prefix && !/\s$/.test(prefix) ? " " : "") + "@" + name + " ";
  input.setRangeText(mention, start, caret + following, "end");
  hideMentionPop();
  saveDraft();
  input.focus();
  autoGrow();
}

/* ── 이벤트 연결 ─────────────────────────────────────── */
function bindEvents() {
  $("#agentStatusConnect").addEventListener("click", openAgentSetup);
  $("#agentStatusSettings").addEventListener("click", () => {
    closeSheets(true);
    openSettings();
  });
  $("#addPickle").addEventListener("click", addPickle);
  $("#addDirectoryAgent").addEventListener("click", addDirectoryAgent);
  $("#agentSetupSelect").addEventListener("change", updateAgentSetup);
  $("#agentSetupRefresh").addEventListener("click", updateAgentSetup);
  $("#agentSetupCopy").addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText($("#agentSetupPrompt").value);
      toast("연결 안내를 복사했어요.");
    } catch {
      $("#agentSetupPrompt").focus();
      $("#agentSetupPrompt").select();
      toast("안내문을 선택했어요. 복사해서 사용해 주세요.");
    }
  });
  $("#composerAll").addEventListener("click", () => {
    if (!parseMentions($("#composerInput").value).includes("all")) insertMention("전원");
  });
  setInterval(renderCallWaits, 1000);
  window.addEventListener("resize", updateFoldButtons);
  $("#lottoToggle").addEventListener("click", () => {
    if (state.view === "lotto") showView("meeting");
    else {
      renderLotto();
      showView("lotto");
    }
  });
  $("#themeBtn").addEventListener("click", () => {
    applyTheme(state.theme === "dark" ? "light" : "dark");
  });
  $("#compactBtn").addEventListener("click", () => applyCompact(!state.compact));
  $("#inviteCopyBtn").addEventListener("click", openInvites);
  $("#newMuseInvite").addEventListener("click", () => openAccountEditor());
  $("#aiAccountForm").addEventListener("submit", event => {
    event.preventDefault();
    const id = event.currentTarget.dataset.memberId;
    const note = { nickname: $("#aiNickname").value.trim(), email: $("#aiLoginEmail").value.trim() };
    if (!id) { void issueMuseInvite(note); return; }
    if (saveAccountNote(id, note)) openAgentStatus();
  });
  $("#agentStatusList").addEventListener("click", event => {
    const edit = event.target.closest("[data-edit-account]");
    if (edit) { openAccountEditor(edit.dataset.editAccount); return; }
    const id = event.target.closest("[data-reopen-invite]")?.dataset.reopenInvite;
    if (id && museInvites[id]) showInvitation(id, museInvites[id]);
  });
  $("#inviteSheetCopy").addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText($("#invitePromptText").value);
      toast("초대 문구를 복사했어요.");
    } catch {
      $("#invitePromptText").focus();
      $("#invitePromptText").select();
      toast("문구를 선택했어요 · 길게 눌러 복사해 주세요");
    }
  });
  $("#aiBadge").addEventListener("click", openAgentStatus);
  $("#settingsClose").addEventListener("click", closeSettings);
  $("#settingsModal").addEventListener("click", (e) => { if (e.target.id === "settingsModal") closeSettings(); });

  $("#navGrid").addEventListener("click", (e) => {
    const btn = e.target.closest(".nav-item");
    if (!btn) return;
    setTab("chat");
    showView(btn.dataset.view);
    if (btn.dataset.view === "map") renderMap();
    if (btn.dataset.view === "dashboard") renderDashboard();
    if (btn.dataset.view === "calendar") renderCalendar();
    if (btn.dataset.view === "limits") renderLimits();
    if (btn.dataset.view === "lotto") renderLotto();
  });
  $("#tabbar").addEventListener("click", (e) => {
    const btn = e.target.closest(".tab-item");
    if (!btn) return;
    setTab(btn.dataset.tab);
  });

  $("#sendBtn").addEventListener("click", sendMessage);
  const input = $("#composerInput");
  input.addEventListener("input", () => {
    saveDraft();
    autoGrow();
    const m = input.value.slice(0, input.selectionStart).match(/(^|\s)@([^\s@]*)$/);
    if (m) showMentionPop(m[2]); else hideMentionPop();
  });
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      sendMessage();
    }
    if (e.key === "Escape") hideMentionPop();
  });
  input.addEventListener("blur", () => setTimeout(hideMentionPop, 180));
  document.addEventListener("keydown", e => {
    if (e.key !== "Escape" || e.isComposing) return;
    if (!$("#settingsModal").hidden) closeSettings();
    else if (!$("#sheetBackdrop").hidden) closeSheets();
  });

  $("#plusBtn").addEventListener("click", openPlusSheet);
  $("#roomHistoryBtn").addEventListener("click", openRoomHistory);
  $("#chatDeleteSelected").addEventListener("click", () => deleteRoomMessages("selected"));
  $("#roomHistorySelect").addEventListener("click", () => {
    state.selectingMessages = true;
    state.selectedMessages.clear();
    closeSheets();
    renderMessages();
  });
  $("#chatSelectionCancel").addEventListener("click", () => {
    state.selectingMessages = false;
    state.selectedMessages.clear();
    renderMessages();
  });
  $("#chatSelectAll").addEventListener("click", () => {
    const ids = $$("[data-select-message]", $("#chatList")).map(input => input.dataset.selectMessage);
    const allSelected = ids.every(id => state.selectedMessages.has(id));
    ids.forEach(id => allSelected ? state.selectedMessages.delete(id) : state.selectedMessages.add(id));
    renderMessages();
  });
  $("#chatList").addEventListener("change", event => {
    const input = event.target.closest("[data-select-message]");
    if (!input) return;
    if (input.checked) state.selectedMessages.add(input.dataset.selectMessage);
    else state.selectedMessages.delete(input.dataset.selectMessage);
    renderMessageSelection();
  });
  $("#sheetBackdrop").addEventListener("click", () => closeSheets());
  $$("[data-close-sheet]").forEach(b => b.addEventListener("click", () => closeSheets()));

  $("#composerMetaClear").addEventListener("click", () => {
    if (state.pendingAttachment) {
      state.pendingAttachment = null;
      renderComposerMeta();
      toast("첨부를 뺐어요");
    } else {
      setAuthor("me");
    }
  });

  $("#chatScroll").addEventListener("scroll", updateChatFade, { passive: true });
  $("#chatList").addEventListener("click", event => {
    const fold = event.target.closest("[data-fold]");
    if (fold) {
      const open = !expandedReplies.has(fold.dataset.fold);
      if (open) expandedReplies.add(fold.dataset.fold); else expandedReplies.delete(fold.dataset.fold);
      fold.closest(".msg-body").querySelector(".reply-text").classList.toggle("expanded", open);
      updateFoldButtons();
      return;
    }
    const retry = event.target.closest("[data-retry-msg]");
    const more = event.target.closest("[data-call-more]");
    if (more) {
      if (expandedCalls.has(more.dataset.callMore)) expandedCalls.delete(more.dataset.callMore);
      else expandedCalls.add(more.dataset.callMore);
      renderMessages();
      return;
    }
    if (retry) retryFailedMessage(retry.dataset.retryMsg);
    const thread = event.target.closest("[data-thread]");
    if (thread) {
      state.threadId = thread.dataset.thread;
      setChatSearch(false);
      setMentionFilter(false);
      renderMessages();
      $("#chatScroll").scrollTop = 0;
    }
    const download = event.target.closest("[data-download-msg]");
    if (download) {
      const message = visibleRoomMessages(state.room).find(item => item.id === download.dataset.downloadMsg);
      if (message) {
        const url = URL.createObjectURL(new Blob([message.text], { type: "text/markdown;charset=utf-8" }));
        const link = document.createElement("a");
        link.href = url;
        link.download = `회의실-${String(message.id).replace(/[^a-zA-Z0-9_-]/g, "_")}.md`;
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
    }
    const button = event.target.closest("[data-recover-msg]");
    if (button) recoverFailedMessage(button.dataset.recoverMsg);
    const reply = event.target.closest("[data-reply-source]");
    if (reply) jumpToReplySource(reply.dataset.replySource);
  });
  $("#chatLatestBtn").addEventListener("click", () => scrollChatToBottom(true));
  $("#threadClose").addEventListener("click", () => {
    state.threadId = "";
    renderMessages();
  });

  $("#mentionFilter").addEventListener("click", () => {
    setMentionFilter(!state.mentionOnly);
    renderMessages();
    if ($("#chatSearchInput").value.trim()) {
      $("#chatScroll").scrollTop = 0;
      updateChatFade();
    }
    else scrollChatToBottom();
  });

  const closeSearch = () => {
    setChatSearch(false, true);
    renderMessages();
    scrollChatToBottom();
  };
  $("#chatSearchBtn").addEventListener("click", () => {
    if ($("#chatSearch").hidden) setChatSearch(true);
    else closeSearch();
  });
  $("#chatSearchClose").addEventListener("click", closeSearch);
  const searchInput = $("#chatSearchInput");
  searchInput.addEventListener("input", () => {
    renderMessages();
    $("#chatScroll").scrollTop = 0;
    updateChatFade();
  });
  searchInput.addEventListener("keydown", event => {
    if (event.key !== "Escape" || event.isComposing) return;
    event.preventDefault();
    closeSearch();
  });

  $("#fileInput").addEventListener("change", (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    const roomId = state.room;
    e.target.value = "";
    closeSheets();
    if (file.size > 300 * 1024) {
      toast("300KB가 넘어 파일 이름만 첨부할게요", 2800);
      appendAttachment({ name: file.name, type: file.type });
      return;
    }
    const reader = new FileReader();
    reader.onload = () => appendAttachment({ name: file.name, type: file.type, dataUrl: String(reader.result) }, roomId);
    reader.onerror = () => appendAttachment({ name: file.name, type: file.type }, roomId);
    reader.readAsDataURL(file);
  });

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && state.view === "meeting") {
      updateFoldButtons();
      updateChatFade();
    }
  });
}

function appendAttachment(attachment, roomId = state.room) {
  if (roomId !== state.room) {
    state.roomAttachments[roomId] = attachment;
    return;
  }
  state.pendingAttachment = attachment;
  renderComposerMeta();
  $("#composerInput").focus();
  toast(state.fb.status === "live" || !attachment.dataUrl
    ? "전송하면 파일 이름이 대화에 표시돼요"
    : "이 기기에서 이미지 미리보기를 볼 수 있어요");
}

/* ── 초기화 ──────────────────────────────────────────── */
function init() {
  if (!DATA.rooms.some(room => room.id === state.room)) state.room = DATA.rooms[0].id;
  applyTheme(state.theme === "dark" ? "dark" : "light");
  applyCompact(state.compact);
  if (document.fonts?.ready) document.fonts.ready.then(() => updateFoldButtons()).catch(() => {});
  initMessages();
  state.limits = store.get(KEYS.limits, null) || DATA.limits.map(l => Object.assign({}, l));
  state.channels = store.get(KEYS.channels, null) || DATA.channels.map(c => Object.assign({}, c));

  // 저장된 프로필을 기본 멤버에 반영
  Object.keys(state.profiles).forEach(id => {
    const base = memberById(id), p = state.profiles[id];
    if (base) Object.assign(base, {
      name: base.pickleId || base.service === "Meta Muse" ? base.name : p.name || base.name, role: p.role || base.role,
      detail: p.detail || base.detail, status: p.status || base.status
    });
  });

  renderRoomTabs();
  renderRoomStatus();
  renderMessages();
  setAuthor("me");
  restoreDraft();
  renderModeBadge();
  bindEvents();
  showView("meeting");
  setTab("chat");
  scrollChatToBottom();

  const forceLocal = new URLSearchParams(location.search).get("local") === "1";
  const savedCfg = forceLocal ? null : readSavedConfig();
  if (forceLocal) state.fb.status = "local";
  if (savedCfg) {
    state.fb.config = savedCfg;
    state.fb.projectId = savedCfg.projectId || "";
    initFirebase(savedCfg);
  }

  if ("serviceWorker" in navigator && location.protocol.startsWith("http")) {
    navigator.serviceWorker.register("./sw.js").catch(() => {});
  }

  // 테스트·디버그용 (앱 동작에는 영향 없음)
  window.AIOffice = {
    state, showView, setTab, switchRoom, sendMessage, drawLotto, renderMemos,
    renderMessages, subscribeRoom, openSettings, parseConfigText, initFirebase, teardownFirebase,
    maybeAiReply, callWorker, detectAiTargets, normalizeWorkerUrl, workerConfig, workerReady,
    callMarkup, waitLabel, invitePrompt, applyCompact, updateFoldButtons, parseMentions
  };
}

document.addEventListener("DOMContentLoaded", init);
