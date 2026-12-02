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

test("tool failure details are retained even when the assistant gives a generic answer", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fablecut-pi-errors-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const aiQueue = createAiQueue({ file: path.join(dir, "queue.json") });
  const runner = createPiRunner({ aiQueue, dataDir: dir, appDir: "/app", port: 7777,
    env: { OPENAI_BASE_URL: "https://example.test/v1", OPENAI_API_KEY: "secret-example-key", CUSTOM_TOKEN: "another-secret" }, broadcast() {},
    rpcFactory: (opts) => ({
      async prompt() {
        opts.onEvent({ type: "tool_execution_end", toolName: "fablecut_captions", isError: true,
          result: { content: [{ type: "text", text: "caption error: bad style; secret-example-key; another-secret; Bearer temporary-token" }] } });
        return "Не удалось добавить субтитры";
      }, close() {},
    }) });
  t.after(() => runner.close());
  aiQueue.push("word pop", null); await runner.drain();
  const item = aiQueue.list()[0];
  assert.equal(item.status, "done", "the model's answer remains visible");
  assert.equal(item.toolErrors.length, 1);
  assert.match(item.toolErrors[0].message, /caption error: bad style/);
  assert.doesNotMatch(JSON.stringify(item.toolErrors), /secret-example-key|another-secret|temporary-token/);
  assert.match(item.toolErrors[0].message, /\[redacted\]/);
});

test("three identical failed tool calls stop the Pi loop and preserve the error", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fablecut-piloop-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const aiQueue = createAiQueue({ file: path.join(dir, "queue.json") });
  let rejectPrompt, aborts = 0, turns = 0;
  const runner = createPiRunner({ aiQueue, dataDir: dir, appDir: "/app", port: 7777,
    env: { OPENAI_BASE_URL: "https://example.test/v1", OPENAI_API_KEY: "test" }, broadcast() {},
    rpcFactory: (opts) => ({
      prompt() {
        if (++turns > 1) return Promise.resolve("next request works");
        return new Promise((resolve, reject) => {
          rejectPrompt = reject;
          for (let i = 0; i < 3; i++) {
            const args = i === 1 ? { style: "pop", format: "srt" } : { format: "srt", style: "pop" };
            opts.onEvent({ type: "tool_execution_start", toolName: "fablecut_export_captions", toolCallId: "call" + i, args });
            opts.onEvent({ type: "tool_execution_end", toolName: "fablecut_export_captions", toolCallId: "call" + i, isError: true,
              result: { content: [{ type: "text", text: "there are no captions on the timeline to export" }] } });
          }
        });
      },
      request(command) { assert.equal(command, "abort"); aborts++; rejectPrompt(new Error("aborted")); return Promise.resolve(); },
      close() {},
    }) });
  t.after(() => runner.close());
  aiQueue.push("create subtitles", null); await runner.drain();
  const item = aiQueue.list()[0];
  assert.equal(aborts, 1);
  assert.equal(item.status, "failed");
  assert.match(item.error, /same tool call failed 3 times/);
  assert.equal(item.toolErrors.length, 1, "identical errors are not repeated in chat");
  assert.match(item.toolErrors[0].message, /no captions/);
  aiQueue.push("next", null); await runner.drain();
  assert.equal(aiQueue.list()[1].result, "next request works");
});

test("changing arguments or a successful tool call resets the repeat guard", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fablecut-piretry-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const aiQueue = createAiQueue({ file: path.join(dir, "queue.json") });
  let aborts = 0;
  const runner = createPiRunner({ aiQueue, dataDir: dir, appDir: "/app", port: 7777,
    env: { OPENAI_BASE_URL: "https://example.test/v1", OPENAI_API_KEY: "test" }, broadcast() {},
    rpcFactory: (opts) => ({
      async prompt() {
        const emit = (i, format, isError) => {
          opts.onEvent({ type: "tool_execution_start", toolName: "caption", toolCallId: "c" + i, args: { format } });
          opts.onEvent({ type: "tool_execution_end", toolName: "caption", toolCallId: "c" + i, isError, result: { content: [{ type: "text", text: "same error" }] } });
        };
        emit(1, "srt", true); emit(2, "vtt", true); emit(3, "vtt", true); emit(4, "vtt", false); emit(5, "vtt", true);
        return "recovered";
      }, request() { aborts++; return Promise.resolve(); }, close() {},
    }) });
  t.after(() => runner.close());
  aiQueue.push("test", null); await runner.drain();
  assert.equal(aborts, 0);
  assert.equal(aiQueue.list()[0].result, "recovered");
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
