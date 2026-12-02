/* AI agent queue: the side tab's requests waiting for an agent.
   Covers POST /api/ai-chat (push), GET (list), claim/answer/cancel,
   validation, conflict rules, and the SSE push. */
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { makeDataDir, startServer } = require("./helpers");

const NO_WATCH = { FABLECUT_NO_FS_WATCH: "1" };
const boot = async (t) => startServer(t, makeDataDir(t), NO_WATCH);
const post = (base, p, body) =>
  fetch(base + p, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

test("push → list → claim → answer → done shows in the queue", async (t) => {
  const { base } = await boot(t);
  const pushed = await (await post(base, "/api/ai-chat", { message: "вырежи тишину", context: { lang: "ru" } })).json();
  assert.equal(pushed.item.status, "queued");
  assert.equal(pushed.item.message, "вырежи тишину");
  assert.ok(pushed.item.id);
  const listed = await (await fetch(base + "/api/ai-chat")).json();
  assert.equal(listed.items.length, 1);
  const id = pushed.item.id;
  const claimed = await (await post(base, "/api/ai-chat/claim", { id, by: "pi" })).json();
  assert.equal(claimed.item.status, "claimed");
  assert.equal(claimed.item.claimedBy, "pi");
  const answered = await (await post(base, "/api/ai-chat/answer", { id, result: "готово: 3 паузы" })).json();
  assert.equal(answered.item.status, "done");
  assert.match(answered.item.result, /3 паузы/);
  const again = await (await fetch(base + "/api/ai-chat")).json();
  assert.equal(again.items[0].status, "done");
});

test("queue refuses garbage and double takes", async (t) => {
  const { base } = await boot(t);
  for (const bad of [{}, { message: "   " }, { message: "" }, { message: null }]) {
    const r = await post(base, "/api/ai-chat", bad);
    assert.equal(r.status, 400, JSON.stringify(bad));
  }
  const { item } = await (await post(base, "/api/ai-chat", { message: "сделай вертикаль" })).json();
  const twice = await post(base, "/api/ai-chat/claim", { id: item.id, by: "a" });
  assert.equal(twice.status, 200);
  const race = await post(base, "/api/ai-chat/claim", { id: item.id, by: "b" });
  assert.equal(race.status, 409);
  assert.match((await race.json()).error, /already claimed/);
  const missing = await post(base, "/api/ai-chat/answer", { id: "nope", result: "x" });
  assert.equal(missing.status, 404);
  const cancelled = await (await post(base, "/api/ai-chat", { message: "отмена меня" })).json();
  const del = await post(base, "/api/ai-chat/cancel", { id: cancelled.item.id });
  assert.equal(del.status, 200);
  assert.equal((await del.json()).items.filter((x) => x.status === "queued").length, 0);
  const gone = await post(base, "/api/ai-chat/cancel", { id: cancelled.item.id });
  assert.equal(gone.status, 404);
});

test("restart marks only interrupted Pi work failed, without replaying it", (t) => {
  const path = require("node:path");
  const { createAiQueue } = require("../ai-queue");
  const q = createAiQueue({ file: path.join(makeDataDir(t), "queue.json") });
  const a = q.push("Pi request", null).item;
  const b = q.push("External request", null).item;
  q.claim(a.id, "pi"); q.claim(b.id, "other-agent");
  assert.equal(q.failInterrupted("pi"), 1);
  assert.equal(q.list().find((x) => x.id === a.id).status, "failed");
  assert.equal(q.list().find((x) => x.id === b.id).status, "claimed");
});

test("tool failure details are bounded and persist with the chat answer", async (t) => {
  const { base } = await boot(t);
  const { item } = await (await post(base, "/api/ai-chat", { message: "субтитры" })).json();
  const toolErrors = Array.from({ length: 8 }, (_, i) => ({ tool: "fablecut_captions", message: "error " + i + "x".repeat(2000) }));
  const response = await (await post(base, "/api/ai-chat/answer", { id: item.id, result: "Ошибка", toolErrors })).json();
  assert.equal(response.item.toolErrors.length, 5);
  assert.ok(response.item.toolErrors.every((e) => e.message.length <= 1500));
  const saved = await (await fetch(base + "/api/ai-chat")).json();
  assert.deepEqual(saved.items[0].toolErrors, response.item.toolErrors);
});

test("answer with error marks the request failed", async (t) => {
  const { base } = await boot(t);
  const { item } = await (await post(base, "/api/ai-chat", { message: "сломай всё" })).json();
  const r = await (await post(base, "/api/ai-chat/answer", { id: item.id, error: "no footage" })).json();
  assert.equal(r.item.status, "failed");
  assert.equal(r.item.error, "no footage");
});
