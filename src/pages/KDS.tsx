import { useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import type { OrderWithItems } from '@/types/database';
import { KDSTicket } from '@/components/kds/KDSTicket';
import { useEffect, useMemo } from 'react';
import { useAuth } from '@/hooks/useAuth';
import { Button } from '@/components/ui/button';
import { LogOut, ChefHat, Clock } from 'lucide-react';

export default function KDS() {
  const { signOut } = useAuth();
  const queryClient = useQueryClient();

  const { data: orders = [] } = useQuery({
    queryKey: ['kds-orders'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('orders')
        .select('*, order_items(*, menu_items(*)), tables(*)')
        .in('status', ['pending', 'preparing', 'ready'])
        .order('created_at', { ascending: true });

      if (error) throw error;

      return (data || []).map((o: any) => ({
        ...o,
        table: o.tables,
        order_items: (o.order_items || []).map((oi: any) => ({
          ...oi,
          menu_item: oi.menu_items,
        })),
      })) as OrderWithItems[];
    },
    refetchInterval: 10000,
  });

  useEffect(() => {
    const channel = supabase
      .channel('kds-realtime')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'orders' }, () => {
        queryClient.invalidateQueries({ queryKey: ['kds-orders'] });
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'order_items' }, () => {
        queryClient.invalidateQueries({ queryKey: ['kds-orders'] });
      })
      .subscribe();

    return () => { supabase.removeChannel(channel); };
  }, [queryClient]);

  // Optimized grouping for large datasets
  const groupedOrders = useMemo(() => {
    const kitchenOnly = orders.filter(o => {
      const kitchenItems = o.order_items.filter(i => !i.is_void && i.menu_item?.tax_type !== 'alcohol_vat');
      if (kitchenItems.length === 0) return false;

      const status = kitchenItems.every(i => i.status === 'ready' || i.status === 'served') ? 'ready' :
        kitchenItems.some(i => i.status === 'preparing') ? 'preparing' : 'pending';

      (o as any).ticketStatus = status;
      return true;
    });

    return {
      pending: kitchenOnly.filter((o: any) => o.ticketStatus === 'pending'),
      preparing: kitchenOnly.filter((o: any) => o.ticketStatus === 'preparing'),
      ready: kitchenOnly.filter((o: any) => o.ticketStatus === 'ready'),
    };
  }, [orders]);

  const columns = [
    { title: 'New Orders', items: groupedOrders.pending, color: 'text-blue-400', border: 'border-blue-500/50' },
    { title: 'In Preparation', items: groupedOrders.preparing, color: 'text-amber-400', border: 'border-amber-500/50' },
    { title: 'Ready to Serve', items: groupedOrders.ready, color: 'text-emerald-400', border: 'border-emerald-500/50' },
  ];

  return (
    <div className="flex h-screen flex-col bg-[#0f1115] text-slate-100 overflow-hidden">
      {/* High-Visibility Header */}
      <header className="flex h-20 items-center justify-between border-b border-white/10 px-8 bg-[#161920]">
        <div className="flex items-center gap-4">
          <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-primary shadow-lg shadow-primary/20">
            <ChefHat className="h-7 w-7 text-primary-foreground" />
          </div>
          <div>
            <h1 className="text-2xl font-black uppercase tracking-tight">Kitchen Dashboard</h1>
            <div className="flex items-center gap-3 text-sm text-slate-400">
              <span className="flex items-center gap-1"><Clock className="h-3 w-3" /> Real-time active</span>
              <span className="h-1 w-1 rounded-full bg-slate-600" />
              <span>{orders.length} Total Tickets</span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-4">
          <div className="hidden lg:flex flex-col items-end mr-4">
            <span className="text-xs font-medium text-slate-500 uppercase tracking-widest">Station</span>
            <span className="text-sm font-bold text-primary">MAIN KITCHEN</span>
          </div>
          <Button
            variant="destructive"
            size="lg"
            className="font-bold hover:scale-105 transition-transform"
            onClick={signOut}
          >
            <LogOut className="mr-2 h-5 w-5" /> Sign Out
          </Button>
        </div>
      </header>

      {/* Main KDS Grid */}
      <main className="grid grid-cols-1 md:grid-cols-3 gap-0 flex-1 overflow-hidden p-4 lg:p-6 bg-[#0f1115]">
        {columns.map((col) => (
          <div
            key={col.title}
            className={`flex flex-col px-3 border-r last:border-r-0 border-white/5`}
          >
            {/* Column Header */}
            <div className="mb-6 flex items-center justify-between bg-[#1a1d24] p-4 rounded-t-xl border-b-2 border-white/5">
              <h2 className={`text-xl font-black uppercase tracking-wide ${col.color}`}>
                {col.title}
              </h2>
              <span className="flex h-8 min-w-[32px] items-center justify-center rounded-lg bg-white/10 px-2 text-lg font-bold">
                {col.items.length}
              </span>
            </div>

            {/* Scrollable Ticket Area */}
            <div className="flex-1 space-y-4 overflow-y-auto pr-2 custom-scrollbar pb-10">
              {col.items.map((order) => (
                <div key={order.id} className="transition-all duration-200 hover:translate-y-[-2px]">
                  <KDSTicket order={order} station="kitchen" />
                </div>
              ))}

              {col.items.length === 0 && (
                <div className="flex flex-col items-center justify-center rounded-2xl border-2 border-dashed border-white/5 py-24 opacity-30">
                  <p className="text-lg font-medium italic">Station Clear</p>
                </div>
              )}
            </div>
          </div>
        ))}
      </main>

      <style>{`
        .custom-scrollbar::-webkit-scrollbar {
          width: 6px;
        }
        .custom-scrollbar::-webkit-scrollbar-track {
          background: transparent;
        }
        .custom-scrollbar::-webkit-scrollbar-thumb {
          background: rgba(255, 255, 255, 0.1);
          border-radius: 10px;
        }
        .custom-scrollbar::-webkit-scrollbar-thumb:hover {
          background: rgba(255, 255, 255, 0.2);
        }
      `}</style>
    </div>
  );
}