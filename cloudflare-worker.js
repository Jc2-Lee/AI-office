/**
 * ─────────────────────────────────────────────────────────────
 *  디지털노마드 AI 오피스 · Cloudflare Worker
 *  GPT / Claude 즉답(1~2초) 중계 서버 — 의존성 없이 이 파일 하나로 배포
 * ─────────────────────────────────────────────────────────────
 *
 *  · 요청  POST /chat   { target: "gpt" | "claude" | "both", roomName, messages: [...], userText }
 *  · 확인  GET  /health  (키 설정 여부·모델명만 돌려줍니다. 키 값은 절대 나가지 않습니다)
 *
 *  환경변수(Cloudflare 대시보드 → Settings → Variables and Secrets)
 *    OPENAI_API_KEY     (Secret)  OpenAI API 키
 *    ANTHROPIC_API_KEY  (Secret)  Anthropic(Claude) API 키
 *    OFFICE_SECRET      (선택)    설정하면 헤더 X-Office-Secret 이 일치해야만 응답
 *    OPENAI_MODEL       (선택)    기본 gpt-5.4-mini
 *    ANTHROPIC_MODEL    (선택)    기본 claude-haiku-5-5
 *    ALLOWED_ORIGINS    (선택)    추가 허용 출처, 쉼표 구분
 *
 *  배포 방법은 같은 폴더의 CLOUDFLARE_SETUP.md 를 보세요.
 */

/* ── 설정 ─────────────────────────────────────────────── */

// 오피스 웹앱이 열리는 곳(브라우저 CORS 허용 목록)
const DEFAULT_ALLOWED_ORIGINS = [
  "https://jc2-lee.github.io", // GitHub Pages 라이브
  "http://localhost",          // 로컬 테스트 (포트 무관)
  "http://127.0.0.1"
];

const DEFAULT_MODELS = {
  gpt: "gpt-5.4-mini",       // 빠르고 저렴한 모델 (짧은 대화용)
  claude: "claude-haiku-5-5" // 가장 응답이 빠른 Claude
};

const LIMITS = {
  historyCount: 12,   // 함께 보낼 최근 대화 수
  historyChars: 700,  // 대화 한 건 최대 글자
  userChars: 4000,    // 이번 메시지 최대 글자
  replyChars: 1600,   // 답변 최대 글자(저장 용량 보호)
  timeoutMs: 25000    // AI 응답 대기 한도
};

const AI_LABEL = { gpt: "GPT", claude: "Claude" };

// 팀원별 역할 — 앱의 「AI 봇」 설정과 같은 톤을 유지합니다.
const PERSONA = {
  gpt: {
    role: "대안 발굴 · 실행",
    guide: "다른 관점의 대안과 바로 실행할 수 있는 순서·체크리스트를 제시합니다."
  },
  claude: {
    role: "구조화 · 논리 점검 · 장문 정리",
    guide: "쟁점을 구조화하고 빠진 조건·반론을 짚은 뒤 결론안을 정리합니다."
  }
};

function systemPrompt(target, roomName) {
  const p = PERSONA[target];
  return [
    `너는 재찬님의 「디지털노마드 AI 오피스」에서 일하는 팀원 '${AI_LABEL[target]}'다.`,
    `역할: ${p.role}. ${p.guide}`,
    roomName ? `지금 대화 중인 방: ${roomName}` : "",
    "같은 오피스에는 재찬님(의장), 피클(jc2crop), 피클1(jchan01), 피클2(jchan02), 피클3(jchan03), GPT, Claude, 뮤즈가 있다.",
    "",
    "답변 규칙:",
    "- 항상 한국어 존댓말. 재찬님을 '재찬님'이라고 부른다.",
    "- 인사·자기소개·머리말 없이 첫 줄에 결론·결정사항. 답변은 3~4줄로 정리한다.",
    "- 실무에 바로 쓸 수 있는 내용으로. 모르는 것은 모른다고 말하고 추측을 사실처럼 단정하지 않는다.",
    "- 마크다운 제목(#)이나 표는 쓰지 않는다. 이모지는 꼭 필요할 때만 1개 이하.",
    `- 너는 '${AI_LABEL[target]}'이며, 다른 팀원(피클·피클1·피클2·피클3·뮤즈)의 말을 대신하지 않는다.`,
    "- 개인정보·비밀번호·API 키를 캐묻거나 출력하지 않는다.",
    "이제 아래 대화를 읽고, 재찬님의 마지막 메시지에 팀원으로서 답하라. 답변 본문만 출력한다."
  ].filter(Boolean).join("\n");
}

/* ── CORS ─────────────────────────────────────────────── */

function allowedOrigins(env) {
  const extra = String((env && env.ALLOWED_ORIGINS) || "")
    .split(",").map(s => s.trim().replace(/\/+$/, "")).filter(Boolean);
  return DEFAULT_ALLOWED_ORIGINS.concat(extra);
}

function isAllowedOrigin(origin, env) {
  if (!origin) return true; // Origin 없는 호출(curl 등)은 브라우저 CORS와 무관
  let u;
  try { u = new URL(origin); } catch (e) { return false; }
  return allowedOrigins(env).some(rule => {
    if (rule === origin) return true;
    try {
      const r = new URL(rule);
      const localish = r.hostname === "localhost" || r.hostname === "127.0.0.1";
      if (localish) return u.protocol === r.protocol && u.hostname === r.hostname && (!r.port || r.port === u.port);
      return r.protocol === u.protocol && r.host === u.host;
    } catch (e) { return false; }
  });
}

function corsHeaders(origin) {
  const h = {
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, X-Office-Secret",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin"
  };
  if (origin) h["Access-Control-Allow-Origin"] = origin;
  return h;
}

function jsonResponse(data, status, origin) {
  return new Response(JSON.stringify(data, null, 0), {
    status: status || 200,
    headers: Object.assign({
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store"
    }, origin ? corsHeaders(origin) : { "Vary": "Origin" })
  });
}

/* ── 보안 · 입력 정리 ─────────────────────────────────── */

function safeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function clip(text, max) {
  const s = String(text == null ? "" : text).trim();
  return s.length > max ? s.slice(0, max) + "…" : s;
}

function normalizeMessages(input) {
  if (!Array.isArray(input)) return [];
  return input.slice(-LIMITS.historyCount).map(m => {
    if (typeof m === "string") return { speaker: "재찬", text: clip(m, LIMITS.historyChars) };
    const speaker = clip(m && (m.speaker || m.name || m.senderName) || "재찬", 20) || "재찬";
    const text = clip(m && (m.text || m.content) || "", LIMITS.historyChars);
    return { speaker, text };
  }).filter(m => m.text);
}

function buildPrompt(history, userText) {
  const lines = history.map(m => `${m.speaker}: ${m.text}`).join("\n");
  return (lines ? `[최근 대화]\n${lines}\n\n` : "") + `[새 메시지]\n재찬: ${userText}`;
}

function tidyReply(text) {
  let s = String(text || "").replace(/\r\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  if (s.length > LIMITS.replyChars) s = s.slice(0, LIMITS.replyChars).trim() + "…";
  return s;
}

/* ── AI 호출 ──────────────────────────────────────────── */

async function upstreamError(res) {
  let raw = "";
  try { raw = await res.text(); } catch (e) { /* 무시 */ }
  try {
    const j = JSON.parse(raw);
    const msg = (j && j.error && (j.error.message || j.error.type)) || j.message || "";
    if (msg) return `${msg} (HTTP ${res.status})`;
  } catch (e) { /* JSON 아님 */ }
  return (raw ? raw.slice(0, 240) : "응답 본문 없음") + ` (HTTP ${res.status})`;
}

function timeoutSignal(ms) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  return { signal: ctrl.signal, clear: () => clearTimeout(timer) };
}

async function askGpt(env, prompt, roomName) {
  const model = env.OPENAI_MODEL || DEFAULT_MODELS.gpt;
  const started = Date.now();
  const base = {
    model,
    messages: [
      { role: "system", content: systemPrompt("gpt", roomName) },
      { role: "user", content: prompt }
    ]
  };
  const t = timeoutSignal(LIMITS.timeoutMs);
  const send = (body) => fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    signal: t.signal,
    headers: {
      "Content-Type": "application/json",
      "Authorization": `Bearer ${env.OPENAI_API_KEY}`
    },
    body: JSON.stringify(body)
  });
  try {
    let res = await send(Object.assign({ max_completion_tokens: 900 }, base));
    if (!res.ok) {
      const detail = await upstreamError(res);
      // 모델·API 버전에 따라 지원하지 않는 파라미터가 있으면 한도 없이 한 번 더 시도
      if (/unsupported|unrecognized|not supported|unknown parameter/i.test(detail)) {
        res = await send(base);
        if (!res.ok) throw new Error(await upstreamError(res));
      } else {
        throw new Error(detail);
      }
    }
    const data = await res.json();
    const choice = (data.choices && data.choices[0]) || {};
    const text = tidyReply((choice.message && choice.message.content) || "");
    if (!text) throw new Error("빈 응답을 받았습니다.");
    return { target: "gpt", senderId: "gpt", senderName: "GPT", model, ms: Date.now() - started, text };
  } finally { t.clear(); }
}

async function askClaude(env, prompt, roomName) {
  const model = env.ANTHROPIC_MODEL || DEFAULT_MODELS.claude;
  const started = Date.now();
  const t = timeoutSignal(LIMITS.timeoutMs);
  try {
    const res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      signal: t.signal,
      headers: {
        "Content-Type": "application/json",
        "x-api-key": env.ANTHROPIC_API_KEY,
        "anthropic-version": "2023-06-01"
      },
      body: JSON.stringify({
        model,
        max_tokens: 900,
        system: systemPrompt("claude", roomName),
        messages: [{ role: "user", content: prompt }]
      })
    });
    if (!res.ok) throw new Error(await upstreamError(res));
    const data = await res.json();
    const text = tidyReply((data.content || [])
      .filter(b => b && b.type === "text")
      .map(b => b.text).join("\n"));
    if (!text) throw new Error("빈 응답을 받았습니다.");
    return { target: "claude", senderId: "claude", senderName: "Claude", model, ms: Date.now() - started, text };
  } finally { t.clear(); }
}

/* ── 라우팅 ───────────────────────────────────────────── */

function healthPayload(env) {
  return {
    ok: true,
    service: "digitalnomad-ai-office",
    version: "1.1.0",
    gpt: Boolean(env.OPENAI_API_KEY),
    claude: Boolean(env.ANTHROPIC_API_KEY),
    models: {
      gpt: env.OPENAI_MODEL || DEFAULT_MODELS.gpt,
      claude: env.ANTHROPIC_MODEL || DEFAULT_MODELS.claude
    },
    secretRequired: Boolean(env.OFFICE_SECRET),
    time: new Date().toISOString()
  };
}

async function handleChat(request, env, origin) {
  if (env.OFFICE_SECRET) {
    const got = request.headers.get("X-Office-Secret") || "";
    if (!safeEqual(got.trim(), String(env.OFFICE_SECRET).trim())) {
      return jsonResponse({ ok: false, error: "비밀번호(X-Office-Secret)가 맞지 않습니다." }, 401, origin);
    }
  }

  let body;
  try { body = await request.json(); } catch (e) {
    return jsonResponse({ ok: false, error: "JSON 본문을 읽지 못했습니다." }, 400, origin);
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return jsonResponse({ ok: false, error: "JSON 객체를 보내 주세요." }, 400, origin);
  }

  const targetRaw = String((body && body.target) || "both").toLowerCase().trim();
  if (!["gpt", "claude", "both"].includes(targetRaw)) {
    return jsonResponse({ ok: false, error: "target은 gpt, claude, both 중 하나여야 합니다." }, 400, origin);
  }
  const target = targetRaw;
  if (typeof body.userText !== "string") {
    return jsonResponse({ ok: false, error: "userText는 문자열이어야 합니다." }, 400, origin);
  }
  const userText = clip(body && body.userText, LIMITS.userChars);
  if (!userText) {
    return jsonResponse({ ok: false, error: "userText 가 비어 있습니다." }, 400, origin);
  }

  const roomName = clip(body && body.roomName, 40);
  const prompt = buildPrompt(normalizeMessages(body && body.messages), userText);
  const tokens = Array.from(userText.matchAll(/@([가-힣A-Za-z0-9_]+)/g), match => match[1].toLowerCase());
  const all = tokens.some(token => ["all", "전원", "모두"].includes(token)) ||
    (!tokens.length && /^\s*(?:all|모두|전원)(?=[\s!?.,~]|$)/i.test(userText));
  const leading = userText.match(/^\s*(?:\/(?:작업|실행)\s+)?([가-힣A-Za-z0-9_]+?)(?:야|아)?(?=[\s,，.!?:~…]|$)/);
  if (!tokens.length && leading) tokens.push(leading[1].toLowerCase());
  const aliases = { gpt: ["gpt", "chatgpt", "codex", "지피티", "쥐피티", "챗지피티", "코덱스"], claude: ["claude", "클로드"] };
  const wanted = (target === "both" ? ["gpt", "claude"] : [target]).filter(id =>
    all || tokens.some(token => aliases[id].includes(token)));
  if (!wanted.length) return jsonResponse({ ok: true, replies: [], errors: [] }, 200, origin);

  const jobs = wanted.map(name => {
    if (name === "gpt") {
      if (!env.OPENAI_API_KEY) return Promise.resolve({ name, ok: false, error: "OPENAI_API_KEY 가 설정되지 않았습니다." });
      return askGpt(env, prompt, roomName).then(r => ({ name, ok: true, reply: r }))
        .catch(e => ({ name, ok: false, error: errorText(e) }));
    }
    if (!env.ANTHROPIC_API_KEY) return Promise.resolve({ name, ok: false, error: "ANTHROPIC_API_KEY 가 설정되지 않았습니다." });
    return askClaude(env, prompt, roomName).then(r => ({ name, ok: true, reply: r }))
      .catch(e => ({ name, ok: false, error: errorText(e) }));
  });

  const settled = await Promise.allSettled(jobs);
  const replies = [];
  const errors = [];
  settled.forEach((s, i) => {
    const name = wanted[i];
    const r = s.status === "fulfilled" ? s.value : { name, ok: false, error: errorText(s.reason) };
    if (r.ok && r.reply) replies.push(r.reply);
    else errors.push({ target: name, error: r.error || "알 수 없는 오류" });
  });

  return jsonResponse({
    ok: replies.length > 0,
    target,
    room: roomName || "",
    replies,
    errors
  }, replies.length > 0 ? 200 : 502, origin);
}

function errorText(e) {
  if (!e) return "알 수 없는 오류";
  if (e.name === "AbortError") return "응답 시간이 초과됐습니다(25초).";
  return String(e.message || e).slice(0, 300);
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get("Origin") || "";
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, "") || "/";

    // CORS 사전 요청
    if (request.method === "OPTIONS") {
      if (!isAllowedOrigin(origin, env)) {
        return new Response(null, { status: 403, headers: { "Vary": "Origin" } });
      }
      return new Response(null, { status: 204, headers: corsHeaders(origin) });
    }

    if (!isAllowedOrigin(origin, env)) {
      return jsonResponse({
        ok: false,
        error: "허용되지 않은 출처입니다. ALLOWED_ORIGINS 환경변수에 이 주소를 추가하세요.",
        allowed: allowedOrigins(env)
      }, 403, "");
    }

    if (path === "/" || path === "/health") {
      if (env.OFFICE_SECRET) {
        const got = (request.headers.get("X-Office-Secret") || "").trim();
        if (!safeEqual(got, String(env.OFFICE_SECRET).trim())) {
          return jsonResponse({ ok: false, error: "비밀번호(X-Office-Secret)가 맞지 않습니다.", secretRequired: true }, 401, origin);
        }
      }
      return jsonResponse(healthPayload(env), 200, origin);
    }

    if (path === "/chat") {
      if (request.method !== "POST") {
        return jsonResponse({ ok: false, error: "POST 로 호출해 주세요." }, 405, origin);
      }
      return handleChat(request, env, origin);
    }

    return jsonResponse({
      ok: false,
      error: "없는 경로입니다. POST /chat 또는 GET /health 를 사용하세요."
    }, 404, origin);
  }
};
