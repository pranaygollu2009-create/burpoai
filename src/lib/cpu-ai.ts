// CPU fallback for the on-device models. transformers.js runs quantized ONNX
// builds of the same model families through WebAssembly, so a machine without a
// usable GPU (or with a broken WebGPU driver) can still chat locally.
// Slower than WebGPU, but it needs no graphics card. The model lives in a
// worker (./cpu-worker.ts), because generating a token blocks its thread.

import { findModel } from "@/lib/models";

type Message = { role: "system" | "user" | "assistant"; content: string };

type Handler = {
  onProgress?: (text: string, progress: number) => void;
  onDelta?: (text: string) => void;
  resolve: () => void;
  reject: (e: Error) => void;
};

let worker: Worker | null = null;
let loadedModel: string | null = null;
let nextId = 1;
let active: { id: number; handler: Handler } | null = null;

function ensureWorker(): Worker {
  if (worker) return worker;
  worker = new Worker(new URL("./cpu-worker.ts", import.meta.url), { type: "module" });
  worker.addEventListener("message", (event: MessageEvent) => {
    const data = event.data as { id: number; type: string; text?: string; progress?: number; error?: string };
    if (!active || data.id !== active.id) return;
    const { handler } = active;
    if (data.type === "progress") handler.onProgress?.(data.text ?? "", data.progress ?? 0);
    else if (data.type === "delta") handler.onDelta?.(data.text ?? "");
    else if (data.type === "ready" || data.type === "done") {
      active = null;
      handler.resolve();
    } else if (data.type === "error") {
      active = null;
      handler.reject(new Error(data.error ?? "The CPU model failed."));
    }
  });
  return worker;
}

function request(
  message: { type: "load"; repo: string } | { type: "generate"; messages: Message[] },
  handler: Omit<Handler, "resolve" | "reject">,
): Promise<void> {
  const id = nextId++;
  const w = ensureWorker();
  return new Promise<void>((resolve, reject) => {
    active = { id, handler: { ...handler, resolve, reject } };
    w.postMessage({ ...message, id });
  });
}

/** Stop the worker; the next request starts from a clean one. */
function resetCpuEngine() {
  active?.handler.reject(new Error("The CPU model was shut down."));
  active = null;
  loadedModel = null;
  worker?.terminate();
  worker = null;
}

export async function loadCpu(
  model: string,
  onProgress: (text: string, progress: number) => void,
): Promise<void> {
  const repo = findModel(model)?.cpu;
  if (!repo) throw new Error("This model has no CPU version.");
  if (loadedModel === model) return;
  try {
    await request({ type: "load", repo }, { onProgress });
    loadedModel = model;
  } catch (e) {
    resetCpuEngine();
    throw e;
  }
}

export async function streamCpu(
  messages: Message[],
  onDelta: (delta: string) => void,
  signal?: AbortSignal,
): Promise<void> {
  if (!loadedModel) throw new Error("The CPU model isn't loaded.");
  if (signal?.aborted) throw new Error("aborted");
  const abort = () => {
    worker?.postMessage({ type: "abort" });
    // Stop waiting now; the worker notices at its next token.
    active?.handler.reject(new Error("aborted"));
    active = null;
  };
  signal?.addEventListener("abort", abort);
  try {
    await request({ type: "generate", messages }, { onDelta });
  } finally {
    signal?.removeEventListener("abort", abort);
  }
}
