import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import {
  RATE_LIMIT_CODE,
  RELAY_MAX_PER_WINDOW,
  RELAY_WINDOW_MS,
  clientIp,
  createRateLimiter,
  fromOwnOrigin,
  rateLimitMessage,
} from "@/lib/relay-guards";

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
const rateLimited = createRateLimiter({ windowMs: RELAY_WINDOW_MS, max: RELAY_MAX_PER_WINDOW });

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
            { error: rateLimitMessage(wait), code: RATE_LIMIT_CODE },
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
