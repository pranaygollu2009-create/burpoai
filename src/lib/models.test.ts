import { describe, expect, it } from "vitest";

import { MODELS, buildFor, findModel } from "@/lib/models";

describe("buildFor", () => {
  it("keeps the default q4f16 build on GPUs that support shader-f16", () => {
    for (const model of MODELS.filter((m) => !m.cloud)) {
      expect(buildFor(model.id, true)).toBe(model.id);
    }
  });

  it("switches every local model to its f32 twin when shader-f16 is missing", () => {
    for (const model of MODELS.filter((m) => !m.cloud)) {
      expect(model.f32, `${model.name} has no f32 build`).toBeTruthy();
      expect(buildFor(model.id, false)).toBe(model.f32);
      expect(buildFor(model.id, false)).not.toBe(model.id);
    }
  });

  it("gives every local model a CPU build to fall back to", () => {
    for (const model of MODELS.filter((m) => !m.cloud)) {
      expect(model.cpu, `${model.name} has no CPU build`).toBeTruthy();
      expect(model.cpu).not.toBe(model.id);
    }
  });

  it("never rewrites the hosted model or unknown ids", () => {
    expect(buildFor("cloud/openai", false)).toBe("cloud/openai");
    expect(buildFor("some-unlisted-model", false)).toBe("some-unlisted-model");
  });

  it("keeps the stored thread model pointing at the listed id", () => {
    // Threads store the q4f16 id; only the engine build is swapped at run time.
    const spark = findModel(buildFor("Qwen2.5-0.5B-Instruct-q4f16_1-MLC", false));
    expect(spark).toBeUndefined();
    expect(findModel("Qwen2.5-0.5B-Instruct-q4f16_1-MLC")?.name).toBe("Burpo Spark");
  });
});
