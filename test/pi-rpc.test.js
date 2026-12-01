"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { createPiRpc } = require("../pi-rpc");

test("Pi JSONL RPC handles successive prompts and reports tool activity", async (t) => {
  const events = [];
  const rpc = createPiRpc({ command: path.join(__dirname, "fixtures/pi-rpc.fixture"), onEvent: (e) => events.push(e) });
  t.after(() => rpc.close());
  assert.deepEqual(await rpc.request("get_state"), { ok: true });
  assert.equal(await rpc.prompt("привет"), "Ответ: привет");
  assert.equal(await rpc.prompt("дальше"), "Ответ: дальше");
  assert.ok(events.some((e) => e.type === "tool_execution_start" && e.toolName === "fablecut_transcribe"));
  await assert.rejects(rpc.prompt("error"), /provider failed/);
  assert.equal(await rpc.prompt("после ошибки"), "Ответ: после ошибки");
});

test("Pi RPC reports an unavailable executable", async (t) => {
  const rpc = createPiRpc({ command: "fablecut-nonexistent-pi-executable" });
  t.after(() => rpc.close());
  await assert.rejects(rpc.request("get_state", {}, 5000), /ENOENT/);
});
