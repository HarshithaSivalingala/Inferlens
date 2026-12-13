// A full run through the app layer: run → saved report → findings and exports.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRun, executeRun, hasResults, isReport, toReport } from "../src/app/runner.js";
import { findings, findingText } from "../src/app/findings.js";
import { toCsv, toMarkdown } from "../src/app/export.js";
import { state } from "../src/app/state.js";

const SETTINGS = { runs: 2, maxTokens: 32, longTokens: 64, maxContext: 2048, concurrency: [1, 2] };

test("a demo run becomes a report with findings and exports", { timeout: 120_000 }, async () => {
  state.endpoints = [{ id: "demo", preset: "demo", name: "Demo", baseUrl: "demo://local/v1", models: [] }];
  state.lineup = ["demo-flash-3b", "demo-pro-70b"].map((model, slot) => ({ key: `demo|${model}`, epId: "demo", model, slot }));

  const run = createRun(["speed", "cache"], SETTINGS);
  await executeRun(run, new AbortController().signal, () => {});
  assert.equal(run.status, "done");
  assert.ok(hasResults(run));

  const report = toReport(run);
  assert.ok(isReport(JSON.parse(JSON.stringify(report))), "survives a JSON round trip");
  assert.equal(report.requests, run.requests.length);

  const text = findings(report).map((f) => findingText(f)).join("\n");
  assert.match(text, /demo-flash-3b/);

  const csv = toCsv(report).trim().split("\n");
  assert.ok(csv.length > 2, "header plus rows");
  assert.match(toMarkdown(report), /demo-pro-70b/);
});

test("a run that can't reach its model fails cleanly instead of throwing", { timeout: 30_000 }, async () => {
  state.endpoints = [{ id: "demo", preset: "demo", name: "Demo", baseUrl: "demo://local/v1", models: [] }];
  state.lineup = [{ key: "demo|no-such-model", epId: "demo", model: "no-such-model", slot: 0 }];
  const run = createRun(["speed"], SETTINGS);
  await executeRun(run, new AbortController().signal, () => {});
  assert.equal(run.results.speed["demo|no-such-model"].status, "failed");
  assert.equal(hasResults(run), false);
});
