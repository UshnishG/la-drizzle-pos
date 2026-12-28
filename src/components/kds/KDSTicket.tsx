import { useEffect, useState } from 'react';
import type { PreparationTicket } from '@/types/database';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { Check, Clock, Flame, Play, RotateCcw, User } from 'lucide-react';
import { formatElapsed } from '@/lib/posApi';

interface KDSTicketProps {
  ticket: PreparationTicket;
  station: 'kitchen' | 'bar';
  readOnly?: boolean;
  busy?: boolean;
  onStatusChange?: (ticketId: string, nextStatus: 'preparing' | 'ready') => void;
}

export function KDSTicket({ ticket, station, readOnly = false, busy = false, onStatusChange }: KDSTicketProps) {
  const [tick, setTick] = useState(0);

  useEffect(() => {
    const id = setInterval(() => setTick((t) => t + 1), 1000);
    return () => clearInterval(id);
  }, []);

  void tick;
  const elapsed = formatElapsed(ticket.created_at);
  const isWarning = ticket.status !== 'ready' && ticket.status !== 'served' && elapsed.minutes >= 10 && elapsed.minutes < 15;
  const isDanger = ticket.status !== 'ready' && ticket.status !== 'served' && elapsed.minutes >= 15;
  const isBar = station === 'bar';

  const items = ticket.preparation_ticket_items || [];
  const tableLabel =
    ticket.orders?.tables?.label ||
    (ticket.table_number_snapshot ? `Table ${ticket.table_number_snapshot}` : ticket.orders?.order_type?.toUpperCase() || 'TAKEAWAY');

  return (
    <div
      className={cn(
        'rounded-2xl border bg-[#171B18] p-4 shadow-lg transition-all duration-200',
        ticket.status === 'ready'
          ? 'border-emerald-500/45 shadow-emerald-950/40'
          : isDanger
          ? 'border-red-500/60 shadow-red-950/40'
          : isWarning
          ? 'border-amber-500/55 shadow-amber-950/30'
          : 'border-white/10'
      )}
    >
      {/* Ticket Header */}
      <div className="flex items-start justify-between gap-3 border-b border-white/10 pb-3 mb-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={cn(
                'rounded-md px-2 py-0.5 text-[11px] font-bold tracking-wider uppercase font-mono-num',
                isBar ? 'bg-amber-500/20 text-amber-300' : 'bg-emerald-500/20 text-emerald-300'
              )}
            >
              {ticket.ticket_type} #{ticket.ticket_number}
            </span>
            {ticket.is_refire && (
              <span className="inline-flex items-center gap-1 rounded-md bg-rose-500/20 px-2 py-0.5 text-[10px] font-bold uppercase text-rose-300">
                <RotateCcw className="h-3 w-3" /> Re-fire
              </span>
            )}
          </div>
          <h3 className="mt-1.5 font-sans text-xl font-bold text-[#FAF7F2] truncate">{tableLabel}</h3>
          <div className="mt-1 flex items-center gap-2.5 text-[11px] text-white/50">
            {ticket.orders?.staff_code_snapshot && (
              <span className="inline-flex items-center gap-1">
                <User className="h-3 w-3" /> {ticket.orders.staff_code_snapshot}
              </span>
            )}
            {ticket.orders?.order_type && (
              <span className="uppercase tracking-wider">{ticket.orders.order_type.replace('_', ' ')}</span>
            )}
            {ticket.orders?.source === 'table_qr' && (
              <span className="rounded bg-sky-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-sky-300">QR</span>
            )}
          </div>
        </div>

        <div
          className={cn(
            'flex shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-1.5 font-mono-num text-sm font-bold',
            isDanger
              ? 'bg-red-500/20 text-red-300 animate-pulse-slow'
              : isWarning
              ? 'bg-amber-500/20 text-amber-300'
              : ticket.status === 'ready'
              ? 'bg-emerald-500/20 text-emerald-300'
              : 'bg-white/10 text-white/80'
          )}
        >
          {isDanger ? <Flame className="h-3.5 w-3.5" /> : <Clock className="h-3.5 w-3.5" />}
          <span>{elapsed.label}</span>
        </div>
      </div>

      {/* Items */}
      <div className="space-y-2.5 mb-4">
        {items.map((item) => {
          const cancelled = item.status === 'cancelled';
          return (
            <div key={item.id} className={cn('flex items-start gap-2.5', cancelled && 'opacity-45 line-through')}>
              <span
                className={cn(
                  'flex h-7 w-7 shrink-0 items-center justify-center rounded-lg font-mono-num text-sm font-bold',
                  cancelled
                    ? 'bg-red-500/20 text-red-300'
                    : isBar
                    ? 'bg-amber-500/15 text-amber-300'
                    : 'bg-emerald-500/15 text-emerald-300'
                )}
              >
                {item.quantity}×
              </span>
              <div className="min-w-0 flex-1">
                <div className="text-[15px] font-semibold leading-snug text-[#FAF7F2] break-words">
                  {item.item_name}
                  {item.variant_name && (
                    <span className="ml-1.5 rounded bg-white/10 px-1.5 py-0.5 text-[11px] font-medium text-amber-200">
                      {item.variant_name}
                    </span>
                  )}
                </div>
                {item.instructions && (
                  <p className="mt-0.5 text-xs font-medium text-amber-300/90 break-words">
                    Note: {item.instructions}
                  </p>
                )}
                {cancelled && (
                  <span className="text-[10px] font-bold uppercase text-red-400">Cancelled / Voided</span>
                )}
              </div>
            </div>
          );
        })}
        {ticket.orders?.notes && (
          <div className="rounded-lg border border-amber-400/20 bg-amber-500/10 px-2.5 py-1.5 text-xs text-amber-200">
            Order note: {ticket.orders.notes}
          </div>
        )}
      </div>

      {/* Actions */}
      {!readOnly && onStatusChange && (ticket.status === 'pending' || ticket.status === 'preparing') && (
        <div className="flex gap-2 border-t border-white/10 pt-3">
          {ticket.status === 'pending' && (
            <Button
              size="sm"
              variant="secondary"
              disabled={busy}
              onClick={() => onStatusChange(ticket.id, 'preparing')}
              className="flex-1 h-10 bg-white/10 text-[#FAF7F2] hover:bg-white/20 font-semibold gap-1.5"
            >
              <Play className="h-3.5 w-3.5" /> Start Prep
            </Button>
          )}
          <Button
            size="sm"
            disabled={busy}
            onClick={() => onStatusChange(ticket.id, 'ready')}
            className={cn(
              'flex-1 h-10 font-semibold gap-1.5 text-white',
              isBar ? 'bg-amber-600 hover:bg-amber-700' : 'bg-emerald-600 hover:bg-emerald-700'
            )}
          >
            <Check className="h-4 w-4" /> Mark Ready
          </Button>
        </div>
      )}

      {ticket.status === 'ready' && (
        <div className="flex items-center justify-between border-t border-emerald-500/20 pt-2.5 text-xs font-semibold text-emerald-300">
          <span>Waiting for Staff Pickup</span>
          <span className="rounded-full bg-emerald-500/20 px-2 py-0.5 uppercase text-[10px]">Ready</span>
        </div>
      )}
    </div>
  );
}
