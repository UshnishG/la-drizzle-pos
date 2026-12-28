import { useEffect, useRef } from 'react';
import { Bell, CheckCircle2, ChefHat, Wine } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { OrderReadyNotification as ReadyNotif } from '@/types/database';
import { playChime } from '@/lib/sound';

interface ReadyAlertBarProps {
  notifications: ReadyNotif[];
  soundEnabled: boolean;
  onAcknowledge: (notificationId: string) => void;
  onServeTicket: (ticketId: string) => void;
}

export function OrderReadyNotification({
  notifications,
  soundEnabled,
  onAcknowledge,
  onServeTicket,
}: ReadyAlertBarProps) {
  const seenIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    let hasNew = false;
    for (const n of notifications) {
      if (!seenIdsRef.current.has(n.id)) {
        seenIdsRef.current.add(n.id);
        hasNew = true;
      }
    }
    if (hasNew && soundEnabled && notifications.length > 0) {
      playChime('ready');
    }
  }, [notifications, soundEnabled]);

  if (notifications.length === 0) return null;

  return (
    <div className="border-b border-emerald-600/25 bg-emerald-50/90 px-4 py-2.5 backdrop-blur-sm">
      <div className="mx-auto flex max-w-[1600px] items-center gap-3 overflow-x-auto custom-scrollbar">
        <div className="flex shrink-0 items-center gap-2 text-emerald-800">
          <Bell className="h-4 w-4 animate-pulse-slow" />
          <span className="text-xs font-semibold uppercase tracking-wider">
            Ready ({notifications.length})
          </span>
        </div>
        <div className="flex items-center gap-2">
          {notifications.map((n) => {
            const ticket = n.preparation_tickets;
            const isBar = ticket?.station === 'bar';
            const itemsSummary = (ticket?.preparation_ticket_items || [])
              .slice(0, 2)
              .map((i) => `${i.quantity}× ${i.item_name}`)
              .join(', ');
            return (
              <div
                key={n.id}
                className="flex shrink-0 items-center gap-2.5 rounded-lg border border-emerald-600/25 bg-white px-3 py-1.5 shadow-sm"
              >
                <span className="inline-flex h-6 w-6 items-center justify-center rounded-md bg-emerald-600/10 text-emerald-700">
                  {isBar ? <Wine className="h-3.5 w-3.5" /> : <ChefHat className="h-3.5 w-3.5" />}
                </span>
                <div className="text-xs leading-tight">
                  <div className="font-semibold text-foreground">
                    Table {ticket?.table_number_snapshot ?? '—'} ·{' '}
                    <span className="text-emerald-700">{ticket?.ticket_type ?? 'KOT'} #{ticket?.ticket_number}</span>
                  </div>
                  {itemsSummary && <div className="max-w-[180px] truncate text-muted-foreground">{itemsSummary}</div>}
                </div>
                {ticket?.id && (
                  <Button
                    size="sm"
                    className="h-7 gap-1 rounded-md bg-emerald-700 px-2.5 text-xs hover:bg-emerald-800"
                    onClick={() => onServeTicket(ticket.id)}
                  >
                    <CheckCircle2 className="h-3 w-3" /> Served
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-7 px-2 text-xs text-muted-foreground"
                  onClick={() => onAcknowledge(n.id)}
                >
                  Dismiss
                </Button>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
