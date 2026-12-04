// Guards for the free-chat relay: who may call it, and how often. Kept out of
// the route file so both rules can be tested without booting the router.

export const RELAY_WINDOW_MS = 60_000;
export const RELAY_MAX_PER_WINDOW = 20;
// Enough for a busy household behind one address; small enough to stay cheap.
const RELAY_MAX_TRACKED_IPS = 5000;
/** Marks this relay's own cap, so the chat doesn't retry an upstream-style 429. */
export const RATE_LIMIT_CODE = "chat-rate-limit";

export function clientIp(request: Request): string {
  // Behind a proxy (production) the visitor's address is the first hop. A client
  // that talks to the server directly can forge it, so this is a friction limit,
  // not an identity control.
  const forwarded = request.headers.get("x-forwarded-for");
  const first = forwarded?.split(",")[0]?.trim();
  return first || request.headers.get("x-real-ip")?.trim() || "local";
}

export type RateLimitOptions = {
  windowMs: number;
  max: number;
  maxTracked?: number;
};

/**
 * Counts requests per address in a fixed window. The returned function answers
 * with the seconds to wait when the address is over its limit, or null when the
 * request fits.
 */
export function createRateLimiter({ windowMs, max, maxTracked = RELAY_MAX_TRACKED_IPS }: RateLimitOptions) {
  const windows = new Map<string, { count: number; resetAt: number }>();
  return function rateLimited(ip: string): number | null {
    const now = Date.now();
    const bucket = windows.get(ip);
    if (!bucket || now >= bucket.resetAt) {
      windows.set(ip, { count: 1, resetAt: now + windowMs });
      // Only pay for a sweep once the table has grown well past one window's worth.
      if (windows.size > maxTracked)
        for (const [key, b] of windows) if (now >= b.resetAt) windows.delete(key);
      return null;
    }
    if (bucket.count >= max) return Math.ceil((bucket.resetAt - now) / 1000);
    bucket.count++;
    return null;
  };
}

export function rateLimitMessage(seconds: number): string {
  return `Burpo Instant allows ${RELAY_MAX_PER_WINDOW} messages a minute. Try again in ${seconds}s — your message wasn't sent.`;
}

/**
 * Only Burpo's own pages may call the relay. Browsers send `Origin` on POST and
 * `Sec-Fetch-Site` on every request, so a cross-site page is refused even though
 * it could otherwise borrow the visitor's session. Non-browser clients (the
 * app's own server-side calls, curl) send no `Origin` and still need the token.
 */
export function fromOwnOrigin(request: Request): boolean {
  const site = request.headers.get("sec-fetch-site");
  if (site && site !== "same-origin" && site !== "none") return false;
  const origin = request.headers.get("origin");
  if (!origin) return true;
  // Compare hosts, not whole origins: behind a proxy request.url can carry an
  // internal host and scheme while Origin carries the public one.
  try {
    return new URL(origin).host === request.headers.get("host");
  } catch {
    return false;
  }
}
