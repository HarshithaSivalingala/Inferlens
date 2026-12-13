// App state and persistence. Everything except API keys and the current run is
// saved to localStorage under "inferlens.*".

import { DEFAULT_GOALS, DEPTHS, GOALS, PRESETS, REPORTS_KEPT } from "../config.js";
import { BENCHMARKS } from "../benchmarks/index.js";

const PREFIX = "inferlens.";

export const store = {
  get(key, fallback) {
    try {
      const v = localStorage.getItem(PREFIX + key);
      return v ? JSON.parse(v) : fallback;
    } catch {
      return fallback;
    }
  },
  set(key, value) {
    try { localStorage.setItem(PREFIX + key, JSON.stringify(value)); } catch { /* storage full or blocked */ }
  },
};

export const state = {
  view: "plan",
  endpoints: store.get("endpoints", null),
  lineup: store.get("lineup", []),
  goals: new Set(store.get("goals", DEFAULT_GOALS)),
  depth: store.get("depth", "standard"),
  ctxOverride: store.get("ctxOverride", ""),
  adding: false,
  draft: null, // the Add endpoint form, kept across sidebar redraws
  run: null,
  report: null,
  reports: store.get("reports", []),
  abort: null,
};

/** endpoint id -> API key. Held in memory; saved only when the user ticks Remember. */
export const keys = {};

export function persist() {
  store.set("endpoints", state.endpoints.map((e) => ({
    ...e,
    apiKey: e.remember ? keys[e.id] || "" : "",
    status: e.status === "busy" ? "idle" : e.status,
  })));
  store.set("lineup", state.lineup);
  store.set("goals", [...state.goals]);
  store.set("depth", state.depth);
  store.set("ctxOverride", state.ctxOverride);
}

export function saveReports() {
  state.reports = state.reports.slice(0, REPORTS_KEPT);
  try {
    localStorage.setItem(PREFIX + "reports", JSON.stringify(state.reports));
  } catch {
    // Reports carry chart data and can fill storage; keep fewer.
    state.reports = state.reports.slice(0, 5);
    store.set("reports", state.reports);
  }
}

export const uid = () => Math.random().toString(36).slice(2, 9);
export const isRunning = () => state.run?.status === "running";
export const endpointById = (id) => state.endpoints.find((e) => e.id === id);
export const modelInfo = (endpointId, model) => endpointById(endpointId)?.models.find((m) => m.id === model) || {};

/** A provider that needs a key but has none (keys are forgotten on reload unless remembered). */
export const needsKey = (ep) => Boolean(ep && PRESETS[ep.preset]?.key && ep.preset !== "custom" && !keys[ep.id]);

export const connectionFor = (ep, model) => ({ baseUrl: ep.baseUrl, apiKey: keys[ep.id] || "", model });

/** Benchmark ids for the selected questions, in run order. */
export const selectedTests = () =>
  BENCHMARKS.filter((b) => GOALS.some((g) => state.goals.has(g.id) && g.tests.includes(b.id))).map((b) => b.id);

/** Run settings for the chosen depth, sized to the smallest context window in the lineup. */
export function runSettings() {
  const depth = DEPTHS[state.depth];
  let maxContext = depth.ctxCap;
  for (const l of state.lineup) {
    const ep = endpointById(l.epId);
    const info = modelInfo(l.epId, l.model);
    const limit = Number.isFinite(info.context) ? info.context : ep ? PRESETS[ep.preset].ctx : 8192;
    maxContext = Math.min(maxContext, limit);
  }
  const override = parseInt(state.ctxOverride, 10);
  if (Number.isFinite(override) && override >= 512) maxContext = override;
  return { runs: depth.runs, maxTokens: depth.maxTokens, longTokens: depth.longTokens, maxContext, concurrency: [...depth.concurrency] };
}
