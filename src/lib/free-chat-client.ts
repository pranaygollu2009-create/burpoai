import { RATE_LIMIT_CODE } from "@/lib/relay-guards";

const RETRYABLE_STATUSES = new Set([429, 500, 502, 503, 504]);
// The relay's own per-IP cap clears only when its window ends, so retrying
// inside it would just produce more 429s. It ends the attempt with one message.

type RetryOptions = {
  signal?: AbortSignal | undefined;
  onRetry?: (attempt: number, maxRetries: number, delayMs: number) => void;
  maxAttempts?: number;
  wait?: (ms: number, signal?: AbortSignal) => Promise<void>;
};

export function waitBeforeRetry(ms: number, signal?: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException("The request was aborted.", "AbortError"));
      return;
    }
    const timer = window.setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      window.clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      reject(new DOMException("The request was aborted.", "AbortError"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

export function retryDelayMs(retryAfter: string | null, retryIndex: number, random = Math.random) {
  if (retryAfter) {
    const seconds = Number(retryAfter);
    if (Number.isFinite(seconds) && seconds >= 0) return Math.max(1000, seconds * 1000);
    const date = Date.parse(retryAfter);
    if (Number.isFinite(date)) return Math.max(1000, date - Date.now());
  }
  return 2000 * 2 ** retryIndex + Math.floor(random() * 500);
}

async function responseFailure(response: Response) {
  const text = await response.text().catch(() => "");
  try {
    const body = JSON.parse(text) as {
      error?: string | { message?: string };
      message?: string;
      code?: unknown;
    };
    const code = typeof body.code === "string" ? body.code : null;
    if (typeof body.error === "string") return { message: body.error, code };
    if (typeof body.error?.message === "string") return { message: body.error.message, code };
    if (body.message) return { message: body.message, code };
  } catch {
    // The app supplies a safe message when the upstream response is not JSON.
  }
  return {
    message:
      response.status === 429
        ? "Burpo Instant is busy — wait a few seconds and try again."
        : `Burpo Instant is unavailable right now (${response.status}).`,
    code: null,
  };
}

export async function fetchWithRetry(request: () => Promise<Response>, options: RetryOptions = {}) {
  const maxAttempts = options.maxAttempts ?? 3;
  const wait = options.wait ?? waitBeforeRetry;
  let lastError = "Burpo Instant is unavailable right now.";

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const response = await request();
    if (response.ok && response.body) return response;
    const failure = await responseFailure(response);
    lastError = failure.message;
    const canRetry =
      RETRYABLE_STATUSES.has(response.status) &&
      failure.code !== RATE_LIMIT_CODE &&
      attempt < maxAttempts - 1;
    if (!canRetry) throw new Error(lastError);
    const delay = retryDelayMs(response.headers.get("retry-after"), attempt);
    options.onRetry?.(attempt + 1, maxAttempts - 1, delay);
    await wait(delay, options.signal);
  }
  throw new Error(lastError);
}

function eventError(payload: unknown) {
  if (!payload || typeof payload !== "object" || !("error" in payload)) return null;
  const error = (payload as { error?: unknown }).error;
  if (typeof error === "string") return error;
  if (error && typeof error === "object" && "message" in error) {
    const message = (error as { message?: unknown }).message;
    if (typeof message === "string") return message;
  }
  return "Burpo Instant could not answer that message.";
}

export async function readOpenAiStream(response: Response, emit: (delta: string) => void) {
  if (!response.body) throw new Error("Burpo Instant sent an empty reply. Please try again.");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let receivedText = false;

  const processLine = (line: string) => {
    const trimmed = line.trim();
    if (!trimmed.startsWith("data:")) return false;
    const data = trimmed.slice(5).trim();
    if (data === "[DONE]") return true;
    let payload: unknown;
    try {
      payload = JSON.parse(data);
    } catch {
      return false;
    }
    const error = eventError(payload);
    if (error) throw new Error(error);
    const delta = (payload as { choices?: { delta?: { content?: unknown } }[] }).choices?.[0]?.delta
      ?.content;
    if (typeof delta === "string" && delta) {
      receivedText = true;
      emit(delta);
    }
    return false;
  };

  for (;;) {
    const { value, done } = await reader.read();
    buffer += decoder.decode(value, { stream: !done });
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    let finished = false;
    for (const line of lines) {
      if (processLine(line)) {
        finished = true;
        break;
      }
    }
    if (finished || done) break;
  }
  if (buffer) processLine(buffer);
  if (!receivedText) throw new Error("Burpo Instant sent an empty reply. Please try again.");
}
