/* AI side-tab conversation. Messages are sent through the agent queue, but
   shown as user and assistant bubbles. The editor owns project state; this
   module receives only the callbacks it needs for quick actions and context. */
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
    let timer = null, lastSig = "", sequence = 0, sending = false, shownProject = null;
    const drafts = new Map();
    const currentProject = () => (deps.projectId && deps.projectId()) || shownProject || null;

    async function api(path, body, projectId = currentProject()) {
      const headers = {};
      if (projectId) headers["X-FableCut-Project"] = projectId;
      if (body !== undefined) headers["Content-Type"] = "application/json";
      const r = await fetch(path, { ...(body === undefined ? {} : { method: "POST", body: JSON.stringify(body) }), headers });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) {
        if (r.status === 409 && deps.onProjectMismatch) deps.onProjectMismatch();
        throw Object.assign(new Error(j.error || ("HTTP " + r.status)), { status: r.status });
      }
      return j;
    }

    function render(state) {
      const msgs = els.aiMsgs;
      if (!msgs) return;
      if (els.aiRunner) {
        const r = state.runner;
        els.aiRunner.textContent = r && r.configured
          ? `${t("ai.runner.on")}${r.model ? " · " + r.model : ""}${r.running ? " · " + (r.progress || "…") : ""}`
          : t("ai.runner.off");
      }
      const items = Array.isArray(state.items) ? state.items : [];
      const sig = JSON.stringify([items.map((x) => [x.id, x.message, x.status, x.result, x.error, x.toolErrors, x.claimedBy]), state.runner?.running, state.runner?.partial, t("ai.you"), t("ai.waiting")]);
      if (sig === lastSig) return;
      lastSig = sig;
      const atBottom = msgs.scrollHeight - msgs.scrollTop - msgs.clientHeight < 60;
      const opened = new Set([...msgs.querySelectorAll("details.ai-tool-errors[open]")].map((el) => el.dataset.messageId));
      msgs.innerHTML = items.length ? items.map((x) => {
        const cancel = x.status === "queued" ? `<div class="ai-meta"><button type="button" class="btn tiny" data-cancel="${esc(x.id)}">${esc(t("ai.cancel"))}</button></div>` : "";
        const user = `<div class="ai-msg me"><div class="ai-author">${esc(t("ai.you"))}</div>${esc(x.message)}${cancel}</div>`;
        const assistant = esc(!x.claimedBy || x.claimedBy === "pi" ? "Pi" : x.claimedBy);
        const failures = Array.isArray(x.toolErrors) ? x.toolErrors.filter((e) => e && typeof e.message === "string") : [];
        const details = failures.length ? `<details class="ai-tool-errors" data-message-id="${esc(x.id)}"${opened.has(String(x.id)) ? " open" : ""}><summary>${esc(t("ai.tool.errors"))}</summary>` +
          failures.map((e) => `<div class="ai-tool-error"><b>${esc(e.tool || "tool")}</b>\n${esc(e.message)}</div>`).join("") + `</details>` : "";
        let answer = "";
        if (x.status === "done") answer = `<div class="ai-msg"><div class="ai-author">${assistant}</div>${esc(x.result || "")}${details}</div>`;
        else if (x.status === "failed") answer = `<div class="ai-msg error"><div class="ai-author">${assistant} · ${esc(t("ai.failed"))}</div>${esc(x.error || "")}${details}</div>`;
        else {
          const draft = state.runner?.running === x.id ? state.runner.partial : "";
          answer = `<div class="ai-msg"><div class="ai-author">${assistant}</div>${draft ? esc(draft) : `<span class="dim">${esc(x.status === "claimed" ? t("ai.thinking") : t("ai.waiting"))}</span>`}</div>`;
        }
        return user + answer;
      }).join("") : `<div class="ai-welcome">${esc(t("ai.lede"))}</div>`;
      for (const b of msgs.querySelectorAll("[data-cancel]"))
        b.addEventListener("click", () => cancel(b.dataset.cancel));
      if (atBottom) msgs.scrollTop = msgs.scrollHeight;
    }

    async function refresh() {
      const current = ++sequence;
      try {
        const state = await api("/api/ai-chat");
        const active = deps.projectId && deps.projectId();
        if (current === sequence && (!active || !state.projectId || state.projectId === active)) {
          shownProject = state.projectId || active || shownProject;
          render(state);
        }
      } catch { /* offline or a stale tab: keep the current project's paint */ }
    }

    async function send() {
      if (sending) return;
      const text = (els.aiInput.value || "").trim();
      if (!text) { toast(t("ai.toast.empty")); return; }
      sending = true; els.aiSend.disabled = true;
      const projectId = currentProject();
      try {
        const ctx = deps.context ? deps.context() : null;
        const state = await api("/api/ai-chat", { message: text, context: ctx }, projectId);
        if (projectId && currentProject() !== projectId) return;
        ++sequence;
        shownProject = state.projectId || projectId || shownProject;
        render(state);
        if ((els.aiInput.value || "").trim() === text) els.aiInput.value = "";
        els.aiMsgs.scrollTop = els.aiMsgs.scrollHeight;
        refresh(); // a fast agent may already have answered
      } catch (e) { toast(t(e.status === 409 ? "ai.project.changed" : "ai.toast.offline")); }
      finally { sending = false; els.aiSend.disabled = false; }
    }

    async function cancel(id) {
      try { await api("/api/ai-chat/cancel", { id }); await refresh(); }
      catch { await refresh(); } // already claimed or offline
    }

    function projectChanged() {
      if (shownProject && els.aiInput) drafts.set(shownProject, els.aiInput.value || "");
      ++sequence; lastSig = ""; shownProject = (deps.projectId && deps.projectId()) || null;
      if (els.aiInput) els.aiInput.value = drafts.get(shownProject) || "";
      if (els.aiMsgs) els.aiMsgs.innerHTML = "";
      if (els.aiRunner) els.aiRunner.textContent = "";
      if (timer) refresh();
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

    return { init, start, stop, refresh, render, projectChanged };
  }

  return { create, POLL_MS };
});
