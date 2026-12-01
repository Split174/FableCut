/* FableCut AI runner — executes the AI Chat queue with an OpenAI-compatible
   model, no external agent needed. The user types «вырежи тишину» in the side
   tab; POST /api/ai-chat stores it; the runner picks it up, asks the model to
   turn words into fablecut_patch_project ops, applies them with the project's
   own ProjectOps.applyPatch (the same code the MCP server runs), and answers
   the queue — the UI hot-reloads like after any agent edit.

   Config (env, never in the repo): OPENAI_BASE_URL, OPENAI_API_KEY,
   FABLECUT_AI_MODEL (default below). Without a key the runner is idle and
   the queue keeps working for external MCP agents (fablecut_ai_queue).

     createAiRunner({aiQueue, readProject, writeProject, ctx, broadcast,
                     fetchImpl?}) → { tick(), runOnce(id?), status() }

   One request at a time (running flag); tick() claims the oldest queued
   item and settles it done/failed. The model answers with a strict JSON
   object {ops:[…], reply:"…"}; anything else is a failure with the reason.
   Zero dependencies — fetch + JSON only. */
"use strict";
const ProjectOps = require("./project-ops");

const DEFAULT_MODEL = "deepseek/deepseek-v4.1-flash";
const MAX_OPS = 40;
const TIMEOUT_MS = 120_000;

function baseUrl() {
  return (process.env.OPENAI_BASE_URL || "").replace(/\/+$/, "");
}
function apiKey() {
  return process.env.OPENAI_API_KEY || "";
}
function model() {
  return process.env.FABLECUT_AI_MODEL || DEFAULT_MODEL;
}
function configured() {
  return !!(baseUrl() && apiKey());
}

const SYSTEM = `You edit video in FableCut by emitting patch ops. Answer ONLY with a JSON object {"ops":[…],"reply":"…"} — no markdown, no prose outside it.
Each op is one fablecut_patch_project op. The ops you may use:
{"op":"split","at":seconds} · {"op":"rippleDelete","ids":[…]} · {"op":"closeGap","at":seconds}
{"op":"lift"|"extract","from":s,"to":s} (extract closes the gap) · {"op":"insert"|"overwrite","mediaId","at":s,"in"?:s,"duration"?:s}
{"op":"rippleTrim"|"roll","id","side":"in"|"out","delta":s} · {"op":"slip"|"slide","id","delta":s}
{"op":"crossfade","at":s|"ids","duration"?:s}
{"op":"addClip","clip":{mediaId?,kind?,track,start,duration,in?,name?,props?}} (kind video|audio|image|text|shape; track V1.. / A1..; id auto)
{"op":"updateClip","id","set":{start?,in?,duration?,track?,name?,props?}} (props merge key by key; null deletes a key)
{"op":"removeClip","id"} · {"op":"addMedia","media":{src,kind?,name?}} · {"op":"removeMedia","id"}
{"op":"setProject","set":{name?,width?,height?,fps?,markers?,inPoint?,outPoint?}} (markers replace the whole list)
{"op":"addSequence","name"?,"from":"open"|"empty","width"?,"height"?,"fps"?,"open"?:true}
Common asks: "cut the silence/pauses" → extract the quiet ranges (when none are given, leave ops empty and say what to select); "subtitles/captions" → add text clips is NOT word-timed — leave ops empty and tell the user to use the Transcript tab; "vertical 9:16" → addSequence {from:"open",width:720,height:1280,open:true}.
Never invent media ids — use the MEDIA lines. Keep ops ≤ ${MAX_OPS}. "reply" is one short sentence for the chat (same language as the user). Empty ops [] is fine when nothing can be done safely.`;

function compactText(doc) {
  try {
    return ProjectOps.compactView(doc, {});
  } catch {
    return `${doc.name || ""} ${doc.width}x${doc.height}@${doc.fps} ${(doc.clips || []).length} clips`;
  }
}

/** Pull the JSON object out of a model answer (raw or fenced). Throws on garbage. */
function parseAnswer(text) {
  const raw = String(text || "");
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(raw);
  const cand = (fenced ? fenced[1] : raw).trim();
  const start = cand.indexOf("{"), end = cand.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("the model did not return JSON");
  let obj;
  try { obj = JSON.parse(cand.slice(start, end + 1)); }
  catch { throw new Error("the model returned invalid JSON"); }
  if (!obj || typeof obj !== "object" || !Array.isArray(obj.ops))
    throw new Error("the model must return {ops:[…], reply:\"…\"}");
  if (obj.ops.length > MAX_OPS) throw new Error(`too many ops (${obj.ops.length} > ${MAX_OPS})`);
  return { ops: obj.ops, reply: String(obj.reply || "").slice(0, 2000) };
}

async function chatComplete(messages, { fetchImpl, timeoutMs } = {}) {
  const fetchFn = fetchImpl || fetch;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs || TIMEOUT_MS);
  try {
    const r = await fetchFn(baseUrl() + "/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + apiKey() },
      body: JSON.stringify({ model: model(), messages, temperature: 0.2, max_tokens: 4000 }),
      signal: ctl.signal,
    });
    const body = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(body.error?.message || body.error || ("model API: HTTP " + r.status));
    const text = body.choices && body.choices[0] && body.choices[0].message &&
      body.choices[0].message.content;
    if (!text) throw new Error("the model returned no content");
    return String(text);
  } finally {
    clearTimeout(timer);
  }
}

function createAiRunner({ aiQueue, readProject, writeProject, ctx, broadcast, fetchImpl }) {
  let running = null;

  async function runOnce(id) {
    if (!configured()) throw new Error("AI runner is not configured (OPENAI_BASE_URL / OPENAI_API_KEY)");
    if (running) throw new Error("another request is already running");
    const claim = aiQueue.claim(id, "ai-runner");
    const item = claim.item;
    running = item.id;
    const notify = (action) => { try { broadcast("ai-chat", JSON.stringify({ action, id: item.id })); } catch { } };
    notify("claim");
    try {
      const doc = readProject();
      const user = `Request: ${item.message}\n\nTimeline (compact):\n${compactText(doc)}`;
      const text = await chatComplete(
        [{ role: "system", content: SYSTEM }, { role: "user", content: user }],
        { fetchImpl });
      const { ops, reply } = parseAnswer(text);
      let notes = [];
      if (ops.length) {
        const proj = readProject();
        const readRev = proj.revision || 0;
        const applied = ProjectOps.applyPatch(proj, structuredClone(ops), ctx || {});
        proj.revision = readRev + 1;
        writeProject(proj);
        notes = applied.notes;
        try { broadcast("change"); } catch { }
      }
      const result = (reply || (ops.length ? `Applied ${ops.length} op(s).` : "Nothing to change.")).trim();
      const out = aiQueue.answer(item.id, {
        result: notes.length ? `${result} (${notes.join(" ")})` : result,
      });
      notify("answer");
      return out.item;
    } catch (e) {
      const out = aiQueue.answer(item.id, { error: String(e.message || e) });
      notify("answer");
      return out.item;
    } finally {
      running = null;
    }
  }

  /** Claim and run the oldest queued request. null = nothing to do. */
  async function tick() {
    if (!configured() || running) return null;
    const next = aiQueue.list().find((x) => x.status === "queued");
    if (!next) return null;
    return runOnce(next.id);
  }

  function status() {
    return {
      configured: configured(), model: model(),
      running, baseUrl: baseUrl() ? baseUrl().replace(/^(https?:\/\/[^/]+).*$/, "$1…") : null,
    };
  }

  return { tick, runOnce, status, parseAnswer, SYSTEM };
}

module.exports = { createAiRunner, parseAnswer, SYSTEM, DEFAULT_MODEL, MAX_OPS, configured, model };
