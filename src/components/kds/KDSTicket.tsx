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
  station?: 'kitchen' | 'bar';
}

export function KDSTicket({ order, station = 'kitchen' }: KDSTicketProps) {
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

  const stationItems = order.order_items.filter(i => !i.is_void && (
    station === 'bar' ? i.menu_item?.tax_type === 'alcohol_vat' : i.menu_item?.tax_type !== 'alcohol_vat'
  ));

  // Determine ticket status locally
  const ticketStatus = stationItems.length === 0 ? 'ready' :
    stationItems.every(i => i.status === 'ready' || i.status === 'served') ? 'ready' :
      stationItems.some(i => i.status === 'preparing') ? 'preparing' : 'pending';

  async function markReady() {
    // Determine if the whole order is ready based on other station's items
    const otherItems = order.order_items.filter(i => !i.is_void && !stationItems.find(si => si.id === i.id));
    const otherSideReady = otherItems.length === 0 || otherItems.every(i => i.status === 'ready' || i.status === 'served');

    const newOrderStatus = otherSideReady ? 'ready' : order.status;

    // Optimistic update
    queryClient.setQueryData<OrderWithItems[]>(['kds-orders'], (old) =>
      old?.map((o) => (o.id === order.id ? {
        ...o,
        status: newOrderStatus,
        order_items: o.order_items.map(i => stationItems.find(si => si.id === i.id) ? { ...i, status: 'ready' } : i)
      } : o))
    );

    if (otherSideReady) {
      await supabase.from('orders').update({ status: 'ready' }).eq('id', order.id);
    }

    const { error } = await supabase
      .from('order_items')
      .update({ status: 'ready' })
      .in('id', stationItems.map(i => i.id));

    if (error) {
      toast.error('Failed to mark ready');
      queryClient.invalidateQueries({ queryKey: ['kds-orders'] });
    } else {
      toast.success(otherSideReady ? `Table ${order.table?.number} fully ready!` : `Table ${order.table?.number} ${station} items ready!`);
    }
  }

  async function startPreparing() {
    queryClient.setQueryData<OrderWithItems[]>(['kds-orders'], (old) =>
      old?.map((o) => (o.id === order.id ? {
        ...o,
        status: o.status === 'pending' ? 'preparing' : o.status,
        order_items: o.order_items.map(i => stationItems.find(si => si.id === i.id) ? { ...i, status: 'preparing' } : i)
      } : o))
    );

    if (order.status === 'pending') {
      await supabase.from('orders').update({ status: 'preparing' }).eq('id', order.id);
    }
    await supabase.from('order_items').update({ status: 'preparing' }).in('id', stationItems.map(i => i.id));
  }

  const isReady = ticketStatus === 'ready';

  return (
    <div
      className={cn(
        'rounded-xl border-2 bg-[#1a1d24] shadow-xl transition-all p-3 sm:p-4',
        isReady ? 'border-emerald-500/50 shadow-emerald-500/10' : 
        isDanger ? 'border-red-500/50 shadow-red-500/10' :
        isWarning ? 'border-amber-500/50 shadow-amber-500/10' :
        'border-white/5'
      )}
    >
      {/* Header: Table Info & Timer */}
      <div className="flex items-center justify-between border-b border-white/5 pb-2 sm:pb-3 mb-2 sm:mb-3">
        <h3 className="text-base sm:text-lg font-black uppercase text-slate-100">
          Table {order.table?.number}
        </h3>
        <div className={cn(
          'flex items-center gap-1 sm:gap-1.5 rounded-md px-1.5 sm:px-2 py-1 text-xs sm:text-sm font-mono font-bold',
          isDanger ? 'bg-red-500/20 text-red-400' :
          isWarning ? 'bg-amber-500/20 text-amber-400' :
          'bg-black/40 text-slate-400'
        )}>
          <Clock className="h-3 w-3 sm:h-3.5 sm:w-3.5" />
          <span>{minutes}:{seconds.toString().padStart(2, '0')}</span>
        </div>
      </div>

      {/* Items List - High Visibility */}
      <div className="space-y-2 sm:space-y-3 mb-3">
        {stationItems.map((item) => (
          <div key={item.id} className="flex items-start gap-2 sm:gap-3">
            <span className="flex h-6 w-6 sm:h-7 sm:w-7 shrink-0 items-center justify-center rounded bg-primary/20 text-xs sm:text-sm font-black text-primary">
              {item.quantity}×
            </span>
            <div className="flex-1 min-w-0">
              <p className="text-sm sm:text-lg font-bold leading-tight text-slate-100 break-words">
                {item.menu_item?.name}
                {item.variant_name && (
                  <span className="ml-1 text-xs sm:text-sm font-normal text-slate-400">({item.variant_name})</span>
                )}
              </p>
              {item.special_instructions && (
                <p className="mt-1 text-xs sm:text-sm font-medium text-rose-400 uppercase italic break-words">
                  !! {item.special_instructions}
                </p>
              )}
            </div>
          </div>
        ))}
      </div>

      {/* Action Footer */}
      <div className="pt-2 border-t border-white/5">
        <div className="flex gap-1.5 sm:gap-2">
          {ticketStatus === 'pending' && (
            <Button 
              size="sm"
              variant="secondary" 
              className="flex-1 font-bold uppercase tracking-wider h-9 sm:h-12 text-xs sm:text-base"
              onClick={startPreparing}
            >
              Start Prep
            </Button>
          )}
          {(ticketStatus === 'pending' || ticketStatus === 'preparing') && (
            <Button 
              size="sm"
              className="flex-1 font-bold uppercase tracking-wider h-9 sm:h-12 text-xs sm:text-base gap-1 sm:gap-2 bg-emerald-600 hover:bg-emerald-700"
              onClick={markReady}
            >
              <Check className="h-3 w-3 sm:h-4 sm:w-4" /> Mark Ready
            </Button>
          )}
          {ticketStatus === 'ready' && (
            <Button 
              size="sm"
              variant="outline"
              className="w-full font-bold uppercase tracking-wider h-9 sm:h-12 text-xs sm:text-base border-emerald-500/50 text-emerald-400"
              disabled
            >
              <Check className="h-3 w-3 sm:h-4 sm:w-4 mr-1 sm:mr-2" /> Ready to Serve
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
