// Turns a report into plain-language findings. Each finding is
// { kind: "good" | "warn" | "info", area, parts }, where parts mixes plain
// strings with { m: modelName } and { v: number } so the UI can style them.

import { fmt, fmtMs } from "../core/format.js";

/** Results of one test as { key, name, slot, res } per model, in lineup order. */
export function entries(report, testId) {
  const byModel = report.results[testId] || {};
  return report.lineup
    .filter((l) => byModel[l.key])
    .map((l) => ({ key: l.key, name: l.model, slot: l.slot, res: byModel[l.key] }));
}

const done = (list) => list.filter((x) => x.res.status === "done");
const model = (name) => ({ m: name });
const num = (v) => ({ v });

function best(list, value, lowerIsBetter) {
  return list
    .filter((x) => Number.isFinite(value(x)))
    .reduce((a, b) => (!a || (lowerIsBetter ? value(b) < value(a) : value(b) > value(a)) ? b : a), null);
}
const worst = (list, value, lowerIsBetter) => best(list, value, !lowerIsBetter);

/** "a", "a and b", "a, b and c" */
function listOf(items) {
  const out = [];
  items.forEach((item, i) => {
    if (i) out.push(i === items.length - 1 ? " and " : ", ");
    out.push(item);
  });
  return out;
}

function responsiveness(report, add) {
  const speed = done(entries(report, "speed"));
  if (speed.length) {
    const ttft = (x) => x.res.headline.value;
    const fastest = best(speed, ttft, true);
    const slowest = worst(speed, ttft, true);
    const parts = [model(fastest.name), " shows its first words soonest, after ", num(fastest.res.headline.display)];
    if (speed.length > 1 && ttft(slowest) / ttft(fastest) >= 1.3) {
      parts.push(", about ", num(fmt(ttft(slowest) / ttft(fastest), 1) + "×"), " sooner than ", model(slowest.name), " (", num(slowest.res.headline.display), ")");
    }
    add("good", "Responsiveness", ...parts, ".");

    const rate = (x) => x.res.raw.rate.p50;
    const streamer = best(speed, rate, false);
    if (streamer) {
      add("info", "Responsiveness", model(streamer.name), " streams fastest at ", num(fmt(rate(streamer), 0) + " tok/s"),
        ": a 500-word answer (about 650 tokens) arrives in roughly ", num(fmtMs((650 / rate(streamer)) * 1000)), ".");
    }
  }

  const decode = done(entries(report, "decode"));
  let steady = true;
  for (const x of decode) {
    const r = x.res.raw;
    const drop = (r.firstHalf - r.secondHalf) / r.firstHalf;
    if (drop > 0.15) {
      steady = false;
      add("warn", "Responsiveness", model(x.name), " slows down ", num(fmt(drop * 100, 0) + "%"), " over a long answer (",
        num(fmt(r.firstHalf, 0)), " → ", num(fmt(r.secondHalf, 0) + " tok/s"), ").");
    }
    if (r.stalls > 0) {
      steady = false;
      add("warn", "Responsiveness", model(x.name), " paused ", num(String(r.stalls)), ` time${r.stalls === 1 ? "" : "s"} mid-answer, long enough for a reader to notice.`);
    }
  }
  if (decode.length && steady) {
    add("good", "Responsiveness", ...(decode.length > 1
      ? ["Every model kept a steady pace through long answers, with no stalls."]
      : [model(decode[0].name), " kept a steady pace through a long answer, with no stalls."]));
  }
}

function longDocuments(report, add) {
  const prefill = done(entries(report, "prefill"));
  if (prefill.length) {
    const rate = (x) => x.res.raw.prefillRate;
    const fastest = best(prefill, rate, false);
    const slowest = worst(prefill, rate, false);
    if (fastest) {
      const parts = [model(fastest.name), " reads prompts fastest, at ", num(fastest.res.headline.display),
        ". A 50-page document (about 25,000 tokens) would take ", num(fmtMs((25000 / rate(fastest)) * 1000)), " before the first word"];
      if (prefill.length > 1 && slowest !== fastest) parts.push("; ", model(slowest.name), " would need ", num(fmtMs((25000 / rate(slowest)) * 1000)));
      add("info", "Long documents", ...parts, ".");
    }
  }

  const needle = done(entries(report, "needle"));
  if (needle.length) {
    const perfect = needle.filter((x) => x.res.raw.accuracy === 1);
    if (perfect.length) add("good", "Long documents", "Found the hidden fact at every depth: ", ...listOf(perfect.map((x) => model(x.name))), ".");
    for (const x of needle.filter((y) => y.res.raw.accuracy < 1)) {
      const missed = x.res.raw.rows.filter((r) => !r.found).map((r) => r.depth);
      const inMiddle = missed.every((d) => d > 0 && d < 100);
      add("warn", "Long documents", model(x.name), " missed the fact at ", num(missed.map((d) => d + "%").join(", ")), " depth",
        inMiddle ? ", the classic “lost in the middle” pattern." : ".");
    }
  }
}

function caching(report, add) {
  const cache = done(entries(report, "cache"));
  if (!cache.length) return;
  const works = (x) => x.res.raw.speedup >= 1.5 || x.res.raw.reportedCached > 0;
  const on = cache.filter(works);
  const off = cache.filter((x) => !works(x));
  if (on.length) {
    const top = on.reduce((a, b) => (b.res.raw.speedup > a.res.raw.speedup ? b : a));
    const parts = ["Prompt caching works on ", ...listOf(on.map((x) => model(x.name))), "."];
    if (top.res.raw.speedup >= 1.5) parts.push(" Repeating a long prompt made the first token up to ", num(fmt(top.res.raw.speedup, 1) + "×"), " faster.");
    add("good", "Prompt caching", ...parts);
  }
  if (off.length) add("warn", "Prompt caching", "No prompt caching seen on ", ...listOf(off.map((x) => model(x.name))), ". Long system prompts are re-read on every request.");
}

function reasoning(report, add) {
  const thinking = done(entries(report, "thinking"));
  if (!thinking.length) return;
  const thinkers = thinking.filter((x) => x.res.raw.think > 0);
  for (const x of thinkers) {
    const r = x.res.raw;
    add("info", "Reasoning", model(x.name), " thinks for ", num(fmtMs(r.firstContent - r.firstReasoning)), " (", num(fmt(r.think) + " tokens"), ") before its answer starts.");
  }
  if (!thinkers.length) {
    add("info", "Reasoning", ...(thinking.length > 1
      ? ["None of these models showed separate thinking; they answer straight away."]
      : [model(thinking[0].name), " doesn't show separate thinking; it answers straight away."]));
  }
  for (const x of thinking.filter((y) => !y.res.raw.correct)) add("warn", "Reasoning", model(x.name), " got the reasoning puzzle wrong (expected $0.05).");
}

function capacity(report, add) {
  const load = done(entries(report, "load"));
  if (!load.length) return;
  const leader = best(load, (x) => x.res.headline.value, false);
  const levels = leader.res.raw.levels;
  const peak = levels.reduce((a, b) => (b.tput > a.tput ? b : a));
  add("good", "Capacity", model(leader.name), " handles load best: ", num(fmt(peak.tput, 0) + " tok/s"), " in total at ", num(String(peak.c)),
    " requests at once, ", num(fmt(peak.tput / levels[0].tput, 1) + "×"), " its single-user rate.");
  for (const x of load) {
    const l = x.res.raw.levels;
    const first = l[0];
    const last = l[l.length - 1];
    if (last.ttftP50 / first.ttftP50 >= 3) {
      add("warn", "Capacity", "With ", num(String(last.c)), " users, ", model(x.name), "'s first-token wait grows from ", num(fmtMs(first.ttftP50)), " to ", num(fmtMs(last.ttftP50)), ".");
    }
  }
}

function failures(report, add) {
  const failed = [];
  for (const byModel of Object.values(report.results)) {
    for (const [key, r] of Object.entries(byModel)) if (r.status === "failed") failed.push(key);
  }
  if (!failed.length) return;
  const names = [...new Set(failed.map((key) => report.lineup.find((l) => l.key === key)?.model))];
  add("warn", "Errors", `${failed.length} test${failed.length === 1 ? "" : "s"} failed for `, ...listOf(names.map(model)), ". See the sections below for the error messages.");
}

export function findings(report) {
  const out = [];
  const add = (kind, area, ...parts) => out.push({ kind, area, parts });
  for (const section of [responsiveness, longDocuments, caching, reasoning, capacity, failures]) section(report, add);
  return out;
}

/** A finding as plain text, with `formatModel` / `formatNumber` for the styled parts. */
export const findingText = (finding, formatModel = (m) => m, formatNumber = (v) => v) =>
  finding.parts.flat().map((p) => (typeof p === "string" ? p : p.m ? formatModel(p.m) : formatNumber(p.v))).join("");
