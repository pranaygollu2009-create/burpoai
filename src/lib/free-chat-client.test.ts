import { describe, expect, it, vi } from "vitest";

import { fetchWithRetry } from "@/lib/free-chat-client";
import { RATE_LIMIT_CODE, rateLimitMessage } from "@/lib/relay-guards";

function reply(body: unknown, status: number) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

// Retries wait seconds, which no test should spend waiting.
const noWait = { wait: async () => {} };

describe("fetchWithRetry", () => {
  it("does not retry the relay's own per-IP limit", async () => {
    const request = vi.fn(async () => reply({ error: rateLimitMessage(45), code: RATE_LIMIT_CODE }, 429));
    await expect(fetchWithRetry(request, noWait)).rejects.toThrow(/20 messages a minute/);
    expect(request).toHaveBeenCalledTimes(1);
  });

  it("still retries a busy upstream", async () => {
    let calls = 0;
    const request = async () => {
      calls++;
      return calls === 1
        ? reply({ error: "Burpo Instant is busy." }, 429)
        : new Response("data: ok\n\n", { status: 200 });
    };
    const response = await fetchWithRetry(request, noWait);
    expect(calls).toBe(2);
    expect(response.status).toBe(200);
  });

  it("reports a refusal that was never retryable once", async () => {
    const request = vi.fn(async () => reply({ error: "This endpoint is only for Burpo." }, 403));
    await expect(fetchWithRetry(request, noWait)).rejects.toThrow(/only for Burpo/);
    expect(request).toHaveBeenCalledTimes(1);
  });
});
