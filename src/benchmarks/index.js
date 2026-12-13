// The benchmark registry, in the order they run and appear in reports.
import speed from "./speed.js";
import decode from "./decode.js";
import prefill from "./prefill.js";
import cache from "./cache.js";
import needle from "./needle.js";
import thinking from "./thinking.js";
import load from "./load.js";

export const BENCHMARKS = [speed, decode, prefill, cache, needle, thinking, load];

const byId = new Map(BENCHMARKS.map((b) => [b.id, b]));
export const benchmark = (id) => byId.get(id);

/** Requests and tokens one model will use, plus a warm-up request. */
export function estimateRun(ids, settings) {
  const total = { requests: 1, inputTokens: 10, outputTokens: 8 };
  for (const id of ids) {
    const e = byId.get(id).estimate(settings);
    total.requests += e.requests;
    total.inputTokens += e.inputTokens;
    total.outputTokens += e.outputTokens;
  }
  return total;
}
