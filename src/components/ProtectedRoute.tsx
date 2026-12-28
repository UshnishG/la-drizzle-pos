import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '@/hooks/useAuth';
import type { TerminalStation } from '@/types/database';
import { Loader2, ShieldAlert } from 'lucide-react';
import { Button } from '@/components/ui/button';

interface ProtectedRouteProps {
  children: React.ReactNode;
  requireAdmin?: boolean;
  allowedStations?: TerminalStation[];
  allowAdminMonitor?: boolean;
}

export function ProtectedRoute({
  children,
  requireAdmin = false,
  allowedStations,
  allowAdminMonitor = true,
}: ProtectedRouteProps) {
  const { isAdmin, terminalSession, loading, signOut } = useAuth();
  const location = useLocation();

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background">
        <div className="flex flex-col items-center gap-3 text-center">
          <Loader2 className="h-8 w-8 animate-spin text-primary" />
          <p className="text-sm font-medium text-muted-foreground">Verifying La Drizzle session…</p>
        </div>
      </div>
    );
  }

  if (requireAdmin) {
    if (isAdmin) return <>{children}</>;
    if (terminalSession) {
      return (
        <div className="flex min-h-screen items-center justify-center bg-background p-6">
          <div className="pos-surface max-w-md w-full p-8 text-center space-y-4">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-destructive/10 text-destructive">
              <ShieldAlert className="h-7 w-7" />
            </div>
            <h1 className="text-2xl font-semibold">Administrator Access Only</h1>
            <p className="text-sm text-muted-foreground">
              Staff codes and station terminals cannot access Admin business records, settings, or financial reports.
            </p>
            <div className="flex justify-center gap-2 pt-2">
              <Button variant="outline" onClick={() => window.history.back()}>Go Back</Button>
              <Button onClick={signOut}>Switch Account</Button>
            </div>
          </div>
        </div>
      );
    }
    return <Navigate to="/login" state={{ from: location.pathname }} replace />;
  }

  if (allowedStations && allowedStations.length > 0) {
    if (allowAdminMonitor && isAdmin) return <>{children}</>;
    if (terminalSession && allowedStations.includes(terminalSession.station)) {
      return <>{children}</>;
    }
    return <Navigate to="/login" state={{ from: location.pathname }} replace />;
  }

  if (!isAdmin && !terminalSession) {
    return <Navigate to="/login" state={{ from: location.pathname }} replace />;
  }

  return <>{children}</>;
}
