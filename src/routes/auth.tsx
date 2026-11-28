import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { usingLocalDb } from "@/lib/db";
import { localAuth } from "@/lib/local-auth";
import { lovable } from "@/integrations/lovable/index";
import { useAuth } from "@/hooks/useAuth";
import burpo from "@/assets/burpo.png";

export const Route = createFileRoute("/auth")({
  head: () => ({
    meta: [
      { title: "Sign in — Burpo" },
      { name: "description", content: "Sign in to Burpo to save your chats across devices." },
      { property: "og:title", content: "Sign in — Burpo" },
      { property: "og:description", content: "Sign in to Burpo to save your chats." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: AuthPage,
});

function AuthPage() {
  const { user, refreshLocal } = useAuth();
  const navigate = useNavigate();
  const [mode, setMode] = useState<"in" | "up">("in");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (user) navigate({ to: "/" });
  }, [user, navigate]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      if (usingLocalDb()) {
        // No Supabase configured: accounts live in this browser only.
        const result = mode === "in" ? await localAuth.signIn(email, password) : await localAuth.signUp(email, password);
        if (result.error) throw new Error(result.error);
        if (mode === "up") toast.success("Account created — your chats stay in this browser.");
        refreshLocal();
        return;
      }
      if (mode === "in") {
        const { error } = await supabase.auth.signInWithPassword({ email, password });
        if (error) throw error;
      } else {
        const { data, error } = await supabase.auth.signUp({
          email,
          password,
          options: { emailRedirectTo: window.location.origin },
        });
        if (error) throw error;
        if (!data.session) toast.success("Check your email to confirm your account.");
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Sign-in failed");
    } finally {
      setBusy(false);
    }
  }

  async function google() {
    const result = await lovable.auth.signInWithOAuth("google", { redirect_uri: window.location.origin });
    if (result.error) toast.error("Google sign-in failed");
  }

  const input = "pixel-box w-full bg-card px-3 py-2 text-sm outline-none focus:bg-background";

  return (
    <main className="pixel-grid flex min-h-screen items-center justify-center bg-background px-4">
      <div className="pixel-box w-full max-w-sm bg-card p-6">
        <div className="flex items-center gap-3">
          <img src={burpo} alt="" width={816} height={816} className="pixelated h-14 w-14" />
          <h1 className="text-2xl font-bold">{mode === "in" ? "Welcome back" : "Join Burpo"}</h1>
        </div>
        <form onSubmit={submit} className="mt-6 space-y-4">
          <input className={input} type="email" required placeholder="you@email.com" value={email} onChange={(e) => setEmail(e.target.value)} />
          <input className={input} type="password" required minLength={6} placeholder="Password" value={password} onChange={(e) => setPassword(e.target.value)} />
          <button disabled={busy} className="pixel-box w-full bg-primary py-2 font-pixel text-primary-foreground disabled:opacity-60">
            {busy ? "…" : mode === "in" ? "Sign in" : "Create account"}
          </button>
        </form>
        {!usingLocalDb() && (
          <button onClick={google} className="pixel-box mt-3 w-full bg-background py-2 font-pixel">
            Continue with Google
          </button>
        )}
        {usingLocalDb() && (
          <p className="mt-3 text-center text-xs text-muted-foreground">
            No cloud sign-in here — this account is saved in this browser.
          </p>
        )}
        <p className="mt-5 text-center text-sm text-muted-foreground">
          {mode === "in" ? "New here?" : "Have an account?"}{" "}
          <button className="text-primary underline" onClick={() => setMode(mode === "in" ? "up" : "in")}>
            {mode === "in" ? "Sign up" : "Sign in"}
          </button>
        </p>
      </div>
    </main>
  );
}
