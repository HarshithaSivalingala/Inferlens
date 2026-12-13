// streamChat against a stubbed fetch: SSE parsing, think tags, usage, retries and waits.
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { retryDelayMs, streamChat } from "../src/core/client.js";

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

const sse = (chunks) => {
  const body = chunks.map((c) => `data: ${typeof c === "string" ? c : JSON.stringify(c)}\n\n`).join("") + "data: [DONE]\n\n";
  return new Response(body, { status: 200, headers: { "Content-Type": "text/event-stream" } });
};
const delta = (content, extra = {}) => ({ choices: [{ delta: { content, ...extra } }] });
const error = (status, message, headers = {}) => new Response(JSON.stringify({ error: { message } }), { status, headers });

/** Each call to fetch takes the next response; the request bodies are kept for inspection. */
function stubFetch(...responses) {
  const bodies = [];
  globalThis.fetch = async (url, init) => {
    bodies.push(JSON.parse(init.body));
    const next = responses.shift();
    return typeof next === "function" ? next() : next;
  };
  return bodies;
}

// Every test uses its own URL, because the client remembers quirks per endpoint.
let n = 0;
const conn = () => ({ baseUrl: `https://api${++n}.example.com/v1`, model: "m" });

test("streams content and reads usage", async () => {
  stubFetch(sse([delta("Hello"), delta(" world"), { choices: [], usage: { completion_tokens: 2, prompt_tokens: 7, prompt_tokens_details: { cached_tokens: 4 } } }]));
  const r = await streamChat(conn(), { messages: [], maxTokens: 10 });
  assert.equal(r.error, "");
  assert.equal(r.content, "Hello world");
  assert.equal(r.outputTokens, 2);
  assert.equal(r.promptTokens, 7);
  assert.equal(r.cachedTokens, 4);
  assert.equal(r.tokenTimes.length, 2);
});

test("splits inline <think> tags and reasoning fields into reasoning", async () => {
  stubFetch(sse([delta("<think>"), delta("hmm"), delta("ok</think>Answer"), delta("", { reasoning_content: "more" })]));
  const r = await streamChat(conn(), { messages: [] });
  assert.equal(r.reasoning, "hmmokmore");
  assert.equal(r.content, "Answer");
});

test("drops stream_options when an older server rejects it", async () => {
  const bodies = stubFetch(error(400, "unknown field stream_options"), sse([delta("ok")]));
  const r = await streamChat(conn(), { messages: [] });
  assert.equal(r.error, "");
  assert.ok(bodies[0].stream_options);
  assert.equal(bodies[1].stream_options, undefined);
});

test("caps output at 90% of a per-minute token limit", async () => {
  const bodies = stubFetch(error(429, "Request too large for model. Limit 1000, Requested 1024"), sse([delta("ok")]));
  const r = await streamChat(conn(), { messages: [], maxTokens: 1024 });
  assert.equal(bodies[1].max_tokens, 900);
  assert.equal(r.cappedTo, 900);
});

test("waits when the server says how long, and reports the wait", async () => {
  stubFetch(error(429, "Rate limit reached. Please try again in 5ms."), sse([delta("ok")]));
  const waits = [];
  const r = await streamChat(conn(), { messages: [], onWait: (ms) => waits.push(ms) });
  assert.equal(r.error, "");
  assert.deepEqual(waits, [5]);
});

test("gives up on a 429 that asks for too long a wait", async () => {
  stubFetch(error(429, "Please try again in 10m0s."));
  const r = await streamChat(conn(), { messages: [] });
  assert.equal(r.status, 429);
  assert.match(r.error, /try again/);
});

test("returns the last result when the retries run out", async () => {
  stubFetch(...Array.from({ length: 8 }, () => () => error(429, "Please try again in 1ms.")));
  const r = await streamChat(conn(), { messages: [] });
  assert.equal(r.status, 429);
});

test("an empty stream is an error, not a zero-token success", async () => {
  stubFetch(sse([]));
  const r = await streamChat(conn(), { messages: [] });
  assert.match(r.error, /without any tokens/);
});

test("retryDelayMs understands every format we've seen", () => {
  assert.equal(retryDelayMs("try again in 945ms"), 945);
  assert.equal(retryDelayMs("try again in 31.2s"), 31200);
  assert.equal(retryDelayMs("try again in 1m2.5s"), 62500);
  assert.equal(retryDelayMs("slow down", "7"), 7000);
  assert.ok(Number.isNaN(retryDelayMs("slow down")));
});
