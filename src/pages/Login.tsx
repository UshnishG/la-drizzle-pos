import { useNavigate } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Utensils } from 'lucide-react';

export default function Login() {
  const navigate = useNavigate();

  function handleRoleSelect(role: 'staff' | 'kitchen' | 'owner' | 'bar') {
    // Save role to local storage for the rest of the app to use
    localStorage.setItem('userRole', role);

    // Redirect based on role
    if (role === 'owner') navigate('/billing', { replace: true });
    else if (role === 'staff') navigate('/staff', { replace: true });
    else if (role === 'kitchen') navigate('/kds', { replace: true });
    else if (role === 'bar') navigate('/bar', { replace: true });
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-surface-dark p-4">
      <div className="w-full max-w-sm">
        <div className="mb-8 text-center">
          <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-2xl bg-primary">
            <Utensils className="h-8 w-8 text-primary-foreground" />
          </div>
          <h1 className="font-display text-3xl font-bold text-surface-dark-foreground">La Drizzle</h1>
          <p className="mt-1 text-sm text-muted-foreground">Select your role to continue</p>
        </div>

        <div className="pos-surface p-6 space-y-4">
          <Button
            className="w-full h-14 text-lg"
            variant="outline"
            onClick={() => handleRoleSelect('staff')}
          >
            Sign in as Staff
          </Button>

          <Button
            className="w-full h-14 text-lg"
            variant="secondary"
            onClick={() => handleRoleSelect('kitchen')}
          >
            Sign in as Kitchen
          </Button>

          <Button
            className="w-full h-14 text-lg"
            variant="secondary"
            onClick={() => handleRoleSelect('bar')}
          >
            Sign in as Bar
          </Button>

          <Button
            className="w-full h-14 text-lg"
            onClick={() => handleRoleSelect('owner')}
          >
            Sign in as Owner
          </Button>
        </div>
      </div>
    </div>
  );
}
