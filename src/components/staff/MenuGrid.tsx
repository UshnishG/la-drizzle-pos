import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import type { MenuItem } from '@/types/database';
import { useCartStore } from '@/stores/cartStore';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import { Search, X, Wine } from 'lucide-react';

export function MenuGrid() {
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedAlcohol, setSelectedAlcohol] = useState<MenuItem | null>(null);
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

  const filteredItems = items.filter(i =>
    i.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
    i.category.toLowerCase().includes(searchQuery.toLowerCase())
  );

  const categories = [...new Set(filteredItems.map((i) => i.category))];

  function handleAddItem(item: MenuItem) {
    if (!selectedTableId) {
      toast.error('Select a table first');
      return;
    }
    if (item.tax_type === 'alcohol_vat') {
      setSelectedAlcohol(item);
      return;
    }
    addItem(item);
    toast.success(`Added ${item.name}`, { duration: 1000 });
  }

  function handleAddVariant(variantName: string, price: number) {
    if (!selectedAlcohol) return;
    addItem(selectedAlcohol, {
      id: 'custom',
      menu_item_id: selectedAlcohol.id,
      variant_name: variantName,
      price: price,
      created_at: new Date().toISOString()
    });
    toast.success(`Added ${selectedAlcohol.name} (${variantName})`, { duration: 1000 });
    setSelectedAlcohol(null);
  }

  return (
    <div className="min-w-0 relative">
      <div className="sticky top-0 bg-background pt-2 pb-4 z-20 px-1 border-b mb-4">
        <h2 className="mb-3 font-display text-lg font-semibold">Menu</h2>
        <div className="relative">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <input
            type="text"
            placeholder="Search menu items or categories..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full pl-9 pr-4 py-2 rounded-xl border bg-surface-dark-foreground/5 text-sm outline-none focus:border-primary focus:ring-1 focus:ring-primary transition-all"
          />
          {searchQuery && (
            <button
              onClick={() => setSearchQuery('')}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>

      {categories.length === 0 && (
        <div className="p-8 text-center text-muted-foreground">
          No items match your search.
        </div>
      )}

      {categories.map((cat) => (
        <div key={cat} className="mb-4">
          <h3 className="sticky top-[108px] z-10 bg-background/95 backdrop-blur py-1 text-xs font-bold uppercase tracking-widest text-muted-foreground shadow-sm">
            {cat}
          </h3>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {filteredItems
              .filter((i) => i.category === cat)
              .map((item) => (
                <button
                  key={item.id}
                  onClick={() => handleAddItem(item)}
                  className={cn(
                    'touch-target pos-surface flex flex-col items-start p-3 text-left transition-all active:scale-95 hover:border-primary/50 relative overflow-hidden'
                  )}
                >
                  <span className="text-sm font-semibold text-card-foreground z-10">{item.name}</span>
                  <span className="mt-1 text-sm font-bold text-primary z-10">₹{item.price.toFixed(2)}</span>
                  {item.tax_type === 'alcohol_vat' && (
                    <Wine className="absolute -bottom-2 -right-2 h-12 w-12 text-primary/5 z-0" />
                  )}
                </button>
              ))}
          </div>
        </div>
      ))}

      {selectedAlcohol && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 animate-in fade-in">
          <div className="bg-background w-full max-w-sm rounded-2xl shadow-xl overflow-hidden animate-in slide-in-from-bottom-4">
            <div className="p-5 border-b flex items-start justify-between">
              <div>
                <h3 className="font-display font-bold text-xl">{selectedAlcohol.name}</h3>
                <p className="text-muted-foreground text-sm">Select Measure</p>
              </div>
              <button onClick={() => setSelectedAlcohol(null)} className="h-8 w-8 flex items-center justify-center rounded-full hover:bg-muted">
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="p-5 grid gap-3">
              {(() => {
                let prices = { '30ml': selectedAlcohol.price * 1, '60ml': selectedAlcohol.price * 2, '90ml': selectedAlcohol.price * 3, 'Bottle': selectedAlcohol.price * 25 };
                if (selectedAlcohol.description) {
                  try {
                    const parsed = JSON.parse(selectedAlcohol.description);
                    if (parsed['30ml']) prices['30ml'] = parsed['30ml'];
                    if (parsed['60ml']) prices['60ml'] = parsed['60ml'];
                    if (parsed['90ml']) prices['90ml'] = parsed['90ml'];
                    if (parsed['Bottle']) prices['Bottle'] = parsed['Bottle'];
                  } catch (e) { }
                }

                return (
                  <>
                    <button onClick={() => handleAddVariant('30ml', prices['30ml'])} className="flex items-center justify-between p-4 rounded-xl border hover:border-primary hover:bg-primary/5 transition-all text-left">
                      <span className="font-bold">30ml (Small Peg)</span>
                      <span className="font-bold text-primary">₹{prices['30ml'].toFixed(2)}</span>
                    </button>
                    <button onClick={() => handleAddVariant('60ml', prices['60ml'])} className="flex items-center justify-between p-4 rounded-xl border hover:border-primary hover:bg-primary/5 transition-all text-left">
                      <span className="font-bold">60ml (Large Peg)</span>
                      <span className="font-bold text-primary">₹{prices['60ml'].toFixed(2)}</span>
                    </button>
                    <button onClick={() => handleAddVariant('90ml', prices['90ml'])} className="flex items-center justify-between p-4 rounded-xl border hover:border-primary hover:bg-primary/5 transition-all text-left">
                      <span className="font-bold">90ml (Patiala)</span>
                      <span className="font-bold text-primary">₹{prices['90ml'].toFixed(2)}</span>
                    </button>
                    <button onClick={() => handleAddVariant('Bottle', prices['Bottle'])} className="flex items-center justify-between p-4 rounded-xl border hover:border-primary hover:bg-primary/5 transition-all text-left">
                      <span className="font-bold">Full Bottle (750ml)</span>
                      <span className="font-bold text-primary">₹{prices['Bottle'].toFixed(2)}</span>
                    </button>
                  </>
                );
              })()}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
