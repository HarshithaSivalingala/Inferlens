// The Report view: findings, a scorecard, then one section per test.

import { DATE_FORMAT, DEPTHS } from "../config.js";
import { fmt, plural } from "../core/format.js";
import { benchmark } from "../benchmarks/index.js";
import { NEEDLE_DEPTHS } from "../benchmarks/needle.js";
import { entries, findings } from "../app/findings.js";
import { toCsv, toMarkdown } from "../app/export.js";
import { state } from "../app/state.js";
import * as charts from "./charts.js";
import { $, dot, download, emptyState, h, methodNote, seriesColor, toast } from "./dom.js";
import { go } from "./router.js";

const SCORECARD = [
  { test: "speed", label: "First token", lower: true, value: (r) => r.headline.value, show: (r) => r.headline.display },
  { test: "speed", label: "Output speed", value: (r) => r.raw.rate.p50, show: (r) => fmt(r.raw.rate.p50, 0) + " tok/s" },
  { test: "decode", label: "Long-answer speed", value: (r) => r.headline.value, show: (r) => r.headline.display },
  { test: "prefill", label: "Prompt reading", value: (r) => r.headline.value, show: (r) => r.headline.display },
  { test: "needle", label: "Recall", value: (r) => r.raw.accuracy, show: (r) => r.headline.display },
  { test: "cache", label: "Cache speedup", value: (r) => r.headline.value, show: (r) => r.headline.display },
  { test: "thinking", label: "Time to answer", lower: true, value: (r) => r.headline.value, show: (r) => r.headline.display },
  { test: "load", label: "Peak throughput", value: (r) => r.headline.value, show: (r) => r.headline.display },
];

const done = (list) => list.filter((x) => x.res.status === "done");
const duration = (s) => (s >= 60 ? Math.round(s / 60) + " min" : Math.round(s || 0) + " s");

function scrollTo(id) {
  return (event) => {
    event.preventDefault();
    const el = $(id);
    if (el) window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY - 120, behavior: "smooth" });
  };
}

async function copyMarkdown(report) {
  try {
    await navigator.clipboard.writeText(toMarkdown(report));
    toast("Copied the report as Markdown.");
  } catch {
    toast("Couldn't reach the clipboard here.");
  }
}

export function renderReport() {
  const main = $("main");
  main.innerHTML = "";
  const report = state.report;
  if (!report) {
    main.appendChild(emptyState("No report yet", "Reports appear here when a run finishes. Earlier ones are under History.",
      h("button", { class: "btn primary", onclick: () => go("plan") }, "Plan a run")));
    return;
  }
  const tests = report.tests.filter((t) => report.results[t]);
  const day = report.date.slice(0, 10);

  main.appendChild(h("div", { class: "page-h" },
    h("div", null,
      report.status === "stopped" ? h("div", { class: "kicker" }, "Partial report: the run was stopped") : null,
      h("h1", null, plural(report.lineup.length, "model") + ", ", h("em", null, plural(tests.length, "test"))),
      h("p", null, `${new Date(report.date).toLocaleString(undefined, DATE_FORMAT)} · ${DEPTHS[report.depth]?.label || ""} depth · ${fmt(report.requests || 0)} requests in ${duration(report.elapsed)}`),
      h("div", { class: "chips", style: { marginTop: "12px" } }, report.lineup.map((l) =>
        h("span", { class: "chip" }, dot(l.slot), l.model, h("small", { style: { color: "var(--ink-3)", fontFamily: "var(--sans)" } }, l.endpoint))))),
    h("div", { class: "ep-foot" },
      h("button", { class: "btn", onclick: () => copyMarkdown(report) }, "Copy as Markdown"),
      h("button", { class: "btn", onclick: () => download(`inferlens-${day}.json`, JSON.stringify(report, null, 2), "application/json") }, "Download JSON"),
      h("button", { class: "btn", onclick: () => download(`inferlens-${day}.csv`, toCsv(report), "text/csv") }, "Download CSV"),
      h("button", { class: "btn primary", onclick: () => go("plan") }, "New run"))));

  main.appendChild(h("nav", { class: "report-nav", "aria-label": "Report sections" },
    h("a", { href: "#findings", onclick: scrollTo("findings") }, "Findings"),
    h("a", { href: "#scorecard", onclick: scrollTo("scorecard") }, "Scorecard"),
    tests.map((t) => h("a", { href: "#sec-" + t, onclick: scrollTo("sec-" + t) }, benchmark(t).name))));

  main.appendChild(findingsSection(report));
  main.appendChild(scorecard(report));
  for (const t of tests) main.appendChild(testSection(report, t));
  main.appendChild(methodNote());
}

function findingsSection(report) {
  const list = findings(report);
  const icon = { good: "✓", warn: "!", info: "i" };
  const part = (p) => (typeof p === "string" ? p : p.m ? h("span", { class: "m" }, p.m) : h("b", { class: "num" }, p.v));
  return h("section", { class: "sec", id: "findings" },
    h("div", { class: "sec-h" }, h("div", null, h("h2", null, "Findings"), h("p", null, "What the numbers mean, in plain words."))),
    h("div", { class: "panel" }, h("div", { class: "findings" }, list.length
      ? list.map((f) => h("div", { class: "finding" },
        h("span", { class: "f-ic " + f.kind, "aria-hidden": "true" }, icon[f.kind]),
        h("div", null, h("div", { class: "area" }, f.area), h("p", null, f.parts.flat().map(part)))))
      : h("p", { class: "muted" }, "Nothing finished, so there's nothing to report."))));
}

function scorecard(report) {
  const columns = SCORECARD.filter((c) => report.results[c.test]);
  const result = (c, l) => report.results[c.test]?.[l.key];
  const bests = columns.map((c) => {
    const values = report.lineup.map((l) => result(c, l)).filter((r) => r?.status === "done").map(c.value).filter(Number.isFinite);
    return values.length > 1 ? (c.lower ? Math.min(...values) : Math.max(...values)) : NaN;
  });
  const cell = (c, l, i) => {
    const r = result(c, l);
    if (!r) return h("td", { class: "n muted" }, "—");
    if (r.status !== "done") return h("td", { class: "n fail", title: r.error || "" }, "failed");
    return h("td", { class: "n" + (c.value(r) === bests[i] ? " best" : "") }, c.show(r));
  };
  const table = h("table", null,
    h("thead", null, h("tr", null, h("th", null, "Model"), columns.map((c) => h("th", { class: "r" }, c.label, c.lower ? " ↓" : " ↑")))),
    h("tbody", null, report.lineup.map((l) => h("tr", null,
      h("td", null, h("div", { class: "mcell" }, dot(l.slot), l.model, h("small", null, l.endpoint))),
      columns.map((c, i) => cell(c, l, i))))));
  return h("section", { class: "sec", id: "scorecard" },
    h("div", { class: "sec-h" }, h("div", null, h("h2", null, "Scorecard"), h("p", null, "↓ lower is better, ↑ higher is better. The best value in each column is marked."))),
    h("div", { class: "panel" }, h("div", { class: "tbl-wrap" }, table)));
}

/** Horizontal bars, best first. Failed models are listed at the bottom. */
function rankedBars(title, items, better, unit) {
  const ok = items.filter((x) => Number.isFinite(x.value)).sort((a, b) => (better === "lower" ? a.value - b.value : b.value - a.value));
  const failed = items.filter((x) => !Number.isFinite(x.value));
  const max = Math.max(...ok.map((x) => x.value), 0) || 1;
  const caption = better === "lower" ? "Lower is better" : better === "higher" ? "Higher is better" : unit || "";
  return h("div", { class: "panel" }, h("h3", null, title), h("p", { class: "cap" }, caption),
    h("div", { class: "ranked" },
      ok.map((x, i) => h("div", { class: "rk" },
        h("span", { class: "nm", title: x.name }, dot(x.slot), x.name),
        h("div", { class: "track" }, h("div", { class: "fill", style: { width: Math.max(1.5, (x.value / max) * 100) + "%", background: seriesColor(x.slot) } })),
        h("span", { class: "val" }, x.display, i === 0 && ok.length > 1 && better ? h("span", { class: "top" }, "BEST") : null))),
      failed.map((x) => h("div", { class: "rk fail" },
        h("span", { class: "nm" }, dot(x.slot), x.name), h("div", { class: "track" }),
        h("span", { class: "val", title: x.error || "" }, x.error ? "failed" : "n/a")))));
}

function testSection(report, testId) {
  const test = benchmark(testId);
  const all = entries(report, testId);
  const finished = done(all);
  const section = h("section", { class: "sec", id: "sec-" + testId },
    h("div", { class: "sec-h" }, h("div", null, h("h2", null, test.name), h("p", null, test.about))));

  const blocks = [rankedBars(finished[0]?.res.headline.label || test.name, all.map((x) => ({
    name: x.name, slot: x.slot, error: x.res.error,
    value: x.res.status === "done" ? x.res.headline.value : NaN,
    display: x.res.status === "done" ? x.res.headline.display : "",
  })), test.better)];

  const draws = [];
  if (finished.length && test.compare) {
    let extra = [];
    try { extra = test.compare(finished.map((x) => ({ ...x, color: seriesColor(x.slot) }))); } catch { /* older report shape */ }
    for (const block of extra) {
      if (block.kind === "bars") {
        blocks.push(rankedBars(block.title, block.items.map((it) => ({ name: it.e.name, slot: it.e.slot, value: it.value, display: it.display })), block.better, block.unit));
      } else if (block.kind === "needle") {
        blocks.push(needleGrid(block.entries));
      } else if (block.kind === "line") {
        const box = h("div");
        blocks.push(h("div", { class: "panel" }, h("h3", null, block.title), h("p", { class: "cap" }, "Hover for values"), box));
        draws.push(() => charts.line(box, { ...block.spec, title: block.title }));
      }
    }
  }
  section.appendChild(h("div", { class: "grid-2" }, blocks));
  section.appendChild(detailsPanel(all));
  // Charts measure their container, so draw them once they're in the page.
  setTimeout(() => draws.forEach((draw) => draw()), 0);
  return section;
}

function needleGrid(list) {
  const grid = h("div", { class: "needle", style: { gridTemplateColumns: `minmax(90px, 200px) repeat(${NEEDLE_DEPTHS.length}, minmax(36px, 1fr))` } });
  grid.appendChild(h("span"));
  for (const d of NEEDLE_DEPTHS) grid.appendChild(h("span", { class: "h" }, d + "%"));
  for (const x of list) {
    grid.appendChild(h("span", { class: "m", title: x.name }, dot(x.slot), x.name));
    for (const d of NEEDLE_DEPTHS) {
      const r = x.res.raw.rows.find((y) => y.depth === d);
      const kind = !r ? "na" : r.found ? "hit" : "miss";
      const title = r ? (r.found ? "Found" : "Missed. Answer: " + (r.answer || "(empty)")) : "";
      grid.appendChild(h("span", { class: "cell " + kind, title }, { na: "·", hit: "✓", miss: "✗" }[kind]));
    }
  }
  return h("div", { class: "panel" }, h("h3", null, "Found at each depth"),
    h("p", { class: "cap" }, "Columns are how far into the document the fact was hidden."), h("div", { class: "tbl-wrap" }, grid));
}

/** Per-model details, drawn the first time each is opened. */
function detailsPanel(list) {
  const panel = h("div", { class: "panel", style: { marginTop: "14px", paddingTop: "6px", paddingBottom: "6px" } });
  for (const x of list) {
    const details = h("details", { class: "details" },
      h("summary", null, dot(x.slot), x.name, x.res.status !== "done" ? h("small", { style: { color: "var(--crit)", fontFamily: "var(--sans)" } }, "failed") : null));
    const body = h("div", { class: "body" });
    details.appendChild(body);
    details.addEventListener("toggle", () => {
      if (!details.open || body.childElementCount) return;
      fillDetails(body, x.res);
    });
    panel.appendChild(details);
  }
  return panel;
}

function fillDetails(body, r) {
  if (r.status !== "done") return body.appendChild(h("div", { class: "err-box" }, r.error || r.status));
  if (r.verdict) body.appendChild(h("div", { class: "verdict " + r.verdict.kind }, r.verdict.text));
  body.appendChild(h("div", { class: "metrics" }, r.metrics.map((m) =>
    h("div", { class: "metric" }, h("div", { class: "l" }, m.label), h("div", { class: "v" }, m.value), h("div", { class: "s" }, m.sub || "")))));
  if (r.charts?.length) {
    const wrap = h("div", { class: "charts" });
    body.appendChild(wrap);
    for (const chart of r.charts) {
      const box = h("div");
      wrap.appendChild(h("div", null, h("p", { class: "chart-t" }, chart.title), box));
      charts[chart.kind](box, { ...chart.spec, title: chart.title });
    }
  }
  if (r.table) {
    body.appendChild(h("div", { class: "tbl-wrap", style: { marginTop: "12px" } }, h("table", null,
      h("thead", null, h("tr", null, r.table.cols.map((c) => h("th", null, c)))),
      h("tbody", null, r.table.rows.map((row) => h("tr", null, row.map((v) => h("td", { class: typeof v === "number" ? "n" : "" }, v))))))));
  }
  if (r.note) body.appendChild(h("p", { class: "note" }, r.note));
}
