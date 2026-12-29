import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { supabase, isSupabaseConfigured } from '@/integrations/supabase/client';
import { useAuth } from '@/hooks/useAuth';
import {
  callPosApi,
  claimDevicePairingCode,
  clearPairedDevice,
  getPairedDevice,
  savePairedDevice,
  startStaffCodeSession,
  startStationSession,
  type PairedDeviceCredential,
} from '@/lib/posApi';
import type { TerminalStation } from '@/types/database';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { InputOTP, InputOTPGroup, InputOTPSlot } from '@/components/ui/input-otp';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { toast } from 'sonner';
import {
  AlertTriangle,
  ArrowLeft,
  ChefHat,
  Delete,
  KeyRound,
  Loader2,
  MailCheck,
  MonitorSmartphone,
  ShieldCheck,
  UserCheck,
  Wine,
} from 'lucide-react';
import { LaDrizzleMark } from '@/components/LaDrizzleBrand';

const KEYPAD_KEYS = ['S', '1', '2', '3', '4', '5', '6', '7', '8', '9', '0', 'C'];

export default function Login() {
  const navigate = useNavigate();
  const location = useLocation();
  const { isAdmin, terminalSession, loading, refreshAuth } = useAuth();

  const [pairedDevice, setPairedDevice] = useState<PairedDeviceCredential | null>(() => getPairedDevice());
  const [activeTab, setActiveTab] = useState<string>(() => {
    const dev = getPairedDevice();
    if (dev?.station === 'kitchen' || dev?.station === 'bar') return 'station';
    return dev ? 'staff' : 'admin';
  });

  // Staff code state (code ONLY — no PIN or password)
  const [staffCode, setStaffCode] = useState('');
  const [staffSubmitting, setStaffSubmitting] = useState(false);

  // Admin auth state (Password OR Email OTP / Magic Link)
  const [adminMode, setAdminMode] = useState<'password' | 'otp'>('password');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [otpToken, setOtpToken] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  const [resendCooldown, setResendCooldown] = useState(0);
  const [adminSubmitting, setAdminSubmitting] = useState(false);

  // Device pairing state (default: 6-digit single-use code)
  const [pairCode, setPairCode] = useState('');
  const [pairSubmitting, setPairSubmitting] = useState(false);
  const [showManualPair, setShowManualPair] = useState(false);
  const [pairId, setPairId] = useState('');
  const [pairToken, setPairToken] = useState('');
  const [pairName, setPairName] = useState('');
  const [pairStation, setPairStation] = useState<TerminalStation>('staff');

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const id = setInterval(() => setResendCooldown((s) => Math.max(0, s - 1)), 1000);
    return () => clearInterval(id);
  }, [resendCooldown]);

  useEffect(() => {
    if (loading) return;
    const from = (location.state as { from?: string } | null)?.from;
    if (isAdmin) {
      navigate(from && from.startsWith('/admin') ? from : '/admin', { replace: true });
    } else if (terminalSession) {
      if (terminalSession.station === 'kitchen') navigate('/kds', { replace: true });
      else if (terminalSession.station === 'bar') navigate('/bar', { replace: true });
      else navigate(from && (from === '/floor' || from === '/billing') ? from : '/staff', { replace: true });
    }
  }, [isAdmin, terminalSession, loading, navigate, location.state]);

  async function handleStaffLogin(e?: React.FormEvent) {
    e?.preventDefault();
    const cleaned = staffCode.trim().toUpperCase();
    if (!cleaned) {
      toast.error('Enter your admin-assigned staff code (e.g. S01)');
      return;
    }
    setStaffSubmitting(true);
    try {
      const sess = await startStaffCodeSession(cleaned);
      toast.success(`Welcome ${sess.staff_name || sess.staff_code}!`);
      await refreshAuth();
      navigate('/staff', { replace: true });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to sign in');
    } finally {
      setStaffSubmitting(false);
    }
  }

  async function handleStationLaunch() {
    setStaffSubmitting(true);
    try {
      const sess = await startStationSession();
      toast.success(`${sess.station === 'kitchen' ? 'Kitchen' : 'Bar'} terminal connected`);
      await refreshAuth();
      navigate(sess.station === 'kitchen' ? '/kds' : '/bar', { replace: true });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to connect station');
    } finally {
      setStaffSubmitting(false);
    }
  }

  async function handlePasswordLogin(e: React.FormEvent) {
    e.preventDefault();
    if (!isSupabaseConfigured) {
      toast.error('Supabase environment variables are not configured.');
      return;
    }
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !password) {
      toast.error('Enter both email and password.');
      return;
    }
    setAdminSubmitting(true);
    try {
      const { data, error } = await supabase.auth.signInWithPassword({
        email: cleanEmail,
        password,
      });
      if (error) throw error;
      if (!data.user) throw new Error('Sign-in succeeded without a session.');

      const { data: accepted, error: roleErr } = await supabase.rpc('pos_accept_admin_invite');
      if (roleErr) {
        await supabase.auth.signOut();
        throw roleErr;
      }
      if (!accepted) {
        await supabase.auth.signOut();
        throw new Error('This account does not have Administrator access.');
      }

      toast.success('Signed in as Administrator');
      await refreshAuth();
      navigate('/admin', { replace: true });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Invalid email or password');
    } finally {
      setAdminSubmitting(false);
    }
  }

  async function handleForgotPassword() {
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !cleanEmail.includes('@')) {
      toast.error('Enter your admin email first.');
      return;
    }
    setAdminSubmitting(true);
    try {
      const { error } = await supabase.auth.resetPasswordForEmail(cleanEmail, {
        redirectTo: `${window.location.origin}/admin`,
      });
      if (error) throw error;
      toast.success(`Password reset link sent to ${cleanEmail}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to send reset link');
    } finally {
      setAdminSubmitting(false);
    }
  }

  async function handleSendOtp(e?: React.FormEvent) {
    e?.preventDefault();
    if (!isSupabaseConfigured) {
      toast.error('Supabase environment variables are not configured.');
      return;
    }
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !cleanEmail.includes('@')) {
      toast.error('Enter a valid administrator email address.');
      return;
    }
    setAdminSubmitting(true);
    try {
      const { error } = await supabase.auth.signInWithOtp({
        email: cleanEmail,
        options: {
          shouldCreateUser: false,
          emailRedirectTo: `${window.location.origin}/admin`,
        },
      });
      if (error) {
        // Not yet in auth.users — check securely if this email has a pending Admin invitation
        const msg = error.message.toLowerCase();
        if (msg.includes('signups not allowed') || msg.includes('user not found') || msg.includes('invalid')) {
          await callPosApi('admin/invite/request-otp', {
            method: 'POST',
            skipAuth: true,
            body: {
              email: cleanEmail,
              redirect_to: `${window.location.origin}/admin`,
            },
          });
        } else {
          throw error;
        }
      }
      setOtpSent(true);
      setOtpToken('');
      setResendCooldown(60);
      toast.success(`One-time sign-in code sent to ${cleanEmail}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not send OTP code');
    } finally {
      setAdminSubmitting(false);
    }
  }

  async function handleVerifyOtp(e?: React.FormEvent) {
    e?.preventDefault();
    const cleanEmail = email.trim().toLowerCase();
    const code = otpToken.trim();
    if (code.length < 6) {
      toast.error('Enter the 6-digit code from your email.');
      return;
    }
    setAdminSubmitting(true);
    try {
      const { data, error } = await supabase.auth.verifyOtp({
        email: cleanEmail,
        token: code,
        type: 'email',
      });
      if (error) throw error;
      if (!data.user) throw new Error('Verification succeeded without a user session.');

      // Accept pending Admin invite (if any) and verify 'owner' role strictly in database
      const { data: accepted, error: roleErr } = await supabase.rpc('pos_accept_admin_invite');
      if (roleErr) {
        await supabase.auth.signOut();
        throw roleErr;
      }
      if (!accepted) {
        await supabase.auth.signOut();
        throw new Error('This account does not have Administrator access. Staff should use their code on a paired device.');
      }

      toast.success('Signed in as Administrator');
      await refreshAuth();
      navigate('/admin', { replace: true });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Invalid or expired OTP code');
    } finally {
      setAdminSubmitting(false);
    }
  }

  async function handlePairByCode(e?: React.FormEvent) {
    e?.preventDefault();
    const clean = pairCode.replace(/\D/g, '');
    if (clean.length !== 6) {
      toast.error('Enter the 6-digit pairing code generated in Admin → Staff & Devices.');
      return;
    }
    setPairSubmitting(true);
    try {
      const cred = await claimDevicePairingCode(clean);
      setPairedDevice(cred);
      setPairCode('');
      setActiveTab(cred.station === 'staff' ? 'staff' : 'station');
      toast.success(`Paired as ${cred.device_name} (${cred.station.toUpperCase()})`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Invalid or expired pairing code');
    } finally {
      setPairSubmitting(false);
    }
  }

  function handleSavePairing(e: React.FormEvent) {
    e.preventDefault();
    if (!pairId.trim() || !pairToken.trim()) {
      toast.error('Enter both Device ID and Device Token provided by Admin.');
      return;
    }
    const cred: PairedDeviceCredential = {
      device_id: pairId.trim(),
      device_token: pairToken.trim(),
      device_name: pairName.trim() || `${pairStation.toUpperCase()} Terminal`,
      station: pairStation,
      paired_at: new Date().toISOString(),
    };
    savePairedDevice(cred);
    setPairedDevice(cred);
    setPairToken('');
    setActiveTab(pairStation === 'staff' ? 'staff' : 'station');
    toast.success(`Device paired as ${cred.device_name} (${cred.station})`);
  }

  function handleUnpair() {
    clearPairedDevice();
    setPairedDevice(null);
    toast.info('Device pairing cleared from this browser');
  }

  function pressKey(k: string) {
    if (k === 'C') setStaffCode('');
    else if (staffCode.length < 12) setStaffCode((prev) => prev + k);
  }

  return (
    <div className="min-h-screen grid lg:grid-cols-12 bg-background">
      {/* Left Brand Showcase */}
      <aside className="hidden lg:flex lg:col-span-5 flex-col justify-between bg-[#141815] text-[#FAF7F2] p-12 relative overflow-hidden">
        <div className="pointer-events-none absolute -top-24 -right-24 h-80 w-80 rounded-full bg-[#1B4D3E]/40 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-24 -left-16 h-72 w-72 rounded-full bg-[#BD8538]/15 blur-3xl" />

        <div className="relative z-10">
          <LaDrizzleMark light />
        </div>

        <div className="relative z-10 space-y-6 my-auto py-12">
          <div className="inline-flex items-center gap-2 rounded-full border border-amber-400/25 bg-amber-400/10 px-3 py-1 text-xs font-medium text-amber-200">
            <span className="h-1.5 w-1.5 rounded-full bg-amber-400" />
            Unified Hospitality Command
          </div>
          <h1 className="font-display text-4xl xl:text-5xl font-semibold leading-[1.1] tracking-tight">
            Crafted for the floor, the pass &amp; the bar.
          </h1>
          <p className="max-w-md text-sm leading-relaxed text-[#FAF7F2]/65">
            Passwordless Admin Email OTP, code-only staff sign-in on authorized devices, real-time KOT &amp; BOT routing, unique table QR menus, liquor bottle tracking, and audited financial ledgers.
          </p>

          <div className="grid grid-cols-3 gap-3 pt-4">
            <div className="rounded-xl border border-white/10 bg-white/[0.04] p-3.5">
              <UserCheck className="h-4 w-4 text-emerald-400 mb-2" />
              <div className="text-xs font-semibold">Code-Only Staff</div>
              <div className="text-[11px] text-white/50 mt-0.5">Paired devices only</div>
            </div>
            <div className="rounded-xl border border-white/10 bg-white/[0.04] p-3.5">
              <ChefHat className="h-4 w-4 text-amber-400 mb-2" />
              <div className="text-xs font-semibold">Split KOT / BOT</div>
              <div className="text-[11px] text-white/50 mt-0.5">Isolated terminals</div>
            </div>
            <div className="rounded-xl border border-white/10 bg-white/[0.04] p-3.5">
              <ShieldCheck className="h-4 w-4 text-emerald-400 mb-2" />
              <div className="text-xs font-semibold">Email OTP Admin</div>
              <div className="text-[11px] text-white/50 mt-0.5">Role-enforced RLS</div>
            </div>
          </div>
        </div>

        <div className="relative z-10 flex items-center justify-between text-xs text-white/45 border-t border-white/10 pt-5">
          <span>INR · Asia/Kolkata</span>
          <span>La Drizzle POS v2</span>
        </div>
      </aside>

      {/* Right Access Panel */}
      <main className="lg:col-span-7 flex flex-col justify-center items-center p-6 sm:p-10">
        <div className="w-full max-w-md space-y-6">
          <div className="lg:hidden flex justify-center mb-2">
            <LaDrizzleMark />
          </div>

          {!isSupabaseConfigured && (
            <div className="flex items-start gap-2.5 rounded-xl border border-destructive/30 bg-destructive/5 p-3.5 text-xs text-destructive">
              <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
              <div>
                Missing <code className="font-mono">VITE_SUPABASE_URL</code> or <code className="font-mono">VITE_SUPABASE_PUBLISHABLE_KEY</code> in <code className="font-mono">.env</code>. Configure your environment before signing in.
              </div>
            </div>
          )}

          {/* Device Status Banner */}
          <div className="flex items-center justify-between rounded-xl border bg-card px-4 py-3 text-xs">
            <div className="flex items-center gap-2.5 min-w-0">
              <MonitorSmartphone className="h-4 w-4 text-primary shrink-0" />
              {pairedDevice ? (
                <div className="truncate">
                  <span className="font-semibold text-foreground">{pairedDevice.device_name}</span>
                  <span className="ml-1.5 rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-semibold uppercase text-primary">
                    {pairedDevice.station}
                  </span>
                </div>
              ) : (
                <span className="text-muted-foreground">Device not yet paired</span>
              )}
            </div>
            {pairedDevice ? (
              <button
                type="button"
                onClick={handleUnpair}
                className="text-[11px] font-medium text-muted-foreground hover:text-destructive shrink-0"
              >
                Unpair
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setActiveTab('pair')}
                className="text-[11px] font-semibold text-primary hover:underline shrink-0"
              >
                Pair Device
              </button>
            )}
          </div>

          <div className="pos-surface p-6 sm:p-7">
            <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-5">
              <TabsList className="grid grid-cols-3 h-10 w-full bg-muted/80 p-1">
                <TabsTrigger value="staff" className="text-xs font-semibold">Staff Code</TabsTrigger>
                <TabsTrigger value="admin" className="text-xs font-semibold">Admin</TabsTrigger>
                <TabsTrigger value="station" className="text-xs font-semibold">KDS / Bar</TabsTrigger>
              </TabsList>

              {/* TAB 1: CODE-ONLY STAFF SIGN-IN */}
              <TabsContent value="staff" className="space-y-4 mt-0">
                <div>
                  <h2 className="font-display text-2xl font-semibold">Staff Sign In</h2>
                  <p className="text-xs text-muted-foreground mt-1">
                    Enter your admin-assigned code (e.g. <span className="font-mono font-semibold text-foreground">S01</span>). No PIN or password required on paired devices.
                  </p>
                </div>

                {!pairedDevice || pairedDevice.station !== 'staff' ? (
                  <div className="rounded-xl border border-amber-500/30 bg-amber-50/70 p-4 text-xs text-amber-900 space-y-2">
                    <p className="font-semibold">Authorized Staff Device Required</p>
                    <p className="text-amber-800/80">
                      Pair this tablet or PC from <strong>Admin → Staff &amp; Devices</strong> first, then enter your staff code to start your shift.
                    </p>
                    <Button size="sm" variant="outline" className="mt-1 bg-white" onClick={() => setActiveTab('pair')}>
                      <KeyRound className="mr-1.5 h-3.5 w-3.5" /> Pair with 6-Digit Code
                    </Button>
                  </div>
                ) : (
                  <form onSubmit={handleStaffLogin} className="space-y-4">
                    <div className="relative">
                      <Input
                        value={staffCode}
                        onChange={(e) => setStaffCode(e.target.value.toUpperCase())}
                        placeholder="S01"
                        autoFocus
                        maxLength={20}
                        className="h-14 text-center font-mono-num text-2xl font-bold tracking-[0.2em] uppercase"
                      />
                      {staffCode && (
                        <button
                          type="button"
                          onClick={() => setStaffCode((p) => p.slice(0, -1))}
                          className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground p-1.5"
                          aria-label="Backspace"
                        >
                          <Delete className="h-5 w-5" />
                        </button>
                      )}
                    </div>

                    <div className="grid grid-cols-4 gap-2">
                      {KEYPAD_KEYS.map((k) => (
                        <button
                          key={k}
                          type="button"
                          onClick={() => pressKey(k)}
                          className="h-12 rounded-xl border bg-background font-mono-num text-base font-semibold transition-all hover:border-primary hover:bg-primary/5 active:scale-95"
                        >
                          {k === 'C' ? 'Clear' : k}
                        </button>
                      ))}
                    </div>

                    <Button type="submit" disabled={staffSubmitting || !staffCode.trim()} className="w-full h-12 text-sm font-semibold">
                      {staffSubmitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                      Start Staff Shift
                    </Button>
                  </form>
                )}

                <div className="pt-2 text-center text-xs text-muted-foreground border-t">
                  New team member?{' '}
                  <Link to="/signup" className="font-semibold text-primary hover:underline">
                    Request staff access
                  </Link>
                </div>
              </TabsContent>

              {/* TAB 2: ADMIN PASSWORD OR EMAIL OTP LOGIN */}
              <TabsContent value="admin" className="space-y-4 mt-0">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h2 className="font-display text-2xl font-semibold">
                      {adminMode === 'otp' && otpSent ? 'Verify One-Time Code' : 'Administrator Login'}
                    </h2>
                    <p className="text-xs text-muted-foreground mt-1">
                      {adminMode === 'password'
                        ? 'Sign in with your Admin email & password.'
                        : otpSent
                        ? `Enter the 6-digit OTP (or click the link) sent to ${email.trim().toLowerCase()}.`
                        : 'Sign in with a one-time email code (also for newly invited Admins).'}
                    </p>
                  </div>
                </div>

                {/* Password / Email OTP toggle */}
                <div className="grid grid-cols-2 rounded-lg bg-muted p-1 gap-1 text-xs">
                  <button
                    type="button"
                    onClick={() => { setAdminMode('password'); setOtpSent(false); }}
                    className={`rounded-md py-1.5 font-semibold transition-colors ${adminMode === 'password' ? 'bg-card text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground'}`}
                  >
                    Email &amp; Password
                  </button>
                  <button
                    type="button"
                    onClick={() => setAdminMode('otp')}
                    className={`rounded-md py-1.5 font-semibold transition-colors ${adminMode === 'otp' ? 'bg-card text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground'}`}
                  >
                    Email OTP
                  </button>
                </div>

                {adminMode === 'password' ? (
                  <form onSubmit={handlePasswordLogin} className="space-y-4">
                    <div className="space-y-1.5">
                      <Label htmlFor="admin-email-pw">Admin Email</Label>
                      <Input
                        id="admin-email-pw"
                        type="email"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="owner@ladrizzle.com"
                        required
                        className="h-11"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between">
                        <Label htmlFor="admin-password">Password</Label>
                        <button
                          type="button"
                          onClick={handleForgotPassword}
                          disabled={adminSubmitting}
                          className="text-[11px] font-medium text-primary hover:underline"
                        >
                          Forgot password?
                        </button>
                      </div>
                      <Input
                        id="admin-password"
                        type="password"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="••••••••"
                        required
                        className="h-11"
                      />
                    </div>
                    <Button type="submit" disabled={adminSubmitting} className="w-full h-11 text-sm font-semibold">
                      {adminSubmitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                      Sign In as Admin
                    </Button>
                  </form>
                ) : !otpSent ? (
                  <form onSubmit={handleSendOtp} className="space-y-4">
                    <div className="space-y-1.5">
                      <Label htmlFor="admin-email">Admin Email Address</Label>
                      <Input
                        id="admin-email"
                        type="email"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="owner@ladrizzle.com"
                        required
                        className="h-11"
                      />
                    </div>

                    <Button type="submit" disabled={adminSubmitting} className="w-full h-11 text-sm font-semibold gap-2">
                      {adminSubmitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <MailCheck className="h-4 w-4" />}
                      Send OTP Code
                    </Button>
                  </form>
                ) : (
                  <form onSubmit={handleVerifyOtp} className="space-y-4">
                    <div className="flex flex-col items-center gap-3 py-2">
                      <InputOTP maxLength={6} value={otpToken} onChange={setOtpToken}>
                        <InputOTPGroup>
                          <InputOTPSlot index={0} className="h-12 w-11 text-lg font-mono-num" />
                          <InputOTPSlot index={1} className="h-12 w-11 text-lg font-mono-num" />
                          <InputOTPSlot index={2} className="h-12 w-11 text-lg font-mono-num" />
                          <InputOTPSlot index={3} className="h-12 w-11 text-lg font-mono-num" />
                          <InputOTPSlot index={4} className="h-12 w-11 text-lg font-mono-num" />
                          <InputOTPSlot index={5} className="h-12 w-11 text-lg font-mono-num" />
                        </InputOTPGroup>
                      </InputOTP>
                    </div>

                    <Button type="submit" disabled={adminSubmitting || otpToken.length < 6} className="w-full h-11 text-sm font-semibold">
                      {adminSubmitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                      Verify &amp; Sign In
                    </Button>

                    <div className="flex items-center justify-between text-xs pt-1">
                      <button
                        type="button"
                        onClick={() => {
                          setOtpSent(false);
                          setOtpToken('');
                        }}
                        className="inline-flex items-center gap-1 text-muted-foreground hover:text-foreground"
                      >
                        <ArrowLeft className="h-3.5 w-3.5" /> Change email
                      </button>
                      <button
                        type="button"
                        disabled={resendCooldown > 0 || adminSubmitting}
                        onClick={() => handleSendOtp()}
                        className="font-semibold text-primary hover:underline disabled:text-muted-foreground disabled:no-underline"
                      >
                        {resendCooldown > 0 ? `Resend in ${resendCooldown}s` : 'Resend code'}
                      </button>
                    </div>
                  </form>
                )}
              </TabsContent>

              {/* TAB 3: KITCHEN / BAR STATION */}
              <TabsContent value="station" className="space-y-4 mt-0">
                <div>
                  <h2 className="font-display text-2xl font-semibold">Preparation Terminal</h2>
                  <p className="text-xs text-muted-foreground mt-1">
                    Kitchen (KOT) and Bar (BOT) are dedicated paired displays — not staff user accounts.
                  </p>
                </div>

                {pairedDevice && (pairedDevice.station === 'kitchen' || pairedDevice.station === 'bar') ? (
                  <div className="rounded-xl border border-primary/20 bg-primary/5 p-5 space-y-4 text-center">
                    <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-primary text-primary-foreground">
                      {pairedDevice.station === 'kitchen' ? <ChefHat className="h-6 w-6" /> : <Wine className="h-6 w-6" />}
                    </div>
                    <div>
                      <div className="font-semibold text-base">{pairedDevice.device_name}</div>
                      <div className="text-xs text-muted-foreground uppercase tracking-widest mt-0.5">
                        {pairedDevice.station === 'kitchen' ? 'Kitchen Display (KOT)' : 'Bar Display (BOT)'}
                      </div>
                    </div>
                    <Button onClick={handleStationLaunch} disabled={staffSubmitting} className="w-full h-11 font-semibold">
                      {staffSubmitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                      Launch {pairedDevice.station === 'kitchen' ? 'Kitchen' : 'Bar'} Display
                    </Button>
                  </div>
                ) : (
                  <div className="rounded-xl border border-dashed p-5 text-center space-y-3">
                    <div className="flex justify-center gap-3 text-muted-foreground">
                      <ChefHat className="h-6 w-6" />
                      <Wine className="h-6 w-6" />
                    </div>
                    <p className="text-xs text-muted-foreground">
                      This browser is not paired as a Kitchen or Bar terminal. Pair it in Admin → Staff &amp; Devices first.
                    </p>
                    <Button size="sm" variant="outline" onClick={() => setActiveTab('pair')}>
                      Pair This Display
                    </Button>
                  </div>
                )}
              </TabsContent>

              {/* DEVICE PAIRING */}
              <TabsContent value="pair" className="space-y-4 mt-0">
                <div>
                  <h2 className="font-display text-2xl font-semibold">Pair Terminal Device</h2>
                  <p className="text-xs text-muted-foreground mt-1">
                    {showManualPair
                      ? 'Paste the Device ID & Token from Admin → Staff & Devices.'
                      : 'Enter the 6-digit code shown in Admin → Staff & Devices (or scan its QR code with this device’s camera).'}
                  </p>
                </div>

                {!showManualPair ? (
                  <form onSubmit={handlePairByCode} className="space-y-4">
                    <div className="flex flex-col items-center gap-2 py-2">
                      <InputOTP maxLength={6} value={pairCode} onChange={setPairCode}>
                        <InputOTPGroup>
                          <InputOTPSlot index={0} className="h-12 w-11 text-lg font-mono-num" />
                          <InputOTPSlot index={1} className="h-12 w-11 text-lg font-mono-num" />
                          <InputOTPSlot index={2} className="h-12 w-11 text-lg font-mono-num" />
                          <InputOTPSlot index={3} className="h-12 w-11 text-lg font-mono-num" />
                          <InputOTPSlot index={4} className="h-12 w-11 text-lg font-mono-num" />
                          <InputOTPSlot index={5} className="h-12 w-11 text-lg font-mono-num" />
                        </InputOTPGroup>
                      </InputOTP>
                      <span className="text-[11px] text-muted-foreground">Single-use code · valid for 15 minutes</span>
                    </div>

                    <Button type="submit" disabled={pairSubmitting || pairCode.replace(/\D/g, '').length < 6} className="w-full h-11 font-semibold">
                      {pairSubmitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                      Pair This Device
                    </Button>

                    <div className="flex items-center justify-between pt-2 border-t text-xs">
                      <button type="button" onClick={() => setActiveTab('staff')} className="text-muted-foreground hover:text-foreground">
                        Cancel
                      </button>
                      <button type="button" onClick={() => setShowManualPair(true)} className="text-primary font-medium hover:underline">
                        Use manual Device ID &amp; Token
                      </button>
                    </div>
                  </form>
                ) : (
                  <form onSubmit={handleSavePairing} className="space-y-3">
                    <div className="space-y-1">
                      <Label>Display Name</Label>
                      <Input value={pairName} onChange={(e) => setPairName(e.target.value)} placeholder="e.g. Dining Tablet 1" />
                    </div>
                    <div className="space-y-1">
                      <Label>Terminal Station</Label>
                      <Select value={pairStation} onValueChange={(v) => setPairStation(v as TerminalStation)}>
                        <SelectTrigger><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="staff">Staff POS (Code Login)</SelectItem>
                          <SelectItem value="kitchen">Kitchen Display (KOT)</SelectItem>
                          <SelectItem value="bar">Bar Display (BOT)</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-1">
                      <Label>Device ID (UUID)</Label>
                      <Input value={pairId} onChange={(e) => setPairId(e.target.value)} placeholder="xxxxxxxx-xxxx-..." required className="font-mono text-xs" />
                    </div>
                    <div className="space-y-1">
                      <Label>Device Token (one-time secret)</Label>
                      <Input type="password" value={pairToken} onChange={(e) => setPairToken(e.target.value)} placeholder="Paste device token" required className="font-mono text-xs" />
                    </div>
                    <div className="flex gap-2 pt-1">
                      <Button type="button" variant="outline" className="flex-1" onClick={() => setShowManualPair(false)}>
                        Use 6-Digit Code
                      </Button>
                      <Button type="submit" className="flex-1">Save Pairing</Button>
                    </div>
                  </form>
                )}
              </TabsContent>
            </Tabs>
          </div>
        </div>
      </main>
    </div>
  );
}
