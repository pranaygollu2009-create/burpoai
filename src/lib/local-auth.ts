// Local fallback auth used ONLY when Supabase is not configured in this
// environment (no VITE_SUPABASE_URL / VITE_SUPABASE_PUBLISHABLE_KEY).
// Accounts and sessions live in localStorage on this browser only.
// Passwords are stored as salted SHA-256 hashes — good enough to gate
// a local demo, NOT a substitute for a real backend.

export type LocalUser = { id: string; email: string };

const USERS_KEY = "burpo_local_users";
const SESSION_KEY = "burpo_local_session";

type StoredUser = LocalUser & { passHash: string; salt: string };

function readUsers(): StoredUser[] {
  try {
    return JSON.parse(localStorage.getItem(USERS_KEY) ?? "[]") as StoredUser[];
  } catch {
    return [];
  }
}

function writeUsers(users: StoredUser[]) {
  localStorage.setItem(USERS_KEY, JSON.stringify(users));
}

async function hash(password: string, salt: string): Promise<string> {
  const data = new TextEncoder().encode(`${salt}:${password}`);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function normalizeEmail(email: string) {
  return email.trim().toLowerCase();
}

function randomId() {
  return crypto.randomUUID();
}

async function signIn(email: string, password: string): Promise<{ user?: LocalUser; error?: string }> {
  const em = normalizeEmail(email);
  const user = readUsers().find((u) => u.email === em);
  if (!user) return { error: "No account found with this email." };
  const passHash = await hash(password, user.salt);
  if (passHash !== user.passHash) return { error: "Incorrect password." };
  const session: LocalUser = { id: user.id, email: user.email };
  localStorage.setItem(SESSION_KEY, JSON.stringify(session));
  return { user: session };
}

async function signUp(email: string, password: string): Promise<{ user?: LocalUser; error?: string }> {
  const em = normalizeEmail(email);
  if (password.length < 6) return { error: "Password should be at least 6 characters." };
  const users = readUsers();
  if (users.some((u) => u.email === em)) return { error: "An account with this email already exists." };
  const salt = randomId();
  const passHash = await hash(password, salt);
  const stored: StoredUser = { id: randomId(), email: em, passHash, salt };
  users.push(stored);
  writeUsers(users);
  const session: LocalUser = { id: stored.id, email: stored.email };
  localStorage.setItem(SESSION_KEY, JSON.stringify(session));
  return { user: session };
}

function getSession(): LocalUser | null {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    return raw ? (JSON.parse(raw) as LocalUser) : null;
  } catch {
    return null;
  }
}

function signOut() {
  localStorage.removeItem(SESSION_KEY);
}

function onChange(cb: () => void): () => void {
  const handler = (e: StorageEvent) => {
    if (e.key === SESSION_KEY || e.key === USERS_KEY) cb();
  };
  window.addEventListener("storage", handler);
  return () => window.removeEventListener("storage", handler);
}

export const localAuth = { signIn, signUp, getSession, signOut, onChange };
