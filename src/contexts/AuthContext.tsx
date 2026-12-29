import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import type { User } from '@supabase/supabase-js';
import { supabase, isSupabaseConfigured } from '@/integrations/supabase/client';
import {
  clearTerminalSession,
  endTerminalSession,
  getPairedDevice,
  getTerminalSession,
  type PairedDeviceCredential,
  type TerminalSession,
} from '@/lib/posApi';

export interface AuthState {
  // Real Supabase Auth Admin ('owner')
  user: User | null;
  isAdmin: boolean;
  // Real paired-device terminal session (Staff / Kitchen / Bar)
  terminalSession: TerminalSession | null;
  pairedDevice: PairedDeviceCredential | null;
  loading: boolean;
  signOut: () => Promise<void>;
  refreshAuth: () => Promise<void>;
}

const AuthContext = createContext<AuthState | null>(null);

/**
 * Single shared authentication provider for the entire app so /login and
 * ProtectedRoute never race separate useAuth() instances or bounce between routes.
 */
export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [terminalSession, setTerminalSession] = useState<TerminalSession | null>(() => getTerminalSession());
  const [pairedDevice, setPairedDevice] = useState<PairedDeviceCredential | null>(() => getPairedDevice());
  const [loading, setLoading] = useState(true);

  const roleReqRef = useRef(0);
  const mountedRef = useRef(true);

  const checkAdminRole = useCallback(async (uid: string | undefined): Promise<boolean> => {
    const reqId = ++roleReqRef.current;
    if (!uid || !isSupabaseConfigured) {
      if (mountedRef.current && reqId === roleReqRef.current) {
        setIsAdmin(false);
        setLoading(false);
      }
      return false;
    }
    try {
      const { data, error } = await supabase
        .from('user_roles')
        .select('role')
        .eq('user_id', uid)
        .eq('role', 'owner')
        .maybeSingle();

      if (!mountedRef.current || reqId !== roleReqRef.current) return false;
      if (!error && data) {
        setIsAdmin(true);
        setLoading(false);
        return true;
      }

      // Auto-accept pending Admin invitation for this verified account if present
      const { data: accepted, error: accErr } = await supabase.rpc('pos_accept_admin_invite');
      if (!mountedRef.current || reqId !== roleReqRef.current) return false;
      const ok = !accErr && Boolean(accepted);
      setIsAdmin(ok);
      setLoading(false);
      return ok;
    } catch {
      if (mountedRef.current && reqId === roleReqRef.current) {
        setIsAdmin(false);
        setLoading(false);
      }
      return false;
    }
  }, []);

  const refreshAuth = useCallback(async () => {
    setPairedDevice(getPairedDevice());
    setTerminalSession(getTerminalSession());
    if (!isSupabaseConfigured) {
      setUser(null);
      setIsAdmin(false);
      setLoading(false);
      return;
    }
    const { data } = await supabase.auth.getSession();
    const currentUser = data.session?.user ?? null;
    if (!mountedRef.current) return;
    setUser(currentUser);
    await checkAdminRole(currentUser?.id);
  }, [checkAdminRole]);

  useEffect(() => {
    mountedRef.current = true;
    let roleTimer: ReturnType<typeof setTimeout> | undefined;

    void refreshAuth();

    // Never await Supabase DB/RPC calls directly inside onAuthStateChange:
    // supabase-js holds its internal auth lock while running the callback,
    // so calling supabase.from()/rpc() synchronously here deadlocks signInWithPassword.
    const { data: sub } = supabase.auth.onAuthStateChange((event, session) => {
      if (!mountedRef.current) return;
      // refreshAuth() already checks the initial session; avoid cancelling it mid-flight.
      if (event === 'INITIAL_SESSION') return;

      const u = session?.user ?? null;
      setUser(u);
      if (roleTimer) clearTimeout(roleTimer);

      if (!u) {
        roleReqRef.current++;
        setIsAdmin(false);
        setLoading(false);
        return;
      }

      // Defer role check until supabase-js releases its internal auth lock.
      // For TOKEN_REFRESHED we already know the current role, so don't flicker loading.
      if (event === 'SIGNED_IN') {
        roleTimer = setTimeout(() => {
          if (mountedRef.current) void checkAdminRole(u.id);
        }, 0);
      }
    });

    const handleSessionEvent = () => {
      setPairedDevice(getPairedDevice());
      setTerminalSession(getTerminalSession());
    };

    const handleExpired = () => {
      clearTerminalSession();
      setTerminalSession(null);
    };

    window.addEventListener('la-drizzle:session-changed', handleSessionEvent);
    window.addEventListener('la-drizzle:session-expired', handleExpired);
    window.addEventListener('storage', handleSessionEvent);

    return () => {
      mountedRef.current = false;
      if (roleTimer) clearTimeout(roleTimer);
      sub.subscription.unsubscribe();
      window.removeEventListener('la-drizzle:session-changed', handleSessionEvent);
      window.removeEventListener('la-drizzle:session-expired', handleExpired);
      window.removeEventListener('storage', handleSessionEvent);
    };
  }, [refreshAuth, checkAdminRole]);

  const signOut = useCallback(async () => {
    if (getTerminalSession()) {
      await endTerminalSession();
    }
    if (isSupabaseConfigured) {
      await supabase.auth.signOut().catch(() => undefined);
    }
    roleReqRef.current++;
    setUser(null);
    setIsAdmin(false);
    setTerminalSession(null);
    setLoading(false);
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        isAdmin,
        terminalSession,
        pairedDevice,
        loading,
        signOut,
        refreshAuth,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuthContext(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside <AuthProvider>');
  }
  return ctx;
}
