import { useEffect, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { getSupabase, supabaseConfigured } from "@/integrations/supabase/client";
import { localAuth, type LocalUser } from "@/lib/local-auth";

export type AppUser = { id: string; email?: string | undefined };

function sessionToUser(s: Session): AppUser {
  return { id: s.user.id, email: s.user.email };
}

function localToUser(u: LocalUser): AppUser {
  return { id: u.id, email: u.email };
}

export function useAuth() {
  const [session, setSession] = useState<Session | null>(null);
  // Always start signed out and resolve after mount. Reading localStorage during
  // the first render made the client markup differ from the server's, which broke
  // hydration (event handlers never attach, so the form ignores clicks and Enter).
  const [localUser, setLocalUser] = useState<LocalUser | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!supabaseConfigured) {
      // No Supabase config in this environment — fall back to browser-local
      // accounts so sign-in / sign-up still work.
      setLocalUser(localAuth.getSession());
      setLoading(false);
      return localAuth.onChange(() => setLocalUser(localAuth.getSession()));
    }
    const supabase = getSupabase();
    if (!supabase) {
      setLoading(false);
      return;
    }
    const { data } = supabase.auth.onAuthStateChange((_e, s) => {
      setSession(s);
      setLoading(false);
    });
    supabase.auth.getSession().then(({ data: { session: s } }) => {
      setSession(s);
      setLoading(false);
    });
    return () => data.subscription.unsubscribe();
  }, []);

  if (supabaseConfigured) {
    return { session, user: session ? sessionToUser(session) : null, loading, localMode: false, refreshLocal: () => {} };
  }
  return {
    session: null,
    user: localUser ? localToUser(localUser) : null,
    loading,
    localMode: true,
    refreshLocal: () => setLocalUser(localAuth.getSession()),
  };
}
