// Integration coverage for the one-time legacy migration: real IndexedDB (via
// fake-indexeddb), real store code. A future change here must never lose chats
// that older builds left in localStorage.

import { IDBFactory } from "fake-indexeddb";
import { beforeEach, afterAll, describe, expect, it, vi } from "vitest";

import { LEGACY_KEY } from "@/lib/idb";

const realIndexedDB = globalThis.indexedDB;

const thread = (id: string, updated: string, userId = "u1") => ({
  id,
  user_id: userId,
  title: `Chat ${id}`,
  model: "SmolLM2-360M-Instruct-q4f16_1-MLC",
  created_at: "2026-01-01T00:00:00.000Z",
  updated_at: updated,
});

const message = (id: string, threadId: string, sdkId: string, at: string) => ({
  id,
  thread_id: threadId,
  user_id: "u1",
  sdk_id: sdkId,
  role: "user" as const,
  parts: [{ type: "text", text: `hello from ${sdkId}` }],
  created_at: at,
});

/** Fresh module instance + fresh database, so tests never share migration state. */
async function freshDb() {
  vi.resetModules();
  const idb = await import("@/lib/idb");
  return idb;
}

beforeEach(() => {
  // A new factory gives every test its own empty database, including the
  // META migration flag.
  globalThis.indexedDB = new IDBFactory();
  localStorage.clear();
});

afterAll(() => {
  globalThis.indexedDB = realIndexedDB;
});

describe("legacy migration", () => {
  it("copies every thread and message out of localStorage, then drops the key", async () => {
    const legacy = {
      threads: [thread("t1", "2026-01-02T00:00:00.000Z"), thread("t2", "2026-01-03T00:00:00.000Z")],
      messages: [
        message("m1", "t1", "s1", "2026-01-02T00:00:01.000Z"),
        message("m2", "t1", "s2", "2026-01-02T00:00:02.000Z"),
        message("m3", "t2", "s3", "2026-01-03T00:00:01.000Z"),
      ],
    };
    localStorage.setItem(LEGACY_KEY, JSON.stringify(legacy));

    const idb = await freshDb();
    const threads = await idb.localListThreads("u1");

    expect(threads.map((t) => t.id)).toEqual(["t2", "t1"]);
    expect(await idb.localListMessages("t1")).toHaveLength(2);
    expect(await idb.localListMessages("t2")).toHaveLength(1);
    // Only removed after the transaction committed.
    expect(localStorage.getItem(LEGACY_KEY)).toBeNull();
  });

  it("migrates once, so re-reading never duplicates rows or re-imports stale data", async () => {
    localStorage.setItem(
      LEGACY_KEY,
      JSON.stringify({ threads: [thread("t1", "2026-01-02T00:00:00.000Z")], messages: [] }),
    );

    const idb = await freshDb();
    expect(await idb.localListThreads("u1")).toHaveLength(1);

    // Same module, second read: the flag short-circuits the migration.
    expect(await idb.localListThreads("u1")).toHaveLength(1);

    // A payload written by an older tab after the migration is ignored.
    localStorage.setItem(
      LEGACY_KEY,
      JSON.stringify({ threads: [thread("t9", "2026-01-09T00:00:00.000Z")], messages: [] }),
    );
    expect((await idb.localListThreads("u1")).map((t) => t.id)).toEqual(["t1"]);
  });

  it("restarts the app on the same database without importing twice", async () => {
    localStorage.setItem(
      LEGACY_KEY,
      JSON.stringify({ threads: [thread("t1", "2026-01-02T00:00:00.000Z")], messages: [] }),
    );

    await (await freshDb()).localListThreads("u1");

    // Reload equivalent: new module instance, same IndexedDB contents.
    const reloaded = await freshDb();
    expect(await reloaded.localListThreads("u1")).toHaveLength(1);
  });

  it("keeps an unreadable legacy payload instead of throwing it away", async () => {
    localStorage.setItem(LEGACY_KEY, "{not json");

    const idb = await freshDb();
    expect(await idb.localListThreads("u1")).toEqual([]);
    expect(localStorage.getItem(LEGACY_KEY)).toBe("{not json");
  });

  it("leaves newer IndexedDB data alone when there is no legacy payload", async () => {
    const idb = await freshDb();
    await idb.localPutThread(thread("t1", "2026-01-02T00:00:00.000Z") as never);

    const reloaded = await freshDb();
    expect((await reloaded.localListThreads("u1")).map((t) => t.id)).toEqual(["t1"]);
  });
});
