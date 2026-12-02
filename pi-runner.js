/* Pi-backed chat worker. Pi owns the conversation and calls FableCut over
   MCP; this process only owns the queue and the JSONL RPC connection. */
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { createPiRpc } = require("./pi-rpc");

const DEFAULT_MODEL = "deepseek/deepseek-v4.1-flash";
const INSTRUCTIONS = `You are FableCut's video editing assistant. Reply in the user's language. Use the FableCut MCP tools to inspect and edit the currently open project. For transcription call fablecut_transcribe; for captions call fablecut_captions (use style \"pop\" for Word pop). When a tool fails, explain its actual error to the user and, if safe, correct the call and retry; never pretend the error message is unavailable. When chatting from the editor, omit the where parameter so the open editor tab handles the job; do not request headless unless the user specifically asks. The user may be on another computer: never tell them to open localhost on the server; ask them to reload the editor URL they are already using instead. Do not claim an action succeeded unless a tool confirms it. Ask a question if the requested edit is ambiguous. Use existing tools instead of editing files directly. The user can undo edits.`;

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); }
  catch (e) { if (e.code === "ENOENT") return {}; throw new Error(`Cannot read Pi configuration ${path.basename(file)}: ${e.message}`); }
}
function writeJson(file, data) {
  const tmp = file + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + "\n", { mode: 0o600 });
  fs.renameSync(tmp, file);
}
/** Merge only FableCut-managed entries; preserve all other user configuration. */
function preparePiConfig({ dir, appDir, baseUrl, model }) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const mcpFile = path.join(dir, "mcp.json"), mcp = readJson(mcpFile);
  mcp.mcpServers ||= {};
  mcp.mcpServers.fablecut = {
    command: process.execPath, args: [path.join(appDir, "mcp-server.js")],
    exposure: "direct", timeout: 2000,
    toolExposure: { fablecut_ai_queue: "hidden" },
    description: "FableCut video editor and timeline tools, including transcription and captions.",
  };
  writeJson(mcpFile, mcp);
  if (baseUrl) {
    const modelFile = path.join(dir, "models.json"), config = readJson(modelFile);
    config.providers ||= {};
    config.providers["fablecut-openai"] = {
      baseUrl, api: "openai-completions", apiKey: "$OPENAI_API_KEY",
      models: [{ id: model, name: model, reasoning: false, input: ["text"], contextWindow: 64000, maxTokens: 4096 }],
    };
    writeJson(modelFile, config);
  }
}

function redactToolText(text, env) {
  let message = String(text);
  // Tool errors can contain credentials. Redact known secret environment values
  // before they are stored in the user's chat; do not record tool arguments.
  const secrets = Object.entries(env).filter(([k, v]) => /API_KEY|TOKEN|PASSWORD|SECRET|CREDENTIAL/i.test(k) && typeof v === "string" && v.length >= 6)
    .map(([, v]) => v).sort((a, b) => b.length - a.length);
  for (const secret of secrets) message = message.split(secret).join("[redacted]");
  return message.replace(/\bBearer\s+\S+/gi, "Bearer [redacted]")
    .replace(/([?&](?:access_token|api_key|token|password)=)[^&\s]+/gi, "$1[redacted]")
    .replace(/(https?:\/\/)[^\s/@]+@/gi, "$1[redacted]@");
}
function toolFailure(event, env) {
  const blocks = Array.isArray(event.result?.content) ? event.result.content : [];
  const message = blocks.filter((b) => b && b.type === "text" && typeof b.text === "string").map((b) => b.text).join("\n") || "Tool failed without an error message.";
  return { tool: redactToolText(event.toolName || "tool", env).slice(0, 120), message: redactToolText(message, env).slice(0, 1500) };
}

function createPiRunner({ aiQueue, queueForProject, activeProject, dataDir, appDir, broadcast, port, rpcFactory = createPiRpc, env = process.env }) {
  const dir = env.FABLECUT_PI_DIR || path.join(dataDir, "pi");
  const provider = env.FABLECUT_PI_PROVIDER || "fablecut-openai";
  const model = env.FABLECUT_PI_MODEL || env.FABLECUT_AI_MODEL || DEFAULT_MODEL;
  let rpc = null, rpcProject = null, draining = null, running = null, runningProject = null, progress = null, partial = "", streamTimer = null, toolErrors = [];
  const currentProject = () => activeProject ? activeProject() : "p_test0000";
  const queueFor = (id) => queueForProject ? queueForProject(id) : aiQueue;
  const configured = () => !!(env.FABLECUT_PI_PROVIDER || (env.OPENAI_BASE_URL && env.OPENAI_API_KEY));
  function notify(action, id) { broadcast("ai-chat", JSON.stringify({ action, id, projectId: runningProject })); }
  function getRpc(projectId) {
    if (!/^p_[a-z0-9]{4,24}$/.test(projectId)) throw new Error("invalid project id");
    if (rpc && rpcProject === projectId) return rpc;
    if (rpc) { rpc.close(); rpc = null; rpcProject = null; }
    preparePiConfig({ dir, appDir, baseUrl: env.OPENAI_BASE_URL, model });
    const sessionDir = path.join(dir, "chats", projectId, "sessions"); fs.mkdirSync(sessionDir, { recursive: true, mode: 0o700 });
    const childEnv = { ...env, PI_CODING_AGENT_DIR: dir, FABLECUT_DATA_DIR: dataDir, FABLECUT_PORT: String(port), PI_OFFLINE: "1" };
    // These are injected by an enclosing Pi session, not configuration for this child.
    for (const k of ["PI_SESSION_FILE", "PI_SESSION_ID", "PI_PROVIDER", "PI_MODEL", "PI_CODING_AGENT"]) delete childEnv[k];
    if (activeProject) childEnv.FABLECUT_EXPECTED_PROJECT = projectId;
    else delete childEnv.FABLECUT_EXPECTED_PROJECT;
    rpc = rpcFactory({ command: env.FABLECUT_PI_COMMAND || "pi", cwd: dataDir, env: childEnv,
      args: ["--continue", "--session-dir", sessionDir, "--no-builtin-tools", "--no-context-files", "--provider", provider,
        "--model", model, "--append-system-prompt", INSTRUCTIONS],
      onEvent(e) {
        if (!running) return;
        if (e.type === "message_update" && e.assistantMessageEvent) {
          const update = e.assistantMessageEvent;
          if (update.type === "text_start") partial = "";
          else if (update.type === "text_delta") partial = (partial + String(update.delta || "")).slice(0, 8000);
          else return;
          // Avoid one fetch per token in every open browser tab.
          if (!streamTimer) streamTimer = setTimeout(() => {
            streamTimer = null;
            if (running) notify("progress", running);
          }, 250);
        } else if (e.type === "tool_execution_start") {
          progress = `Инструмент: ${redactToolText(e.toolName || "MCP", env).slice(0, 100)}`;
          notify("progress", running);
        } else if (e.type === "tool_execution_end") {
          if (e.isError) {
            toolErrors.push(toolFailure(e, env));
            if (toolErrors.length > 5) toolErrors.shift();
          }
          progress = e.isError ? "Инструмент вернул ошибку" : "Инструмент выполнен";
          // MCP writes project.json in a separate process. Notify the editor now,
          // rather than waiting only for fs.watch (not reliable on all volumes).
          broadcast("change");
          notify("progress", running);
        }
      },
    });
    rpcProject = projectId;
    return rpc;
  }
  async function runOnce(item, projectId) {
    const queue = queueFor(projectId);
    queue.claim(item.id, "pi"); running = item.id; runningProject = projectId; partial = ""; toolErrors = []; progress = "Pi обрабатывает запрос"; notify("claim", item.id);
    try {
      const c = item.context || {};
      const selection = Array.isArray(c.selectedClipIds) ? c.selectedClipIds.filter((x) => typeof x === "string").slice(0, 100) : [];
      const editorContext = JSON.stringify({ playhead: Number.isFinite(c.playhead) ? c.playhead : null, selectedClipIds: selection });
      if (currentProject() !== projectId) throw new Error("Project changed before the request started; open the original project and retry.");
      const answer = await getRpc(projectId).prompt(`${item.message}\n\n[Editor context: ${editorContext}]`);
      queue.answer(item.id, { result: answer || "Готово.", toolErrors });
    } catch (e) {
      const message = redactToolText(e.message || e, env);
      queue.answer(item.id, { error: message.slice(0, 1000), toolErrors });
    } finally {
      if (streamTimer) { clearTimeout(streamTimer); streamTimer = null; }
      progress = null; partial = ""; notify("answer", item.id); running = null; runningProject = null;
    }
  }
  function drain() {
    if (!configured()) return Promise.resolve();
    if (draining) return draining;
    draining = (async () => {
      for (;;) {
        const id = currentProject();
        if (!id) break; // no project has been registered yet
        const item = queueFor(id).list().find((x) => x.status === "queued");
        if (!item) break;
        await runOnce(item, id);
      }
    })().finally(() => { draining = null; });
    return draining;
  }
  function status(projectId) {
    const visible = !projectId || projectId === runningProject;
    return { configured: configured(), model, running: visible ? running : null, progress: visible ? progress : null,
      partial: visible ? partial : "", engine: "pi", projectId: visible ? runningProject : null };
  }
  function forgetProject(id) { if (!running && rpcProject === id) { rpc?.close(); rpc = null; rpcProject = null; } }
  function close() { if (streamTimer) clearTimeout(streamTimer); streamTimer = null; rpc?.close(); rpc = null; rpcProject = null; }
  return { drain, status, forgetProject, close };
}
module.exports = { createPiRunner, preparePiConfig, toolFailure, DEFAULT_MODEL };
