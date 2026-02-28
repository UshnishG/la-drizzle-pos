import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import type { RestaurantTable } from '@/types/database';
import { useCartStore } from '@/stores/cartStore';
import { cn } from '@/lib/utils';
import { useEffect, useState } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';

export function TableGrid() {
  const [expanded, setExpanded] = useState(true);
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

  const selectedTable = tables.find((t) => t.id === selectedTableId);

  function handleSelectTable(tableId: string) {
    setSelectedTable(tableId);
    setExpanded(false); // Collapse on mobile after selection
  }

  useEffect(() => {
    const channel = supabase
      .channel('tables-realtime')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'tables' }, () => {
        refetch();
      })
      .subscribe();
    return () => { supabase.removeChannel(channel); };
  }, [refetch]);

  // On mobile: start collapsed when table already selected (e.g. from persisted session)
  useEffect(() => {
    if (selectedTableId) setExpanded(false);
  }, [selectedTableId]);

  const statusStyles: Record<string, string> = {
    available: 'bg-kds-success/15 border-kds-success text-kds-success',
    occupied: 'bg-table-occupied/15 border-table-occupied text-table-occupied',
    reserved: 'bg-muted border-table-reserved text-table-reserved',
  };

  return (
    <div className="shrink-0">
      {/* Mobile: collapsible — when table selected, show compact bar; tap to expand */}
      <button
        onClick={() => setExpanded(!expanded)}
        className="lg:hidden w-full flex items-center justify-between mb-2 py-2 px-3 rounded-lg border bg-muted/30 hover:bg-muted/50 transition-colors"
      >
        <div className="flex items-center gap-2">
          <h2 className="font-display text-sm font-semibold">Tables</h2>
          {selectedTable ? (
            <span className={cn(
              'rounded-full px-2 py-0.5 text-xs font-bold',
              statusStyles[selectedTable.status]
            )}>
              Table {selectedTable.number}
            </span>
          ) : (
            <span className="text-xs text-muted-foreground">Tap to select</span>
          )}
        </div>
        {expanded ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
      </button>

      {/* Tables grid: mobile = collapsible, desktop = always visible */}
      <h2 className="mb-2 sm:mb-3 font-display text-lg font-semibold hidden lg:block">Tables</h2>
      <div className={cn(
        'grid gap-1.5 sm:gap-2 grid-cols-5 sm:grid-cols-4',
        expanded ? 'grid' : 'hidden lg:grid'
      )}>
        {tables.map((table) => (
          <button
            key={table.id}
            onClick={() => handleSelectTable(table.id)}
            className={cn(
              'touch-target flex flex-col items-center justify-center rounded-lg sm:rounded-xl border-2 p-2 sm:p-3 text-center transition-all active:scale-95',
              statusStyles[table.status],
              selectedTableId === table.id && 'ring-2 ring-primary ring-offset-2 ring-offset-background'
            )}
          >
            <span className="text-base sm:text-xl font-bold">{table.number}</span>
            <span className="text-[9px] sm:text-[10px] uppercase tracking-wider opacity-80 hidden sm:inline">{table.status}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
