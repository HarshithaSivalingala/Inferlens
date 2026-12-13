// The Plan view: pick questions and a depth, see what the run will cost, start it.

import { DEPTHS, GOALS, LOCAL_PRESETS } from "../config.js";
import { fmt, fmtTokens, plural } from "../core/format.js";
import { benchmark, estimateRun } from "../benchmarks/index.js";
import { endpointById, isRunning, modelInfo, needsKey, persist, runSettings, selectedTests, state } from "../app/state.js";
import { $, GOAL_ICONS, dot, h, methodNote } from "./dom.js";
import { startRun } from "./live.js";

const LONG_DOCUMENT_TESTS = ["prefill", "cache", "needle"];

function costEstimate(perModel) {
  let cost = 0;
  let local = 0;
  let pricesKnown = true;
  for (const l of state.lineup) {
    if (LOCAL_PRESETS.has(endpointById(l.epId)?.preset)) { local++; continue; }
    const m = modelInfo(l.epId, l.model);
    if (!Number.isFinite(m.priceIn)) { pricesKnown = false; continue; }
    cost += (perModel.inputTokens * m.priceIn + perModel.outputTokens * m.priceOut) / 1e6;
  }
  const n = state.lineup.length;
  if (!n) return "—";
  if (local === n) return "Free (runs on your computer)";
  if (!pricesKnown) return local ? "Unknown for cloud models · local ones free" : "Unknown prices";
  const money = cost < 0.01 ? "< $0.01" : "$" + fmt(cost, 2);
  return local ? `${money} · local models free` : money;
}

/** Why the run can't start yet, if anything. */
function blockers(tests) {
  const reasons = [];
  if (!state.lineup.length) reasons.push("Add at least one model to the lineup (left).");
  if (!tests.length) reasons.push("Pick at least one question.");
  const keyless = [...new Set(state.lineup.map((l) => endpointById(l.epId)).filter(needsKey).map((e) => e.name))];
  if (keyless.length) reasons.push(`Paste the API key for ${keyless.join(", ")} in the sidebar (keys are forgotten on reload).`);
  return reasons;
}

// Redrawing while the mouse button is down (the size box loses focus as Start
// run is pressed) would remove the button mid-click, so wait for the release.
let pointerDown = false;
addEventListener("pointerdown", () => (pointerDown = true), true);
addEventListener("pointerup", () => setTimeout(() => (pointerDown = false), 0), true);
function redrawSafely() {
  const redraw = () => { if (state.view === "plan") renderPlan(); };
  if (!pointerDown) return redraw();
  addEventListener("pointerup", () => setTimeout(redraw, 0), { once: true, capture: true });
}

const update = (change) => () => { change(); persist(); renderPlan(); };
const start = () => startRun(selectedTests(), runSettings());
const row = (label, value, wrap) => h("div", { class: "srow" }, h("span", { class: "k" }, label), h("span", { class: "v" + (wrap ? " wrap" : "") }, value));

function goalCards() {
  return h("div", { class: "goals", role: "group", "aria-label": "Questions to answer" }, GOALS.map((g) => {
    const on = state.goals.has(g.id);
    return h("button", { class: "goal", "aria-pressed": String(on), onclick: update(() => (on ? state.goals.delete(g.id) : state.goals.add(g.id))) },
      h("span", { class: "goal-check", "aria-hidden": "true" }),
      h("div", { class: "goal-top" }, h("span", { class: "goal-ic", svg: GOAL_ICONS[g.id] }), h("span", { class: "goal-name" }, g.name)),
      h("div", { class: "goal-q" }, g.question),
      h("div", { class: "goal-tests" }, "Runs: " + g.tests.map((t) => benchmark(t).name).join(" + ")));
  }));
}

function depthSection(settings) {
  const sizeInput = h("input", {
    type: "number", class: "mono-in", min: 512, step: 512, placeholder: "auto: " + settings.maxContext, value: state.ctxOverride,
    // Save on every keystroke so Start run always sees the latest value.
    oninput: (e) => { state.ctxOverride = e.target.value; persist(); },
    onchange: redrawSafely,
  });
  return h("div", { class: "sec" },
    h("div", { class: "sec-h" }, h("div", null, h("h2", null, "Depth"), h("p", null, "How many samples and how big the prompts are."))),
    h("div", { class: "seg", role: "group", "aria-label": "Depth" }, Object.entries(DEPTHS).map(([id, d]) =>
      h("button", { "aria-pressed": String(state.depth === id), onclick: update(() => (state.depth = id)) }, d.label))),
    h("div", { class: "depth-note" }, DEPTHS[state.depth].note, " ",
      `${settings.runs} speed runs · ${settings.maxTokens}-token answers · ${settings.longTokens}-token long answers · load at ${settings.concurrency.join(", ")} users.`),
    h("details", { class: "adv" }, h("summary", null, "Long-document size"),
      h("div", { class: "adv-grid" }, h("label", { class: "f" }, "Largest prompt (tokens)", sizeInput)),
      h("p", { class: "depth-note" }, "Auto uses the smallest context window in your lineup (when the endpoint reports it), capped by the depth. Ollama's default window is 4,096 tokens.")));
}

export function renderPlan() {
  const main = $("main");
  main.innerHTML = "";
  const settings = runSettings();
  const tests = selectedTests();
  const n = state.lineup.length;
  const perModel = estimateRun(tests, settings);
  const cost = costEstimate(perModel);
  const reasons = blockers(tests);
  const disabled = reasons.length > 0 || isRunning();
  const scope = n ? `${plural(n, "model")} × ${plural(tests.length, "test")}` : "Nothing selected yet";

  main.appendChild(h("div", { class: "page-h" }, h("div", null,
    h("h1", null, "What do you want to ", h("em", null, "learn"), " about your models?"),
    h("p", null, "Pick the questions that matter. InferLens sends real prompts, times every token, and writes up what it found."))));

  const left = h("div", null,
    goalCards(),
    h("div", { class: "ep-foot", style: { padding: "10px 0 0" } },
      h("button", { class: "btn sm ghost", onclick: update(() => GOALS.forEach((g) => state.goals.add(g.id))) }, "Select everything"),
      h("button", { class: "btn sm ghost", onclick: update(() => state.goals.clear()) }, "Clear")),
    depthSection(settings));

  const summary = h("div", { class: "panel summary-card" },
    h("h3", null, "Run plan"),
    h("p", { class: "cap" }, scope),
    n ? h("div", { class: "chips", style: { marginBottom: "10px" } }, state.lineup.map((l) => h("span", { class: "chip" }, dot(l.slot), l.model))) : null,
    h("div", { class: "rows" },
      row("Tests", tests.length ? tests.map((t) => benchmark(t).name).join(", ") : "—", true),
      row("Requests", n ? "≈ " + fmt(perModel.requests * n) : "—"),
      row("Input tokens", n ? "≈ " + fmtTokens(perModel.inputTokens * n) : "—"),
      row("Output tokens", n ? "≈ " + fmtTokens(perModel.outputTokens * n) : "—"),
      row("Largest prompt", tests.some((t) => LONG_DOCUMENT_TESTS.includes(t)) ? fmt(settings.maxContext) + " tokens" : "—"),
      row("Estimated cost", cost, true)),
    reasons.length ? h("div", { class: "warn-box" }, reasons.join(" ")) : null,
    h("button", { class: "btn primary lg", disabled, onclick: start }, isRunning() ? "A run is in progress" : "Start run"),
    h("p", { class: "fine" }, "Estimates assume each model answers in full. A warm-up request per model loads it into memory first and isn't measured."));

  main.appendChild(h("div", { class: "plan-layout" }, left, summary));
  // On phones the summary is far down the page, so a pinned bar keeps Start in reach.
  main.appendChild(h("div", { class: "mobile-run" },
    h("div", null,
      h("b", null, n ? `${plural(n, "model")} · ${plural(tests.length, "test")}` : "No models yet"),
      h("span", null, reasons[0] || `≈ ${fmt(perModel.requests * n)} requests · ${cost}`)),
    h("button", { class: "btn primary", disabled, onclick: start }, "Start run")));
  main.appendChild(methodNote());
}
