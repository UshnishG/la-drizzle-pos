import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import type { MenuItem } from '@/types/database';
import { useCartStore } from '@/stores/cartStore';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';

export function MenuGrid() {
  const { data: items = [] } = useQuery({
    queryKey: ['menu-items'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('menu_items')
        .select('*')
        .eq('is_available', true)
        .order('category')
        .order('name');
      if (error) throw error;
      return data as MenuItem[];
    },
  });

  const addItem = useCartStore((s) => s.addItem);
  const selectedTableId = useCartStore((s) => s.selectedTableId);

  const categories = [...new Set(items.map((i) => i.category))];

  function handleAddItem(item: MenuItem) {
    if (!selectedTableId) {
      toast.error('Select a table first');
      return;
    }
    addItem(item);
    toast.success(`Added ${item.name}`);
  }

  return (
    <div className="flex-1 overflow-auto">
      <h2 className="mb-3 font-display text-lg font-semibold sticky top-0 bg-background py-2 z-10">Menu</h2>
      {categories.map((cat) => (
        <div key={cat} className="mb-4">
          <h3 className="sticky top-10 z-10 bg-background py-1 text-xs font-bold uppercase tracking-widest text-muted-foreground">
            {cat}
          </h3>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {items
              .filter((i) => i.category === cat)
              .map((item) => (
                <button
                  key={item.id}
                  onClick={() => handleAddItem(item)}
                  className={cn(
                    'touch-target pos-surface flex flex-col items-start p-3 text-left transition-all active:scale-95 hover:border-primary/50'
                  )}
                >
                  <span className="text-sm font-semibold text-card-foreground">{item.name}</span>
                  <span className="mt-1 text-sm font-bold text-primary">${item.price.toFixed(2)}</span>
                </button>
              ))}
          </div>
        </div>
      ))}
    </div>
  );
}
