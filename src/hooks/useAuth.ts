import { useState, useEffect, useCallback, useRef } from 'react';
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

/**
 * Unified real authentication hook:
 * - Admin logs in with email/password or Email OTP via Supabase Auth (verified against public.user_roles role = 'owner').
 * - Staff enters only their admin-assigned code (e.g. S01) on a paired device (no PIN/password).
 * - Kitchen and Bar operate as paired preparation terminals.
 * No fake localStorage roles or hardcoded sessions exist.
 */
export function useAuth(): AuthState {
  const [user, setUser] = useState<User | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [terminalSession, setTerminalSession] = useState<TerminalSession | null>(() => getTerminalSession());
  const [pairedDevice, setPairedDevice] = useState<PairedDeviceCredential | null>(() => getPairedDevice());
  const [loading, setLoading] = useState(true);
  const roleReqRef = useRef(0);

  const checkAdminRole = useCallback(async (uid: string | undefined): Promise<boolean> => {
    const reqId = ++roleReqRef.current;
    if (!uid || !isSupabaseConfigured) {
      if (reqId === roleReqRef.current) setIsAdmin(false);
      return false;
    }
    try {
      const { data, error } = await supabase
        .from('user_roles')
        .select('role')
        .eq('user_id', uid)
        .eq('role', 'owner')
        .maybeSingle();
      if (reqId !== roleReqRef.current) return false;
      if (!error && data) {
        setIsAdmin(true);
        return true;
      }
      // If user signed in via invited Email OTP / Magic Link, auto-accept pending Admin invitation
      const { data: accepted, error: accErr } = await supabase.rpc('pos_accept_admin_invite');
      if (reqId !== roleReqRef.current) return false;
      const ok = !accErr && Boolean(accepted);
      setIsAdmin(ok);
      return ok;
    } catch {
      if (reqId === roleReqRef.current) setIsAdmin(false);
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
    try {
      const { data } = await supabase.auth.getSession();
      const currentUser = data.session?.user ?? null;
      setUser(currentUser);
      await checkAdminRole(currentUser?.id);
    } finally {
      setLoading(false);
    }
  }, [checkAdminRole]);

  useEffect(() => {
    let active = true;
    let roleTimer: ReturnType<typeof setTimeout> | undefined;

    refreshAuth();

    // Never await Supabase DB/RPC calls directly inside onAuthStateChange:
    // supabase-js holds its internal auth lock while running the callback,
    // so calling supabase.from()/rpc() synchronously here deadlocks signInWithPassword & verifyOtp.
    const { data: sub } = supabase.auth.onAuthStateChange((_event, session) => {
      const u = session?.user ?? null;
      setUser(u);
      if (roleTimer) clearTimeout(roleTimer);
      if (!u) {
        roleReqRef.current++;
        setIsAdmin(false);
        setLoading(false);
        return;
      }
      roleTimer = setTimeout(() => {
        if (!active) return;
        void checkAdminRole(u.id).finally(() => {
          if (active) setLoading(false);
        });
      }, 0);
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
      active = false;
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
  }, []);

  return {
    user,
    isAdmin,
    terminalSession,
    pairedDevice,
    loading,
    signOut,
    refreshAuth,
  };
}
