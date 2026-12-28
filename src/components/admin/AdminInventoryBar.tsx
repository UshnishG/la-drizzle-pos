import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { createIdempotencyKey, formatINR } from '@/lib/posApi';
import type { InventoryItem, LiquorBottle, MenuItem, Supplier } from '@/types/database';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { toast } from 'sonner';
import { format } from 'date-fns';
import { ClipboardCheck, Droplets, PackageCheck, Plus, Wine } from 'lucide-react';
import { cn } from '@/lib/utils';

export function AdminInventoryBar() {
  const queryClient = useQueryClient();

  // New inventory item
  const [sku, setSku] = useState('');
  const [name, setName] = useState('');
  const [unit, setUnit] = useState<'ml' | 'g' | 'each'>('ml');
  const [isAlcohol, setIsAlcohol] = useState(true);
  const [reorder, setReorder] = useState('150');

  // Stock movement
  const [movItemId, setMovItemId] = useState('');
  const [movType, setMovType] = useState<'opening' | 'purchase' | 'waste' | 'spill' | 'adjustment'>('opening');
  const [movQty, setMovQty] = useState('');
  const [movNote, setMovNote] = useState('');

  // Stock count
  const [cntItemId, setCntItemId] = useState('');
  const [cntQty, setCntQty] = useState('');
  const [cntNote, setCntNote] = useState('');

  // Open bottle
  const [bottleItemId, setBottleItemId] = useState('');
  const [bottleVol, setBottleVol] = useState('750');

  // Recipe link
  const [recMenuId, setRecMenuId] = useState('');
  const [recInvId, setRecInvId] = useState('');
  const [recQty, setRecQty] = useState('');

  // Supplier & PO
  const [supName, setSupName] = useState('');
  const [supPhone, setSupPhone] = useState('');
  const [poSupplierId, setPoSupplierId] = useState('');
  const [poRef, setPoRef] = useState('');
  const [poInvId, setPoInvId] = useState('');
  const [poQty, setPoQty] = useState('');
  const [poUnitCost, setPoUnitCost] = useState('');
  const [poExpiry, setPoExpiry] = useState('');

  const { data: stock = [] } = useQuery<InventoryItem[]>({
    queryKey: ['admin-inventory-on-hand'],
    queryFn: async () => {
      const [itemsRes, handRes] = await Promise.all([
        supabase.from('inventory_items').select('*').order('name'),
        supabase.from('inventory_on_hand').select('*'),
      ]);
      if (itemsRes.error) throw itemsRes.error;
      const handMap = new Map((handRes.data ?? []).map((h: { id: string; on_hand: number; low_stock: boolean }) => [h.id, h]));
      return (itemsRes.data ?? []).map((i: InventoryItem) => {
        const h = handMap.get(i.id);
        return { ...i, on_hand: Number(h?.on_hand ?? 0), low_stock: Boolean(h?.low_stock) };
      });
    },
  });

  const { data: movements = [] } = useQuery({
    queryKey: ['admin-stock-movements'],
    queryFn: async () => {
      const { data } = await supabase
        .from('stock_movements')
        .select('*, inventory_items(name, base_unit)')
        .order('created_at', { ascending: false })
        .limit(50);
      return data ?? [];
    },
  });

  const { data: bottles = [] } = useQuery<LiquorBottle[]>({
    queryKey: ['admin-liquor-bottles'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('liquor_bottles')
        .select('*, inventory_items(name, sku), liquor_pours(id, volume_ml, created_at)')
        .order('opened_at', { ascending: false });
      if (error) throw error;
      return (data ?? []) as LiquorBottle[];
    },
  });

  const { data: menuItems = [] } = useQuery<MenuItem[]>({
    queryKey: ['admin-menu-for-recipes'],
    queryFn: async () => {
      const { data } = await supabase.from('menu_items').select('id, name, category').is('archived_at', null).order('name');
      return (data ?? []) as MenuItem[];
    },
  });

  const { data: recipes = [] } = useQuery({
    queryKey: ['admin-recipes'],
    queryFn: async () => {
      const { data } = await supabase
        .from('recipe_components')
        .select('*, menu_items(name), inventory_items(name, base_unit)')
        .order('id');
      return data ?? [];
    },
  });

  const { data: suppliers = [] } = useQuery<Supplier[]>({
    queryKey: ['admin-suppliers'],
    queryFn: async () => {
      const { data, error } = await supabase.from('suppliers').select('*').order('name');
      if (error) throw error;
      return (data ?? []) as Supplier[];
    },
  });

  const { data: purchaseOrders = [] } = useQuery({
    queryKey: ['admin-pos'],
    queryFn: async () => {
      const { data } = await supabase
        .from('purchase_orders')
        .select('*, suppliers(name), purchase_items(*, inventory_items(name, base_unit))')
        .order('ordered_at', { ascending: false })
        .limit(30);
      return data ?? [];
    },
  });

  async function addItem(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    const { error } = await supabase.from('inventory_items').insert({
      sku: sku.trim() || null,
      name: name.trim(),
      base_unit: unit,
      is_alcohol: isAlcohol,
      reorder_level: Math.max(0, parseFloat(reorder) || 0),
    });
    if (error) toast.error(error.message);
    else {
      toast.success('Inventory item created');
      setSku(''); setName('');
      queryClient.invalidateQueries({ queryKey: ['admin-inventory-on-hand'] });
    }
  }

  async function recordMovement(e: React.FormEvent) {
    e.preventDefault();
    if (!movItemId || !movQty) return;
    const raw = parseFloat(movQty);
    const delta = movType === 'waste' || movType === 'spill' ? -Math.abs(raw) : raw;
    const { error } = await supabase.rpc('pos_record_stock_movement', {
      p_inventory_item_id: movItemId,
      p_movement_type: movType,
      p_quantity_delta: delta,
      p_notes: movNote.trim() || null,
      p_idempotency_key: createIdempotencyKey(),
    });
    if (error) toast.error(error.message);
    else {
      toast.success('Stock movement recorded in ledger');
      setMovQty(''); setMovNote('');
      queryClient.invalidateQueries({ queryKey: ['admin-inventory-on-hand'] });
      queryClient.invalidateQueries({ queryKey: ['admin-stock-movements'] });
    }
  }

  async function recordStockCount(e: React.FormEvent) {
    e.preventDefault();
    if (!cntItemId || cntQty === '') return;
    const { data, error } = await supabase.rpc('pos_record_stock_count', {
      p_inventory_item_id: cntItemId,
      p_counted_quantity: Math.max(0, parseFloat(cntQty) || 0),
      p_notes: cntNote.trim() || null,
    });
    if (error) toast.error(error.message);
    else {
      const res = data as { adjustment_delta: number };
      toast.success(`Stock count saved (adjustment: ${res.adjustment_delta >= 0 ? '+' : ''}${res.adjustment_delta})`);
      setCntQty(''); setCntNote('');
      queryClient.invalidateQueries({ queryKey: ['admin-inventory-on-hand'] });
      queryClient.invalidateQueries({ queryKey: ['admin-stock-movements'] });
    }
  }

  async function openBottle(e: React.FormEvent) {
    e.preventDefault();
    if (!bottleItemId) return;
    const { error } = await supabase.rpc('pos_open_liquor_bottle', {
      p_inventory_item_id: bottleItemId,
      p_bottle_volume_ml: parseFloat(bottleVol) || 750,
    });
    if (error) toast.error(error.message);
    else {
      toast.success(`Opened ${bottleVol}ml bottle`);
      queryClient.invalidateQueries({ queryKey: ['admin-liquor-bottles'] });
    }
  }

  async function pour(bottleId: string, volumeMl: number, movementType: 'sale' | 'spill' = 'sale') {
    const { data, error } = await supabase.rpc('pos_record_liquor_pour', {
      p_bottle_id: bottleId,
      p_volume_ml: volumeMl,
      p_movement_type: movementType,
      p_notes: `${movementType === 'spill' ? 'Spillage' : 'Peg pour'} ${volumeMl}ml`,
      p_idempotency_key: createIdempotencyKey(),
    });
    if (error) toast.error(error.message);
    else {
      const res = data as { remaining_ml: number };
      toast.success(`Recorded ${volumeMl}ml ${movementType} · ${res.remaining_ml}ml left`);
      queryClient.invalidateQueries({ queryKey: ['admin-liquor-bottles'] });
      queryClient.invalidateQueries({ queryKey: ['admin-inventory-on-hand'] });
      queryClient.invalidateQueries({ queryKey: ['admin-stock-movements'] });
    }
  }

  async function closeBottle(bottleId: string, status: 'empty' | 'discarded') {
    if (!window.confirm(`Mark bottle as ${status}?`)) return;
    const { error } = await supabase.from('liquor_bottles').update({ status, closed_at: new Date().toISOString() }).eq('id', bottleId);
    if (error) toast.error(error.message);
    else {
      toast.success(`Bottle marked ${status}`);
      queryClient.invalidateQueries({ queryKey: ['admin-liquor-bottles'] });
    }
  }

  async function addRecipe(e: React.FormEvent) {
    e.preventDefault();
    if (!recMenuId || !recInvId || !recQty) return;
    const { error } = await supabase.from('recipe_components').insert({
      menu_item_id: recMenuId,
      inventory_item_id: recInvId,
      quantity: Math.max(0.001, parseFloat(recQty) || 0),
    });
    if (error) toast.error(error.message);
    else {
      toast.success('Recipe component linked');
      setRecQty('');
      queryClient.invalidateQueries({ queryKey: ['admin-recipes'] });
    }
  }

  async function addSupplier(e: React.FormEvent) {
    e.preventDefault();
    if (!supName.trim()) return;
    const { error } = await supabase.from('suppliers').insert({ name: supName.trim(), phone: supPhone.trim() || null });
    if (error) toast.error(error.message);
    else {
      toast.success('Supplier saved');
      setSupName(''); setSupPhone('');
      queryClient.invalidateQueries({ queryKey: ['admin-suppliers'] });
    }
  }

  async function createPO(e: React.FormEvent) {
    e.preventDefault();
    if (!poSupplierId || !poInvId || !poQty) return;
    const { data: po, error } = await supabase.from('purchase_orders').insert({
      supplier_id: poSupplierId,
      reference: poRef.trim() || `PO-${Date.now().toString().slice(-6)}`,
      status: 'ordered',
    }).select().single();
    if (error) { toast.error(error.message); return; }
    const { error: piErr } = await supabase.from('purchase_items').insert({
      purchase_id: po.id,
      inventory_item_id: poInvId,
      quantity: parseFloat(poQty),
      unit_cost: Math.max(0, parseFloat(poUnitCost) || 0),
      expiry_date: poExpiry || null,
    });
    if (piErr) { toast.error(piErr.message); return; }
    toast.success(`Purchase order ${po.reference} created`);
    setPoRef(''); setPoQty(''); setPoUnitCost(''); setPoExpiry('');
    queryClient.invalidateQueries({ queryKey: ['admin-pos'] });
  }

  async function receivePO(poId: string) {
    const { error } = await supabase.rpc('pos_receive_purchase_order', { p_purchase_id: poId });
    if (error) toast.error(error.message);
    else {
      toast.success('Purchase order received — lots & stock ledger updated');
      queryClient.invalidateQueries({ queryKey: ['admin-pos'] });
      queryClient.invalidateQueries({ queryKey: ['admin-inventory-on-hand'] });
      queryClient.invalidateQueries({ queryKey: ['admin-stock-movements'] });
    }
  }

  const alcoholItems = stock.filter((i) => i.is_alcohol && i.base_unit === 'ml');

  return (
    <div className="space-y-6">
      <div>
        <h2 className="font-display text-2xl sm:text-3xl font-semibold">Inventory &amp; Liquor Bar</h2>
        <p className="text-xs text-muted-foreground mt-0.5">
          Movement-ledger stock tracking in ml, g, and units with recipes, purchasing, stock counts &amp; peg-wise bottle reconciliation.
        </p>
      </div>

      <Tabs defaultValue="liquor" className="space-y-4">
        <TabsList className="bg-secondary/70 p-1 flex-wrap h-auto">
          <TabsTrigger value="liquor">Liquor Bottles ({bottles.length})</TabsTrigger>
          <TabsTrigger value="stock">Ingredients &amp; Counts ({stock.length})</TabsTrigger>
          <TabsTrigger value="recipes">Recipes ({recipes.length})</TabsTrigger>
          <TabsTrigger value="purchasing">Purchasing ({purchaseOrders.length})</TabsTrigger>
          <TabsTrigger value="ledger">Ledger ({movements.length})</TabsTrigger>
        </TabsList>

        {/* LIQUOR BOTTLE TRACKER */}
        <TabsContent value="liquor" className="mt-0 space-y-4">
          <form onSubmit={openBottle} className="pos-surface p-4 flex flex-wrap items-end gap-3">
            <div className="flex-1 min-w-[200px] space-y-1">
              <Label className="text-xs">Liquor Item (tracked in ml)</Label>
              <Select value={bottleItemId} onValueChange={setBottleItemId}>
                <SelectTrigger><SelectValue placeholder="Choose liquor" /></SelectTrigger>
                <SelectContent>
                  {alcoholItems.map((i) => <SelectItem key={i.id} value={i.id}>{i.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="w-32 space-y-1">
              <Label className="text-xs">Volume (ml)</Label>
              <Input type="number" value={bottleVol} onChange={(e) => setBottleVol(e.target.value)} />
            </div>
            <Button type="submit" className="gap-1.5"><Wine className="h-4 w-4" /> Open Bottle</Button>
          </form>

          {bottles.length === 0 ? (
            <div className="pos-surface p-10 text-center text-sm text-muted-foreground">
              No bottles opened yet. Add an alcohol item under Ingredients (ml) and open a 750ml bottle above.
            </div>
          ) : (
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {bottles.map((b) => {
                const poured = (b.liquor_pours || []).reduce((s, p) => s + Number(p.volume_ml), 0);
                const remaining = Math.max(0, Number(b.bottle_volume_ml) - poured);
                const pct = Number(b.bottle_volume_ml) > 0 ? Math.round((remaining / Number(b.bottle_volume_ml)) * 100) : 0;
                return (
                  <div key={b.id} className="pos-surface p-4 space-y-3">
                    <div className="flex items-start justify-between">
                      <div>
                        <div className="font-semibold">{b.inventory_items?.name || 'Bottle'}</div>
                        <div className="text-xs text-muted-foreground font-mono-num">
                          {remaining} / {b.bottle_volume_ml} ml remaining ({pct}%)
                        </div>
                      </div>
                      <span className={cn('rounded-full px-2 py-0.5 text-[10px] font-bold uppercase', b.status === 'open' ? 'bg-amber-500/15 text-amber-900' : 'bg-muted text-muted-foreground')}>
                        {b.status}
                      </span>
                    </div>

                    <div className="h-2.5 w-full rounded-full bg-muted overflow-hidden">
                      <div className="h-full bg-gradient-to-r from-amber-600 to-amber-400 transition-all" style={{ width: `${pct}%` }} />
                    </div>

                    {b.status === 'open' && (
                      <div className="space-y-1.5">
                        <div className="grid grid-cols-4 gap-1.5">
                          <Button size="sm" variant="outline" className="h-8 text-xs font-mono-num" onClick={() => pour(b.id, 30)}>30ml</Button>
                          <Button size="sm" variant="outline" className="h-8 text-xs font-mono-num" onClick={() => pour(b.id, 60)}>60ml</Button>
                          <Button size="sm" variant="outline" className="h-8 text-xs font-mono-num" onClick={() => pour(b.id, 90)}>90ml</Button>
                          <Button size="sm" variant="ghost" className="h-8 text-xs text-destructive" onClick={() => pour(b.id, 30, 'spill')}>Spill</Button>
                        </div>
                        <div className="flex gap-1.5">
                          <Button size="sm" variant="ghost" className="flex-1 h-7 text-[11px]" onClick={() => closeBottle(b.id, 'empty')}>Mark Empty</Button>
                          <Button size="sm" variant="ghost" className="flex-1 h-7 text-[11px] text-destructive" onClick={() => closeBottle(b.id, 'discarded')}>Discard</Button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </TabsContent>

        {/* INGREDIENTS, MOVEMENTS & STOCK COUNTS */}
        <TabsContent value="stock" className="mt-0 space-y-4">
          <div className="grid lg:grid-cols-3 gap-4">
            <form onSubmit={addItem} className="pos-surface p-4 space-y-3">
              <h3 className="font-display text-base font-semibold">Add Ingredient / Bottle SKU</h3>
              <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Black Label 750ml" required />
              <div className="grid grid-cols-2 gap-2">
                <Input value={sku} onChange={(e) => setSku(e.target.value)} placeholder="SKU (opt.)" />
                <Select value={unit} onValueChange={(v) => setUnit(v as 'ml' | 'g' | 'each')}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="ml">ml</SelectItem>
                    <SelectItem value="g">g</SelectItem>
                    <SelectItem value="each">each</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="flex items-center justify-between gap-2">
                <Input type="number" value={reorder} onChange={(e) => setReorder(e.target.value)} placeholder="Reorder lvl" className="w-28" />
                <label className="flex items-center gap-1.5 text-xs">
                  <Switch checked={isAlcohol} onCheckedChange={setIsAlcohol} /> Alcohol
                </label>
              </div>
              <Button type="submit" size="sm" className="w-full gap-1"><Plus className="h-3.5 w-3.5" /> Add Item</Button>
            </form>

            <form onSubmit={recordMovement} className="pos-surface p-4 space-y-3">
              <h3 className="font-display text-base font-semibold">Record Stock Movement</h3>
              <Select value={movItemId} onValueChange={setMovItemId}>
                <SelectTrigger><SelectValue placeholder="Choose item" /></SelectTrigger>
                <SelectContent>
                  {stock.map((i) => <SelectItem key={i.id} value={i.id}>{i.name} ({i.base_unit})</SelectItem>)}
                </SelectContent>
              </Select>
              <Select value={movType} onValueChange={(v) => setMovType(v as typeof movType)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="opening">Opening Stock (+)</SelectItem>
                  <SelectItem value="purchase">Purchase (+)</SelectItem>
                  <SelectItem value="waste">Waste (-)</SelectItem>
                  <SelectItem value="spill">Spill (-)</SelectItem>
                  <SelectItem value="adjustment">Adjustment (+/-)</SelectItem>
                </SelectContent>
              </Select>
              <div className="grid grid-cols-2 gap-2">
                <Input type="number" step="0.001" value={movQty} onChange={(e) => setMovQty(e.target.value)} placeholder="Qty" required />
                <Input value={movNote} onChange={(e) => setMovNote(e.target.value)} placeholder="Reason" />
              </div>
              <Button type="submit" size="sm" className="w-full gap-1"><Droplets className="h-3.5 w-3.5" /> Post</Button>
            </form>

            <form onSubmit={recordStockCount} className="pos-surface p-4 space-y-3">
              <h3 className="font-display text-base font-semibold">Physical Stock Count</h3>
              <Select value={cntItemId} onValueChange={setCntItemId}>
                <SelectTrigger><SelectValue placeholder="Choose item" /></SelectTrigger>
                <SelectContent>
                  {stock.map((i) => <SelectItem key={i.id} value={i.id}>{i.name} (exp {i.on_hand} {i.base_unit})</SelectItem>)}
                </SelectContent>
              </Select>
              <Input type="number" step="0.001" min="0" value={cntQty} onChange={(e) => setCntQty(e.target.value)} placeholder="Counted quantity" required />
              <Input value={cntNote} onChange={(e) => setCntNote(e.target.value)} placeholder="Audit note (optional)" />
              <Button type="submit" size="sm" variant="outline" className="w-full gap-1"><ClipboardCheck className="h-3.5 w-3.5" /> Reconcile Count</Button>
            </form>
          </div>

          <div className="pos-surface overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-b bg-muted/40 text-xs uppercase tracking-wider text-muted-foreground">
                <tr>
                  <th className="px-4 py-3 text-left">Item</th>
                  <th className="px-4 py-3 text-left">SKU</th>
                  <th className="px-4 py-3 text-right">On Hand</th>
                  <th className="px-4 py-3 text-right">Reorder At</th>
                  <th className="px-4 py-3 text-left">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {stock.map((i) => (
                  <tr key={i.id}>
                    <td className="px-4 py-2.5 font-medium">{i.name}</td>
                    <td className="px-4 py-2.5 text-xs font-mono text-muted-foreground">{i.sku || '—'}</td>
                    <td className="px-4 py-2.5 text-right font-mono-num font-bold">{i.on_hand} {i.base_unit}</td>
                    <td className="px-4 py-2.5 text-right font-mono-num text-muted-foreground">{i.reorder_level} {i.base_unit}</td>
                    <td className="px-4 py-2.5">
                      <span className={cn('rounded-full px-2 py-0.5 text-[10px] font-bold uppercase', i.low_stock ? 'bg-amber-500/20 text-amber-900' : 'bg-emerald-500/15 text-emerald-800')}>
                        {i.low_stock ? 'Low Stock' : 'Healthy'}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </TabsContent>

        {/* RECIPES */}
        <TabsContent value="recipes" className="mt-0 space-y-4">
          <form onSubmit={addRecipe} className="pos-surface p-4 grid sm:grid-cols-4 gap-2 items-end">
            <div>
              <Label className="text-xs">Menu Item</Label>
              <Select value={recMenuId} onValueChange={setRecMenuId}>
                <SelectTrigger><SelectValue placeholder="Dish / drink" /></SelectTrigger>
                <SelectContent>{menuItems.map((m) => <SelectItem key={m.id} value={m.id}>{m.name}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div>
              <Label className="text-xs">Ingredient</Label>
              <Select value={recInvId} onValueChange={setRecInvId}>
                <SelectTrigger><SelectValue placeholder="Ingredient" /></SelectTrigger>
                <SelectContent>{stock.map((i) => <SelectItem key={i.id} value={i.id}>{i.name} ({i.base_unit})</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div>
              <Label className="text-xs">Qty per serving</Label>
              <Input type="number" step="0.001" value={recQty} onChange={(e) => setRecQty(e.target.value)} placeholder="e.g. 60" required />
            </div>
            <Button type="submit" className="gap-1"><Plus className="h-4 w-4" /> Link Recipe</Button>
          </form>

          <div className="pos-surface overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-b bg-muted/40 text-xs uppercase tracking-wider text-muted-foreground">
                <tr>
                  <th className="px-4 py-2.5 text-left">Menu Item</th>
                  <th className="px-4 py-2.5 text-left">Consumes Ingredient</th>
                  <th className="px-4 py-2.5 text-right">Quantity</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {recipes.map((r: { id: string; quantity: number; menu_items?: { name: string }; inventory_items?: { name: string; base_unit: string } }) => (
                  <tr key={r.id}>
                    <td className="px-4 py-2.5 font-medium">{r.menu_items?.name}</td>
                    <td className="px-4 py-2.5 text-muted-foreground">{r.inventory_items?.name}</td>
                    <td className="px-4 py-2.5 text-right font-mono-num font-bold">{r.quantity} {r.inventory_items?.base_unit}</td>
                  </tr>
                ))}
                {recipes.length === 0 && (
                  <tr><td colSpan={3} className="p-8 text-center text-muted-foreground">No recipes linked yet. Linked recipes auto-deduct on order submission.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </TabsContent>

        {/* PURCHASING & SUPPLIERS */}
        <TabsContent value="purchasing" className="mt-0 space-y-4">
          <div className="grid lg:grid-cols-2 gap-4">
            <form onSubmit={addSupplier} className="pos-surface p-4 space-y-3">
              <h3 className="font-display text-base font-semibold">Add Supplier</h3>
              <div className="flex flex-wrap gap-2">
                <Input className="flex-1 min-w-[140px]" value={supName} onChange={(e) => setSupName(e.target.value)} placeholder="Supplier name" required />
                <Input className="w-36" value={supPhone} onChange={(e) => setSupPhone(e.target.value)} placeholder="Phone" />
                <Button type="submit" size="sm">Add</Button>
              </div>
              <div className="flex flex-wrap gap-1.5 pt-1">
                {suppliers.map((s) => (
                  <span key={s.id} className="rounded-full bg-secondary px-2.5 py-1 text-xs">{s.name}</span>
                ))}
              </div>
            </form>

            <form onSubmit={createPO} className="pos-surface p-4 space-y-2.5">
              <h3 className="font-display text-base font-semibold">Create Purchase Order</h3>
              <div className="grid grid-cols-2 gap-2">
                <Select value={poSupplierId} onValueChange={setPoSupplierId}>
                  <SelectTrigger><SelectValue placeholder="Supplier" /></SelectTrigger>
                  <SelectContent>{suppliers.map((s) => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}</SelectContent>
                </Select>
                <Input value={poRef} onChange={(e) => setPoRef(e.target.value)} placeholder="PO Ref (optional)" />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <Select value={poInvId} onValueChange={setPoInvId}>
                  <SelectTrigger><SelectValue placeholder="Item" /></SelectTrigger>
                  <SelectContent>{stock.map((i) => <SelectItem key={i.id} value={i.id}>{i.name} ({i.base_unit})</SelectItem>)}</SelectContent>
                </Select>
                <Input type="number" step="0.001" value={poQty} onChange={(e) => setPoQty(e.target.value)} placeholder="Qty" required />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <Input type="number" step="0.01" value={poUnitCost} onChange={(e) => setPoUnitCost(e.target.value)} placeholder="Unit cost ₹" />
                <Input type="date" value={poExpiry} onChange={(e) => setPoExpiry(e.target.value)} />
              </div>
              <Button type="submit" size="sm" className="w-full">Create PO</Button>
            </form>
          </div>

          <div className="space-y-2.5">
            {purchaseOrders.map((po: { id: string; reference: string; status: string; ordered_at: string; suppliers?: { name: string }; purchase_items?: Array<{ quantity: number; unit_cost: number; inventory_items?: { name: string; base_unit: string } }> }) => (
              <div key={po.id} className="pos-surface p-4 flex flex-wrap items-center justify-between gap-3">
                <div className="text-xs space-y-0.5">
                  <div className="font-semibold text-sm flex items-center gap-2">
                    <span>{po.reference}</span>
                    <span className="rounded-full bg-secondary px-2 py-0.5 text-[10px] font-bold uppercase">{po.status}</span>
                  </div>
                  <div className="text-muted-foreground">
                    {po.suppliers?.name} · {(po.purchase_items || []).map((pi) => `${pi.quantity} ${pi.inventory_items?.base_unit} ${pi.inventory_items?.name} @ ${formatINR(pi.unit_cost)}`).join(', ')}
                  </div>
                </div>
                {po.status !== 'received' && po.status !== 'cancelled' && (
                  <Button size="sm" className="gap-1.5" onClick={() => receivePO(po.id)}>
                    <PackageCheck className="h-4 w-4" /> Receive Stock
                  </Button>
                )}
              </div>
            ))}
          </div>
        </TabsContent>

        {/* FULL MOVEMENT LEDGER */}
        <TabsContent value="ledger" className="mt-0">
          <div className="pos-surface overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="border-b bg-muted/40 uppercase tracking-wider text-muted-foreground">
                <tr>
                  <th className="px-4 py-2.5 text-left">Time</th>
                  <th className="px-4 py-2.5 text-left">Item</th>
                  <th className="px-4 py-2.5 text-left">Type</th>
                  <th className="px-4 py-2.5 text-right">Delta</th>
                  <th className="px-4 py-2.5 text-left">Notes</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {movements.map((m: { id: string; movement_type: string; quantity_delta: number; notes: string | null; created_at: string; inventory_items?: { name: string; base_unit: string } }) => (
                  <tr key={m.id}>
                    <td className="px-4 py-2 font-mono-num text-muted-foreground">{format(new Date(m.created_at), 'dd MMM HH:mm')}</td>
                    <td className="px-4 py-2 font-medium">{m.inventory_items?.name}</td>
                    <td className="px-4 py-2 uppercase font-bold">{m.movement_type}</td>
                    <td className={cn('px-4 py-2 text-right font-mono-num font-bold', m.quantity_delta >= 0 ? 'text-emerald-700' : 'text-red-700')}>
                      {m.quantity_delta > 0 ? '+' : ''}{m.quantity_delta} {m.inventory_items?.base_unit}
                    </td>
                    <td className="px-4 py-2 text-muted-foreground">{m.notes || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </TabsContent>
      </Tabs>
    </div>
  );
}
