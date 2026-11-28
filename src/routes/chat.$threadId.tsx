import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import type { UIMessage } from "ai";
import { useAuth } from "@/hooks/useAuth";
import { dbMessages, dbThreads, usingLocalDb } from "@/lib/db";
import { ChatSidebar } from "@/components/chat/ChatSidebar";
import { ChatWindow } from "@/components/chat/ChatWindow";
import { defaultModelFor, findModel } from "@/lib/models";
import { toast } from "sonner";

export const Route = createFileRoute("/chat/$threadId")({
  head: () => ({
    meta: [
      { title: "Chat — Burpo" },
      { name: "description", content: "Your conversation with Burpo." },
      { property: "og:title", content: "Chat — Burpo" },
      { property: "og:description", content: "Your conversation with Burpo." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: ChatPage,
});

type Loaded = { messages: UIMessage[]; model: string; title: string } | null;

function ChatPage() {
  const { threadId } = Route.useParams();
  const { user, loading } = useAuth();
  // useAuth returns a fresh user object per render; depend on the stable id instead.
  const userId = user?.id;
  const navigate = useNavigate();
  const [loaded, setLoaded] = useState<Loaded>(null);
  const [notFound, setNotFound] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const [sidebarOpen, setSidebarOpen] = useState(false);

  useEffect(() => {
    if (!loading && !user) navigate({ to: "/auth" });
  }, [loading, user, navigate]);

  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    setLoaded(null);
    setNotFound(false);
    (async () => {
      const { data: thread, error: threadError } = await dbThreads.get(threadId);
      if (threadError) toast.error(threadError.message);
      if (!thread) {
        if (!cancelled) setNotFound(true);
        return;
      }
      const { data: rows, error } = await dbMessages.list(threadId);
      if (error) toast.error(error.message);
      if (cancelled) return;
      setLoaded({
        model: thread.model && findModel(thread.model) ? thread.model : defaultModelFor(usingLocalDb()),
        title: thread.title,
        messages: (rows ?? []).map((r) => ({
          id: r.sdk_id,
          role: r.role as UIMessage["role"],
          parts: r.parts as UIMessage["parts"],
        })),
      });
    })();
    return () => {
      cancelled = true;
    };
  }, [threadId, userId]);

  if (!user) return null;

  return (
    <div className="flex h-screen overflow-hidden bg-background">
      <ChatSidebar
        activeId={threadId}
        userId={user.id}
        email={user.email ?? ""}
        refreshKey={refreshKey}
        open={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
      />
      <main className="flex min-w-0 flex-1 flex-col">
        {notFound ? (
          <div className="flex flex-1 items-center justify-center font-pixel">This chat doesn't exist.</div>
        ) : loaded ? (
          <ChatWindow
            key={threadId}
            threadId={threadId}
            initialMessages={loaded.messages}
            initialModel={loaded.model}
            title={loaded.title}
            onOpenSidebar={() => setSidebarOpen(true)}
            onThreadChanged={() => setRefreshKey((k) => k + 1)}
          />
        ) : (
          <div className="flex flex-1 items-center justify-center font-pixel text-muted-foreground">Loading…</div>
        )}
      </main>
    </div>
  );
}
