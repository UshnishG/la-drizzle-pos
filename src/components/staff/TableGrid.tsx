import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import type { RestaurantTable } from '@/types/database';
import { useCartStore } from '@/stores/cartStore';
import { cn } from '@/lib/utils';
import { useEffect } from 'react';

export function TableGrid() {
  const { data: tables = [], refetch } = useQuery({
    queryKey: ['tables'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('tables')
        .select('*')
        .order('number');
      if (error) throw error;
      return data as RestaurantTable[];
    },
  });

  const selectedTableId = useCartStore((s) => s.selectedTableId);
  const setSelectedTable = useCartStore((s) => s.setSelectedTable);

  useEffect(() => {
    const channel = supabase
      .channel('tables-realtime')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'tables' }, () => {
        refetch();
      })
      .subscribe();
    return () => { supabase.removeChannel(channel); };
  }, [refetch]);

  const statusStyles: Record<string, string> = {
    available: 'bg-kds-success/15 border-kds-success text-kds-success',
    occupied: 'bg-table-occupied/15 border-table-occupied text-table-occupied',
    reserved: 'bg-muted border-table-reserved text-table-reserved',
  };

  return (
    <div>
      <h2 className="mb-3 font-display text-lg font-semibold">Tables</h2>
      <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
        {tables.map((table) => (
          <button
            key={table.id}
            onClick={() => setSelectedTable(table.id)}
            className={cn(
              'touch-target flex flex-col items-center justify-center rounded-xl border-2 p-3 text-center transition-all active:scale-95',
              statusStyles[table.status],
              selectedTableId === table.id && 'ring-2 ring-primary ring-offset-2 ring-offset-background'
            )}
          >
            <span className="text-xl font-bold">{table.number}</span>
            <span className="text-[10px] uppercase tracking-wider opacity-80">{table.status}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
