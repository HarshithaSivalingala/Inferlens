import { fmt, fmtMs, fmtSeconds } from "../core/format.js";
import { COLORS, askWithRetry, cumulative, nonce, requireOk } from "./shared.js";

const PUZZLE =
  "A bat and a ball cost $1.10 in total. The bat costs $1.00 more than the ball. How much does the ball cost? Think it through, then give the answer.";
const CORRECT = /0?\.05\b|5 cents|five cents/i;

export default {
  id: "thinking",
  name: "Thinking",
  about:
    "Gives a short puzzle and separates thinking tokens from answer tokens. For reasoning models the wait that matters is time to the first answer token, not the first thinking token.",
  better: "lower",

  estimate: (s) => ({ requests: 1, inputTokens: 60, outputTokens: s.longTokens }),

  compare: (entries) => [
    {
      kind: "bars", title: "Thinking tokens", unit: "tokens", better: null,
      items: entries.map((e) => ({ e, value: e.res.raw.think, display: fmt(e.res.raw.think) })),
    },
  ],

  async run(ctx) {
    const r = requireOk(await askWithRetry(ctx, "Thinking · reasoning puzzle", `[session ${nonce()}] ${PUZZLE}`, ctx.settings.longTokens));
    const think = r.reasoningChunks;
    const answer = r.chunks - r.reasoningChunks;
    const correct = CORRECT.test(r.content);
    const thought = think > 0;

    return {
      headline: { label: "Time to answer", value: r.firstContent, display: fmtMs(r.firstContent) },
      verdict: thought
        ? { kind: correct ? "good" : "warn", text: `Thought for ${fmtMs(r.firstContent - r.firstReasoning)} (${fmt(think)} tokens) before answering. Answer ${correct ? "was correct ($0.05)" : "didn't contain the expected $0.05"}.` }
        : { kind: "warn", text: "No separate thinking was detected. Either this model doesn't reason first, or the server doesn't send its thinking (for Ollama, try a thinking model such as qwen3 or deepseek-r1)." },
      metrics: [
        { label: "First thinking token", value: thought ? fmtMs(r.firstReasoning) : "—", sub: "" },
        { label: "First answer token", value: fmtMs(r.firstContent), sub: Number.isFinite(r.firstContent) ? "what a user waits for" : "never reached the answer" },
        { label: "Thinking tokens", value: fmt(think), sub: `${fmt(r.chunks ? (think / r.chunks) * 100 : 0)}% of output` },
        { label: "Answer tokens", value: fmt(answer), sub: correct ? "✓ correct" : "✗ expected $0.05" },
      ],
      charts: [{
        kind: "line", title: "Thinking vs answer tokens over time",
        spec: {
          series: [
            { name: "Thinking", color: COLORS.thinking, points: cumulative(r, "reasoning") },
            { name: "Answer", color: COLORS.answer, points: cumulative(r, "content") },
          ].filter((s) => s.points.length > 1),
          xLabel: "seconds", yLabel: "tokens", xFmt: fmtSeconds, yUnit: "tokens",
        },
      }],
      raw: { firstReasoning: r.firstReasoning, firstContent: r.firstContent, think, answer, correct },
    };
  },
};
