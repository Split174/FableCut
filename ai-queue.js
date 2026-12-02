/* AI agent queue — where the side-tab chat's requests wait until an agent
   picks them up. One JSON file under the data dir (analysis/ai-queue.json):
   [{id, message, context, status, claimedBy, result, error, created, updated}].
   Status flow: queued → claimed → done | failed. The editor polls
   GET /api/ai-chat; agents claim and answer through the fablecut_ai_queue
   MCP tool (which calls the same functions over HTTP).

     createAiQueue({file, ttlMs?, maxItems?}) → {
       list(), push(message, context), claim(id, by), answer(id, result|{error}),
       cancel(id), prune()
     }
   The legacy defaults retain 100 items for seven days; zero disables either
   limit for persistent per-project conversations.
   Zero dependencies. */
"use strict";
const fs = require("fs");
const path = require("path");

const MAX_ITEMS = 100;
const MAX_MESSAGE = 4000;
const TTL_MS = 7 * 24 * 3600 * 1000;

const uid = () => Math.random().toString(36).slice(2, 10);

function cleanToolErrors(errors) {
  return Array.isArray(errors) ? errors.slice(-5).filter((e) => e && typeof e === "object" && typeof e.message === "string")
    .map((e) => ({ tool: String(e.tool || "tool").slice(0, 120), message: e.message.slice(0, 1500) })) : [];
}
function clean(x) {
  return {
    id: String(x.id || uid()),
    message: String(x.message || "").slice(0, MAX_MESSAGE),
    context: x.context && typeof x.context === "object" ? x.context : null,
    status: x.status === "claimed" ? "claimed" : x.status === "done" ? "done"
      : x.status === "failed" ? "failed" : "queued",
    claimedBy: x.claimedBy ? String(x.claimedBy).slice(0, 120) : null,
    result: x.result != null ? String(x.result).slice(0, 8000) : null,
    error: x.error != null ? String(x.error).slice(0, 1000) : null,
    toolErrors: cleanToolErrors(x.toolErrors),
    created: Number(x.created) || Date.now(),
    updated: Number(x.updated) || Date.now(),
  };
}

function createAiQueue({ file, ttlMs = TTL_MS, maxItems = MAX_ITEMS }) {
  function read() {
    let list = [];
    try { list = JSON.parse(fs.readFileSync(file, "utf8")); } catch { return []; }
    if (!Array.isArray(list)) return [];
    return list.map(clean);
  }
  function write(list) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = file + ".tmp-" + process.pid;
    fs.writeFileSync(tmp, JSON.stringify(maxItems > 0 ? list.slice(-maxItems) : list, null, 1));
    fs.renameSync(tmp, file);
  }
  return {
    list() {
      const now = Date.now();
      const list = read().filter((x) => ttlMs <= 0 || now - x.created < ttlMs);
      return list;
    },
    push(message, context) {
      const msg = String(message || "").trim().slice(0, MAX_MESSAGE);
      if (!msg) throw Object.assign(new Error("message must be a non-empty string"), { code: 400 });
      const list = this.list();
      const item = clean({ message: msg, context, created: Date.now(), updated: Date.now() });
      list.push(item);
      write(list);
      return { item, items: list };
    },
    claim(id, by) {
      const list = this.list();
      const it = list.find((x) => x.id === String(id));
      if (!it) throw Object.assign(new Error("no such request: " + id), { code: 404 });
      if (it.status !== "queued") throw Object.assign(new Error("already " + it.status), { code: 409 });
      it.status = "claimed";
      it.claimedBy = String(by || "agent").slice(0, 120);
      it.updated = Date.now();
      write(list);
      return { item: it, items: list };
    },
    answer(id, { result, error, toolErrors } = {}) {
      const list = this.list();
      const it = list.find((x) => x.id === String(id));
      if (!it) throw Object.assign(new Error("no such request: " + id), { code: 404 });
      if (it.status !== "claimed" && it.status !== "queued")
        throw Object.assign(new Error("already " + it.status), { code: 409 });
      if (error != null) { it.status = "failed"; it.error = String(error).slice(0, 1000); it.result = null; }
      else { it.status = "done"; it.result = String(result ?? "").slice(0, 8000); it.error = null; }
      it.toolErrors = cleanToolErrors(toolErrors);
      it.updated = Date.now();
      write(list);
      return { item: it, items: list };
    },
    cancel(id) {
      const list = this.list();
      const it = list.find((x) => x.id === String(id));
      if (!it) throw Object.assign(new Error("no such request: " + id), { code: 404 });
      if (it.status !== "queued") throw Object.assign(new Error("already " + it.status), { code: 409 });
      write(list.filter((x) => x.id !== it.id));
      return { items: this.list() };
    },
    /** A server restart cannot resume an in-flight Pi turn safely. */
    failInterrupted(by) {
      const list = this.list();
      let changed = 0;
      for (const it of list) {
        if (it.status !== "claimed" || it.claimedBy !== by) continue;
        it.status = "failed";
        it.error = "Server restarted while the agent was working. Check the timeline before retrying.";
        it.updated = Date.now(); changed++;
      }
      if (changed) write(list);
      return changed;
    },
    prune() {
      const list = this.list();
      write(list);
      return list;
    },
  };
}

module.exports = { createAiQueue, MAX_ITEMS, MAX_MESSAGE };
