/* Reconciliation after missed SSE events: exercise the real editor functions
   with a mocked EventSource, timer and revision endpoint. */
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { SRC } = require("./timeline-sandbox");
const start = SRC.indexOf("let projectSyncProbe = false;");
const end = SRC.indexOf("/* Pull the server's project", start);
assert.ok(start >= 0 && end > start);

function rig() {
  const state = { connected: true }, runtime = { projectId: "p1", saveTimer: null, saveInProgress: 0 };
  const project = { revision: 1 }, document = { hidden: false, listeners: {}, addEventListener(type, cb) { this.listeners[type] = cb; } };
  let response = { projectId: "p1", revision: 1 }, calls = [], timer, source;
  class EventSource {
    constructor() { source = this; this.events = {}; }
    addEventListener(type, cb) { this.events[type] = cb; }
  }
  const env = { state, runtime, project, document, EventSource,
    fetch: async () => ({ ok: true, json: async () => response }),
    syncFromServer: async (force) => { calls.push(force); }, pollPendingJob() {},
    setInterval: (cb, ms) => { assert.equal(ms, 5000); timer = cb; },
  };
  const keys = Object.keys(env);
  const fns = new Function(...keys, SRC.slice(start, end) + "\nreturn { checkProjectSync, listenSSE };")(...keys.map((k) => env[k]));
  return { ...fns, state, runtime, document, calls, setResponse: (x) => { response = x; }, timer: () => timer(), source: () => source };
}

test("revision probe reloads missed external edits and project switches", async () => {
  const w = rig();
  await w.checkProjectSync();
  assert.deepEqual(w.calls, []);
  w.setResponse({ projectId: "p1", revision: 2 });
  await w.checkProjectSync();
  assert.deepEqual(w.calls, [false]);
  w.setResponse({ projectId: "p2", revision: 1 });
  await w.checkProjectSync();
  assert.deepEqual(w.calls, [false, true]);
});

test("revision probe does not override pending or in-flight local saves", async () => {
  const w = rig();
  w.setResponse({ projectId: "p1", revision: 2 });
  w.runtime.saveTimer = 1; await w.checkProjectSync();
  w.runtime.saveTimer = null; w.runtime.saveInProgress = 1; await w.checkProjectSync();
  assert.deepEqual(w.calls, []);
  w.runtime.saveInProgress = 0; await w.checkProjectSync();
  assert.deepEqual(w.calls, [false]);
});

test("SSE reconnect and visible-tab timer run reconciliation", async () => {
  const w = rig();
  w.listenSSE();
  w.setResponse({ projectId: "p1", revision: 2 });
  w.source().events.open();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(w.calls.length, 1);
  w.document.hidden = true; w.timer();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(w.calls.length, 1);
  w.document.hidden = false; w.document.listeners.visibilitychange();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(w.calls.length, 2);
});
