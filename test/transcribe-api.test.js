/* Transcripts over the REST API and fablecut_transcribe. The test plays the
   editor tab (an SSE reader that claims the transcribe job and saves a
   transcript, as the real tab does after running Whisper), so the protocol,
   the timeline mapping, find and cut are covered without a browser or a model.
   Whisper itself runs in the browser and is exercised by hand. */
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { makeDataDir, readProject, seedProject, startServer, startMcp } = require("./helpers");

/* An open editor tab, as far as the server can tell: an SSE subscriber. */
function fakeTab(t, base) {
  const tickets = [], waiters = [], events = [];
  let buf = "";
  const req = http.get(base + "/api/events", (res) => {
    res.setEncoding("utf8");
    res.on("data", (chunk) => {
      buf += chunk;
      let i;
      while ((i = buf.indexOf("\n\n")) >= 0) {
        const block = buf.slice(0, i);
        buf = buf.slice(i + 2);
        const ev = /^event: (.*)$/m.exec(block)?.[1];
        const data = /^data: (.*)$/m.exec(block)?.[1];
        if (ev === "transcript") events.push(JSON.parse(data));
        if (ev !== "export") continue;
        const ticket = JSON.parse(data);
        const w = waiters.shift();
        if (w) w(ticket); else tickets.push(ticket);
      }
    });
  });
  req.on("error", () => {});
  t.after(() => req.destroy());
  return {
    events,
    next: () => tickets.length ? Promise.resolve(tickets.shift()) : new Promise((r) => waiters.push(r)),
    connected: async () => {
      for (let i = 0; i < 100 && !req.socket?.readyState; i++) await new Promise((r) => setTimeout(r, 20));
      await new Promise((r) => setTimeout(r, 100));
    },
  };
}
const post = (base, p, body) => fetch(base + p, { method: "POST", body: body && JSON.stringify(body) })
  .then(async (r) => ({ status: r.status, body: await r.json() }));
const get = (base, p) => fetch(base + p).then(async (r) => ({ status: r.status, body: await r.json() }));

const WORDS = [["So", 1, 1.2], ["um,", 1.4, 1.7], ["this", 2, 2.3], ["is", 2.3, 2.4], ["great.", 2.5, 3]];
function project() {
  return seedProject({
    revision: 3, fps: 10,
    media: [{ id: "m_a", name: "a.wav", kind: "audio", src: "/media/a.wav", duration: 10 },
      { id: "m_m", name: "music.wav", kind: "audio", src: "/media/music.wav", duration: 10 }],
    clips: [{ id: "c_a", kind: "audio", mediaId: "m_a", track: "A1", start: 0, in: 0, duration: 10 },
      { id: "c_m", kind: "audio", mediaId: "m_m", track: "A2", start: 0, in: 0, duration: 10 }],
    lockedTracks: ["A2"],
  });
}
const boot = async (t) => {
  const dir = makeDataDir(t, project());
  fs.mkdirSync(path.join(dir, "media"), { recursive: true });
  fs.writeFileSync(path.join(dir, "media", "a.wav"), Buffer.alloc(4096));
  fs.writeFileSync(path.join(dir, "media", "music.wav"), Buffer.alloc(4096));
  const srv = await startServer(t, dir, { FABLECUT_NO_FS_WATCH: "1", FABLECUT_CHROME: path.join(dir, "no-such-browser") });
  return { dir, ...srv };
};

test("transcripts are saved, read, listed and deleted per file", async (t) => {
  const { dir, base } = await boot(t);
  const tab = fakeTab(t, base);
  await tab.connected();
  assert.deepEqual((await post(base, "/api/transcript/status", { srcs: ["/media/a.wav", "/media/none.wav"] })).body,
    { status: { "/media/a.wav": false, "/media/none.wav": null } }, "false = none yet, null = no such file");
  assert.deepEqual((await get(base, "/api/transcript?src=/media/a.wav")).body, { transcript: null });
  assert.equal((await get(base, "/api/transcript?src=/media/none.wav")).status, 404);

  assert.equal((await post(base, "/api/transcript?src=/media/a.wav", { words: [["x", "late", 1]] })).status, 400, "a malformed transcript is refused");
  assert.equal((await post(base, "/api/transcript?src=/media/none.wav", { words: [] })).status, 404);
  const saved = await post(base, "/api/transcript?src=/media/a.wav", { model: "base", language: "en", duration: 10, words: WORDS });
  assert.deepEqual(saved.body, { src: "/media/a.wav", words: 5 });

  const back = (await get(base, "/api/transcript?src=/media/a.wav")).body.transcript;
  assert.deepEqual(back.words, WORDS);
  assert.equal(back.src, "/media/a.wav");
  const info = (await post(base, "/api/transcript/status", { srcs: ["/media/a.wav"] })).body.status["/media/a.wav"];
  assert.equal(info.words, 5);
  assert.equal(info.language, "en");
  assert.ok(fs.readdirSync(path.join(dir, "analysis", "transcripts")).length === 1);
  for (let i = 0; i < 40 && tab.events.length < 1; i++) await new Promise((r) => setTimeout(r, 25));
  assert.deepEqual(tab.events[0], { src: "/media/a.wav" }, "open tabs hear about it");

  // a new version of the file has no transcript; saving one drops the old
  fs.writeFileSync(path.join(dir, "media", "a.wav"), Buffer.alloc(5000));
  assert.deepEqual((await get(base, "/api/transcript?src=/media/a.wav")).body, { transcript: null });
  await post(base, "/api/transcript?src=/media/a.wav", { duration: 10, words: WORDS.slice(0, 2) });
  assert.equal(fs.readdirSync(path.join(dir, "analysis", "transcripts")).length, 1);

  assert.deepEqual((await post(base, "/api/transcript/delete", { src: "/media/a.wav" })).body, { deleted: true });
  assert.deepEqual((await get(base, "/api/transcript?src=/media/a.wav")).body, { transcript: null });
  assert.deepEqual((await post(base, "/api/transcript/delete", { src: "/media/a.wav" })).body, { deleted: false });
});

test("a transcribe request is checked before it reaches a tab", async (t) => {
  const { base } = await boot(t);
  assert.equal((await post(base, "/api/transcribe/request", {})).status, 400);
  assert.equal((await post(base, "/api/transcribe/request", { transcribe: { srcs: [] } })).status, 400);
  assert.equal((await post(base, "/api/transcribe/request", { transcribe: { srcs: ["/media/none.wav"] } })).status, 404);
  const model = await post(base, "/api/transcribe/request", { transcribe: { srcs: ["/media/a.wav"], model: "huge" } });
  assert.equal(model.status, 400);
  assert.match(model.body.error, /model must be/);
  assert.equal((await post(base, "/api/transcribe/request", { transcribe: { srcs: ["/media/a.wav"], language: "xx" } })).status, 400);
  const tab = await post(base, "/api/transcribe/request", { where: "tab", transcribe: { srcs: ["/media/a.wav"] } });
  assert.equal(tab.status, 200);
  assert.equal(tab.body.via, "tab");
  assert.equal(tab.body.status, "pending", "a reconnecting tab can still claim the job");
  await post(base, "/api/export/job/cancel?id=" + tab.body.id);
});

test("idle SSE connections stay alive and keep the editor registered", { timeout: 25000 }, async (t) => {
  const { base } = await boot(t);
  let body = "";
  const heartbeat = new Promise((resolve, reject) => {
    const req = http.get(base + "/api/events", (res) => {
      res.setEncoding("utf8");
      res.on("data", (part) => { body += part; if (body.includes(": keepalive\n\n")) resolve(req); });
    });
    req.on("error", reject);
    t.after(() => req.destroy());
  });
  await heartbeat;
  const job = await post(base, "/api/transcribe/request", { where: "tab", transcribe: { srcs: ["/media/a.wav"] } });
  assert.equal(job.status, 200);
  assert.equal(job.body.via, "tab");
  await post(base, "/api/export/job/cancel?id=" + job.body.id);
});

test("transcription jobs default to Small and Russian while explicit Base / auto remain available", async (t) => {
  const { base } = await boot(t);
  for (const [options, expected] of [
    [{}, { model: "small", language: "ru" }],
    [{ model: "base", language: "auto" }, { model: "base", language: null }],
    [{ model: "base", language: null }, { model: "base", language: null }],
    [{ language: "en" }, { model: "small", language: "en" }],
  ]) {
    const created = await post(base, "/api/transcribe/request", { where: "tab", transcribe: { srcs: ["/media/a.wav"], ...options } });
    assert.equal(created.status, 200);
    const ticket = (await get(base, "/api/export/job/pending")).body.ticket;
    assert.equal(ticket.transcribe.model, expected.model);
    assert.equal(ticket.transcribe.language, expected.language);
    await post(base, "/api/export/job/cancel?id=" + ticket.id);
  }
});

test("a tab can discover and claim a transcription over HTTP when SSE is unavailable", async (t) => {
  const { base } = await boot(t);
  assert.deepEqual((await get(base, "/api/export/job/pending")).body, { ticket: null });
  const created = await post(base, "/api/transcribe/request", { transcribe: { srcs: ["/media/a.wav"], language: "ru" } });
  assert.equal(created.status, 200);
  assert.equal(created.body.via, "tab");
  const found = await get(base, "/api/export/job/pending");
  assert.equal(found.body.ticket.id, created.body.id);
  assert.equal(found.body.ticket.kind, "transcribe");
  assert.deepEqual(found.body.ticket.transcribe.srcs, ["/media/a.wav"]);
  assert.equal((await post(base, "/api/export/job/claim?id=" + created.body.id)).status, 200);
  assert.deepEqual((await get(base, "/api/export/job/pending")).body, { ticket: null });
  assert.equal((await post(base, "/api/export/job/claim?id=" + created.body.id)).status, 409, "claim remains atomic");
  await post(base, "/api/export/job/cancel?id=" + created.body.id);
});

test("focused editor transcription queues without SSE and cannot accidentally request headless", { timeout: 15000 }, async (t) => {
  const { dir, base, port } = await boot(t);
  const mcp = startMcp(t, dir, { FABLECUT_PORT: String(port), FABLECUT_NO_AUTOSTART: "1" });
  await mcp.request("initialize", { protocolVersion: "2025-11-25" });
  const bad = await mcp.callTool("fablecut_transcribe_in_editor", { mediaIds: ["m_a"], where: "headless" });
  assert.equal(bad.isError, true);
  assert.match(bad.text, /unknown argument.*where/);
  const pending = mcp.callTool("fablecut_transcribe_in_editor", { mediaIds: ["m_a"], language: "en" });
  let ticket;
  for (let i = 0; i < 80; i++) {
    ticket = (await get(base, "/api/export/job/pending")).body.ticket;
    if (ticket) break;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  assert.ok(ticket, "the tab can find the job without an SSE connection");
  assert.equal(ticket.kind, "transcribe");
  await post(base, "/api/export/job/claim?id=" + ticket.id);
  await post(base, "/api/transcript?src=/media/a.wav", { model: "small", language: "en", duration: 10, words: WORDS });
  await post(base, "/api/export/job/report?id=" + ticket.id, { status: "done", result: { done: [{ src: "/media/a.wav", words: 5 }], skipped: [], failed: [] } });
  const result = await pending;
  assert.equal(result.isError, false, result.text);
  assert.match(result.text, /Transcribed 1 file/);
  const headless = await mcp.callTool("fablecut_transcribe_headless", { mediaIds: ["m_a"], again: true });
  assert.equal(headless.isError, true);
  assert.match(headless.text, /headless .* was requested/i);
});

test("editor transcription and caption creation send Small/Russian by default", { timeout: 15000 }, async (t) => {
  const { dir, base, port } = await boot(t);
  const mcp = startMcp(t, dir, { FABLECUT_PORT: String(port), FABLECUT_NO_AUTOSTART: "1" });
  await mcp.request("initialize", { protocolVersion: "2025-11-25" });
  async function complete(pending, again = false) {
    let ticket;
    for (let i = 0; i < 80; i++) {
      ticket = (await get(base, "/api/export/job/pending")).body.ticket;
      if (ticket) break;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    assert.ok(ticket, "transcription job should be queued");
    assert.equal(ticket.transcribe.model, "small");
    assert.equal(ticket.transcribe.language, "ru");
    assert.equal(ticket.transcribe.again, again);
    await post(base, "/api/export/job/claim?id=" + ticket.id);
    await post(base, "/api/transcript?src=/media/a.wav", { model: "small", language: "ru", duration: 10, words: WORDS });
    await post(base, "/api/export/job/report?id=" + ticket.id, { status: "done", result: { done: [{ src: "/media/a.wav", words: 5 }], skipped: [], failed: [] } });
    const result = await pending;
    assert.equal(result.isError, false, result.text);
    return result;
  }
  const transcribed = await complete(mcp.callTool("fablecut_transcribe_in_editor", { mediaIds: ["m_a"] }));
  assert.match(transcribed.text, /Transcribed 1 file \(small, ru/);
  const reused = await mcp.callTool("fablecut_transcribe_in_editor", { mediaIds: ["m_a"], model: "base", language: "auto" });
  assert.equal(reused.isError, false, reused.text);
  assert.match(reused.text, /Using 1 existing transcript \(small, ru\)/, "different requested settings do not silently replace it");
  assert.equal((await get(base, "/api/export/job/pending")).body.ticket, null);
  const rerun = await complete(mcp.callTool("fablecut_transcribe_in_editor", { mediaIds: ["m_a"], again: true }), true);
  assert.match(rerun.text, /Transcribed 1 file \(small, ru/);
  await post(base, "/api/transcript/delete", { src: "/media/a.wav" });
  const captioned = await complete(mcp.callTool("fablecut_create_captions", { clipIds: ["c_a"], style: "pop" }));
  assert.match(captioned.text, /Added .*Word pop/);
});

test("explicit headless without Chrome does not falsely say an open tab is missing", async (t) => {
  const { base } = await boot(t);
  const tab = fakeTab(t, base); await tab.connected();
  const headless = await post(base, "/api/transcribe/request", { where: "headless", transcribe: { srcs: ["/media/a.wav"] } });
  assert.equal(headless.status, 409);
  assert.match(headless.body.error, /headless .* was requested/i);
  assert.match(headless.body.error, /editor tab is connected/i);
  assert.doesNotMatch(headless.body.error, /no editor tab is open/i);
  const automatic = await post(base, "/api/transcribe/request", { transcribe: { srcs: ["/media/a.wav"] } });
  assert.equal(automatic.status, 200);
  assert.equal(automatic.body.via, "tab");
  const ticket = await tab.next();
  await post(base, "/api/export/job/cancel?id=" + ticket.id);
});

test("automatic transcription tolerates a briefly reconnecting editor tab", { timeout: 15000 }, async (t) => {
  const { dir, base, port } = await boot(t);
  const mcp = startMcp(t, dir, { FABLECUT_PORT: String(port), FABLECUT_NO_AUTOSTART: "1" });
  await mcp.request("initialize", { protocolVersion: "2025-11-25" });
  const pending = mcp.callTool("fablecut_transcribe", { mediaIds: ["m_a"], language: "en" });
  // Initially there is no SSE subscriber and no headless browser. Reconnect
  // the editor before the pending tab job expires.
  await new Promise((resolve) => setTimeout(resolve, 750));
  const tab = fakeTab(t, base); await tab.connected();
  const ticket = await tab.next();
  assert.equal(ticket.kind, "transcribe");
  await post(base, "/api/export/job/claim?id=" + ticket.id);
  await post(base, "/api/transcript?src=/media/a.wav", { model: "small", language: "en", duration: 10, words: WORDS });
  await post(base, "/api/export/job/report?id=" + ticket.id, { status: "done", result: { done: [{ src: "/media/a.wav", words: 5 }], skipped: [], failed: [] } });
  const result = await pending;
  assert.equal(result.isError, false, result.text);
  assert.match(result.text, /Transcribed 1 file/);
});

test("fablecut_transcribe has a tab transcribe, then reads, finds and cuts words on the timeline", async (t) => {
  const { dir, base, port } = await boot(t);
  const tab = fakeTab(t, base);
  await tab.connected();
  const mcp = startMcp(t, dir, { FABLECUT_PORT: String(port) });
  await mcp.request("initialize", { protocolVersion: "2025-11-25" });

  // the whole timeline by default; the music on A2 is a clip with sound too
  const pending = mcp.callTool("fablecut_transcribe", { language: "en" });
  const ticket = await tab.next();
  assert.equal(ticket.kind, "transcribe");
  assert.deepEqual(ticket.transcribe, { srcs: ["/media/a.wav", "/media/music.wav"], model: "small", language: "en", again: false });
  assert.equal((await post(base, "/api/export/job/claim?id=" + ticket.id)).status, 200);
  await post(base, "/api/transcript?src=/media/a.wav", { model: "small", language: "en", duration: 10, words: WORDS });
  await post(base, "/api/transcript?src=/media/music.wav", { model: "small", language: "en", duration: 10, words: [] });
  await post(base, "/api/export/job/report?id=" + ticket.id, { status: "done", result: { done: [{ src: "/media/a.wav", words: 5 }, { src: "/media/music.wav", words: 0 }], skipped: [], failed: [] } });
  const read = await pending;
  assert.equal(read.isError, false, read.text);
  assert.match(read.text, /Transcribed 2 files \(small, en, in the open editor tab\)/);
  assert.match(read.text, /\[0:01\.00\] So um, this is great\./);

  // already transcribed: no job this time
  const found = await mcp.callTool("fablecut_transcribe", { clipIds: ["c_a"], find: "UM" });
  assert.equal(found.isError, false, found.text);
  assert.doesNotMatch(found.text, /Transcribed/);
  assert.match(found.text, /Using 1 existing transcript \(small, en\)/);
  assert.match(found.text, /"UM": 1 match:\n  0:01\.40 → 0:01\.70  So «um,» this is great\./);
  assert.match(found.text, /remove 1 span, 0\.5 s/);
  assert.equal(readProject(dir).revision, 3, "find alone changes nothing");

  const refused = await mcp.callTool("fablecut_transcribe", { mediaIds: ["m_a"], find: "um", cut: true });
  assert.equal(refused.isError, true);
  assert.match(refused.text, /cut works on the timeline/);

  const cut = await mcp.callTool("fablecut_transcribe", { clipIds: ["c_a"], find: "um", cut: true });
  assert.equal(cut.isError, false, cut.text);
  assert.match(cut.text, /Cut 1 span, 0\.5 s/);
  const doc = readProject(dir);
  assert.equal(doc.revision, 4);
  const a = doc.clips.filter((c) => c.mediaId === "m_a").sort((x, y) => x.start - y.start);
  assert.deepEqual(a.map((c) => [c.start, c.in, c.duration]), [[0, 0, 1.4], [1.4, 1.9, 8.1]], "1.4–1.9 s extracted: the word and the pause after it");
  assert.equal(doc.clips.find((c) => c.id === "c_m").duration, 10, "the locked music bed keeps running");
  const versions = fs.readdirSync(path.join(dir, "projects")).flatMap((p) => { try { return fs.readdirSync(path.join(dir, "projects", p, "history")); } catch { return []; } });
  assert.ok(versions.some((f) => f.endsWith(".meta.json")), "a version was kept before the cut");

  // after the cut the words follow the new timeline
  const after = await mcp.callTool("fablecut_transcribe", { find: "this is" });
  assert.match(after.text, /0:01\.50 → 0:01\.90/);

  const bad = await mcp.callTool("fablecut_transcribe", { find: "  ...  " });
  assert.equal(bad.isError, true);
  assert.match(bad.text, /letters or digits/);
});
