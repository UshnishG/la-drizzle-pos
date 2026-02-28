import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { toast } from 'sonner';
import { useAuth } from '@/hooks/useAuth';
import { useEffect } from 'react';
import type { AppRole } from '@/types/database';
import { Utensils } from 'lucide-react';

export default function Login() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const { user, roles, loading } = useAuth();
  const navigate = useNavigate();

  useEffect(() => {
    if (!loading && user && roles.length > 0) {
      redirectByRole(roles);
    }
  }, [user, roles, loading]);

  function redirectByRole(userRoles: AppRole[]) {
    if (userRoles.includes('owner')) navigate('/billing', { replace: true });
    else if (userRoles.includes('staff')) navigate('/staff', { replace: true });
    else if (userRoles.includes('kitchen')) navigate('/kds', { replace: true });
  }

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) {
      toast.error(error.message);
      setSubmitting(false);
      return;
    }
    toast.success('Welcome back!');
    // Auth state change will handle redirect
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-surface-dark p-4">
      <div className="w-full max-w-sm">
        <div className="mb-8 text-center">
          <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-2xl bg-primary">
            <Utensils className="h-8 w-8 text-primary-foreground" />
          </div>
          <h1 className="font-display text-3xl font-bold text-surface-dark-foreground">La Drizzle</h1>
          <p className="mt-1 text-sm text-muted-foreground">Restaurant POS System</p>
        </div>

        <form onSubmit={handleLogin} className="pos-surface space-y-4 p-6">
          <div className="space-y-2">
            <Label htmlFor="email" className="text-card-foreground">Email</Label>
            <Input
              id="email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="staff@ladrizzle.com"
              required
              className="touch-target"
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="password" className="text-card-foreground">Password</Label>
            <Input
              id="password"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              required
              className="touch-target"
            />
          </div>
          <Button type="submit" className="touch-target w-full text-base font-semibold" disabled={submitting}>
            {submitting ? 'Signing in...' : 'Sign In'}
          </Button>
        </form>
      </div>
    </div>
  );
}
