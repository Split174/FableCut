/* Optional real Pi + mock provider test for project-isolated conversation
   memory. Run FABLECUT_TEST_REAL_PI=1 node --test test/pi-project-integration.test.js. */
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");
const { createProjects } = require("../projects");
const { createProjectChats } = require("../ai-projects");
const { createPiRunner } = require("../pi-runner");

test("real Pi keeps history in its project across switches and restarts", { skip: process.env.FABLECUT_TEST_REAL_PI !== "1", timeout: 60000 }, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fablecut-pi-projects-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const projectFile = path.join(dir, "project.json");
  fs.writeFileSync(projectFile, JSON.stringify({ name: "A", width: 1280, height: 720, fps: 30, revision: 1, media: [], clips: [] }));
  const projects = createProjects({ dataDir: dir, projectFile, libraryDir: path.join(dir, "library") });
  const a = projects.activeId(), b = projects.create({ name: "B", open: false }).id;
  const chats = createProjectChats({ dir: path.join(dir, "pi") });
  const requests = [];
  const provider = http.createServer((req, res) => {
    let body = "";
    req.on("data", (part) => { body += part; });
    req.on("end", () => {
      requests.push(JSON.parse(body));
      res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache" });
      const send = (delta, finish = null) => res.write(`data: ${JSON.stringify({ id: "chatcmpl-test", object: "chat.completion.chunk", created: 1, model: "test-model", choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`);
      send({ role: "assistant", content: "Понял" }); send({}, "stop"); res.end("data: [DONE]\n\n");
    });
  });
  await new Promise((resolve) => provider.listen(0, "127.0.0.1", resolve));
  t.after(() => provider.close());
  const env = { ...process.env, OPENAI_BASE_URL: `http://127.0.0.1:${provider.address().port}/v1`, OPENAI_API_KEY: "test",
    FABLECUT_AI_MODEL: "test-model", FABLECUT_NO_AUTOSTART: "1", FABLECUT_NO_FS_WATCH: "1" };
  const make = () => createPiRunner({ queueForProject: chats.queue, activeProject: projects.peekActive, dataDir: dir,
    appDir: path.resolve(__dirname, ".."), port: 7777, env, broadcast() {} });
  let runner = make();
  t.after(() => runner.close());
  chats.queue(a).push("ONLY_PROJECT_A", null); await runner.drain();
  projects.open(b);
  chats.queue(b).push("ONLY_PROJECT_B", null); await runner.drain();
  assert.ok(!JSON.stringify(requests[1].messages).includes("ONLY_PROJECT_A"), "project A must not enter project B's prompt");
  runner.close(); runner = make();
  projects.open(a);
  chats.queue(a).push("CONTINUE_PROJECT_A", null); await runner.drain();
  const history = JSON.stringify(requests[2].messages);
  assert.match(history, /ONLY_PROJECT_A/, "A's history resumes after restart");
  assert.doesNotMatch(history, /ONLY_PROJECT_B/, "B's history stays separate");
  assert.deepEqual(chats.queue(a).list().map((x) => x.status), ["done", "done"]);
  assert.equal(chats.queue(b).list()[0].status, "done");
});
