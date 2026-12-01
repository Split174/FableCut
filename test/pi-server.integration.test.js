/* Real server + real Pi + mock model + real MCP + SSE. Opt in with
   FABLECUT_TEST_REAL_PI=1; Pi must be installed on PATH. */
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const { makeDataDir, readProject, startServer } = require("./helpers");

test("chat tool edit reaches the editor through SSE", { skip: process.env.FABLECUT_TEST_REAL_PI !== "1", timeout: 60000 }, async (t) => {
  let calls = 0;
  const provider = http.createServer((req, res) => {
    let body = "";
    req.on("data", (part) => { body += part; });
    req.on("end", () => {
      const p = JSON.parse(body); calls++;
      res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache" });
      const send = (delta, finish = null) => res.write(`data: ${JSON.stringify({ id: "chatcmpl-test", object: "chat.completion.chunk", created: 1, model: "test-model", choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`);
      if (calls === 1) {
        const tool = p.tools.find((x) => x.function.name.includes("fablecut_patch_project"));
        if (!tool) { send({ role: "assistant", content: "missing tool" }); send({}, "stop"); }
        else { send({ role: "assistant", tool_calls: [{ index: 0, id: "call_split", type: "function", function: { name: tool.function.name, arguments: JSON.stringify({ ops: [{ op: "split", at: 2 }] }) } }] }); send({}, "tool_calls"); }
      } else { send({ role: "assistant", content: "Разрезал" }); send({}, "stop"); }
      res.end("data: [DONE]\n\n");
    });
  });
  await new Promise((resolve) => provider.listen(0, "127.0.0.1", resolve));
  t.after(() => provider.close());
  const dir = makeDataDir(t);
  const { base } = await startServer(t, dir, { FABLECUT_NO_FS_WATCH: "1", FABLECUT_NO_AUTOSTART: "1",
    OPENAI_BASE_URL: `http://127.0.0.1:${provider.address().port}/v1`, OPENAI_API_KEY: "test", FABLECUT_AI_MODEL: "test-model" });
  const abort = new AbortController(); t.after(() => abort.abort());
  const stream = await fetch(base + "/api/events", { signal: abort.signal });
  const reader = stream.body.getReader(), decoder = new TextDecoder();
  let events = "";
  const waitChange = (async () => {
    while (!events.includes("event: change\n")) {
      const chunk = await reader.read();
      if (chunk.done) throw new Error("SSE closed before change");
      events += decoder.decode(chunk.value, { stream: true });
    }
  })();
  const sent = await fetch(base + "/api/ai-chat", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ message: "Разрежь на 2 секунде" }) });
  assert.equal(sent.status, 200);
  await waitChange;
  assert.equal(readProject(dir).clips.length, 2);
  let item;
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    item = (await (await fetch(base + "/api/ai-chat")).json()).items[0];
    if (["done", "failed"].includes(item.status)) break;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  assert.equal(item.status, "done", JSON.stringify(item));
  assert.match(item.result, /Разрезал/);
});
