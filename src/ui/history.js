// The History view: saved reports, import and delete.

import { DATE_FORMAT, DEPTHS, REPORTS_KEPT } from "../config.js";
import { benchmark } from "../benchmarks/index.js";
import { isReport } from "../app/runner.js";
import { saveReports, state, uid } from "../app/state.js";
import { $, dot, emptyState, h, toast } from "./dom.js";
import { go, renderTopBar } from "./router.js";

const CONFIRM_MS = 3000;

function importReport(file) {
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const report = JSON.parse(reader.result);
      if (!isReport(report)) throw new Error("not an InferLens report");
      report.id ||= uid();
      state.reports = [report, ...state.reports.filter((r) => r.id !== report.id)];
      saveReports();
      state.report = report;
      go("report");
      toast("Report imported.");
    } catch (err) {
      toast("Couldn't import: " + err.message);
    }
  };
  reader.readAsText(file);
}

/** Deleting takes two clicks; the button resets if the second doesn't come. */
function deleteButton(report) {
  const button = h("button", { class: "btn sm ghost", title: "Delete this report" }, "Delete");
  button.addEventListener("click", () => {
    if (button.dataset.sure !== "1") {
      button.dataset.sure = "1";
      button.textContent = "Click again to delete";
      button.classList.add("danger");
      setTimeout(() => {
        if (!button.isConnected) return;
        button.dataset.sure = "";
        button.textContent = "Delete";
        button.classList.remove("danger");
      }, CONFIRM_MS);
      return;
    }
    state.reports = state.reports.filter((r) => r.id !== report.id);
    if (state.report?.id === report.id) state.report = state.reports[0] || null;
    saveReports();
    renderHistory();
    renderTopBar();
  });
  return button;
}

export function renderHistory() {
  const main = $("main");
  main.innerHTML = "";
  const picker = h("input", {
    type: "file", accept: ".json,application/json", hidden: true,
    onchange: (e) => {
      if (e.target.files[0]) importReport(e.target.files[0]);
      e.target.value = "";
    },
  });
  main.appendChild(h("div", { class: "page-h" },
    h("div", null,
      h("h1", null, "Past ", h("em", null, "reports")),
      h("p", null, `The last ${REPORTS_KEPT} reports are kept in this browser. Export one to keep it longer or to share it.`)),
    h("div", { class: "ep-foot" }, h("button", { class: "btn", onclick: () => picker.click() }, "Import report"), picker)));

  if (!state.reports.length) {
    main.appendChild(emptyState("No reports yet", "Finished runs show up here.", null));
    return;
  }
  main.appendChild(h("div", { class: "panel" }, state.reports.map((r) => h("div", { class: "hist-row" },
    h("div", null,
      h("div", { class: "t" }, (r.tests || []).map((t) => benchmark(t)?.name || t).join(" · ")),
      h("div", { class: "d" }, `${new Date(r.date).toLocaleString(undefined, DATE_FORMAT)} · ${DEPTHS[r.depth]?.label || ""}${r.status === "stopped" ? " · partial" : ""}`),
      h("div", { class: "chips" }, r.lineup.map((l) => h("span", { class: "chip" }, dot(l.slot), l.model)))),
    h("div", { class: "hist-actions" },
      h("button", { class: "btn sm", onclick: () => { state.report = r; go("report"); } }, "Open"),
      deleteButton(r))))));
}
