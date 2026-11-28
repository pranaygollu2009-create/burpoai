import { describe, expect, it } from "vitest";

import { localModelError } from "@/lib/local-ai";

describe("localModelError", () => {
  it("does not blame the graphics card when the engine was already disposed", () => {
    const message = localModelError(new Error("Object has already been disposed"));
    expect(message).not.toMatch(/graphics card|gpu/i);
    expect(message).toMatch(/send your message again/i);
  });

  it("says nothing ran when the engine had no model loaded", () => {
    const message = localModelError(
      new Error(
        "Model not loaded before trying to complete ChatCompletionRequest. Please ensure you have called MLCEngine.reload(model) to load the model before initiating APIs.",
      ),
    );
    expect(message).not.toMatch(/graphics card|gpu/i);
    expect(message).toMatch(/hadn't finished loading/i);
  });

  it("explains a missing or unusable adapter instead of pasting WebLLM's advice", () => {
    const message = localModelError(
      new Error(
        "Unable to find a compatible GPU. This issue might be because your computer doesn't have a GPU, your system settings are not configured properly.",
      ),
    );
    expect(message).not.toMatch(/webgpureport|compatible GPU/i);
    expect(message).toMatch(/CPU version/i);
  });

  it("still names a device the driver dropped", () => {
    expect(localModelError(new Error("DXGI_ERROR_DEVICE_HUNG: Device was lost."))).toMatch(
      /graphics card stopped responding/i,
    );
  });

  it("keeps the shader and memory guidance", () => {
    expect(localModelError(new Error("Invalid ShaderModule index_kernel"))).toMatch(/shaders/i);
    expect(localModelError(new Error("Out of memory"))).toMatch(/graphics memory/i);
  });

  it("leaves the stall message readable", () => {
    const stall =
      "The model stopped responding and the reply was cancelled. Reload the page, then send your message again.";
    expect(localModelError(new Error(stall))).toBe(stall);
  });

  it("passes unrecognised messages through unchanged", () => {
    expect(localModelError(new Error("Failed to fetch"))).toBe("Failed to fetch");
    expect(localModelError("boom")).toBe("boom");
  });

  it("falls back for an empty failure", () => {
    expect(localModelError(new Error("   "))).toMatch(/couldn't run/i);
  });
});
