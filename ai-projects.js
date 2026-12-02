/* Per-project AI chat queues. Old shared queue/session files are intentionally
   left untouched: their messages cannot safely be attributed to one project. */
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { createAiQueue } = require("./ai-queue");

function createProjectChats({ dir }) {
  const root = path.join(dir, "chats");
  function folder(id) {
    if (typeof id !== "string" || !/^p_[a-z0-9]{4,24}$/.test(id)) throw new Error("invalid project id");
    return path.join(root, id);
  }
  // Project conversations persist until the project is deleted; the shared
  // legacy queue's seven-day/100-item retention is not suitable for chats.
  function queue(id) { return createAiQueue({ file: path.join(folder(id), "queue.json"), ttlMs: 0, maxItems: 0 }); }
  function failInterrupted() {
    let entries = [];
    try { entries = fs.readdirSync(root, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      if (!entry.isDirectory() || !/^p_[a-z0-9]{4,24}$/.test(entry.name)) continue;
      queue(entry.name).failInterrupted("pi");
    }
  }
  function remove(id) { fs.rmSync(folder(id), { recursive: true, force: true }); }
  return { queue, remove, failInterrupted };
}
module.exports = { createProjectChats };
