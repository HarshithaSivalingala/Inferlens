// OpenAI-compatible streaming client that timestamps every token.
// Requests go straight from the browser to the endpoint the user configured;
// URLs starting with demo:// are answered by a simulated server (used by the tests).

import { demoFetch, isDemoUrl } from "./demo-server.js";

/** @typedef {{ baseUrl: string, apiKey?: string, model?: string }} Connection */

// Request quirks learned per endpoint (and per model for output caps), so each
// fix costs one failed request at most.
const quirks = new Map();
function quirksFor(url) {
  if (!quirks.has(url)) quirks.set(url, { noUsage: false, maxCompletionTokens: false, noTemperature: false, outputCap: {} });
  return quirks.get(url);
}

const MAX_WAITS = 4;
const MAX_WAIT_MS = 65_000; // per-minute limits always reset within a minute
const MAX_TOTAL_WAIT_MS = 120_000;

const doFetch = (url, init) => (isDemoUrl(url) ? demoFetch(url, init) : fetch(url, init));
const trimSlash = (url) => url.replace(/\/+$/, "");

function headers(conn) {
  const h = { "Content-Type": "application/json" };
  if (conn.apiKey) h.Authorization = "Bearer " + conn.apiKey;
  if (/openrouter\.ai/.test(conn.baseUrl)) {
    const origin = typeof location !== "undefined" && location.origin !== "null" ? location.origin : "https://inferlens.local";
    h["HTTP-Referer"] = origin;
    h["X-Title"] = "InferLens";
  }
  return h;
}

function networkError(conn, err) {
  if (err?.name === "AbortError") return "Stopped";
  const base = `Could not reach ${conn.baseUrl}.`;
  return /localhost|127\.0\.0\.1|0\.0\.0\.0/.test(conn.baseUrl)
    ? `${base} Is the server running? If it is, the browser probably blocked it (CORS): for Ollama, restart it with OLLAMA_ORIGINS="*".`
    : `${base} Check the URL. If it is correct, the provider may not allow browser requests (CORS).`;
}

/** Turns an error body into the server's own message ("Invalid API key"), not raw JSON. */
function serverMessage(text) {
  try {
    const j = JSON.parse(text);
    return String((j.error && (j.error.message || j.error)) || j.message || text);
  } catch {
    return text;
  }
}

/**
 * How long the server asked us to wait, from a Retry-After header or from the
 * message ("try again in 945ms", "31.2s", "1m2s"). NaN when it didn't say.
 */
export function retryDelayMs(message, retryAfterHeader) {
  const ms = /try again in ([\d.]+)ms/i.exec(message);
  if (ms) return +ms[1];
  const s = /try again in (?:(\d+)m)?([\d.]+)s/i.exec(message);
  if (s) return (+(s[1] || 0) * 60 + +s[2]) * 1000;
  if (retryAfterHeader != null && retryAfterHeader !== "") {
    const secs = Number(retryAfterHeader);
    if (Number.isFinite(secs)) return secs * 1000;
    const at = Date.parse(retryAfterHeader);
    if (Number.isFinite(at)) return Math.max(0, at - Date.now());
  }
  return NaN;
}

function sleep(ms, signal) {
  return new Promise((resolve) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => { clearTimeout(t); resolve(); }, { once: true });
  });
}

export async function listModels(conn, signal) {
  const res = await doFetch(trimSlash(conn.baseUrl) + "/models", { headers: headers(conn), signal });
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${serverMessage(await res.text()).slice(0, 200)}`);
  const body = await res.json();
  const list = Array.isArray(body) ? body : body.data || body.models || [];
  const num = (v) => (v === undefined || v === null || v === "" || isNaN(+v) ? NaN : +v);
  return list
    .map((m) => {
      const id = m.id || m.name || m.model;
      if (!id) return null;
      const p = m.pricing || {};
      // OpenRouter prices are USD per token (as strings); Together's are per million.
      let priceIn = num(p.prompt) * 1e6;
      let priceOut = num(p.completion) * 1e6;
      if (!Number.isFinite(priceIn) && Number.isFinite(num(p.input))) {
        priceIn = num(p.input);
        priceOut = num(p.output);
      }
      const context = num(m.context_length ?? m.context_window ?? m.max_model_len ?? m.top_provider?.context_length);
      return { id, context, priceIn, priceOut };
    })
    .filter(Boolean)
    .sort((a, b) => a.id.localeCompare(b.id));
}

/**
 * Sends one streaming chat completion and returns timing for every token.
 * Never throws: failures come back in `result.error`.
 *
 * @param {Connection} conn
 * @param {{ messages: object[], maxTokens?: number, temperature?: number, signal?: AbortSignal,
 *           onToken?: (kind: "content"|"reasoning", text: string, ms: number) => void,
 *           onWait?: (ms: number) => void }} opts
 */
export async function streamChat(conn, opts) {
  const url = trimSlash(conn.baseUrl) + "/chat/completions";
  const q = quirksFor(url);
  let waits = 0;
  let waited = 0;
  let result;

  for (let attempt = 0; attempt < 8; attempt++) {
    const cap = q.outputCap[conn.model];
    const maxTokens = opts.maxTokens && cap ? Math.min(opts.maxTokens, cap) : opts.maxTokens;
    const body = { model: conn.model, messages: opts.messages, stream: true };
    if (!q.noTemperature) body.temperature = opts.temperature ?? 0;
    if (maxTokens) body[q.maxCompletionTokens ? "max_completion_tokens" : "max_tokens"] = maxTokens;
    if (!q.noUsage) body.stream_options = { include_usage: true };

    result = await streamOnce(conn, url, body, opts);
    const err = result.error || "";

    // Older servers reject newer fields; drop the one they complain about and retry.
    if (result.status === 400 || result.status === 422) {
      const e = err.toLowerCase();
      if (!q.noUsage && e.includes("stream_options")) { q.noUsage = true; continue; }
      if (!q.maxCompletionTokens && e.includes("max_tokens")) { q.maxCompletionTokens = true; continue; }
      if (!q.noTemperature && e.includes("temperature")) { q.noTemperature = true; continue; }
    }

    if (result.status === 429) {
      // Some free tiers cap output tokens per minute below a single request's
      // max_tokens (Groq: "Request too large … Limit 1000, Requested 1024").
      const limit = /request too large/i.test(err) && /Limit (\d+), Requested (\d+)/.exec(err);
      if (limit && !cap) {
        q.outputCap[conn.model] = Math.max(16, Math.floor(+limit[1] * 0.9));
        continue;
      }
      const wait = retryDelayMs(err, result.retryAfter);
      const canWait = waits < MAX_WAITS && wait > 0 && wait <= MAX_WAIT_MS && waited + wait <= MAX_TOTAL_WAIT_MS;
      if (canWait && !opts.signal?.aborted) {
        waits++;
        waited += wait;
        opts.onWait?.(wait);
        await sleep(wait + 250, opts.signal);
        if (opts.signal?.aborted) return result;
        continue;
      }
    }
    break;
  }

  if (q.outputCap[conn.model] && opts.maxTokens > q.outputCap[conn.model]) result.cappedTo = q.outputCap[conn.model];
  return result;
}

async function streamOnce(conn, url, body, opts) {
  const r = {
    ttft: NaN, e2e: NaN, firstContent: NaN, firstReasoning: NaN,
    tokenTimes: [], kinds: [], content: "", reasoning: "",
    chunks: 0, reasoningChunks: 0, outputTokens: 0, promptTokens: 0, cachedTokens: NaN,
    usageReported: false, status: 0, retryAfter: null, error: "",
  };
  const t0 = performance.now();
  const now = () => performance.now() - t0;

  const record = (kind, text) => {
    const t = now();
    if (!r.chunks) r.ttft = t;
    r.chunks++;
    r.tokenTimes.push(t);
    r.kinds.push(kind);
    if (kind === "reasoning") {
      r.reasoningChunks++;
      r.reasoning += text;
      if (!Number.isFinite(r.firstReasoning)) r.firstReasoning = t;
    } else {
      r.content += text;
      if (!Number.isFinite(r.firstContent)) r.firstContent = t;
    }
    opts.onToken?.(kind, text, t);
  };

  // Some models put their thinking inline as <think>…</think>.
  let inThink = false;
  const onContent = (text) => {
    if (!inThink && text.includes("<think>")) {
      inThink = true;
      text = text.replace("<think>", "");
      if (!text.trim()) return;
    }
    if (!inThink) return record("content", text);
    if (!text.includes("</think>")) return record("reasoning", text);
    inThink = false;
    const [before, after] = text.split("</think>");
    if (before) record("reasoning", before);
    if (after?.trim()) record("content", after);
  };

  let res;
  try {
    res = await doFetch(url, { method: "POST", headers: headers(conn), body: JSON.stringify(body), signal: opts.signal });
  } catch (err) {
    r.error = networkError(conn, err);
    r.e2e = now();
    return r;
  }
  r.status = res.status;
  if (!res.ok) {
    r.retryAfter = res.headers?.get?.("retry-after") ?? null;
    let text = "";
    try { text = await res.text(); } catch { /* body unavailable */ }
    r.error = `HTTP ${res.status}: ${serverMessage(text).slice(0, 300)}`;
    r.e2e = now();
    return r;
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    read: for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let nl;
      while ((nl = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, nl).trim();
        buffer = buffer.slice(nl + 1);
        if (!line.startsWith("data:")) continue;
        const data = line.slice(5).trim();
        if (data === "[DONE]") break read;
        let chunk;
        try { chunk = JSON.parse(data); } catch { continue; }
        if (chunk.error) {
          r.error = "Stream error: " + (chunk.error.message || JSON.stringify(chunk.error));
          break read;
        }
        if (chunk.usage?.completion_tokens > 0) readUsage(r, chunk.usage);
        for (const choice of chunk.choices || []) {
          const delta = choice.delta || {};
          const reasoning = delta.reasoning_content || delta.reasoning || "";
          if (reasoning) record("reasoning", reasoning);
          if (delta.content) onContent(delta.content);
        }
      }
    }
  } catch (err) {
    r.error = err?.name === "AbortError" ? "Stopped" : "Stream interrupted: " + err?.message;
  } finally {
    reader.cancel().catch(() => {});
  }

  r.e2e = now();
  if (!r.usageReported) r.outputTokens = r.chunks;
  if (!r.error && !r.chunks) r.error = "The stream ended without any tokens.";
  return r;
}

function readUsage(r, usage) {
  r.usageReported = true;
  r.outputTokens = usage.completion_tokens;
  r.promptTokens = usage.prompt_tokens || 0;
  // OpenAI-style servers report how many prompt tokens came from their cache.
  const cached = usage.prompt_tokens_details?.cached_tokens ?? usage.cached_tokens;
  if (cached != null && Number.isFinite(+cached)) r.cachedTokens = +cached;
}
