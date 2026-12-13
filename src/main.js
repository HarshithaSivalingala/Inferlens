// Entry point: restores saved state, wires up the shell and shows the first view.

import { endpointById, keys, persist, state, store } from "./app/state.js";
import { $ } from "./ui/dom.js";
import { go, registerViews } from "./ui/router.js";
import { loadModels, renderSidebar } from "./ui/sidebar.js";
import { renderPlan } from "./ui/plan.js";
import { renderLive } from "./ui/live.js";
import { renderReport } from "./ui/report.js";
import { renderHistory } from "./ui/history.js";

function restore() {
  // Start empty. Older versions added a simulated Demo endpoint; drop it if it's still saved.
  state.endpoints = (Array.isArray(state.endpoints) ? state.endpoints : []).filter((ep) => ep.preset !== "demo");
  // Remembered keys move into memory; they're written back only on persist().
  for (const ep of state.endpoints) {
    if (ep.apiKey) keys[ep.id] = ep.apiKey;
    delete ep.apiKey;
    ep.models ||= [];
  }
  state.lineup = state.lineup.filter((l) => endpointById(l.epId));
  state.report = state.reports[0] || null;
}

function toggleTheme() {
  const root = document.documentElement;
  const dark = root.dataset.theme ? root.dataset.theme === "dark" : matchMedia("(prefers-color-scheme: dark)").matches;
  root.dataset.theme = dark ? "light" : "dark";
  store.set("theme", root.dataset.theme);
}

restore();
registerViews({ plan: renderPlan, live: renderLive, report: renderReport, history: renderHistory }, renderSidebar);
$("themeBtn").addEventListener("click", toggleTheme);
$("runPill").addEventListener("click", () => go("live"));
addEventListener("hashchange", () => go(location.hash.slice(1), { replaceHash: false }));
persist();
renderSidebar();
go(location.hash.slice(1) || "plan");
// List models for endpoints we haven't listed yet.
for (const ep of state.endpoints) if (!ep.models.length) loadModels(ep);
