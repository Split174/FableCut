/* Optional real-Pi integration: local mock model + real Pi + real MCP server.
   Run FABLECUT_TEST_REAL_PI=1 node --test test/pi-integration.test.js. */
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");
const { createAiQueue } = require("../ai-queue");
const { createPiRunner } = require("../pi-runner");

test("real Pi retains conversation and edits through FableCut MCP", { skip: process.env.FABLECUT_TEST_REAL_PI !== "1", timeout: 60000 }, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fablecut-pi-integration-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, "project.json"), JSON.stringify({ name: "T", width: 1280, height: 720, fps: 30, revision: 1,
    media: [{ id: "m1", kind: "video", name: "a.mp4", src: "/media/a.mp4", duration: 10 }],
    clips: [{ id: "c1", kind: "video", mediaId: "m1", track: "V1", start: 0, in: 0, duration: 5 }] }));
  let calls = 0;
  const requests = [];
  const provider = http.createServer((req, res) => {
    let body = "";
    req.on("data", (part) => { body += part; });
    req.on("end", () => {
      const p = JSON.parse(body); requests.push(p); calls++;
      res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache" });
      const send = (delta, finish = null) => res.write(`data: ${JSON.stringify({ id: "chatcmpl-test", object: "chat.completion.chunk", created: 1, model: "test-model", choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`);
      if (calls === 1 || calls === 3 || calls === 5) {
        const name = calls === 1 ? "fablecut_get_project" : calls === 3 ? "fablecut_patch_project" : "fablecut_transcribe_in_editor";
        const tool = (p.tools || []).find((x) => x.function.name.includes(name));
        if (!tool) { send({ role: "assistant", content: `missing ${name}` }); send({}, "stop"); }
        else {
          const args = calls === 1 ? { compact: true } : calls === 3 ? { ops: [{ op: "split", at: 2 }] } : { language: "ru" };
          send({ role: "assistant", tool_calls: [{ index: 0, id: `call_${calls}`, type: "function", function: { name: tool.function.name, arguments: JSON.stringify(args) } }] });
          send({}, "tool_calls");
        }
      } else { send({ role: "assistant", content: calls === 6 ? "Ошибка транскрибации" : "Готово" }); send({}, "stop"); }
      res.end("data: [DONE]\n\n");
    });
  });
  await new Promise((resolve) => provider.listen(0, "127.0.0.1", resolve));
  t.after(() => provider.close());
  const q = createAiQueue({ file: path.join(dir, "queue.json") });
  const env = { ...process.env, OPENAI_BASE_URL: `http://127.0.0.1:${provider.address().port}/v1`, OPENAI_API_KEY: "test",
    FABLECUT_AI_MODEL: "test-model", FABLECUT_NO_AUTOSTART: "1", FABLECUT_NO_FS_WATCH: "1" };
  const broadcasts = [];
  const make = () => createPiRunner({ aiQueue: q, dataDir: dir, appDir: path.resolve(__dirname, ".."), port: 7777, env,
    broadcast: (event) => broadcasts.push(event) });
  let runner = make();
  t.after(() => runner.close());
  q.push("Покажи проект", null); await runner.drain();
  assert.equal(q.list()[0].status, "done", JSON.stringify(q.list()));
  // Restart Pi and confirm --continue restores conversation from disk.
  runner.close(); runner = make();
  q.push("Разрежь на 2 секунде", null); await runner.drain();
  assert.equal(q.list()[1].status, "done", JSON.stringify(q.list()));
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, "project.json"))).clips.length, 2);
  assert.ok(requests[2].messages.some((m) => JSON.stringify(m).includes("Покажи проект")), "conversation survives process restart");
  q.push("Распознай русскую речь", null); await runner.drain();
  assert.equal(q.list()[2].status, "done");
  assert.match(q.list()[2].result, /Ошибка транскрибации/);
  assert.ok(requests[5].messages.some((m) => m.role === "tool" && /ошибк|missing|offline|error/i.test(JSON.stringify(m))), "transcribe failure reaches the model");
  assert.ok(broadcasts.includes("change"));
});
