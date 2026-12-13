// Runs the selected benchmarks against every model in the lineup, one at a time,
// and records each request for the live waterfall. No DOM here: the caller passes
// onChange() and redraws when it likes.

import { streamChat } from "../core/client.js";
import { fmt } from "../core/format.js";
import { benchmark } from "../benchmarks/index.js";
import { connectionFor, endpointById, state, uid } from "./state.js";

const REPORT_VERSION = 3;
const WARMUP = { messages: [{ role: "user", content: "Reply with OK." }], maxTokens: 8 };

export function createRun(tests, settings) {
  return {
    id: uid(),
    date: new Date().toISOString(),
    depth: state.depth,
    settings,
    tests,
    goals: [...state.goals],
    lineup: state.lineup.map((l) => {
      const ep = endpointById(l.epId);
      return { key: l.key, epId: l.epId, model: l.model, slot: l.slot, endpoint: ep.name, baseUrl: ep.baseUrl };
    }),
    results: {},
    cells: {}, // "test|model" -> run | done | fail | skip
    requests: [],
    status: "running",
    started: performance.now(),
    elapsed: 0,
    total: 0,
    done: 0,
    frac: 0,
    now: null, // what's streaming right now, for the live panel
  };
}

/** A stream function that records each request on the run before passing it on. */
function recordingStream(run, current, onChange) {
  return async (conn, opts) => {
    const rec = {
      id: run.requests.length, key: current.key, slot: current.slot, test: current.test, label: current.label,
      t0: performance.now(), ttft: NaN, end: NaN, tokens: 0, error: "",
    };
    run.requests.push(rec);
    onChange();
    const r = await streamChat(conn, {
      ...opts,
      onToken: (kind, text, ms) => {
        if (!rec.tokens) rec.ttft = ms;
        rec.tokens++;
        opts.onToken?.(kind, text, ms);
      },
    });
    rec.end = r.e2e;
    rec.tokens = r.outputTokens || rec.tokens;
    rec.error = r.error && r.error !== "Stopped" ? r.error : "";
    onChange();
    return r;
  };
}

/** Live-panel callbacks the benchmarks report through. */
function liveReporter(run, current, onChange) {
  const setStep = (label) => {
    current.label = label.replace(/^\w+ · /, "");
    run.now.step = current.label;
  };
  return {
    begin(label) {
      setStep(label);
      Object.assign(run.now, { ttft: NaN, n: 0, t: 0, text: "" });
      onChange();
    },
    status(label) {
      setStep(label);
      onChange();
    },
    token(kind, text, ms) {
      const now = run.now;
      if (!now.n) now.ttft = ms;
      now.n++;
      now.t = ms;
      if (kind !== now.kind) {
        now.text += "\n";
        now.kind = kind;
      }
      now.text = (now.text + text).slice(-500);
      onChange();
    },
    end: () => onChange(),
  };
}

function withRunNotes(result, ctx) {
  const extra = [];
  if (ctx.waitedMs) extra.push(`The provider's rate limit made InferLens wait ${fmt(ctx.waitedMs / 1000)} s in total between requests. Waiting is not counted in any timing.`);
  if (ctx.cappedTo) extra.push(`The provider limits this model's output per minute, so requests asked for at most ${fmt(ctx.cappedTo)} tokens.`);
  if (extra.length) result.note = [result.note, ...extra].filter(Boolean).join(" ");
  return result;
}

export async function executeRun(run, signal, onChange) {
  const jobs = run.tests.flatMap((id) => run.lineup.map((l) => ({ test: benchmark(id), l })));
  run.total = jobs.length;
  const warmed = new Set();
  const unreachable = new Set();
  const current = { key: null, slot: -1, test: "", label: "" };
  const stream = recordingStream(run, current, onChange);
  const setResult = (testId, key, result) => ((run.results[testId] ||= {})[key] = result);

  for (const { test, l } of jobs) {
    if (signal.aborted) break;
    const ep = endpointById(l.epId);
    const cell = `${test.id}|${l.key}`;
    if (unreachable.has(l.key) || !ep) {
      run.cells[cell] ||= "skip";
      run.done++;
      continue;
    }

    run.cells[cell] = "run";
    Object.assign(current, { key: l.key, slot: l.slot, test: test.name, label: "" });
    run.now = { model: l.model, slot: l.slot, test: test.name, step: "", ttft: NaN, n: 0, t: 0, text: "", kind: "content" };
    const live = liveReporter(run, current, onChange);
    const conn = connectionFor(ep, l.model);

    // The first request loads the model into memory; it isn't measured. If it
    // fails, every test for that model would fail the same way, so skip them.
    if (!warmed.has(l.key)) {
      warmed.add(l.key);
      live.begin("warm-up (not measured)");
      const warm = await stream(conn, { ...WARMUP, signal, onToken: live.token });
      if (warm.error && !signal.aborted) {
        unreachable.add(l.key);
        for (const job of jobs.filter((j) => j.l.key === l.key)) {
          setResult(job.test.id, l.key, { status: "failed", error: warm.error });
          run.cells[`${job.test.id}|${l.key}`] = "fail";
        }
        run.done++;
        onChange();
        continue;
      }
    }

    const ctx = { stream, conn, settings: { ...run.settings }, signal, live, progress: (f) => { run.frac = f; onChange(); } };
    const t0 = performance.now();
    let result;
    try {
      result = withRunNotes({ ...(await test.run(ctx)), status: "done" }, ctx);
    } catch (err) {
      result = signal.aborted ? { status: "stopped", error: "Stopped." } : { status: "failed", error: err.message };
    }
    result.seconds = (performance.now() - t0) / 1000;
    if (result.status !== "stopped") setResult(test.id, l.key, result);
    run.cells[cell] = { done: "done", stopped: "skip" }[result.status] || "fail";
    run.done++;
    run.frac = 0;
    onChange();
  }

  run.elapsed = (performance.now() - run.started) / 1000;
  run.status = signal.aborted ? "stopped" : "done";
  run.now = null;
}

export const hasResults = (run) =>
  Object.values(run.results).some((byModel) => Object.values(byModel).some((r) => r.status === "done"));

/** The saved form of a run: what History keeps and Download JSON exports. */
export function toReport(run) {
  const results = {};
  for (const [testId, byModel] of Object.entries(run.results)) {
    results[testId] = {};
    for (const [key, r] of Object.entries(byModel)) {
      const { status, error, seconds, headline, verdict, metrics, table, note, raw, charts } = r;
      results[testId][key] = { status, error, seconds, headline, verdict, metrics, table, note, raw, charts };
    }
  }
  const { id, date, depth, settings, tests, goals, lineup, status, elapsed } = run;
  return { tool: "inferlens", version: REPORT_VERSION, id, date, depth, settings, tests, goals, lineup, results, status, elapsed, requests: run.requests.length };
}

export const isReport = (r) => r?.tool === "inferlens" && r.version === REPORT_VERSION && Boolean(r.lineup && r.results);
