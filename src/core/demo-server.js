// A simulated OpenAI-compatible server for demo:// URLs, used by the tests so they
// run offline and fast without a real model.
// Timing is modelled, not random: fixed overhead, a per-token prefill cost, a
// prefix cache, slowdown under concurrency, long-context misses and one
// reasoning model. Each model has its own profile so comparisons look real.

const PROFILES = {
  "demo-flash-3b": { ttft: 55, prefill: 0.03, itl: 7, load: 0.05, cache: true, lostInMiddle: [50], ctx: 32768, priceIn: 0.04, priceOut: 0.12 },
  "demo-chat-8b": { ttft: 110, prefill: 0.09, itl: 17, load: 0.08, cache: true, lostInMiddle: [], ctx: 32768, priceIn: 0.1, priceOut: 0.3 },
  "demo-pro-70b": { ttft: 240, prefill: 0.21, itl: 38, load: 0.12, cache: true, lostInMiddle: [], ctx: 131072, priceIn: 0.6, priceOut: 1.8 },
  "demo-reasoner-14b": { ttft: 140, prefill: 0.11, itl: 15, load: 0.08, cache: true, reasoner: true, lostInMiddle: [], ctx: 65536, priceIn: 0.3, priceOut: 1.2 },
  "demo-legacy-7b": { ttft: 150, prefill: 0.12, itl: 22, load: 0.15, cache: false, lostInMiddle: [25, 50, 75], ctx: 8192, priceIn: 0.08, priceOut: 0.2 },
};

export const DEMO_MODELS = Object.keys(PROFILES);
export const isDemoUrl = (url) => url.startsWith("demo://");

const JITTER = 0.12;
const CACHE_BLOCK = 1024; // characters, roughly 256 tokens
const WORDS = (
  "the model reads every token of the prompt then generates the answer one token at a time " +
  "latency depends on prefill compute memory bandwidth batching and the scheduler cache hits make prefill cheaper " +
  "throughput rises with concurrency until the GPU saturates and queueing starts to dominate"
).split(" ");

let active = 0;
const prefixCache = new Map(); // model -> Set of prefix hashes

function hash(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

const jitter = (ms) => ms * (1 + (Math.random() * 2 - 1) * JITTER);
const estimateTokens = (s) => Math.max(1, Math.round(s.length / 4));

function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new DOMException("Aborted", "AbortError"));
    const t = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => {
      clearTimeout(t);
      reject(new DOMException("Aborted", "AbortError"));
    }, { once: true });
  });
}

/** Prefill time in cache blocks; a block is cheap if its whole prefix was seen before. */
function prefillMs(model, profile, prompt) {
  if (!prefixCache.has(model)) prefixCache.set(model, new Set());
  const seen = prefixCache.get(model);
  let ms = 0;
  for (let i = 0; i < prompt.length; i += CACHE_BLOCK) {
    const end = Math.min(prompt.length, i + CACHE_BLOCK);
    const key = hash(prompt.slice(0, end));
    const full = end - i === CACHE_BLOCK;
    const hit = profile.cache && full && seen.has(key);
    ms += estimateTokens(prompt.slice(i, end)) * profile.prefill * (hit ? 0.1 : 1);
    if (profile.cache && full) seen.add(key);
  }
  return ms;
}

/** Fixed answers for the needle and reasoning tests; null means free text. */
function scriptedAnswer(profile, prompt) {
  const needle = prompt.match(/secret passphrase is "([^"]+)"/i);
  if (needle && /what is the secret passphrase/i.test(prompt)) {
    const depth = Math.round((prompt.indexOf(needle[0]) / prompt.length) * 4) * 25;
    return profile.lostInMiddle.includes(depth) ? "I could not find a passphrase in the text .".split(" ") : [needle[1]];
  }
  if (/bat and a ball/i.test(prompt)) return "The ball costs $0.05 . The bat costs $1.05 , which is $1.00 more .".split(" ");
  return null;
}

const json = (obj, status = 200) =>
  new Response(JSON.stringify(obj), { status, headers: { "Content-Type": "application/json" } });

function listResponse() {
  return json({
    object: "list",
    data: DEMO_MODELS.map((id) => {
      const p = PROFILES[id];
      return {
        id,
        object: "model",
        context_length: p.ctx,
        pricing: { prompt: String(p.priceIn / 1e6), completion: String(p.priceOut / 1e6) },
      };
    }),
  });
}

export async function demoFetch(url, init = {}) {
  await sleep(5, init.signal);
  if (url.endsWith("/models")) return listResponse();
  if (!url.endsWith("/chat/completions")) return json({ error: { message: "not found" } }, 404);

  const req = JSON.parse(init.body || "{}");
  const profile = PROFILES[req.model];
  if (!profile) return json({ error: { message: `model "${req.model}" not found` } }, 404);

  const prompt = (req.messages || []).map((m) => m.content).join("\n");
  const promptTokens = estimateTokens(prompt);
  if (promptTokens > profile.ctx) {
    return json({ error: { message: `prompt is ${promptTokens} tokens; this model's context is ${profile.ctx}` } }, 400);
  }
  const maxTokens = req.max_tokens || req.max_completion_tokens || 256;
  const { signal } = init;
  const encoder = new TextEncoder();

  const stream = new ReadableStream({
    async start(controller) {
      active++;
      const send = (obj) => controller.enqueue(encoder.encode("data: " + JSON.stringify(obj) + "\n\n"));
      const chunk = (delta, finish = null) => ({
        id: "demo", object: "chat.completion.chunk", model: req.model,
        choices: [{ index: 0, delta, finish_reason: finish }],
      });
      const slowdown = () => 1 + profile.load * (active - 1);
      try {
        await sleep((jitter(profile.ttft) + prefillMs(req.model, profile, prompt)) * slowdown(), signal);

        let emitted = 0;
        const thinking = profile.reasoner ? Math.min(Math.floor(maxTokens * 0.6), 160 + Math.floor(Math.random() * 60)) : 0;
        for (let i = 0; i < thinking && emitted < maxTokens; i++, emitted++) {
          if (emitted) await sleep(jitter(profile.itl) * slowdown(), signal);
          send(chunk({ reasoning_content: (i ? " " : "") + WORDS[(i * 7) % WORDS.length] }));
        }

        const scripted = scriptedAnswer(profile, prompt);
        const count = scripted ? scripted.length : maxTokens - emitted;
        for (let i = 0; i < count && emitted < maxTokens; i++, emitted++) {
          if (emitted) await sleep(jitter(profile.itl) * slowdown(), signal);
          const word = scripted ? scripted[i] : WORDS[Math.floor(Math.random() * WORDS.length)];
          send(chunk({ content: (i ? " " : "") + word }));
        }

        send(chunk({}, emitted >= maxTokens ? "length" : "stop"));
        if (req.stream_options?.include_usage) {
          send({
            id: "demo", object: "chat.completion.chunk", model: req.model, choices: [],
            usage: { prompt_tokens: promptTokens, completion_tokens: emitted, total_tokens: promptTokens + emitted },
          });
        }
        controller.enqueue(encoder.encode("data: [DONE]\n\n"));
        controller.close();
      } catch (err) {
        controller.error(err);
      } finally {
        active--;
      }
    },
  });
  return new Response(stream, { status: 200, headers: { "Content-Type": "text/event-stream" } });
}
