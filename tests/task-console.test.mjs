import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, renameSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";
import vm from "node:vm";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createTaskServer } from "../pc-watcher/task-console.mjs";

test("감시기는 전체 결과를 파일로 보존하고 실행 요청은 승인 대기에만 등록한다", async () => {
  const root = mkdtempSync(join(tmpdir(), "office-artifact-"));
  const source = readFileSync(new URL("../pc-watcher/watch.mjs", import.meta.url), "utf8");
  let calls = 0;
  const result = "# 결과\n" + "본문".repeat(4000);
  const context = vm.createContext({
    HERE: root, join, createHash, mkdirSync, writeFileSync, renameSync, existsSync, readFileSync,
    BOT: { gpt: { name: "GPT", cmd: "mock" } }, SPEAKER: { me: "재찬" },
    buildPrompt: () => "문서 제작",
    runCli: async () => { calls++; return result; }
  });
  vm.runInContext(source.slice(source.indexOf("function jobDirectory("), source.indexOf("function runCli(")) +
    "\nglobalThis.jobs = { generateJobReply, jobDirectory };", context);
  try {
    const message = { id: "../../input", senderId: "me", text: "/작업 @GPT 문서 제작" };
    assert.equal(await context.jobs.generateJobReply("great", message, "gpt", []), result);
    assert.equal(await context.jobs.generateJobReply("great", message, "gpt", []), result);
    assert.equal(calls, 1);
    const path = context.jobs.jobDirectory("great", message, "gpt");
    assert.equal(readFileSync(join(path, "result.md"), "utf8"), result);
    assert.equal(JSON.parse(readFileSync(join(path, "status.json"))).status, "completed");
    const queued = { id: "execute", senderId: "me", text: "/실행 @GPT 브라우저 확인" };
    assert.match(await context.jobs.generateJobReply("command", queued, "gpt", []), /PC 작업함/);
    assert.equal(calls, 1);
    assert.equal(JSON.parse(readFileSync(join(context.jobs.jobDirectory("command", queued, "gpt"), "status.json"))).status, "awaiting_approval");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("PC 작업함은 로컬 승인 없이 실행하지 않고 중복 실행을 막는다", async () => {
  const root = mkdtempSync(join(tmpdir(), "office-task-"));
  const id = "claude/" + "a".repeat(24);
  const directory = join(root, ...id.split("/"));
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, "request.json"), JSON.stringify({
    bot: "claude", room: "command", messageId: "call", text: "<script>bad()</script> 문서 제작", context: []
  }));
  writeFileSync(join(directory, "status.json"), JSON.stringify({ status: "awaiting_approval" }));
  let calls = 0;
  let finish;
  const publications = [];
  const server = createTaskServer({
    root, base: "https://example.invalid",
    runner: ({ prompt }) => {
      calls++;
      assert.match(prompt, /승인한 작업만/);
      return new Promise(resolve => { finish = resolve; });
    },
    publish: async (url, options) => {
      publications.push({ url, data: JSON.parse(options.body) });
      return { ok: true };
    }
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const html = await (await fetch(base)).text();
    assert.ok(html.includes("&lt;script&gt;"));
    assert.ok(!html.includes("<script>bad"));
    const token = html.match(/name="token" value="([^"]+)"/)[1];
    const body = new URLSearchParams({ token, id, instruction: "승인한 작업만 수행" });
    const post = origin => fetch(base + "/approve", {
      method: "POST", redirect: "manual", headers: { Origin: origin }, body
    });
    assert.equal((await post("https://untrusted.invalid")).status, 403);
    assert.equal(calls, 0);
    assert.equal((await post(base)).status, 303);
    assert.equal(calls, 1);
    assert.equal((await post(base)).status, 409);
    finish("완성한 문서");
    for (let i = 0; i < 20; i++) {
      if (JSON.parse(readFileSync(join(directory, "status.json"))).status === "returned") break;
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    assert.equal(readFileSync(join(directory, "execution.md"), "utf8"), "완성한 문서");
    assert.equal(publications.length, 1);
    assert.equal(publications[0].data.fields.replyToId.stringValue, "call");
    assert.match(publications[0].url, /documentId=task-claude-/);
  } finally {
    await new Promise(resolve => server.close(resolve));
    rmSync(root, { recursive: true, force: true });
  }
});
