import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";

const chatRequestSchema = z.object({
  model: z.string().optional(),
  messages: z
    .array(
      z.object({
        role: z.enum(["system", "user", "assistant"]),
        content: z.string().max(20000),
      }),
    )
    .min(1)
    .max(20),
});

// The relay spends a shared free quota, so it must not become a proxy for other
// sites or for a single visitor's script loop.
const WINDOW_MS = 60_000;
const MAX_PER_WINDOW = 20;
// Enough for a busy household behind one address; small enough to stay cheap.
const MAX_TRACKED_IPS = 5000;

const windows = new Map<string, { count: number; resetAt: number }>();

function clientIp(request: Request): string {
  // Behind a proxy (production) the visitor's address is the first hop. A client
  // that talks to the server directly can forge it, so this is a friction limit,
  // not an identity control.
  const forwarded = request.headers.get("x-forwarded-for");
  const first = forwarded?.split(",")[0]?.trim();
  return first || request.headers.get("x-real-ip")?.trim() || "local";
}

/** Seconds to wait, or null when this request fits inside the window. */
function rateLimited(ip: string): number | null {
  const now = Date.now();
  const bucket = windows.get(ip);
  if (!bucket || now >= bucket.resetAt) {
    windows.set(ip, { count: 1, resetAt: now + WINDOW_MS });
    // Only pay for a sweep once the table has grown well past one window's worth.
    if (windows.size > MAX_TRACKED_IPS)
      for (const [key, b] of windows) if (now >= b.resetAt) windows.delete(key);
    return null;
  }
  if (bucket.count >= MAX_PER_WINDOW)
    return Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
  bucket.count++;
  return null;
}

/**
 * Only Burpo's own pages may call this route. Browsers send `Origin` on POST and
 * `Sec-Fetch-Site` on every request, so a cross-site page is refused even though
 * it could otherwise borrow the visitor's session. Non-browser clients (the
 * app's own server-side calls, curl) send no `Origin` and still need the token.
 */
function fromOwnOrigin(request: Request): boolean {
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

// Relays chat to a free, keyless hosted model (Pollinations). Browsers can't call it directly
// (it demands a bot-check token), so signed-in users go through this route.
export const Route = createFileRoute("/api/free-chat")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        if (!fromOwnOrigin(request)) {
          return Response.json({ error: "This endpoint is only for Burpo." }, { status: 403 });
        }
        const wait = rateLimited(clientIp(request));
        if (wait !== null) {
          return Response.json(
            { error: `Too many messages at once. Try again in ${wait}s.` },
            { status: 429, headers: { "Retry-After": String(wait) } },
          );
        }

        const token = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
        if (!token) return Response.json({ error: "Please sign in." }, { status: 401 });
        const url = process.env["SUPABASE_URL"];
        const key = process.env["SUPABASE_PUBLISHABLE_KEY"];
        if (url && key) {
          // Supabase configured: verify the token before spending the relay.
          const who = await fetch(`${url}/auth/v1/user`, {
            headers: { apikey: key, Authorization: `Bearer ${token}` },
          });
          if (!who.ok) return Response.json({ error: "Please sign in again." }, { status: 401 });
        }
        // Without a cloud backend (browser-local accounts) the token is a
        // friction gate only: there is no server-side identity to verify.

        const parsed = chatRequestSchema.safeParse(await request.json().catch(() => null));
        if (!parsed.success) return Response.json({ error: "Bad request" }, { status: 400 });
        const messages = parsed.data.messages;

        let up: Response;
        try {
          up = await fetch("https://text.pollinations.ai/openai", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ model: "openai", messages, stream: true, private: true }),
            signal: request.signal,
          });
        } catch (e) {
          // The visitor stopped the reply or left the page; nothing to send back.
          if (request.signal.aborted || (e instanceof Error && e.name === "AbortError"))
            return new Response(null, { status: 499 });
          return Response.json(
            { error: "Burpo Instant is unavailable right now." },
            { status: 502 },
          );
        }
        if (!up.ok || !up.body) {
          const retryAfter = up.headers.get("retry-after");
          return Response.json(
            {
              error:
                up.status === 429
                  ? "Burpo Instant is busy — Burpo will retry automatically."
                  : `Burpo Instant is unavailable right now (${up.status}).`,
            },
            {
              status: up.status === 429 ? 429 : 502,
              headers: retryAfter ? { "Retry-After": retryAfter } : {},
            },
          );
        }
        return new Response(up.body, {
          headers: {
            "Content-Type": "text/event-stream",
            "Cache-Control": "no-cache, no-transform",
          },
        });
      },
    },
  },
});
