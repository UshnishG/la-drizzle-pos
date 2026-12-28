import { useState, useEffect, useCallback } from 'react';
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
 * - Admin logs in with email/password via Supabase Auth (verified against public.user_roles role = 'owner').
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

  const checkAdminRole = useCallback(async (uid: string | undefined) => {
    if (!uid || !isSupabaseConfigured) {
      setIsAdmin(false);
      return;
    }
    try {
      const { data, error } = await supabase
        .from('user_roles')
        .select('role')
        .eq('user_id', uid)
        .eq('role', 'owner')
        .maybeSingle();
      if (!error && data) {
        setIsAdmin(true);
        return;
      }
      // If user signed in via invited Email OTP / Magic Link, auto-accept pending Admin invitation
      const { data: accepted, error: accErr } = await supabase.rpc('pos_accept_admin_invite');
      setIsAdmin(!accErr && Boolean(accepted));
    } catch {
      setIsAdmin(false);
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
    refreshAuth();

    const { data: sub } = supabase.auth.onAuthStateChange(async (_event, session) => {
      const u = session?.user ?? null;
      setUser(u);
      await checkAdminRole(u?.id);
      setLoading(false);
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
