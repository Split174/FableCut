/* Browser-local transcription preferences: the real app functions run with
   a stubbed localStorage to preserve explicit choices and auto-detection. */
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { SRC } = require("./timeline-sandbox");
const T = require("../transcribe");
const C = require("../captions");
const a = SRC.indexOf("function transcribeSettings()"), b = SRC.indexOf("/** The transcript of a file", a);
assert.ok(a >= 0 && b > a);
function rig(initial) {
  let value = initial === undefined ? null : initial;
  const localStorage = { getItem: () => value, setItem: (key, v) => { value = v; } };
  const fns = new Function("FableCutTranscribe", "FableCutCaptions", "localStorage", "TRANSCRIBE_KEY",
    `${SRC.slice(a, b)}; return { transcribeSettings, saveTranscribeSettings };`)(T, C, localStorage, "fablecut-transcribe");
  return { ...fns, read: () => value && JSON.parse(value) };
}

test("new and partial browser preferences default to Small and Russian", () => {
  for (const raw of [undefined, "{}", JSON.stringify({ captionStyle: "pop" }), "broken json"]) {
    const { transcribeSettings } = rig(raw);
    const settings = transcribeSettings();
    assert.equal(settings.model, "small"); assert.equal(settings.language, "ru");
  }
});

test("explicit Base / auto and other languages remain selectable and persist", () => {
  const ui = rig(JSON.stringify({ model: "base", language: null }));
  assert.deepEqual(ui.transcribeSettings(), { model: "base", language: null, captionStyle: null });
  ui.saveTranscribeSettings({ language: "en" });
  assert.equal(ui.read().model, "base"); assert.equal(ui.read().language, "en");
  ui.saveTranscribeSettings({ language: null });
  assert.equal(ui.transcribeSettings().language, null);
});
