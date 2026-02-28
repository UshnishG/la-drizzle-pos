import { useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import type { OrderWithItems } from '@/types/database';
import { KDSTicket } from '@/components/kds/KDSTicket';
import { useEffect } from 'react';
import { useAuth } from '@/hooks/useAuth';
import { Button } from '@/components/ui/button';
import { LogOut, ChefHat } from 'lucide-react';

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

  const pending = orders.filter((o) => o.status === 'pending');
  const preparing = orders.filter((o) => o.status === 'preparing');
  const ready = orders.filter((o) => o.status === 'ready');

  const columns = [
    { title: 'New Orders', items: pending, color: 'text-primary' },
    { title: 'Preparing', items: preparing, color: 'text-kds-warning' },
    { title: 'Ready', items: ready, color: 'text-kds-success' },
  ];

  return (
    <div className="flex h-screen flex-col bg-surface-dark">
      <header className="flex items-center justify-between border-b border-border/30 px-6 py-3">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary">
            <ChefHat className="h-5 w-5 text-primary-foreground" />
          </div>
          <div>
            <h1 className="font-display text-xl font-bold text-surface-dark-foreground">Kitchen Display</h1>
            <p className="text-xs text-muted-foreground">{orders.length} active orders</p>
          </div>
        </div>
        <Button variant="ghost" size="sm" className="text-surface-dark-foreground" onClick={signOut}>
          <LogOut className="mr-1 h-4 w-4" /> Sign Out
        </Button>
      </header>

      <div className="flex flex-1 gap-4 overflow-auto p-4">
        {columns.map((col) => (
          <div key={col.title} className="flex min-w-[300px] flex-1 flex-col">
            <div className="mb-3 flex items-center gap-2">
              <h2 className={`font-display text-lg font-bold ${col.color}`}>{col.title}</h2>
              <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-bold text-muted-foreground">
                {col.items.length}
              </span>
            </div>
            <div className="flex-1 space-y-3 overflow-auto">
              {col.items.map((order) => (
                <KDSTicket key={order.id} order={order} />
              ))}
              {col.items.length === 0 && (
                <div className="flex items-center justify-center rounded-xl border-2 border-dashed border-border/30 py-12">
                  <p className="text-sm text-muted-foreground">No orders</p>
                </div>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
