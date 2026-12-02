/* JSONL RPC transport for a long-lived Pi subprocess. Does not select a
   provider or expose tools; those are configured by the caller. */
"use strict";
const { spawn } = require("node:child_process");
const { StringDecoder } = require("node:string_decoder");

function createPiRpc({ command = "pi", args = [], cwd, env = process.env, onEvent = () => {}, spawnImpl = spawn } = {}) {
  let child = null, buffer = "", nextId = 0, active = null, closed = false;
  const pending = new Map();
  let decoder = new StringDecoder("utf8");

  function fail(err) {
    for (const p of pending.values()) { clearTimeout(p.timer); p.reject(err); }
    pending.clear();
    if (active) { clearTimeout(active.timer); active.reject(err); active = null; }
  }
  function record(line) {
    let event;
    try { event = JSON.parse(line); } catch { fail(new Error("Pi emitted invalid JSON")); child?.kill(); return; }
    if (event.type === "response" && event.id && pending.has(event.id)) {
      const p = pending.get(event.id); pending.delete(event.id); clearTimeout(p.timer);
      if (event.success) p.resolve(event.data); else p.reject(new Error(event.error || "Pi rejected command"));
      return;
    }
    try { onEvent(event); } catch { /* observers must not break the protocol */ }
    if (!active) return;
    if (event.type === "message_end" && event.message?.role === "assistant") {
      const m = event.message;
      if (m.stopReason === "error" || m.stopReason === "aborted") active.error = m.errorMessage || m.stopReason;
      else {
        active.error = null; // a successful retry supersedes an earlier provider error
        const parts = Array.isArray(m.content) ? m.content.filter((c) => c.type === "text").map((c) => c.text || "") : [];
        if (parts.length) active.text = parts.join("\n");
      }
    }
    if (event.type === "agent_settled") {
      const run = active; active = null; run.settled = true; clearTimeout(run.timer);
      if (event.aborted || run.error) run.reject(new Error(run.error || "Pi request aborted"));
      else run.resolve(run.text);
    }
  }
  function start() {
    if (closed) throw new Error("Pi RPC is closed");
    if (child) return;
    decoder = new StringDecoder("utf8"); buffer = "";
    child = spawnImpl(command, ["--mode", "rpc", ...args], { cwd, env, stdio: ["pipe", "pipe", "pipe"] });
    const proc = child;
    proc.stdout.on("data", (chunk) => {
      if (child !== proc) return;
      buffer += decoder.write(chunk);
      let i;
      while ((i = buffer.indexOf("\n")) !== -1) {
        const line = buffer.slice(0, i).replace(/\r$/, ""); buffer = buffer.slice(i + 1);
        if (line) record(line);
      }
    });
    // stderr may contain credentials or prompts; consume but never expose it.
    proc.stderr.resume();
    proc.on("error", (e) => { if (child === proc) { child = null; fail(e); } });
    proc.on("exit", (code, signal) => {
      if (child !== proc) return;
      child = null; buffer = "";
      fail(new Error(`Pi exited (${signal || code})`));
    });
    proc.stdin.on("error", (e) => { if (child === proc) fail(e); });
  }
  function request(type, payload = {}, timeout = 30000) {
    start();
    const id = String(++nextId);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { pending.delete(id); reject(new Error(`Pi ${type} timed out`)); }, timeout);
      pending.set(id, { resolve, reject, timer });
      child.stdin.write(JSON.stringify({ id, type, ...payload }) + "\n");
    });
  }
  async function prompt(message, timeout = 30 * 60 * 1000) {
    if (active) throw new Error("Pi is already processing a message");
    start();
    let run;
    const finished = new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (active === run) { active = null; reject(new Error("Pi request timed out")); child?.kill(); }
      }, timeout);
      active = run = { resolve, reject, timer, text: "", error: null, settled: false };
    });
    // Attach rejection handler immediately: a fast child exit may precede the response.
    finished.catch(() => {});
    try {
      const response = await request("prompt", { message });
      if (response?.disposition === "handled") {
        if (active === run) { active = null; clearTimeout(run.timer); }
        return "";
      }
      return await finished;
    } catch (e) {
      if (active === run) { active = null; clearTimeout(run.timer); }
      // If Pi already emitted agent_settled, it is idle; keep the process alive
      // so an in-flight abort command can receive its response. Otherwise the
      // prompt's state is uncertain and the next turn must resume a new process.
      if (!run.settled) { const proc = child; child = null; proc?.kill(); }
      throw e;
    }
  }
  function close() {
    closed = true;
    const proc = child; child = null;
    fail(new Error("Pi RPC closed"));
    if (proc) { proc.stdin.end(); proc.kill(); }
  }
  return { request, prompt, close };
}
module.exports = { createPiRpc };
