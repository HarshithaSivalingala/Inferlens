import { decodeRate, summarize } from "../core/stats.js";
import { fmt, fmtMs, fmtRate, fmtSeconds } from "../core/format.js";
import { BASE_PROMPT, COLORS, askWithRetry, cumulative, nonce, notes, timePerToken } from "./shared.js";

export default {
  id: "speed",
  name: "Speed",
  about:
    "Sends the same everyday prompt several times and times every token. Time to first token is what a user waits before anything appears; output speed is how fast the answer streams after that.",
  better: "lower",

  estimate: (s) => ({ requests: s.runs, inputTokens: s.runs * 40, outputTokens: s.runs * s.maxTokens }),

  compare: (entries) => [
    {
      kind: "bars", title: "Output speed", unit: "tok/s", better: "higher",
      items: entries.map((e) => ({ e, value: e.res.raw.rate.p50, display: fmtRate(e.res.raw.rate.p50) + " tok/s" })),
    },
  ],

  async run(ctx) {
    const { runs, maxTokens } = ctx.settings;
    const done = [];
    const failed = [];
    for (let i = 0; i < runs; i++) {
      ctx.progress(i / runs);
      const r = await askWithRetry(ctx, `Speed · run ${i + 1}/${runs}`, `[session ${nonce()}] ${BASE_PROMPT}`, maxTokens);
      if (r.error) failed.push(`run ${i + 1}: ${r.error}`);
      else done.push(r);
    }
    if (!done.length) throw new Error(failed[0]?.replace(/^run \d+: /, "") || "No run finished");

    const ttft = summarize(done.map((r) => r.ttft));
    const rate = summarize(done.map(decodeRate));
    const e2e = summarize(done.map((r) => r.e2e));
    const perToken = summarize(done.map(timePerToken));
    const noisy = done.length > 1 && rate.max / rate.min > 2;

    return {
      headline: { label: "TTFT p50", value: ttft.p50, display: fmtMs(ttft.p50) },
      metrics: [
        { label: "Time to first token", value: fmtMs(ttft.p50), sub: `p90 ${fmtMs(ttft.p90)}` },
        { label: "Output speed", value: fmtRate(rate.p50) + " tok/s", sub: `min ${fmtRate(rate.min)} · max ${fmtRate(rate.max)}` },
        { label: "Time per token", value: fmtMs(perToken.p50), sub: "after the first token" },
        { label: "Total time", value: fmtMs(e2e.p50), sub: `${fmt(done[0].outputTokens)} tokens` },
      ],
      charts: [{
        kind: "line", title: "Tokens received over time",
        spec: {
          series: done.slice(0, 3).map((r, i) => ({ name: `Run ${i + 1}`, color: COLORS.series[i], points: cumulative(r) })),
          xLabel: "seconds", yLabel: "tokens", xFmt: fmtSeconds, yUnit: "tokens",
        },
      }],
      table: {
        cols: ["Run", "TTFT", "Tokens", "Output tok/s", "Total"],
        rows: done.map((r, i) => [i + 1, fmtMs(r.ttft), r.outputTokens, fmtRate(decodeRate(r)), fmtMs(r.e2e)]),
      },
      note: notes(
        failed.length && `${failed.length} of ${runs} runs failed after a retry and are left out (${failed.join("; ")}).`,
        noisy && `Output speed varied a lot between runs (${fmtRate(rate.min)} to ${fmtRate(rate.max)} tok/s). Short answers from fast servers are sensitive to network hiccups; the Decode test's longer answer is the steadier number.`,
      ),
      raw: { ttft, rate, e2e, itl: perToken, failed: failed.length },
    };
  },
};
