/* Real Pi + mock provider deliberately repeats the same failing export call.
   Run with FABLECUT_TEST_REAL_PI=1. */
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const { makeDataDir, readProject, startServer } = require("./helpers");
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test("real Pi is stopped after repeating the same failing caption export", { skip: process.env.FABLECUT_TEST_REAL_PI !== "1", timeout: 60000 }, async (t) => {
  const dir = makeDataDir(t);
  let calls = 0;
  const provider = http.createServer((req, res) => {
    let body = "";
    req.on("data", (part) => { body += part; });
    req.on("end", () => {
      const p = JSON.parse(body); calls++;
      res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache" });
      const send = (delta, finish = null) => res.write(`data: ${JSON.stringify({ id: "chatcmpl-test", object: "chat.completion.chunk", created: 1, model: "test-model", choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`);
      const tool = p.tools.find((x) => x.function.name.includes("fablecut_export_captions"));
      const next = p.messages.some((m) => m.role === "user" && JSON.stringify(m.content).includes("NEXT_REQUEST"));
      if (next) { send({ role: "assistant", content: "Next turn works" }); send({}, "stop"); }
      else if (!tool || calls > 8) { send({ role: "assistant", content: "guard did not stop the loop" }); send({}, "stop"); }
      else {
        send({ role: "assistant", tool_calls: [{ index: 0, id: `call_${calls}`, type: "function",
          function: { name: tool.function.name, arguments: JSON.stringify({ format: "srt" }) } }] });
        send({}, "tool_calls");
      }
      res.end("data: [DONE]\n\n");
    });
  });
  await new Promise((resolve) => provider.listen(0, "127.0.0.1", resolve));
  t.after(() => provider.close());
  const { base } = await startServer(t, dir, { FABLECUT_NO_FS_WATCH: "1", FABLECUT_NO_AUTOSTART: "1",
    OPENAI_BASE_URL: `http://127.0.0.1:${provider.address().port}/v1`, OPENAI_API_KEY: "test", FABLECUT_AI_MODEL: "test-model" });
  const sent = await fetch(base + "/api/ai-chat", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ message: "Export captions" }) });
  assert.equal(sent.status, 200);
  let item;
  for (let i = 0; i < 400; i++) {
    item = (await (await fetch(base + "/api/ai-chat")).json()).items[0];
    if (["done", "failed"].includes(item.status)) break;
    await wait(50);
  }
  assert.equal(item.status, "failed", JSON.stringify(item));
  assert.match(item.error, /same tool call failed 3 times/);
  assert.equal(item.toolErrors.length, 1);
  assert.match(item.toolErrors[0].message, /no captions on the timeline/i);
  assert.ok(calls <= 5, `unexpected number of provider calls: ${calls}`);
  assert.equal(readProject(dir).revision, 1, "no failed export changes the timeline");
  await fetch(base + "/api/ai-chat", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ message: "NEXT_REQUEST" }) });
  let next;
  for (let i = 0; i < 400; i++) {
    next = (await (await fetch(base + "/api/ai-chat")).json()).items[1];
    if (next && ["done", "failed"].includes(next.status)) break;
    await wait(50);
  }
  assert.equal(next.status, "done", JSON.stringify(next));
  assert.match(next.result, /Next turn works/);
});
