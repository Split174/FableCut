/* Editor-side pending-job recovery and project-safe claim checks. */
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { SRC } = require("./timeline-sandbox");
function slice(a, b) { const i = SRC.indexOf(a), j = SRC.indexOf(b, i); assert.ok(i >= 0 && j > i); return SRC.slice(i, j); }

test("a transcription without a responding tab fails after the bounded wait", (t) => {
  const { createExportJobs } = require("../export-jobs");
  t.mock.timers.enable({ apis: ["Date", "setInterval"], now: 1000 });
  const jobs = createExportJobs({ editors: () => 0, broadcast() {}, url: () => "" });
  t.after(() => jobs.shutdown());
  const job = jobs.request({ kind: "transcribe", where: "tab", transcribe: { srcs: ["/media/a.wav"] } });
  assert.equal(job.status, "pending");
  t.mock.timers.tick(21001);
  assert.equal(jobs.get(job.id).status, "failed");
  assert.match(jobs.get(job.id).error, /no editor tab picked up the transcription/);
});

test("HTTP job polling coalesces in-flight requests and invokes the normal job handler", async () => {
  let resolveFetch, calls = 0, handled = [];
  const fetch = () => { calls++; return new Promise((resolve) => { resolveFetch = resolve; }); };
  const runExportJob = async (ticket) => { handled.push(ticket.id); };
  const fns = new Function("fetch", "runExportJob", `${slice("let pendingJobChecking = false;", "async function runExportJob(ticket)")}; return {pollPendingJob};`)(fetch, runExportJob);
  const first = fns.pollPendingJob();
  await fns.pollPendingJob();
  assert.equal(calls, 1, "a slow request cannot cause overlapping polls");
  resolveFetch({ ok: true, json: async () => ({ ticket: { id: "x_1", kind: "transcribe" } }) });
  await first;
  assert.deepEqual(handled, ["x_1"]);
});

test("a tab does not claim another project's render job, but may transcribe shared media", async () => {
  const src = slice("async function runExportJob(ticket)", "async function runHeldJob(ticket, fail)");
  let claims = 0, transcribed = 0;
  const deps = {
    runtime: { projectId: "p_bbbb", jobHold: 0 }, project: { revision: 1 },
    exportBusy: () => false, fetch: async () => { claims++; return { ok: true }; },
    runTranscribeJob: async () => { transcribed++; }, reportExportJob() {}, syncFromServer() {},
    setTimeout, setInterval, clearInterval,
  };
  const keys = Object.keys(deps);
  const run = new Function(...keys, `${src}; return runExportJob;`)(...keys.map((k) => deps[k]));
  await run({ id: "x_1", kind: "export", project: "p_aaaa" });
  assert.equal(claims, 0, "wrong-project tabs leave the ticket for the right tab");
  await run({ id: "x_2", kind: "transcribe", project: "p_aaaa" });
  assert.equal(claims, 1);
  assert.equal(transcribed, 1);
});
