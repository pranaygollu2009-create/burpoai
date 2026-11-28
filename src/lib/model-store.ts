// Local models are large downloads. Their weights already sit in the browser's
// caches (WebLLM and transformers.js both write to Cache Storage), so a reload
// reuses them. These helpers add the two things that keep it reliable: asking
// for persistent storage so the browser doesn't evict weights under pressure,
// and remembering per account which models are already on this device.

const KEY = "burpo_saved_models";

type Saved = Record<string, string[]>;

function read(): Saved {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as Saved) : {};
  } catch {
    return {};
  }
}

function write(saved: Saved) {
  try {
    localStorage.setItem(KEY, JSON.stringify(saved));
  } catch {
    // A blocked write only loses the list, not the downloaded weights.
  }
}

/** Ask the browser to keep cached models instead of clearing them under pressure. */
export async function keepModelsStored(): Promise<boolean> {
  try {
    if (!navigator.storage?.persist) return false;
    if (await navigator.storage.persisted()) return true;
    return await navigator.storage.persist();
  } catch {
    return false;
  }
}

/** Model ids this account has already downloaded on this device. */
export function savedModels(accountId: string | null): string[] {
  return read()[accountId ?? "guest"] ?? [];
}

export function markModelSaved(accountId: string | null, modelId: string) {
  if (!modelId.startsWith("cloud/")) void keepModelsStored();
  const all = read();
  const key = accountId ?? "guest";
  const list = new Set(all[key] ?? []);
  list.add(modelId);
  all[key] = [...list];
  write(all);
}
