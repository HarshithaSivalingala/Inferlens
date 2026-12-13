import { test } from "node:test";
import assert from "node:assert/strict";
import { decodeRate, gaps, linearFit, percentile, summarize } from "../src/core/stats.js";
import { fmtMs, fmt } from "../src/core/format.js";

test("percentile interpolates between samples", () => {
  assert.equal(percentile([1, 2, 3, 4], 50), 2.5);
  assert.equal(percentile([10], 99), 10);
  assert.ok(Number.isNaN(percentile([], 50)));
});

test("summarize ignores non-finite values", () => {
  const s = summarize([3, NaN, 1, 2, Infinity]);
  assert.equal(s.p50, 2);
  assert.equal(s.min, 1);
  assert.equal(s.max, 3);
});

test("gaps are the time between consecutive tokens", () => {
  assert.deepEqual(gaps([10, 15, 25]), [5, 10]);
});

test("decode rate excludes the first token", () => {
  // 11 tokens, the first at 100 ms and the last at 1100 ms: 10 tokens in 1 s.
  assert.equal(decodeRate({ ttft: 100, e2e: 1100, outputTokens: 11 }), 10);
  assert.ok(Number.isNaN(decodeRate({ ttft: 100, e2e: 100, outputTokens: 1 })));
});

test("linear fit recovers slope, intercept and a perfect R²", () => {
  const { a, b, r2 } = linearFit([[1000, 150], [2000, 250], [4000, 450]]);
  assert.ok(Math.abs(a - 50) < 1e-9);
  assert.ok(Math.abs(b - 0.1) < 1e-12);
  assert.ok(Math.abs(r2 - 1) < 1e-12);
});

test("milliseconds keep one decimal below 10 ms", () => {
  assert.equal(fmtMs(4.26), "4.3 ms");
  assert.equal(fmtMs(250.4), "250 ms");
  assert.equal(fmt(12345), "12,345");
});
