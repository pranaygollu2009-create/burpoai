import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useRef } from "react";
import { useAuth } from "@/hooks/useAuth";
import { ThemeToggle } from "@/components/ThemeToggle";
import { MoonArt } from "@/components/MoonArt";
import { dbThreads } from "@/lib/db";
import { toast } from "sonner";
import burpo from "@/assets/burpo.png";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Burpo — free pixel AI chat" },
      { name: "description", content: "Burpo is a retro pixel-styled AI chat. Free, private, runs in your browser." },
      { property: "og:title", content: "Burpo — pixel AI chat" },
      { property: "og:description", content: "A free retro pixel AI chat." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: Index,
});

// Two copies of this page can mount during a route transition. One shared
// promise means they open the same chat instead of creating two empty ones.
let booting: Promise<string | null> | null = null;

function bootThread(userId: string): Promise<string | null> {
  booting ??= (async () => {
    const { data: threads, error: listError } = await dbThreads.list(userId);
    if (listError) toast.error(listError.message);
    let id = threads[0]?.id;
    if (!id) {
      const { data, error } = await dbThreads.create(userId);
      if (error) toast.error(error.message);
      id = data?.id;
    }
    return id ?? null;
  })().finally(() => {
    booting = null;
  });
  return booting;
}

function Index() {
  const { user, loading } = useAuth();
  const navigate = useNavigate();
  const started = useRef(false);

  useEffect(() => {
    if (loading || !user || started.current) return;
    started.current = true;
    const fallback = window.setTimeout(() => navigate({ to: "/private", replace: true }), 8000);
    bootThread(user.id)
      .then((id) => {
        window.clearTimeout(fallback);
        if (id) navigate({ to: "/chat/$threadId", params: { threadId: id }, replace: true });
        else navigate({ to: "/private", replace: true });
      })
      .catch((e) => {
        toast.error(e instanceof Error ? e.message : "Couldn't open your chats.");
        window.clearTimeout(fallback);
        navigate({ to: "/private", replace: true });
      });
  }, [loading, user, navigate]);

  if (loading || user) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background font-pixel text-lg">
        Loading Burpo…
      </div>
    );
  }

  return (
    <main className="pixel-grid relative flex min-h-screen flex-col items-center justify-center bg-background px-6 text-center">
      <div className="absolute right-4 top-4">
        <ThemeToggle />
      </div>
      <div className="pointer-events-none absolute right-4 top-20 hidden text-primary sm:block lg:right-10 lg:top-24">
        <MoonArt className="size-32 lg:size-40" />
      </div>
      <img src={burpo} alt="Burpo mascot" width={816} height={816} className="pixelated h-56 w-56" />
      <h1 className="mt-4 text-4xl font-bold sm:text-5xl">Say hi to Burpo</h1>
      <p className="mt-4 max-w-lg text-muted-foreground">
        A cozy pixel chat that's totally free — chat instantly, no download needed.
      </p>
      <Link
        to="/auth"
        className="pixel-box mt-8 inline-flex items-center bg-primary px-6 py-3 font-pixel text-lg text-primary-foreground transition-transform hover:-translate-y-0.5"
      >
        Start chatting ▸
      </Link>
    </main>
  );
}
