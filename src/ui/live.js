// The Live view: the current answer streaming, progress per model, and a waterfall of every request.

import { DATE_FORMAT } from "../config.js";
import { fmt, fmtMs, plural } from "../core/format.js";
import { benchmark } from "../benchmarks/index.js";
import { createRun, executeRun, hasResults, toReport } from "../app/runner.js";
import { isRunning, saveReports, state } from "../app/state.js";
import { $, dot, emptyState, h, seriesColor, toast } from "./dom.js";
import { go, renderTopBar } from "./router.js";
import { renderSidebar } from "./sidebar.js";

const WATERFALL_ROWS = 40;
const CELL_STATES = { run: "run", done: "done", fail: "fail", skip: "skip" };
const CELL_MARKS = { done: "✓", fail: "✗", skip: "–" };

let dirty = false;
let ticking = false;
const markDirty = () => { dirty = true; };

export async function startRun(tests, settings) {
  if (isRunning()) return;
  const run = createRun(tests, settings);
  state.run = run;
  state.abort = new AbortController();
  go("live");
  startTicker();

  await executeRun(run, state.abort.signal, markDirty);

  state.abort = null;
  const finished = hasResults(run);
  if (finished) {
    state.reports.unshift(toReport(run));
    saveReports();
    state.report = state.reports[0];
  }
  renderTopBar();
  renderSidebar();
  if (finished) {
    go("report");
    toast(run.status === "stopped" ? "Stopped. The report covers what finished." : "Run complete.");
  } else {
    renderLive();
    toast("Stopped before anything finished.");
  }
}

/** Redraws at most once per frame while a run is going. */
function startTicker() {
  if (ticking) return;
  ticking = true;
  const loop = () => {
    const run = state.run;
    if (state.view === "live" && run && (dirty || run.status === "running")) updateLive();
    dirty = false;
    renderTopBar();
    if (run?.status === "running") requestAnimationFrame(loop);
    else {
      ticking = false;
      if (state.view === "live") updateLive();
    }
  };
  requestAnimationFrame(loop);
}

export function renderLive() {
  const main = $("main");
  main.innerHTML = "";
  if (!state.run) {
    main.appendChild(emptyState("Nothing running",
      "Plan a run and start it. Every request will show up here as it happens: how long it waited, and how long it streamed.",
      h("button", { class: "btn primary", onclick: () => go("plan") }, "Go to Plan")));
    return;
  }

  main.appendChild(h("div", { class: "page-h" },
    h("div", null,
      h("div", { class: "kicker", id: "lvKicker" }),
      h("h1", { id: "lvTitle" }, "Running"),
      h("p", null, "Every request, as it happens. The hatched part of each bar is waiting for the first token; the solid part is streaming.")),
    h("div", { class: "ep-foot" },
      h("button", { class: "btn danger", id: "lvStop", onclick: () => state.abort?.abort() }, "Stop run"),
      h("button", { class: "btn primary", id: "lvReport", hidden: true, onclick: () => go("report") }, "Open report"))));

  const stat = (id, initial, label) => h("div", { class: "stat" }, h("b", { id }, initial), h("small", null, label));
  main.appendChild(h("div", { class: "now-panel" },
    h("div", { class: "now" },
      h("div", null,
        h("div", { class: "now-title" }, h("span", { class: "dot", id: "nowDot" }), h("span", { id: "nowTitle" }, "Preparing…")),
        h("div", { class: "now-text", id: "nowText" })),
      h("div", { class: "stats" }, stat("nowTtft", "—", "first token"), stat("nowTok", "0", "tokens"), stat("nowRate", "—", "tok/s"))),
    h("div", { class: "progress" }, h("div", { id: "lvBar" })),
    h("div", { class: "live-meta" },
      h("span", null, "Step ", h("b", { id: "lvStep" }, "0/0")),
      h("span", null, "Requests ", h("b", { id: "lvReq" }, "0")),
      h("span", null, "Elapsed ", h("b", { id: "lvTime" }, "0s")))));

  main.appendChild(h("div", { class: "sec" },
    h("div", { class: "sec-h" }, h("div", null, h("h2", null, "Progress by model"), h("p", null, "Each square is one test for one model."))),
    h("div", { class: "panel" }, h("div", { class: "status-grid", id: "lvGrid" }))));

  main.appendChild(h("div", { class: "sec" },
    h("div", { class: "sec-h" }, h("div", null, h("h2", null, "Request waterfall"), h("p", null, "Newest first. Bars share one time scale, so longer bars took longer."))),
    h("div", { class: "panel" },
      h("div", { class: "wf" },
        h("div", { class: "wf-head" }, h("span", null, "Request"), h("span", null, "Timeline"), h("span", { class: "r" }, "First token"), h("span", { class: "r" }, "Total"), h("span", { class: "r" }, "Tokens")),
        h("div", { id: "wfRows" })),
      h("div", { class: "wf-legend" },
        h("span", null, h("i", { style: { background: "repeating-linear-gradient(135deg, var(--line-2) 0 3px, transparent 3px 6px)", border: "1px solid var(--line-2)" } }), "waiting for first token"),
        h("span", null, h("i", { style: { background: "var(--c1)" } }), "streaming (model colour)"),
        h("span", { id: "wfMore" })))));
  updateLive();
}

function updateLive() {
  const run = state.run;
  if (!run || !$("lvTitle")) return;
  const running = run.status === "running";
  const elapsed = running ? (performance.now() - run.started) / 1000 : run.elapsed;

  $("lvKicker").textContent = running ? "" : new Date(run.date).toLocaleString(undefined, DATE_FORMAT);
  $("lvKicker").hidden = running;
  const title = $("lvTitle");
  title.textContent = "";
  if (running) title.append("Testing ", h("em", null, plural(run.lineup.length, "model")));
  else title.append("Run ", h("em", null, run.status === "stopped" ? "stopped" : "finished"));
  $("lvStop").hidden = !running;
  $("lvReport").hidden = running || state.report?.id !== run.id;
  $("lvBar").style.width = ((run.done + Math.min(1, run.frac)) / (run.total || 1)) * 100 + "%";
  $("lvStep").textContent = `${Math.min(run.done + (running ? 1 : 0), run.total)}/${run.total}`;
  $("lvReq").textContent = fmt(run.requests.length);
  $("lvTime").textContent = elapsed >= 60 ? `${Math.floor(elapsed / 60)}m ${Math.round(elapsed % 60)}s` : `${Math.round(elapsed)}s`;

  updateNowPanel(run.now, running);
  updateStatusGrid(run);
  updateWaterfall(run);
}

function updateNowPanel(now, running) {
  $("nowDot").style.background = now ? seriesColor(now.slot) : "var(--ink-3)";
  $("nowTitle").textContent = now ? `${now.model} · ${now.test}${now.step ? " · " + now.step : ""}` : running ? "Preparing…" : "Done";
  $("nowTtft").textContent = now && Number.isFinite(now.ttft) ? fmtMs(now.ttft) : "—";
  $("nowTok").textContent = now ? fmt(now.n) : "0";
  const rate = now?.n > 1 ? (now.n - 1) / ((now.t - now.ttft) / 1000) : NaN;
  $("nowRate").textContent = Number.isFinite(rate) ? fmt(rate, rate < 100 ? 1 : 0) : "—";
  const text = $("nowText");
  text.innerHTML = "";
  if (now?.text) text.appendChild(h("span", { class: now.kind === "reasoning" ? "r" : "" }, now.text.slice(-320)));
}

function updateStatusGrid(run) {
  const grid = $("lvGrid");
  grid.innerHTML = "";
  grid.style.gridTemplateColumns = `minmax(110px, 230px) repeat(${run.tests.length}, minmax(48px, 1fr))`;
  grid.appendChild(h("span"));
  for (const id of run.tests) grid.appendChild(h("span", { class: "h" }, benchmark(id).name));
  for (const l of run.lineup) {
    grid.appendChild(h("span", { class: "m", title: l.model }, dot(l.slot), l.model));
    for (const id of run.tests) {
      const cell = run.cells[`${id}|${l.key}`];
      grid.appendChild(h("span", { class: "st " + (CELL_STATES[cell] || ""), title: cell || "queued" }, CELL_MARKS[cell] || ""));
    }
  }
}

function updateWaterfall(run) {
  const now = performance.now();
  const recent = run.requests.slice(-WATERFALL_ROWS).reverse();
  const duration = (r) => (Number.isFinite(r.end) ? r.end : now - r.t0);
  const scale = Math.max(500, ...recent.map(duration));
  const rows = $("wfRows");
  rows.innerHTML = "";
  for (const r of recent) {
    const d = duration(r);
    const wait = Number.isFinite(r.ttft) ? r.ttft : d;
    rows.appendChild(h("div", { class: "wf-row" + (r.error ? " err" : "") },
      h("div", { class: "lbl", title: r.error || "" }, dot(r.slot), h("span", null, r.test || "warm-up", " ", h("small", null, r.label || ""))),
      h("div", { class: "wf-bar" },
        h("div", { class: "wf-wait", style: { width: (wait / scale) * 100 + "%" } }),
        Number.isFinite(r.ttft)
          ? h("div", { class: "wf-stream", style: { left: (r.ttft / scale) * 100 + "%", width: Math.max(0.4, ((d - r.ttft) / scale) * 100) + "%", background: seriesColor(r.slot) } })
          : null),
      h("span", { class: "n" }, Number.isFinite(r.ttft) ? fmtMs(r.ttft) : Number.isFinite(r.end) ? "—" : "…"),
      h("span", { class: "n" + (r.error ? " e" : "") }, r.error ? "failed" : fmtMs(d)),
      h("span", { class: "n tok" }, fmt(r.tokens))));
  }
  $("wfMore").textContent = run.requests.length > WATERFALL_ROWS ? `Showing the latest ${WATERFALL_ROWS} of ${fmt(run.requests.length)} requests.` : "";
}
