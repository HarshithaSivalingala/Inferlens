// The sidebar: the lineup of models being compared, and the endpoints they come from.

import { MAX_LINEUP, PRESETS } from "../config.js";
import { listModels } from "../core/client.js";
import { fmt, fmtContext } from "../core/format.js";
import { connectionFor, endpointById, isRunning, keys, needsKey, persist, state, uid } from "../app/state.js";
import { $, RELOAD_ICON, escapeHtml, h, seriesColor, toast } from "./dom.js";
import { go, refresh } from "./router.js";

const MAX_LISTED_MODELS = 300;

/** Redraws the sidebar and, if it's showing, the plan (whose numbers depend on the lineup). */
function changed() {
  persist();
  renderSidebar();
  refresh("plan");
}

export function renderSidebar() {
  const side = $("side");
  side.innerHTML = "";
  side.append(lineupSection(), endpointsSection(),
    h("p", { class: "side-note" }, "Requests go straight from this browser to your endpoints. Keys stay in memory unless you choose to remember them."));
}

function lineupSection() {
  const section = h("section", { class: "side-sec" },
    h("div", { class: "side-h" }, h("h2", null, "Lineup"), h("span", { class: "count" }, `${state.lineup.length}/${MAX_LINEUP}`)));
  if (!state.lineup.length) {
    section.appendChild(h("div", { class: "lineup-empty" }, "Tick models below to compare them."));
  } else {
    section.appendChild(h("div", { class: "lineup" }, state.lineup.map((l) =>
      h("div", { class: "lineup-item" },
        h("span", { class: "bar", "aria-hidden": "true", style: { background: seriesColor(l.slot) } }),
        h("div", null, h("div", { class: "nm", title: l.model }, l.model), h("div", { class: "ep" }, endpointById(l.epId)?.name || "removed endpoint")),
        h("button", { class: "x-btn", "aria-label": "Remove " + l.model, title: "Remove", disabled: isRunning(), onclick: () => toggleModel(l.epId, l.model) }, "×")))));
  }
  if (isRunning()) {
    section.appendChild(h("p", { class: "side-lock" }, "The lineup is locked while a run is in progress. ",
      h("a", { href: "#live", onclick: (e) => { e.preventDefault(); go("live"); } }, "Watch it live")));
  }
  return section;
}

function endpointsSection() {
  const section = h("section", { class: "side-sec" },
    h("div", { class: "side-h" }, h("h2", null, "Endpoints"), h("span", { class: "count" }, state.endpoints.length)));
  for (const ep of state.endpoints) section.appendChild(endpointCard(ep));
  section.appendChild(state.adding
    ? addEndpointForm()
    : h("button", { class: "btn add-ep", onclick: () => { state.adding = true; renderSidebar(); } }, "+ Add endpoint"));
  return section;
}

function endpointCard(ep) {
  const status = { ok: "ok", error: "err", busy: "busy" }[ep.status] || "";
  const card = h("div", { class: "ep-card" },
    h("div", { class: "ep-head" },
      h("span", { class: "ep-status " + status, title: ep.status }),
      h("div", { class: "ep-title" },
        h("div", { class: "ep-name" }, ep.name),
        h("div", { class: "ep-url", title: ep.baseUrl }, ep.baseUrl)),
      h("button", { class: "x-btn", title: "Reload model list", "aria-label": "Reload model list for " + ep.name, onclick: () => loadModels(ep), svg: RELOAD_ICON }),
      h("button", { class: "x-btn", title: ep.open ? "Collapse" : "Expand", "aria-label": ep.open ? "Collapse" : "Expand", onclick: () => { ep.open = !ep.open; persist(); renderSidebar(); } }, ep.open ? "−" : "+"),
      h("button", { class: "x-btn", title: "Remove endpoint", "aria-label": "Remove endpoint " + ep.name, onclick: () => removeEndpoint(ep.id) }, "×")));
  if (!ep.open) return card;

  const body = h("div", { class: "ep-body" });
  if (needsKey(ep)) body.appendChild(keyForm(ep));
  if (ep.status === "error") body.appendChild(h("div", { class: "ep-err", svg: ep.errorHtml || "Couldn't load models." }));
  const list = h("div", { class: "model-list" });
  if (ep.models.length > 8) {
    body.appendChild(h("input", { class: "ep-search", placeholder: `Search ${ep.models.length} models`, value: ep.search || "",
      oninput: (e) => { ep.search = e.target.value; renderModelList(ep, list); } }));
  }
  body.appendChild(list);
  renderModelList(ep, list);
  body.appendChild(addModelForm(ep));
  card.appendChild(body);
  return card;
}

/** Shown when a key-based provider has no key, which happens after a reload unless it was remembered. */
function keyForm(ep) {
  const input = h("input", { type: "password", class: "mono-in", placeholder: "Paste API key", "aria-label": "API key for " + ep.name });
  const remember = h("input", { type: "checkbox" });
  return h("form", {
    class: "ep-key",
    onsubmit: (e) => {
      e.preventDefault();
      const value = input.value.trim();
      if (!value) return input.focus();
      keys[ep.id] = value;
      ep.remember = remember.checked;
      persist();
      loadModels(ep);
    },
  },
  h("div", { class: "ep-key-note" }, "Key needed. Keys are forgotten when the page reloads unless you tick Remember."),
  h("div", { class: "ep-foot", style: { padding: "0" } }, input, h("button", { class: "btn sm", type: "submit" }, "Use key")),
  h("label", { class: "check-row" }, remember, "Remember key on this device"));
}

function addModelForm(ep) {
  const input = h("input", { class: "mono-in", placeholder: "Add model ID", style: { height: "30px" } });
  return h("form", {
    class: "ep-foot",
    onsubmit: (e) => {
      e.preventDefault();
      const id = input.value.trim();
      if (!id) return;
      if (!ep.models.some((m) => m.id === id)) ep.models.push({ id, manual: true });
      input.value = "";
      if (state.lineup.some((l) => l.epId === ep.id && l.model === id)) renderSidebar();
      else toggleModel(ep.id, id);
    },
  }, input, h("button", { class: "btn sm", type: "submit" }, "Add"));
}

function modelMeta(m) {
  return [
    Number.isFinite(m.context) && fmtContext(m.context) + " ctx",
    Number.isFinite(m.priceIn) && `$${fmt(m.priceIn, 2)} / $${fmt(m.priceOut, 2)} per 1M`,
    m.manual && "added by hand",
  ].filter(Boolean).join(" · ");
}

function renderModelList(ep, list) {
  list.innerHTML = "";
  const query = (ep.search || "").toLowerCase();
  const models = ep.models.filter((m) => !query || m.id.toLowerCase().includes(query));
  if (!models.length) {
    const message = ep.status === "busy" ? "Loading models…" : ep.models.length ? "No match." : "No models listed. Add an ID by hand.";
    list.appendChild(h("div", { class: "lineup-empty" }, message));
  }
  for (const m of models.slice(0, MAX_LISTED_MODELS)) {
    const selected = state.lineup.some((l) => l.epId === ep.id && l.model === m.id);
    const meta = modelMeta(m);
    list.appendChild(h("label", { class: "model-opt" + (selected ? " on" : "") },
      h("input", { type: "checkbox", checked: selected, disabled: isRunning(), onchange: () => toggleModel(ep.id, m.id) }),
      h("div", null, h("div", { class: "nm" }, m.id), meta ? h("div", { class: "meta" }, meta) : null)));
  }
}

function addEndpointForm() {
  // The sidebar can redraw while this form is open (a model list finishing, say),
  // so its values live in state.draft and survive the redraw.
  if (!state.draft) {
    const preset = state.endpoints.some((e) => e.preset === "ollama") ? "groq" : "ollama";
    state.draft = { preset, url: PRESETS[preset].url, key: "", remember: false };
  }
  const draft = state.draft;
  const select = h("select", null, Object.entries(PRESETS).map(([id, p]) => h("option", { value: id }, p.label || p.name)));
  select.value = draft.preset;
  const url = h("input", { class: "mono-in", value: draft.url, placeholder: "https://…/v1", oninput: (e) => (draft.url = e.target.value) });
  const key = h("input", { type: "password", class: "mono-in", placeholder: "API key", value: draft.key, oninput: (e) => (draft.key = e.target.value) });
  const remember = h("input", { type: "checkbox", checked: draft.remember, onchange: (e) => (draft.remember = e.target.checked) });
  const keyField = h("label", { class: "f" }, "API key", key);
  const rememberField = h("label", { class: "check-row" }, remember, "Remember key on this device");
  const hint = h("div", { class: "hint-box muted", style: { color: "var(--ink-2)" } });

  const sync = (providerChanged) => {
    const preset = PRESETS[select.value];
    draft.preset = select.value;
    if (providerChanged) url.value = draft.url = preset.url;
    keyField.hidden = rememberField.hidden = !preset.key;
    hint.innerHTML = preset.hint || "";
  };
  select.addEventListener("change", () => sync(true));
  sync(false);

  const close = () => { state.adding = false; state.draft = null; };
  return h("form", {
    class: "ep-form",
    onsubmit: (e) => {
      e.preventDefault();
      const baseUrl = url.value.trim().replace(/\/+$/, "");
      if (!baseUrl) return url.focus();
      const ep = { id: uid(), preset: select.value, name: PRESETS[select.value].name, baseUrl, remember: remember.checked, models: [], status: "idle", open: true };
      keys[ep.id] = key.value.trim();
      state.endpoints.push(ep);
      close();
      persist();
      loadModels(ep);
    },
  },
  h("label", { class: "f" }, "Provider", select),
  h("label", { class: "f" }, "Base URL", url),
  keyField, rememberField, hint,
  h("div", { class: "ep-foot" },
    h("button", { class: "btn primary sm", type: "submit" }, "Connect"),
    h("button", { class: "btn ghost sm", type: "button", onclick: () => { close(); renderSidebar(); } }, "Cancel")));
}

export async function loadModels(ep) {
  ep.status = "busy";
  renderSidebar();
  try {
    const listed = await listModels(connectionFor(ep));
    const manual = ep.models.filter((m) => m.manual && !listed.some((x) => x.id === m.id));
    ep.models = [...listed, ...manual];
    ep.status = "ok";
    ep.errorHtml = "";
  } catch (err) {
    ep.status = "error";
    const local = /localhost|127\.0\.0\.1/.test(ep.baseUrl);
    ep.errorHtml = err.message?.startsWith("HTTP")
      ? escapeHtml(err.message.slice(0, 200))
      : local
        ? `Couldn't reach it. Is the server running? ${PRESETS[ep.preset].hint || ""}`
        : "Couldn't reach it. Check the URL and key; the provider may block browser requests.";
  }
  changed();
}

function removeEndpoint(id) {
  if (isRunning()) return toast("Wait for the run to finish.");
  state.endpoints = state.endpoints.filter((e) => e.id !== id);
  state.lineup = state.lineup.filter((l) => l.epId !== id);
  delete keys[id];
  changed();
}

function toggleModel(epId, model) {
  if (isRunning()) return;
  const i = state.lineup.findIndex((l) => l.epId === epId && l.model === model);
  if (i >= 0) {
    state.lineup.splice(i, 1);
  } else if (state.lineup.length >= MAX_LINEUP) {
    toast(`Up to ${MAX_LINEUP} models in a lineup, so every chart stays readable.`);
    return renderSidebar();
  } else {
    const used = new Set(state.lineup.map((l) => l.slot));
    let slot = 0;
    while (used.has(slot)) slot++;
    state.lineup.push({ key: `${epId}|${model}`, epId, model, slot });
  }
  changed();
}
