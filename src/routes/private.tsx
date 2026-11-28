import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useAuth } from "@/hooks/useAuth";
import { ChatSidebar } from "@/components/chat/ChatSidebar";
import { ChatWindow } from "@/components/chat/ChatWindow";
import { usingLocalDb } from "@/lib/db";
import { defaultModelFor } from "@/lib/models";

export const Route = createFileRoute("/private")({
  head: () => ({
    meta: [
      { title: "Private chat — Burpo" },
      { name: "description", content: "A Burpo chat that is never saved." },
      { property: "og:title", content: "Private chat — Burpo" },
      { property: "og:description", content: "A Burpo chat that is never saved." },
    ],
  }),
  component: PrivatePage,
});

function PrivatePage() {
  const { user, loading } = useAuth();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [id] = useState(() => `private-${Math.random().toString(36).slice(2)}`);

  useEffect(() => {
    if (!loading && !user) navigate({ to: "/auth" });
  }, [loading, user, navigate]);

  if (!user) return null;
  return (
    <div className="flex h-screen overflow-hidden bg-background">
      <ChatSidebar activeId="" userId={user.id} email={user.email ?? ""} refreshKey={0} open={open} onClose={() => setOpen(false)} />
      <main className="flex min-w-0 flex-1 flex-col">
        <ChatWindow
          key={id}
          threadId={id}
          initialMessages={[]}
          initialModel={defaultModelFor(usingLocalDb())}
          title="Private chat"
          privateMode
          onOpenSidebar={() => setOpen(true)}
          onThreadChanged={() => {}}
        />
      </main>
    </div>
  );
}
