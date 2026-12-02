/* Agent-requested browser transcription keeps its job alive while Whisper
   downloads or spends a long time on one chunk. */
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { SRC } = require("./timeline-sandbox");
const T = require("../transcribe");
const a = SRC.indexOf("async function runTranscribeJob("), b = SRC.indexOf("function clearSilences()", a);
assert.ok(a >= 0 && b > a);

function rig() {
  let tick = null, cleared = false, finish, reject, beat, cancelCount = 0, returnCancel = false;
  const reports = [];
  const deps = {
    FableCutTranscribe: T, trState: { busy: null }, readTranscript: async () => ({ ok: true, doc: null }),
    transcribeSrcs: (srcs, opts, onProgress) => { beat = onProgress; return new Promise((resolve, rej) => { finish = resolve; reject = rej; }); },
    setInterval: (fn, ms) => { assert.equal(ms, 5000); tick = fn; return 123; },
    clearInterval: (id) => { assert.equal(id, 123); cleared = true; },
    fetch: async (url, opts) => { reports.push(JSON.parse(opts.body)); return { json: async () => ({ cancel: returnCancel }) }; },
    performance: { now: () => 2000 }, cancelTranscribe: () => { cancelCount++; },
  };
  const names = Object.keys(deps);
  const run = new Function(...names, `${SRC.slice(a, b)}; return runTranscribeJob;`)(...names.map((k) => deps[k]));
  return { run, reports, tick: () => tick(), finish: (v) => finish(v), reject: (v) => reject(v), beat: (v) => beat(v),
    cleared: () => cleared, setCancel: () => { returnCancel = true; }, cancels: () => cancelCount };
}

test("heartbeat continues between slow chunks and stops when the job finishes", async () => {
  const w = rig(), pending = w.run({ id: "x", transcribe: { srcs: ["/media/a.wav"], again: true } }, (e) => { throw new Error(e); });
  w.beat(0.25); w.tick();
  await new Promise((resolve) => setImmediate(resolve));
  assert.ok(w.reports.filter((r) => r.progress === 0.25).length >= 2);
  w.finish({ done: [{ src: "/media/a.wav", saved: true }], failed: [] });
  await pending;
  assert.equal(w.cleared(), true);
  assert.equal(w.reports.at(-1).status, "done");
});

test("heartbeat propagates cancellation and cleans up after an error", async () => {
  const w = rig(), failures = [];
  const pending = w.run({ id: "x", transcribe: { srcs: ["/media/a.wav"], again: true } }, (e) => failures.push(e));
  w.setCancel(); w.tick();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(w.cancels(), 1);
  w.reject(new Error("decode failed")); await pending;
  assert.equal(w.cleared(), true);
  assert.match(failures[0], /decode failed/);
});
