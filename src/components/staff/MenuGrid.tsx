import { useMemo, useState } from 'react';
import type { MenuAddon, MenuItem, MenuItemVariant } from '@/types/database';
import { useCartStore } from '@/stores/cartStore';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import { ChefHat, Plus, Search, Wine, X } from 'lucide-react';
import { DietaryDot } from '@/components/LaDrizzleBrand';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Checkbox } from '@/components/ui/checkbox';
import { formatINR } from '@/lib/posApi';

interface MenuGridProps {
  items: MenuItem[];
}

export function MenuGrid({ items }: MenuGridProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('ALL');
  const [stationFilter, setStationFilter] = useState<'all' | 'kitchen' | 'bar'>('all');
  const [modalItem, setModalItem] = useState<MenuItem | null>(null);
  const [selectedVariant, setSelectedVariant] = useState<MenuItemVariant | undefined>(undefined);
  const [selectedAddons, setSelectedAddons] = useState<MenuAddon[]>([]);
  const [itemNote, setItemNote] = useState('');

  const addItem = useCartStore((s) => s.addItem);
  const selectedTableId = useCartStore((s) => s.selectedTableId);
  const orderType = useCartStore((s) => s.orderType);

  const categories = useMemo(() => {
    const set = new Set<string>();
    items.forEach((i) => {
      if (stationFilter === 'all' || i.station === stationFilter) {
        set.add(i.category);
      }
    });
    return Array.from(set);
  }, [items, stationFilter]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return items.filter((i) => {
      if (!i.is_available) return false;
      if (stationFilter !== 'all' && i.station !== stationFilter) return false;
      if (selectedCategory !== 'ALL' && i.category !== selectedCategory) return false;
      if (!q) return true;
      return (
        i.name.toLowerCase().includes(q) ||
        i.category.toLowerCase().includes(q) ||
        (i.description || '').toLowerCase().includes(q)
      );
    });
  }, [items, searchQuery, selectedCategory, stationFilter]);

  function openItem(item: MenuItem) {
    if (orderType === 'dine_in' && !selectedTableId) {
      toast.error('Select a table first (or switch to Takeaway / Delivery)');
      return;
    }

    const dbVariants = (item.menu_item_variants || []).filter((v) => v.is_available !== false);
    const dbAddons = (item.menu_addons || []).filter((a) => a.is_available !== false);

    if (dbVariants.length > 0 || dbAddons.length > 0) {
      setModalItem(item);
      setSelectedVariant(dbVariants[0]);
      setSelectedAddons([]);
      setItemNote('');
      return;
    }

    addItem(item);
    toast.success(`Added ${item.name}`, { duration: 900 });
  }

  function confirmModalAdd() {
    if (!modalItem) return;
    addItem(modalItem, selectedVariant, selectedAddons, itemNote.trim());
    toast.success(`Added ${modalItem.name}${selectedVariant ? ` (${selectedVariant.variant_name})` : ''}`, { duration: 900 });
    setModalItem(null);
  }

  return (
    <div className="min-w-0 space-y-3">
      {/* Sticky Search & Filters */}
      <div className="sticky top-0 z-20 -mx-1 bg-background/95 px-1 pt-1 pb-3 backdrop-blur-sm border-b space-y-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex-1 min-w-[180px]">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
            <input
              type="text"
              placeholder="Search dishes, drinks, categories…"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full h-10 pl-9 pr-9 rounded-xl border bg-card text-sm outline-none focus:border-primary focus:ring-2 focus:ring-primary/15 transition-all"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground p-1"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
          <div className="flex rounded-xl border bg-card p-1 gap-1">
            {(['all', 'kitchen', 'bar'] as const).map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => {
                  setStationFilter(s);
                  setSelectedCategory('ALL');
                }}
                className={cn(
                  'inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors',
                  stationFilter === s ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground'
                )}
              >
                {s === 'kitchen' && <ChefHat className="h-3 w-3" />}
                {s === 'bar' && <Wine className="h-3 w-3" />}
                {s === 'all' ? 'All' : s === 'kitchen' ? 'Food' : 'Bar'}
              </button>
            ))}
          </div>
        </div>

        <div className="flex gap-1.5 overflow-x-auto custom-scrollbar pb-0.5">
          <button
            type="button"
            onClick={() => setSelectedCategory('ALL')}
            className={cn(
              'shrink-0 rounded-full px-3 py-1 text-xs font-semibold border transition-colors',
              selectedCategory === 'ALL'
                ? 'border-primary bg-primary text-primary-foreground'
                : 'border-border bg-card text-muted-foreground hover:text-foreground'
            )}
          >
            All Categories
          </button>
          {categories.map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => setSelectedCategory(cat)}
              className={cn(
                'shrink-0 rounded-full px-3 py-1 text-xs font-semibold border transition-colors whitespace-nowrap',
                selectedCategory === cat
                  ? 'border-primary bg-primary text-primary-foreground'
                  : 'border-border bg-card text-muted-foreground hover:text-foreground'
              )}
            >
              {cat}
            </button>
          ))}
        </div>
      </div>

      {filteredItems.length === 0 ? (
        <div className="rounded-xl border border-dashed bg-card p-10 text-center text-sm text-muted-foreground">
          {items.length === 0
            ? 'No menu items configured yet. Ask Admin to add items or import menu in Admin → Menu & Taxes.'
            : 'No available items match your filter.'}
        </div>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 gap-2.5">
          {filteredItems.map((item) => {
            const isBar = item.station === 'bar' || item.is_alcohol;
            const variants = (item.menu_item_variants || []).filter((v) => v.is_available !== false);
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => openItem(item)}
                className={cn(
                  'group relative flex flex-col justify-between rounded-xl border bg-card p-3 text-left transition-all hover:border-primary/60 hover:shadow-md active:scale-[0.98] min-h-[100px]'
                )}
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <DietaryDot type={item.dietary_type} />
                      <span className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground truncate">
                        {item.category}
                      </span>
                    </div>
                    {isBar ? (
                      <span className="shrink-0 rounded bg-amber-500/15 px-1.5 py-0.5 text-[9px] font-bold uppercase text-amber-800">
                        BOT
                      </span>
                    ) : (
                      <span className="shrink-0 rounded bg-emerald-600/10 px-1.5 py-0.5 text-[9px] font-bold uppercase text-emerald-800">
                        KOT
                      </span>
                    )}
                  </div>
                  <div className="mt-2 text-sm font-semibold leading-snug text-foreground line-clamp-2">
                    {item.name}
                  </div>
                </div>
                <div className="mt-3 flex items-center justify-between gap-2">
                  <div>
                    <span className="font-mono-num text-sm font-bold text-primary">
                      {formatINR(item.price)}
                    </span>
                    {variants.length > 0 && (
                      <span className="ml-1 text-[10px] text-muted-foreground">+{variants.length} sizes</span>
                    )}
                  </div>
                  <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-primary/10 text-primary group-hover:bg-primary group-hover:text-primary-foreground transition-colors">
                    <Plus className="h-3.5 w-3.5" />
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      )}

      {/* Variants, Add-ons & Note Modal */}
      {modalItem && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl bg-card border shadow-2xl overflow-hidden">
            <div className="flex items-start justify-between border-b p-5">
              <div>
                <h3 className="font-display text-xl font-semibold">{modalItem.name}</h3>
                <p className="text-xs text-muted-foreground mt-0.5">{modalItem.category}</p>
              </div>
              <button
                type="button"
                onClick={() => setModalItem(null)}
                className="rounded-full p-1.5 hover:bg-muted"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="max-h-[65vh] overflow-y-auto p-5 space-y-5">
              {(modalItem.menu_item_variants || []).filter((v) => v.is_available !== false).length > 0 && (
                <div className="space-y-2">
                  <div className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                    Choose Size / Measure
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    {(modalItem.menu_item_variants || [])
                      .filter((v) => v.is_available !== false)
                      .map((v) => (
                        <button
                          key={v.id}
                          type="button"
                          onClick={() => setSelectedVariant(v)}
                          className={cn(
                            'flex items-center justify-between rounded-xl border-2 px-3 py-2.5 text-left text-xs transition-all',
                            selectedVariant?.id === v.id
                              ? 'border-primary bg-primary/5'
                              : 'border-border hover:border-primary/40'
                          )}
                        >
                          <span className="font-semibold">{v.variant_name}</span>
                          <span className="font-mono-num font-bold text-primary">{formatINR(v.price)}</span>
                        </button>
                      ))}
                  </div>
                </div>
              )}

              {(modalItem.menu_addons || []).filter((a) => a.is_available !== false).length > 0 && (
                <div className="space-y-2">
                  <div className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                    Add-ons
                  </div>
                  <div className="space-y-1.5">
                    {(modalItem.menu_addons || [])
                      .filter((a) => a.is_available !== false)
                      .map((a) => {
                        const checked = selectedAddons.some((x) => x.id === a.id);
                        return (
                          <label
                            key={a.id}
                            className="flex items-center justify-between rounded-xl border px-3 py-2.5 cursor-pointer hover:bg-muted/40"
                          >
                            <div className="flex items-center gap-2.5">
                              <Checkbox
                                checked={checked}
                                onCheckedChange={(c) =>
                                  setSelectedAddons((prev) =>
                                    c ? [...prev, a] : prev.filter((x) => x.id !== a.id)
                                  )
                                }
                              />
                              <span className="text-sm font-medium">{a.name}</span>
                            </div>
                            <span className="font-mono-num text-xs font-semibold text-primary">
                              +{formatINR(a.price)}
                            </span>
                          </label>
                        );
                      })}
                  </div>
                </div>
              )}

              <div className="space-y-1.5">
                <div className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                  Preparation Note
                </div>
                <Input
                  value={itemNote}
                  onChange={(e) => setItemNote(e.target.value)}
                  placeholder="e.g. Less spicy, extra ice, no onion"
                />
              </div>
            </div>
            <div className="border-t bg-muted/30 p-4 flex gap-2">
              <Button variant="outline" className="flex-1" onClick={() => setModalItem(null)}>
                Cancel
              </Button>
              <Button className="flex-1 font-semibold" onClick={confirmModalAdd}>
                Add ·{' '}
                {formatINR(
                  Number(selectedVariant?.price ?? modalItem.price) +
                    selectedAddons.reduce((s, a) => s + Number(a.price), 0)
                )}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
