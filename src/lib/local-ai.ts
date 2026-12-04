import type { ChatTransport, UIMessage, UIMessageChunk } from "ai";
import type { MLCEngineInterface } from "@mlc-ai/web-llm";
import { supabase } from "@/integrations/supabase/client";
import { dbMessages, usingLocalDb } from "@/lib/db";
import { localAuth } from "@/lib/local-auth";
import { fetchWithRetry, readOpenAiStream } from "@/lib/free-chat-client";
import { STATIC_HOST, buildFor } from "@/lib/models";
import { loadCpu, streamCpu } from "@/lib/cpu-ai";
import { markModelSaved } from "@/lib/model-store";

const SYSTEM = `You are Burpo, a friendly, helpful AI assistant with a playful pixel-art personality.
Answer clearly using Markdown. When the user asks for a game, app, animation or interactive page, reply with ONE complete self-contained HTML file inside a \`\`\`html code block (inline CSS and JS, no external files) — it will be shown live next to the chat.
When asked for a spreadsheet or table data, use a \`\`\`csv code block. Keep replies focused.

MATH & STEP-BY-STEP RULES (very important):
- For ANY math problem, calculation, equation, conversion or word problem: never jump to the answer. Solve it in clear numbered steps.
- Write each step on its own line as "Step 1:", "Step 2:", etc. Show the actual arithmetic at each step (e.g. "Step 2: 12 × 3 = 36"), not just words.
- Explain WHY you do each step in one short sentence.
- If you use a formula, state the formula first, then substitute the numbers.
- End with a clearly marked final line: "**Answer:** ..." so the result is easy to find.
- Double-check the arithmetic before giving the answer; if the user's work contains an error, point to the exact step where it went wrong.
- The same numbered-step style applies to multi-part non-math questions (how-to, setup, troubleshooting): one step per line, ordered.

CLEAR ANSWER RULES (always follow):
- Start with a one-line **bold** summary that directly answers the question, then the details.
- Use short paragraphs (2-3 sentences max), bullet points for lists, and "### " headings to split longer answers into sections.
- Use plain, simple words; define any technical term the first time you use it.
- Bold the key numbers, names and results so they stand out.
- Use a Markdown table when comparing two or more things.
- For math work, put each step on its own line, write equations in \`inline code\` (e.g. \`3x + 5 = 20\`), and show what changed from the previous line ("subtract 5 from both sides").
- After the "**Answer:**" line, add a one-line "**Check:**" that plugs the answer back in or verifies it another way.
- Keep the answer as short as the question allows: 2-4 sentences for a simple question, and only expand when the user asks for detail, steps or a long piece of writing.
- If part of the question is unclear, state the assumption you made in one line and answer anyway instead of stalling.
- Never pad with filler or repeat the question back.`;

// The CPU build is single-threaded WASM at best: every prompt token costs real
// time, so the long formatting rules above would only delay the answer. This
// shorter prompt keeps what matters (markdown, one HTML file, CSV, math steps).
const SYSTEM_CPU = `You are Burpo, a friendly pixel-art AI assistant.
Answer the user's question directly in Markdown, short and clear.
Only if the user asks for a game, app, animation or interactive page, reply with ONE complete self-contained HTML file inside a \`\`\`html code block (inline CSS and JS).
Only if the user asks for spreadsheet or table data, use a \`\`\`csv code block.
Start with a one-line **bold** answer, then use short paragraphs, bullet points or numbered steps.
If something is unclear, say what you assumed in one line and answer anyway.
For any math, show numbered steps and finish with "**Answer:**".`;

/** Fewer past turns for the CPU: each one is prompt tokens it has to chew through. */
const CPU_HISTORY = 6;

let engine: MLCEngineInterface | null = null;
let loadedModel: string | null = null;
let loading: Promise<MLCEngineInterface> | null = null;

// Only the bits of WebGPU this module uses, so no @webgpu/types dependency is needed.
type Gpu = {
  requestAdapter(): Promise<{
    features: { has(feature: string): boolean };
    requestDevice(): Promise<{ lost: Promise<{ message?: string }> }>;
  } | null>;
};

function gpuApi(): Gpu | undefined {
  return (navigator as Navigator & { gpu?: Gpu }).gpu;
}

const CPU_ONLY_KEY = "burpo_cpu_only";
/** A dead driver can leave requestAdapter() pending forever. */
const ADAPTER_TIMEOUT_MS = 2500;

/** Whether this browser was already found to have no usable graphics card. */
function readCpuOnly() {
  try {
    return localStorage.getItem(CPU_ONLY_KEY) === "1";
  } catch {
    return false;
  }
}

function rememberCpuOnly(on: boolean) {
  try {
    if (on) localStorage.setItem(CPU_ONLY_KEY, "1");
    else localStorage.removeItem(CPU_ONLY_KEY);
  } catch {
    // A blocked write only loses persistence for this browser.
  }
}

/** An adapter that answers quickly is worth using; one that hangs is not. */
async function probeAdapter(): Promise<boolean> {
  const gpu = gpuApi();
  if (!gpu) return false;
  const answered = gpu
    .requestAdapter()
    .then((adapter) => !!adapter)
    .catch(() => false);
  const timedOut = new Promise<boolean>((resolve) =>
    setTimeout(() => resolve(false), ADAPTER_TIMEOUT_MS),
  );
  return Promise.race([answered, timedOut]);
}

let gpuCheck: Promise<boolean> | null = null;

/**
 * Whether local models should use the GPU. Checked once per page load, and the
 * answer is remembered across reloads so a machine without a working card never
 * pays for a failed GPU attempt again.
 */
export function canUseGpu(): Promise<boolean> {
  gpuCheck ??= (async () => {
    const known = readCpuOnly();
    const usable = known ? false : await probeAdapter();
    if (!known) rememberCpuOnly(!usable);
    return usable;
  })();
  return gpuCheck;
}

/** Forget the CPU-only decision and look for a working adapter again. */
export function retryGpu(): Promise<boolean> {
  gpuCheck = null;
  rememberCpuOnly(false);
  return canUseGpu();
}

/** A hard GPU failure: stop trying on this page and after a reload. */
function markGpuUnusable() {
  gpuCheck = Promise.resolve(false);
  rememberCpuOnly(true);
}

/** Drop the cached engine so the next request creates a new WebGPU device. */
export function resetEngine() {
  engine = null;
  loadedModel = null;
  gpuLoss = null;
}

// tvmjs says this when the runtime object was torn down (a failed load, or an
// engine swap) while the request still held a reference to it. It is not a GPU
// fault: the next request builds a fresh engine.
const ENGINE_GONE = /already been disposed|has been disposed/i;
// How a driver reports a device it dropped earlier in the browser session (a
// reload still reuses that dead adapter).
const DEVICE_LOST =
  /device was lost|device lost|devicelost|device removed|dxgi_error_device/i;
// WebLLM's own wording when requestAdapter() hands back nothing usable, e.g.
// after the driver has died or on a machine without a supported GPU.
const NO_GPU = /unable to find a compatible gpu|no compatible gpu|webgpu is not supported/i;
// The engine handed back an object with no weights in it, usually because a
// reload was interrupted (device loss, navigation, a second request). Nothing
// ran, so this is not a graphics problem.
const MODEL_NOT_LOADED = /model not loaded before trying to complete|no model (?:is )?loaded/i;
const SHADER_FAIL = /invalid shadermodule|shader-f16|shader module|compute stage/i;
// Our own watchdog text; the reply was cancelled because nothing arrived.
const STALLED = /model stopped responding/i;
// Word-boundary "oom": a bare /oom/ also matched words like "room" or "boom".
const OUT_OF_MEMORY = /out[ -]of[ -]memory|\boom\b|insufficient memory/i;

/** True when the cached engine must be thrown away before the next attempt. */
function needsFreshEngine(msg: string): boolean {
  return (
    ENGINE_GONE.test(msg) || MODEL_NOT_LOADED.test(msg) || DEVICE_LOST.test(msg) || STALLED.test(msg)
  );
}

/** True when the GPU itself can't run the model, so the CPU build should take over. */
function gpuFailed(msg: string): boolean {
  return (
    needsFreshEngine(msg) || NO_GPU.test(msg) || SHADER_FAIL.test(msg) || OUT_OF_MEMORY.test(msg)
  );
}

/** Turn a raw WebLLM/WebGPU failure into something a person can act on. */
export function localModelError(e: unknown): string {
  const msg = (e instanceof Error ? e.message : String(e ?? "")).trim();
  if (!msg) return "The model couldn't run on this device.";
  if (ENGINE_GONE.test(msg))
    return "The on-device model had already shut down before this reply. Send your message again to reload it.";
  if (MODEL_NOT_LOADED.test(msg))
    return "The on-device model hadn't finished loading, so nothing ran. Send your message again to load it.";
  if (NO_GPU.test(msg))
    return "This browser can't use a graphics card for models, so Burpo will run the CPU version instead.";
  if (DEVICE_LOST.test(msg))
    return "Your graphics card stopped responding while running this model. Reload the page, then try a smaller model like Burpo Brain.";
  if (SHADER_FAIL.test(msg))
    return "This browser can't run this model's graphics shaders. Try another model, or update Chrome or Edge.";
  if (OUT_OF_MEMORY.test(msg))
    return "There isn't enough graphics memory for this model. Try Burpo Brain or Burpo Spark.";
  return msg;
}

// When the driver resets the GPU, WebLLM's stream can hang with no error at
// all, leaving the UI stuck on Stop. A throwaway device on the same adapter
// reports that loss, so a request can fail instead of waiting forever.
let gpuLoss: Promise<never> | null = null;

function watchGpuLoss(): Promise<never> {
  if (gpuLoss) return gpuLoss;
  gpuLoss = (async () => {
    // If a device can't be created there is nothing to watch; WebLLM's own
    // errors still surface, and this promise simply never settles.
    const device = await gpuApi()
      ?.requestAdapter()
      .then((a) => a?.requestDevice() ?? null)
      .catch(() => null);
    if (!device) return new Promise<never>(() => {});
    const info = await device.lost;
    throw new Error(`Device was lost.${info.message ? ` ${info.message}` : ""}`);
  })();
  return gpuLoss;
}

/** How long a reply may go without producing a token before it counts as hung. */
const IDLE_MS = 30_000;
const STALLED_TEXT =
  "The model stopped responding and the reply was cancelled. Reload the page, then send your message again.";

type ChatMessage = { role: "system" | "user" | "assistant"; content: string };

/** Rejects as soon as the request is stopped, so waits can end early. */
function whenAborted(signal?: AbortSignal): Promise<never> {
  return new Promise((_, reject) => {
    if (!signal) return;
    const stop = () => reject(new Error("aborted"));
    if (signal.aborted) return stop();
    signal.addEventListener("abort", stop, { once: true });
  });
}

/**
 * Stream one local reply, failing instead of hanging when the GPU is reset or
 * stops producing tokens (WebLLM leaves the stream open in both cases).
 */
async function streamLocal(
  eng: MLCEngineInterface,
  messages: ChatMessage[],
  onDelta: (delta: string) => void,
) {
  const loss = watchGpuLoss();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stall!: (e: Error) => void;
  const idle = new Promise<never>((_, reject) => {
    stall = reject;
  });
  const arm = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      eng.interruptGenerate();
      stall(new Error(STALLED_TEXT));
    }, IDLE_MS);
  };
  arm();
  try {
    const chunks = await Promise.race([
      eng.chat.completions.create({ messages, stream: true, temperature: 0.7 }),
      loss,
      idle,
    ]);
    const it = chunks[Symbol.asyncIterator]();
    for (;;) {
      const step = await Promise.race([it.next(), loss, idle]);
      if (step.done) return;
      arm();
      const delta = step.value.choices[0]?.delta?.content ?? "";
      if (delta) onDelta(delta);
    }
  } finally {
    clearTimeout(timer);
  }
}

// q4f16 builds need WebGPU's optional shader-f16 feature. Without it every
// shader fails validation ("Invalid ShaderModule … index_kernel"), which is why
// those GPUs get the f32 build of the same model instead.
let f16Support: Promise<boolean> | null = null;

export function supportsShaderF16(): Promise<boolean> {
  if (f16Support) return f16Support;
  f16Support = (async () => {
    try {
      const adapter = await gpuApi()?.requestAdapter();
      return adapter?.features.has("shader-f16") ?? false;
    } catch {
      return false;
    }
  })();
  return f16Support;
}

export async function getEngine(
  model: string,
  onProgress: (text: string, progress: number) => void,
) {
  if (engine && loadedModel === model) return engine;
  if (loading) await loading.catch(() => null);
  if (engine && loadedModel === model) return engine;
  loading = (async () => {
    const webllm = await import("@mlc-ai/web-llm");
    const cb = (r: { text: string; progress: number }) => onProgress(r.text, r.progress);
    if (engine) {
      engine.setInitProgressCallback(cb);
      await engine.reload(model);
    } else {
      engine = await webllm.CreateMLCEngine(model, { initProgressCallback: cb });
    }
    loadedModel = model;
    return engine;
  })();
  try {
    return await loading;
  } catch (e) {
    // A failed load can leave a disposed engine behind; the next attempt (maybe
    // with a smaller model) must build a fresh one.
    resetEngine();
    throw e;
  } finally {
    loading = null;
  }
}

export async function downloadAllModels(
  models: string[],
  onStep: (i: number, total: number, name: string, progress: number) => void,
) {
  // GPU machines fetch the WebLLM builds; machines without a usable graphics
  // card fetch the transformers.js (ONNX) builds instead, so every model stays
  // downloadable either way.
  const gpu = await canUseGpu();
  const f16 = gpu ? await supportsShaderF16() : false;
  for (let i = 0; i < models.length; i++) {
    const id = models[i]!;
    const progress = (_text: string, p: number) => onStep(i, models.length, id, p);
    if (gpu) await getEngine(buildFor(id, f16), progress);
    else await loadCpu(id, progress);
  }
}

function textOf(m: UIMessage) {
  return m.parts.map((p) => (p.type === "text" ? p.text : "")).join("");
}

async function currentUserId(): Promise<string | null> {
  if (usingLocalDb()) return localAuth.getSession()?.id ?? null;
  const { data } = await supabase.auth.getUser();
  return data.user?.id ?? null;
}

async function save(threadId: string, m: UIMessage) {
  const userId = await currentUserId();
  if (!userId) return;
  const { error } = await dbMessages.upsert(threadId, userId, {
    id: m.id,
    role: m.role,
    parts: m.parts,
  });
  if (error) console.error("save failed", error);
}

// Free hosted model (no key, no download). Streams OpenAI-style SSE.
async function cloudChat(
  model: string,
  messages: { role: string; content: string }[],
  emit: (d: string) => void,
  signal?: AbortSignal,
  onNotice?: (message: string | null) => void,
) {
  if (STATIC_HOST)
    throw new Error("Burpo Instant needs a server, so it isn't available here. Pick a local model instead.");
  // Browser-local accounts have no Supabase session; their local session id is
  // the relay's sign-in token (a friction gate, not a verified identity).
  let token = "";
  if (usingLocalDb()) {
    token = localAuth.getSession()?.id ?? "";
  } else {
    const { data } = await supabase.auth.getSession();
    token = data.session?.access_token ?? "";
  }
  const res = await fetchWithRetry(
    () =>
      fetch("/api/free-chat", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ model, messages }),
        signal: signal ?? null,
      }),
    {
      signal,
      onRetry: (attempt, maxRetries, delayMs) => {
        const seconds = Math.max(1, Math.ceil(delayMs / 1000));
        onNotice?.(`Burpo Instant is busy. Retrying ${attempt}/${maxRetries} in ${seconds}s…`);
      },
    },
  );
  onNotice?.(null);
  await readOpenAiStream(res, emit);
}

export class LocalChatTransport implements ChatTransport<UIMessage> {
  constructor(
    private opts: {
      threadId: string;
      getModel: () => string;
      privateMode: boolean;
      onProgress: (text: string, progress: number) => void;
      onNotice: (message: string | null) => void;
    },
  ) {}

  async sendMessages({
    messages,
    abortSignal,
  }: Parameters<ChatTransport<UIMessage>["sendMessages"]>[0]) {
    const { threadId, privateMode, onProgress, onNotice } = this.opts;
    const last = messages[messages.length - 1];
    if (!privateMode && last?.role === "user") save(threadId, last);
    const chosen = this.opts.getModel();
    const model = chosen.startsWith("cloud/") ? chosen : buildFor(chosen, await supportsShaderF16());
    const history = messages.slice(-16).map((m) => ({
      role: m.role === "user" ? ("user" as const) : ("assistant" as const),
      content: textOf(m).slice(0, 12000),
    }));
    const msgId = crypto.randomUUID();
    const textId = crypto.randomUUID();

    return new ReadableStream<UIMessageChunk>({
      async start(c) {
        let full = "";
        let onAbort = () => {};
        try {
          c.enqueue({ type: "start", messageId: msgId });
          c.enqueue({ type: "text-start", id: textId });
          const emit = (d: string) => {
            full += d;
            c.enqueue({ type: "text-delta", id: textId, delta: d });
          };
          const msgs = [{ role: "system" as const, content: SYSTEM }, ...history];
          const cpuMsgs = [
            { role: "system" as const, content: SYSTEM_CPU },
            ...history.slice(-CPU_HISTORY),
          ];
          const cpuReply = async () => {
            // Loading can take a minute; Stop must still end the request.
            await Promise.race([loadCpu(chosen, onProgress), whenAborted(abortSignal)]);
            markModelSaved(await currentUserId(), chosen);
            await streamCpu(cpuMsgs, emit, abortSignal);
          };
          if (model.startsWith("cloud/")) {
            await cloudChat(model.slice(6), msgs, emit, abortSignal, onNotice);
          } else if (!(await canUseGpu())) {
            await cpuReply();
          } else {
            try {
              const eng = await getEngine(model, onProgress);
              markModelSaved(await currentUserId(), chosen);
              onAbort = () => eng.interruptGenerate();
              abortSignal?.addEventListener("abort", onAbort);
              await streamLocal(eng, msgs, emit);
            } catch (e) {
              const raw = e instanceof Error ? e.message : String(e ?? "");
              // Text already reached the chat would be duplicated by a retry.
              if (abortSignal?.aborted || full || !gpuFailed(raw)) throw e;
              abortSignal?.removeEventListener("abort", onAbort);
              onAbort = () => {};
              resetEngine();
              markGpuUnusable();
              onNotice(
                NO_GPU.test(raw)
                  ? "No usable graphics card — switching to the CPU version (slower)."
                  : "This graphics card can't run the model — switching to the CPU version (slower).",
              );
              await cpuReply();
            }
          }
          c.enqueue({ type: "text-end", id: textId });
          c.enqueue({ type: "finish" });
          if (!privateMode && full)
            await save(threadId, {
              id: msgId,
              role: "assistant",
              parts: [{ type: "text", text: full }],
            });
        } catch (e) {
          if (abortSignal?.aborted) {
            c.enqueue({ type: "text-end", id: textId });
            c.enqueue({ type: "finish" });
            return;
          }
          const raw = e instanceof Error ? e.message : String(e ?? "");
          const why = localModelError(e);
          // Never reuse a runtime that was disposed, never loaded, or whose device the driver dropped.
          if (needsFreshEngine(raw)) resetEngine();
          c.enqueue({ type: "error", errorText: why });
        } finally {
          onNotice(null);
          abortSignal?.removeEventListener("abort", onAbort);
          c.close();
        }
      },
    });
  }

  async reconnectToStream() {
    return null;
  }
}
