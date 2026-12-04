export type ModelOption = {
  id: string;
  name: string;
  blurb: string;
  size: string;
  cloud?: boolean;
  /** Same model in a 32-bit build, for GPUs without WebGPU's shader-f16 feature. */
  f32?: string;
  /** Quantized ONNX build of the same model, for the CPU (WASM) fallback. */
  cpu?: string;
};

// Free open models that run inside the visitor's browser (WebGPU). No paid AI service involved.
// The default builds are q4f16_1, which need the optional `shader-f16` WebGPU
// feature. Plenty of GPUs (older AMD/Intel) lack it, and every shader then fails
// validation, so each model carries an f32 twin that runs there instead.
export const MODELS: ModelOption[] = [
  { id: "cloud/openai", name: "Burpo Instant", blurb: "No download, works anywhere", size: "0 GB", cloud: true },
  {
    id: "Qwen2.5-0.5B-Instruct-q4f16_1-MLC",
    name: "Burpo Spark",
    blurb: "Small and quick",
    size: "~0.4 GB",
    f32: "Qwen2.5-0.5B-Instruct-q4f32_1-MLC",
    cpu: "onnx-community/Qwen2.5-0.5B-Instruct",
  },
  {
    id: "Qwen2.5-1.5B-Instruct-q4f16_1-MLC",
    name: "Burpo Titan",
    blurb: "Best answers of the small ones",
    size: "~1 GB",
    f32: "Qwen2.5-1.5B-Instruct-q4f32_1-MLC",
    cpu: "onnx-community/Qwen2.5-1.5B-Instruct",
  },
  {
    id: "SmolLM2-360M-Instruct-q4f16_1-MLC",
    name: "Burpo Brain",
    blurb: "Tiniest download",
    size: "~0.25 GB",
    f32: "SmolLM2-360M-Instruct-q4f32_1-MLC",
    cpu: "onnx-community/SmolLM2-360M-Instruct-ONNX",
  },
  {
    id: "Qwen2.5-Coder-1.5B-Instruct-q4f16_1-MLC",
    name: "Burpo Coder",
    blurb: "Code & games",
    size: "~1 GB",
    f32: "Qwen2.5-Coder-1.5B-Instruct-q4f32_1-MLC",
    cpu: "onnx-community/Qwen2.5-Coder-1.5B-Instruct",
  },
  {
    id: "Llama-3.2-1B-Instruct-q4f16_1-MLC",
    name: "Burpo Pocket",
    blurb: "Fastest, tiny",
    size: "~0.9 GB",
    f32: "Llama-3.2-1B-Instruct-q4f32_1-MLC",
    cpu: "onnx-community/Llama-3.2-1B-Instruct-ONNX",
  },
];

// Set by vite.config.ts for the static (GitHub Pages) build, where there is no
// server to relay the hosted model. Undefined everywhere else.
declare const __STATIC_HOST__: boolean;
export const STATIC_HOST = typeof __STATIC_HOST__ !== "undefined" && __STATIC_HOST__;

export const DEFAULT_MODEL = "cloud/openai";

// Without Supabase there is no cloud relay, so a new local account must start on a
// model the browser can actually download and run.
export const LOCAL_DEFAULT_MODEL =
  MODELS.find((m) => !m.cloud)?.id ?? "Qwen2.5-0.5B-Instruct-q4f16_1-MLC";

export function defaultModelFor(_localMode?: boolean): string {
  // Burpo Instant works whenever there is a server to relay it (including the
  // browser-local account mode); only the static build has no server at all.
  return STATIC_HOST ? LOCAL_DEFAULT_MODEL : DEFAULT_MODEL;
}

/** What the picker offers here: no hosted model where there is no server for it. */
export const PICKER_MODELS = STATIC_HOST ? MODELS.filter((m) => !m.cloud) : MODELS;

export function findModel(id: string | null | undefined): ModelOption | undefined {
  return MODELS.find((m) => m.id === id);
}

/**
 * The MLC build to run for this model on this GPU. Models are listed under their
 * q4f16 id, but a GPU without `shader-f16` must use the f32 twin instead.
 */
export function buildFor(id: string, supportsF16: boolean): string {
  if (id.startsWith("cloud/") || supportsF16) return id;
  return findModel(id)?.f32 ?? id;
}
