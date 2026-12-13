import { linearFit } from "../core/stats.js";
import { fmt, fmtMs } from "../core/format.js";
import { COLORS, PROBE_TOKENS, askWithRetry, filler, nonce, notes, requireOk } from "./shared.js";

const SIZES = [128, 512, 1024, 2048, 4096, 8192, 16384, 32768, 65536, 131072];
// Below this R², first-token time didn't really grow with prompt length (network
// jitter is bigger than the reading time), so the slope says little.
const MIN_FIT = 0.6;

/** Prompt sizes that fit comfortably inside the context window. */
export function promptSizes(maxContext) {
  const sizes = SIZES.filter((s) => s <= maxContext * 0.85);
  return sizes.length >= 2 ? sizes : [64, Math.max(128, Math.floor(maxContext * 0.8))];
}

export default {
  id: "prefill",
  name: "Prefill",
  about:
    "Sends prompts of increasing length and fits a line through the first-token times. The slope is prefill speed (prompt tokens read per second); the starting point is fixed overhead.",
  better: "higher",

  estimate(s) {
    const sizes = promptSizes(s.maxContext);
    return { requests: sizes.length, inputTokens: sizes.reduce((a, b) => a + b, 0), outputTokens: sizes.length * PROBE_TOKENS };
  },

  compare: (entries) => [
    {
      kind: "line", title: "Time to first token vs prompt length",
      spec: {
        series: entries.map((e) => ({ name: e.name, color: e.color, markers: true, points: e.res.raw.rows.map((x) => [x.tokens, x.ttft]) })),
        xLabel: "prompt tokens", yLabel: "TTFT (ms)", yUnit: "ms", xMin: 0,
      },
    },
  ],

  async run(ctx) {
    const sizes = promptSizes(ctx.settings.maxContext);
    const rows = [];
    for (let i = 0; i < sizes.length; i++) {
      ctx.progress(i / sizes.length);
      const prompt = `[session ${nonce()}]\n${filler(sizes[i], i + 1).join(" ")}\n\nSummarize the text above in one sentence.`;
      const r = requireOk(await askWithRetry(ctx, `Prefill · ~${fmt(sizes[i])} tokens`, prompt, PROBE_TOKENS));
      rows.push({ tokens: r.promptTokens, ttft: r.ttft, exact: r.usageReported });
    }

    const points = rows.map((x) => [x.tokens, x.ttft]);
    const fit = linearFit(points);
    const last = rows[rows.length - 1];
    const rawRate = last.tokens / (last.ttft / 1000);
    const lowerBound = points.length >= 3 && fit.r2 < MIN_FIT;
    const prefillRate = lowerBound ? rawRate : fit.b > 0 ? 1000 / fit.b : NaN;
    const shown = (lowerBound ? "≥ " : "") + fmt(prefillRate) + " tok/s";

    return {
      headline: { label: "Prefill speed", value: prefillRate, display: shown },
      metrics: [
        { label: "Prefill speed", value: shown, sub: lowerBound ? "lower bound: largest prompt ÷ its TTFT" : "slope of TTFT vs prompt length" },
        { label: "Fixed overhead", value: fmtMs(Math.max(0, fit.a)), sub: "TTFT at zero prompt tokens" },
        { label: `TTFT at ${fmt(last.tokens)} tokens`, value: fmtMs(last.ttft), sub: `${fmt(rawRate)} tok/s raw` },
      ],
      charts: [{
        kind: "line", title: "Time to first token vs prompt length",
        spec: { series: [{ name: "TTFT", color: COLORS.series[0], points, markers: true }], xLabel: "prompt tokens", yLabel: "TTFT (ms)", yUnit: "ms", xMin: 0 },
      }],
      table: {
        cols: ["Prompt tokens", "TTFT", "Raw tok/s"],
        rows: rows.map((x) => [fmt(x.tokens) + (x.exact ? "" : " (est.)"), fmtMs(x.ttft), fmt(x.tokens / (x.ttft / 1000))]),
      },
      note: notes(
        rows.some((x) => !x.exact) && "The server didn't report prompt token counts, so lengths are estimated at 4 characters per token.",
        lowerBound && `Time to first token barely grew with prompt length (fit R² ${fmt(fit.r2, 2)}), so network delay hides the reading time. This server reads at least ${fmt(rawRate)} tok/s; try Thorough depth for longer prompts.`,
      ),
      raw: { rows, prefillRate, overheadMs: fit.a, r2: fit.r2, lowerBound },
    };
  },
};
