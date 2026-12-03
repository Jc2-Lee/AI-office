#!/usr/bin/env node
/**
 * ─────────────────────────────────────────────────────────────
 *  디지털노마드 AI 오피스 · PC 구독권 감시기 (방법 2)
 *  API 키 없이, PC에 로그인된 Claude Code / Codex CLI 구독으로
 *  대회의실(rooms/great)에 @Claude · @GPT 답을 올립니다.
 * ─────────────────────────────────────────────────────────────
 *
 *  실행:   node pc-watcher/watch.mjs
 *  필요:   Node.js 18 이상 · `claude` 또는 `codex` 명령이 로그인된 상태
 *  끄기:   Ctrl + C
 *
 *  옵션(환경변수, 안 넣으면 기본값)
 *    ROOMS=great,command        감시할 방 (기본 great)
 *    SINCE_MIN=10               처음 켤 때 몇 분 전 메시지까지 답할지 (기본 10)
 *    HISTORY=20                 답할 때 읽는 최근 글 수 (기본 20)
 *    MSG_CHARS=4000             글 하나당 읽는 글자 수 (기본 4000 = 전문)
 *    BOTS=claude,gpt            답할 AI (기본: 설치된 것 자동)
 *    CLAUDE_CMD="claude -p --tools \"\""      Claude 호출 명령 (프롬프트는 stdin으로 들어감)
 *    CODEX_CMD="codex exec --skip-git-repo-check -"   Codex 호출 명령
 *    DRY_RUN=1                  답을 만들기만 하고 방에는 올리지 않음
 */
import { spawn, spawnSync } from "node:child_process";
import { readFileSync, writeFileSync, existsSync, unlinkSync, readdirSync, statSync, openSync, readSync, closeSync, mkdirSync, renameSync } from "node:fs";
import { createHash } from "node:crypto";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createTaskServer } from "./task-console.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const PROJECT = "jaechans-ai-office";
const BASE = process.env.FIRESTORE_BASE ||
  `https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/documents`;
const ROOMS = (process.env.ROOMS || "great,command").split(",").map(s => s.trim()).filter(Boolean);

const SINCE_MIN = Number(process.env.SINCE_MIN || 10);
const HISTORY = Math.max(4, Number(process.env.HISTORY || 20));       // 답할 때 읽는 최근 글 수
const MSG_CHARS = Math.max(600, Number(process.env.MSG_CHARS || 4000)); // 글 하나당 읽는 글자 수(4000 = 사실상 전문)
const DRY = process.env.DRY_RUN === "1";
const STATE_FILE = join(HERE, "answered.json");
const IS_WIN = process.platform === "win32";

const BOT = {
  claude: {
    name: "Claude",
    cmd: process.env.CLAUDE_CMD || `claude -p --tools ""`,
    role: "구조화 · 논리 점검 · 장문 정리",
    guide: "쟁점을 구조화하고 빠진 조건·반론을 짚은 뒤 결론안을 정리합니다.",
    pattern: /(?:^|[^A-Za-z0-9])(?:claude|클로드)(?![A-Za-z0-9])/i
  },
  gpt: {
    name: "GPT",
    cmd: process.env.CODEX_CMD || `codex exec --model gpt-6.1-sol --skip-git-repo-check -`,
    role: "대안 발굴 · 실행",
    guide: "다른 관점의 대안과 바로 실행할 수 있는 순서·체크리스트를 제시합니다.",
    pattern: /(?:^|[^A-Za-z0-9])(?:gpt|chatgpt|codex|지피티|쥐피티|챗지피티|코덱스)(?![A-Za-z0-9])/i
  }
};
// "@all·@전원·@모두"는 어디서든, "@" 없는 "전원·모두·all"은 메시지 맨 앞일 때만 전체 호출
const ALL = /(?:@\s*(?:all|모두|전원)(?![A-Za-z0-9가-힣])|^\s*(?:all|모두|전원)(?=[\s!?.,~]|$))/i;

/* ── 유틸 ─────────────────────────────────────────────── */
const log = (...a) => console.log(new Date().toLocaleTimeString("ko-KR", { hour12: false }), ...a);

function loadState() {
  try { return JSON.parse(readFileSync(STATE_FILE, "utf8")); } catch (e) { return { answered: {} }; }
}
function saveState(s) {
  const keys = Object.keys(s.answered);
  if (keys.length > 2000) keys.slice(0, keys.length - 2000).forEach(k => delete s.answered[k]);
  writeFileSync(STATE_FILE, JSON.stringify(s, null, 1));
}

function commandExists(cmdLine) {
  const bin = cmdLine.trim().split(/\s+/)[0];
  const r = spawnSync(IS_WIN ? "where" : "which", [bin], { stdio: "ignore", shell: IS_WIN });
  return r.status === 0;
}

function detectTargets(text, strict = false) {
  const s = String(text || "");
  const tokens = Array.from(s.matchAll(/@([가-힣A-Za-z0-9_]+)/g), match => match[1].toLowerCase());
  if (tokens.some(token => ["all", "전원", "모두"].includes(token)) || (!tokens.length && !strict && ALL.test(s))) return ["claude", "gpt"];
  const leading = s.match(/^\s*(?:\/(?:작업|실행)\s+)?([가-힣A-Za-z0-9_]+?)(?:야|아)?(?=[\s,，.!?:~…]|$)/);
  if (!tokens.length && leading) tokens.push(leading[1].toLowerCase());
  const ids = [];
  if (tokens.some(token => ["gpt", "chatgpt", "codex", "지피티", "쥐피티", "챗지피티", "코덱스"].includes(token))) ids.push("gpt");
  if (tokens.some(token => ["claude", "클로드"].includes(token))) ids.push("claude");
  return ids;
}

// 누가 부르면 답하나: 재찬님(me), 프로젝트 Claude가 올린 재찬님 지시(relay 표시), 피클들(@이름으로 부를 때)
const PICKLES = (process.env.PICKLE_IDS || "pickle,subphone,sub2,sub3").split(",").map(s => s.trim()).filter(Boolean);
function callTargets(msg) {
  if (msg.senderId === "me" || msg.relay) return detectTargets(msg.text);
  if (!msg.replyToId && (PICKLES.includes(msg.senderId) || /^pickle[0-9]+$/.test(msg.senderId))) return detectTargets(msg.text, true);
  return [];
}

/* ── Firestore REST ───────────────────────────────────── */
function val(f) {
  if (!f) return null;
  if ("stringValue" in f) return f.stringValue;
  if ("timestampValue" in f) return f.timestampValue;
  if ("integerValue" in f) return Number(f.integerValue);
  if ("doubleValue" in f) return f.doubleValue;
  if ("booleanValue" in f) return f.booleanValue;
  if ("arrayValue" in f) return (f.arrayValue.values || []).map(val);
  return null;
}

// Firestore 무료 읽기 한도(하루 5만 건) 보호: 평소에는 최근 POLL_SIZE개만 보고,
// 답할 호출이 있을 때만 대화 맥락용으로 FULL_SIZE개를 한 번 더 읽는다.

const FULL_SIZE = 60;
async function listMessages(room, size = FULL_SIZE) {
  const url = `${BASE}/rooms/${encodeURIComponent(room)}/messages?pageSize=${size}&orderBy=createdAt%20desc`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`읽기 실패 HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
  const data = await res.json();
  return (data.documents || []).map(d => {
    const f = d.fields || {};
    const t = Date.parse(val(f.createdAt) || "") || val(f.clientCreatedAt) || 0;
    return {
      id: d.name.split("/").pop(),
      senderId: val(f.senderId) || "",
      senderName: val(f.senderName) || "",
      text: val(f.text) || "",
      replyToId: val(f.replyToId) || "",
      urgent: val(f.urgent) === true,
      relay: val(f.relay) === true,
      at: t
    };
  }).sort((a, b) => a.at - b.at);
}

async function postMessage(room, botKey, text, replyToId) {
  const now = new Date();
  const body = {
    fields: {
      senderId: { stringValue: botKey },
      senderName: { stringValue: BOT[botKey].name },
      text: { stringValue: text },
      replyToId: { stringValue: replyToId },
      mentions: { arrayValue: {} },
      createdAt: { timestampValue: now.toISOString() },
      clientCreatedAt: { integerValue: String(now.getTime()) }
    }
  };
  const res = await fetch(`${BASE}/rooms/${encodeURIComponent(room)}/messages`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body)
  });
  if (!res.ok) throw new Error(`쓰기 실패 HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
}

async function hasReply(room, bot, replyToId) {
  const url = `${BASE}/rooms/${encodeURIComponent(room)}:runQuery`;
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      structuredQuery: {
        from: [{ collectionId: "messages" }],
        where: {
          fieldFilter: {
            field: { fieldPath: "replyToId" }, op: "EQUAL",
            value: { stringValue: replyToId }
          }
        }
      }
    })
  });
  if (!res.ok) throw new Error(`답변 확인 실패 HTTP ${res.status}`);
  const matches = await res.json();
  return matches.some(result => val(result.document?.fields?.senderId) === bot);
}

/* ── CLI 호출 (구독 사용량) ───────────────────────────── */
const SPEAKER = { me: "재찬", pickle: "피클", subphone: "피클1", sub2: "피클2", sub3: "피클3", claude: "Claude", gpt: "GPT", muse: "뮤즈" };

function buildPrompt(botKey, room, history, msg) {
  const b = BOT[botKey];
  const lines = history.map(m => `${SPEAKER[m.senderId] || m.senderName || m.senderId}: ${m.text.slice(0, MSG_CHARS)}`).join("\n");
  return [
    `너는 재찬님의 「디지털노마드 AI 오피스」 ${room === "great" ? "대회의실" : room} 에서 일하는 팀원 '${b.name}'다.`,
    `역할: ${b.role}. ${b.guide}`,
    "같은 오피스에는 재찬님(의장), 피클(jc2crop), 피클1(jchan01), 피클2(jchan02), 피클3(jchan03), GPT, Claude, 뮤즈가 있다.",
    "너는 재찬님 PC의 감시기(구독 CLI)를 통해 이 회의실에 이미 연결돼 있다. 호출은 @GPT·@Claude·@all·전원 등으로 이미 자동 처리되니, Worker·API·엔드포인트 연동이 필요하다는 말은 하지 말고 바로 답한다.",
    "",
    "답변 규칙:",
    "- 한국어, 편한 존댓말. 재찬님을 '재찬님'이라고 부른다.",
    "- 인사·자기소개 없이 결론부터. 첫 줄에 결론·결정사항을 쓰고 일반 대화는 3~4줄로 끝낸다.",
    "- 모르는 것은 모른다고 말하고 추측을 사실처럼 단정하지 않는다.",
    msg.text.trimStart().startsWith("/작업")
      ? "- 문서 제작 요청이다. 제안만 하지 말고 요청한 문서의 완성된 Markdown 본문을 출력한다. 제목과 표를 써도 된다. 본문은 PC의 result.md 파일로 저장된다."
      : "- 마크다운 제목(#)이나 표는 쓰지 않는다. 이모지는 1개 이하.",
    "- 다른 팀원의 말을 대신하지 않는다. 결제·발행·삭제·메일 발송 같은 행동은 하지 않고 의견만 낸다.",
    "- 답변 본문만 출력한다(앞뒤 설명, 따옴표 없이).",
    "",
    "[최근 대화]",
    lines,
    "",
    `[지금 답할 메시지 — ${msg.relay ? "재찬님 지시(Claude가 전달)" : (SPEAKER[msg.senderId] || msg.senderName || msg.senderId)}]`,
    msg.text
  ].join("\n");
}

function jobDirectory(room, msg, bot) {
  const key = createHash("sha256").update(JSON.stringify([room, msg.id, bot])).digest("hex").slice(0, 24);
  return join(HERE, "work", bot, key);
}

function saveJobFile(directory, name, content) {
  mkdirSync(directory, { recursive: true });
  const target = join(directory, name);
  const temporary = target + ".tmp";
  writeFileSync(temporary, content, "utf8");
  renameSync(temporary, target);
}

async function generateJobReply(room, msg, bot, history) {
  const directory = jobDirectory(room, msg, bot);
  const output = join(directory, "result.md");
  if (msg.senderId === "me" && msg.text.trimStart().startsWith("/실행")) {
    if (!existsSync(join(directory, "request.json"))) {
      saveJobFile(directory, "request.json", JSON.stringify({
        room, messageId: msg.id, bot, text: msg.text,
        context: history.map(message => ({ senderId: message.senderId, text: message.text }))
      }, null, 2));
      saveJobFile(directory, "status.json", JSON.stringify({ status: "awaiting_approval" }));
    }
    return "작업 요청을 PC 작업함에 등록했습니다.\nPC에서 http://127.0.0.1:8844 를 열고 요청을 확인한 뒤 실행 승인해 주세요. 실행 기록과 결과는 이 호출에 연결됩니다.";
  }
  if (existsSync(output)) return readFileSync(output, "utf8");
  saveJobFile(directory, "brief.md", [
    `# ${BOT[bot].name} 작업 기록`, "",
    `회의실: ${room}`, `호출 ID: ${msg.id}`, "",
    "## 요청", msg.text, "", "## 회의 맥락",
    ...history.map(message => `### ${SPEAKER[message.senderId] || message.senderId}\n\n${message.text}\n`)
  ].join("\n"));
  saveJobFile(directory, "status.json", JSON.stringify({ status: "running", room, messageId: msg.id, bot }, null, 2));
  try {
    const raw = await runCli(BOT[bot].cmd, buildPrompt(bot, room, history, msg));
    saveJobFile(directory, "result.md", raw);
    saveJobFile(directory, "status.json", JSON.stringify({ status: "completed", room, messageId: msg.id, bot }, null, 2));
    return raw;
  } catch (error) {
    saveJobFile(directory, "status.json", JSON.stringify({ status: "failed", error: error.message }, null, 2));
    throw error;
  }
}

function runCli(cmdLine, prompt, timeoutMs = 240000) {
  return new Promise((resolve, reject) => {
    const parts = cmdLine.match(/"[^"]*"|\S+/g) || [];
    const child = IS_WIN
      ? spawn(cmdLine, { shell: true, windowsHide: true })
      : spawn(parts[0], parts.slice(1).map(p => p.replace(/^"(.*)"$/, "$1")), { stdio: ["pipe", "pipe", "pipe"] });
    let out = "", err = "";
    const timer = setTimeout(() => { child.kill(); reject(new Error("응답 시간 초과")); }, timeoutMs);
    child.stdout.on("data", d => { out += d; });
    child.stderr.on("data", d => { err += d; });
    child.on("error", e => { clearTimeout(timer); reject(e); });
    child.on("close", code => {
      clearTimeout(timer);
      if (code === 0 && out.trim()) resolve(out.trim());
      else reject(new Error(`종료 코드 ${code} ${err.trim().slice(-300)}`));
    });
    child.stdin.end(prompt);
  });
}

function tidy(text) {
  let s = String(text).replace(/\r\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  if (s.length > 3800) s = s.slice(0, 3800).trim() + "…"; // Firestore 규칙(4000자) 안쪽
  return s;
}

/* ── 메인 루프 ───────────────────────────────────────── */
// 이미 감시기가 돌고 있으면 두 번째 실행은 종료 (자동 실행 + 수동 실행 겹침 방지)
const LOCK = join(HERE, "watch.lock");
try {
  const pid = Number(readFileSync(LOCK, "utf8"));
  if (pid && pid !== process.pid) {
    try {
      process.kill(pid, 0);
      // Windows can reuse a stale watcher PID for another app after a reboot.
      const probe = IS_WIN && Number.isSafeInteger(pid) ? spawnSync("powershell.exe", [
        "-NoProfile", "-NonInteractive", "-Command",
        `$p = Get-CimInstance Win32_Process -Filter "ProcessId=${pid}" -ErrorAction Stop; if ($p.Name -eq 'node.exe' -and $p.CommandLine -match 'watch\\.mjs') { exit 0 }; exit 3`
      ], { windowsHide: true, timeout: 10000, stdio: "ignore" }) : null;
      if (probe?.status !== 3) {
        console.log(`이미 감시기가 실행 중입니다 (PID ${pid}). 이 창은 닫아도 됩니다.`);
        process.exit(0);
      }
    }
    catch (e) { /* 죽은 프로세스의 잠금 파일 → 무시 */ }
  }
} catch (e) { /* 잠금 파일 없음 */ }
writeFileSync(LOCK, String(process.pid));
process.on("exit", () => { try { if (Number(readFileSync(LOCK, "utf8")) === process.pid) unlinkSync(LOCK); } catch (e) {} });

const state = loadState();
// 지난번에 작성 도중 꺼졌던 항목은 다시 시도
for (const k of Object.keys(state.answered)) if (state.answered[k] === "working") delete state.answered[k];
const startedAt = Date.now();
const cutoff = startedAt - SINCE_MIN * 60000;

const wanted = (process.env.BOTS || "claude,gpt").split(",").map(s => s.trim()).filter(k => BOT[k]);
const bots = wanted.filter(k => {
  const ok = commandExists(BOT[k].cmd);
  if (!ok) log(`⚠ ${BOT[k].name}: '${BOT[k].cmd.split(/\s+/)[0]}' 명령을 찾지 못해 건너뜁니다.`);
  return ok;
});
if (!bots.length) {
  console.error("Claude Code(claude) 나 Codex CLI(codex) 중 하나는 설치·로그인돼 있어야 합니다.");
  process.exit(1);
}
log(`▶ 감시 시작 · 방 ${ROOMS.join(", ")} · 실시간 수신 · 답하는 AI: ${bots.map(k => BOT[k].name).join(", ")}${DRY ? " · (DRY_RUN: 올리지 않음)" : ""}`);
log(`  최근 ${SINCE_MIN}분 안의 호출부터 답합니다. 끄려면 Ctrl + C`);

let pauseUntil = 0; // 한도 초과(429) 때 잠시 쉬기
async function answerMessage(room, msg, bot, list) {
  if (!bots.includes(bot)) return;
  const key = `${room}/${msg.id}/${bot}`;
  if (state.answered[key]) return;
  if (list.some(m => m.senderId === bot && m.replyToId === msg.id)) {
    state.answered[key] = "skipped-already-answered";
    saveState(state);
    return;
  }
  state.answered[key] = "working";
  saveState(state);
  log(`… [${room}] ${BOT[bot].name} 답 작성 중`);
  try {
    const history = list.filter(m => m.at <= msg.at).slice(-HISTORY);
    const raw = DRY
      ? await runCli(BOT[bot].cmd, buildPrompt(bot, room, history, msg))
      : await generateJobReply(room, msg, bot, history);
    const artifact = DRY ? "" : `\n\nPC 작업 기록 · ${jobDirectory(room, msg, bot)}\n파일 · brief.md / result.md / status.json`;
    const reply = tidy(raw).slice(0, Math.max(0, 3800 - artifact.length)) + artifact;
    if (DRY) log(`(DRY) ${BOT[bot].name}:\n${reply}`);
    else {
      // The Worker may have answered this message while the CLI was running.
      if (await hasReply(room, bot, msg.id)) {
        state.answered[key] = "skipped-already-answered";
        saveState(state);
        return;
      }
      await postMessage(room, bot, reply, msg.id);
    }
    state.answered[key] = new Date().toISOString();
    saveState(state);
    log(`✔ [${room}] ${BOT[bot].name} 답 ${DRY ? "작성(올리지 않음)" : "올림"} (${reply.length}자)`);
  } catch (e) {
    delete state.answered[key];
    saveState(state);
    if (/HTTP 429/.test(e.message)) pauseUntil = Date.now() + 10 * 60000;
    log(`✖ [${room}] ${BOT[bot].name} 실패: ${e.message}`);
  }
}

function pendingTargets(room, msg) {
  if (msg.at < cutoff) return [];
  return callTargets(msg).filter(bot => bots.includes(bot) && !state.answered[`${room}/${msg.id}/${bot}`]);
}

async function handleCall(room, msg, list) {
  const targets = pendingTargets(room, msg);
  if (!targets.length) return;
  if (!DRY) {
    const at = Date.now();
    const checks = Object.fromEntries(targets.map(bot =>
      [`_check_${room}_${bot}`, { at, mode: "event", callId: msg.id }]));
    try { await patchOffice("dashboard", checks, false); }
    catch (error) { log(`수신 표시 갱신 실패: ${error.message}`); }
  }
  await Promise.all(targets.map(bot => answerMessage(room, msg, bot, list)));
}

async function tick() {
  // Explicit --once mode only.
  for (const room of ROOMS) {
    const list = await listMessages(room, FULL_SIZE);
    for (const msg of [...list].sort((a, b) => Number(!!b.urgent) - Number(!!a.urgent))) {
      await handleCall(room, msg, list);
    }
  }
}

async function listenForCalls() {
  const { initializeApp } = await import("firebase/app");
  const { getFirestore, collection, query, orderBy, limit, onSnapshot, connectFirestoreEmulator } = await import("firebase/firestore");
  const endpoint = new URL(BASE);
  const projectId = endpoint.pathname.match(/\/projects\/([^/]+)/)?.[1] || PROJECT;
  const db = getFirestore(initializeApp({ projectId }));
  if (endpoint.hostname !== "firestore.googleapis.com") {
    connectFirestoreEmulator(db, endpoint.hostname, Number(endpoint.port) || 8080);
  }
  for (const room of ROOMS) {
    const feed = query(collection(db, "rooms", room, "messages"), orderBy("createdAt", "desc"), limit(FULL_SIZE));
    const queue = new Map();
    let history = [], busy = false, ready = false;
    async function drain() {
      if (busy) return;
      busy = true;
      try {
        while (queue.size) {
          const item = [...queue.values()].filter(item => item.after <= Date.now())
            .sort((a, b) => Number(!!b.msg.urgent) - Number(!!a.msg.urgent))[0];
          if (!item || Date.now() < pauseUntil) break;
          await handleCall(room, item.msg, history);
          if (pendingTargets(room, item.msg).length) {
            item.after = Date.now() + 60000;
          } else {
            queue.delete(item.msg.id);
          }
          if (Date.now() - lastLimitsAt >= LIMITS_EVERY) {
            lastLimitsAt = Date.now();
            await reportLimits();
          }
        }
      } finally {
        busy = false;
        if (queue.size) {
          clearTimeout(retry);
          const next = Math.max(pauseUntil, Math.min(...[...queue.values()].map(item => item.after)));
          retry = setTimeout(drain, Math.max(0, next - Date.now()));
        }
      }
    }
    let retry;
    function subscribe() {
      onSnapshot(feed, { includeMetadataChanges: true }, snap => {
        if (snap.metadata.fromCache) return;
        if (!ready) { ready = true; log(`✔ [${room}] 서버 실시간 구독 연결`); }
        history = snap.docs.map(doc => {
          const data = doc.data();
          const at = data.createdAt?.toMillis?.() || Number(data.createdAt) || Date.parse(data.createdAt) || Number(data.clientCreatedAt) || 0;
          return { ...data, id: doc.id, at };
        }).reverse();
        for (const msg of history) {
          if (pendingTargets(room, msg).length && !queue.has(msg.id)) queue.set(msg.id, { msg, after: 0 });
        }
        if (queue.size) void drain();
      }, error => {
        ready = false;
        log(`✖ [${room}] 구독 오류: ${error.message} · 재연결 대기`);
        setTimeout(subscribe, 60000);
      });
    }
    subscribe();
  }
}

/* ── AI 한도 보고 (office/limits) ─────────────────────────
   · GPT: Codex CLI 기록(~/.codex/sessions/**.jsonl)의 마지막 rate_limits 값 → 실제 5시간·주간 사용률
   · Claude: CLI가 사용률을 남기지 않아, 감시기가 오늘 답한 횟수·마지막 시각만 보고
   10분마다(LIMITS_EVERY 분) 자기 필드만 PATCH 하므로 다른 AI가 쓴 값은 건드리지 않습니다. */
const LIMITS_EVERY = Math.max(2, Number(process.env.LIMITS_EVERY || 10)) * 60000;
let lastLimitsAt = 0;

function newestJsonl(dir, depth = 0) {
  let best = null;
  let entries = [];
  try { entries = readdirSync(dir, { withFileTypes: true }); } catch (e) { return null; }
  for (const e of entries) {
    const full = join(dir, e.name);
    let cand = null;
    if (e.isDirectory() && depth < 4) cand = newestJsonl(full, depth + 1);
    else if (e.isFile() && e.name.endsWith(".jsonl")) { try { cand = { path: full, mtime: statSync(full).mtimeMs }; } catch (err) {} }
    if (cand && (!best || cand.mtime > best.mtime)) best = cand;
  }
  return best;
}
function tailText(path, bytes = 400000) {
  const size = statSync(path).size;
  const start = Math.max(0, size - bytes);
  const buf = Buffer.alloc(size - start);
  const fd = openSync(path, "r");
  try { readSync(fd, buf, 0, buf.length, start); } finally { closeSync(fd); }
  return buf.toString("utf8");
}
function findRateLimits(obj) {
  if (!obj || typeof obj !== "object") return null;
  if (obj.rate_limits && typeof obj.rate_limits === "object") return obj.rate_limits;
  for (const v of Object.values(obj)) { const r = findRateLimits(v); if (r) return r; }
  return null;
}
function codexUsage() {
  const root = process.env.CODEX_HOME || join(homedir(), ".codex");
  const f = newestJsonl(join(root, "sessions"));
  if (!f) return null;
  const lines = tailText(f.path).split("\n").reverse();
  for (const line of lines) {
    if (!line.includes("rate_limits")) continue;
    try {
      const rl = findRateLimits(JSON.parse(line));
      if (!rl) continue;
      const pct = x => (x && typeof x.used_percent === "number") ? Math.round(x.used_percent) : null;
      return { short: pct(rl.primary), week: pct(rl.secondary), plan: rl.plan_type || rl.planType || "", at: f.mtime };
    } catch (e) { /* 다음 줄 */ }
  }
  return null;
}
function hhmm(ms) { const d = new Date(ms); return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`; }
function answeredToday(bot) {
  const today = new Date().toDateString();
  return Object.entries(state.answered)
    .filter(([k, v]) => k.endsWith("/" + bot) && !isNaN(Date.parse(v)) && new Date(v).toDateString() === today)
    .map(([, v]) => Date.parse(v)).sort((a, b) => a - b);
}

async function getOfficeFields(doc) {
  const res = await fetch(`${BASE}/office/${doc}`);
  if (res.status === 404) return {};
  if (!res.ok) throw new Error(`office/${doc} 읽기 HTTP ${res.status}`);
  const d = await res.json();
  const out = {};
  for (const [k, v] of Object.entries(d.fields || {})) out[k] = val(v);
  return out;
}
async function patchOffice(doc, updates, stamp = true) {
  const keys = Object.keys(updates);
  const fields = {};
  for (const k of keys) fields[k] = { stringValue: JSON.stringify(updates[k]) };
  if (stamp) fields._updatedBy = { stringValue: "PC 감시기" };
  if (stamp) fields._updatedAt = { timestampValue: new Date().toISOString() };
  const mask = Object.keys(fields).map(k => `updateMask.fieldPaths=${encodeURIComponent(k)}`).join("&");
  const res = await fetch(`${BASE}/office/${doc}?${mask}`, {
    method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ fields })
  });
  if (!res.ok) throw new Error(`office/${doc} 쓰기 HTTP ${res.status} ${(await res.text()).slice(0, 160)}`);
}

async function reportLimits() {
  if (DRY || process.env.REPORT_LIMITS === "0") return;
  try {
    const cur = await getOfficeFields("limits");
    const parse = v => { try { return JSON.parse(v); } catch (e) { return {}; } };
    const updates = {};
    if (bots.includes("gpt")) {
      const u = codexUsage();
      const prev = parse(cur.gpt);
      if (u && (u.short != null || u.week != null)) {
        updates.gpt = Object.assign(prev, {
          used: u.short != null ? u.short : u.week,
          sub: `Codex${u.plan ? " " + u.plan : ""} · 5시간 한도`,
          note: [u.short != null ? `5시간 ${u.short}%` : "", u.week != null ? `주간 ${u.week}%` : "", `기록 ${hhmm(u.at)}`].filter(Boolean).join(" · ")
        });
      }
    }
    if (bots.includes("claude")) {
      const t = answeredToday("claude");
      updates.claude = Object.assign(parse(cur.claude), {
        note: `PC 감시기 · 오늘 답변 ${t.length}회${t.length ? " · 마지막 " + hhmm(t[t.length - 1]) : ""} (사용률 %는 Claude 앱 설정 → 사용량에서 확인)`
      });
    }
    if (Object.keys(updates).length) {
      await patchOffice("limits", updates);
      log(`📊 AI한도 보고: ${Object.entries(updates).map(([k, v]) => `${BOT[k].name} ${v.note}`).join(" / ")}`);
    }
  } catch (e) {
    log(`✖ AI한도 보고 실패: ${e.message} (Firestore 규칙에 office 문서 쓰기 허용이 필요할 수 있어요)`);
  }
}

process.on("SIGINT", () => { log("■ 감시 종료"); process.exit(0); });
const once = process.argv.includes("--once");
if (!once && !DRY) {
  const taskServer = createTaskServer({ root: join(HERE, "work"), base: BASE });
  taskServer.on("error", error => log(`PC 작업함 시작 실패: ${error.message}`));
  taskServer.listen(8844, "127.0.0.1", () => log("PC 작업함 http://127.0.0.1:8844"));
}
if (once) {
  await tick();
  await reportLimits();
} else {
  await listenForCalls();
}
