/* Per-project chat API and protection against switching during a Pi edit. */
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { makeDataDir, startServer, startMcp } = require("./helpers");
const noAI = { FABLECUT_NO_FS_WATCH: "1", FABLECUT_NO_AUTOSTART: "1", OPENAI_BASE_URL: "", OPENAI_API_KEY: "", FABLECUT_PI_PROVIDER: "" };
const post = (base, route, body, project) => fetch(base + route, { method: "POST", headers: { "Content-Type": "application/json", ...(project ? { "X-FableCut-Project": project } : {}) }, body: JSON.stringify(body) });
const getChat = async (base) => (await fetch(base + "/api/ai-chat")).json();
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test("each project has its own messages; stale tabs cannot send to another project", async (t) => {
  const dir = makeDataDir(t);
  fs.mkdirSync(path.join(dir, "analysis"), { recursive: true });
  const legacy = path.join(dir, "analysis", "ai-queue.json");
  fs.writeFileSync(legacy, JSON.stringify([{ message: "old shared chat" }]));
  const { base, port } = await startServer(t, dir, noAI);
  const a = (await getChat(base)).projectId;
  assert.match(a, /^p_/);
  await post(base, "/api/ai-chat", { message: "A only" }, a);
  const created = await (await post(base, "/api/projects", { action: "new", name: "Project B" })).json();
  const b = created.id;
  assert.notEqual(a, b);
  assert.deepEqual((await getChat(base)).items, []);
  await post(base, "/api/ai-chat", { message: "B only" }, b);
  const mcp = startMcp(t, dir, { FABLECUT_PORT: String(port), FABLECUT_NO_AUTOSTART: "1" });
  const listB = await mcp.callTool("fablecut_ai_queue", { action: "list" });
  assert.match(listB.text, /B only/);
  assert.doesNotMatch(listB.text, /A only/);
  const stale = await post(base, "/api/ai-chat", { message: "wrong project" }, a);
  assert.equal(stale.status, 409);
  const staleRead = await fetch(base + "/api/ai-chat", { headers: { "X-FableCut-Project": a } });
  assert.equal(staleRead.status, 409);
  await post(base, "/api/projects", { action: "open", id: a });
  assert.deepEqual((await getChat(base)).items.map((x) => x.message), ["A only"]);
  const listA = await mcp.callTool("fablecut_ai_queue", { action: "list" });
  assert.match(listA.text, /A only/);
  assert.doesNotMatch(listA.text, /B only/);
  const copy = await (await post(base, "/api/projects", { action: "duplicate", id: a })).json();
  await post(base, "/api/projects", { action: "open", id: copy.id });
  assert.deepEqual((await getChat(base)).items, [], "a duplicated project starts a new conversation");
  await post(base, "/api/projects", { action: "open", id: a });
  assert.ok(fs.existsSync(legacy), "the old shared chat is retained, not misattributed");
  await post(base, "/api/projects", { action: "archive", id: b });
  assert.equal((await post(base, "/api/projects", { action: "delete", id: b })).status, 200);
  assert.equal(fs.existsSync(path.join(dir, "pi", "chats", b)), false, "deleting a project removes its chat and sessions");
});

test("project conversations retain messages older than a week and more than 100 turns", (t) => {
  const { createProjectChats } = require("../ai-projects");
  const dir = makeDataDir(t), chats = createProjectChats({ dir });
  const file = path.join(dir, "chats", "p_aaaa", "queue.json");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const old = Date.now() - 30 * 24 * 3600 * 1000;
  fs.writeFileSync(file, JSON.stringify(Array.from({ length: 102 }, (_, i) => ({ id: "old" + i, message: "old", status: "done", created: old, updated: old }))));
  const q = chats.queue("p_aaaa");
  q.push("new", null);
  assert.equal(q.list().length, 103);
  assert.throws(() => chats.queue("../../elsewhere"), /invalid project id/);
});

test("an active Pi turn blocks switching until the turn is finished", async (t) => {
  const dir = makeDataDir(t);
  const { base } = await startServer(t, dir, { ...noAI, OPENAI_BASE_URL: "https://example.test/v1", OPENAI_API_KEY: "test",
    FABLECUT_PI_COMMAND: path.join(__dirname, "fixtures/pi-rpc.fixture") });
  const a = (await getChat(base)).projectId;
  const b = (await (await post(base, "/api/projects", { action: "new", name: "B", open: false })).json()).id;
  await post(base, "/api/ai-chat", { message: "HOLD while editing" }, a);
  const blocked = await post(base, "/api/projects", { action: "open", id: b });
  assert.equal(blocked.status, 409);
  assert.match((await blocked.json()).error, /AI is still working/i);
  assert.equal((await post(base, "/api/projects", { action: "open", id: a })).status, 200, "reopening the same project is safe");
  assert.equal((await post(base, "/api/projects", { action: "new", name: "No switch", open: false })).status, 200);
  assert.equal((await post(base, "/api/projects", { action: "new", name: "Switch by default" })).status, 409);
  assert.equal((await post(base, "/api/projects", { action: "duplicate", id: a, open: true })).status, 409);
  assert.equal((await post(base, "/api/projects", { action: "import", project: { clips: [], media: [] }, open: true })).status, 409);
  let item;
  for (let i = 0; i < 80; i++) {
    item = (await getChat(base)).items[0];
    if (item.status === "done") break;
    await wait(50);
  }
  assert.equal(item.status, "done", JSON.stringify(item));
  assert.equal((await post(base, "/api/projects", { action: "open", id: b })).status, 200);
  assert.equal((await getChat(base)).projectId, b);
});

test("a project-bound MCP server refuses calls after the active project changes", async (t) => {
  const dir = makeDataDir(t);
  const { base } = await startServer(t, dir, noAI);
  const a = (await getChat(base)).projectId;
  const mcp = startMcp(t, dir, { FABLECUT_EXPECTED_PROJECT: a });
  assert.equal((await mcp.callTool("fablecut_get_project")).isError, false);
  await post(base, "/api/projects", { action: "new", name: "B" });
  const result = await mcp.callTool("fablecut_get_project");
  assert.equal(result.isError, true);
  assert.match(result.text, /Project changed/);
});
