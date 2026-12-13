import { fmt, fmtMs } from "../core/format.js";
import { COLORS, PROBE_TOKENS, askWithRetry, filler, nonce, requireOk } from "./shared.js";

const DETECTED_SPEEDUP = 1.5;
const PARTIAL_REUSE = 1.3;

const cacheSize = (maxContext) => Math.min(2048, Math.floor(maxContext * 0.5));

function verdictFor({ speedup, partial, reported, cold, promptTokens }) {
  if (speedup >= DETECTED_SPEEDUP) {
    const exactOnly = partial < PARTIAL_REUSE
      ? " Only exact repeats were reused: the same long text with a different question at the end was read again from scratch."
      : "";
    const fromServer = reported > 0 ? ` The server also reports ${fmt(reported)} cached prompt tokens.` : "";
    return { kind: "good", text: `Prefix caching detected: repeating the prompt made the first token ${fmt(speedup, 1)}× faster.${exactOnly}${fromServer}` };
  }
  if (reported > 0) {
    return {
      kind: "good",
      text: `The server reports caching (${fmt(reported)} of ${fmt(promptTokens)} prompt tokens reused on repeats), but it already reads this prompt in about ${fmtMs(cold)}, so the time saved is too small to see.`,
    };
  }
  const silent = reported === 0 ? ", and the server reported no cached tokens." : ".";
  return { kind: "warn", text: "No clear prefix caching: repeats weren't meaningfully faster than the first request" + silent };
}

export default {
  id: "cache",
  name: "Cache",
  about:
    "Sends a long prompt, then repeats it. Servers with prefix caching reuse the KV cache from the first request, so the repeat's first token arrives much sooner. Chat apps with long system prompts benefit most.",
  better: "higher",

  estimate: (s) => ({ requests: 5, inputTokens: 5 * cacheSize(s.maxContext), outputTokens: 5 * PROBE_TOKENS }),

  compare: (entries) => [
    {
      kind: "bars", title: "First token on a repeated prompt", unit: "ms", better: "lower",
      items: entries.map((e) => {
        const best = Math.min(e.res.raw.steps[1].ttft, e.res.raw.steps[2].ttft);
        return { e, value: best, display: fmtMs(best) };
      }),
    },
  ],

  async run(ctx) {
    const id = nonce();
    const body = filler(cacheSize(ctx.settings.maxContext), 3).join(" ");
    const summaryQ = "\n\nIn one sentence, what is the text above about?";
    const keywordsQ = "\n\nList three keywords from the text above.";
    const prompt = `[session ${id}]\n${body}${summaryQ}`;
    const steps = [
      { label: "First time", prompt, cold: true },
      { label: "Repeat 1", prompt },
      { label: "Repeat 2", prompt },
      { label: "Same start", prompt: `[session ${id}]\n${body}${keywordsQ}`, note: "Same long text, different question" },
      { label: "New prompt", prompt: `[session ${nonce()}]\n${body}${summaryQ}`, cold: true, note: "Different first line, so the cache can't match" },
    ];

    const out = [];
    for (let i = 0; i < steps.length; i++) {
      ctx.progress(i / steps.length);
      const r = requireOk(await askWithRetry(ctx, `Cache · ${steps[i].label}`, steps[i].prompt, PROBE_TOKENS));
      out.push({ ...steps[i], ttft: r.ttft, tokens: r.promptTokens, cached: r.cachedTokens });
    }

    const cold = (out[0].ttft + out[4].ttft) / 2;
    const warm = Math.min(out[1].ttft, out[2].ttft);
    const speedup = cold / warm;
    const partial = cold / out[3].ttft;
    // What the server says about cache hits on the repeats: -1 when it says nothing.
    const reported = Math.max(...out.slice(1, 4).map((o) => (Number.isFinite(o.cached) ? o.cached : -1)));

    return {
      headline: { label: "Cache speedup", value: speedup, display: fmt(speedup, 1) + "×" },
      verdict: verdictFor({ speedup, partial, reported, cold, promptTokens: out[1].tokens }),
      metrics: [
        { label: "First time (no cache)", value: fmtMs(cold), sub: `${fmt(out[0].tokens)}-token prompt` },
        { label: "Repeated prompt", value: fmtMs(warm), sub: `${fmt(speedup, 1)}× faster` },
        { label: "Same start, new question", value: fmtMs(out[3].ttft), sub: `${fmt(partial, 1)}× faster` },
        ...(reported >= 0 ? [{ label: "Cached tokens (server-reported)", value: fmt(reported), sub: "on the repeats" }] : []),
      ],
      charts: [{
        kind: "bar", title: "Time to first token for each request",
        spec: {
          series: [{ name: "Cache can't help", color: COLORS.series[1] }, { name: "Cache could help", color: COLORS.series[0] }],
          bars: out.map((o) => ({ label: o.label, value: o.ttft, color: o.cold ? COLORS.series[1] : COLORS.series[0], note: o.note })),
          yLabel: "TTFT (ms)", yUnit: "ms",
        },
      }],
      raw: {
        steps: out.map(({ label, ttft, tokens, cached }) => ({ label, ttft, tokens, cached: Number.isFinite(cached) ? cached : null })),
        speedup, partial, reportedCached: reported >= 0 ? reported : null,
      },
    };
  },
};
