/* ai-runner.js: the built-in queue executor (OpenAI-compatible model → patch
   ops → ProjectOps.applyPatch). The model is stubbed — these cover parsing,
   op application, revision bump, failure paths, and the idle-without-key rule. */
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createAiQueue } = require("../ai-queue.js");
const R = require("../ai-runner.js");

function rig(modelText, { key = true } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fablecut-airun-"));
  const aiQueue = createAiQueue({ file: path.join(dir, "q.json") });
  let doc = {
    name: "T", width: 1280, height: 720, fps: 30, revision: 1,
    media: [{ id: "m1", name: "a.mp4", kind: "video", src: "/media/a.mp4", duration: 10 }],
    clips: [{ id: "c1", mediaId: "m1", kind: "video", track: "V1", start: 0, in: 0, duration: 5 }],
  };
  const bc = [];
  const fetchImpl = async () => ({ ok: true, json: async () => ({ choices: [{ message: { content: modelText } }] }) });
  const runner = R.createAiRunner({
    aiQueue,
    readProject: () => structuredClone(doc),
    writeProject: (d) => { doc = d; },
    ctx: {},
    broadcast: (e) => bc.push(e),
    fetchImpl,
  });
  const prev = { base: process.env.OPENAI_BASE_URL, key: process.env.OPENAI_API_KEY };
  if (key) { process.env.OPENAI_BASE_URL = "http://model.test"; process.env.OPENAI_API_KEY = "k"; }
  else { delete process.env.OPENAI_BASE_URL; delete process.env.OPENAI_API_KEY; }
  return {
    aiQueue, runner, bc, doc: () => doc,
    done() {
      if (prev.base === undefined) delete process.env.OPENAI_BASE_URL; else process.env.OPENAI_BASE_URL = prev.base;
      if (prev.key === undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY = prev.key;
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

test("tick executes the oldest queued request through real patch ops", async (t) => {
  const r = rig('{"ops":[{"op":"split","at":2}],"reply":"Разрезал на 2с."}');
  t.after(r.done);
  r.aiQueue.push("разрежь на 2 секунде", null);
  const item = await r.runner.tick();
  assert.equal(item.status, "done");
  assert.match(item.result, /Разрезал/);
  assert.equal(r.doc().clips.length, 2, "split applied via ProjectOps");
  assert.equal(r.doc().revision, 2, "one runner execution is one revision");
  assert.ok(r.bc.includes("change"), "the UI hot-reloads after a runner edit");
  assert.equal(await r.runner.tick(), null, "queue drained");
});

test("empty ops answer without touching the project", async (t) => {
  const r = rig('```json\n{"ops":[],"reply":"Нужен транскрипт — открой вкладку Текст."}\n```');
  t.after(r.done);
  r.aiQueue.push("сделай субтитры", null);
  const item = await r.runner.tick();
  assert.equal(item.status, "done");
  assert.match(item.result, /транскрипт/);
  assert.equal(r.doc().revision, 1, "no ops, no write");
});

test("garbage from the model fails the request, project untouched", async (t) => {
  const r = rig("бла-бла, не JSON");
  t.after(r.done);
  r.aiQueue.push("сделай что-нибудь", null);
  const item = await r.runner.tick();
  assert.equal(item.status, "failed");
  assert.match(item.error, /JSON/);
  assert.equal(r.doc().clips.length, 1);
  assert.equal(r.doc().revision, 1);
});

test("invalid ops fail the request, project untouched", async (t) => {
  const r = rig('{"ops":[{"op":"frobnicate"}],"reply":"x"}');
  t.after(r.done);
  r.aiQueue.push("сломай", null);
  const item = await r.runner.tick();
  assert.equal(item.status, "failed");
  assert.equal(r.doc().revision, 1);
});

test("without a key the runner is idle and the queue stays for MCP agents", async (t) => {
  const r = rig('{"ops":[],"reply":"x"}', { key: false });
  t.after(r.done);
  assert.equal(r.runner.status().configured, false);
  r.aiQueue.push("подожди агента", null);
  assert.equal(await r.runner.tick(), null, "idle without OPENAI_* env");
  assert.equal(r.aiQueue.list()[0].status, "queued", "an MCP agent can still claim it");
});

test("parseAnswer caps op count", () => {
  const ops = Array.from({ length: R.MAX_OPS + 1 }, (_, i) => ({ op: "closeGap", at: i }));
  assert.throws(() => R.parseAnswer(JSON.stringify({ ops, reply: "" })), /too many ops/);
});
