import { beforeEach, describe, expect, it, vi } from "vitest";

const KEY = "burpo_cpu_only";

function stubAdapter(answer: "ok" | "none" | "throw") {
  const requestAdapter = vi.fn(async () => {
    if (answer === "ok") return {};
    if (answer === "throw") throw new Error("no adapter");
    return null;
  });
  Object.defineProperty(navigator, "gpu", { configurable: true, value: { requestAdapter } });
  return requestAdapter;
}

// Fresh module state per test: the decision is cached for the life of a page.
async function localAi() {
  return import("@/lib/local-ai");
}

beforeEach(() => {
  vi.resetModules();
  localStorage.clear();
  delete (navigator as unknown as Record<string, unknown>)["gpu"];
});

describe("canUseGpu", () => {
  it("skips the adapter when the CPU-only decision was remembered", async () => {
    localStorage.setItem(KEY, "1");
    const requestAdapter = stubAdapter("ok");
    const { canUseGpu } = await localAi();

    expect(await canUseGpu()).toBe(false);
    expect(requestAdapter).not.toHaveBeenCalled();
  });

  it("uses the GPU when an adapter answers", async () => {
    stubAdapter("ok");
    const { canUseGpu } = await localAi();

    expect(await canUseGpu()).toBe(true);
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it("falls back to the CPU and remembers it when there is no adapter", async () => {
    stubAdapter("none");
    const { canUseGpu } = await localAi();

    expect(await canUseGpu()).toBe(false);
    expect(localStorage.getItem(KEY)).toBe("1");
  });

  it("falls back to the CPU when the adapter request throws", async () => {
    stubAdapter("throw");
    const { canUseGpu } = await localAi();

    expect(await canUseGpu()).toBe(false);
  });

  it("reports the CPU when the browser has no WebGPU at all", async () => {
    const { canUseGpu } = await localAi();

    expect(await canUseGpu()).toBe(false);
  });

  it("checks again after a retry clears the remembered decision", async () => {
    localStorage.setItem(KEY, "1");
    stubAdapter("ok");
    const { canUseGpu, retryGpu } = await localAi();

    expect(await canUseGpu()).toBe(false);
    expect(await retryGpu()).toBe(true);
    expect(localStorage.getItem(KEY)).toBeNull();
  });
});
