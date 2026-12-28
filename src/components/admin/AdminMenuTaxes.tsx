import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import type { DietaryType, MenuAddon, MenuItem, MenuStation, Promotion, TaxProfile, TaxRate } from '@/types/database';
import { parseLegacyMenuJson, parseMenuCSV, type ImportMenuItem } from '@/lib/csvUpload';
import { formatINR } from '@/lib/posApi';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { toast } from 'sonner';
import { Archive, ChefHat, Pencil, Plus, RotateCcw, Upload, Wine } from 'lucide-react';
import { DietaryDot } from '@/components/LaDrizzleBrand';
import legacyMenuJson from '../../../server/menu.json';

export function AdminMenuTaxes() {
  const queryClient = useQueryClient();
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState<MenuItem | null>(null);
  const [itemModal, setItemModal] = useState(false);

  // Item form
  const [name, setName] = useState('');
  const [category, setCategory] = useState('');
  const [price, setPrice] = useState('');
  const [station, setStation] = useState<MenuStation>('kitchen');
  const [dietary, setDietary] = useState<DietaryType>('veg');
  const [taxProfileId, setTaxProfileId] = useState<string>('none');
  const [description, setDescription] = useState('');
  const [allergensText, setAllergensText] = useState('');
  const [prepMins, setPrepMins] = useState('15');
  const [v30, setV30] = useState('');
  const [v60, setV60] = useState('');
  const [v90, setV90] = useState('');
  const [vBottle, setVBottle] = useState('');

  // Add-on form (per menu item)
  const [addonItemId, setAddonItemId] = useState('');
  const [addonName, setAddonName] = useState('');
  const [addonPrice, setAddonPrice] = useState('');

  // Tax form
  const [taxName, setTaxName] = useState('');
  const [taxInclusive, setTaxInclusive] = useState(false);
  const [rateProfileId, setRateProfileId] = useState('');
  const [rateName, setRateName] = useState('');
  const [rateVal, setRateVal] = useState('');

  // Promo form
  const [promoName, setPromoName] = useState('');
  const [promoCode, setPromoCode] = useState('');
  const [promoType, setPromoType] = useState<'flat' | 'percentage'>('percentage');
  const [promoValue, setPromoValue] = useState('');
  const [promoMin, setPromoMin] = useState('0');

  // Import preview
  const [previewItems, setPreviewItems] = useState<ImportMenuItem[] | null>(null);
  const [dryRunResult, setDryRunResult] = useState<{ new_count: number; duplicate_count: number; error_count: number } | null>(null);

  const { data: allItems = [] } = useQuery<MenuItem[]>({
    queryKey: ['admin-menu-items'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('menu_items')
        .select('*, menu_item_variants(*), menu_addons(*)')
        .order('category')
        .order('name');
      if (error) throw error;
      return (data ?? []) as MenuItem[];
    },
  });

  const items = allItems.filter((i) => !i.archived_at);
  const archivedItems = allItems.filter((i) => Boolean(i.archived_at));

  const { data: taxProfiles = [] } = useQuery<TaxProfile[]>({
    queryKey: ['admin-tax-profiles'],
    queryFn: async () => {
      const { data, error } = await supabase.from('tax_profiles').select('*').order('name');
      if (error) throw error;
      return (data ?? []) as TaxProfile[];
    },
  });

  const { data: taxRates = [] } = useQuery<TaxRate[]>({
    queryKey: ['admin-tax-rates'],
    queryFn: async () => {
      const { data, error } = await supabase.from('tax_rates').select('*').order('name');
      if (error) throw error;
      return (data ?? []) as TaxRate[];
    },
  });

  const { data: promos = [] } = useQuery<Promotion[]>({
    queryKey: ['admin-promotions'],
    queryFn: async () => {
      const { data, error } = await supabase.from('promotions').select('*').order('name');
      if (error) throw error;
      return (data ?? []) as Promotion[];
    },
  });

  function openNewItem() {
    setEditing(null);
    setName(''); setCategory(''); setPrice(''); setStation('kitchen'); setDietary('veg');
    setTaxProfileId('none'); setDescription(''); setAllergensText(''); setPrepMins('15');
    setV30(''); setV60(''); setV90(''); setVBottle('');
    setItemModal(true);
  }

  function openEditItem(item: MenuItem) {
    setEditing(item);
    setName(item.name);
    setCategory(item.category);
    setPrice(String(item.price));
    setStation(item.station);
    setDietary(item.dietary_type || 'veg');
    setTaxProfileId(item.tax_profile_id || 'none');
    setDescription(item.description || '');
    setAllergensText((item.allergens || []).join(', '));
    setPrepMins(String(item.prep_time_minutes || 15));
    const vars = item.menu_item_variants || [];
    setV30(String(vars.find((v) => v.variant_name === '30ml')?.price || ''));
    setV60(String(vars.find((v) => v.variant_name === '60ml')?.price || ''));
    setV90(String(vars.find((v) => v.variant_name === '90ml')?.price || ''));
    setVBottle(String(vars.find((v) => v.variant_name === 'Bottle')?.price || ''));
    setItemModal(true);
  }

  async function saveItem(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim() || !category.trim() || !price) {
      toast.error('Name, category and price are required');
      return;
    }

    const catName = category.trim();
    await supabase.from('menu_categories').upsert({ name: catName }, { onConflict: 'name' });
    const { data: catRow } = await supabase.from('menu_categories').select('id').eq('name', catName).single();

    const payload = {
      name: name.trim(),
      category: catName,
      category_id: catRow?.id ?? null,
      price: parseFloat(price),
      station,
      is_alcohol: station === 'bar',
      tax_type: station === 'bar' ? 'alcohol_vat' : 'food_gst',
      tax_profile_id: taxProfileId === 'none' ? null : taxProfileId,
      dietary_type: dietary,
      description: description.trim(),
      allergens: allergensText.split(',').map((s) => s.trim()).filter(Boolean),
      prep_time_minutes: Math.max(1, parseInt(prepMins, 10) || 15),
      has_variants: station === 'bar' && Boolean(v30 || v60 || v90 || vBottle),
    };

    let itemId = editing?.id;
    if (editing) {
      const { error } = await supabase.from('menu_items').update(payload).eq('id', editing.id);
      if (error) { toast.error(error.message); return; }
    } else {
      const { data: inserted, error } = await supabase.from('menu_items').insert({ ...payload, is_available: true }).select().single();
      if (error) { toast.error(error.message); return; }
      itemId = inserted.id;
    }

    if (station === 'bar' && itemId) {
      const measures: Array<[string, string, number]> = [
        ['30ml', v30, 30],
        ['60ml', v60, 60],
        ['90ml', v90, 90],
        ['Bottle', vBottle, 750],
      ];
      for (const [vName, vPrice, ml] of measures) {
        if (vPrice && parseFloat(vPrice) > 0) {
          await supabase.from('menu_item_variants').upsert(
            { menu_item_id: itemId, variant_name: vName, price: parseFloat(vPrice), volume_ml: ml, is_available: true },
            { onConflict: 'menu_item_id,variant_name' }
          );
        }
      }
    }

    toast.success(editing ? 'Menu item updated' : 'Menu item added');
    setItemModal(false);
    queryClient.invalidateQueries({ queryKey: ['admin-menu-items'] });
  }

  async function toggleAvailable(item: MenuItem) {
    const { error } = await supabase.from('menu_items').update({ is_available: !item.is_available }).eq('id', item.id);
    if (error) toast.error(error.message);
    else queryClient.invalidateQueries({ queryKey: ['admin-menu-items'] });
  }

  async function archiveItem(item: MenuItem) {
    if (!window.confirm(`Archive "${item.name}"? Historical orders remain intact.`)) return;
    const { error } = await supabase.from('menu_items').update({ archived_at: new Date().toISOString(), is_available: false }).eq('id', item.id);
    if (error) toast.error(error.message);
    else {
      toast.success('Item archived safely');
      queryClient.invalidateQueries({ queryKey: ['admin-menu-items'] });
    }
  }

  async function restoreItem(item: MenuItem) {
    const { error } = await supabase.from('menu_items').update({ archived_at: null, is_available: true }).eq('id', item.id);
    if (error) toast.error(error.message);
    else {
      toast.success(`Restored "${item.name}"`);
      queryClient.invalidateQueries({ queryKey: ['admin-menu-items'] });
    }
  }

  async function handleAddAddon(e: React.FormEvent) {
    e.preventDefault();
    if (!addonItemId || !addonName.trim()) return;
    const { error } = await supabase.from('menu_addons').insert({
      menu_item_id: addonItemId,
      name: addonName.trim(),
      price: Math.max(0, parseFloat(addonPrice) || 0),
      is_available: true,
    });
    if (error) toast.error(error.message);
    else {
      toast.success('Add-on added');
      setAddonName(''); setAddonPrice('');
      queryClient.invalidateQueries({ queryKey: ['admin-menu-items'] });
    }
  }

  async function toggleAddon(addon: MenuAddon) {
    const { error } = await supabase.from('menu_addons').update({ is_available: !addon.is_available }).eq('id', addon.id);
    if (error) toast.error(error.message);
    else queryClient.invalidateQueries({ queryKey: ['admin-menu-items'] });
  }

  async function handleAddTaxProfile(e: React.FormEvent) {
    e.preventDefault();
    if (!taxName.trim()) return;
    const { error } = await supabase.from('tax_profiles').insert({ name: taxName.trim(), inclusive: taxInclusive, is_active: true });
    if (error) toast.error(error.message);
    else {
      toast.success('Tax profile created');
      setTaxName('');
      queryClient.invalidateQueries({ queryKey: ['admin-tax-profiles'] });
    }
  }

  async function handleAddTaxRate(e: React.FormEvent) {
    e.preventDefault();
    if (!rateProfileId || !rateName.trim() || !rateVal) return;
    const { error } = await supabase.from('tax_rates').insert({
      tax_profile_id: rateProfileId,
      name: rateName.trim(),
      rate: parseFloat(rateVal),
    });
    if (error) toast.error(error.message);
    else {
      toast.success('Tax rate added');
      setRateName(''); setRateVal('');
      queryClient.invalidateQueries({ queryKey: ['admin-tax-rates'] });
    }
  }

  async function handleAddPromo(e: React.FormEvent) {
    e.preventDefault();
    if (!promoName.trim() || !promoValue) return;
    const { error } = await supabase.from('promotions').insert({
      name: promoName.trim(),
      coupon_code: promoCode.trim().toUpperCase() || null,
      discount_type: promoType,
      value: parseFloat(promoValue),
      min_order_amount: Math.max(0, parseFloat(promoMin) || 0),
      is_active: true,
    });
    if (error) toast.error(error.message);
    else {
      toast.success('Promotion created');
      setPromoName(''); setPromoCode(''); setPromoValue(''); setPromoMin('0');
      queryClient.invalidateQueries({ queryKey: ['admin-promotions'] });
    }
  }

  async function togglePromo(promo: Promotion) {
    const { error } = await supabase.from('promotions').update({ is_active: !promo.is_active }).eq('id', promo.id);
    if (error) toast.error(error.message);
    else queryClient.invalidateQueries({ queryKey: ['admin-promotions'] });
  }

  async function runImportPreview(parsed: ImportMenuItem[]) {
    setPreviewItems(parsed);
    const { data, error } = await supabase.rpc('pos_import_menu_items', { p_items: parsed, p_dry_run: true });
    if (error) toast.error(error.message);
    else setDryRunResult(data as { new_count: number; duplicate_count: number; error_count: number });
  }

  async function commitImport() {
    if (!previewItems) return;
    const { data, error } = await supabase.rpc('pos_import_menu_items', { p_items: previewItems, p_dry_run: false });
    if (error) toast.error(error.message);
    else {
      const res = data as { new_count: number; duplicate_count: number };
      toast.success(`Imported ${res.new_count} new items (${res.duplicate_count} duplicates skipped safely)`);
      setPreviewItems(null);
      setDryRunResult(null);
      queryClient.invalidateQueries({ queryKey: ['admin-menu-items'] });
    }
  }

  const filtered = items.filter((i) => {
    const q = search.trim().toLowerCase();
    return !q || i.name.toLowerCase().includes(q) || i.category.toLowerCase().includes(q);
  });

  const allAddons = items.flatMap((i) => (i.menu_addons || []).map((a) => ({ ...a, itemName: i.name })));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-2xl sm:text-3xl font-semibold">Menu, Routing &amp; Taxes</h2>
          <p className="text-xs text-muted-foreground mt-0.5">Configure kitchen vs bar routing, measures, add-ons, effective-dated tax profiles &amp; safe imports.</p>
        </div>
        <Button onClick={openNewItem} className="gap-1.5"><Plus className="h-4 w-4" /> Add Menu Item</Button>
      </div>

      <Tabs defaultValue="items" className="space-y-4">
        <TabsList className="bg-secondary/70 p-1 flex-wrap h-auto">
          <TabsTrigger value="items">Active ({items.length})</TabsTrigger>
          <TabsTrigger value="addons">Add-ons ({allAddons.length})</TabsTrigger>
          <TabsTrigger value="taxes">Tax Profiles ({taxProfiles.length})</TabsTrigger>
          <TabsTrigger value="promos">Promotions ({promos.length})</TabsTrigger>
          <TabsTrigger value="archived">Archived ({archivedItems.length})</TabsTrigger>
          <TabsTrigger value="import">Safe Import</TabsTrigger>
        </TabsList>

        {/* MENU ITEMS */}
        <TabsContent value="items" className="mt-0 space-y-3">
          <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search menu items or categories…" className="max-w-sm bg-card" />
          <div className="pos-surface overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-b bg-muted/40 text-xs uppercase tracking-wider text-muted-foreground">
                <tr>
                  <th className="px-4 py-3 text-left">Item</th>
                  <th className="px-4 py-3 text-left">Category</th>
                  <th className="px-4 py-3 text-left">Station</th>
                  <th className="px-4 py-3 text-right">Base Price</th>
                  <th className="px-4 py-3 text-center">Available</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {filtered.map((item) => (
                  <tr key={item.id} className="hover:bg-muted/20">
                    <td className="px-4 py-2.5">
                      <div className="flex items-center gap-2 font-medium">
                        <DietaryDot type={item.dietary_type} />
                        <span>{item.name}</span>
                      </div>
                      {(item.menu_item_variants || []).length > 0 && (
                        <div className="text-[11px] text-muted-foreground mt-0.5">
                          Variants: {(item.menu_item_variants || []).map((v) => `${v.variant_name} ₹${v.price}`).join(' · ')}
                        </div>
                      )}
                      {(item.menu_addons || []).length > 0 && (
                        <div className="text-[11px] text-muted-foreground">
                          Add-ons: {(item.menu_addons || []).map((a) => `${a.name} (+₹${a.price})`).join(', ')}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-xs text-muted-foreground">{item.category}</td>
                    <td className="px-4 py-2.5">
                      <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${item.station === 'bar' ? 'bg-amber-500/15 text-amber-900' : 'bg-emerald-500/15 text-emerald-900'}`}>
                        {item.station === 'bar' ? <Wine className="h-3 w-3" /> : <ChefHat className="h-3 w-3" />}
                        {item.station}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono-num font-bold">{formatINR(item.price)}</td>
                    <td className="px-4 py-2.5 text-center">
                      <Switch checked={item.is_available} onCheckedChange={() => toggleAvailable(item)} />
                    </td>
                    <td className="px-4 py-2.5 text-right whitespace-nowrap space-x-1">
                      <Button size="icon" variant="ghost" className="h-8 w-8" onClick={() => openEditItem(item)}>
                        <Pencil className="h-3.5 w-3.5" />
                      </Button>
                      <Button size="icon" variant="ghost" className="h-8 w-8 text-muted-foreground hover:text-destructive" onClick={() => archiveItem(item)}>
                        <Archive className="h-3.5 w-3.5" />
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </TabsContent>

        {/* ADD-ONS CRUD */}
        <TabsContent value="addons" className="mt-0 space-y-4">
          <form onSubmit={handleAddAddon} className="pos-surface p-4 grid sm:grid-cols-4 gap-2 items-end">
            <div className="space-y-1">
              <Label className="text-xs">Menu Item</Label>
              <Select value={addonItemId} onValueChange={setAddonItemId}>
                <SelectTrigger><SelectValue placeholder="Choose item" /></SelectTrigger>
                <SelectContent>
                  {items.map((i) => <SelectItem key={i.id} value={i.id}>{i.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1"><Label className="text-xs">Add-on Name</Label><Input required value={addonName} onChange={(e) => setAddonName(e.target.value)} placeholder="e.g. Extra Cheese / Tonic" /></div>
            <div className="space-y-1"><Label className="text-xs">Price (₹)</Label><Input type="number" step="0.01" min="0" value={addonPrice} onChange={(e) => setAddonPrice(e.target.value)} placeholder="40" /></div>
            <Button type="submit" className="gap-1"><Plus className="h-4 w-4" /> Add</Button>
          </form>
          <div className="pos-surface overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-b bg-muted/40 text-xs uppercase tracking-wider text-muted-foreground">
                <tr>
                  <th className="px-4 py-2.5 text-left">Add-on</th>
                  <th className="px-4 py-2.5 text-left">Menu Item</th>
                  <th className="px-4 py-2.5 text-right">Price</th>
                  <th className="px-4 py-2.5 text-center">Active</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {allAddons.map((a) => (
                  <tr key={a.id}>
                    <td className="px-4 py-2.5 font-medium">{a.name}</td>
                    <td className="px-4 py-2.5 text-xs text-muted-foreground">{a.itemName}</td>
                    <td className="px-4 py-2.5 text-right font-mono-num font-bold">{formatINR(a.price)}</td>
                    <td className="px-4 py-2.5 text-center"><Switch checked={a.is_available} onCheckedChange={() => toggleAddon(a)} /></td>
                  </tr>
                ))}
                {allAddons.length === 0 && (
                  <tr><td colSpan={4} className="p-8 text-center text-muted-foreground">No add-ons configured yet.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </TabsContent>

        {/* TAX PROFILES */}
        <TabsContent value="taxes" className="mt-0 grid lg:grid-cols-2 gap-4">
          <div className="pos-surface p-4 space-y-4">
            <h3 className="font-display text-lg font-semibold">Tax Profiles</h3>
            <form onSubmit={handleAddTaxProfile} className="flex flex-wrap items-end gap-2">
              <div className="flex-1 min-w-[140px] space-y-1">
                <Label className="text-xs">Profile Name</Label>
                <Input value={taxName} onChange={(e) => setTaxName(e.target.value)} placeholder="e.g. Restaurant GST 5%" />
              </div>
              <label className="flex items-center gap-1.5 text-xs pb-2">
                <Switch checked={taxInclusive} onCheckedChange={setTaxInclusive} /> Inclusive
              </label>
              <Button type="submit" size="sm">Create</Button>
            </form>
            <div className="space-y-2">
              {taxProfiles.map((p) => (
                <div key={p.id} className="rounded-lg border p-3 text-xs space-y-1">
                  <div className="flex justify-between font-semibold">
                    <span>{p.name}</span>
                    <span className="text-muted-foreground">{p.inclusive ? 'Tax Inclusive' : 'Tax Exclusive'}</span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {taxRates.filter((r) => r.tax_profile_id === p.id).map((r) => (
                      <span key={r.id} className="rounded bg-secondary px-2 py-0.5 font-mono-num">
                        {r.name}: {r.rate}%
                      </span>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="pos-surface p-4 space-y-4">
            <h3 className="font-display text-lg font-semibold">Add Tax Rate Component</h3>
            <form onSubmit={handleAddTaxRate} className="space-y-3">
              <div>
                <Label className="text-xs">Tax Profile</Label>
                <Select value={rateProfileId} onValueChange={setRateProfileId}>
                  <SelectTrigger><SelectValue placeholder="Choose profile" /></SelectTrigger>
                  <SelectContent>
                    {taxProfiles.map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div><Label className="text-xs">Component (e.g. CGST, SGST, VAT)</Label><Input value={rateName} onChange={(e) => setRateName(e.target.value)} /></div>
                <div><Label className="text-xs">Rate (%)</Label><Input type="number" step="0.01" min="0" max="100" value={rateVal} onChange={(e) => setRateVal(e.target.value)} /></div>
              </div>
              <Button type="submit" className="w-full">Add Effective Rate</Button>
            </form>
          </div>
        </TabsContent>

        {/* PROMOTIONS */}
        <TabsContent value="promos" className="mt-0 space-y-4">
          <form onSubmit={handleAddPromo} className="pos-surface p-4 grid sm:grid-cols-6 gap-2 items-end">
            <div className="space-y-1"><Label className="text-xs">Name</Label><Input value={promoName} onChange={(e) => setPromoName(e.target.value)} placeholder="Happy Hour" /></div>
            <div className="space-y-1"><Label className="text-xs">Coupon Code</Label><Input value={promoCode} onChange={(e) => setPromoCode(e.target.value.toUpperCase())} placeholder="DRIZZLE10" /></div>
            <div className="space-y-1">
              <Label className="text-xs">Type</Label>
              <Select value={promoType} onValueChange={(v) => setPromoType(v as 'flat' | 'percentage')}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="percentage">Percentage (%)</SelectItem>
                  <SelectItem value="flat">Flat (₹)</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1"><Label className="text-xs">Value</Label><Input type="number" step="0.01" value={promoValue} onChange={(e) => setPromoValue(e.target.value)} /></div>
            <div className="space-y-1"><Label className="text-xs">Min Order ₹</Label><Input type="number" step="1" min="0" value={promoMin} onChange={(e) => setPromoMin(e.target.value)} /></div>
            <Button type="submit">Add Promo</Button>
          </form>
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {promos.map((p) => (
              <div key={p.id} className="pos-surface p-3.5 flex items-center justify-between text-xs gap-3">
                <div>
                  <div className="font-semibold text-sm">{p.name}</div>
                  {p.coupon_code && <div className="font-mono text-primary font-bold">{p.coupon_code}</div>}
                  <div className="text-[11px] text-muted-foreground">Min {formatINR(p.min_order_amount)}</div>
                </div>
                <div className="flex flex-col items-end gap-1.5">
                  <span className="font-mono-num text-base font-bold">
                    {p.discount_type === 'percentage' ? `${p.value}%` : formatINR(p.value)}
                  </span>
                  <Switch checked={p.is_active} onCheckedChange={() => togglePromo(p)} />
                </div>
              </div>
            ))}
          </div>
        </TabsContent>

        {/* ARCHIVED ITEMS */}
        <TabsContent value="archived" className="mt-0">
          {archivedItems.length === 0 ? (
            <div className="pos-surface p-10 text-center text-sm text-muted-foreground">No archived menu items.</div>
          ) : (
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {archivedItems.map((it) => (
                <div key={it.id} className="pos-surface p-3.5 flex items-center justify-between gap-2">
                  <div>
                    <div className="font-semibold text-sm">{it.name}</div>
                    <div className="text-xs text-muted-foreground">{it.category} · {formatINR(it.price)}</div>
                  </div>
                  <Button size="sm" variant="outline" className="gap-1 text-xs" onClick={() => restoreItem(it)}>
                    <RotateCcw className="h-3.5 w-3.5" /> Restore
                  </Button>
                </div>
              ))}
            </div>
          )}
        </TabsContent>

        {/* NON-DESTRUCTIVE SAFE IMPORT */}
        <TabsContent value="import" className="mt-0 space-y-4">
          <div className="pos-surface p-5 space-y-4">
            <h3 className="font-display text-lg font-semibold">Non-Destructive Menu Import</h3>
            <p className="text-xs text-muted-foreground">
              Preview duplicates before importing. Existing menu items and historical orders are <strong>never deleted</strong>.
            </p>
            <div className="flex flex-wrap gap-3">
              <input
                type="file"
                accept=".csv"
                id="admin-menu-csv"
                className="hidden"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  try {
                    const parsed = await parseMenuCSV(file);
                    await runImportPreview(parsed);
                  } catch (err) {
                    toast.error(err instanceof Error ? err.message : 'Invalid CSV');
                  }
                  e.target.value = '';
                }}
              />
              <Button asChild variant="outline">
                <label htmlFor="admin-menu-csv" className="cursor-pointer gap-1.5">
                  <Upload className="h-4 w-4" /> Preview CSV File
                </label>
              </Button>
              <Button
                variant="outline"
                onClick={() => runImportPreview(parseLegacyMenuJson(legacyMenuJson as Array<[string, string, number, string]>))}
              >
                Preview Local Seed (server/menu.json · {(legacyMenuJson as unknown[]).length} entries)
              </Button>
            </div>

            {dryRunResult && previewItems && (
              <div className="rounded-xl border border-primary/30 bg-primary/5 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                  <span>
                    <strong className="text-emerald-700">{dryRunResult.new_count} new</strong> ·{' '}
                    <span className="text-muted-foreground">{dryRunResult.duplicate_count} duplicates skipped</span> ·{' '}
                    <span className="text-destructive">{dryRunResult.error_count} invalid</span>
                  </span>
                  <div className="flex gap-2">
                    <Button size="sm" variant="outline" onClick={() => { setPreviewItems(null); setDryRunResult(null); }}>Cancel</Button>
                    <Button size="sm" disabled={dryRunResult.new_count === 0} onClick={commitImport}>
                      Import {dryRunResult.new_count} Items
                    </Button>
                  </div>
                </div>
                <div className="max-h-56 overflow-y-auto rounded-lg border bg-card p-2 text-xs divide-y">
                  {previewItems.slice(0, 50).map((it, i) => (
                    <div key={i} className="flex justify-between py-1 px-2">
                      <span>{it.name} <span className="text-muted-foreground">({it.category})</span></span>
                      <span className="font-mono-num">{it.station.toUpperCase()} · {formatINR(it.price)}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </TabsContent>
      </Tabs>

      {/* Add/Edit Item Dialog */}
      <Dialog open={itemModal} onOpenChange={setItemModal}>
        <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="font-display">{editing ? 'Edit Menu Item' : 'Add Menu Item'}</DialogTitle>
            <DialogDescription>Historical order prices remain frozen when you edit prices here.</DialogDescription>
          </DialogHeader>
          <form onSubmit={saveItem} className="space-y-3 pt-2">
            <div className="grid sm:grid-cols-2 gap-3">
              <div><Label className="text-xs">Name *</Label><Input required value={name} onChange={(e) => setName(e.target.value)} /></div>
              <div><Label className="text-xs">Category *</Label><Input required value={category} onChange={(e) => setCategory(e.target.value)} placeholder="Starters / Whisky" /></div>
            </div>
            <div className="grid grid-cols-3 gap-2">
              <div><Label className="text-xs">Base Price (₹) *</Label><Input required type="number" step="0.01" min="0" value={price} onChange={(e) => setPrice(e.target.value)} /></div>
              <div>
                <Label className="text-xs">Station Routing</Label>
                <Select value={station} onValueChange={(v) => setStation(v as MenuStation)}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="kitchen">Kitchen (KOT)</SelectItem>
                    <SelectItem value="bar">Bar (BOT)</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label className="text-xs">Dietary</Label>
                <Select value={dietary} onValueChange={(v) => setDietary(v as DietaryType)}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="veg">Veg</SelectItem>
                    <SelectItem value="non_veg">Non-Veg</SelectItem>
                    <SelectItem value="vegan">Vegan</SelectItem>
                    <SelectItem value="egg">Egg</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <Label className="text-xs">Tax Profile</Label>
                <Select value={taxProfileId} onValueChange={setTaxProfileId}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">No Tax (0%)</SelectItem>
                    {taxProfiles.map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label className="text-xs">Est. Prep Time (min)</Label>
                <Input type="number" min="1" value={prepMins} onChange={(e) => setPrepMins(e.target.value)} />
              </div>
            </div>
            <div><Label className="text-xs">Description</Label><Input value={description} onChange={(e) => setDescription(e.target.value)} /></div>
            <div><Label className="text-xs">Allergens (comma-separated)</Label><Input value={allergensText} onChange={(e) => setAllergensText(e.target.value)} placeholder="dairy, nuts, gluten" /></div>

            {station === 'bar' && (
              <div className="rounded-xl border border-amber-300/60 bg-amber-50/70 p-3 space-y-2">
                <div className="text-xs font-bold uppercase tracking-wider text-amber-900">Bar Peg &amp; Bottle Variants (optional)</div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  <div><Label className="text-[11px]">30ml (₹)</Label><Input type="number" step="0.01" value={v30} onChange={(e) => setV30(e.target.value)} className="h-8 bg-white" /></div>
                  <div><Label className="text-[11px]">60ml (₹)</Label><Input type="number" step="0.01" value={v60} onChange={(e) => setV60(e.target.value)} className="h-8 bg-white" /></div>
                  <div><Label className="text-[11px]">90ml (₹)</Label><Input type="number" step="0.01" value={v90} onChange={(e) => setV90(e.target.value)} className="h-8 bg-white" /></div>
                  <div><Label className="text-[11px]">Bottle (₹)</Label><Input type="number" step="0.01" value={vBottle} onChange={(e) => setVBottle(e.target.value)} className="h-8 bg-white" /></div>
                </div>
              </div>
            )}
            <Button type="submit" className="w-full">{editing ? 'Save Changes' : 'Add Menu Item'}</Button>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
