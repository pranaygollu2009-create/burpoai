// Runs the CPU (WASM) models off the main thread. transformers.js generation
// blocks while each token is computed, so on the page it would freeze the chat.

import { env, pipeline, TextStreamer } from "@huggingface/transformers";

// WASM threads need cross-origin isolation (SharedArrayBuffer). Without it
// onnxruntime runs everything on one thread, which is why a CPU token took
// seconds. The app sends the COOP/COEP headers that make this true.
// onnxruntime's workers spin-wait on their barriers, so asking for every core
// froze the page on 4-core machines. Two threads leave the UI a core to itself.
const cores = self.navigator?.hardwareConcurrency ?? 2;
if (env.backends.onnx.wasm)
  env.backends.onnx.wasm.numThreads = self.crossOriginIsolated ? Math.max(1, Math.min(2, cores - 1)) : 1;
console.info(
  "[cpu-worker] isolated",
  self.crossOriginIsolated,
  "threads",
  env.backends.onnx.wasm?.numThreads,
);

type Message = { role: "system" | "user" | "assistant"; content: string };

type Request =
  | { id: number; type: "load"; repo: string }
  | { id: number; type: "generate"; messages: Message[] }
  | { type: "abort" };

type Tokenizer = ConstructorParameters<typeof TextStreamer>[0];

type Engine = {
  tokenizer: Tokenizer;
  (messages: Message[], options: Record<string, unknown>): Promise<unknown>;
};

let engine: Engine | null = null;
let loadedRepo: string | null = null;
let aborted = false;

function post(message: unknown) {
  self.postMessage(message);
}

function errorText(e: unknown) {
  return e instanceof Error ? e.message : String(e ?? "The CPU model failed.");
}

async function load(id: number, repo: string) {
  try {
    if (!engine || loadedRepo !== repo) {
      engine = (await pipeline("text-generation", repo, {
        device: "wasm",
        dtype: "q4",
        progress_callback: (info: { status: string; progress?: number }) => {
          if (info.status === "progress_total")
            post({ id, type: "progress", text: repo, progress: (info.progress ?? 0) / 100 });
        },
      })) as unknown as Engine;
      loadedRepo = repo;
    }
    post({ id, type: "ready" });
  } catch (e) {
    engine = null;
    loadedRepo = null;
    post({ id, type: "error", error: errorText(e) });
  }
}

// One generation at a time: a stopped request can still be mid-token, and the
// pipeline cannot be entered again until that call returns.
let chain: Promise<unknown> = Promise.resolve();

async function generate(id: number, messages: Message[]) {
  if (!engine) {
    post({ id, type: "error", error: "The CPU model isn't loaded." });
    return;
  }
  aborted = false;
  try {
    const streamer = new TextStreamer(engine.tokenizer, {
      skip_prompt: true,
      skip_special_tokens: true,
      callback_function: (text: string) => {
        if (aborted) throw new Error("aborted");
        post({ id, type: "delta", text });
      },
    });
    await engine(messages, {
      // A CPU token still costs a fraction of a second at best, so keep
      // answers short enough to actually finish.
      max_new_tokens: 128,
      do_sample: true,
      temperature: 0.7,
      streamer,
    });
    post({ id, type: "done" });
  } catch (e) {
    post({ id, type: "error", error: errorText(e) });
  }
}

self.addEventListener("message", (event: MessageEvent<Request>) => {
  const message = event.data;
  if (message.type === "abort") {
    aborted = true;
    return;
  }
  if (message.type === "load") void load(message.id, message.repo);
  else {
    const previous = chain;
    chain = (async () => {
      await previous.catch(() => {});
      await generate(message.id, message.messages);
    })();
  }
});
