# Architecture

InferLens is a static site: plain ES modules with no framework, no build step and no dependencies. The code is split into layers, and each layer only imports from the ones below it.

```
ui/  ──►  app/  ──►  benchmarks/  ──►  core/
 │                                       ▲
 └───────────────────────────────────────┘   (charts and formatting)
```

## core/

Pure logic. None of it touches the DOM, and all of it runs under Node.

- `client.js`: `streamChat(conn, opts)` sends one chat request, parses the SSE stream and returns per-token timestamps, content and reasoning (including inline `<think>` tags), and usage. It hides server differences:
  - It retries without `stream_options`, with `max_completion_tokens` or without `temperature` when a server rejects them, and remembers that per endpoint.
  - It waits out 429s when the server says how long.
  - It caps output when a free tier's per-minute token limit is smaller than one request.
- `demo-server.js`: a fake OpenAI-compatible server for `demo://` URLs, used by the tests. Timing is modelled (overhead, prefill per token, inter-token delay, slowdown under load, a prefix cache), so the benchmarks behave as they would against real hardware, offline and in seconds.
- `stats.js`, `format.js`: percentiles, linear fits, number formatting.

## benchmarks/

One file per test. Each exports an object:

```js
{ id, name, about, better, estimate(settings), run(ctx), compare?(entries) }
```

`run(ctx)` gets everything through `ctx`: `stream`, `conn`, `settings`, `signal`, `live` (progress callbacks) and `progress`. It returns `{ headline, metrics, charts, table, verdict, note, raw }`. Because the stream comes in through `ctx`, the tests can run benchmarks against the simulated server, and the app can record every request for the waterfall without the benchmarks knowing.

`estimate(settings)` must match what `run` actually sends. The run plan's numbers come from it, and a test checks the two agree.

## app/

- `state.js`: the single `state` object, persisted to `localStorage` under `inferlens.*`. API keys live in a separate in-memory `keys` map and are only saved for endpoints marked "Remember".
- `runner.js`: `createRun` and `executeRun` loop over tests × models, warm each model up, record requests, and attach notes about rate-limit waits. `toReport` produces the saved format (version 3), which is also what Download JSON writes.
- `findings.js`: turns a report into plain-language findings.
- `export.js`: CSV and Markdown.

## ui/

One module per view (`plan`, `live`, `report`, `history`), plus `sidebar`, `charts` (hand-written SVG) and `dom` (a small `h()` element helper). `router.js` keeps the hash, the top bar and the current view in sync. Views re-render from `state`; the Live view redraws on `requestAnimationFrame` while a run is going.

## Adding a benchmark

1. Create `src/benchmarks/<name>.js` exporting the object above.
2. Add it to the list in `src/benchmarks/index.js`.
3. Mention it in a question in `src/config.js` (`GOALS`) so it can be selected.
4. Optionally add a finding in `src/app/findings.js` and a column in the report's `SCORECARD`.

The test in `tests/benchmarks.test.js` picks it up automatically.
