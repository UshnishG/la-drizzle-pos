import { useState } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { toast } from 'sonner';
import { Utensils } from 'lucide-react';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import type { AppRole } from '@/types/database';

export default function Signup() {
    const [email, setEmail] = useState('');
    const [password, setPassword] = useState('');
    const [fullName, setFullName] = useState('');
    const [role, setRole] = useState<AppRole>('staff');
    const [submitting, setSubmitting] = useState(false);
    const navigate = useNavigate();

    async function handleSignup(e: React.FormEvent) {
        e.preventDefault();
        setSubmitting(true);

        try {
            console.log('Starting signup...', { email, fullName, role });
            
            // Sign up the user
            const { data: authData, error: authError } = await supabase.auth.signUp({
                email,
                password,
                options: {
                    data: {
                        full_name: fullName,
                    },
                },
            });

            console.log('Auth response:', { authData, authError });

            if (authError) throw authError;

            // Whether or not we got an immediate session, the user row now exists.
            // Use the secure signup_with_role function to assign their role.
            console.log('User created, assigning role via signup_with_role RPC...');

            const { error: roleError } = await supabase.rpc('signup_with_role', {
                user_email: email,
                user_password: password,
                user_full_name: fullName,
                user_role: role,
            });

            console.log('Role assignment result (RPC):', { roleError });

            if (roleError) throw roleError;

            toast.success('Account created successfully! Please sign in.');
            navigate('/login');
        } catch (error: any) {
            console.error('Signup error:', error);
            toast.error(error.message || 'Failed to create account');
        } finally {
            setSubmitting(false);
        }
    }

    return (
        <div className="flex min-h-screen items-center justify-center bg-surface-dark p-4">
            <div className="w-full max-w-sm">
                <div className="mb-8 text-center">
                    <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-2xl bg-primary">
                        <Utensils className="h-8 w-8 text-primary-foreground" />
                    </div>
                    <h1 className="font-display text-3xl font-bold text-surface-dark-foreground">La Drizzle</h1>
                    <p className="mt-1 text-sm text-muted-foreground">Create New Account</p>
                </div>

                <form onSubmit={handleSignup} className="pos-surface space-y-4 p-6">
                    <div className="space-y-2">
                        <Label htmlFor="fullName" className="text-card-foreground">Full Name</Label>
                        <Input
                            id="fullName"
                            type="text"
                            value={fullName}
                            onChange={(e) => setFullName(e.target.value)}
                            placeholder="John Doe"
                            required
                            className="touch-target"
                        />
                    </div>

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
                            minLength={6}
                            className="touch-target"
                        />
                    </div>

                    <div className="space-y-2">
                        <Label htmlFor="role" className="text-card-foreground">Role</Label>
                        <Select value={role} onValueChange={(value) => setRole(value as AppRole)}>
                            <SelectTrigger className="touch-target">
                                <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                                <SelectItem value="staff">Staff</SelectItem>
                                <SelectItem value="kitchen">Kitchen</SelectItem>
                                <SelectItem value="owner">Owner</SelectItem>
                            </SelectContent>
                        </Select>
                    </div>

                    <Button type="submit" className="touch-target w-full text-base font-semibold" disabled={submitting}>
                        {submitting ? 'Creating account...' : 'Create Account'}
                    </Button>

                    <p className="text-center text-sm text-muted-foreground">
                        Already have an account?{' '}
                        <Link to="/login" className="text-primary hover:underline">
                            Sign in
                        </Link>
                    </p>
                </form>
            </div>
        </div>
    );
}
