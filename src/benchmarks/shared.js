// Helpers shared by the benchmarks.
//
// A benchmark is an object { id, name, about, better, estimate(settings), run(ctx), compare?(entries) }.
// run(ctx) gets everything it needs from ctx, which keeps benchmarks free of UI code
// and easy to test with a fake stream:
//   ctx.stream(conn, opts)  streaming client (see core/client.js)
//   ctx.conn                endpoint + model
//   ctx.settings            { runs, maxTokens, longTokens, maxContext, concurrency }
//   ctx.signal              AbortSignal for the Stop button
//   ctx.live                { begin(label), status(label), token(kind, text, ms), end(result) }
//   ctx.progress(fraction)

export const COLORS = {
  series: ["var(--c1)", "var(--c2)", "var(--c3)"],
  thinking: "var(--c7)",
  answer: "var(--c2)",
  good: "var(--good-mark)",
  bad: "var(--crit-mark)",
};

/** Everyday prompt for the speed and load tests. */
export const BASE_PROMPT =
  "Explain how a transformer language model generates text, covering tokenization, attention, the KV cache, and sampling.";

// Prefill and cache only need the first token, but a reasoning model given a
// 1-token budget can spend it on thinking the server doesn't stream, and send
// nothing back. 16 tokens is cheap and leaves room for a visible first token.
export const PROBE_TOKENS = 16;

/** A random tag at the start of a prompt, so earlier requests can't be cached. */
export const nonce = () => Math.random().toString(36).slice(2, 10);

export const estimateTokens = (text) => Math.round(text.length / 4);

const SENTENCES = [
  "The harbor town woke early, and the fishing boats slipped out before the fog had lifted from the water.",
  "Engineers measured the bridge every spring, noting how the steel expanded and contracted with the seasons.",
  "In the library's east wing, a collection of maritime maps described trade routes that no longer exist.",
  "The orchard on the hill produced apples, pears, and a small crop of quinces that the bakery bought each autumn.",
  "A committee met on Thursdays to argue about the budget for repairing the old clock tower in the square.",
  "Migrating birds stopped at the marsh for three weeks, feeding on insects before continuing south.",
  "The train schedule changed in March, adding a late service that ran along the coast to the capital.",
  "Students in the chemistry lab recorded the temperature of each reaction at thirty-second intervals.",
  "Rain fell steadily through the night, filling the reservoir to its highest level in a decade.",
  "The museum's new exhibit featured textiles woven by hand, some of them more than two centuries old.",
  "A local cyclist completed the mountain route in record time, despite a strong headwind on the final climb.",
  "Farmers rotated their crops between wheat, barley, and clover to keep the soil healthy over the years.",
  "The council approved a plan to plant two hundred trees along the river path by the end of the year.",
  "In the workshop, carpenters shaped oak beams for the roof of the community hall using traditional joints.",
  "The radio station broadcast weather reports every hour, warning sailors about changing winds offshore.",
  "Volunteers cleaned the beach each Saturday, collecting plastic, rope, and driftwood washed up by the tide.",
];

/** Deterministic filler of roughly `tokens` tokens, as a list of sentences. */
export function filler(tokens, seed = 1) {
  const out = [];
  let length = 0;
  for (let i = seed * 7; length < tokens * 4; i++) {
    const s = SENTENCES[(i * 5 + Math.floor(i / SENTENCES.length)) % SENTENCES.length];
    out.push(s);
    length += s.length + 1;
  }
  return out;
}

/** Sends one prompt, reporting progress to the live view. Never throws on HTTP errors. */
export async function ask(ctx, label, prompt, maxTokens) {
  if (ctx.signal.aborted) throw new DOMException("Stopped", "AbortError");
  ctx.live.begin(label);
  const r = await ctx.stream(ctx.conn, {
    messages: [{ role: "user", content: prompt }],
    maxTokens,
    temperature: 0,
    signal: ctx.signal,
    onToken: (kind, text, ms) => ctx.live.token(kind, text, ms),
    onWait: (ms) => {
      ctx.waitedMs = (ctx.waitedMs || 0) + ms;
      ctx.live.begin(`${label} · provider rate limit, waiting ${Math.ceil(ms / 1000)} s`);
    },
  });
  ctx.live.end(r);
  if (ctx.signal.aborted) throw new DOMException("Stopped", "AbortError");
  if (r.cappedTo) ctx.cappedTo = r.cappedTo;
  if (!r.promptTokens) r.promptTokens = estimateTokens(prompt);
  return r;
}

/** Like ask(), but retries once if the connection drops mid-answer. */
export async function askWithRetry(ctx, label, prompt, maxTokens) {
  const r = await ask(ctx, label, prompt, maxTokens);
  if (!r.error || ctx.signal.aborted) return r;
  return ask(ctx, label + " (retry)", prompt, maxTokens);
}

export function requireOk(r) {
  if (r.error) throw new Error(r.error);
  return r;
}

// Some servers (Ollama's MLX engine, for one) send several tokens per streamed
// chunk. Chunk timing then undercounts tokens, so chunk-based rates are scaled
// by tokens per chunk, and time per token comes from the request totals.
export const tokensPerChunk = (r) => (r.tokenTimes.length && r.outputTokens ? r.outputTokens / r.tokenTimes.length : 1);
export const timePerToken = (r) => (r.outputTokens > 1 ? (r.e2e - r.ttft) / (r.outputTokens - 1) : NaN);

/** Cumulative token count over time, for "tokens received" charts. */
export function cumulative(r, kind) {
  const scale = kind ? 1 : tokensPerChunk(r);
  const points = [[0, 0]];
  let n = 0;
  r.tokenTimes.forEach((t, i) => {
    if (kind && r.kinds[i] !== kind) return;
    n++;
    points.push([t / 1000, Math.round(n * scale)]);
  });
  return points;
}

/** Joins the non-empty parts of a multi-part note. */
export const notes = (...parts) => parts.filter(Boolean).join(" ");
