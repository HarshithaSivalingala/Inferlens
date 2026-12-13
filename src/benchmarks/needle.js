import { summarize } from "../core/stats.js";
import { fmt, fmtMs } from "../core/format.js";
import { COLORS, askWithRetry, filler, nonce, requireOk } from "./shared.js";

export const NEEDLE_DEPTHS = [0, 25, 50, 75, 100];
const ADJECTIVES = ["amber", "silent", "copper", "violet", "northern", "hollow", "brisk", "crimson"];
const NOUNS = ["otter", "lantern", "harbor", "falcon", "meadow", "anchor", "comet", "willow"];

const documentSize = (maxContext) => Math.floor(maxContext * 0.7);
// Thinking models reason before they answer, so leave room for that.
const answerBudget = (s) => Math.max(512, s.longTokens);
const pick = (list) => list[Math.floor(Math.random() * list.length)];
const passphrase = () => `${pick(ADJECTIVES)}-${pick(NOUNS)}-${1000 + Math.floor(Math.random() * 9000)}`;

function resultLabel(row) {
  if (row.found) return "✓ Found";
  if (row.inReasoning) return "✗ Only in thinking";
  if (row.ranOut) return "✗ Still thinking at the token limit";
  return "✗ Missed";
}

export default {
  id: "needle",
  name: "Needle",
  about:
    "Buries a random passphrase at five depths in a long document and asks for it back. Models often miss facts in the middle of long contexts (“lost in the middle”).",
  better: "higher",

  estimate: (s) => ({ requests: NEEDLE_DEPTHS.length, inputTokens: NEEDLE_DEPTHS.length * documentSize(s.maxContext), outputTokens: NEEDLE_DEPTHS.length * 24 }),

  compare: (entries) => [{ kind: "needle", title: "Found at each depth", entries }],

  async run(ctx) {
    const size = documentSize(ctx.settings.maxContext);
    const rows = [];
    for (let i = 0; i < NEEDLE_DEPTHS.length; i++) {
      ctx.progress(i / NEEDLE_DEPTHS.length);
      const secret = passphrase();
      const sentences = filler(size, i + 2);
      sentences.splice(Math.round((NEEDLE_DEPTHS[i] / 100) * sentences.length), 0, `The secret passphrase is "${secret}".`);
      const prompt = `[session ${nonce()}]\n${sentences.join(" ")}\n\nWhat is the secret passphrase mentioned in the text above? Reply with the passphrase only.`;
      const r = requireOk(await askWithRetry(ctx, `Needle · ${NEEDLE_DEPTHS[i]}% deep`, prompt, answerBudget(ctx.settings)));

      const found = r.content.toLowerCase().includes(secret);
      rows.push({
        depth: NEEDLE_DEPTHS[i], pass: secret, found,
        inReasoning: !found && r.reasoning.toLowerCase().includes(secret),
        ranOut: !found && !r.content.trim() && Boolean(r.reasoning),
        ttft: r.ttft, e2e: r.e2e, answer: r.content.trim().slice(0, 80), tokens: r.promptTokens,
      });
    }

    const hits = rows.filter((x) => x.found).length;
    const accuracy = hits / rows.length;
    const ollamaHint = ctx.conn.baseUrl.includes("11434") ? ", or Ollama's context window is smaller than the Max context setting" : "";

    return {
      headline: { label: "Needle recall", value: accuracy, display: `${hits}/${rows.length}` },
      verdict: accuracy === 1
        ? { kind: "good", text: `Found the passphrase at every depth in a ~${fmt(rows[0].tokens)}-token document.` }
        : { kind: accuracy >= 0.6 ? "warn" : "crit", text: `Missed the passphrase ${rows.length - hits} of ${rows.length} times. Long-context recall is unreliable at this length${ollamaHint}.` },
      metrics: [
        { label: "Recall", value: `${hits} / ${rows.length}`, sub: `~${fmt(rows[0].tokens)}-token document` },
        { label: "Avg. time to first token", value: fmtMs(summarize(rows.map((x) => x.ttft)).mean), sub: "reading the whole document" },
        { label: "Avg. total time", value: fmtMs(summarize(rows.map((x) => x.e2e)).mean), sub: "" },
      ],
      charts: [{
        kind: "bar", title: "Total time by needle depth (✓ found, ✗ missed)",
        spec: {
          series: [{ name: "Found", color: COLORS.good }, { name: "Missed", color: COLORS.bad }],
          bars: rows.map((x) => ({
            label: `${x.depth}%`, value: x.e2e, color: x.found ? COLORS.good : COLORS.bad, prefix: x.found ? "✓ " : "✗ ",
            note: x.found ? "Found" : `Missed. Answer: “${x.answer || "(empty)"}”`,
          })),
          yLabel: "total time (ms)", yUnit: "ms", yFmt: fmtMs,
        },
      }],
      table: {
        cols: ["Depth", "Result", "Expected", "Answer", "TTFT"],
        rows: rows.map((x) => [`${x.depth}%`, resultLabel(x), x.pass, x.answer || "(empty)", fmtMs(x.ttft)]),
      },
      raw: { rows, accuracy },
    };
  },
};
