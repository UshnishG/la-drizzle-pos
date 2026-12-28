import { useState } from 'react';
import { Link } from 'react-router-dom';
import { callPosApi } from '@/lib/posApi';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { toast } from 'sonner';
import { CheckCircle2, Loader2, ArrowLeft } from 'lucide-react';
import { LaDrizzleMark } from '@/components/LaDrizzleBrand';

/**
 * Safe Staff Registration Application.
 * Public role selection and self-promotion are completely removed.
 * Every submission stays 'pending' in staff_registration_requests until an Admin approves it and assigns a code.
 */
export default function Signup() {
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState<{ id: string; full_name: string } | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (fullName.trim().length < 2) {
      toast.error('Please enter your full name');
      return;
    }
    setSubmitting(true);
    try {
      const data = await callPosApi<{ id: string; full_name: string }>('staff/register-request', {
        method: 'POST',
        skipAuth: true,
        body: {
          full_name: fullName.trim(),
          phone: phone.trim() || null,
          email: email.trim() || null,
          notes: notes.trim() || null,
        },
      });
      setSubmitted(data);
      toast.success('Application submitted for Admin approval');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to submit application');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-background p-4">
      <div className="w-full max-w-md space-y-6">
        <div className="flex justify-center">
          <LaDrizzleMark />
        </div>

        <div className="pos-surface p-7">
          {submitted ? (
            <div className="text-center space-y-4 py-4">
              <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-emerald-500/10 text-emerald-700">
                <CheckCircle2 className="h-7 w-7" />
              </div>
              <h1 className="font-display text-2xl font-semibold">Application Received</h1>
              <p className="text-sm text-muted-foreground leading-relaxed">
                Thank you, <strong>{submitted.full_name}</strong>. Your request is now <span className="font-semibold text-amber-700">pending Admin review</span>. Once approved, the Admin will share your unique staff code (e.g. <span className="font-mono font-semibold">S01</span>) to sign in on authorized restaurant devices.
              </p>
              <Button asChild className="w-full">
                <Link to="/login">Return to Sign In</Link>
              </Button>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <h1 className="font-display text-2xl font-semibold">Request Staff Access</h1>
                <p className="text-xs text-muted-foreground mt-1">
                  All staff requests require Administrator approval. No self-approval or role selection is allowed.
                </p>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="fullName">Full Name *</Label>
                <Input
                  id="fullName"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="e.g. Rohan Verma"
                  required
                  className="h-11"
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="phone">Phone Number</Label>
                <Input
                  id="phone"
                  type="tel"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="+91 98xxxxxxxx"
                  className="h-11"
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="email">Email (optional)</Label>
                <Input
                  id="email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@example.com"
                  className="h-11"
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="notes">Shift / Notes (optional)</Label>
                <Textarea
                  id="notes"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="e.g. Evening floor staff"
                  rows={2}
                />
              </div>

              <Button type="submit" className="w-full h-11 font-semibold" disabled={submitting}>
                {submitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                Submit for Admin Approval
              </Button>

              <div className="text-center pt-2">
                <Link to="/login" className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground hover:text-primary">
                  <ArrowLeft className="h-3.5 w-3.5" /> Back to Sign In
                </Link>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
