// Every benchmark, run end to end against the built-in demo server with small settings.
import { test } from "node:test";
import assert from "node:assert/strict";
import { streamChat } from "../src/core/client.js";
import { BENCHMARKS, estimateRun } from "../src/benchmarks/index.js";

const SETTINGS = { runs: 2, maxTokens: 32, longTokens: 64, maxContext: 2048, concurrency: [1, 2] };
const quiet = { begin() {}, status() {}, token() {}, end() {} };

function fakeCtx(model) {
  let requests = 0;
  const ctx = {
    conn: { baseUrl: "demo://local/v1", model },
    settings: { ...SETTINGS },
    signal: new AbortController().signal,
    live: quiet,
    progress() {},
    stream: (conn, opts) => { requests++; return streamChat(conn, opts); },
  };
  return { ctx, requests: () => requests };
}

for (const bench of BENCHMARKS) {
  test(`${bench.id} runs and produces a headline`, { timeout: 120_000 }, async () => {
    const model = bench.id === "thinking" ? "demo-reasoner-14b" : "demo-flash-3b";
    const { ctx, requests } = fakeCtx(model);
    const result = await bench.run(ctx);
    assert.ok(result.headline, "has a headline");
    assert.equal(typeof result.headline.display, "string");
    assert.ok(Array.isArray(result.metrics) && result.metrics.length > 0, "has metrics");
    // The plan's estimate should be close to what actually ran (retries can add a few).
    const estimate = bench.estimate(SETTINGS).requests;
    assert.ok(requests() >= estimate && requests() <= estimate + 2, `${requests()} requests vs ${estimate} estimated`);
  });
}

test("the run estimate includes one warm-up per model", () => {
  const one = estimateRun(["speed"], SETTINGS);
  assert.equal(one.requests, BENCHMARKS.find((b) => b.id === "speed").estimate(SETTINGS).requests + 1);
});

test("needle finds the fact in a model that reads the whole document", async () => {
  const needle = BENCHMARKS.find((b) => b.id === "needle");
  const result = await needle.run(fakeCtx("demo-chat-8b").ctx);
  assert.equal(result.raw.accuracy, 1);
});

test("cache sees the speedup on a model with a prefix cache", async () => {
  const cache = BENCHMARKS.find((b) => b.id === "cache");
  const result = await cache.run(fakeCtx("demo-flash-3b").ctx);
  assert.ok(result.headline.value > 1, `speedup ${result.headline.value}`);
});
