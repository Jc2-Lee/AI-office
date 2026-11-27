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
 *    INTERVAL=60                확인 주기(초) (기본 60)
 *    SINCE_MIN=10               처음 켤 때 몇 분 전 메시지까지 답할지 (기본 10)
 *    BOTS=claude,gpt            답할 AI (기본: 설치된 것 자동)
 *    CLAUDE_CMD="claude -p --tools \"\""      Claude 호출 명령 (프롬프트는 stdin으로 들어감)
 *    CODEX_CMD="codex exec --skip-git-repo-check -"   Codex 호출 명령
 *    DRY_RUN=1                  답을 만들기만 하고 방에는 올리지 않음
 */
import { spawn, spawnSync } from "node:child_process";
import { readFileSync, writeFileSync, existsSync, unlinkSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const PROJECT = "jaechans-ai-office";
const BASE = process.env.FIRESTORE_BASE ||
  `https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/documents`;
const ROOMS = (process.env.ROOMS || "great").split(",").map(s => s.trim()).filter(Boolean);
const INTERVAL = Math.max(15, Number(process.env.INTERVAL || 60)) * 1000;
const SINCE_MIN = Number(process.env.SINCE_MIN || 10);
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
    cmd: process.env.CODEX_CMD || `codex exec --skip-git-repo-check -`,
    role: "대안 발굴 · 실행",
    guide: "다른 관점의 대안과 바로 실행할 수 있는 순서·체크리스트를 제시합니다.",
    pattern: /(?:^|[^A-Za-z0-9])(?:gpt|chatgpt|지피티|쥐피티|챗지피티)(?![A-Za-z0-9])/i
  }
};
const ALL = /@\s*(all|모두|전원)(?![A-Za-z0-9가-힣])/i;

/* ── 유틸 ─────────────────────────────────────────────── */
const log = (...a) => console.log(new Date().toLocaleTimeString("ko-KR", { hour12: false }), ...a);
const sleep = ms => new Promise(r => setTimeout(r, ms));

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

function detectTargets(text) {
  const s = String(text || "");
  if (ALL.test(s)) return ["claude", "gpt"];
  return Object.keys(BOT).filter(k => BOT[k].pattern.test(s));
}

/* ── Firestore REST ───────────────────────────────────── */
function val(f) {
  if (!f) return null;
  if ("stringValue" in f) return f.stringValue;
  if ("timestampValue" in f) return f.timestampValue;
  if ("integerValue" in f) return Number(f.integerValue);
  if ("doubleValue" in f) return f.doubleValue;
  if ("arrayValue" in f) return (f.arrayValue.values || []).map(val);
  return null;
}

async function listMessages(room) {
  const url = `${BASE}/rooms/${encodeURIComponent(room)}/messages?pageSize=60&orderBy=createdAt%20desc`;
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
      at: t
    };
  }).sort((a, b) => a.at - b.at);
}

async function postMessage(room, botKey, text) {
  const now = new Date();
  const body = {
    fields: {
      senderId: { stringValue: botKey },
      senderName: { stringValue: BOT[botKey].name },
      text: { stringValue: text },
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

/* ── CLI 호출 (구독 사용량) ───────────────────────────── */
const SPEAKER = { me: "재찬", pickle: "피클", subphone: "서브폰(보리)", sub2: "두부", sub3: "나나", claude: "Claude", gpt: "GPT", muse: "뮤즈" };

function buildPrompt(botKey, room, history, msg) {
  const b = BOT[botKey];
  const lines = history.map(m => `${SPEAKER[m.senderId] || m.senderName || m.senderId}: ${m.text.slice(0, 600)}`).join("\n");
  return [
    `너는 재찬님의 「디지털노마드 AI 오피스」 ${room === "great" ? "대회의실" : room} 에서 일하는 팀원 '${b.name}'다.`,
    `역할: ${b.role}. ${b.guide}`,
    "같은 오피스에는 재찬님(의장), 피클(본 계정 메인 AI 비서), 서브폰(서브1 보리), 두부(서브2), 나나(서브3), GPT, Claude, 뮤즈가 있다.",
    "",
    "답변 규칙:",
    "- 한국어, 편한 존댓말. 재찬님을 '재찬님'이라고 부른다.",
    "- 인사·자기소개 없이 결론부터. 필요한 만큼만 길게, 짧은 목록(- )은 써도 된다.",
    "- 모르는 것은 모른다고 말하고 추측을 사실처럼 단정하지 않는다.",
    "- 마크다운 제목(#)이나 표는 쓰지 않는다. 이모지는 1개 이하.",
    "- 다른 팀원의 말을 대신하지 않는다. 결제·발행·삭제·메일 발송 같은 행동은 하지 않고 의견만 낸다.",
    "- 답변 본문만 출력한다(앞뒤 설명, 따옴표 없이).",
    "",
    "[최근 대화]",
    lines,
    "",
    "[지금 답할 재찬님 메시지]",
    msg.text
  ].join("\n");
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
    try { process.kill(pid, 0); console.log(`이미 감시기가 실행 중입니다 (PID ${pid}). 이 창은 닫아도 됩니다.`); process.exit(0); }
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
log(`▶ 감시 시작 · 방 ${ROOMS.join(", ")} · ${INTERVAL / 1000}초마다 · 답하는 AI: ${bots.map(k => BOT[k].name).join(", ")}${DRY ? " · (DRY_RUN: 올리지 않음)" : ""}`);
log(`  최근 ${SINCE_MIN}분 안의 호출부터 답합니다. 끄려면 Ctrl + C`);

async function tick() {
  for (const room of ROOMS) {
    let list;
    try { list = await listMessages(room); } catch (e) { log(`✖ [${room}] ${e.message}`); continue; }
    for (const msg of list) {
      if (msg.senderId !== "me" || msg.at < cutoff) continue;
      for (const bot of detectTargets(msg.text)) {
        if (!bots.includes(bot)) continue;
        const key = `${room}/${msg.id}/${bot}`;
        if (state.answered[key]) continue;
        // Worker 등 다른 경로가 이미 답했으면 건너뜀 (중복 방지)
        if (list.some(m => m.senderId === bot && m.at > msg.at && m.at - msg.at < 10 * 60000)) {
          state.answered[key] = "skipped-already-answered"; saveState(state); continue;
        }
        state.answered[key] = "working"; saveState(state);
        log(`… [${room}] ${BOT[bot].name} 답 작성: "${msg.text.slice(0, 40)}"`);
        try {
          const history = list.filter(m => m.at <= msg.at).slice(-12);
          const reply = tidy(await runCli(BOT[bot].cmd, buildPrompt(bot, room, history, msg)));
          if (DRY) log(`(DRY) ${BOT[bot].name}:\n${reply}`);
          else await postMessage(room, bot, reply);
          state.answered[key] = new Date().toISOString(); saveState(state);
          log(`✔ [${room}] ${BOT[bot].name} 답 ${DRY ? "작성(올리지 않음)" : "올림"} (${reply.length}자)`);
        } catch (e) {
          delete state.answered[key]; saveState(state); // 다음 주기에 다시 시도
          log(`✖ [${room}] ${BOT[bot].name} 실패: ${e.message}`);
        }
      }
    }
  }
}

let stop = false;
process.on("SIGINT", () => { stop = true; log("■ 감시 종료"); process.exit(0); });
const once = process.argv.includes("--once");
do {
  await tick();
  if (once) break;
  await sleep(INTERVAL);
} while (!stop);
