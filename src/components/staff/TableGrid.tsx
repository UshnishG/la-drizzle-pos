import { useMemo, useState } from 'react';
import type { OrderWithItems, RestaurantTable, TableSection } from '@/types/database';
import { useCartStore } from '@/stores/cartStore';
import { cn } from '@/lib/utils';
import { ChevronDown, ChevronUp, Users } from 'lucide-react';
import { formatINR } from '@/lib/posApi';

interface TableGridProps {
  tables: RestaurantTable[];
  sections: TableSection[];
  activeOrders: OrderWithItems[];
}

export function TableGrid({ tables, sections, activeOrders }: TableGridProps) {
  const [expanded, setExpanded] = useState(true);
  const [sectionFilter, setSectionFilter] = useState<string>('all');
  const selectedTableId = useCartStore((s) => s.selectedTableId);
  const setSelectedTable = useCartStore((s) => s.setSelectedTable);

  const tableTotals = useMemo(() => {
    const map = new Map<string, { total: number; status: string; rounds: number }>();
    for (const o of activeOrders) {
      if (!o.table_id) continue;
      const cur = map.get(o.table_id) ?? { total: 0, status: 'occupied', rounds: 0 };
      cur.total += Number(o.total || 0);
      cur.rounds += 1;
      if (o.status === 'ready') cur.status = 'ready';
      else if (o.status === 'preparing' && cur.status !== 'ready') cur.status = 'preparing';
      else if (o.status === 'served' && cur.status === 'occupied') cur.status = 'bill_pending';
      map.set(o.table_id, cur);
    }
    return map;
  }, [activeOrders]);

  const visibleTables = useMemo(
    () => (sectionFilter === 'all' ? tables : tables.filter((t) => t.section_id === sectionFilter)),
    [tables, sectionFilter]
  );

  const selectedTable = tables.find((t) => t.id === selectedTableId);

  const getVisualState = (t: RestaurantTable) => {
    const info = tableTotals.get(t.id);
    if (info) return info.status;
    return t.status;
  };

  const stateClass: Record<string, string> = {
    available: 'border-emerald-600/35 bg-emerald-50/60 text-emerald-900 hover:border-emerald-600',
    occupied: 'border-amber-500/50 bg-amber-50/80 text-amber-950 hover:border-amber-600',
    preparing: 'border-orange-500/55 bg-orange-50 text-orange-950 hover:border-orange-600',
    ready: 'border-emerald-600 bg-emerald-100/90 text-emerald-950 ring-1 ring-emerald-500/30',
    bill_pending: 'border-sky-500/60 bg-sky-50 text-sky-950 hover:border-sky-600',
    reserved: 'border-slate-400/50 bg-slate-100/80 text-slate-700',
  };

  const stateLabel: Record<string, string> = {
    available: 'Free',
    occupied: 'Seated',
    preparing: 'Prep',
    ready: 'Ready',
    bill_pending: 'Bill',
    reserved: 'Resvd',
  };

  return (
    <div className="shrink-0">
      <button
        type="button"
        onClick={() => setExpanded((e) => !e)}
        className="lg:hidden w-full flex items-center justify-between mb-2 py-2.5 px-3.5 rounded-xl border bg-card hover:bg-muted/40 transition-colors"
      >
        <div className="flex items-center gap-2 min-w-0">
          <span className="font-display text-sm font-semibold">Tables</span>
          {selectedTable ? (
            <span className="rounded-full bg-primary/10 px-2.5 py-0.5 text-xs font-semibold text-primary truncate">
              {selectedTable.label || `Table ${selectedTable.number}`}
            </span>
          ) : (
            <span className="text-xs text-muted-foreground">Tap to select</span>
          )}
        </div>
        {expanded ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
      </button>

      <div className={cn('space-y-2', expanded ? 'block' : 'hidden lg:block')}>
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-1.5 overflow-x-auto custom-scrollbar pb-0.5">
            <button
              type="button"
              onClick={() => setSectionFilter('all')}
              className={cn(
                'rounded-full px-3 py-1 text-xs font-semibold transition-colors whitespace-nowrap',
                sectionFilter === 'all'
                  ? 'bg-primary text-primary-foreground'
                  : 'bg-secondary text-secondary-foreground hover:bg-secondary/80'
              )}
            >
              All ({tables.length})
            </button>
            {sections.map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => setSectionFilter(s.id)}
                className={cn(
                  'rounded-full px-3 py-1 text-xs font-semibold transition-colors whitespace-nowrap',
                  sectionFilter === s.id
                    ? 'bg-primary text-primary-foreground'
                    : 'bg-secondary text-secondary-foreground hover:bg-secondary/80'
                )}
              >
                {s.name}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-4 sm:grid-cols-6 lg:grid-cols-6 xl:grid-cols-8 gap-2 max-h-[168px] overflow-y-auto custom-scrollbar pr-1">
          {visibleTables.map((table) => {
            const state = getVisualState(table);
            const info = tableTotals.get(table.id);
            const selected = selectedTableId === table.id;
            return (
              <button
                key={table.id}
                type="button"
                onClick={() => {
                  setSelectedTable(table.id);
                  setExpanded(false);
                }}
                className={cn(
                  'flex flex-col items-center justify-center rounded-xl border-2 p-2 text-center transition-all active:scale-95 min-h-[64px]',
                  stateClass[state] || stateClass.available,
                  selected && 'ring-2 ring-primary ring-offset-2 ring-offset-background border-primary'
                )}
              >
                <span className="font-mono-num text-base font-bold leading-none">
                  {table.label || `T${table.number}`}
                </span>
                <span className="mt-1 text-[10px] font-semibold uppercase tracking-wide opacity-80">
                  {info ? formatINR(info.total).replace('.00', '') : stateLabel[state]}
                </span>
                {!info && (
                  <span className="mt-0.5 inline-flex items-center gap-0.5 text-[9px] opacity-60">
                    <Users className="h-2.5 w-2.5" /> {table.capacity}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
