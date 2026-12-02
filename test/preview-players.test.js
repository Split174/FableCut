/* Preview media-player scheduling: run the real syncMedia from app.js with
   fake media elements so long, heavily cut timelines do not create hundreds
   of decoders. Export retains its existing scheduling path. */
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { SRC } = require("./timeline-sandbox");
const begin = SRC.indexOf("const VIDEO_PREFETCH_SEC = ");
const end = SRC.indexOf("function seekMediaWhilePaused()", begin);
assert.ok(begin >= 0 && end > begin, "syncMedia markers exist");

function world(clips) {
  const runtime = { clipEls: new Map(), clipGain: new Map(), audio: null, forceOriginals: false, jobHold: 0 };
  const state = { time: 0, playing: true, exporting: false, rendering: false, selId: null };
  const opened = [], released = [], warnings = [], toasts = [];
  let rate = 1;
  const deps = {
    runtime, state, mediaClips: () => clips, playRate: () => rate,
    clipRenders: (c) => !c.disabled, clipEnd: (c) => c.start + c.duration,
    activeAt: (c, t) => t >= c.start && t < c.start + c.duration,
    mediaTimeAt: (c, t) => c.in + Math.max(0, Math.min(c.duration, t - c.start)),
    clamp: (v, min, max) => Math.min(max, Math.max(min, v)),
    evalProps: () => ({ speed: 1 }), clipAudioGain: () => 1,
    animateMixFx() {}, muteClipChain() {}, driveClipChain() {},
    console: { warn: (...args) => warnings.push(args) }, performance: { now: () => 100 },
    toast: (message) => toasts.push(message), t: (key) => key,
    getClipEl(c) {
      let el = runtime.clipEls.get(c.id);
      if (!el) {
        el = { paused: true, playbackRate: 1, currentTime: 0, seeking: false, volume: 1,
          pause() { this.paused = true; }, play() { this.paused = false; return Promise.resolve(); } };
        runtime.clipEls.set(c.id, el); opened.push(c.id);
      }
      return el;
    },
    releaseClipEl(id) { released.push(id); runtime.clipEls.delete(id); runtime.clipGain.delete(id); },
  };
  const names = Object.keys(deps);
  const syncMedia = new Function(...names, `${SRC.slice(begin, end)}; return syncMedia;`)(...names.map((n) => deps[n]));
  return { runtime, state, opened, released, warnings, toasts, syncMedia, setRate: (r) => { rate = r; } };
}
const clip = (id, kind, track, start, duration = 1, extra = {}) => ({ id, kind, track, start, duration, in: start * 2, ...extra });

test("preview loads only active and nearest upcoming A/V clips on a long cut", () => {
  const clips = [];
  for (let i = 0; i < 120; i++) clips.push(clip("v" + i, "video", "V1", i), clip("a" + i, "audio", "A1", i));
  const w = world(clips); w.state.time = 0.2; w.syncMedia();
  assert.deepEqual([...w.runtime.clipEls.keys()].sort(), ["a0", "a1", "v0", "v1"]);
  assert.equal(w.runtime.clipEls.get("a1").currentTime, 2, "prefetch the next audio clip's source in-point too");
  w.state.time = 3.2; w.syncMedia();
  assert.ok(w.released.includes("v0") && w.released.includes("a0"));
  assert.ok(w.runtime.clipEls.has("v3") && w.runtime.clipEls.has("a3"));
  assert.ok(w.runtime.clipEls.size <= 6, "old players should not accumulate");
});

test("players stay bounded throughout hundreds of sequential cuts", () => {
  const clips = [];
  for (let i = 0; i < 180; i++) clips.push(clip("v" + i, "video", "V1", i), clip("a" + i, "audio", "A1", i));
  const w = world(clips);
  let peak = 0;
  for (let i = 0; i < 900; i++) {
    w.state.time = i / 5; w.syncMedia();
    peak = Math.max(peak, w.runtime.clipEls.size);
  }
  assert.ok(peak <= 8, `preview retained ${peak} elements instead of only nearby players`);
  assert.ok(w.released.length > 300, "finished players are disposed throughout playback");
});

test("disabled and far-away clips do not start loading; overlapping active tracks still play", () => {
  const clips = [clip("v1", "video", "V1", 0, 5), clip("v2", "video", "V2", 0, 5),
    clip("a1", "audio", "A1", 0, 5), clip("off", "video", "V3", 0, 5, { disabled: true }),
    clip("far", "video", "V1", 30), clip("caption", "text", "V3", 0, 5)];
  const w = world(clips); w.state.time = 1; w.syncMedia();
  assert.deepEqual([...w.runtime.clipEls.keys()].sort(), ["a1", "v1", "v2"]);
  assert.ok([...w.runtime.clipEls.values()].every((el) => !el.paused));
});

test("preview prefetch keeps the next two starts on a lane, not every nearby cut", () => {
  const clips = [clip("active", "video", "V1", 0), clip("next-a", "video", "V1", 1),
    clip("next-b", "video", "V1", 1), clip("second", "video", "V1", 1.1), clip("later", "video", "V1", 1.2)];
  const w = world(clips); w.state.time = 0.5; w.syncMedia();
  assert.deepEqual([...w.runtime.clipEls.keys()].sort(), ["active", "next-a", "next-b", "second"]);
});

test("preview prefetch keeps separate composition instances independent", () => {
  const clips = [clip("a", "video", "V1", 1, 1, { _comp: "comp-a" }),
    clip("b", "video", "V1", 1.2, 1, { _comp: "comp-b" }),
    clip("c", "video", "V1", 1.3, 1, { _comp: "comp-b" })];
  const w = world(clips); w.state.time = 0.5; w.syncMedia();
  assert.deepEqual([...w.runtime.clipEls.keys()].sort(), ["a", "b", "c"]);
});

test("jumping and reverse playback release distant players and seek the active video", () => {
  const clips = [clip("first", "video", "V1", 0, 5), clip("late", "video", "V1", 30, 5)];
  const w = world(clips); w.state.time = 1; w.syncMedia();
  assert.ok(w.runtime.clipEls.has("first"));
  w.setRate(-1); w.state.time = 32; w.syncMedia();
  assert.ok(!w.runtime.clipEls.has("first"));
  assert.equal(w.runtime.clipEls.get("late").currentTime, 62);
  assert.equal(w.runtime.clipEls.get("late").paused, true, "reverse is seek-based");
});

test("paused preview keeps only the active and explicitly selected player", () => {
  const clips = [clip("active", "video", "V1", 0), clip("selected", "video", "V1", 20), clip("stale", "audio", "A1", 50)];
  const w = world(clips); w.state.playing = false; w.state.selId = "selected";
  w.runtime.clipEls.set("selected", { paused: true }); w.runtime.clipEls.set("stale", { paused: true });
  w.state.time = 0.5; w.syncMedia();
  assert.ok(w.runtime.clipEls.has("active") && w.runtime.clipEls.has("selected"));
  assert.ok(!w.runtime.clipEls.has("stale"));
});

test("actual playback failures are reported once; normal aborts stay silent", async () => {
  for (const [name, expected] of [["NotSupportedError", 1], ["AbortError", 0]]) {
    const w = world([clip("bad", "video", "V1", 0, 5)]);
    const err = Object.assign(new Error("private details"), { name });
    const el = { paused: true, playbackRate: 1, currentTime: 0, volume: 1, readyState: 0, networkState: 3,
      play: () => Promise.reject(err), pause() {} };
    w.runtime.clipEls.set("bad", el);
    w.state.time = 1; w.syncMedia();
    await new Promise((resolve) => setImmediate(resolve));
    w.syncMedia();
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(w.warnings.length, expected, name);
    assert.equal(w.toasts.length, expected, name);
    if (expected) {
      assert.equal(w.warnings[0][1].clipId, "bad");
      assert.equal(w.warnings[0][1].error, name);
      assert.doesNotMatch(JSON.stringify(w.warnings), /private details/);
    }
  }
});

test("releasing a preview player cancels its source and disconnects its audio", () => {
  const start = SRC.indexOf("function releaseClipEl(id)"), stop = SRC.indexOf("/* ═══ Audio mixer", start);
  assert.ok(start >= 0 && stop > start);
  const events = [], player = { pause: () => events.push("pause"), removeAttribute: (name) => events.push("remove:" + name), load: () => events.push("load") };
  const chain = { id: "chain" }, runtime = { clipEls: new Map([["v", player]]), clipGain: new Map([["v", chain]]) };
  const release = new Function("runtime", "disposeClipChain", `${SRC.slice(start, stop)}; return releaseClipEl;`)(runtime, (c) => events.push(c.id));
  release("v");
  assert.deepEqual(events, ["pause", "remove:src", "load", "chain"]);
  assert.equal(runtime.clipEls.size, 0); assert.equal(runtime.clipGain.size, 0);
});

test("export and original-frame jobs keep their existing player scheduling", () => {
  for (const mode of ["exporting", "rendering", "forceOriginals", "jobHold"]) {
    const clips = [clip("active", "video", "V1", 0), clip("future", "video", "V1", 20)];
    const w = world(clips);
    if (mode === "forceOriginals" || mode === "jobHold") w.runtime[mode] = mode === "jobHold" ? 1 : true;
    else w.state[mode] = true;
    w.state.time = 0.5; w.syncMedia();
    assert.ok(w.runtime.clipEls.has("future"), `${mode} preserves export/job preparation`);
  }
});
