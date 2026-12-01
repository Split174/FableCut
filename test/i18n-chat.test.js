/* i18n.js + ai-chat.js: the interface language pack contract and the side-tab
   chat module. Static HTML carries data-i18n keys; every key must resolve in
   English and (where overridden) in Russian, and the chat module must talk
   the /api/ai-chat contract without touching project state. */
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { ROOT } = require("./helpers");

const I18n = require("../i18n.js");
const AiChat = require("../ai-chat.js");
const HTML = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");

test("every data-i18n key in index.html resolves in English", () => {
  I18n.setLang("en");
  const keys = new Set();
  for (const [, k] of HTML.matchAll(/[\s]data-i18n="([^"]+)"/g)) keys.add(k);
  assert.ok(keys.size > 30, `expected a translated frame, got ${keys.size} keys`);
  for (const k of keys) assert.notEqual(I18n.t(k), k, `no English string for "${k}"`);
  for (const m of HTML.matchAll(/data-i18n-(?:title|ph|aria)="([^"]+)"/g)) assert.notEqual(I18n.t(m[1]), m[1], `no English string for "${m[1]}"`);
});

test("Russian covers the agreed frame; the rest falls back to English", () => {
  const en = Object.keys(I18n.STRINGS.en), ru = new Set(Object.keys(I18n.STRINGS.ru));
  const missing = en.filter((k) => !ru.has(k));
  assert.deepEqual(missing, [], `RU must override every key so far, missing: ${missing.join(", ")}`);
  I18n.setLang("ru");
  assert.equal(I18n.t("settings.title"), "Настройки");
  assert.equal(I18n.t("ai.send"), "Отправить");
  I18n.setLang("xx");   // unknown → English, never a blank button
  assert.equal(I18n.currentLang(), "en");
  assert.equal(I18n.t("settings.title"), "Settings");
});

test("ai-chat renders the queue and posts with context", async () => {
  let posted = null, toast = "";
  const calls = [];
  const els = {};
  for (const id of ["aiMsgs", "aiQueue", "aiQueueCount", "aiInput", "aiSend",
    "aiQuickSilence", "aiQuickCaptions", "aiQuickVertical", "aiQuickSplit", "aiQuickExport"]) {
    els[id] = {
      listeners: {},
      addEventListener(ev, fn) { this.listeners[ev] = fn; },
      ...(id === "aiInput" ? { value: " вырежи тишину " } : { value: "" }),
      ...(id === "aiMsgs" || id === "aiQueue" ? { innerHTML: "" } : {}),
      ...(id === "aiQueueCount" ? { textContent: "" } : {}),
      querySelectorAll() { return []; },
    };
  }
  const items = [{ id: "q1", message: "вырежи тишину", status: "queued", claimedBy: null, result: null, error: null }];
  const fakeFetch = async (url, opts) => {
    calls.push([url, opts && opts.method, opts && opts.body]);
    if (url === "/api/ai-chat" && (!opts || !opts.method)) return { ok: true, json: async () => ({ items }) };
    posted = JSON.parse(opts.body);
    return { ok: true, json: async () => ({ items }) };
  };
  const realFetch = global.fetch;
  global.fetch = fakeFetch;
  try {
    const ctl = AiChat.create({
      els, t: I18n.t, toast: (m) => { toast = m; },
      context: () => ({ lang: "ru", clips: ["c1 V1 0.00s+5.00s video"] }),
      onQuick: (name) => calls.push(["quick", name]),
    });
    ctl.init();
    await els.aiSend.listeners.click();
    assert.equal(posted.message, "вырежи тишину");
    assert.equal(posted.context.lang, "ru");
    assert.ok(calls.some((c) => c[0] === "quick" && c[1] === "silence") === false, "send must not fire quick actions");
    els.aiQuickSplit.listeners.click();
    assert.ok(calls.some((c) => c[0] === "quick" && c[1] === "split"), "quick buttons call onQuick");
    I18n.setLang("ru");
    ctl.render({ items });
    assert.match(els.aiMsgs.innerHTML, /вырежи тишину/);
  } finally {
    global.fetch = realFetch;
    I18n.setLang("en");
  }
});
