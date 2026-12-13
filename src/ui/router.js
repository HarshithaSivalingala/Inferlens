// Switches between the four views and keeps the top bar in sync.
// Views register themselves from main.js, which keeps this module free of
// imports from the views (and the views free of import cycles).

import { isRunning, state } from "../app/state.js";
import { $, h } from "./dom.js";

const VIEWS = [["plan", "Plan"], ["live", "Live"], ["report", "Report"], ["history", "History"]];
const renderers = {};
let renderSidebar = () => {};

export function registerViews(views, sidebar) {
  Object.assign(renderers, views);
  renderSidebar = sidebar;
}

export function go(view, { replaceHash = true } = {}) {
  if (!renderers[view]) view = "plan";
  state.view = view;
  document.body.dataset.view = view;
  if (view === "plan") renderSidebar();
  renderers[view]();
  renderTopBar();
  if (replaceHash && location.hash !== "#" + view) history.replaceState(null, "", "#" + view);
  window.scrollTo({ top: 0 });
}

/** Redraws a view only if it's the one on screen. */
export function refresh(view) {
  if (state.view === view) renderers[view]();
}

export function renderTopBar() {
  const nav = $("views");
  if (!nav.childElementCount) {
    for (const [id, label] of VIEWS) nav.appendChild(h("button", { class: "view-btn", "data-v": id, onclick: () => go(id) }, label, h("span", { class: "n" })));
  }
  const running = isRunning();
  for (const button of nav.children) {
    const id = button.dataset.v;
    if (state.view === id) button.setAttribute("aria-current", "page");
    else button.removeAttribute("aria-current");
    button.querySelector(".n").textContent =
      id === "history" && state.reports.length ? String(state.reports.length)
        : id === "live" && running ? `${state.run.done}/${state.run.total}`
          : "";
  }
  $("runPill").hidden = !running || state.view === "live";
  if (running) $("runPillText").textContent = `Running ${state.run.done}/${state.run.total}`;
}
