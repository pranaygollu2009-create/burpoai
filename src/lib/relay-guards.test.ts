import { afterEach, describe, expect, it, vi } from "vitest";

import { clientIp, createRateLimiter, fromOwnOrigin, rateLimitMessage } from "@/lib/relay-guards";

/** Only headers are read here, and fetch refuses to set Host on a real Request. */
function request(headers: Record<string, string>) {
  return { headers: new Headers(headers) } as unknown as Request;
}

describe("fromOwnOrigin", () => {
  it("lets Burpo's own page through", () => {
    expect(
      fromOwnOrigin(
        request({
          origin: "http://127.0.0.1:5175",
          host: "127.0.0.1:5175",
          "sec-fetch-site": "same-origin",
        }),
      ),
    ).toBe(true);
  });

  it("refuses another site, with or without the fetch metadata", () => {
    expect(
      fromOwnOrigin(
        request({
          origin: "https://evil.example",
          host: "127.0.0.1:5175",
          "sec-fetch-site": "cross-site",
        }),
      ),
    ).toBe(false);
    expect(fromOwnOrigin(request({ origin: "https://evil.example", host: "127.0.0.1:5175" }))).toBe(
      false,
    );
  });

  it("refuses a sibling subdomain", () => {
    expect(
      fromOwnOrigin(
        request({
          origin: "https://app.burpo.example",
          host: "burpo.example",
          "sec-fetch-site": "same-site",
        }),
      ),
    ).toBe(false);
  });

  it("matches on host, so an https origin behind a plain-host proxy passes", () => {
    expect(
      fromOwnOrigin(
        request({
          origin: "https://burpo.example",
          host: "burpo.example",
          "sec-fetch-site": "same-origin",
        }),
      ),
    ).toBe(true);
  });

  it("allows the non-browser clients that still need a token", () => {
    expect(fromOwnOrigin(request({ host: "127.0.0.1:5175" }))).toBe(true);
    expect(fromOwnOrigin(request({ host: "127.0.0.1:5175", "sec-fetch-site": "none" }))).toBe(true);
  });

  it("refuses an opaque or unparseable origin", () => {
    expect(fromOwnOrigin(request({ origin: "null", host: "127.0.0.1:5175" }))).toBe(false);
    expect(fromOwnOrigin(request({ origin: "not a url", host: "127.0.0.1:5175" }))).toBe(false);
  });

  it("treats another port as another origin", () => {
    expect(
      fromOwnOrigin(request({ origin: "http://127.0.0.1:3000", host: "127.0.0.1:5175" })),
    ).toBe(false);
  });
});

describe("clientIp", () => {
  it("uses the visitor's hop when a proxy adds its own", () => {
    expect(clientIp(request({ "x-forwarded-for": "203.0.113.5, 10.0.0.1" }))).toBe("203.0.113.5");
  });

  it("falls back to x-real-ip, then to one shared local bucket", () => {
    expect(clientIp(request({ "x-real-ip": "198.51.100.2" }))).toBe("198.51.100.2");
    expect(clientIp(request({}))).toBe("local");
  });
});

describe("createRateLimiter", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  /** Pin the clock so the window math is exact. */
  function at(iso: string) {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(iso));
  }

  it("allows a window's worth, then reports the seconds left", () => {
    at("2026-01-01T00:00:00Z");
    const limit = createRateLimiter({ windowMs: 60_000, max: 3 });
    expect([limit("a"), limit("a"), limit("a")]).toEqual([null, null, null]);
    expect(limit("a")).toBe(60);
    vi.setSystemTime(new Date("2026-01-01T00:00:20Z"));
    expect(limit("a")).toBe(40);
  });

  it("counts each address separately", () => {
    at("2026-01-01T00:00:00Z");
    const limit = createRateLimiter({ windowMs: 60_000, max: 2 });
    limit("a");
    limit("a");
    expect(limit("a")).toBe(60);
    expect(limit("b")).toBe(null);
  });

  it("opens a fresh window once the old one ends", () => {
    at("2026-01-01T00:00:00Z");
    const limit = createRateLimiter({ windowMs: 60_000, max: 1 });
    expect(limit("a")).toBe(null);
    expect(limit("a")).toBe(60);
    vi.setSystemTime(new Date("2026-01-01T00:01:00Z"));
    expect(limit("a")).toBe(null);
    expect(limit("a")).toBe(60);
  });

  it("rounds the remaining wait up to whole seconds", () => {
    at("2026-01-01T00:00:00Z");
    const limit = createRateLimiter({ windowMs: 60_000, max: 1 });
    limit("a");
    vi.setSystemTime(new Date("2026-01-01T00:00:59.700Z"));
    expect(limit("a")).toBe(1);
  });
});

describe("rateLimitMessage", () => {
  it("names the limit, the wait and that the message was dropped", () => {
    const message = rateLimitMessage(45);
    expect(message).toContain("20 messages a minute");
    expect(message).toContain("45s");
    expect(message).toMatch(/wasn't sent/);
  });
});
