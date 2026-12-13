// Dependency-free SVG charts (line and bar) with hover tooltips.

import { fmt } from "../core/format.js";

const NS = "http://www.w3.org/2000/svg";
const M = { top: 14, right: 16, bottom: 40, left: 56 };

function el(tag, attrs = {}, parent) {
  const e = document.createElementNS(NS, tag);
  for (const k in attrs) {
    const v = attrs[k];
    // Presentation attributes can't take var(); route those through style.
    if ((k === "fill" || k === "stroke") && String(v).includes("var(")) e.style[k] = v;
    else e.setAttribute(k, v);
  }
  if (parent) parent.appendChild(e);
  return e;
}

function niceStep(range, count) {
  const raw = range / Math.max(1, count);
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const n = raw / mag;
  return (n >= 5 ? 10 : n >= 2 ? 5 : n >= 1 ? 2 : 1) * mag;
}
function ticks(min, max, count) {
  if (!(max > min)) max = min + 1;
  const step = niceStep(max - min, count);
  const lo = Math.floor(min / step) * step;
  const hi = Math.ceil(max / step) * step;
  const out = [];
  for (let v = lo; v <= hi + step / 2; v += step) out.push(+v.toFixed(10));
  return out;
}

const esc = (v) => String(v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const defaultFmt = (v) => fmt(v, Math.abs(v) < 10 && v % 1 ? 1 : 0);

// Creates the frame shared by both chart types and re-renders on resize.
function mount(container, spec, draw) {
  container.innerHTML = "";
  container.classList.add("chart");
  if (spec.legend !== false && spec.series && spec.series.length > 1) {
    const lg = document.createElement("div");
    lg.className = "legend";
    for (const s of spec.series) {
      const item = document.createElement("span");
      item.innerHTML = `<i style="background:${s.color}"></i>`;
      item.appendChild(document.createTextNode(s.name));
      lg.appendChild(item);
    }
    container.appendChild(lg);
  }
  const box = document.createElement("div");
  box.className = "chart-box";
  container.appendChild(box);
  const tip = document.createElement("div");
  tip.className = "tip";
  box.appendChild(tip);

  let lastW = 0;
  const render = () => {
    const w = Math.max(260, box.clientWidth);
    if (w === lastW) return;
    lastW = w;
    box.querySelectorAll("svg").forEach((s) => s.remove());
    const h = spec.height || 220;
    const svg = el("svg", { width: w, height: h, viewBox: `0 0 ${w} ${h}`, role: "img" });
    if (spec.title) el("title", {}, svg).textContent = spec.title;
    box.insertBefore(svg, tip);
    draw(svg, w, h, tip);
  };
  render();
  if (window.ResizeObserver) new ResizeObserver(render).observe(box);
}

function axes(svg, w, h, spec, xScale, yScale, xTicks, yTicks) {
  const g = el("g", { class: "axis" }, svg);
  for (const t of yTicks) {
    const y = yScale(t);
    el("line", { x1: M.left, x2: w - M.right, y1: y, y2: y, class: "grid" }, g);
    el("text", { x: M.left - 8, y: y + 4, "text-anchor": "end" }, g).textContent = (spec.yFmt || defaultFmt)(t);
  }
  if (xTicks) {
    for (const t of xTicks) {
      el("text", { x: xScale(t), y: h - M.bottom + 18, "text-anchor": "middle" }, g).textContent = (spec.xFmt || defaultFmt)(t);
    }
  }
  el("line", { x1: M.left, x2: w - M.right, y1: h - M.bottom, y2: h - M.bottom, class: "baseline" }, g);
  if (spec.xLabel) el("text", { x: (M.left + w - M.right) / 2, y: h - 6, "text-anchor": "middle", class: "label" }, g).textContent = spec.xLabel;
  if (spec.yLabel) el("text", { x: 12, y: (M.top + h - M.bottom) / 2, transform: `rotate(-90 12 ${(M.top + h - M.bottom) / 2})`, "text-anchor": "middle", class: "label" }, g).textContent = spec.yLabel;
}

function placeTip(tip, x, y, w, html) {
  tip.innerHTML = html;
  tip.style.display = "block";
  const tw = tip.offsetWidth;
  tip.style.left = Math.min(Math.max(4, x + 12), w - tw - 4) + "px";
  tip.style.top = Math.max(0, y - 10) + "px";
}

/** spec: { series:[{name,color,points:[[x,y]], markers}], xLabel, yLabel, xFmt, yFmt, xMin, yMin } */
export function line(container, spec) {
  mount(container, spec, (svg, w, h, tip) => {
    const all = spec.series.flatMap((s) => s.points);
    if (!all.length) return;
    const xMin = spec.xMin ?? Math.min(...all.map((p) => p[0]));
    const xMax = Math.max(...all.map((p) => p[0]));
    const yMin = spec.yMin ?? 0;
    const yT = ticks(Math.min(yMin, ...all.map((p) => p[1])), Math.max(...all.map((p) => p[1])), 4);
    const xT = spec.xTicks || ticks(xMin, xMax, Math.max(2, Math.floor((w - 80) / 90)));
    const x0 = spec.xTicks ? xMin : xT[0], x1 = spec.xTicks ? xMax : xT[xT.length - 1];
    const xs = (v) => M.left + ((v - x0) / (x1 - x0 || 1)) * (w - M.left - M.right);
    const ys = (v) => h - M.bottom - ((v - yT[0]) / (yT[yT.length - 1] - yT[0] || 1)) * (h - M.top - M.bottom);
    axes(svg, w, h, spec, xs, ys, xT.filter((t) => t >= x0 && t <= x1), yT);

    for (const s of spec.series) {
      if (s.points.length > 1 && !s.markersOnly) {
        const d = s.points.map((p, i) => (i ? "L" : "M") + xs(p[0]).toFixed(1) + " " + ys(p[1]).toFixed(1)).join("");
        el("path", { d, fill: "none", stroke: s.color, "stroke-width": 2, "stroke-linejoin": "round", "stroke-linecap": "round" }, svg);
      }
      if (s.markers || s.markersOnly || s.points.length === 1) {
        for (const p of s.points) el("circle", { cx: xs(p[0]), cy: ys(p[1]), r: 4, fill: s.color, stroke: "var(--surface)", "stroke-width": 2 }, svg);
      }
    }

    const cross = el("line", { y1: M.top, y2: h - M.bottom, class: "cross", visibility: "hidden" }, svg);
    const dots = spec.series.map((s) => el("circle", { r: 5, fill: s.color, stroke: "var(--surface)", "stroke-width": 2, visibility: "hidden" }, svg));
    const hit = el("rect", { x: M.left, y: M.top, width: w - M.left - M.right, height: h - M.top - M.bottom, fill: "transparent" }, svg);
    hit.addEventListener("mousemove", (ev) => {
      const r = svg.getBoundingClientRect();
      const mx = ev.clientX - r.left;
      const xv = x0 + ((mx - M.left) / (w - M.left - M.right)) * (x1 - x0);
      let rows = "", hx = null;
      spec.series.forEach((s, i) => {
        if (!s.points.length) return;
        let best = s.points[0];
        for (const p of s.points) if (Math.abs(p[0] - xv) < Math.abs(best[0] - xv)) best = p;
        hx = hx ?? best[0];
        dots[i].setAttribute("cx", xs(best[0]));
        dots[i].setAttribute("cy", ys(best[1]));
        dots[i].setAttribute("visibility", "visible");
        rows += `<div><i style="background:${s.color}"></i>${spec.series.length > 1 ? esc(s.name) + ": " : ""}<b>${(spec.yFmt || defaultFmt)(best[1])}</b>${spec.yUnit ? " " + spec.yUnit : ""}</div>`;
      });
      cross.setAttribute("x1", xs(hx)); cross.setAttribute("x2", xs(hx));
      cross.setAttribute("visibility", "visible");
      const head = `<div class="tip-head">${spec.xLabel ? esc(spec.xLabel) + ": " : ""}${(spec.xFmt || defaultFmt)(hx)}</div>`;
      placeTip(tip, mx, ev.clientY - r.top, w, head + rows);
    });
    hit.addEventListener("mouseleave", () => {
      tip.style.display = "none";
      cross.setAttribute("visibility", "hidden");
      dots.forEach((d) => d.setAttribute("visibility", "hidden"));
    });
  });
}

/** spec: { bars:[{label, value, color, note}], yLabel, yFmt, yUnit } */
export function bar(container, spec) {
  mount(container, spec, (svg, w, h, tip) => {
    const bars = spec.bars;
    if (!bars.length) return;
    const yT = ticks(0, Math.max(...bars.map((b) => b.value || 0)), 4);
    const ys = (v) => h - M.bottom - (v / (yT[yT.length - 1] || 1)) * (h - M.top - M.bottom);
    axes(svg, w, h, spec, null, ys, null, yT);
    const plotW = w - M.left - M.right;
    const slot = plotW / bars.length;
    const bw = Math.min(56, slot * 0.6);
    const g = el("g", { class: "axis" }, svg);
    bars.forEach((b, i) => {
      const cx = M.left + slot * (i + 0.5);
      const y = ys(b.value || 0), base = h - M.bottom;
      const hgt = Math.max(0, base - y);
      const r = Math.min(4, hgt / 2, bw / 2);
      // Rounded top corners, square at the baseline.
      const d = `M${cx - bw / 2} ${base} V${y + r} Q${cx - bw / 2} ${y} ${cx - bw / 2 + r} ${y} H${cx + bw / 2 - r} Q${cx + bw / 2} ${y} ${cx + bw / 2} ${y + r} V${base} Z`;
      el("path", { d, fill: b.color || "var(--c1)" }, svg);
      el("text", { x: cx, y: base + 18, "text-anchor": "middle" }, g).textContent = b.label;
      if (spec.valueLabels !== false) {
        el("text", { x: cx, y: y - 6, "text-anchor": "middle", class: "val" }, g).textContent =
          (b.prefix || "") + (spec.yFmt || defaultFmt)(b.value);
      }
      const hit = el("rect", { x: cx - slot / 2, y: M.top, width: slot, height: h - M.top - M.bottom, fill: "transparent" }, svg);
      hit.addEventListener("mousemove", (ev) => {
        const r = svg.getBoundingClientRect();
        placeTip(tip, ev.clientX - r.left, ev.clientY - r.top, w,
          `<div class="tip-head">${esc(b.label)}</div><div><i style="background:${b.color || "var(--c1)"}"></i><b>${(spec.yFmt || defaultFmt)(b.value)}</b>${spec.yUnit ? " " + spec.yUnit : ""}</div>${b.note ? `<div class="muted">${esc(b.note)}</div>` : ""}`);
      });
      hit.addEventListener("mouseleave", () => (tip.style.display = "none"));
    });
  });
}
