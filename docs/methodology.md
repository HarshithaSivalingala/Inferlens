# How InferLens measures things

Every number comes from streamed responses timed in the browser with `performance.now()`. These are the rules each test follows, and the places where the numbers can mislead.

## Ground rules

- **Warm-up first.** Each model gets one short, unmeasured request before its first test, so the time spent loading a local model into memory doesn't land in the results. If the warm-up fails, that model's tests are marked failed and skipped.
- **No accidental caching.** Every prompt starts with a random tag, so a server can't answer from an earlier request's cache. The Cache test is the one exception, because caching is what it measures.
- **Temperature 0**, unless the server rejects the field.
- **Token counts** come from the server's `usage` report when it sends one. Otherwise each streamed chunk counts as one token.
- **Waiting isn't measured.** When a provider rate-limits a request, InferLens waits as long as the provider asks (up to 65 s at a time and 120 s per request) and then retries. The wait is left out of every timing, and the report says how long it waited in total.

## The tests

**Speed.** Several identical requests. *Time to first token* runs from sending the request to the first streamed token, thinking included. *Output speed* for one request is `(tokens − 1) / (last token − first token)`. The headline is the median. If output speed varies more than 2× between runs, the report flags it as noisy.

**Decode.** One long answer, compared half against half. "2nd half 8% slower" means the model slowed down as its output grew, which is usually KV-cache pressure.

Some servers, MLX in particular, send several tokens per chunk. In that case the gap between chunks isn't the gap between tokens. InferLens spots the batching from the token count and switches to time per token from request totals.

**Prefill.** First-token time at several prompt sizes, with a least-squares line through them. Prompt-reading speed is `1 / slope`. If the fit is poor (R² below 0.6), fixed overhead is swamping the per-token cost, and the result is reported as a lower bound ("at least N tok/s"), not a number to trust.

**Cache.** The same long prompt sent cold, then again warm. The speedup is cold first-token time divided by warm. InferLens also reads `usage.prompt_tokens_details.cached_tokens` when the server reports it, so a cache counts even when the timings are too close to call. A second variant keeps the long text but asks a different question at the end. That shows whether the cache reuses shared prefixes or only exact repeats.

**Needle.** A fact is hidden at 0, 25, 50, 75 and 100% depth in a filler document sized to the model's context window, and the model is asked to repeat it. Reasoning models get an answer budget large enough to finish thinking. If one still runs out, the result says "still thinking at the token limit", not "missed".

**Thinking.** For reasoning models: time from the request to the first reasoning token, then to the first answer token. Models that don't stream their reasoning show up as a long first-token time.

**Load.** Batches at rising concurrency (1, 2, 4…). For each level it records total output tokens per second across all requests in flight, per-request first-token times, and any rate-limit waits. A level marked "(limited)" was held back by the provider, not by the model.

## Known distortions

- Browsers open at most 6 connections at once to an `http://` origin. Load levels above 6 against a local server measure the browser queue too.
- Timings include the network round trip. For cloud providers that's real latency users will feel; but it means InferLens measures the experience, not the GPU in isolation.
- A short Quick run has few samples. Use Standard or Thorough before drawing fine-grained conclusions.
