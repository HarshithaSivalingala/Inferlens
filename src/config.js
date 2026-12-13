// Static configuration: providers, the questions on the Plan page, and run depths.

/** Endpoint presets. `key`: whether the provider needs an API key. `ctx`: assumed context window. */
export const PRESETS = {
  ollama: { name: "Ollama", url: "http://localhost:11434/v1", key: false, ctx: 4096,
    hint: 'Quit the Ollama app, then run <code>OLLAMA_ORIGINS="*" ollama serve</code> so the browser may connect.' },
  lmstudio: { name: "LM Studio", url: "http://localhost:1234/v1", key: false, ctx: 4096,
    hint: "In LM Studio's Developer tab, start the server and turn on Enable CORS." },
  vllm: { name: "vLLM", url: "http://localhost:8000/v1", key: false, ctx: 8192, hint: "Start with <code>vllm serve &lt;model&gt;</code>." },
  sglang: { name: "SGLang", url: "http://localhost:30000/v1", key: false, ctx: 8192 },
  llamacpp: { name: "llama.cpp", url: "http://localhost:8080/v1", key: false, ctx: 4096,
    hint: "Start with <code>llama-server -m model.gguf -c 8192</code>." },
  openai: { name: "OpenAI", url: "https://api.openai.com/v1", key: true, ctx: 16384 },
  groq: { name: "Groq", url: "https://api.groq.com/openai/v1", key: true, ctx: 16384,
    hint: "Free-tier rate limits can make Capacity fail at higher levels." },
  openrouter: { name: "OpenRouter", url: "https://openrouter.ai/api/v1", key: true, ctx: 16384 },
  together: { name: "Together AI", url: "https://api.together.xyz/v1", key: true, ctx: 16384 },
  fireworks: { name: "Fireworks", url: "https://api.fireworks.ai/inference/v1", key: true, ctx: 16384 },
  nebius: { name: "Nebius", url: "https://api.tokenfactory.nebius.com/v1", key: true, ctx: 16384 },
  custom: { name: "Custom", url: "", key: true, ctx: 8192,
    hint: "Any server with streaming <code>/v1/chat/completions</code> that allows browser requests (CORS)." },
};

/** Presets that run on the user's own machine, so there is no per-token bill. */
export const LOCAL_PRESETS = new Set(["ollama", "lmstudio", "vllm", "sglang", "llamacpp"]);

/** The questions on the Plan page and the benchmarks each one runs. */
export const GOALS = [
  { id: "responsive", name: "Responsiveness", question: "How long until words appear, and how fast do they stream?", tests: ["speed", "decode"] },
  { id: "longdocs", name: "Long documents", question: "How fast does it read a big prompt, and does it find facts buried inside?", tests: ["prefill", "needle"] },
  { id: "caching", name: "Prompt caching", question: "Does a repeated prompt, like a long system prompt, come back faster?", tests: ["cache"] },
  { id: "reasoning", name: "Reasoning", question: "How long does it think before the answer starts?", tests: ["thinking"] },
  { id: "capacity", name: "Capacity", question: "What happens to speed and waiting when many people use it at once?", tests: ["load"] },
];
export const DEFAULT_GOALS = ["responsive", "longdocs", "caching"];

export const DEPTHS = {
  quick: { label: "Quick", runs: 2, maxTokens: 128, longTokens: 400, ctxCap: 4096, concurrency: [1, 2, 4], note: "A first look in a minute or two." },
  standard: { label: "Standard", runs: 3, maxTokens: 256, longTokens: 1024, ctxCap: 8192, concurrency: [1, 2, 4, 8], note: "Balanced: enough samples to trust the medians." },
  thorough: { label: "Thorough", runs: 5, maxTokens: 512, longTokens: 2048, ctxCap: 32768, concurrency: [1, 2, 4, 8, 16], note: "More runs, longer outputs and bigger documents. Uses many more tokens." },
};

/** Up to six models in a lineup, so every chart stays readable. */
export const MAX_LINEUP = 6;
export const REPORTS_KEPT = 12;
export const DATE_FORMAT = { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" };
