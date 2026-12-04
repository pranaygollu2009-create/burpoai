// Browser-local persistence for the no-backend mode: threads and messages live
// in IndexedDB (much larger quota than localStorage, and it can hold attachments
// without stringifying them). Data written by older builds to the single
// `burpo_local_data` localStorage key is migrated in once, on first read.

import type { MessageRow, Thread } from "@/lib/db";

export const LEGACY_KEY = "burpo_local_data";
const DB_NAME = "burpo";
// 2: the upgrade handler creates any missing store, so a database left behind
// by an earlier/aborted build (empty, no stores) repairs itself on open.
const DB_VERSION = 2;
const MIGRATION_FLAG = "migrated:localStorage:v1";

const THREADS = "threads";
const MESSAGES = "messages";
const META = "meta";

// ---- pure helpers (no IndexedDB, unit-testable) ----

/** Parse the legacy localStorage payload defensively; null when it is unusable. */
export function parseLegacy(raw: string | null): { threads: Thread[]; messages: MessageRow[] } | null {
  if (!raw) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object") return null;
  const threads = Array.isArray((parsed as { threads?: unknown }).threads)
    ? ((parsed as { threads: unknown[] }).threads.filter(
        (t): t is Thread => !!t && typeof t === "object" && typeof (t as Thread).id === "string",
      ))
    : [];
  const messages = Array.isArray((parsed as { messages?: unknown }).messages)
    ? ((parsed as { messages: unknown[] }).messages.filter(
        (m): m is MessageRow =>
          !!m &&
          typeof m === "object" &&
          typeof (m as MessageRow).id === "string" &&
          typeof (m as MessageRow).thread_id === "string" &&
          typeof (m as MessageRow).sdk_id === "string",
      ))
    : [];
  return { threads, messages };
}

export function isQuotaExceeded(e: unknown): boolean {
  const err = e as { name?: string; code?: number } | null;
  if (!err) return false;
  return (
    err.name === "QuotaExceededError" ||
    err.name === "NS_ERROR_DOM_QUOTA_REACHED" ||
    err.code === 22 ||
    err.code === 1014
  );
}

export function storageMessage(e: unknown): string {
  if (isQuotaExceeded(e)) return "This browser's storage is full. Delete a chat to free space and try again.";
  const msg = (e as { message?: string } | null)?.message;
  return msg && msg.length < 120 ? msg : "Couldn't save to this browser's storage.";
}

// ---- database plumbing ----

let dbPromise: Promise<IDBDatabase> | null = null;
let migrationPromise: Promise<void> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("This browser can't store chats locally (IndexedDB is unavailable)."));
      return;
    }
    // A wedged store (a pending delete/upgrade from another tab) never fires
    // any event at all, which used to leave the app on "Loading…" forever.
    const timer = setTimeout(
      () =>
        reject(
          new Error(
            "The browser's local chat storage isn't responding. Close Burpo's other tabs, then reload.",
          ),
        ),
      10000,
    );
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(THREADS)) {
        const store = db.createObjectStore(THREADS, { keyPath: "id" });
        store.createIndex("by_user_updated", ["user_id", "updated_at"]);
      }
      if (!db.objectStoreNames.contains(MESSAGES)) {
        const store = db.createObjectStore(MESSAGES, { keyPath: "id" });
        store.createIndex("by_thread", "thread_id");
        store.createIndex("by_thread_sdk", ["thread_id", "sdk_id"], { unique: true });
      }
      if (!db.objectStoreNames.contains(META)) db.createObjectStore(META);
    };
    request.onsuccess = () => {
      clearTimeout(timer);
      resolve(request.result);
    };
    request.onerror = () => {
      clearTimeout(timer);
      reject(request.error ?? new Error("Couldn't open the local chat database."));
    };
    // An older tab still holding a previous schema version would otherwise hang
    // the open forever, leaving the app stuck on its loading state.
    request.onblocked = () => {
      clearTimeout(timer);
      reject(new Error("Close Burpo's other tabs to finish updating local storage, then reload."));
    };
  }).catch((e) => {
    dbPromise = null;
    throw e;
  });
  return dbPromise;
}

function asPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Local database request failed."));
  });
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("Local database transaction failed."));
    tx.onabort = () => reject(tx.error ?? new Error("Local database transaction was aborted."));
  });
}

async function readMeta<T>(db: IDBDatabase, key: string): Promise<T | undefined> {
  const tx = db.transaction(META, "readonly");
  return asPromise(tx.objectStore(META).get(key) as IDBRequest<T | undefined>);
}

async function writeMeta(db: IDBDatabase, key: string, value: unknown): Promise<void> {
  const tx = db.transaction(META, "readwrite");
  tx.objectStore(META).put(value, key);
  await txDone(tx);
}

/** Copy the legacy localStorage blob in, then drop it. Safe to run repeatedly. */
async function migrateLegacy(db: IDBDatabase): Promise<void> {
  if (await readMeta(db, MIGRATION_FLAG)) return;

  let raw: string | null = null;
  try {
    raw = localStorage.getItem(LEGACY_KEY);
  } catch {
    raw = null;
  }

  const legacy = parseLegacy(raw);
  if (raw) {
    // Unreadable payload: leave it untouched so nothing is thrown away.
    if (!legacy) return;

    const tx = db.transaction([THREADS, MESSAGES], "readwrite");
    const threads = tx.objectStore(THREADS);
    const messages = tx.objectStore(MESSAGES);
    for (const thread of legacy.threads) threads.put(thread);
    for (const message of legacy.messages) messages.put(message);
    await txDone(tx);

    try {
      localStorage.removeItem(LEGACY_KEY);
    } catch {
      /* quota or privacy mode: the flag still stops a second migration */
    }
  }

  await writeMeta(db, MIGRATION_FLAG, {
    at: new Date().toISOString(),
    threads: legacy?.threads.length ?? 0,
    messages: legacy?.messages.length ?? 0,
  });
}

async function ready(): Promise<IDBDatabase> {
  const db = await openDb();
  if (!migrationPromise) {
    migrationPromise = migrateLegacy(db).catch((e) => {
      migrationPromise = null;
      throw e;
    });
  }
  await migrationPromise;
  return db;
}

// ---- threads ----

export async function localListThreads(userId: string): Promise<Thread[]> {
  const db = await ready();
  const tx = db.transaction(THREADS, "readonly");
  const rows = await asPromise(tx.objectStore(THREADS).getAll() as IDBRequest<Thread[]>);
  return rows
    .filter((t) => t.user_id === userId)
    .sort((a, b) => b.updated_at.localeCompare(a.updated_at));
}

export async function localPutThread(thread: Thread): Promise<void> {
  const db = await ready();
  const tx = db.transaction(THREADS, "readwrite");
  tx.objectStore(THREADS).put(thread);
  await txDone(tx);
}

export async function localGetThread(id: string): Promise<Thread | null> {
  const db = await ready();
  const tx = db.transaction(THREADS, "readonly");
  const row = await asPromise(tx.objectStore(THREADS).get(id) as IDBRequest<Thread | undefined>);
  return row ?? null;
}

export async function localPatchThread(id: string, patch: Partial<Thread>): Promise<void> {
  const db = await ready();
  const tx = db.transaction(THREADS, "readwrite");
  const store = tx.objectStore(THREADS);
  const existing = await asPromise(store.get(id) as IDBRequest<Thread | undefined>);
  if (existing) store.put({ ...existing, ...patch, id: existing.id });
  await txDone(tx);
}

export async function localDeleteThread(id: string): Promise<void> {
  const db = await ready();
  const tx = db.transaction([THREADS, MESSAGES], "readwrite");
  tx.objectStore(THREADS).delete(id);
  const messages = tx.objectStore(MESSAGES);
  const keys = await asPromise(messages.index("by_thread").getAllKeys(id));
  for (const key of keys) messages.delete(key);
  await txDone(tx);
}

// ---- messages ----

export async function localListMessages(threadId: string): Promise<MessageRow[]> {
  const db = await ready();
  const tx = db.transaction(MESSAGES, "readonly");
  const rows = await asPromise(tx.objectStore(MESSAGES).index("by_thread").getAll(threadId) as IDBRequest<MessageRow[]>);
  return rows.sort((a, b) => a.created_at.localeCompare(b.created_at));
}

/** Upsert by (thread_id, sdk_id) and touch the parent thread in the same transaction. */
export async function localUpsertMessage(row: MessageRow): Promise<void> {
  const db = await ready();
  const tx = db.transaction([MESSAGES, THREADS], "readwrite");
  const messages = tx.objectStore(MESSAGES);
  const existing = (await asPromise(
    messages.index("by_thread_sdk").get([row.thread_id, row.sdk_id]) as IDBRequest<MessageRow | undefined>,
  )) ?? null;
  messages.put(existing ? { ...existing, role: row.role, parts: row.parts } : row);

  const threads = tx.objectStore(THREADS);
  const thread = await asPromise(threads.get(row.thread_id) as IDBRequest<Thread | undefined>);
  if (thread) threads.put({ ...thread, updated_at: new Date().toISOString() });

  await txDone(tx);
}

