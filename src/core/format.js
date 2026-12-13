// Number formatting shared by the benchmarks and the UI.

export function fmt(x, digits = 0) {
  if (!Number.isFinite(x)) return "—";
  return x.toLocaleString(undefined, { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

export function fmtMs(ms) {
  if (!Number.isFinite(ms)) return "—";
  if (ms >= 10000) return fmt(ms / 1000, 1) + " s";
  if (ms >= 1000) return fmt(ms / 1000, 2) + " s";
  return fmt(ms, ms < 10 ? 1 : 0) + " ms";
}

/** Tokens per second: one decimal below 100, whole numbers above. */
export const fmtRate = (v) => (Number.isFinite(v) ? fmt(v, v < 100 ? 1 : 0) : "—");

export const fmtSeconds = (v) => fmt(v, v < 10 ? 1 : 0) + "s";

export const fmtTokens = (n) => (n >= 1e6 ? fmt(n / 1e6, 1) + "M" : n >= 1e4 ? fmt(n / 1e3, 0) + "K" : fmt(n));

export const fmtContext = (n) => (n >= 1000 ? fmt(n / 1000, n % 1000 ? 1 : 0) + "K" : fmt(n));

export const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
