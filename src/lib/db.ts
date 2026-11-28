// Unified data layer: uses Supabase when it is configured in this
// environment, and otherwise a browser-local store (IndexedDB) so the app
// stays fully functional without a cloud backend.
// Mirrors the { data, error } result shape the app already consumes.

import { getSupabase, supabaseConfigured } from "@/integrations/supabase/client";
import type { Json } from "@/integrations/supabase/types";
import type { LocalUser } from "@/lib/local-auth";
import { defaultModelFor } from "@/lib/models";
import {
  localDeleteThread,
  localGetThread,
  localListMessages,
  localListThreads,
  localPatchThread,
  localPutThread,
  localUpsertMessage,
  storageMessage,
} from "@/lib/idb";

export type Thread = {
  id: string;
  user_id: string;
  title: string;
  model: string | null;
  created_at: string;
  updated_at: string;
};

export type MessageRow = {
  id: string;
  thread_id: string;
  user_id: string;
  sdk_id: string;
  role: string;
  parts: unknown;
  created_at: string;
};

type DbError = { message: string };

function localError(e: unknown): { error: DbError } {
  return { error: { message: storageMessage(e) } };
}

export function usingLocalDb() {
  return !supabaseConfigured;
}

// ---- threads ----

export const dbThreads = {
  async list(userId: string): Promise<{ data: Thread[]; error: DbError | null }> {
    const sb = getSupabase();
    if (sb) {
      const { data, error } = await sb
        .from("threads")
        .select("id,user_id,title,model,created_at,updated_at")
        .eq("user_id", userId)
        .order("updated_at", { ascending: false });
      return { data: (data as Thread[] | null) ?? [], error: error ?? null };
    }
    try {
      return { data: await localListThreads(userId), error: null };
    } catch (e) {
      return { data: [], ...localError(e) };
    }
  },

  async create(
    userId: string,
    model: string | null = defaultModelFor(!supabaseConfigured),
  ): Promise<{ data: Thread | null; error: DbError | null }> {
    const sb = getSupabase();
    if (sb) {
      const { data, error } = await sb
        .from("threads")
        .insert({ user_id: userId, ...(model ? { model } : {}) })
        .select("id")
        .single();
      return { data: (data as Thread) ?? null, error: error ?? null };
    }
    const now = new Date().toISOString();
    const thread: Thread = {
      id: crypto.randomUUID(),
      user_id: userId,
      title: "New chat",
      model,
      created_at: now,
      updated_at: now,
    };
    try {
      await localPutThread(thread);
      return { data: thread, error: null };
    } catch (e) {
      return { data: null, ...localError(e) };
    }
  },

  async get(id: string): Promise<{ data: Thread | null; error: DbError | null }> {
    const sb = getSupabase();
    if (sb) {
      const { data, error } = await sb.from("threads").select("model,title").eq("id", id).maybeSingle();
      return { data: (data as Thread) ?? null, error: error ?? null };
    }
    try {
      return { data: await localGetThread(id), error: null };
    } catch (e) {
      return { data: null, ...localError(e) };
    }
  },

  async updateTitle(id: string, title: string): Promise<{ error: DbError | null }> {
    const sb = getSupabase();
    if (sb) {
      const { error } = await sb.from("threads").update({ title }).eq("id", id);
      return { error: error ?? null };
    }
    try {
      await localPatchThread(id, { title, updated_at: new Date().toISOString() });
      return { error: null };
    } catch (e) {
      return localError(e);
    }
  },

  async updateModel(id: string, model: string): Promise<{ error: DbError | null }> {
    const sb = getSupabase();
    if (sb) {
      const { error } = await sb.from("threads").update({ model }).eq("id", id);
      return { error: error ?? null };
    }
    try {
      await localPatchThread(id, { model });
      return { error: null };
    } catch (e) {
      return localError(e);
    }
  },

  async remove(id: string): Promise<{ error: DbError | null }> {
    const sb = getSupabase();
    if (sb) {
      const { error } = await sb.from("threads").delete().eq("id", id);
      return { error: error ?? null };
    }
    try {
      await localDeleteThread(id);
      return { error: null };
    } catch (e) {
      return localError(e);
    }
  },
};

// ---- messages ----

export const dbMessages = {
  async list(threadId: string): Promise<{ data: MessageRow[]; error: DbError | null }> {
    const sb = getSupabase();
    if (sb) {
      const { data, error } = await sb
        .from("messages")
        .select("sdk_id, role, parts")
        .eq("thread_id", threadId)
        .order("created_at", { ascending: true });
      return { data: (data as MessageRow[]) ?? [], error: error ?? null };
    }
    try {
      return { data: await localListMessages(threadId), error: null };
    } catch (e) {
      return { data: [], ...localError(e) };
    }
  },

  async upsert(
    threadId: string,
    userId: string,
    m: { id: string; role: string; parts: unknown },
  ): Promise<{ error: DbError | null }> {
    const sb = getSupabase();
    if (sb) {
      const { error } = await sb.from("messages").upsert(
        { thread_id: threadId, user_id: userId, sdk_id: m.id, role: m.role, parts: m.parts as Json },
        { onConflict: "thread_id,sdk_id" },
      );
      return { error: error ?? null };
    }
    try {
      await localUpsertMessage({
        id: crypto.randomUUID(),
        thread_id: threadId,
        user_id: userId,
        sdk_id: m.id,
        role: m.role,
        parts: m.parts,
        created_at: new Date().toISOString(),
      });
      return { error: null };
    } catch (e) {
      return localError(e);
    }
  },
};

export type { LocalUser };
