import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const read = name => readFileSync(new URL(`../${name}`, import.meta.url), "utf8");

function app() {
  const elements = new Map();
  const storage = new Map();
  const intervals = new Set();
  const element = id => {
    if (!elements.has(id)) elements.set(id, {
      value: "", disabled: false, focus() {}, setAttribute() {}, querySelectorAll: () => [], classList: { toggle() {}, add() {}, remove() {} }
    });
    return elements.get(id);
  };
  const c = vm.createContext({
    window: {}, console, URL, URLSearchParams, AbortController,
    document: { addEventListener() {}, querySelector: element },
    localStorage: {
      getItem: key => storage.get(key) ?? null,
      setItem: (key, value) => storage.set(key, value), removeItem: key => storage.delete(key)
    },
    setTimeout, clearTimeout, requestAnimationFrame() {},
    setInterval: fn => { intervals.add(fn); return fn; },
    clearInterval: fn => intervals.delete(fn)
  });
  vm.runInContext(read("data.js"), c);
  vm.runInContext(read("app.js") + `
    globalThis.api = { state, KEYS, store, initMessages, subscribeRoom, sendMessage,
      subscribeOffice, subscribePresence, teardownFirebase, parseConfigText,
      maybeAiReply, switchRoom, renderDashboard, renderCalendar, renderLimits,
      saveDraft, addComposerText, messagesForRoom, recoverFailedMessage,
      renderMessages, changeRoomHistory, waitLabel, callMarkup, renderCallWaits, retryFailedMessage, parseMentions,
      discoverAgents, applyAgentDirectory, mentionName, nextMuseSlot, showInvitation, agentSetupPrompt, updateAgentSetup, agentStatus, visibleRoomMessages,
      subscribeSharedHistory, updateSharedHistory };
    renderMessages = renderModeBadge = renderRoomTabs = renderRoomStatus =
      renderComposerMeta = autoGrow = hideMentionPop = scrollChatToBottom =
      showView = toast = setAiTyping = () => {};
  `, c);
  c.api.initMessages();
  return { c, api: c.api, element, intervals, storage };
}

function firestore(h) {
  const listeners = [];
  const writes = [];
  h.c.window.__aiOfficeFs = {
    collection: (_db, ...path) => path.join("/"),
    doc: (_db, ...path) => path.join("/"),
    orderBy: (field, direction) => ({ field, direction }), limit: count => ({ count }),
    query: (path, order, limit) => ({ path, order, limit }),
    onSnapshot(query, next) {
      const listener = { query, next, stopped: false };
      listeners.push(listener);
      return () => { listener.stopped = true; };
    },
    serverTimestamp: () => 1,
    async setDoc(path, payload) { writes.push({ path, payload }); }
  };
  h.api.state.fb.db = {};
  h.api.state.fb.status = "live";
  return { listeners, writes, fs: h.c.window.__aiOfficeFs };
}

const snapshot = (id, at = 1000) => ({ docs: [{
  id, data: () => ({ text: id, senderId: "me", createdAt: { toMillis: () => at } })
}] });
const deferred = () => {
  let resolve;
  const promise = new Promise(r => { resolve = r; });
  return { promise, resolve };
};

test("전체 호출은 피클들과 뮤즈를 포함한 등록 멤버 ID를 멘션에 기록한다", () => {
  const h = app();
  for (const text of ["전원 나와", "모두 확인해 줘", "@all 검토해 줘", "@전원 의견 줘"]) {
    const mentions = Array.from(h.api.parseMentions(text));
    for (const id of ["all", "pickle", "subphone", "sub2", "sub3", "gpt", "claude", "muse", "muse10", "keyring", "vooy"]) {
      assert.ok(mentions.includes(id), `${text}: ${id}`);
    }
    assert.ok(!mentions.includes("me"));
  }
  assert.equal(h.api.parseMentions("보고서에 전원이라는 단어가 있어요").length, 0);
  assert.deepEqual(Array.from(h.api.parseMentions("@뮤즈10")), ["muse10"]);
  assert.deepEqual(Array.from(h.api.parseMentions("@보리")), ["subphone"]);
  h.c.window.AI_OFFICE_DATA.members.find(member => member.id === "muse").name = "기존 별명";
  assert.ok(h.api.parseMentions("@뮤즈2").includes("muse"));
  assert.deepEqual(Array.from(h.api.parseMentions("@뮤즈1")), ["muse1"]);
  assert.ok(!h.api.parseMentions("@뮤즈1").includes("muse"));
});

test("피클 등록 목록을 다시 받아도 이름과 개별 호출 대상이 유지된다", () => {
  const h = app();
  const { listeners } = firestore(h);
  h.api.subscribeSharedHistory();
  const snapshot = { exists: () => true, data: () => ({ _pickleAccounts: ["jchan04", "jchan04", "new_id"] }) };
  listeners[0].next(snapshot);
  listeners[0].next(snapshot);
  for (const [name, account, id] of [
    ["피클", "jc2crop", "pickle"], ["피클1", "jchan01", "subphone"],
    ["피클2", "jchan02", "sub2"], ["피클3", "jchan03", "sub3"],
    ["피클4", "jchan04", "pickle4"], ["피클5", "new_id", "pickle5"]
  ]) {
    for (const alias of [name, account]) assert.deepEqual(Array.from(h.api.parseMentions("@" + alias)), [id]);
    assert.ok(h.api.parseMentions("@all").includes(id));
  }
});

test("계정별 연결 확인은 자기 ID와 확인글이 함께 일치해야 한다", () => {
  const h = app();
  const prompt = h.api.agentSetupPrompt("muse10");
  assert.match(prompt, /10분마다/);
  assert.match(prompt, /"stringValue": "muse10"/);
  const challenge = JSON.parse(h.storage.get(h.api.KEYS.agentChallenges))["jaechans-ai-office/muse10"];
  h.element("#agentSetupSelect").value = "muse10";
  h.api.state.fb.status = "live";
  h.api.state.messages.great = [{ senderId: "muse", text: `회의실 연결 확인 ${challenge}` }];
  h.api.updateAgentSetup();
  assert.match(h.element("#agentSetupStatus").textContent, /확인 전/);
  h.api.state.messages.great.push({ senderId: "muse10", text: `회의실 연결 확인 ${challenge}` });
  h.api.updateAgentSetup();
  assert.match(h.element("#agentSetupStatus").textContent, /확인글 수신/);
});

test("AI 현황은 샘플과 실패 메시지를 실제 수신 기록으로 표시하지 않는다", () => {
  const h = app();
  const member = h.c.window.AI_OFFICE_DATA.members.find(member => member.id === "muse1");
  h.api.state.fb.status = "live";
  h.api.state.messages.great = [
    { senderId: "muse1", text: "샘플", createdAt: 1, seed: true },
    { senderId: "muse1", text: "실패", createdAt: 2, failed: true }
  ];
  assert.equal(h.api.agentStatus(member).label, "확인 전");
  h.api.state.messages.great.push({ senderId: "muse1", text: "회의실 연결 확인 test", createdAt: Date.now() });
  assert.equal(h.api.agentStatus(member).label, "확인글 수신");
  h.api.state.fb.status = "local";
  assert.equal(h.api.agentStatus(member).label, "확인 전");
});

test("호출 대기는 모델별 기준으로 계산하고 같은 호출의 답변으로만 완료한다", () => {
  const h = app();
  firestore(h);
  h.api.state.messages.great = [];
  const at = Date.now();
  const call = { id: "call-1", senderId: "me", text: "@전원 검토해 줘", createdAt: at };
  const muse = h.c.window.AI_OFFICE_DATA.members.find(member => member.id === "muse1");
  call.text = "@뮤즈1 GPT 의견 검토";
  assert.deepEqual(Array.from(h.api.parseMentions(call.text)), ["muse1"]);
  const heartbeat = { at: at - 120000, seconds: 600 };
  assert.equal(h.api.waitLabel(call, muse, heartbeat, at), "대기 중 · 다음 확인 8:00");
  assert.equal(h.api.waitLabel(call, muse, heartbeat, at + 480000), "확인 중 · 응답 미도착");
  assert.match(h.api.callMarkup(call, []), /개별 호출/);
  assert.doesNotMatch(h.api.callMarkup(call, [{ senderId: "gpt" }]), /완료/);
  assert.match(h.api.callMarkup(call, [{ senderId: "muse1" }]), /완료/);
  h.api.state.messages.great = [call, { id: "wrong", replyToId: call.id, senderId: "gpt" }];
  assert.deepEqual(Array.from(h.api.visibleRoomMessages("great"), m => m.id), [call.id]);
});

test("원문 ID 없는 기존 GPT·Claude 답변도 단일 전원 호출의 대기를 끝낸다", () => {
  const h = app();
  const call = { id: "all", senderId: "me", text: "@전원 확인", createdAt: 1000 };
  const gpt = { id: "g", senderId: "gpt", text: "결론", createdAt: 2000 };
  const claude = { id: "c", senderId: "claude", text: "결론", createdAt: 3000 };
  h.api.state.messages.great = [call, gpt, claude];
  const replies = h.api.visibleRoomMessages("great").filter(row => row.replyToId === call.id);
  assert.equal(replies.length, 2);
  assert.match(h.api.callMarkup(call, replies), /GPT · <span >완료/);
  assert.match(h.api.callMarkup(call, replies), /Claude · <span >완료/);
  h.api.state.messages.great.splice(1, 0, { ...call, id: "overlap", createdAt: 1500 });
  assert.ok(!h.api.visibleRoomMessages("great").find(row => row.id === "g").replyToId);
});

test("전송 재시도는 동일 ID를 유지하고 이미 저장된 메시지를 다시 쓰지 않는다", async () => {
  const h = app();
  const { fs, writes } = firestore(h);
  const original = { id: "retry-1", senderId: "me", text: "요청", mentions: [], createdAt: Date.now(), failed: true };
  const key = "/great";
  h.api.store.set(h.api.KEYS.failedMessages, { [key]: [original] });
  fs.getDoc = async () => ({ exists: () => true, data: () => original });
  await h.api.retryFailedMessage(original.id);
  assert.equal(writes.length, 0);
  assert.equal(h.api.store.get(h.api.KEYS.failedMessages, {})[key].length, 0);
  assert.equal(h.api.messagesForRoom("great").filter(message => message.id === original.id).length, 1);
});

test("대화 검색과 답변 원문은 현재 방에 표시할 수 있는 기록만 사용한다", () => {
  const h = app();
  const { listeners } = firestore(h);
  h.api.subscribeRoom();
  const doc = (id, senderId, text, extra = {}) => ({
    id, data: () => ({ senderId, text, createdAt: { toMillis: () => 1000 }, ...extra })
  });
  listeners[0].next({ docs: [
    doc("source", "me", "비공개가 될 <b>원문</b>"),
    doc("reply", "gpt", "찾을 답변", { replyToId: "source", attachmentName: "AGENDA.pdf" }),
    doc("legacy", "claude", "옛날 답변")
  ] });
  h.element("#chatSearchInput").value = "agenda.PDF";
  h.api.renderMessages();
  const html = () => h.element("#chatList").innerHTML;
  assert.match(html(), /data-reply-source="source"/);
  assert.match(html(), /&lt;b&gt;원문&lt;\/b&gt;/);
  assert.doesNotMatch(html(), /data-id="source"|옛날 답변|<b>원문<\/b>/);

  h.api.changeRoomHistory("great", true);
  listeners[0].next({ docs: [
    doc("source", "me", "비공개가 될 <b>원문</b>"),
    doc("new-reply", "gpt", "새 답변", {
      replyToId: "source", createdAt: { toMillis: () => Date.now() + 1000 }
    })
  ] });
  h.element("#chatSearchInput").value = "새 답변";
  h.api.renderMessages();
  assert.match(html(), /현재 대화에서 원문을 볼 수 없어요/);
  assert.doesNotMatch(html(), /비공개가 될|data-reply-source/);
});

test("선택·전체 삭제와 복원은 두 기기에 반영되고 새 글과 다른 방은 유지한다", async () => {
  const clients = [app(), app()];
  let data = { existingDashboardField: "보존" };
  const observers = [];
  const snap = () => ({ exists: () => true, data: () => data });
  for (const h of clients) {
    const { fs } = firestore(h);
    fs.onSnapshot = (_ref, next) => { observers.push(next); next(snap()); return () => {}; };
    fs.arrayUnion = (...ids) => ({ union: ids });
    fs.serverTimestamp = () => Date.now();
    fs.setDoc = async (_ref, patch, options) => {
      for (const [field, value] of Object.entries(patch)) {
        if (options.mergeFields) data[field] = value;
        else {
          assert.equal(options.merge, true);
          data[field] = { ...data[field], ...value, ids: [...new Set([...(data[field]?.ids || []), ...value.ids.union])] };
        }
      }
      observers.forEach(next => next(snap()));
    };
    h.api.state.messages = {
      great: [{ id: "one", text: "지울 글", createdAt: 1000 }, { id: "two", text: "남길 글", createdAt: 2000 }],
      command: [{ id: "one", text: "다른 방", createdAt: 1000 }]
    };
    h.api.subscribeSharedHistory();
  }
  await clients[0].api.updateSharedHistory("great", "selected", ["one"]);
  for (const h of clients) {
    assert.deepEqual(Array.from(h.api.visibleRoomMessages("great"), m => m.id), ["two"]);
    assert.equal(h.api.visibleRoomMessages("command").length, 1);
  }
  // 다른 기기에서 추가 선택 삭제해도 앞의 삭제 기록을 유지한다.
  await clients[1].api.updateSharedHistory("great", "selected", ["two"]);
  assert.deepEqual(data._chatHistory_great.ids, ["one", "two"]);
  await clients[0].api.updateSharedHistory("great", "all", ["one", "two"]);
  for (const h of clients) {
    h.api.state.messages.great.push({ id: "new", text: "삭제 후 새 글", createdAt: Date.now() + 5000 });
    assert.deepEqual(Array.from(h.api.visibleRoomMessages("great"), m => m.id), ["new"]);
  }
  await clients[1].api.updateSharedHistory("great", "restore");
  for (const h of clients) assert.equal(h.api.visibleRoomMessages("great").length, 3);
  assert.equal(data.existingDashboardField, "보존");
});

test("공통 삭제 실패는 화면 기록을 지우지 않는다", async () => {
  const h = app();
  const { fs } = firestore(h);
  h.api.state.messages.great = [{ id: "keep", createdAt: 1000 }];
  fs.arrayUnion = (...ids) => ids;
  fs.setDoc = async () => { throw new Error("권한 거부"); };
  await assert.rejects(h.api.updateSharedHistory("great", "selected", ["keep"]));
  assert.equal(h.api.visibleRoomMessages("great").length, 1);
});

test("PC 감시기는 전원 호출을 병렬 처리하고 다른 호출의 답변과 구분한다", async () => {
  const calls = [];
  const posts = [];
  const claude = deferred();
  const gpt = deferred();
  const request = { id: "new-call", at: Date.now(), text: "@all 확인해 줘" };
  const replies = [
    request,
    { senderId: "gpt", replyToId: "previous-call", at: request.at + 1 },
    { senderId: "claude", replyToId: "previous-call", at: request.at + 1 }
  ];
  const c = vm.createContext({
    INTERVAL: 60000, patchOffice: async () => {}, ROOMS: ["great"], POLL_SIZE: 5, FULL_SIZE: 60, cutoff: 0, HISTORY: 20, DRY: false,
    bots: ["claude", "gpt"], BOT: { claude: { cmd: "claude" }, gpt: { cmd: "gpt" } },
    state: { answered: {} }, log() {}, saveState() {}, tidy: text => text,
    callTargets: msg => msg === request ? ["claude", "gpt"] : [],
    listMessages: async () => replies,
    buildPrompt: bot => bot,
    runCli: bot => { calls.push(bot); return bot === "gpt" ? gpt.promise : claude.promise; },
    generateJobReply: (_room, _msg, bot) => { calls.push(bot); return bot === "gpt" ? gpt.promise : claude.promise; },
    jobDirectory: () => "test-work",
    hasReply: async (_room, bot, id) => bot === "claude" && id === request.id,
    postMessage: async (room, bot, text, id) => posts.push([room, bot, text, id])
  });
  const watcher = read("pc-watcher/watch.mjs");
  const start = watcher.indexOf("let pauseUntil =");
  const end = watcher.indexOf("const LIMITS_EVERY", start);
  const result = vm.runInContext(watcher.slice(start, end) + "\ntick();", c);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(calls, ["claude", "gpt"]);
  gpt.resolve("GPT 답변");
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(posts.length, 1);
  assert.deepEqual(posts[0].slice(0, 2), ["great", "gpt"]);
  assert.match(posts[0][2], /^GPT 답변/);
  assert.equal(posts[0][3], "new-call");
  claude.resolve("Claude 답변");
  await result;
  assert.equal(posts.length, 1);
  assert.equal(c.state.answered["great/new-call/claude"], "skipped-already-answered");
});

test("사용자·피클의 전원 호출은 두 PC 모델에 전달하고 답글은 재호출하지 않는다", () => {
  const watcher = read("pc-watcher/watch.mjs");
  const c = vm.createContext({ process: { env: {} }, ALL: /^(?:전원|모두)\s/ });
  vm.runInContext(watcher.slice(watcher.indexOf("function detectTargets"), watcher.indexOf("function val(")), c);
  for (const senderId of ["me", "pickle", "pickle4"]) {
    assert.deepEqual(Array.from(c.callTargets({ senderId, text: "@전원 의견 주세요" })), ["claude", "gpt"]);
    assert.deepEqual(Array.from(c.callTargets({ senderId, text: "@뮤즈1 GPT 의견을 요약" })), []);
  }
  assert.deepEqual(Array.from(c.callTargets({ senderId: "pickle", replyToId: "parent", text: "@전원" })), []);
});

test("실시간 구독은 빈 방에서 대기하고 같은 호출을 다시 수신해도 한 번만 처리한다", async () => {
  const watcher = read("pc-watcher/watch.mjs");
  const feed = watcher.slice(watcher.indexOf("  for (const room of ROOMS)", watcher.indexOf("async function listenForCalls")), watcher.indexOf("/* ── AI 한도", watcher.indexOf("async function listenForCalls")));
  const answered = new Set(), calls = [];
  const c = vm.createContext({
    ROOMS: ["great"], db: {}, collection() {}, query() {}, orderBy() {}, limit() {}, FULL_SIZE: 60,
    onSnapshot(_q, _options, next) { c.receive = next; }, log() {}, pauseUntil: 0,
    pendingTargets: (_room, msg) => msg.text === "@전원" && !answered.has(msg.id) ? ["gpt", "claude"] : [],
    handleCall: async (_room, msg) => { calls.push(msg.id); answered.add(msg.id); },
    lastLimitsAt: Date.now(), LIMITS_EVERY: 600000, setTimeout, clearTimeout
  });
  vm.runInContext("(function(){"+feed+")()", c);
  const snap = (...docs) => ({metadata: {fromCache: false}, docs});
  const call = {id:"call", data: () => ({senderId:"me", text:"@전원", createdAt:123})};
  c.receive(snap());
  assert.deepEqual(calls, []);
  c.receive(snap(call)); c.receive(snap(call));
  await new Promise(resolve => setImmediate(resolve));
  c.receive(snap(call));
  assert.deepEqual(calls, ["call"]);
});

test("300개 제한은 최신 메시지를 조회하고 화면은 시간순으로 정렬한다", () => {
  const h = app();
  const { listeners } = firestore(h);
  h.api.subscribeRoom();
  const { query, next } = listeners[0];
  assert.equal(query.order.direction, "desc");
  assert.equal(query.limit.count, 300);
  next({ docs: [...snapshot("new", 2000).docs, ...snapshot("old", 1000).docs] });
  assert.deepEqual(Array.from(h.api.state.messages.great, m => m.id), ["old", "new"]);
});

test("피클의 숫자 작성 시간은 현재 시각으로 바뀌지 않고 원래 시간순을 유지한다", () => {
  const h = app();
  const { listeners } = firestore(h);
  h.api.subscribeRoom();
  const old = 1796014916477;
  const docs = [
    { id: "pickle-old", data: () => ({ senderId: "pickle", createdAt: old, text: "예전 안건" }) },
    { id: "iso", data: () => ({ senderId: "muse1", createdAt: "2026-12-01T00:00:00Z", text: "문자열 날짜" }) },
    { id: "numeric-string", data: () => ({ senderId: "pickle", createdAt: String(old + 1), text: "숫자 문자열" }) },
    ...snapshot("latest", Date.parse("2026-12-03T06:21:24Z")).docs
  ];
  listeners[0].next({ docs });
  assert.deepEqual(Array.from(h.api.state.messages.great, m => m.id), ["pickle-old", "numeric-string", "iso", "latest"]);
  assert.equal(h.api.state.messages.great[0].createdAt, old);
  listeners[0].next({ docs });
  assert.equal(h.api.state.messages.great[0].createdAt, old);
});

test("이전 방에서 늦게 도착한 스냅샷은 현재 방을 덮어쓰지 않는다", () => {
  const h = app();
  const { listeners } = firestore(h);
  h.api.subscribeRoom();
  h.api.switchRoom("command");
  listeners[1].next(snapshot("command-message"));
  listeners[0].next(snapshot("late-great-message"));
  assert.equal(h.api.state.messages.command[0].id, "command-message");
});

test("방마다 초안을 따로 유지하고 빠른 템플릿을 눌러도 기존 내용을 보존한다", async () => {
  const h = app();
  const input = h.element("#composerInput");
  input.value = "대회의실 초안";
  h.api.saveDraft();
  h.api.switchRoom("command");
  assert.equal(input.value, "");
  input.value = "지휘실 초안";
  h.api.addComposerText("오늘 일정 알려줘");
  assert.equal(input.value, "지휘실 초안\n오늘 일정 알려줘");
  h.api.switchRoom("great");
  assert.equal(input.value, "대회의실 초안");
  await h.api.sendMessage();
  h.api.switchRoom("command");
  assert.equal(input.value, "지휘실 초안\n오늘 일정 알려줘");
  h.api.switchRoom("great");
  assert.equal(input.value, "");
});

test("연결 해제는 모든 구독과 타이머를 정리하고 로컬 기록을 복원한다", () => {
  const h = app();
  const { listeners } = firestore(h);
  h.api.store.set(h.api.KEYS.messages, { great: [{ id: "local" }] });
  h.api.subscribeRoom();
  h.api.subscribeOffice();
  h.api.subscribePresence();
  assert.equal(h.intervals.size, 1);
  h.api.teardownFirebase();
  assert.ok(listeners.every(l => l.stopped));
  assert.equal(h.intervals.size, 0);
  assert.equal(h.api.state.messages.great[0].id, "local");
  listeners[0].next(snapshot("late-remote"));
  assert.equal(h.api.state.messages.great[0].id, "local");
  assert.equal(h.api.state.fb.db, null);
});

test("전송 완료 전 방을 바꿔도 AI 요청과 답변은 원래 방에 남는다", async () => {
  const h = app();
  const { fs, writes } = firestore(h);
  const pending = deferred();
  fs.setDoc = async (path, payload) => {
    writes.push({ path, payload });
    if (writes.length === 1) await pending.promise;
    return { id: `saved-${writes.length}` };
  };
  h.api.state.worker.url = "https://worker.example";
  let request;
  const answered = deferred();
  h.c.fetch = async (_url, options) => {
    request = JSON.parse(options.body);
    return { ok: true, json: async () => ({ replies: [{ senderId: "gpt", text: "답변" }] }) };
  };
  const originalAdd = fs.setDoc;
  fs.setDoc = async (...args) => {
    const result = await originalAdd(...args);
    if (writes.length === 2) answered.resolve();
    return result;
  };
  h.element("#composerInput").value = "@GPT 정리해 줘";
  const send = h.api.sendMessage();
  h.api.state.room = "command";
  pending.resolve();
  await send;
  await answered.promise;
  assert.equal(request.roomName, "대회의실");
  assert.equal(writes.length, 2);
  assert.ok(writes.every(w => w.path.startsWith("rooms/great/messages/")));
  assert.equal(writes[1].payload.replyToId, writes[0].path.split("/").pop());
});

test("전송 실패 후 방을 바꿔도 임시 기록은 원래 방에 저장된다", async () => {
  const h = app();
  const { fs, listeners } = firestore(h);
  const pending = deferred();
  fs.setDoc = async () => { await pending.promise; throw new Error("모의 전송 실패"); };
  h.element("#composerInput").value = "실패한 메시지";
  const send = h.api.sendMessage();
  h.api.state.room = "command";
  pending.resolve();
  await send;
  assert.ok(h.api.messagesForRoom("great").some(m => m.text === "실패한 메시지" && m.failed));
  assert.ok(!h.api.messagesForRoom("command").some(m => m.text === "실패한 메시지"));
  h.api.switchRoom("great");
  listeners.at(-1).next(snapshot("remote"));
  const failed = h.api.messagesForRoom("great").find(message => message.failed);
  h.api.recoverFailedMessage(failed.id);
  assert.equal(h.element("#composerInput").value, "실패한 메시지");
});

test("내 메시지는 전송 즉시 맨 아래에 보이고 스냅샷과 중복되지 않는다", async () => {
  const h = app();
  const { listeners, fs, writes } = firestore(h);
  const pending = deferred();
  fs.setDoc = async (path, payload) => {
    writes.push({ path, payload });
    await pending.promise;
  };
  h.api.subscribeRoom();
  const { next } = listeners[0];
  next(snapshot("older"));
  h.api.state.mentionOnly = true;
  h.element("#composerInput").value = "마지막으로 보낸 내 메시지";
  const sending = h.api.sendMessage();
  assert.equal(h.api.state.mentionOnly, false);
  const latest = h.api.messagesForRoom("great").at(-1);
  assert.equal(latest.text, "마지막으로 보낸 내 메시지");
  next(snapshot("older"));
  assert.equal(h.api.messagesForRoom("great").at(-1).id, latest.id);
  assert.equal(writes[0].path.split("/").pop(), latest.id);
  next({ docs: [...snapshot(latest.id, Date.now()).docs, ...snapshot("older").docs] });
  assert.deepEqual(Array.from(h.api.messagesForRoom("great"), m => m.id), ["older", latest.id]);
  pending.resolve();
  await sending;
});

test("Enter 연타는 전송 중인 메시지의 중복 요청을 만들지 않는다", async () => {
  const h = app();
  const { fs, writes } = firestore(h);
  const pending = deferred();
  fs.setDoc = async (...args) => { writes.push(args); await pending.promise; return { id: "saved" }; };
  h.element("#composerInput").value = "첫 메시지";
  const first = h.api.sendMessage();
  h.element("#composerInput").value = "다음 초안";
  await h.api.sendMessage();
  assert.equal(writes.length, 1);
  assert.equal(h.element("#composerInput").value, "다음 초안");
  pending.resolve();
  await first;
});

test("같은 AI의 동시 요청 중 하나가 끝나도 작성 표시를 유지한다", async () => {
  const h = app();
  h.api.state.worker.url = "https://worker.example";
  const requests = [deferred(), deferred()];
  let i = 0;
  h.c.fetch = () => requests[i++].promise;
  const msg = { id: "request", senderId: "me", text: "@GPT 안녕" };
  const a = h.api.maybeAiReply(msg);
  const b = h.api.maybeAiReply(msg);
  const response = () => ({ ok: true, json: async () => ({ replies: [] }) });
  requests[0].resolve(response());
  await a;
  assert.deepEqual(Array.from(h.api.state.aiPendingNames), ["GPT"]);
  requests[1].resolve(response());
  await b;
  assert.equal(h.api.state.aiPendingNames.length, 0);
});

test("전원 호출은 두 AI 요청을 동시에 시작하고 먼저 받은 답변을 표시한다", async () => {
  const h = app();
  h.api.state.worker.url = "https://worker.example";
  const slow = deferred();
  const requests = [];
  h.c.fetch = async (_url, { body }) => {
    const { target } = JSON.parse(body);
    requests.push(target);
    if (target === "claude") return slow.promise;
    return Response.json({ replies: [{ senderId: "gpt", text: "먼저 도착한 답변" }] });
  };
  const replies = h.api.maybeAiReply({ id: "all", senderId: "me", text: "@all 확인해 줘" });
  assert.deepEqual(requests, ["gpt", "claude"]);
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(h.api.state.messages.great.some(m => m.text === "먼저 도착한 답변"));
  assert.deepEqual(Array.from(h.api.state.aiPendingNames), ["Claude"]);
  slow.resolve(Response.json({ replies: [{ senderId: "claude", text: "나중에 도착한 답변" }] }));
  await replies;
  assert.ok(h.api.state.messages.great.some(m => m.text === "나중에 도착한 답변"));
  assert.equal(h.api.state.aiPendingNames.length, 0);
});

test("Firebase 설정의 URL은 주석으로 지워지지 않는다", () => {
  const h = app();
  const config = h.api.parseConfigText(`{
    // Firebase 설정
    apiKey: 'test', projectId: 'office', appId: 'app',
    authDomain: 'https://example.test', /* 주석 */
  }`);
  assert.equal(config.authDomain, "https://example.test");
});

test("실시간 대시보드·캘린더·채널 필드는 HTML로 실행되지 않는다", () => {
  const h = app();
  const payload = '\"><strong>표시 문자열</strong>';
  const data = h.c.window.AI_OFFICE_DATA;
  data.dashboard[0].icon = payload;
  data.dashboard[0].tone = payload;
  data.kpis[0].tone = payload;
  data.calendar[0].weekday = payload;
  data.calendar[0].items[0].tone = payload;
  h.api.state.channels = [{ icon: payload, tone: payload }];
  h.api.state.limits = [];
  h.api.renderDashboard();
  h.api.renderCalendar();
  h.api.renderLimits();
  for (const id of ["#dashboardBody", "#calendarBody", "#limitsBody"]) {
    const html = h.element(id).innerHTML;
    assert.ok(!html.includes("<strong>표시 문자열"));
    assert.ok(html.includes("&lt;strong"));
  }
});

test("PWA 업데이트는 같은 도메인의 다른 앱 캐시를 삭제하지 않는다", async () => {
  const handlers = {};
  const deleted = [];
  const c = vm.createContext({
    self: { addEventListener: (event, handler) => { handlers[event] = handler; },
      clients: { claim() {} } },
    caches: { keys: async () => ["another-app-v1", "digitalnomad-office-v1.6.7", "digitalnomad-office-v1.7.4"],
      delete: async key => deleted.push(key) }
  });
  vm.runInContext(read("sw.js"), c);
  let done;
  handlers.activate({ waitUntil: promise => { done = promise; } });
  await done;
  assert.deepEqual(deleted, ["digitalnomad-office-v1.6.7"]);
});

const workerContext = vm.createContext({ Response, URL, AbortController, setTimeout, clearTimeout });
vm.runInContext(read("cloudflare-worker.js").replace("export default", "globalThis.worker ="), workerContext);
const worker = workerContext.worker;

test("잘못된 Worker 입력은 외부 AI 호출 전에 400으로 거부한다", async () => {
  workerContext.fetch = () => { throw new Error("외부 API를 호출하면 안 됩니다"); };
  for (const body of [null, [], { target: "typo", userText: "@all 안녕" }, { userText: { text: "안녕" } }]) {
    const response = await worker.fetch(new Request("https://worker.example/chat", {
      method: "POST", body: JSON.stringify(body)
    }), { OPENAI_API_KEY: "mock", ANTHROPIC_API_KEY: "mock" });
    assert.equal(response.status, 400);
  }
});

test("로컬 호스트여도 허용되지 않은 프로토콜의 Origin은 거부한다", async () => {
  const response = await worker.fetch(new Request("https://worker.example/health", {
    headers: { Origin: "ftp://localhost" }
  }), {});
  assert.equal(response.status, 403);
});

test("뮤즈 단독 호출에는 자동응답 설정과 Worker 모두 침묵한다", async () => {
  const h = app();
  h.api.state.worker = { url: "https://worker.example", auto: true };
  let attempts = 0;
  h.c.fetch = workerContext.fetch = async () => { attempts++; throw Error("unexpected"); };
  for (const text of ["@뮤즈1 GPT와 Claude 의견을 검토", "일반 대화"]) {
    await h.api.maybeAiReply({ senderId: "me", text });
    const response = await worker.fetch(new Request("https://worker.example/chat", {
      method: "POST", body: JSON.stringify({ target: "both", userText: text })
    }), {});
    assert.deepEqual((await response.json()).replies, []);
  }
  assert.equal(attempts, 0);
});

test("두 AI 중 하나가 실패해도 성공한 답변을 반환한다", async () => {
  workerContext.fetch = async url => url.includes("openai.com")
    ? Response.json({ choices: [{ message: { content: "GPT 답변" } }] })
    : Response.json({ error: { message: "모의 한도 초과" } }, { status: 429 });
  const response = await worker.fetch(new Request("https://worker.example/chat", {
    method: "POST", body: JSON.stringify({ target: "both", userText: "@all 안녕" })
  }), { OPENAI_API_KEY: "mock", ANTHROPIC_API_KEY: "mock" });
  const data = await response.json();
  assert.equal(response.status, 200);
  assert.equal(data.replies[0].senderId, "gpt");
  assert.equal(data.errors[0].target, "claude");
});

test("같은 ID의 서버 글과 기기 실패 기록은 한 번만 보이고 다른 ID의 같은 본문은 보존한다", () => {
  const h = app();
  firestore(h);
  const saved = { id: "saved", senderId: "me", text: "다시 확인", createdAt: 1000 };
  h.api.state.messages.great = [saved, { ...saved, id: "different" }];
  h.api.store.set(h.api.KEYS.failedMessages, { "/great": [{ ...saved, failed: true }] });
  const rows = h.api.messagesForRoom("great");
  assert.equal(rows.length, 2);
  assert.equal(rows[0].failed, undefined);
});

test("기기에 뮤즈1·2 이름이 뒤바뀌어 저장돼도 표시와 호출 대상은 계정 번호를 따른다", () => {
  const h = app();
  vm.runInContext(`
    state.profiles.muse = { name: "뮤즈1" };
    state.profiles.muse1 = { name: "뮤즈2" };
    memberById("muse").name = "뮤즈1";
    memberById("muse1").name = "뮤즈2";
  `, h.c);
  for (const [id, label] of [["muse1", "뮤즈1"], ["muse", "뮤즈2"], ["muse10", "뮤즈10"]]) {
    h.c.testMemberId = id;
    const displayed = vm.runInContext("profileOf(testMemberId).name", h.c);
    assert.equal(displayed, label);
    assert.deepEqual(Array.from(h.api.parseMentions("@" + displayed)), [id]);
  }
});

test("AI 기기 시계가 앞서도 나중에 서버에 도착한 내 글이 아래에 온다", async () => {
  const h = app();
  const { listeners } = firestore(h);
  h.api.state.fb.projectId = "office";
  h.c.AbortSignal = AbortSignal;
  h.c.fetch = async (_url, request) => ({
    ok: true, json: async () => JSON.parse(request.body).documents.map(name => ({
      found: { name, createTime: new Date(1000).toISOString() }
    }))
  });
  h.api.subscribeRoom();
  await listeners[0].next({ docs: [
    { id: "ai", data: () => ({ senderId: "claude", createdAt: 4000, text: "먼저 도착" }) },
    ...snapshot("me-last", 2000).docs
  ] });
  assert.deepEqual(Array.from(h.api.state.messages.great, m => m.id), ["ai", "me-last"]);
});

test("수동 뮤즈 계정을 보존하고 다음 초대에 고정 ID를 넣는다", () => {
  const h = app();
  assert.equal(h.api.nextMuseSlot({}), "muse3");
  assert.equal(h.api.nextMuseSlot({muse3:{code:"first"}}), "muse4");
  assert.equal(h.api.nextMuseSlot({}, ["muse3"]), "muse4");
  vm.runInContext("openSheet = () => {}", h.c);
  h.api.showInvitation("muse4", {room:"great",code:"second"});
  const text = h.element("#invitePromptText").value;
  assert.match(text, /agent-check-muse4-second/);
  assert.match(text, /invite=second/);
  assert.doesNotMatch(text, /<내ID>|<임의값>/);
});

test("첫머리 이름은 직접 호출하고 본문 언급은 조용히 둔다", () => {
  const h = app();
  for (const [text, expected] of [
    ["뮤즈3, GPT 의견 요약해 줘", ["muse3"]], ["뮤즈2야 확인해 줘", ["muse"]],
    ["피클1 확인해 줘", ["subphone"]], ["클로드야 정리해 줘", ["claude"]],
    ["오늘 GPT 의견 요약해 줘", []], ["뮤즈3 @GPT 확인해 줘", ["gpt"]],
    ["뮤즈30 확인해 줘", []], ["나 오늘 바빠", []]
  ]) assert.deepEqual(Array.from(h.api.parseMentions(text)), expected, text);
});

test("새 AI의 첫 글을 공유 목록에 한 번 등록하고 다른 기기에서 개별·전체 호출한다", async () => {
  const a = app(), b = app();
  const { fs } = firestore(a);
  let registry = {}, writes = 0;
  fs.runTransaction = async (_db, run) => run({
    get: async () => ({ data: () => registry }),
    set: (_ref, data) => { registry = data; writes++; }
  });
  a.api.state.historyReady = true;
  const rows = [
    { senderId: "gemini-pro", senderName: "제미나이" },
    { senderId: "gemini-pro", senderName: "제미나이" },
    { senderId: "me", senderName: "나" }, { senderId: "unknown" }
  ];
  a.api.discoverAgents(rows);
  a.api.discoverAgents(rows);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(writes, 1);
  assert.equal(registry._agentDirectory.length, 1);
  for (const h of [a,b]) {
    h.api.applyAgentDirectory(registry._agentDirectory);
    h.api.applyAgentDirectory(registry._agentDirectory);
    assert.deepEqual(Array.from(h.api.parseMentions("제미나이 답해 줘")), ["gemini-pro"]);
    assert.deepEqual(Array.from(h.api.parseMentions("@[gemini-pro] 확인")), ["gemini-pro"]);
    assert.equal(h.api.parseMentions("@전원").filter(id => id === "gemini-pro").length, 1);
    h.api.applyAgentDirectory([{ id: "codex", name: "Codex" }]);
    assert.deepEqual(Array.from(h.api.parseMentions("@codex")), ["gpt"]);
    const codex = h.c.window.AI_OFFICE_DATA.members.find(m => m.id === "codex");
    assert.equal(h.api.mentionName(codex), "[codex]");
  }
});
