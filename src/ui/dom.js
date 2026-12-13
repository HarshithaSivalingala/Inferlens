// DOM helpers and small shared components.

export const $ = (id) => document.getElementById(id);

/**
 * Builds an element. Children that are strings become text nodes, so data from
 * servers is never parsed as HTML. The `svg` prop sets constant markup only.
 */
export function h(tag, props, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k === "style") Object.assign(el.style, v);
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "svg") el.innerHTML = v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const child of children.flat(Infinity)) {
    if (child === null || child === undefined || child === false) continue;
    el.appendChild(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return el;
}

export const escapeHtml = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

/** Each lineup slot keeps its colour across every chart. */
export const seriesColor = (slot) => (slot >= 0 ? `var(--c${slot + 1})` : "var(--ink-3)");
export const dot = (slot) => h("span", { class: "dot", "aria-hidden": "true", style: { background: seriesColor(slot), color: seriesColor(slot) } });

let toastTimer = 0;
export function toast(message) {
  const el = $("toast");
  el.textContent = message;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.hidden = true), 2800);
}

export function download(filename, text, type) {
  const a = h("a", { href: URL.createObjectURL(new Blob([text], { type })), download: filename });
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

const SEARCH_ICON = '<svg viewBox="0 0 48 48" width="44" height="44" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="22" cy="22" r="13"/><path d="M31.5 31.5 42 42"/><path d="M15 24h4l2-5 3 9 2-4h3"/></svg>';

export const emptyState = (title, text, action) =>
  h("div", { class: "panel empty" }, h("div", { svg: SEARCH_ICON }), h("h2", null, title), h("p", null, text), action);

export const methodNote = () =>
  h("details", { class: "foot-note" }, h("summary", null, "How the numbers are measured"),
    h("dl", { class: "defs" },
      h("dt", null, "Time to first token"), h("dd", null, "From sending the request to the first streamed token, thinking included: network, queueing and reading the prompt."),
      h("dt", null, "Output speed"), h("dd", null, "Tokens after the first, divided by the time after the first token."),
      h("dt", null, "Prefill speed"), h("dd", null, "One over the slope of a straight line through first-token time against prompt length."),
      h("dt", null, "Throughput"), h("dd", null, "All output tokens per second across requests running at the same time."),
      h("dt", null, "Token counts"), h("dd", null, "From the server's usage report when sent, otherwise one streamed chunk per token. Each prompt starts with a random tag so caches don't flatter results, except in the cache test.")));

export const GOAL_ICONS = {
  responsive: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M13 2 4 14h7l-1 8 9-12h-7z"/></svg>',
  longdocs: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M6 3h9l4 4v14H6z"/><path d="M14 3v5h5M9 12h7M9 16h5"/></svg>',
  caching: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 0 1 15.5-6.2L21 8"/><path d="M21 3v5h-5M21 12a9 9 0 0 1-15.5 6.2L3 16"/><path d="M3 21v-5h5"/></svg>',
  reasoning: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="10" r="6"/><path d="M9 20h6M10 16v4M14 16v4"/></svg>',
  capacity: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="9" cy="8" r="3"/><circle cx="17" cy="9" r="2.5"/><path d="M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6M15 14.5c3 0 6 1.8 6 5.5"/></svg>',
};

export const RELOAD_ICON = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 4v7h-7"/></svg>';
