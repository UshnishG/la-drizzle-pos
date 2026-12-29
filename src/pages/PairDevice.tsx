import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { claimDevicePairingCode, type PairedDeviceCredential } from '@/lib/posApi';
import { LaDrizzleMark } from '@/components/LaDrizzleBrand';
import { Button } from '@/components/ui/button';
import { CheckCircle2, ChefHat, Loader2, MonitorSmartphone, Wine, XCircle } from 'lucide-react';

export default function PairDevice() {
  const { code = '' } = useParams<{ code: string }>();
  const navigate = useNavigate();
  const attemptedRef = useRef<string | null>(null);

  const [status, setStatus] = useState<'pairing' | 'success' | 'error'>('pairing');
  const [device, setDevice] = useState<PairedDeviceCredential | null>(null);
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    const clean = code.replace(/\D/g, '');
    if (attemptedRef.current === clean) return;
    attemptedRef.current = clean;

    let timer: ReturnType<typeof setTimeout> | undefined;

    (async () => {
      try {
        const cred = await claimDevicePairingCode(clean);
        setDevice(cred);
        setStatus('success');
        timer = setTimeout(() => {
          navigate('/login', { replace: true });
        }, 1600);
      } catch (err) {
        setErrorMsg(
          err instanceof Error
            ? err.message
            : 'This pairing link is invalid, expired, or already used.'
        );
        setStatus('error');
      }
    })();

    return () => {
      if (timer) clearTimeout(timer);
    };
  }, [code, navigate]);

  const stationLabel =
    device?.station === 'kitchen'
      ? 'Kitchen Display (KOT)'
      : device?.station === 'bar'
      ? 'Bar Display (BOT)'
      : 'Staff POS Terminal';

  return (
    <div className="min-h-screen bg-background flex flex-col items-center justify-center p-6">
      <div className="w-full max-w-md space-y-6">
        <div className="flex justify-center">
          <LaDrizzleMark />
        </div>

        <div className="pos-surface p-8 text-center space-y-5">
          {status === 'pairing' && (
            <>
              <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-primary/10 text-primary">
                <Loader2 className="h-7 w-7 animate-spin" />
              </div>
              <div className="space-y-1.5">
                <h1 className="font-display text-2xl font-semibold">Pairing Device…</h1>
                <p className="text-xs text-muted-foreground">
                  Validating single-use pairing code{' '}
                  <span className="font-mono font-semibold text-foreground">
                    {code.replace(/\D/g, '').slice(0, 6) || '------'}
                  </span>
                </p>
              </div>
            </>
          )}

          {status === 'success' && device && (
            <>
              <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-emerald-500/15 text-emerald-700">
                <CheckCircle2 className="h-8 w-8" />
              </div>
              <div className="space-y-2">
                <h1 className="font-display text-2xl font-semibold">Device Paired!</h1>
                <p className="text-sm font-medium text-foreground">{device.device_name}</p>
                <div className="inline-flex items-center gap-1.5 rounded-full bg-primary/10 px-3 py-1 text-xs font-semibold text-primary">
                  {device.station === 'kitchen' ? (
                    <ChefHat className="h-3.5 w-3.5" />
                  ) : device.station === 'bar' ? (
                    <Wine className="h-3.5 w-3.5" />
                  ) : (
                    <MonitorSmartphone className="h-3.5 w-3.5" />
                  )}
                  {stationLabel}
                </div>
                <p className="text-xs text-muted-foreground pt-1">
                  Redirecting to sign in…
                </p>
              </div>
              <Button className="w-full" onClick={() => navigate('/login', { replace: true })}>
                Continue to Login
              </Button>
            </>
          )}

          {status === 'error' && (
            <>
              <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-destructive/10 text-destructive">
                <XCircle className="h-8 w-8" />
              </div>
              <div className="space-y-1.5">
                <h1 className="font-display text-2xl font-semibold">Pairing Failed</h1>
                <p className="text-xs text-muted-foreground leading-relaxed">{errorMsg}</p>
              </div>
              <div className="space-y-2 pt-1">
                <p className="text-[11px] text-muted-foreground">
                  Pairing codes work once and expire after 15 minutes. Generate a fresh code in{' '}
                  <strong>Admin → Staff &amp; Devices</strong>.
                </p>
                <div className="flex gap-2 pt-2">
                  <Button asChild variant="outline" className="flex-1">
                    <Link to="/login">Back to Login</Link>
                  </Button>
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
