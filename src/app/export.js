// Report exports: CSV for spreadsheets, Markdown for pasting into issues and docs.

import { benchmark } from "../benchmarks/index.js";
import { findingText, findings } from "./findings.js";

const quote = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;

export function toCsv(report) {
  const rows = [["model", "endpoint", "test", "metric", "value", "detail", "status"]];
  for (const testId of report.tests) {
    const name = benchmark(testId).name;
    for (const l of report.lineup) {
      const r = report.results[testId]?.[l.key];
      if (!r) continue;
      if (r.status !== "done") {
        rows.push([l.model, l.endpoint, name, "", "", r.error, r.status]);
        continue;
      }
      rows.push([l.model, l.endpoint, name, r.headline.label, r.headline.display, "", "done"]);
      for (const m of r.metrics) rows.push([l.model, l.endpoint, name, m.label, m.value, m.sub || "", "done"]);
    }
  }
  return rows.map((row) => row.map(quote).join(",")).join("\n");
}

export function toMarkdown(report) {
  const lines = [`## InferLens report · ${new Date(report.date).toLocaleDateString()}`, ""];
  for (const f of findings(report)) lines.push("- " + findingText(f, (m) => "`" + m + "`", (v) => "**" + v + "**"));
  lines.push("", "| Model | " + report.tests.map((t) => benchmark(t).name).join(" | ") + " |");
  lines.push("|---|" + report.tests.map(() => "---:").join("|") + "|");
  for (const l of report.lineup) {
    const cells = report.tests.map((t) => {
      const r = report.results[t]?.[l.key];
      return !r ? "—" : r.status === "done" ? r.headline.display : "failed";
    });
    lines.push(`| \`${l.model}\` | ${cells.join(" | ")} |`);
  }
  return lines.join("\n");
}
