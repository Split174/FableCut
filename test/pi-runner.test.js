"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createAiQueue } = require("../ai-queue");
const { createPiRunner, preparePiConfig } = require("../pi-runner");

test("Pi worker processes queued chat turns in one RPC session and reports tool activity", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fablecut-pi-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const aiQueue = createAiQueue({ file: path.join(dir, "queue.json") });
  const broadcasts = [];
  const runner = createPiRunner({ aiQueue, dataDir: dir, appDir: path.resolve(__dirname, ".."), port: 7777,
    env: { ...process.env, OPENAI_BASE_URL: "https://example.test/v1", OPENAI_API_KEY: "test-key",
      FABLECUT_PI_COMMAND: path.join(__dirname, "fixtures/pi-rpc.fixture") },
    broadcast: (event, data) => broadcasts.push({ event, data }) });
  t.after(() => runner.close());
  aiQueue.push("первый", null);
  const draining = runner.drain();
  aiQueue.push("следующий", null);
  await Promise.all([draining, runner.drain()]);
  const items = aiQueue.list();
  assert.deepEqual(items.map((x) => x.status), ["done", "done"]);
  assert.match(items[0].result, /Ответ: первый/);
  assert.match(items[1].result, /Ответ: следующий/);
  assert.ok(broadcasts.some((x) => x.event === "change"), "tool completion notifies the editor");
  assert.ok(broadcasts.some((x) => x.event === "ai-chat" && x.data.includes("progress")));
  const cfg = JSON.parse(fs.readFileSync(path.join(dir, "pi", "mcp.json"), "utf8"));
  assert.match(cfg.mcpServers.fablecut.args[0], /mcp-server\.js$/);
  assert.equal(cfg.mcpServers.fablecut.timeout, 2000, "long transcription calls have time to complete");
  assert.doesNotMatch(fs.readFileSync(path.join(dir, "pi", "models.json"), "utf8"), /test-key/);
});

test("Pi worker exposes streamed text while a turn is running", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fablecut-pistream-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const aiQueue = createAiQueue({ file: path.join(dir, "queue.json") });
  let onEvent, finish;
  const runner = createPiRunner({ aiQueue, dataDir: dir, appDir: "/app", port: 7777,
    env: { OPENAI_BASE_URL: "https://example.test/v1", OPENAI_API_KEY: "test" }, broadcast() {},
    rpcFactory: (opts) => { onEvent = opts.onEvent; return { prompt: () => new Promise((resolve) => { finish = resolve; }), close() {} }; } });
  t.after(() => runner.close());
  const item = aiQueue.push("привет", null).item;
  const done = runner.drain();
  onEvent({ type: "message_update", assistantMessageEvent: { type: "text_start" } });
  onEvent({ type: "message_update", assistantMessageEvent: { type: "text_delta", delta: "Привет" } });
  assert.equal(runner.status().running, item.id);
  assert.equal(runner.status().partial, "Привет");
  finish("Привет!"); await done;
  assert.equal(aiQueue.list()[0].result, "Привет!");
  assert.equal(runner.status().partial, "");
});

test("Pi configuration preserves user extensions and other providers", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fablecut-picfg-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, "mcp.json"), JSON.stringify({ mcpServers: { custom: { command: "other" } } }));
  fs.writeFileSync(path.join(dir, "models.json"), JSON.stringify({ providers: { custom: { api: "custom" } } }));
  preparePiConfig({ dir, appDir: "/app", baseUrl: "https://example.test/v1", model: "model" });
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, "mcp.json"))).mcpServers.custom.command, "other");
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, "models.json"))).providers.custom.api, "custom");
});
