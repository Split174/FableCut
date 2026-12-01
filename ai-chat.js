/* FableCut AI chat — a side tab where the user asks for an edit in words and a
   connected agent performs it. Zero dependencies, plain script (global
   `FableCutAiChat`), like every other shared module.

   Two paths, deliberately split:

   1. AGENT QUEUE (needs an agent). The message + a compact timeline context go
      to POST /api/ai-chat. Any MCP client (Pi, Claude Code, a plugin) claims
      the request via the fablecut_ai_queue tool and posts the result back;
      the tab polls GET /api/ai-chat and renders answers. This is how «монтаж
      с помощью ИИ» works: the agent drives the real edit ops, the UI reloads.
   2. QUICK ACTIONS (no agent). Buttons that call the editor's own functions
      directly: silence cutting, captions, a vertical reframe copy, split,
      export. They always work, queue or no queue.

   Wiring (in app.js): els gains aiPage/aiMsgs/aiQueue/aiQueueCount/aiInput/
   aiSend/aiQuick*; setSideTab() knows "ai"; boot calls FableCutAiChat.init().
   The module never touches project state except through the callbacks the
   editor passes to init(). */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.FableCutAiChat = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  const POLL_MS = 3000;

  function esc(s) {
    return String(s ?? "")
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }

  function create(deps) {
    const { els, t, toast, onQuick } = deps;
    let timer = null, lastSig = "";

    async function api(path, body) {
      const r = await fetch(path, body === undefined ? {} : {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || ("HTTP " + r.status));
      return j;
    }

    function render(state) {
      const msgs = els.aiMsgs, q = els.aiQueue;
      if (!msgs || !q) return;
      if (els.aiRunner) {
        const r = state.runner;
        els.aiRunner.textContent = r && r.configured
          ? `${t("ai.runner.on")}${r.model ? " · " + r.model : ""}${r.running ? " · " + (r.progress || "…") : ""}`
          : t("ai.runner.off");
      }
      const items = Array.isArray(state.items) ? state.items : [];
      const sig = JSON.stringify(items.map((x) => [x.id, x.status, x.result || x.error || "", x.claimedBy || ""]));
      if (sig === lastSig) return;
      lastSig = sig;
      msgs.innerHTML = items.slice(-20).map((x) => {
        const st = x.status === "done" ? `<div class="ai-meta">${esc(t("ai.done"))}${x.claimedBy ? " · " + esc(x.claimedBy) : ""}</div>`
          : x.status === "failed" ? `<div class="ai-meta">${esc(t("ai.failed"))}: ${esc(x.error || "")}</div>`
          : x.status === "claimed" ? `<div class="ai-meta">${esc(t("ai.claimed"))} ${esc(x.claimedBy || "…")}</div>`
          : `<div class="ai-meta">${esc(t("ai.waiting"))}</div>`;
        const body = x.status === "done" && x.result ? `<div>${esc(x.result)}</div>` : "";
        return `<div class="ai-msg">${esc(x.message)}${body}${st}</div>`;
      }).join("");
      const pend = items.filter((x) => x.status === "queued" || x.status === "claimed");
      els.aiQueueCount.textContent = pend.length ? `(${pend.length})` : "";
      q.innerHTML = pend.length ? pend.map((x) =>
        `<li><span class="q-text">${esc(x.message)}</span>` +
        `<span class="q-st">${esc(x.status === "claimed" ? (t("ai.claimed") + " " + (x.claimedBy || "…")) : t("ai.waiting"))}</span>` +
        (x.status === "queued" ? `<button type="button" class="btn tiny q-cancel" data-cancel="${esc(x.id)}">${esc(t("ai.cancel"))}</button>` : "") +
        `</li>`).join("")
        : `<li><span class="q-text dim">${esc(t("ai.empty"))}</span></li>`;
      for (const b of q.querySelectorAll("[data-cancel]"))
        b.addEventListener("click", () => cancel(b.dataset.cancel));
    }

    async function refresh() {
      try { render(await api("/api/ai-chat")); }
      catch { /* offline: the queue keeps its last paint */ }
    }

    async function send() {
      const text = (els.aiInput.value || "").trim();
      if (!text) { toast(t("ai.toast.empty")); return; }
      try {
        const ctx = deps.context ? deps.context() : null;
        render(await api("/api/ai-chat", { message: text, context: ctx }));
        els.aiInput.value = "";
        toast(t("ai.toast.sent"));
      } catch (e) { toast(t("ai.toast.offline")); }
    }

    async function cancel(id) {
      try { render(await api("/api/ai-chat/cancel", { id })); }
      catch { /* already claimed or offline */ }
    }

    function start() {
      if (timer) return;
      refresh();
      timer = setInterval(refresh, POLL_MS);
    }
    function stop() {
      if (timer) { clearInterval(timer); timer = null; }
    }

    function init() {
      els.aiSend.addEventListener("click", send);
      els.aiInput.addEventListener("keydown", (e) => {
        if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); }
        e.stopPropagation();
      });
      for (const [id, name] of [["aiQuickSilence", "silence"], ["aiQuickCaptions", "captions"],
        ["aiQuickVertical", "vertical"], ["aiQuickSplit", "split"], ["aiQuickExport", "export"]])
        els[id] && els[id].addEventListener("click", () => onQuick(name));
    }

    return { init, start, stop, refresh, render };
  }

  return { create, POLL_MS };
});
