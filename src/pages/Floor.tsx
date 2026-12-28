import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/hooks/useAuth';
import { usePosBootstrap } from '@/hooks/usePosBootstrap';
import { useCartStore } from '@/stores/cartStore';
import { LaDrizzleMark, ConnectionStatusBadge } from '@/components/LaDrizzleBrand';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { toast } from 'sonner';
import { format } from 'date-fns';
import { formatElapsed, formatINR } from '@/lib/posApi';
import type { Reservation, RestaurantTable } from '@/types/database';
import { cn } from '@/lib/utils';
import {
  ArrowRightLeft,
  CalendarClock,
  Check,
  Clock,
  DoorOpen,
  LayoutDashboard,
  Merge,
  Plus,
  Receipt,
  RefreshCw,
  ShoppingCart,
  Users,
  X,
} from 'lucide-react';

export default function Floor() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { isAdmin } = useAuth();
  const { data, isFetching, refresh, invokeAction } = usePosBootstrap();
  const setSelectedTable = useCartStore((s) => s.setSelectedTable);

  const [sectionId, setSectionId] = useState<string>('all');
  const [viewMode, setViewMode] = useState<'map' | 'grid'>('map');
  const [selectedTableObj, setSelectedTableObj] = useState<RestaurantTable | null>(null);
  const [guestCount, setGuestCount] = useState('2');
  const [transferMode, setTransferMode] = useState<'move' | 'merge' | null>(null);
  const [targetTableId, setTargetTableId] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);

  // Reservations form (admin writes directly via RLS)
  const [resGuest, setResGuest] = useState('');
  const [resPhone, setResPhone] = useState('');
  const [resParty, setResParty] = useState('4');
  const [resTime, setResTime] = useState(() => format(new Date(Date.now() + 3600_000), "yyyy-MM-dd'T'HH:mm"));
  const [resTableId, setResTableId] = useState('');

  const { data: reservations = [] } = useQuery<Reservation[]>({
    queryKey: ['floor-reservations'],
    queryFn: async () => {
      const { data: rows, error } = await supabase
        .from('reservations')
        .select('*, tables(number, label)')
        .in('status', ['pending', 'confirmed', 'seated'])
        .order('reserved_for', { ascending: true })
        .limit(50);
      if (error) throw error;
      return (rows ?? []) as Reservation[];
    },
    enabled: isAdmin,
  });

  const visitByTable = useMemo(() => {
    const map = new Map<string, NonNullable<typeof data>['active_visits'][number]>();
    for (const v of data?.active_visits || []) map.set(v.table_id, v);
    return map;
  }, [data?.active_visits]);

  const orderSummaryByTable = useMemo(() => {
    const map = new Map<string, { total: number; status: string; count: number }>();
    for (const o of data?.active_orders || []) {
      if (!o.table_id) continue;
      const cur = map.get(o.table_id) ?? { total: 0, status: 'occupied', count: 0 };
      cur.total += Number(o.total || 0);
      cur.count += 1;
      if (o.status === 'ready') cur.status = 'ready';
      else if (o.status === 'preparing' && cur.status !== 'ready') cur.status = 'preparing';
      else if (o.status === 'served' && cur.status === 'occupied') cur.status = 'bill_pending';
      map.set(o.table_id, cur);
    }
    return map;
  }, [data?.active_orders]);

  const tables = useMemo(
    () => (data?.tables || []).filter((t) => sectionId === 'all' || t.section_id === sectionId),
    [data?.tables, sectionId]
  );

  async function handleSeatGuests() {
    if (!selectedTableObj) return;
    setBusy(true);
    try {
      await invokeAction(
        'staff/table/open',
        { table_id: selectedTableObj.id, guest_count: Math.max(1, parseInt(guestCount, 10) || 2) },
        {
          name: 'pos_open_table_visit',
          params: {
            p_table_id: selectedTableObj.id,
            p_guest_count: Math.max(1, parseInt(guestCount, 10) || 2),
            p_customer_id: null,
            p_staff_id: null,
            p_notes: null,
          },
        }
      );
      toast.success(`Seated ${guestCount} guests at ${selectedTableObj.label || `Table ${selectedTableObj.number}`}`);
      setSelectedTableObj(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to open table');
    } finally {
      setBusy(false);
    }
  }

  async function handleRelease() {
    if (!selectedTableObj) return;
    setBusy(true);
    try {
      await invokeAction(
        'staff/table/release',
        { table_id: selectedTableObj.id },
        { name: 'pos_close_table_visit_if_clear', params: { p_table_id: selectedTableObj.id } }
      );
      toast.success(`Released ${selectedTableObj.label || `Table ${selectedTableObj.number}`}`);
      setSelectedTableObj(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Cannot release table with open orders or bills');
    } finally {
      setBusy(false);
    }
  }

  async function handleTransfer() {
    if (!selectedTableObj || !targetTableId || !transferMode) return;
    setBusy(true);
    try {
      await invokeAction(
        'staff/table/transfer',
        { from_table_id: selectedTableObj.id, to_table_id: targetTableId, action: transferMode, reason: reason || null },
        {
          name: 'pos_transfer_table',
          params: {
            p_from_table_id: selectedTableObj.id,
            p_to_table_id: targetTableId,
            p_action: transferMode,
            p_reason: reason || null,
            p_staff_id: null,
          },
        }
      );
      toast.success(transferMode === 'move' ? 'Table moved successfully' : 'Tables merged successfully');
      setTransferMode(null);
      setTargetTableId('');
      setReason('');
      setSelectedTableObj(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Transfer failed');
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateReservation(e: React.FormEvent) {
    e.preventDefault();
    const tid = resTableId || data?.tables?.[0]?.id;
    if (!tid || !resGuest.trim()) return;
    const { error } = await supabase.from('reservations').insert({
      table_id: tid,
      guest_name: resGuest.trim(),
      guest_phone: resPhone.trim() || null,
      party_size: Math.max(1, parseInt(resParty, 10) || 2),
      reserved_for: new Date(resTime).toISOString(),
      status: 'confirmed',
    });
    if (error) toast.error(error.message);
    else {
      toast.success('Reservation confirmed');
      setResGuest(''); setResPhone('');
      queryClient.invalidateQueries({ queryKey: ['floor-reservations'] });
    }
  }

  async function handleReservationStatus(r: Reservation, next: 'seated' | 'cancelled') {
    const { error } = await supabase.from('reservations').update({ status: next }).eq('id', r.id);
    if (error) { toast.error(error.message); return; }
    if (next === 'seated') {
      await invokeAction(
        'staff/table/open',
        { table_id: r.table_id, guest_count: r.party_size },
        { name: 'pos_open_table_visit', params: { p_table_id: r.table_id, p_guest_count: r.party_size, p_customer_id: null, p_staff_id: null, p_notes: `Reservation: ${r.guest_name}` } }
      );
    }
    toast.success(`Reservation marked ${next}`);
    queryClient.invalidateQueries({ queryKey: ['floor-reservations'] });
    refresh();
  }

  const counts = {
    available: (data?.tables || []).filter((t) => !visitByTable.has(t.id) && t.status === 'available').length,
    occupied: (data?.tables || []).filter((t) => visitByTable.has(t.id) || t.status === 'occupied').length,
    reserved: (data?.tables || []).filter((t) => t.status === 'reserved').length,
  };

  const stateCard: Record<string, string> = {
    available: 'border-emerald-600/35 bg-card hover:border-emerald-600',
    occupied: 'border-amber-500/55 bg-amber-50/60',
    preparing: 'border-orange-500/60 bg-orange-50/80',
    ready: 'border-emerald-600 bg-emerald-50 ring-2 ring-emerald-500/20',
    bill_pending: 'border-sky-500/60 bg-sky-50/80',
    reserved: 'border-slate-400/50 bg-slate-100/70',
  };

  const badgeTone: Record<string, string> = {
    available: 'bg-emerald-500/10 text-emerald-800',
    occupied: 'bg-amber-500/15 text-amber-900',
    preparing: 'bg-orange-500/15 text-orange-900',
    ready: 'bg-emerald-600 text-white',
    bill_pending: 'bg-sky-600 text-white',
    reserved: 'bg-slate-500/15 text-slate-700',
  };

  return (
    <div className="min-h-screen bg-background flex flex-col">
      <header className="flex flex-wrap items-center justify-between gap-2 border-b bg-card px-4 py-3 sm:px-6">
        <div className="flex items-center gap-3">
          <LaDrizzleMark />
          <span className="hidden sm:inline text-xs font-semibold uppercase tracking-widest text-muted-foreground border-l pl-3">
            Floor &amp; Reservations
          </span>
        </div>
        <div className="flex items-center gap-2">
          <Button asChild size="sm" variant="outline" className="gap-1.5">
            <Link to="/staff"><ShoppingCart className="h-4 w-4" /> POS</Link>
          </Button>
          <Button asChild size="sm" variant="outline" className="gap-1.5">
            <Link to="/billing"><Receipt className="h-4 w-4" /> Billing</Link>
          </Button>
          {isAdmin && (
            <Button asChild size="sm" variant="outline" className="gap-1.5">
              <Link to="/admin"><LayoutDashboard className="h-4 w-4" /> Admin</Link>
            </Button>
          )}
          <Button size="icon" variant="ghost" onClick={() => refresh()}>
            <RefreshCw className={cn('h-4 w-4', isFetching && 'animate-spin')} />
          </Button>
          <ConnectionStatusBadge className="hidden md:flex" />
        </div>
      </header>

      <main className="mx-auto w-full max-w-7xl flex-1 p-4 sm:p-6 space-y-5">
        <Tabs defaultValue="floor" className="space-y-4">
          <TabsList className="bg-secondary/70 p-1">
            <TabsTrigger value="floor">Live Floor ({data?.tables?.length || 0})</TabsTrigger>
            {isAdmin && (
              <TabsTrigger value="reservations" className="gap-1.5">
                <CalendarClock className="h-3.5 w-3.5" /> Reservations ({reservations.length})
              </TabsTrigger>
            )}
          </TabsList>

          <TabsContent value="floor" className="mt-0 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setSectionId('all')}
                  className={cn(
                    'rounded-full px-3.5 py-1.5 text-xs font-semibold transition-colors',
                    sectionId === 'all' ? 'bg-primary text-primary-foreground' : 'bg-secondary text-secondary-foreground'
                  )}
                >
                  All Sections
                </button>
                {(data?.sections || []).map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => setSectionId(s.id)}
                    className={cn(
                      'rounded-full px-3.5 py-1.5 text-xs font-semibold transition-colors',
                      sectionId === s.id ? 'bg-primary text-primary-foreground' : 'bg-secondary text-secondary-foreground'
                    )}
                  >
                    {s.name}
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-3 text-xs font-medium">
                <div className="flex rounded-lg border bg-card p-0.5 text-[11px]">
                  <button
                    type="button"
                    onClick={() => {
                      setViewMode('map');
                      if (sectionId === 'all' && data?.sections?.[0]?.id) {
                        setSectionId(data.sections[0].id);
                      }
                    }}
                    className={cn('rounded-md px-2.5 py-1 font-semibold', viewMode === 'map' ? 'bg-primary text-primary-foreground' : 'text-muted-foreground')}
                  >
                    Visual Map
                  </button>
                  <button
                    type="button"
                    onClick={() => setViewMode('grid')}
                    className={cn('rounded-md px-2.5 py-1 font-semibold', viewMode === 'grid' ? 'bg-primary text-primary-foreground' : 'text-muted-foreground')}
                  >
                    Grid
                  </button>
                </div>
                <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full bg-emerald-600" /> Available ({counts.available})</span>
                <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full bg-amber-500" /> Occupied ({counts.occupied})</span>
                <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full bg-slate-400" /> Reserved ({counts.reserved})</span>
              </div>
            </div>

            {viewMode === 'map' ? (
              <div className="overflow-x-auto custom-scrollbar">
                <div
                  className="relative min-w-[680px] h-[540px] rounded-2xl border-2 border-border bg-[#F7F3EC] shadow-inner overflow-hidden"
                  style={{
                    backgroundImage: 'radial-gradient(#CFC4B4 1.15px, transparent 1.15px)',
                    backgroundSize: '24px 24px',
                  }}
                >
                  <div className="pointer-events-none absolute top-3 left-4 rounded-full bg-white/85 px-3 py-1 text-[10px] font-bold uppercase tracking-widest text-muted-foreground border">
                    {sectionId === 'all'
                      ? (data?.sections?.[0]?.name || 'Floor Map')
                      : data?.sections?.find((s) => s.id === sectionId)?.name || 'Floor Map'}
                  </div>

                  {(() => {
                    const activeFloorId = sectionId === 'all' ? (data?.sections?.[0]?.id || null) : sectionId;
                    const mapTables = activeFloorId
                      ? (data?.tables || []).filter((t) => t.section_id === activeFloorId)
                      : data?.tables || [];

                    if (mapTables.length === 0) {
                      return (
                        <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
                          No tables placed on this floor yet.
                        </div>
                      );
                    }

                    return mapTables.map((t, idx) => {
                      const visit = visitByTable.get(t.id);
                      const info = orderSummaryByTable.get(t.id);
                      const visualState = info ? info.status : visit ? 'occupied' : t.status;
                      const x = t.pos_x !== null && t.pos_x !== undefined ? Number(t.pos_x) : 8 + (idx % 4) * 23;
                      const y = t.pos_y !== null && t.pos_y !== undefined ? Number(t.pos_y) : 12 + Math.floor(idx / 4) * 24;
                      const w = t.width_px || (t.shape === 'rect' ? 152 : 104);
                      const h = t.height_px || (t.shape === 'rect' ? 86 : 96);

                      return (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => {
                            setSelectedTableObj(t);
                            setTransferMode(null);
                            setGuestCount(String(visit?.guest_count || Math.min(2, t.capacity)));
                          }}
                          style={{ left: `${x}%`, top: `${y}%`, width: `${w}px`, height: `${h}px` }}
                          className={cn(
                            'absolute flex flex-col items-center justify-center border-2 p-2 text-center shadow-md transition-all hover:scale-[1.03] hover:shadow-lg active:scale-95',
                            t.shape === 'round' ? 'rounded-full' : t.shape === 'rect' ? 'rounded-2xl' : 'rounded-xl',
                            stateCard[visualState] || stateCard.available
                          )}
                        >
                          <span className="font-display text-base font-semibold leading-tight truncate max-w-[92%]">
                            {t.label || `Table ${t.number}`}
                          </span>
                          <span className={cn('mt-0.5 rounded-full px-1.5 py-0.5 text-[9px] font-bold uppercase', badgeTone[visualState])}>
                            {info ? formatINR(info.total).replace('.00', '') : visualState.replace('_', ' ')}
                          </span>
                          <span className="mt-0.5 inline-flex items-center gap-1 text-[10px] text-muted-foreground font-mono-num">
                            <Users className="h-2.5 w-2.5" /> {visit?.guest_count ?? 0}/{t.capacity}
                            {visit && <> · {formatElapsed(visit.opened_at).label}</>}
                          </span>
                        </button>
                      );
                    });
                  })()}
                </div>
              </div>
            ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3.5">
              {tables.map((t) => {
                const visit = visitByTable.get(t.id);
                const info = orderSummaryByTable.get(t.id);
                const visualState = info ? info.status : visit ? 'occupied' : t.status;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => {
                      setSelectedTableObj(t);
                      setTransferMode(null);
                      setGuestCount(String(visit?.guest_count || Math.min(2, t.capacity)));
                    }}
                    className={cn(
                      'flex flex-col justify-between rounded-2xl border-2 p-4 text-left shadow-sm transition-all hover:shadow-md active:scale-[0.98] min-h-[132px]',
                      stateCard[visualState] || stateCard.available
                    )}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="font-display text-xl font-semibold leading-tight">
                          {t.label || `Table ${t.number}`}
                        </div>
                        <div className="text-[11px] text-muted-foreground mt-0.5">
                          {t.table_sections?.name || 'Main Dining'}
                        </div>
                      </div>
                      <span className={cn('rounded-full px-2 py-0.5 text-[10px] font-bold uppercase', badgeTone[visualState])}>
                        {visualState.replace('_', ' ')}
                      </span>
                    </div>

                    <div className="mt-4 flex items-end justify-between text-xs">
                      <div className="space-y-0.5 text-muted-foreground">
                        <div className="inline-flex items-center gap-1">
                          <Users className="h-3.5 w-3.5" /> {visit?.guest_count ?? 0}/{t.capacity}
                        </div>
                        {visit && (
                          <div className="flex items-center gap-1 font-mono-num text-[11px]">
                            <Clock className="h-3 w-3" /> {formatElapsed(visit.opened_at).label}
                          </div>
                        )}
                      </div>
                      {info && (
                        <div className="font-mono-num text-sm font-bold text-foreground">
                          {formatINR(info.total)}
                        </div>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
            )}
          </TabsContent>

          {isAdmin && (
            <TabsContent value="reservations" className="mt-0 space-y-4">
              <form onSubmit={handleCreateReservation} className="pos-surface p-4 grid sm:grid-cols-6 gap-2 items-end">
                <div><Label className="text-xs">Guest Name *</Label><Input required value={resGuest} onChange={(e) => setResGuest(e.target.value)} /></div>
                <div><Label className="text-xs">Phone</Label><Input value={resPhone} onChange={(e) => setResPhone(e.target.value)} /></div>
                <div><Label className="text-xs">Party</Label><Input type="number" min={1} value={resParty} onChange={(e) => setResParty(e.target.value)} /></div>
                <div><Label className="text-xs">Date &amp; Time</Label><Input type="datetime-local" value={resTime} onChange={(e) => setResTime(e.target.value)} /></div>
                <div>
                  <Label className="text-xs">Table</Label>
                  <Select value={resTableId || data?.tables?.[0]?.id || ''} onValueChange={setResTableId}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {(data?.tables || []).map((t) => <SelectItem key={t.id} value={t.id}>{t.label || `Table ${t.number}`}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
                <Button type="submit" className="gap-1"><Plus className="h-4 w-4" /> Book</Button>
              </form>

              <div className="space-y-2.5">
                {reservations.map((r) => (
                  <div key={r.id} className="pos-surface p-4 flex flex-wrap items-center justify-between gap-3">
                    <div className="text-xs space-y-0.5">
                      <div className="font-semibold text-sm flex items-center gap-2">
                        <span>{r.guest_name}</span>
                        <span className="rounded-full bg-secondary px-2 py-0.5 text-[10px] font-bold uppercase">{r.status}</span>
                      </div>
                      <div className="text-muted-foreground">
                        {r.tables?.label || `Table ${r.tables?.number}`} · {r.party_size} guests · {format(new Date(r.reserved_for), 'dd MMM, HH:mm')} {r.guest_phone ? `· ${r.guest_phone}` : ''}
                      </div>
                    </div>
                    {r.status !== 'seated' && (
                      <div className="flex gap-1.5">
                        <Button size="sm" className="h-8 gap-1 text-xs" onClick={() => handleReservationStatus(r, 'seated')}>
                          <Check className="h-3.5 w-3.5" /> Seat Now
                        </Button>
                        <Button size="sm" variant="ghost" className="h-8 gap-1 text-xs text-destructive" onClick={() => handleReservationStatus(r, 'cancelled')}>
                          <X className="h-3.5 w-3.5" /> Cancel
                        </Button>
                      </div>
                    )}
                  </div>
                ))}
                {reservations.length === 0 && (
                  <div className="pos-surface p-10 text-center text-sm text-muted-foreground">No upcoming reservations.</div>
                )}
              </div>
            </TabsContent>
          )}
        </Tabs>
      </main>

      {/* Table Actions Dialog */}
      <Dialog open={Boolean(selectedTableObj)} onOpenChange={(open) => !open && setSelectedTableObj(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="font-display text-2xl">
              {selectedTableObj?.label || `Table ${selectedTableObj?.number}`}
            </DialogTitle>
            <DialogDescription>
              Capacity {selectedTableObj?.capacity} guests · {selectedTableObj?.table_sections?.name || 'Main Dining'}
            </DialogDescription>
          </DialogHeader>

          {selectedTableObj && !visitByTable.has(selectedTableObj.id) ? (
            <div className="space-y-4 pt-2">
              <div className="space-y-1.5">
                <Label>Guest Count</Label>
                <Input type="number" min={1} max={30} value={guestCount} onChange={(e) => setGuestCount(e.target.value)} />
              </div>
              <div className="flex gap-2">
                <Button className="flex-1" disabled={busy} onClick={handleSeatGuests}>
                  Seat Guests
                </Button>
                <Button
                  variant="outline"
                  className="flex-1"
                  onClick={() => {
                    setSelectedTable(selectedTableObj.id);
                    navigate('/staff');
                  }}
                >
                  Start Order
                </Button>
              </div>
            </div>
          ) : selectedTableObj && transferMode ? (
            <div className="space-y-4 pt-2">
              <div className="space-y-1.5">
                <Label>Destination Table ({transferMode === 'move' ? 'Available table' : 'Any table'})</Label>
                <Select value={targetTableId} onValueChange={setTargetTableId}>
                  <SelectTrigger><SelectValue placeholder="Choose table" /></SelectTrigger>
                  <SelectContent>
                    {(data?.tables || [])
                      .filter((x) => x.id !== selectedTableObj.id)
                      .filter((x) => transferMode === 'merge' || !visitByTable.has(x.id))
                      .map((x) => (
                        <SelectItem key={x.id} value={x.id}>
                          {x.label || `Table ${x.number}`} ({visitByTable.has(x.id) ? 'Occupied' : 'Available'})
                        </SelectItem>
                      ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label>Reason (optional)</Label>
                <Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Guest requested window seat" />
              </div>
              <div className="flex gap-2">
                <Button variant="outline" className="flex-1" onClick={() => setTransferMode(null)}>Back</Button>
                <Button className="flex-1" disabled={busy || !targetTableId} onClick={handleTransfer}>
                  Confirm {transferMode === 'move' ? 'Move' : 'Merge'}
                </Button>
              </div>
            </div>
          ) : selectedTableObj ? (
            <div className="space-y-3 pt-2">
              <Button
                className="w-full gap-2"
                onClick={() => {
                  setSelectedTable(selectedTableObj.id);
                  navigate('/staff');
                }}
              >
                <ShoppingCart className="h-4 w-4" /> Take / Add Order
              </Button>
              <Button
                variant="outline"
                className="w-full gap-2"
                onClick={() => navigate('/billing')}
              >
                <Receipt className="h-4 w-4" /> View Bill / Settle
              </Button>
              <div className="grid grid-cols-2 gap-2">
                <Button variant="outline" className="gap-1.5" onClick={() => setTransferMode('move')}>
                  <ArrowRightLeft className="h-4 w-4" /> Move Table
                </Button>
                <Button variant="outline" className="gap-1.5" onClick={() => setTransferMode('merge')}>
                  <Merge className="h-4 w-4" /> Merge Table
                </Button>
              </div>
              <Button variant="ghost" className="w-full gap-2 text-destructive hover:text-destructive" disabled={busy} onClick={handleRelease}>
                <DoorOpen className="h-4 w-4" /> Release Table (only if paid)
              </Button>
            </div>
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}
