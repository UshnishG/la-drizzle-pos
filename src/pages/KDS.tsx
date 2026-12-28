import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { useAuth } from '@/hooks/useAuth';
import { usePosRealtime } from '@/hooks/usePosRealtime';
import { callPosApi } from '@/lib/posApi';
import { supabase } from '@/integrations/supabase/client';
import type { PreparationTicket } from '@/types/database';
import { KDSTicket } from '@/components/kds/KDSTicket';
import { Button } from '@/components/ui/button';
import { toast } from 'sonner';
import { playChime } from '@/lib/sound';
import {
  ChefHat,
  History,
  LayoutDashboard,
  LogOut,
  RefreshCw,
  Volume2,
  VolumeX,
  Wifi,
  WifiOff,
  Wine,
} from 'lucide-react';
import { cn } from '@/lib/utils';

interface StationTerminalProps {
  station: 'kitchen' | 'bar';
}

export function StationTerminal({ station }: StationTerminalProps) {
  const { isAdmin, terminalSession, signOut } = useAuth();
  const queryClient = useQueryClient();
  const [view, setView] = useState<'active' | 'history'>('active');
  const [soundOn, setSoundOn] = useState(true);
  const [busyTicketId, setBusyTicketId] = useState<string | null>(null);
  const knownTicketIds = useRef<Set<string>>(new Set());

  const isBar = station === 'bar';
  const useDirectAdminRead = isAdmin && !terminalSession;

  const fetchTickets = useCallback(async (mode: 'active' | 'history') => {
    if (useDirectAdminRead) {
      const statuses = mode === 'active' ? ['pending', 'preparing', 'ready'] : ['served', 'cancelled'];
      const { data, error } = await supabase
        .from('preparation_tickets')
        .select('*, preparation_ticket_items(*), orders(order_number, order_type, source, notes, staff_code_snapshot, tables(number, label))')
        .eq('station', station)
        .in('status', statuses)
        .order('created_at', { ascending: mode === 'active' })
        .limit(mode === 'active' ? 100 : 50);
      if (error) throw error;
      return (data ?? []) as PreparationTicket[];
    }

    const res = await callPosApi<{ station: string; tickets: PreparationTicket[] }>(
      mode === 'active' ? 'station/tickets' : 'station/history',
      { method: 'GET', useAdminAuth: false }
    );
    return res.tickets || [];
  }, [station, useDirectAdminRead]);

  const { data: tickets = [], isFetching, refetch, error } = useQuery({
    queryKey: ['station-tickets', station, view, useDirectAdminRead],
    queryFn: () => fetchTickets(view),
    refetchInterval: 6000,
  });

  // Play chime on brand-new pending tickets
  useEffect(() => {
    if (view !== 'active') return;
    let foundNew = false;
    for (const t of tickets) {
      if (!knownTicketIds.current.has(t.id)) {
        if (knownTicketIds.current.size > 0 && t.status === 'pending') {
          foundNew = true;
        }
        knownTicketIds.current.add(t.id);
      }
    }
    if (foundNew && soundOn) {
      playChime('ticket');
    }
  }, [tickets, view, soundOn]);

  const { connected } = usePosRealtime(
    () => queryClient.invalidateQueries({ queryKey: ['station-tickets', station] }),
    { tables: useDirectAdminRead ? ['preparation_tickets', 'preparation_ticket_items'] : [] }
  );

  async function handleStatusChange(ticketId: string, nextStatus: 'preparing' | 'ready') {
    setBusyTicketId(ticketId);
    try {
      await callPosApi('station/ticket/status', {
        method: 'POST',
        useAdminAuth: false,
        body: { ticket_id: ticketId, status: nextStatus },
      });
      toast.success(nextStatus === 'ready' ? 'Ticket marked Ready — Staff alerted!' : 'Preparation started');
      queryClient.invalidateQueries({ queryKey: ['station-tickets', station] });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to update ticket');
    } finally {
      setBusyTicketId(null);
    }
  }

  const columns = useMemo(() => {
    return [
      {
        id: 'pending',
        title: isBar ? 'New Drinks' : 'New Orders',
        items: tickets.filter((t) => t.status === 'pending'),
        accent: isBar ? 'text-amber-300' : 'text-sky-300',
        badge: isBar ? 'bg-amber-500/20 text-amber-200' : 'bg-sky-500/20 text-sky-200',
      },
      {
        id: 'preparing',
        title: 'In Preparation',
        items: tickets.filter((t) => t.status === 'preparing'),
        accent: 'text-amber-300',
        badge: 'bg-amber-500/20 text-amber-200',
      },
      {
        id: 'ready',
        title: 'Ready for Pickup',
        items: tickets.filter((t) => t.status === 'ready'),
        accent: 'text-emerald-300',
        badge: 'bg-emerald-500/20 text-emerald-200',
      },
    ];
  }, [tickets, isBar]);

  const overdueCount = tickets.filter(
    (t) => (t.status === 'pending' || t.status === 'preparing') && Date.now() - new Date(t.created_at).getTime() >= 15 * 60 * 1000
  ).length;

  return (
    <div className="flex h-screen flex-col bg-[#0F1311] text-[#FAF7F2] overflow-hidden">
      {/* Header */}
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 bg-[#151A17] px-4 py-3 sm:px-6">
        <div className="flex items-center gap-3 min-w-0">
          <div
            className={cn(
              'flex h-11 w-11 shrink-0 items-center justify-center rounded-xl shadow-lg',
              isBar
                ? 'bg-gradient-to-br from-amber-500 to-amber-700 text-[#0F1311]'
                : 'bg-gradient-to-br from-[#1B4D3E] to-emerald-700 text-[#FAF7F2]'
            )}
          >
            {isBar ? <Wine className="h-6 w-6" /> : <ChefHat className="h-6 w-6" />}
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h1 className="font-display text-lg sm:text-xl font-bold tracking-tight truncate">
                {isBar ? 'La Drizzle Bar (BOT)' : 'La Drizzle Kitchen (KOT)'}
              </h1>
              {overdueCount > 0 && (
                <span className="rounded-full bg-red-500/20 border border-red-500/40 px-2 py-0.5 text-[10px] font-bold uppercase text-red-300">
                  {overdueCount} Overdue
                </span>
              )}
            </div>
            <div className="flex items-center gap-2.5 text-xs text-white/55">
              <span className="inline-flex items-center gap-1">
                {connected ? <Wifi className="h-3 w-3 text-emerald-400" /> : <WifiOff className="h-3 w-3 text-amber-400" />}
                {connected ? 'Live sync' : 'Polling'}
              </span>
              <span>·</span>
              <span className="font-mono-num">{tickets.length} {view === 'active' ? 'active' : 'completed'}</span>
              {useDirectAdminRead && (
                <>
                  <span>·</span>
                  <span className="text-amber-300 font-semibold">Admin Monitor (read-only)</span>
                </>
              )}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <Button
            size="sm"
            variant="ghost"
            onClick={() => setView(view === 'active' ? 'history' : 'active')}
            className="text-white/80 hover:bg-white/10 hover:text-white gap-1.5"
          >
            <History className="h-4 w-4" />
            <span className="hidden sm:inline">{view === 'active' ? 'History' : 'Active Queue'}</span>
          </Button>
          <Button
            size="icon"
            variant="ghost"
            onClick={() => setSoundOn((s) => !s)}
            className="text-white/80 hover:bg-white/10 hover:text-white h-9 w-9"
            title={soundOn ? 'Mute alert chime' : 'Enable alert chime'}
          >
            {soundOn ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4 opacity-60" />}
          </Button>
          <Button
            size="icon"
            variant="ghost"
            onClick={() => refetch()}
            className="text-white/80 hover:bg-white/10 hover:text-white h-9 w-9"
            title="Refresh queue"
          >
            <RefreshCw className={cn('h-4 w-4', isFetching && 'animate-spin')} />
          </Button>
          {isAdmin && (
            <Button asChild size="sm" variant="outline" className="border-white/20 bg-transparent text-white hover:bg-white/10 gap-1.5">
              <Link to="/admin"><LayoutDashboard className="h-4 w-4" /> Admin</Link>
            </Button>
          )}
          <Button size="sm" variant="destructive" onClick={signOut} className="gap-1.5 font-semibold">
            <LogOut className="h-4 w-4" />
            <span className="hidden sm:inline">Sign Out</span>
          </Button>
        </div>
      </header>

      {error && (
        <div className="bg-red-950/60 border-b border-red-500/30 px-6 py-2 text-xs text-red-200">
          Sync issue: {error instanceof Error ? error.message : 'Unable to fetch tickets'}. Retrying automatically…
        </div>
      )}

      {/* Body */}
      {view === 'active' ? (
        <main className="flex-1 grid grid-cols-1 md:grid-cols-3 gap-4 p-4 overflow-y-auto md:overflow-hidden">
          {columns.map((col) => (
            <section key={col.id} className="flex flex-col min-h-0 rounded-2xl border border-white/[0.06] bg-white/[0.02] p-3">
              <div className="mb-3 flex items-center justify-between px-1">
                <h2 className={cn('font-sans text-sm font-bold uppercase tracking-wider', col.accent)}>
                  {col.title}
                </h2>
                <span className={cn('rounded-lg px-2.5 py-0.5 font-mono-num text-sm font-bold', col.badge)}>
                  {col.items.length}
                </span>
              </div>
              <div className="flex-1 space-y-3 overflow-y-auto pr-1 dark-scrollbar pb-4">
                {col.items.map((ticket) => (
                  <KDSTicket
                    key={ticket.id}
                    ticket={ticket}
                    station={station}
                    readOnly={useDirectAdminRead}
                    busy={busyTicketId === ticket.id}
                    onStatusChange={handleStatusChange}
                  />
                ))}
                {col.items.length === 0 && (
                  <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-white/10 py-16 text-white/30">
                    <p className="text-sm font-medium">Station Clear</p>
                  </div>
                )}
              </div>
            </section>
          ))}
        </main>
      ) : (
        <main className="flex-1 overflow-y-auto p-4 sm:p-6 dark-scrollbar">
          <div className="mx-auto max-w-6xl">
            <h2 className="font-display text-xl font-semibold mb-4">Recent Completed {isBar ? 'BOT' : 'KOT'} Tickets</h2>
            {tickets.length === 0 ? (
              <div className="rounded-xl border border-dashed border-white/10 p-12 text-center text-white/40">
                No completed tickets yet.
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                {tickets.map((t) => (
                  <KDSTicket key={t.id} ticket={t} station={station} readOnly />
                ))}
              </div>
            )}
          </div>
        </main>
      )}
    </div>
  );
}

export default function KDS() {
  return <StationTerminal station="kitchen" />;
}
