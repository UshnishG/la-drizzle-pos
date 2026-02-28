import { useState, useEffect } from 'react';
import type { OrderWithItems } from '@/types/database';
import { Button } from '@/components/ui/button';
import { supabase } from '@/integrations/supabase/client';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import { Check, Clock } from 'lucide-react';

interface KDSTicketProps {
  order: OrderWithItems;
}

export function KDSTicket({ order }: KDSTicketProps) {
  const [elapsed, setElapsed] = useState(0);
  const queryClient = useQueryClient();

  useEffect(() => {
    const created = new Date(order.created_at).getTime();
    const update = () => setElapsed(Math.floor((Date.now() - created) / 1000));
    update();
    const interval = setInterval(update, 1000);
    return () => clearInterval(interval);
  }, [order.created_at]);

  const minutes = Math.floor(elapsed / 60);
  const seconds = elapsed % 60;
  const isWarning = minutes >= 10 && minutes < 15;
  const isDanger = minutes >= 15;

  async function markReady() {
    // Optimistic update
    queryClient.setQueryData<OrderWithItems[]>(['kds-orders'], (old) =>
      old?.map((o) => (o.id === order.id ? { ...o, status: 'ready' } : o))
    );

    const { error } = await supabase
      .from('orders')
      .update({ status: 'ready' })
      .eq('id', order.id);

    if (error) {
      toast.error('Failed to mark ready');
      queryClient.invalidateQueries({ queryKey: ['kds-orders'] });
    } else {
      toast.success(`Table ${order.table?.number} ready!`);
    }

    // Also mark all items ready
    await supabase
      .from('order_items')
      .update({ status: 'ready' })
      .eq('order_id', order.id);
  }

  async function startPreparing() {
    queryClient.setQueryData<OrderWithItems[]>(['kds-orders'], (old) =>
      old?.map((o) => (o.id === order.id ? { ...o, status: 'preparing' } : o))
    );
    await supabase.from('orders').update({ status: 'preparing' }).eq('id', order.id);
    await supabase.from('order_items').update({ status: 'preparing' }).eq('order_id', order.id);
  }

  return (
    <div
      className={cn(
        'kds-ticket',
        isWarning && 'kds-ticket-warning',
        isDanger && 'kds-ticket-danger'
      )}
    >
      <div className="mb-3 flex items-center justify-between">
        <span className="text-lg font-bold">Table {order.table?.number}</span>
        <div className={cn(
          'flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-bold',
          isDanger ? 'bg-kds-danger/20 text-kds-danger' :
          isWarning ? 'bg-kds-warning/20 text-kds-warning' :
          'bg-muted text-muted-foreground'
        )}>
          <Clock className="h-3 w-3" />
          {minutes}:{seconds.toString().padStart(2, '0')}
        </div>
      </div>

      <div className="space-y-1.5 mb-3">
        {order.order_items.map((item) => (
          <div key={item.id} className="flex items-start gap-2 text-sm">
            <span className="font-bold text-primary">{item.quantity}×</span>
            <div className="flex-1">
              <span className="font-medium">{item.menu_item?.name}</span>
              {item.special_instructions && (
                <p className="text-xs text-muted-foreground italic">"{item.special_instructions}"</p>
              )}
            </div>
          </div>
        ))}
      </div>

      <div className="flex gap-2">
        {order.status === 'pending' && (
          <Button size="sm" variant="secondary" className="flex-1 touch-target" onClick={startPreparing}>
            Start
          </Button>
        )}
        {(order.status === 'pending' || order.status === 'preparing') && (
          <Button size="sm" className="flex-1 touch-target gap-1" onClick={markReady}>
            <Check className="h-4 w-4" /> Ready
          </Button>
        )}
      </div>
    </div>
  );
}
