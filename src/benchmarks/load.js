import { decodeRate, summarize } from "../core/stats.js";
import { fmt, fmtMs, fmtRate } from "../core/format.js";
import { BASE_PROMPT, COLORS, nonce, notes } from "./shared.js";

const ANSWER_TOKENS = 128;
const BROWSER_HTTP1_LIMIT = 6;
const requestsAt = (concurrency) => Math.max(4, concurrency * 2);

/** Runs `n` requests with `concurrency` in flight at once and summarizes the level. */
async function runLevel(ctx, concurrency, onDone) {
  const n = requestsAt(concurrency);
  const results = [];
  let started = 0;
  let waited = 0;
  const t0 = performance.now();

  const worker = async () => {
    while (started < n && !ctx.signal.aborted) {
      const index = ++started;
      const r = await ctx.stream(ctx.conn, {
        messages: [{ role: "user", content: `[session ${nonce()}] ${BASE_PROMPT}` }],
        maxTokens: ANSWER_TOKENS,
        temperature: 0,
        signal: ctx.signal,
        onToken: concurrency === 1 ? (kind, text, ms) => ctx.live.token(kind, text, ms) : null,
        onWait: (ms) => {
          waited += ms;
          ctx.live.status(`Load · ${concurrency} at once · provider rate limit, waiting ${Math.ceil(ms / 1000)} s`);
        },
      });
      results.push(r);
      onDone();
      ctx.live.status(`Load · ${concurrency} at once · ${results.length}/${n} done`);
      if (index === 1 && concurrency === 1) ctx.live.end(r);
    }
  };

  ctx.live.begin(`Load · ${concurrency} at once`);
  await Promise.all(Array.from({ length: concurrency }, worker));
  if (ctx.signal.aborted) throw new DOMException("Stopped", "AbortError");

  const wall = (performance.now() - t0) / 1000;
  const ok = results.filter((r) => !r.error);
  if (!ok.length) throw new Error(results[0].error);
  const ttft = summarize(ok.map((r) => r.ttft));
  return {
    c: concurrency, n, ok: ok.length, wall,
    tput: ok.reduce((sum, r) => sum + r.outputTokens, 0) / wall,
    rps: ok.length / wall,
    ttftP50: ttft.p50, ttftP95: ttft.p95,
    perUser: summarize(ok.map(decodeRate)).p50,
    errors: results.length - ok.length,
    waitedMs: waited,
  };
}

const levelAxis = (levels) => ({ xLabel: "requests at once", xTicks: levels, xMin: levels[0] });

export default {
  id: "load",
  name: "Load",
  about:
    "Runs 1, 2, 4, 8… requests at the same time. Total throughput usually rises with more users while each user's wait and speed get worse; the curve shows where the server saturates.",
  better: "higher",

  estimate(s) {
    const n = s.concurrency.reduce((sum, c) => sum + requestsAt(c), 0);
    return { requests: n, inputTokens: n * 40, outputTokens: n * ANSWER_TOKENS };
  },

  compare: (entries) => {
    const axis = levelAxis(entries[0].res.raw.levels.map((o) => o.c));
    const series = (pick) => entries.map((e) => ({ name: e.name, color: e.color, markers: true, points: e.res.raw.levels.map((o) => [o.c, pick(o)]) }));
    return [
      { kind: "line", title: "Total throughput", spec: { ...axis, series: series((o) => o.tput), yLabel: "tok/s", yUnit: "tok/s" } },
      { kind: "line", title: "Time to first token (p50)", spec: { ...axis, series: series((o) => o.ttftP50), yLabel: "TTFT (ms)", yUnit: "ms" } },
    ];
  },

  async run(ctx) {
    const levels = ctx.settings.concurrency;
    const total = levels.reduce((sum, c) => sum + requestsAt(c), 0);
    let done = 0;
    const out = [];
    for (const c of levels) out.push(await runLevel(ctx, c, () => ctx.progress(++done / total)));

    const best = out.reduce((a, b) => (b.tput > a.tput ? b : a));
    const first = out[0];
    const last = out[out.length - 1];
    // Waits overlap across parallel requests, so a level counts as rate-limited
    // when any request in it was told to wait.
    const limited = out.filter((o) => o.waitedMs > 0);
    const browserQueued = /^http:/.test(ctx.conn.baseUrl) && levels.some((c) => c > BROWSER_HTTP1_LIMIT);
    const axis = levelAxis(levels);

    return {
      headline: { label: "Peak throughput", value: best.tput, display: fmt(best.tput) + " tok/s" },
      metrics: [
        { label: "Peak throughput", value: fmt(best.tput) + " tok/s", sub: `at ${best.c} at once` },
        { label: "Scaling", value: fmt(best.tput / first.tput, 1) + "×", sub: `vs ${first.c} at a time` },
        { label: `Wait at ${last.c} at once`, value: fmtMs(last.ttftP50), sub: `vs ${fmtMs(first.ttftP50)} alone` },
        { label: "Per-user speed", value: fmtRate(last.perUser) + " tok/s", sub: `vs ${fmtRate(first.perUser)} alone` },
      ],
      charts: [
        { kind: "line", title: "Total throughput", spec: { ...axis, series: [{ name: "tok/s", color: COLORS.series[0], points: out.map((o) => [o.c, o.tput]), markers: true }], yLabel: "tok/s", yUnit: "tok/s" } },
        {
          kind: "line", title: "Time to first token",
          spec: {
            ...axis,
            series: [
              { name: "p50", color: COLORS.series[0], points: out.map((o) => [o.c, o.ttftP50]), markers: true },
              { name: "p95", color: COLORS.series[1], points: out.map((o) => [o.c, o.ttftP95]), markers: true },
            ],
            yLabel: "TTFT (ms)", yUnit: "ms",
          },
        },
      ],
      table: {
        cols: ["At once", "Requests", "Total tok/s", "Req/s", "TTFT p50", "TTFT p95", "Per-user tok/s", "Errors", "Rate-limit waits"],
        rows: out.map((o) => [
          o.c, o.n, fmt(o.tput) + (o.waitedMs ? " (limited)" : ""), fmt(o.rps, 2), fmtMs(o.ttftP50), fmtMs(o.ttftP95),
          fmtRate(o.perUser), o.errors, o.waitedMs ? fmtMs(o.waitedMs) : "—",
        ]),
      },
      note: notes(
        browserQueued && `Browsers open at most ${BROWSER_HTTP1_LIMIT} connections at a time to an http:// server, so levels above ${BROWSER_HTTP1_LIMIT} are partly queued by the browser itself. HTTPS endpoints (HTTP/2) don't have this limit.`,
        limited.length && `At ${limited.map((o) => o.c).join(", ")} at once the provider's rate limit paused requests, so total throughput there shows your plan's limit, not the server's capacity. Each request was still fast once it ran (per-user speed and time to first token exclude the waits).`,
      ),
      raw: { levels: out },
    };
  },
};
