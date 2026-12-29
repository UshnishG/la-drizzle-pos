import { useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import QRCode from 'qrcode';
import { supabase } from '@/integrations/supabase/client';
import { savePairedDevice } from '@/lib/posApi';
import type { PosDevice, PosSession, StaffMember, StaffRegistrationRequest, TerminalStation } from '@/types/database';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { toast } from 'sonner';
import { format } from 'date-fns';
import {
  Check,
  CheckCircle2,
  ChefHat,
  ChevronDown,
  Copy,
  KeyRound,
  Link2,
  MonitorSmartphone,
  Plus,
  QrCode,
  RefreshCw,
  Share2,
  ShieldBan,
  UserCheck,
  UserPlus,
  Wine,
  X,
} from 'lucide-react';
import { cn } from '@/lib/utils';

export function AdminStaffDevices() {
  const queryClient = useQueryClient();
  const [newStaffOpen, setNewStaffOpen] = useState(false);
  const [fullName, setFullName] = useState('');
  const [customCode, setCustomCode] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [section, setSection] = useState('');

  // Quick inline staff creation
  const [quickName, setQuickName] = useState('');
  const [quickCode, setQuickCode] = useState('');
  const [quickSection, setQuickSection] = useState('');
  const [quickBusy, setQuickBusy] = useState(false);

  // Device pairing
  const [pairName, setPairName] = useState('');
  const [pairStation, setPairStation] = useState<TerminalStation>('staff');
  const [issuedCred, setIssuedCred] = useState<{
    device_id: string;
    device_token: string;
    pairing_code: string;
    expires_at: string;
    name: string;
    station: TerminalStation;
  } | null>(null);
  const [pairingQrUrl, setPairingQrUrl] = useState<string | null>(null);
  const [pairingBusy, setPairingBusy] = useState(false);
  const [reissuingId, setReissuingId] = useState<string | null>(null);
  const [pairingClaimed, setPairingClaimed] = useState(false);
  const [nowTick, setNowTick] = useState(() => Date.now());

  // Admin invitations
  const [invEmail, setInvEmail] = useState('');
  const [invName, setInvName] = useState('');

  const { data: admins = [] } = useQuery<Array<{ user_id: string; email: string; full_name: string; created_at: string }>>({
    queryKey: ['admin-list-admins'],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('pos_admin_list_admins');
      if (error) throw error;
      return data ?? [];
    },
  });

  const { data: adminInvites = [] } = useQuery<Array<{ id: string; email: string; full_name: string | null; status: string; created_at: string }>>({
    queryKey: ['admin-invitations'],
    queryFn: async () => {
      const { data, error } = await supabase.from('admin_invitations').select('*').order('created_at', { ascending: false });
      if (error) throw error;
      return data ?? [];
    },
  });

  async function handleInviteAdmin(e: React.FormEvent) {
    e.preventDefault();
    if (!invEmail.trim()) return;
    const { error } = await supabase.rpc('pos_admin_invite_admin', {
      p_email: invEmail.trim().toLowerCase(),
      p_full_name: invName.trim() || null,
    });
    if (error) toast.error(error.message);
    else {
      toast.success(`Invited ${invEmail.trim().toLowerCase()} — once created in Supabase Auth, they can sign in with Email & Password`);
      setInvEmail('');
      setInvName('');
      queryClient.invalidateQueries({ queryKey: ['admin-invitations'] });
      queryClient.invalidateQueries({ queryKey: ['admin-list-admins'] });
    }
  }

  async function handleRevokeInvite(inviteId: string) {
    const { error } = await supabase.rpc('pos_admin_revoke_invite', { p_invite_id: inviteId });
    if (error) toast.error(error.message);
    else {
      toast.info('Admin invite revoked');
      queryClient.invalidateQueries({ queryKey: ['admin-invitations'] });
    }
  }

  const { data: staff = [] } = useQuery<StaffMember[]>({
    queryKey: ['admin-staff'],
    queryFn: async () => {
      const { data, error } = await supabase.from('staff_members').select('*').order('staff_code');
      if (error) throw error;
      return (data ?? []) as StaffMember[];
    },
  });

  const { data: requests = [] } = useQuery<StaffRegistrationRequest[]>({
    queryKey: ['admin-staff-requests'],
    queryFn: async () => {
      const { data, error } = await supabase.from('staff_registration_requests').select('*').order('requested_at', { ascending: false });
      if (error) throw error;
      return (data ?? []) as StaffRegistrationRequest[];
    },
  });

  const { data: devices = [] } = useQuery<PosDevice[]>({
    queryKey: ['admin-devices'],
    queryFn: async () => {
      const { data, error } = await supabase.from('pos_devices').select('*').order('created_at', { ascending: false });
      if (error) throw error;
      return (data ?? []) as PosDevice[];
    },
  });

  const { data: sessions = [] } = useQuery<PosSession[]>({
    queryKey: ['admin-sessions'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('pos_sessions')
        .select('*, staff_members(full_name), pos_devices(name)')
        .order('started_at', { ascending: false })
        .limit(50);
      if (error) throw error;
      return (data ?? []) as PosSession[];
    },
  });

  const { data: loginAttempts = [] } = useQuery({
    queryKey: ['admin-login-attempts'],
    queryFn: async () => {
      const { data } = await supabase
        .from('staff_login_attempts')
        .select('*, pos_devices(name), staff_members(staff_code, full_name)')
        .order('attempted_at', { ascending: false })
        .limit(50);
      return data ?? [];
    },
  });

  // Live countdown + auto-detect when a tablet claims the active 6-digit pairing code
  useEffect(() => {
    if (!issuedCred || pairingClaimed) return;
    const tick = setInterval(() => setNowTick(Date.now()), 1000);
    const poll = setInterval(async () => {
      try {
        const { data } = await supabase.rpc('pos_pairing_code_status', { p_code: issuedCred.pairing_code });
        const st = data as { claimed?: boolean } | null;
        if (st?.claimed) {
          setPairingClaimed(true);
          toast.success(`${issuedCred.name} paired successfully!`);
          queryClient.invalidateQueries({ queryKey: ['admin-devices'] });
          queryClient.invalidateQueries({ queryKey: ['admin-sessions'] });
        }
      } catch {
        // Ignore transient poll errors
      }
    }, 3000);
    return () => {
      clearInterval(tick);
      clearInterval(poll);
    };
  }, [issuedCred, pairingClaimed, queryClient]);

  const activeStaffIds = useMemo(() => {
    const now = Date.now();
    const ids = new Set<string>();
    for (const s of sessions) {
      if (s.staff_id && !s.ended_at && new Date(s.expires_at).getTime() > now) {
        ids.add(s.staff_id);
      }
    }
    return ids;
  }, [sessions]);

  async function showIssuedPairing(res: {
    device_id: string;
    device_token: string;
    pairing_code: string;
    expires_at: string;
    name: string;
    station: TerminalStation;
  }) {
    setPairingClaimed(false);
    setNowTick(Date.now());
    const pairUrl = `${window.location.origin}/pair/${res.pairing_code}`;
    try {
      const qr = await QRCode.toDataURL(pairUrl, { width: 220, margin: 1 });
      setPairingQrUrl(qr);
    } catch {
      setPairingQrUrl(null);
    }
    setIssuedCred(res);
  }

  async function handleQuickCreateStaff(e: React.FormEvent) {
    e.preventDefault();
    if (!quickName.trim()) return;
    setQuickBusy(true);
    try {
      const { data, error } = await supabase.rpc('pos_admin_create_staff', {
        p_full_name: quickName.trim(),
        p_staff_code: quickCode.trim() || null,
        p_phone: null,
        p_email: null,
        p_assigned_section: quickSection.trim() || null,
      });
      if (error) {
        toast.error(error.message);
        return;
      }
      const created = data as StaffMember;
      toast.success(`Added ${created.full_name} — login code: ${created.staff_code}`);
      setQuickName('');
      setQuickCode('');
      setQuickSection('');
      queryClient.invalidateQueries({ queryKey: ['admin-staff'] });
    } finally {
      setQuickBusy(false);
    }
  }

  async function handleCreateStaff(e: React.FormEvent) {
    e.preventDefault();
    const { data, error } = await supabase.rpc('pos_admin_create_staff', {
      p_full_name: fullName.trim(),
      p_staff_code: customCode.trim() || null,
      p_phone: phone.trim() || null,
      p_email: email.trim() || null,
      p_assigned_section: section.trim() || null,
    });
    if (error) {
      toast.error(error.message);
      return;
    }
    toast.success(`Created staff ${(data as StaffMember).full_name} with code ${(data as StaffMember).staff_code}`);
    setNewStaffOpen(false);
    setFullName(''); setCustomCode(''); setPhone(''); setEmail(''); setSection('');
    queryClient.invalidateQueries({ queryKey: ['admin-staff'] });
  }

  async function handleToggleStaff(member: StaffMember) {
    const nextStatus = member.status === 'active' ? 'inactive' : 'active';
    const { error } = await supabase.rpc('pos_admin_update_staff', {
      p_staff_id: member.id,
      p_status: nextStatus,
    });
    if (error) {
      toast.error(error.message);
      return;
    }
    toast.success(
      nextStatus === 'inactive'
        ? `${member.staff_code} deactivated & active sessions revoked`
        : `${member.staff_code} reactivated`
    );
    queryClient.invalidateQueries({ queryKey: ['admin-staff'] });
    queryClient.invalidateQueries({ queryKey: ['admin-sessions'] });
  }

  async function handleChangeCode(member: StaffMember) {
    const next = window.prompt(`Enter new unique code for ${member.full_name} (current: ${member.staff_code})`, member.staff_code);
    if (!next || next.trim().toUpperCase() === member.staff_code) return;
    const { error } = await supabase.rpc('pos_admin_update_staff', {
      p_staff_id: member.id,
      p_staff_code: next.trim().toUpperCase(),
    });
    if (error) {
      toast.error(error.message);
      return;
    }
    toast.success(`Updated code to ${next.trim().toUpperCase()} (previous sessions revoked)`);
    queryClient.invalidateQueries({ queryKey: ['admin-staff'] });
    queryClient.invalidateQueries({ queryKey: ['admin-sessions'] });
  }

  async function handleApproveRequest(req: StaffRegistrationRequest) {
    const code = window.prompt(`Optional custom code for ${req.full_name} (leave blank for auto code like S01)`, '');
    if (code === null) return;
    const { data, error } = await supabase.rpc('pos_approve_staff_request', {
      p_request_id: req.id,
      p_custom_code: code.trim() || null,
      p_assigned_section: null,
      p_notes: null,
    });
    if (error) {
      toast.error(error.message);
      return;
    }
    toast.success(`Approved ${req.full_name} as ${(data as StaffMember).staff_code}`);
    queryClient.invalidateQueries({ queryKey: ['admin-staff-requests'] });
    queryClient.invalidateQueries({ queryKey: ['admin-staff'] });
  }

  async function handleRejectRequest(req: StaffRegistrationRequest) {
    const { error } = await supabase.rpc('pos_reject_staff_request', { p_request_id: req.id, p_notes: 'Rejected by Admin' });
    if (error) toast.error(error.message);
    else {
      toast.info(`Rejected request from ${req.full_name}`);
      queryClient.invalidateQueries({ queryKey: ['admin-staff-requests'] });
    }
  }

  async function handlePairDevice(e?: React.FormEvent, preset?: { name: string; station: TerminalStation }) {
    e?.preventDefault();
    const targetName = (preset?.name ?? pairName).trim();
    const targetStation = preset?.station ?? pairStation;
    if (!targetName) {
      toast.error('Enter a device name');
      return;
    }
    setPairingBusy(true);
    try {
      const { data, error } = await supabase.rpc('pos_pair_device_easy', {
        p_name: targetName,
        p_station: targetStation,
      });
      if (error) {
        toast.error(error.message);
        return;
      }
      await showIssuedPairing(
        data as {
          device_id: string;
          device_token: string;
          pairing_code: string;
          expires_at: string;
          name: string;
          station: TerminalStation;
        }
      );
      if (!preset) setPairName('');
      toast.success('6-digit code & QR ready!');
      queryClient.invalidateQueries({ queryKey: ['admin-devices'] });
    } finally {
      setPairingBusy(false);
    }
  }

  async function handleReissueCode(dev: PosDevice) {
    if (!dev.is_active) {
      toast.error('Restore this device before generating a new pairing code.');
      return;
    }
    setReissuingId(dev.id);
    try {
      const { data, error } = await supabase.rpc('pos_reissue_pairing_code', { p_device_id: dev.id });
      if (error) {
        toast.error(error.message);
        return;
      }
      await showIssuedPairing(
        data as {
          device_id: string;
          device_token: string;
          pairing_code: string;
          expires_at: string;
          name: string;
          station: TerminalStation;
        }
      );
      toast.success(`Fresh 6-digit code generated for ${dev.name} (previous sessions revoked)`);
      queryClient.invalidateQueries({ queryKey: ['admin-sessions'] });
    } finally {
      setReissuingId(null);
    }
  }

  async function handleSharePairingLink(code: string, name: string) {
    const url = `${window.location.origin}/pair/${code}`;
    const text = `Pair "${name}" with La Drizzle POS — open this link or enter code ${code.slice(0, 3)} ${code.slice(3)}: ${url}`;
    if (navigator.share) {
      try {
        await navigator.share({ title: `Pair ${name}`, text, url });
        return;
      } catch {
        // User cancelled share; fall through silently
      }
    }
    await navigator.clipboard.writeText(url);
    toast.success('Pairing link copied — paste it on the target device');
  }

  async function handleToggleDevice(dev: PosDevice) {
    const { error } = await supabase.rpc('pos_admin_set_device_active', {
      p_device_id: dev.id,
      p_is_active: !dev.is_active,
    });
    if (error) toast.error(error.message);
    else {
      toast.success(dev.is_active ? `${dev.name} suspended & sessions revoked` : `${dev.name} reactivated`);
      queryClient.invalidateQueries({ queryKey: ['admin-devices'] });
      queryClient.invalidateQueries({ queryKey: ['admin-sessions'] });
    }
  }

  async function handleRevokeSession(sessionId: string) {
    const { error } = await supabase.rpc('pos_admin_revoke_session', { p_session_id: sessionId });
    if (error) toast.error(error.message);
    else {
      toast.success('Session revoked immediately');
      queryClient.invalidateQueries({ queryKey: ['admin-sessions'] });
    }
  }

  const pendingReqCount = requests.filter((r) => r.status === 'pending').length;
  const remainingSec = issuedCred ? Math.max(0, Math.floor((new Date(issuedCred.expires_at).getTime() - nowTick) / 1000)) : 0;
  const codeExpired = Boolean(issuedCred && !pairingClaimed && remainingSec === 0);
  const mm = String(Math.floor(remainingSec / 60)).padStart(2, '0');
  const ss = String(remainingSec % 60).padStart(2, '0');

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-2xl sm:text-3xl font-semibold">Staff &amp; Authorized Devices</h2>
          <p className="text-xs text-muted-foreground mt-0.5">
            Add staff to get their login code (<span className="font-mono font-semibold text-foreground">S01</span>) · Pair any tablet or display with a 6-digit code or QR.
          </p>
        </div>
        <Button variant="outline" onClick={() => setNewStaffOpen(true)} className="gap-1.5">
          <UserPlus className="h-4 w-4" /> Full Details
        </Button>
      </div>

      <Tabs defaultValue="staff" className="space-y-4">
        <TabsList className="bg-secondary/70 p-1 flex-wrap h-auto">
          <TabsTrigger value="staff">Staff ({staff.length})</TabsTrigger>
          <TabsTrigger value="devices">Devices &amp; Pairing ({devices.length})</TabsTrigger>
          <TabsTrigger value="requests" className="gap-1.5">
            Requests
            {pendingReqCount > 0 ? (
              <span className="rounded-full bg-amber-500 px-1.5 py-0.5 text-[10px] font-bold text-white">{pendingReqCount}</span>
            ) : (
              <span className="text-muted-foreground">(0)</span>
            )}
          </TabsTrigger>
          <TabsTrigger value="admins">Admins ({admins.length})</TabsTrigger>
          <TabsTrigger value="sessions">Sessions &amp; Logs</TabsTrigger>
        </TabsList>

        {/* STAFF LIST */}
        <TabsContent value="staff" className="mt-0 space-y-4">
          <form onSubmit={handleQuickCreateStaff} className="pos-surface p-4 flex flex-wrap items-end gap-2.5">
            <div className="flex-1 min-w-[180px] space-y-1">
              <Label className="text-xs">Quick Add Staff Name *</Label>
              <Input value={quickName} onChange={(e) => setQuickName(e.target.value)} placeholder="e.g. Rahul Verma" required />
            </div>
            <div className="w-36 space-y-1">
              <Label className="text-xs">Code (auto if blank)</Label>
              <Input value={quickCode} onChange={(e) => setQuickCode(e.target.value.toUpperCase())} placeholder="S01" className="font-mono uppercase" />
            </div>
            <div className="w-40 space-y-1">
              <Label className="text-xs">Section (optional)</Label>
              <Input value={quickSection} onChange={(e) => setQuickSection(e.target.value)} placeholder="Main Dining" />
            </div>
            <Button type="submit" disabled={quickBusy} className="gap-1.5">
              <Plus className="h-4 w-4" /> Add Staff
            </Button>
          </form>

          <div className="pos-surface overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-b bg-muted/40 text-xs uppercase tracking-wider text-muted-foreground">
                <tr>
                  <th className="px-4 py-3 text-left">Login Code</th>
                  <th className="px-4 py-3 text-left">Name</th>
                  <th className="px-4 py-3 text-left">Contact</th>
                  <th className="px-4 py-3 text-left">Section</th>
                  <th className="px-4 py-3 text-left">Status</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {staff.map((m) => {
                  const onShift = activeStaffIds.has(m.id);
                  return (
                    <tr key={m.id} className="hover:bg-muted/20">
                      <td className="px-4 py-3">
                        <div className="inline-flex items-center gap-1.5">
                          <span className="font-mono-num font-bold text-primary">{m.staff_code}</span>
                          <button
                            type="button"
                            onClick={() => { navigator.clipboard.writeText(m.staff_code); toast.success(`Copied ${m.staff_code}`); }}
                            className="text-muted-foreground hover:text-primary p-0.5"
                            title="Copy staff code"
                            aria-label={`Copy ${m.staff_code}`}
                          >
                            <Copy className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </td>
                      <td className="px-4 py-3 font-medium">
                        <div className="flex items-center gap-2">
                          <span>{m.full_name}</span>
                          {onShift && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-800">
                              <span className="h-1.5 w-1.5 rounded-full bg-emerald-600" /> On shift
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-xs text-muted-foreground">{m.phone || m.email || '—'}</td>
                      <td className="px-4 py-3 text-xs">{m.assigned_section || 'Any'}</td>
                      <td className="px-4 py-3">
                        <span className={cn('rounded-full px-2 py-0.5 text-[10px] font-bold uppercase', m.status === 'active' ? 'bg-emerald-500/15 text-emerald-800' : 'bg-destructive/15 text-destructive')}>
                          {m.status}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right space-x-1 whitespace-nowrap">
                        <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => handleChangeCode(m)}>
                          Change Code
                        </Button>
                        <Button size="sm" variant={m.status === 'active' ? 'ghost' : 'default'} className="h-7 text-xs" onClick={() => handleToggleStaff(m)}>
                          {m.status === 'active' ? 'Deactivate' : 'Activate'}
                        </Button>
                      </td>
                    </tr>
                  );
                })}
                {staff.length === 0 && (
                  <tr><td colSpan={6} className="p-8 text-center text-muted-foreground">No staff records yet. Add a name above to issue S01 instantly.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </TabsContent>

        {/* PENDING REQUESTS */}
        <TabsContent value="requests" className="mt-0 space-y-3">
          {requests.length === 0 ? (
            <div className="pos-surface p-10 text-center text-sm text-muted-foreground">No registration requests yet.</div>
          ) : (
            requests.map((r) => (
              <div key={r.id} className="pos-surface p-4 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="font-semibold flex items-center gap-2">
                    <UserCheck className="h-4 w-4 text-primary" /> {r.full_name}
                    <span className={cn('rounded-full px-2 py-0.5 text-[10px] font-bold uppercase', r.status === 'pending' ? 'bg-amber-500/15 text-amber-800' : r.status === 'approved' ? 'bg-emerald-500/15 text-emerald-800' : 'bg-destructive/15 text-destructive')}>
                      {r.status}
                    </span>
                  </div>
                  <div className="text-xs text-muted-foreground mt-0.5">
                    {r.phone || r.email || 'No contact'} · Requested {format(new Date(r.requested_at), 'dd MMM, HH:mm')}
                    {r.notes && ` · ${r.notes}`}
                  </div>
                </div>
                {r.status === 'pending' && (
                  <div className="flex gap-2">
                    <Button size="sm" className="gap-1" onClick={() => handleApproveRequest(r)}>
                      <Check className="h-3.5 w-3.5" /> Approve
                    </Button>
                    <Button size="sm" variant="outline" className="gap-1 text-destructive" onClick={() => handleRejectRequest(r)}>
                      <X className="h-3.5 w-3.5" /> Reject
                    </Button>
                  </div>
                )}
              </div>
            ))
          )}
        </TabsContent>

        {/* PAIRED DEVICES */}
        <TabsContent value="devices" className="mt-0 space-y-4">
          <div className="pos-surface p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                One-Click Quick Pair
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={pairingBusy}
                  className="h-8 text-xs gap-1.5"
                  onClick={() => handlePairDevice(undefined, { name: `Staff Tablet ${devices.filter((d) => d.station === 'staff').length + 1}`, station: 'staff' })}
                >
                  <MonitorSmartphone className="h-3.5 w-3.5 text-primary" /> + Staff Tablet
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={pairingBusy}
                  className="h-8 text-xs gap-1.5"
                  onClick={() => handlePairDevice(undefined, { name: `Kitchen Display ${devices.filter((d) => d.station === 'kitchen').length + 1}`, station: 'kitchen' })}
                >
                  <ChefHat className="h-3.5 w-3.5 text-amber-600" /> + Kitchen KDS
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={pairingBusy}
                  className="h-8 text-xs gap-1.5"
                  onClick={() => handlePairDevice(undefined, { name: `Bar Display ${devices.filter((d) => d.station === 'bar').length + 1}`, station: 'bar' })}
                >
                  <Wine className="h-3.5 w-3.5 text-emerald-700" /> + Bar Display
                </Button>
              </div>
            </div>

            <form onSubmit={(e) => handlePairDevice(e)} className="flex flex-wrap items-end gap-3 pt-2 border-t">
              <div className="flex-1 min-w-[180px] space-y-1">
                <Label className="text-xs">Or Custom Terminal Name</Label>
                <Input value={pairName} onChange={(e) => setPairName(e.target.value)} placeholder="e.g. Patio iPad / Billing Counter" />
              </div>
              <div className="w-48 space-y-1">
                <Label className="text-xs">Station Type</Label>
                <Select value={pairStation} onValueChange={(v) => setPairStation(v as TerminalStation)}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="staff">Staff POS (Code Login)</SelectItem>
                    <SelectItem value="kitchen">Kitchen Display (KOT)</SelectItem>
                    <SelectItem value="bar">Bar Display (BOT)</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <Button type="submit" disabled={pairingBusy} className="gap-1.5"><QrCode className="h-4 w-4" /> Generate 6-Digit Code</Button>
            </form>
          </div>

          {issuedCred && (
            <div className={cn(
              'rounded-xl border-2 p-5 space-y-4 transition-colors',
              pairingClaimed
                ? 'border-emerald-500/50 bg-emerald-50/70'
                : codeExpired
                ? 'border-amber-500/50 bg-amber-50/70'
                : 'border-primary/30 bg-primary/[0.03]'
            )}>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <div className="font-display text-lg font-semibold text-foreground flex items-center gap-2">
                    {pairingClaimed && <CheckCircle2 className="h-5 w-5 text-emerald-600" />}
                    {pairingClaimed
                      ? `Paired “${issuedCred.name}”!`
                      : `Pair “${issuedCred.name}” (${issuedCred.station.toUpperCase()})`}
                  </div>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    {pairingClaimed ? (
                      <span className="font-medium text-emerald-800">
                        Device claimed this code and is ready to use.
                      </span>
                    ) : codeExpired ? (
                      <span className="font-medium text-amber-800">
                        This code expired — generate a fresh code to continue.
                      </span>
                    ) : (
                      <>
                        Single-use · expires in{' '}
                        <span className={cn('font-mono-num font-bold', remainingSec < 120 ? 'text-amber-700' : 'text-foreground')}>
                          {mm}:{ss}
                        </span>{' '}
                        · waiting for device…
                      </>
                    )}
                  </p>
                </div>
                <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => { setIssuedCred(null); setPairingQrUrl(null); setPairingClaimed(false); }}>
                  {pairingClaimed ? 'Done' : 'Dismiss'}
                </Button>
              </div>

              {!pairingClaimed && (
                <>
                  <div className="grid sm:grid-cols-[auto,1fr] gap-5 items-center">
                    {pairingQrUrl && (
                      <div className="mx-auto sm:mx-0 rounded-xl border bg-white p-3 text-center space-y-1.5 shadow-sm">
                        <img src={pairingQrUrl} alt={`Pairing QR for ${issuedCred.name}`} className={cn('h-40 w-40 mx-auto', codeExpired && 'opacity-30')} />
                        <div className="text-[11px] font-medium text-muted-foreground">Scan with device camera</div>
                      </div>
                    )}

                    <div className="space-y-3 text-center sm:text-left">
                      <div>
                        <div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                          6-Digit Pairing Code
                        </div>
                        <div className="mt-1 inline-flex items-center gap-3 rounded-xl border bg-white px-4 py-2.5 shadow-sm">
                          <span className={cn('font-mono-num text-3xl font-bold tracking-[0.22em]', codeExpired ? 'line-through text-muted-foreground' : 'text-primary')}>
                            {issuedCred.pairing_code.slice(0, 3)} {issuedCred.pairing_code.slice(3)}
                          </span>
                          <Button
                            size="icon"
                            variant="ghost"
                            className="h-8 w-8"
                            onClick={() => {
                              navigator.clipboard.writeText(issuedCred.pairing_code);
                              toast.success('6-digit code copied');
                            }}
                            aria-label="Copy 6-digit pairing code"
                          >
                            <Copy className="h-4 w-4" />
                          </Button>
                        </div>
                      </div>

                      <p className="text-xs text-muted-foreground leading-relaxed">
                        On the tablet, open <strong>/login</strong> and type those 6 digits — it pairs automatically as soon as the last digit is entered. Or scan the QR.
                      </p>

                      {['localhost', '127.0.0.1'].includes(window.location.hostname) && (
                        <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-1.5">
                          Tip: You are on localhost — scan the QR from your live Vercel URL, or enter the 6-digit code manually.
                        </p>
                      )}

                      <div className="flex flex-wrap justify-center sm:justify-start gap-2 pt-1">
                        {codeExpired ? (
                          <Button
                            size="sm"
                            className="gap-1.5"
                            onClick={() => {
                              const found = devices.find((d) => d.id === issuedCred.device_id);
                              if (found) void handleReissueCode(found);
                            }}
                          >
                            <RefreshCw className="h-3.5 w-3.5" /> Generate Fresh Code
                          </Button>
                        ) : (
                          <>
                            <Button
                              size="sm"
                              variant="outline"
                              className="gap-1.5 bg-white"
                              onClick={() => {
                                const url = `${window.location.origin}/pair/${issuedCred.pairing_code}`;
                                navigator.clipboard.writeText(url);
                                toast.success('Pairing link copied');
                              }}
                            >
                              <Link2 className="h-3.5 w-3.5" /> Copy Link
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              className="gap-1.5 bg-white"
                              onClick={() => handleSharePairingLink(issuedCred.pairing_code, issuedCred.name)}
                            >
                              <Share2 className="h-3.5 w-3.5" /> Share
                            </Button>
                            <Button
                              size="sm"
                              className="gap-1.5"
                              onClick={() => {
                                savePairedDevice({
                                  device_id: issuedCred.device_id,
                                  device_token: issuedCred.device_token,
                                  device_name: issuedCred.name,
                                  station: issuedCred.station,
                                  paired_at: new Date().toISOString(),
                                });
                                window.dispatchEvent(new CustomEvent('la-drizzle:session-changed'));
                                setPairingClaimed(true);
                                toast.success(`This browser is now paired as ${issuedCred.name}!`);
                              }}
                            >
                              <KeyRound className="h-3.5 w-3.5" /> Pair This Browser
                            </Button>
                          </>
                        )}
                      </div>
                    </div>
                  </div>

                  <details className="rounded-lg border bg-white/70 px-3 py-2 text-xs">
                    <summary className="cursor-pointer font-medium text-muted-foreground flex items-center gap-1.5 select-none">
                      <ChevronDown className="h-3.5 w-3.5" /> Advanced: manual Device ID &amp; Token fallback
                    </summary>
                    <div className="grid sm:grid-cols-2 gap-2 pt-2.5">
                      <div className="rounded-lg bg-white border p-2 flex items-center justify-between gap-2">
                        <div className="truncate font-mono text-[11px]">{issuedCred.device_id}</div>
                        <Button size="icon" variant="ghost" className="h-7 w-7 shrink-0" onClick={() => { navigator.clipboard.writeText(issuedCred.device_id); toast.success('Device ID copied'); }}>
                          <Copy className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                      <div className="rounded-lg bg-white border p-2 flex items-center justify-between gap-2">
                        <div className="truncate font-mono text-[11px]">{issuedCred.device_token}</div>
                        <Button size="icon" variant="ghost" className="h-7 w-7 shrink-0" onClick={() => { navigator.clipboard.writeText(issuedCred.device_token); toast.success('Device Token copied'); }}>
                          <Copy className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </div>
                  </details>
                </>
              )}
            </div>
          )}

          <div className="pos-surface overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-b bg-muted/40 text-xs uppercase tracking-wider text-muted-foreground">
                <tr>
                  <th className="px-4 py-3 text-left">Device</th>
                  <th className="px-4 py-3 text-left">Station</th>
                  <th className="px-4 py-3 text-left">Last Seen</th>
                  <th className="px-4 py-3 text-left">Status</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {devices.map((d) => (
                  <tr key={d.id}>
                    <td className="px-4 py-3 font-medium flex items-center gap-2">
                      <MonitorSmartphone className="h-4 w-4 text-primary" /> {d.name}
                    </td>
                    <td className="px-4 py-3 uppercase text-xs font-semibold">{d.station}</td>
                    <td className="px-4 py-3 text-xs text-muted-foreground">
                      {d.last_seen_at ? format(new Date(d.last_seen_at), 'dd MMM, HH:mm') : 'Not yet used'}
                    </td>
                    <td className="px-4 py-3">
                      <span className={cn('rounded-full px-2 py-0.5 text-[10px] font-bold uppercase', d.is_active ? 'bg-emerald-500/15 text-emerald-800' : 'bg-destructive/15 text-destructive')}>
                        {d.is_active ? 'Active' : 'Suspended'}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right space-x-1.5 whitespace-nowrap">
                      {d.is_active && (
                        <Button
                          size="sm"
                          variant="default"
                          className="h-7 text-xs gap-1"
                          disabled={reissuingId === d.id}
                          onClick={() => handleReissueCode(d)}
                        >
                          <QrCode className="h-3 w-3" /> {reissuingId === d.id ? 'Generating…' : 'New 6-Digit Code'}
                        </Button>
                      )}
                      <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => handleToggleDevice(d)}>
                        {d.is_active ? 'Suspend' : 'Restore'}
                      </Button>
                    </td>
                  </tr>
                ))}
                {devices.length === 0 && (
                  <tr><td colSpan={5} className="p-8 text-center text-muted-foreground">No devices yet. Use the Quick Pair buttons above to add your first tablet or screen.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </TabsContent>

        {/* ADMINS & INVITES */}
        <TabsContent value="admins" className="mt-0 space-y-4">
          <form onSubmit={handleInviteAdmin} className="pos-surface p-4 flex flex-wrap items-end gap-3">
            <div className="flex-1 min-w-[200px] space-y-1">
              <Label className="text-xs">Invite New Admin Email *</Label>
              <Input type="email" required value={invEmail} onChange={(e) => setInvEmail(e.target.value)} placeholder="coowner@ladrizzle.com" />
            </div>
            <div className="flex-1 min-w-[160px] space-y-1">
              <Label className="text-xs">Full Name (optional)</Label>
              <Input value={invName} onChange={(e) => setInvName(e.target.value)} placeholder="e.g. Co-Owner" />
            </div>
            <Button type="submit" className="gap-1.5"><UserPlus className="h-4 w-4" /> Invite Admin</Button>
          </form>

          <div className="grid lg:grid-cols-2 gap-4">
            <div className="pos-surface p-4 space-y-2.5">
              <h3 className="font-display text-lg font-semibold">Active Administrators ({admins.length})</h3>
              {admins.map((a) => (
                <div key={a.user_id} className="flex items-center justify-between rounded-lg border p-3 text-xs">
                  <div>
                    <div className="font-semibold text-sm">{a.email}</div>
                    <div className="text-muted-foreground">{a.full_name || 'Owner'} · Added {format(new Date(a.created_at), 'dd MMM yyyy')}</div>
                  </div>
                  <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-bold uppercase text-emerald-800">Admin</span>
                </div>
              ))}
            </div>

            <div className="pos-surface p-4 space-y-2.5">
              <h3 className="font-display text-lg font-semibold">Admin Invitations ({adminInvites.length})</h3>
              {adminInvites.length === 0 ? (
                <p className="text-xs text-muted-foreground py-4">No invitations sent yet. Invited emails gain Admin access automatically on their first Email &amp; Password sign-in.</p>
              ) : (
                adminInvites.map((inv) => (
                  <div key={inv.id} className="flex items-center justify-between rounded-lg border p-3 text-xs gap-2">
                    <div className="min-w-0">
                      <div className="font-semibold truncate">{inv.email}</div>
                      <div className="text-muted-foreground">{inv.full_name || 'Pending Admin'} · {format(new Date(inv.created_at), 'dd MMM HH:mm')}</div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <span className={cn('rounded-full px-2 py-0.5 text-[10px] font-bold uppercase', inv.status === 'pending' ? 'bg-amber-500/15 text-amber-800' : inv.status === 'accepted' ? 'bg-emerald-500/15 text-emerald-800' : 'bg-destructive/15 text-destructive')}>
                        {inv.status}
                      </span>
                      {inv.status === 'pending' && (
                        <Button size="sm" variant="ghost" className="h-7 text-xs text-destructive" onClick={() => handleRevokeInvite(inv.id)}>
                          Revoke
                        </Button>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </TabsContent>

        {/* SESSIONS & LOGIN ATTEMPTS */}
        <TabsContent value="sessions" className="mt-0 grid lg:grid-cols-2 gap-4">
          <div className="pos-surface p-4 space-y-3">
            <h3 className="font-display text-lg font-semibold">Terminal Sessions</h3>
            <div className="space-y-2 max-h-[420px] overflow-y-auto custom-scrollbar">
              {sessions.map((s) => {
                const active = !s.ended_at && new Date(s.expires_at).getTime() > Date.now();
                return (
                  <div key={s.id} className="flex items-center justify-between gap-2 rounded-lg border p-2.5 text-xs">
                    <div>
                      <div className="font-semibold">
                        {s.staff_code_snapshot ? `${s.staff_code_snapshot} (${s.staff_members?.full_name || 'Staff'})` : `${s.station.toUpperCase()} TERMINAL`}
                      </div>
                      <div className="text-muted-foreground">
                        {s.pos_devices?.name} · {format(new Date(s.started_at), 'dd MMM, HH:mm')}
                      </div>
                    </div>
                    {active ? (
                      <Button size="sm" variant="destructive" className="h-7 text-xs gap-1" onClick={() => handleRevokeSession(s.id)}>
                        <ShieldBan className="h-3 w-3" /> Revoke
                      </Button>
                    ) : (
                      <span className="text-[10px] uppercase text-muted-foreground font-semibold">Ended</span>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          <div className="pos-surface p-4 space-y-3">
            <h3 className="font-display text-lg font-semibold">Recent Sign-In Attempts</h3>
            <div className="space-y-2 max-h-[420px] overflow-y-auto custom-scrollbar">
              {loginAttempts.map((a: { id: string; success: boolean; reason: string | null; attempted_code: string | null; attempted_at: string; staff_members?: { staff_code: string } | null; pos_devices?: { name: string } | null }) => (
                <div key={a.id} className="flex items-center justify-between gap-2 rounded-lg border p-2.5 text-xs">
                  <div>
                    <div className="font-semibold flex items-center gap-1.5">
                      <span className={cn('h-2 w-2 rounded-full', a.success ? 'bg-emerald-600' : 'bg-red-600')} />
                      {a.staff_members?.staff_code || a.attempted_code || 'Station'}
                    </div>
                    <div className="text-muted-foreground">{a.pos_devices?.name || 'Unpaired'} {a.reason ? `· ${a.reason}` : ''}</div>
                  </div>
                  <span className="font-mono-num text-[11px] text-muted-foreground shrink-0">
                    {format(new Date(a.attempted_at), 'dd MMM HH:mm')}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </TabsContent>
      </Tabs>

      {/* Add Staff Dialog */}
      <Dialog open={newStaffOpen} onOpenChange={setNewStaffOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="font-display">Add Staff Member</DialogTitle>
            <DialogDescription>Leave code blank for auto-generation (S01, S02…).</DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreateStaff} className="space-y-3 pt-2">
            <div><Label className="text-xs">Full Name *</Label><Input required value={fullName} onChange={(e) => setFullName(e.target.value)} /></div>
            <div><Label className="text-xs">Custom Code (optional)</Label><Input value={customCode} onChange={(e) => setCustomCode(e.target.value.toUpperCase())} placeholder="e.g. S01 or BAR01" className="font-mono uppercase" /></div>
            <div className="grid grid-cols-2 gap-2">
              <div><Label className="text-xs">Phone</Label><Input value={phone} onChange={(e) => setPhone(e.target.value)} /></div>
              <div><Label className="text-xs">Section</Label><Input value={section} onChange={(e) => setSection(e.target.value)} placeholder="Main Dining" /></div>
            </div>
            <div><Label className="text-xs">Email (optional)</Label><Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} /></div>
            <Button type="submit" className="w-full gap-1.5"><Plus className="h-4 w-4" /> Create Staff Account</Button>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
