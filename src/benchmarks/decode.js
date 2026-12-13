import { decodeRate, gaps, summarize } from "../core/stats.js";
import { fmt, fmtMs, fmtRate, fmtSeconds } from "../core/format.js";
import { COLORS, askWithRetry, nonce, requireOk, timePerToken, tokensPerChunk } from "./shared.js";

const MIN_STALL_MS = 250;
const MAX_CHART_POINTS = 200;

/** Output speed over a sliding window, scaled from chunks to tokens. */
function speedSeries(r, perChunk) {
  const times = r.tokenTimes;
  const window = Math.min(1000, Math.max(250, (r.e2e - r.ttft) / 10));
  const points = [];
  let lo = 0;
  for (let i = 0; i < times.length; i++) {
    if (times[i] < r.ttft + window) continue;
    while (times[lo] <= times[i] - window) lo++;
    points.push([times[i] / 1000, (perChunk * (i - lo + 1)) / (window / 1000)]);
  }
  const step = Math.max(1, Math.floor(points.length / MAX_CHART_POINTS));
  return { window, points: points.filter((_, i) => i % step === 0) };
}

/** Speed of the first and second half of the answer. */
function halves(times, perChunk) {
  const half = Math.floor(times.length / 2);
  const rate = (count, from, to) => (count > 0 ? (perChunk * count) / ((to - from) / 1000) : NaN);
  return {
    first: half > 1 ? rate(half - 1, times[0], times[half - 1]) : NaN,
    second: times.length - half > 1 ? rate(times.length - half - 1, times[half], times[times.length - 1]) : NaN,
  };
}

function describeChange(first, second) {
  const change = (second - first) / first;
  if (!Number.isFinite(change)) return "—";
  if (Math.abs(change) < 0.03) return "Steady";
  return `${fmt(Math.abs(change) * 100, 0)}% ${change < 0 ? "slower" : "faster"}`;
}

export default {
  id: "decode",
  name: "Decode",
  about:
    "Asks for a long essay and tracks output speed second by second. Speed often drops as the answer grows, because every new token has to read a longer KV cache.",
  better: "higher",

  estimate: (s) => ({ requests: 1, inputTokens: 50, outputTokens: s.longTokens }),

  compare: (entries) => [
    {
      kind: "line", title: "Output speed over time",
      spec: {
        series: entries.map((e) => ({ name: e.name, color: e.color, points: e.res.raw.series || [] })),
        xLabel: "seconds", yLabel: "tok/s", xFmt: fmtSeconds, yUnit: "tok/s",
      },
    },
  ],

  async run(ctx) {
    const prompt = `[session ${nonce()}] Write a long, detailed technical essay about the history of computing, from mechanical calculators to modern GPUs. Do not stop early; keep writing until you run out of space.`;
    const r = requireOk(await askWithRetry(ctx, "Decode · long generation", prompt, ctx.settings.longTokens));

    const perChunk = tokensPerChunk(r);
    const perToken = timePerToken(r);
    const chunkGaps = summarize(gaps(r.tokenTimes));
    const stallAt = Math.max(5 * perToken, MIN_STALL_MS);
    const stalls = gaps(r.tokenTimes).filter((g) => g > stallAt).length;
    const rate = decodeRate(r);
    const { first, second } = halves(r.tokenTimes, perChunk);
    const { window, points } = speedSeries(r, perChunk);

    return {
      headline: { label: "Sustained speed", value: rate, display: fmtRate(rate) + " tok/s" },
      metrics: [
        { label: "Sustained speed", value: fmtRate(rate) + " tok/s", sub: `${fmt(r.outputTokens)} tokens in ${fmtMs(r.e2e - r.ttft)}` },
        { label: "Time per token", value: fmtMs(perToken), sub: `longest gap ${fmtMs(chunkGaps.max)}` },
        { label: "2nd half vs 1st half", value: describeChange(first, second), sub: `${fmtRate(first)} → ${fmtRate(second)} tok/s` },
        { label: "Stalls", value: String(stalls), sub: `gaps over ${fmtMs(stallAt)}` },
      ],
      charts: [{
        kind: "line", title: `Output speed over time (${fmt(window)} ms window)`,
        spec: { series: [{ name: "tok/s", color: COLORS.series[0], points }], xLabel: "seconds", yLabel: "tok/s", xFmt: fmtSeconds, yUnit: "tok/s" },
      }],
      note: r.outputTokens < ctx.settings.longTokens * 0.5
        ? `The model stopped after ${r.outputTokens} tokens, so this measures a shorter run than requested.`
        : "",
      raw: {
        rate, itl: chunkGaps, tpt: perToken, perChunk, stalls, tokens: r.outputTokens,
        firstHalf: first, secondHalf: second,
        series: points.map(([x, y]) => [+x.toFixed(3), +y.toFixed(1)]),
      },
    };
  },
};
