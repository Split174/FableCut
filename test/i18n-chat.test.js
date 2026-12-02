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

test("chat renders separate escaped user and assistant bubbles", () => {
  const msgs = { innerHTML: "", scrollHeight: 100, scrollTop: 0, clientHeight: 100, querySelectorAll: () => [] };
  I18n.setLang("ru");
  const ctl = AiChat.create({ els: { aiMsgs: msgs }, t: I18n.t, toast() {}, onQuick() {} });
  ctl.render({ items: [{ id: "q1", message: "<script>alert(1)</script>", status: "done", result: "<b>готово</b>" }] });
  assert.match(msgs.innerHTML, /class="ai-msg me"/);
  assert.match(msgs.innerHTML, /class="ai-msg"/);
  assert.match(msgs.innerHTML, /&lt;script&gt;/);
  assert.match(msgs.innerHTML, /&lt;b&gt;готово&lt;\/b&gt;/);
  assert.doesNotMatch(msgs.innerHTML, /<script>/);
  ctl.render({ items: [{ id: "q3", message: "субтитры", status: "done", result: "Ошибка", toolErrors: [{ tool: "fablecut_captions", message: "<invalid style>" }] }] });
  assert.match(msgs.innerHTML, /<details class="ai-tool-errors"/);
  assert.match(msgs.innerHTML, /fablecut_captions/);
  assert.match(msgs.innerHTML, /&lt;invalid style&gt;/);
  ctl.render({ items: [{ id: "q2", message: "продолжай", status: "claimed" }], runner: { running: "q2", partial: "<текст>" } });
  assert.match(msgs.innerHTML, /&lt;текст&gt;/, "streaming draft is escaped too");
  I18n.setLang("en");
});

test("switching projects discards stale chat responses and keeps drafts separate", async () => {
  const realFetch = global.fetch;
  let active = "p_aaaa", requests = [];
  const msgs = { innerHTML: "", scrollHeight: 100, scrollTop: 0, clientHeight: 100, querySelectorAll: () => [] };
  const input = { value: "", addEventListener() {} };
  const ctl = AiChat.create({ els: { aiMsgs: msgs, aiInput: input, aiSend: { addEventListener() {} } },
    t: I18n.t, toast() {}, onQuick() {}, projectId: () => active });
  global.fetch = (url, opts) => new Promise((resolve) => requests.push({ url, opts, resolve }));
  const reply = (req, state) => req.resolve({ ok: true, json: async () => state });
  try {
    ctl.start();
    assert.equal(requests[0].opts.headers["X-FableCut-Project"], "p_aaaa");
    reply(requests[0], { projectId: "p_aaaa", items: [{ id: "a", message: "ONLY A", status: "done", result: "A" }] });
    await new Promise((resolve) => setImmediate(resolve));
    input.value = "draft A";
    const stale = ctl.refresh();
    active = "p_bbbb"; ctl.projectChanged();
    assert.equal(input.value, "");
    reply(requests[2], { projectId: "p_bbbb", items: [{ id: "b", message: "ONLY B", status: "done", result: "B" }] });
    await new Promise((resolve) => setImmediate(resolve));
    reply(requests[1], { projectId: "p_aaaa", items: [{ id: "a", message: "ONLY A", status: "done", result: "A" }] });
    await stale;
    assert.match(msgs.innerHTML, /ONLY B/);
    assert.doesNotMatch(msgs.innerHTML, /ONLY A/);
    active = "p_aaaa"; ctl.projectChanged();
    assert.equal(input.value, "draft A");
    reply(requests[3], { projectId: "p_aaaa", items: [] });
  } finally { ctl.stop(); global.fetch = realFetch; }
});

test("a delayed send response cannot replace the new project's chat or draft", async () => {
  const realFetch = global.fetch;
  let active = "p_aaaa", requests = [], changed = 0;
  const msgs = { innerHTML: "", scrollHeight: 100, scrollTop: 0, clientHeight: 100, querySelectorAll: () => [] };
  const input = { value: "A request", listeners: {}, addEventListener(type, cb) { this.listeners[type] = cb; } };
  const send = { listeners: {}, addEventListener(type, cb) { this.listeners[type] = cb; } };
  const ctl = AiChat.create({ els: { aiMsgs: msgs, aiInput: input, aiSend: send }, t: I18n.t, toast() {}, onQuick() {},
    projectId: () => active, onProjectMismatch: () => { changed++; } });
  global.fetch = (url, opts) => new Promise((resolve) => requests.push({ url, opts, resolve }));
  const reply = (req, state) => req.resolve({ ok: true, json: async () => state });
  try {
    ctl.init();
    const pending = send.listeners.click();
    assert.equal(requests[0].opts.headers["X-FableCut-Project"], "p_aaaa");
    active = "p_bbbb"; ctl.projectChanged(); input.value = "B draft";
    reply(requests[0], { projectId: "p_aaaa", items: [{ id: "a", message: "ONLY A", status: "done", result: "A" }] });
    await pending;
    assert.doesNotMatch(msgs.innerHTML, /ONLY A/);
    assert.equal(input.value, "B draft");
    assert.equal(changed, 0);
  } finally { ctl.stop(); global.fetch = realFetch; }
});

test("a stale-project send is refused and preserves the message", async () => {
  const realFetch = global.fetch;
  let mismatch = 0, message = "";
  const input = { value: "keep me", addEventListener() {} };
  const send = { listeners: {}, addEventListener(type, cb) { this.listeners[type] = cb; } };
  const ctl = AiChat.create({ els: { aiMsgs: { innerHTML: "", querySelectorAll: () => [] }, aiInput: input, aiSend: send },
    t: I18n.t, toast: (s) => { message = s; }, onQuick() {}, projectId: () => "p_aaaa", onProjectMismatch: () => { mismatch++; } });
  global.fetch = async () => ({ ok: false, status: 409, json: async () => ({ error: "Project changed" }) });
  try {
    ctl.init(); await send.listeners.click();
    assert.equal(mismatch, 1);
    assert.match(message, /project changed/i);
    assert.equal(input.value, "keep me");
  } finally { ctl.stop(); global.fetch = realFetch; }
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
