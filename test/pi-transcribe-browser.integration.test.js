/* End-to-end recovery using a real editor tab, Pi and MCP, with a stub speech
   worker and model provider (no model downloads or external credentials).
   Opt in with FABLECUT_TEST_REAL_PI=1, FABLECUT_TEST_BROWSER=<chromium>, and
   FABLECUT_TEST_PLAYWRIGHT=<path to playwright-core>. */
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const http = require("node:http");
const { makeDataDir, readProject, seedProject, startServer } = require("./helpers");
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const enabled = process.env.FABLECUT_TEST_REAL_PI === "1" && process.env.FABLECUT_TEST_BROWSER && process.env.FABLECUT_TEST_PLAYWRIGHT;

function wav() {
  const rate = 16000, samples = rate * 2, out = Buffer.alloc(44 + samples * 2);
  out.write("RIFF", 0); out.writeUInt32LE(36 + samples * 2, 4); out.write("WAVEfmt ", 8);
  out.writeUInt32LE(16, 16); out.writeUInt16LE(1, 20); out.writeUInt16LE(1, 22);
  out.writeUInt32LE(rate, 24); out.writeUInt32LE(rate * 2, 28); out.writeUInt16LE(2, 32); out.writeUInt16LE(16, 34);
  out.write("data", 36); out.writeUInt32LE(samples * 2, 40);
  for (let i = 0; i < samples; i++) out.writeInt16LE(Math.round(6000 * Math.sin(i * 2 * Math.PI * 440 / rate)), 44 + i * 2);
  return out;
}

test("chat transcription and captions work with a real editor tab even when SSE is unavailable", { skip: !enabled, timeout: 60000 }, async (t) => {
  const { chromium } = require(process.env.FABLECUT_TEST_PLAYWRIGHT);
  const dir = makeDataDir(t, seedProject({ revision: 1, panSchema: 1,
    media: [{ id: "m_a", name: "speech.wav", kind: "audio", src: "/media/speech.wav", duration: 2, audioChannels: 1 }],
    clips: [{ id: "c_a", kind: "audio", mediaId: "m_a", track: "A1", start: 0, in: 0, duration: 2 }],
  }));
  fs.mkdirSync(path.join(dir, "media"), { recursive: true });
  fs.writeFileSync(path.join(dir, "media", "speech.wav"), wav());
  let calls = 0;
  const requests = [];
  const provider = http.createServer((req, res) => {
    let body = "";
    req.on("data", (part) => { body += part; });
    req.on("end", () => {
      const p = JSON.parse(body); requests.push(p); calls++;
      res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache" });
      const send = (delta, finish = null) => res.write(`data: ${JSON.stringify({ id: "chatcmpl-test", object: "chat.completion.chunk", created: 1, model: "test-model", choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`);
      if (calls <= 3) {
        const name = ["fablecut_transcribe_in_editor", "fablecut_patch_project", "fablecut_create_captions"][calls - 1];
        const tool = p.tools.find((x) => x.function.name.endsWith(name));
        if (!tool) { send({ role: "assistant", content: `missing ${name}` }); send({}, "stop"); }
        else {
          const args = [{ mediaIds: ["m_a"] }, { ops: [{ op: "extract", from: 0.9, to: 1.4 }] }, { style: "pop" }][calls - 1];
          send({ role: "assistant", tool_calls: [{ index: 0, id: `call_${calls}`, type: "function", function: { name: tool.function.name, arguments: JSON.stringify(args) } }] });
          send({}, "tool_calls");
        }
      } else { send({ role: "assistant", content: "Сделано" }); send({}, "stop"); }
      res.end("data: [DONE]\n\n");
    });
  });
  await new Promise((resolve) => provider.listen(0, "127.0.0.1", resolve));
  t.after(() => provider.close());
  const { base, port } = await startServer(t, dir, { FABLECUT_NO_FS_WATCH: "1", FABLECUT_NO_AUTOSTART: "1",
    FABLECUT_CHROME: path.join(dir, "no-such-browser"), FABLECUT_ALLOWED_HOSTS: "fablecut.test",
    OPENAI_BASE_URL: `http://127.0.0.1:${provider.address().port}/v1`, OPENAI_API_KEY: "test", FABLECUT_AI_MODEL: "test-model" });
  const browser = await chromium.launch({ executablePath: process.env.FABLECUT_TEST_BROWSER,
    args: ["--no-sandbox", "--no-proxy-server", "--host-resolver-rules=MAP fablecut.test 127.0.0.1"] });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
  const errors = [], pendingRequests = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("request", (req) => { if (req.url().includes("/api/export/job/pending")) pendingRequests.push(req.url()); });
  // Simulate an SSE stream that is blocked or permanently reconnecting while
  // the editor's ordinary same-origin HTTP requests continue to work.
  await page.addInitScript(() => {
    window.EventSource = class {
      constructor() { this.readyState = 0; window.__testSSE = this; }
      addEventListener() {} removeEventListener() {} close() {}
    };
  });
  // Replace only speech recognition, not audio decoding or the job protocol.
  await page.route("**/transcribe-worker.js", (route) => route.fulfill({ contentType: "application/javascript", body:
    `self.onmessage=(e)=>{if(e.data.model!=="onnx-community/whisper-small_timestamped"||e.data.language!=="ru")self.postMessage({type:"error",id:e.data.id,error:"wrong Whisper defaults"});else self.postMessage({type:"done",id:e.data.id,chunks:[{text:" ко",timestamp:[0.3,0.5]},{text:" мне",timestamp:[0.5,0.8]},{text:" иди",timestamp:[1.5,1.7]}]})}` }));
  await page.goto(`http://fablecut.test:${port}/`, { waitUntil: "load" });
  assert.equal(await page.evaluate(() => window.isSecureContext), false, "exercise LAN-style HTTP, not localhost");
  await page.locator('[data-side="ai"]').click();
  await page.locator("#aiInput").fill("Распознай речь, вырежи паузу и добавь Word pop");
  await page.locator("#aiSend").click();
  let item;
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    const items = (await (await fetch(base + "/api/ai-chat")).json()).items;
    item = items[0];
    if (item && ["done", "failed"].includes(item.status)) break;
    await wait(100);
  }
  assert.equal(item?.status, "done", JSON.stringify(item));
  assert.equal(item.result, "Сделано");
  assert.deepEqual(item.toolErrors, [], JSON.stringify(item.toolErrors));
  assert.equal(await page.evaluate(() => window.__testSSE.readyState), 0);
  assert.ok(pendingRequests.length, "the tab discovered the job via HTTP, not SSE");
  assert.equal(calls, 4);
  assert.match(JSON.stringify(requests[1].messages), /Transcribed 1 file \(small, ru/, "Pi sees the actual default model and language");
  const tools = requests[0].tools;
  assert.ok(tools.some((x) => /fablecut_transcribe_in_editor$/.test(x.function.name)));
  assert.ok(tools.some((x) => /fablecut_transcribe_headless$/.test(x.function.name)));
  assert.ok(!tools.some((x) => /__fablecut_transcribe$/.test(x.function.name)), "the ambiguous legacy tool is hidden from the embedded Pi");
  const editorTool = tools.find((x) => /fablecut_transcribe_in_editor$/.test(x.function.name));
  assert.ok(!Object.hasOwn(editorTool.function.parameters.properties, "where"));
  for (const p of requests.slice(1)) {
    const lastTool = p.messages.filter((m) => m.role === "tool").at(-1);
    assert.ok(lastTool, "Pi received a tool result");
    assert.doesNotMatch(JSON.stringify(lastTool), /Error:/);
  }
  const transcript = await (await fetch(base + "/api/transcript?src=%2Fmedia%2Fspeech.wav")).json();
  assert.equal(transcript.transcript.words.length, 3);
  const doc = readProject(dir), captions = doc.clips.filter((c) => c.props?.caption);
  assert.ok(doc.clips.filter((c) => c.kind === "audio").length >= 2, "extract cut the audio clip");
  assert.ok(captions.length > 0 && captions.every((c) => c.props.captionStyle === "pop"));
  assert.deepEqual(errors, [], "editor JavaScript must not crash");
});
