import { Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { EyeOff, LogOut, MessageSquare, Plus, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { getSupabase, supabaseConfigured } from "@/integrations/supabase/client";
import { dbThreads } from "@/lib/db";
import { localAuth } from "@/lib/local-auth";
import { cn } from "@/lib/utils";
import burpo from "@/assets/burpo.png";

type Thread = { id: string; title: string; updated_at: string };

export function ChatSidebar({
  activeId,
  userId,
  email,
  refreshKey,
  open,
  onClose,
}: {
  activeId: string;
  userId: string;
  email: string;
  refreshKey: number;
  open: boolean;
  onClose: () => void;
}) {
  const [threads, setThreads] = useState<Thread[]>([]);
  const navigate = useNavigate();

  useEffect(() => {
    let cancelled = false;
    dbThreads.list(userId).then(({ data, error }) => {
      if (cancelled) return;
      if (error) toast.error(error.message || "Couldn't load chats");
      setThreads((data ?? []).map((t) => ({ id: t.id, title: t.title, updated_at: t.updated_at })));
    });
    return () => {
      cancelled = true;
    };
  }, [userId, activeId, refreshKey]);

  async function newChat() {
    const { data, error } = await dbThreads.create(userId);
    if (error || !data) { toast.error(error?.message || "Couldn't create chat"); return; }
    onClose();
    navigate({ to: "/chat/$threadId", params: { threadId: data.id } });
  }

  async function remove(id: string) {
    const { error } = await dbThreads.remove(id);
    if (error) { toast.error(error.message || "Couldn't delete chat"); return; }
    const rest = threads.filter((t) => t.id !== id);
    setThreads(rest);
    if (id === activeId) {
      if (rest[0]) navigate({ to: "/chat/$threadId", params: { threadId: rest[0].id } });
      else navigate({ to: "/" });
    }
  }

  async function signOut() {
    if (supabaseConfigured) await getSupabase()?.auth.signOut();
    else localAuth.signOut();
    navigate({ to: "/" });
  }

  return (
    <>
      {open && <div className="fixed inset-0 z-30 bg-foreground/30 md:hidden" onClick={onClose} />}
      <aside
        className={cn(
          "fixed inset-y-0 left-0 z-40 flex w-72 flex-col border-r-2 border-sidebar-border bg-sidebar text-sidebar-foreground transition-transform md:static md:translate-x-0",
          open ? "translate-x-0" : "-translate-x-full",
        )}
      >
        <div className="flex items-center gap-2 p-4">
          <img src={burpo} alt="Burpo" width={816} height={816} className="pixelated h-10 w-10" />
          <span className="font-pixel text-2xl font-bold">Burpo</span>
          <button className="ml-auto md:hidden" onClick={onClose} aria-label="Close menu">
            <X className="size-5" />
          </button>
        </div>
        <div className="px-4">
          <button
            onClick={newChat}
            className="pixel-box flex w-full items-center justify-center gap-2 bg-primary py-2 font-pixel text-primary-foreground transition-transform hover:-translate-y-0.5"
          >
            <Plus className="size-4" /> New chat
          </button>
          <Link
            to="/private"
            onClick={onClose}
            className="pixel-box mt-3 flex w-full items-center justify-center gap-2 bg-foreground py-2 font-pixel text-background transition-transform hover:-translate-y-0.5"
          >
            <EyeOff className="size-4" /> Private chat
          </Link>
        </div>
        <nav className="mt-4 flex-1 overflow-y-auto px-2 pb-4">
          <p className="px-2 pb-2 font-pixel text-xs uppercase tracking-widest text-muted-foreground">Chats</p>
          {threads.map((t) => (
            <div
              key={t.id}
              className={cn(
                "group flex items-center gap-1 border-2 border-transparent",
                t.id === activeId && "border-sidebar-border bg-sidebar-accent",
              )}
            >
              <Link
                to="/chat/$threadId"
                params={{ threadId: t.id }}
                onClick={onClose}
                className="flex min-w-0 flex-1 items-center gap-2 px-2 py-2 text-sm"
              >
                <MessageSquare className="size-4 shrink-0" />
                <span className="truncate">{t.title}</span>
              </Link>
              <button
                onClick={() => remove(t.id)}
                aria-label="Delete chat"
                className="p-2 opacity-0 transition-opacity hover:text-destructive group-hover:opacity-100"
              >
                <Trash2 className="size-4" />
              </button>
            </div>
          ))}
        </nav>
        <div className="flex items-center gap-2 border-t-2 border-sidebar-border p-3 text-xs">
          <span className="truncate">{email}</span>
          <button onClick={signOut} className="ml-auto p-1" aria-label="Sign out">
            <LogOut className="size-4" />
          </button>
        </div>
      </aside>
    </>
  );
}
