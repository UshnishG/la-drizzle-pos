import { useState, useEffect, useCallback } from 'react';
import type { User } from '@supabase/supabase-js';
import type { AppRole } from '@/types/database';

export function useAuth() {
  const [user, setUser] = useState<User | null>(null);
  const [roles, setRoles] = useState<AppRole[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    // Read role from local storage
    const storedRole = localStorage.getItem('userRole') as AppRole | null;

    if (storedRole) {
      // Fake a user session
      setUser({
        id: 'hardcoded-fake-id',
        email: `${storedRole}@ladrizzle.local`,
        app_metadata: {},
        user_metadata: { full_name: storedRole.toUpperCase() },
        aud: 'authenticated',
        created_at: new Date().toISOString(),
      } as User);
      setRoles([storedRole]);
    } else {
      setUser(null);
      setRoles([]);
    }

    setLoading(false);
  }, []);

  const hasRole = useCallback((role: AppRole) => roles.includes(role), [roles]);

  const signOut = useCallback(async () => {
    localStorage.removeItem('userRole');
    setUser(null);
    setRoles([]);
  }, []);

  return { user, roles, loading, hasRole, signOut };
}
