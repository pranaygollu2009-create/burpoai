import { describe, expect, it } from "vitest";

import { isQuotaExceeded, parseLegacy, storageMessage } from "@/lib/idb";

const thread = {
  id: "t1",
  user_id: "u1",
  title: "New chat",
  model: "local/qwen",
  created_at: "2026-01-01T00:00:00.000Z",
  updated_at: "2026-01-01T00:00:00.000Z",
};

const message = {
  id: "m1",
  thread_id: "t1",
  user_id: "u1",
  sdk_id: "s1",
  role: "user",
  parts: [{ type: "text", text: "hi" }],
  created_at: "2026-01-01T00:00:01.000Z",
};

describe("parseLegacy", () => {
  it("keeps valid rows and drops malformed ones", () => {
    const raw = JSON.stringify({
      threads: [thread, { title: "no id" }, null],
      messages: [message, { thread_id: "t1" }],
    });

    const parsed = parseLegacy(raw);

    expect(parsed?.threads).toHaveLength(1);
    expect(parsed?.threads[0]?.id).toBe("t1");
    expect(parsed?.messages).toHaveLength(1);
    expect(parsed?.messages[0]?.sdk_id).toBe("s1");
  });

  it("returns empty arrays when the payload has no rows", () => {
    expect(parseLegacy("{}")).toEqual({ threads: [], messages: [] });
  });

  it("returns null for missing or unreadable payloads", () => {
    expect(parseLegacy(null)).toBeNull();
    expect(parseLegacy("")).toBeNull();
    expect(parseLegacy("{not json")).toBeNull();
  });
});

describe("quota detection", () => {
  it("recognises the DOMException browsers throw when storage is full", () => {
    expect(isQuotaExceeded(new DOMException("full", "QuotaExceededError"))).toBe(true);
    expect(isQuotaExceeded({ name: "NS_ERROR_DOM_QUOTA_REACHED" })).toBe(true);
    expect(isQuotaExceeded({ code: 22 })).toBe(true);
    expect(isQuotaExceeded({ code: 1014 })).toBe(true);
  });

  it("ignores unrelated failures", () => {
    expect(isQuotaExceeded(new Error("nope"))).toBe(false);
    expect(isQuotaExceeded(null)).toBe(false);
  });

  it("explains a full-storage failure and falls back for anything else", () => {
    expect(storageMessage(new DOMException("full", "QuotaExceededError"))).toMatch(/storage is full/i);
    expect(storageMessage(new Error("boom"))).toBe("boom");
    expect(storageMessage({})).toBe("Couldn't save to this browser's storage.");
  });
});
