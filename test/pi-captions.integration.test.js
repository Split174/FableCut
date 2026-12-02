/* Real Pi + mock provider + MCP captions over an already-saved transcript.
   Run with FABLECUT_TEST_REAL_PI=1. No browser or speech model required. */
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const http = require("node:http");
const { makeDataDir, readProject, seedProject, startServer } = require("./helpers");
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test("real Pi exposes a tool failure and can add Word pop captions from a transcript", { skip: process.env.FABLECUT_TEST_REAL_PI !== "1", timeout: 60000 }, async (t) => {
  const dir = makeDataDir(t, seedProject({ revision: 1,
    media: [{ id: "m_a", name: "speech.wav", kind: "audio", src: "/media/speech.wav", duration: 6 }],
    clips: [{ id: "a", kind: "audio", mediaId: "m_a", track: "A1", start: 0, in: 0, duration: 3 },
      { id: "b", kind: "audio", mediaId: "m_a", track: "A1", start: 3, in: 4, duration: 2 }],
  }));
  fs.mkdirSync(path.join(dir, "media"), { recursive: true });
  fs.writeFileSync(path.join(dir, "media", "speech.wav"), Buffer.alloc(4096));
  let calls = 0, exposedTools = [];
  const provider = http.createServer((req, res) => {
    let body = "";
    req.on("data", (part) => { body += part; });
    req.on("end", () => {
      const p = JSON.parse(body); calls++;
      if (calls === 1) exposedTools = p.tools;
      res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache" });
      const send = (delta, finish = null) => res.write(`data: ${JSON.stringify({ id: "chatcmpl-test", object: "chat.completion.chunk", created: 1, model: "test-model", choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`);
      if (calls === 1 || calls === 3) {
        const tool = p.tools.find((x) => x.function.name.includes("fablecut_create_captions"));
        if (!tool) { send({ role: "assistant", content: "missing tool" }); send({}, "stop"); }
        else {
          send({ role: "assistant", tool_calls: [{ index: 0, id: `call_${calls}`, type: "function",
            function: { name: tool.function.name, arguments: JSON.stringify({ style: calls === 1 ? "not-a-style" : "word pop" }) } }] });
          send({}, "tool_calls");
        }
      } else { send({ role: "assistant", content: calls === 2 ? "Не удалось добавить субтитры" : "Добавил субтитры" }); send({}, "stop"); }
      res.end("data: [DONE]\n\n");
    });
  });
  await new Promise((resolve) => provider.listen(0, "127.0.0.1", resolve));
  t.after(() => provider.close());
  const { base } = await startServer(t, dir, { FABLECUT_NO_FS_WATCH: "1", FABLECUT_NO_AUTOSTART: "1",
    OPENAI_BASE_URL: `http://127.0.0.1:${provider.address().port}/v1`, OPENAI_API_KEY: "test", FABLECUT_AI_MODEL: "test-model" });
  const post = (route, body) => fetch(base + route, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const transcript = await post("/api/transcript?src=/media/speech.wav", { model: "base", language: "ru", duration: 6,
    words: [["ко", 0.5, 0.7], ["мне", 0.7, 1], ["иди", 4.2, 4.5]] });
  assert.equal(transcript.status, 200);
  async function send(text, index) {
    assert.equal((await post("/api/ai-chat", { message: text })).status, 200);
    const deadline = Date.now() + 20000;
    while (Date.now() < deadline) {
      const item = (await (await fetch(base + "/api/ai-chat")).json()).items[index];
      if (["done", "failed"].includes(item.status)) return item;
      await wait(50);
    }
    throw new Error("Pi did not finish in time");
  }
  const failed = await send("Добавь субтитры", 0);
  assert.ok(exposedTools.some((x) => /fablecut_create_captions$/.test(x.function.name)));
  assert.ok(exposedTools.some((x) => /fablecut_export_captions$/.test(x.function.name)));
  assert.ok(!exposedTools.some((x) => /__fablecut_captions$/.test(x.function.name)), "the overloaded legacy tool is hidden from the embedded Pi");
  const creation = exposedTools.find((x) => /fablecut_create_captions$/.test(x.function.name));
  assert.ok(!Object.hasOwn(creation.function.parameters.properties, "export"), "creation cannot accidentally trigger file export");
  assert.equal(failed.status, "done", JSON.stringify(failed));
  assert.match(failed.result, /Не удалось/);
  assert.ok(failed.toolErrors.length, "the generic answer must retain the actual tool failure");
  assert.match(failed.toolErrors[0].tool, /captions/);
  assert.match(failed.toolErrors[0].message, /style|validation|invalid/i);
  const success = await send("Попробуй word pop", 1);
  assert.equal(success.status, "done", JSON.stringify(success));
  assert.deepEqual(success.toolErrors, []);
  const captions = readProject(dir).clips.filter((c) => c.props?.caption);
  assert.ok(captions.length > 0);
  assert.ok(captions.every((c) => c.props.captionStyle === "pop" && c.props.textAnim === "word-pop"));
});
