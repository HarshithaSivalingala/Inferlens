# InferLens

InferLens benchmarks LLM endpoints from your browser. Point it at Ollama on your laptop, a vLLM box, Groq, OpenRouter or anything else that speaks the OpenAI API, pick what you want to know, and it sends real prompts, times every token and writes up what it found.

I built it because the numbers I cared about were scattered. Provider pages list throughput, `ollama run --verbose` gives one eval rate, and none of it answers the questions you have when choosing a model: how long until the first word shows up? Does it slow down on a long document? Does caching actually help? What happens when four people use it at once? InferLens asks those questions the same way for every model, so local and cloud models sit side by side in one report.

There's no backend and nothing to install. Requests go straight from your browser to the endpoints you add, and API keys stay in memory unless you tick "Remember".

![A report comparing qwen3.5:9b on a MacBook with Qwen 27B on Groq](docs/screenshot.png)

## Try it

```bash
git clone https://github.com/HarshithaSivalingala/Inferlens.git
cd Inferlens
npm start            # or: python3 -m http.server 8000
```

Open <http://localhost:8000>. It has to be served over http. Opening `index.html` straight from disk won't work, because browsers don't load ES modules from `file://`.

It starts empty: add an endpoint in the sidebar, tick a few models, choose your questions and press **Start run**.

## Using it with real models

**Ollama.** Browsers need Ollama's permission to connect, so quit the Ollama app and start it like this:

```bash
OLLAMA_ORIGINS="*" ollama serve
```

Then **+ Add endpoint → Ollama → Connect** and tick the models you want. Ollama's default context window is 4,096 tokens; InferLens notices and sizes long-document prompts to fit.

**Cloud providers.** Choose the provider, paste an API key and connect. Groq, OpenAI, OpenRouter, Together, Fireworks and Nebius are built in, and **Custom** takes any OpenAI-compatible base URL (vLLM, SGLang, LM Studio, llama.cpp). Before you start, the run plan shows how many requests and tokens a run will use, and the cost when the provider publishes prices.

## What it measures

You pick questions; each runs one or two tests.

| Question | Tests | What you get |
|---|---|---|
| How long until words appear, and how fast do they stream? | Speed, Decode | Time to first token, tokens per second, whether long answers slow down |
| How fast does it read a big prompt, and does it find facts inside? | Prefill, Needle | Prompt-reading speed from a fit across sizes; recall at 0–100% depth |
| Does a repeated prompt come back faster? | Cache | Cold vs warm first-token time, plus the server's own cached-token count |
| How long does it think before answering? | Thinking | Time spent reasoning vs time to the first answer word |
| What happens with many users at once? | Load | Throughput and wait times at 1, 2, 4, 8… concurrent requests |

The report starts with findings in plain sentences, such as "kept a steady pace through long answers" or "missed the fact at 50% depth". Then comes a scorecard, then a section per test with charts and per-model detail. You can copy it as Markdown or download JSON or CSV. The last 12 reports stay in your browser, and you can import one someone sends you.

How each number is computed is in [docs/methodology.md](docs/methodology.md).

## What real runs looked like

I checked InferLens against real models before trusting it: qwen3.5:9b on Ollama on a 16 GB MacBook, and gpt-oss-20b, gpt-oss-120b and Qwen 27B on Groq's free tier.

- **It agrees with other tools.** Ollama reported 22.8 tok/s and InferLens measured 22.6. On Groq it measured 945 and 484 tok/s for the two gpt-oss models, close to Artificial Analysis's published 928 and 477.
- **Cloud is much faster at writing and far faster at reading.** It wrote about 12× faster than the Mac and read prompts 30–60× faster. The Mac read prompts at about 175 tok/s, with a clean fit (R² 0.998).
- **Thinking time is the big gap.** The local reasoning model took about 32 s before its first answer word; on Groq it was 0.1–0.3 s.
- **Caching only helps exact repeats.** On Ollama a repeated prompt came back 77× faster, but only when the whole prompt matched.
- **Capacity is where hardware shows.** The Mac stayed at about 22 tok/s total however many users there were, so each user just waited longer, up to 39 s at 8 users. gpt-oss-120b scaled 3.9× to about 1,000 tok/s at 4 users.

Those runs also turned up about fifteen bugs, mostly around free-tier rate limits, servers that send tokens in batches, and reasoning models that spend their whole budget thinking. They're fixed and covered by tests now. Most fixes are general, but some were shaped by Groq's error messages, so expect rough edges with providers I haven't tried.

## Limits worth knowing

- **Browser connection cap.** Browsers open at most 6 connections at once to an `http://` server, so Load levels above 6 against a local server are partly limited by the browser, not the model.
- **CORS.** The provider has to allow requests from a web page. Most cloud APIs do; local servers usually need a flag (like `OLLAMA_ORIGINS` above).
- **Safari** blocks an HTTPS page from calling `http://localhost`, so use Chrome, Edge or Firefox for the hosted version with local models.
- **Rate limits.** On free tiers InferLens waits when the provider says to and caps output to fit per-minute limits. Waiting is never counted in timings, and the report says when it happened.

## Project layout

```
index.html              page shell; loads src/main.js as a module
assets/                 styles and favicon
src/
  main.js               boot: restore state, wire up the shell
  config.js             providers, questions, depths
  core/                 no DOM, runs in Node too
    client.js           streaming client: per-token timing, retries, rate limits
    demo-server.js      a simulated endpoint the tests run against
    stats.js, format.js
  benchmarks/           one file per test, plus shared helpers
  app/                  state, the run loop, findings, exports
  ui/                   one file per view, plus sidebar, charts and DOM helpers
tests/                  node --test suites
docs/                   methodology and architecture notes
```

Everything outside `src/ui/` and `src/main.js` is plain JavaScript with no DOM, which is why the benchmarks can run under Node in the tests. [docs/architecture.md](docs/architecture.md) walks through how the pieces fit.

## Tests

```bash
npm test
```

This needs Node 20 or newer and no dependencies. It covers the stats, the streaming client against a stubbed `fetch` (SSE parsing, think tags, retries, rate-limit waits and caps), every benchmark end to end against a simulated server, so no real model or API key is needed, and a full run through to the exported report.

## Deploying

It's a static site. On GitHub, go to **Settings → Pages → Source: GitHub Actions** and the included workflow publishes every push to `main`. Any other static host works too; just serve the folder.

## Fonts

The UI uses [Geist and Geist Mono](https://github.com/vercel/geist-font) (SIL Open Font License 1.1), loaded from Google Fonts. No font files are stored in this repo, and if Google Fonts is unreachable the system font takes over.
