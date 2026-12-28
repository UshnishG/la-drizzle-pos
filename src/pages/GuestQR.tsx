import { useEffect, useMemo, useState } from 'react';
import { useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { callPosApi, formatINR } from '@/lib/posApi';
import type { MenuItem, MenuItemVariant } from '@/types/database';
import { DietaryDot, LaDrizzleMark } from '@/components/LaDrizzleBrand';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { toast } from 'sonner';
import {
  AlertTriangle,
  Bell,
  Clock,
  Loader2,
  Minus,
  Plus,
  Receipt,
  Search,
  ShoppingBag,
  Star,
  Wine,
} from 'lucide-react';
import { cn } from '@/lib/utils';

interface GuestMenuResponse {
  restaurant: { name: string; logo_url: string | null; currency: string; guest_qr_enabled: boolean };
  table: { id: string; number: number; label: string };
  active_visit: { id: string; opened_at: string } | null;
  categories: Array<{ id: string; name: string; display_order: number }>;
  menu_items: MenuItem[];
}

interface GuestOrdersResponse {
  visit_id: string;
  orders: Array<{
    id: string;
    order_number: number;
    status: string;
    total: number;
    created_at: string;
    items: Array<{ name: string; variant_name: string | null; quantity: number; unit_price: number; status: string }>;
  }>;
  requests: Array<{
    id: string;
    request_type: string;
    status: string;
    created_at: string;
  }>;
}

interface GuestCartLine {
  key: string;
  item: MenuItem;
  variant?: MenuItemVariant;
  quantity: number;
  note: string;
}

export default function GuestQR() {
  const { qrToken = '' } = useParams<{ qrToken: string }>();
  const queryClient = useQueryClient();

  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('ALL');
  const [dietFilter, setDietFilter] = useState('all');
  const [cart, setCart] = useState<GuestCartLine[]>([]);
  const [cartOpen, setCartOpen] = useState(false);
  const [ordersOpen, setOrdersOpen] = useState(false);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [variantItem, setVariantItem] = useState<MenuItem | null>(null);
  const [orderNote, setOrderNote] = useState('');
  const [ageConfirmed, setAgeConfirmed] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  // Feedback state
  const [rating, setRating] = useState(5);
  const [comments, setComments] = useState('');

  const { data, isLoading, error } = useQuery<GuestMenuResponse>({
    queryKey: ['guest-menu', qrToken],
    queryFn: () =>
      callPosApi<GuestMenuResponse>('guest/menu', {
        method: 'GET',
        query: { qr_token: qrToken },
        skipAuth: true,
      }),
    enabled: Boolean(qrToken),
    refetchInterval: 20000,
  });

  const activeVisitId = data?.active_visit?.id || null;

  const { data: visitData } = useQuery<GuestOrdersResponse>({
    queryKey: ['guest-orders', qrToken, activeVisitId],
    queryFn: () =>
      callPosApi<GuestOrdersResponse>('guest/orders', {
        method: 'GET',
        query: { qr_token: qrToken, visit_id: activeVisitId! },
        skipAuth: true,
      }),
    enabled: Boolean(qrToken && activeVisitId),
    refetchInterval: 10000,
  });

  useEffect(() => {
    setCart([]);
    setAgeConfirmed(false);
  }, [activeVisitId]);

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (data?.menu_items || []).filter((m) => {
      if (category !== 'ALL' && m.category !== category) return false;
      if (dietFilter !== 'all' && m.dietary_type !== dietFilter) return false;
      if (!q) return true;
      return (
        m.name.toLowerCase().includes(q) ||
        m.category.toLowerCase().includes(q) ||
        (m.description || '').toLowerCase().includes(q)
      );
    });
  }, [data?.menu_items, search, category, dietFilter]);

  const categoryList = useMemo(() => {
    const set = new Set((data?.menu_items || []).map((m) => m.category));
    return Array.from(set);
  }, [data?.menu_items]);

  const cartHasAlcohol = cart.some((c) => c.item.is_alcohol);
  const cartTotal = cart.reduce((s, c) => s + Number(c.variant?.price ?? c.item.price) * c.quantity, 0);
  const cartCount = cart.reduce((s, c) => s + c.quantity, 0);

  function addToCart(item: MenuItem, variant?: MenuItemVariant) {
    if (!item.is_available) return;
    if (!activeVisitId) {
      toast.error('Please ask our team to open your table first before ordering.');
      return;
    }
    const key = `${item.id}::${variant?.id || 'base'}`;
    setCart((prev) => {
      const existing = prev.find((l) => l.key === key);
      if (existing) return prev.map((l) => (l.key === key ? { ...l, quantity: l.quantity + 1 } : l));
      return [...prev, { key, item, variant, quantity: 1, note: '' }];
    });
    toast.success(`Added ${item.name}`, { duration: 900 });
  }

  async function submitRequest(type: 'call_waiter' | 'request_bill' | 'order') {
    if (!activeVisitId) {
      toast.error('No active seating session for this table yet. Please alert a server.');
      return;
    }
    if (type === 'order') {
      if (cart.length === 0) return;
      if (cartHasAlcohol && !ageConfirmed) {
        toast.error('Please confirm you are of legal drinking age to request alcohol items.');
        return;
      }
    }

    setSubmitting(true);
    try {
      await callPosApi('guest/request', {
        method: 'POST',
        skipAuth: true,
        body: {
          qr_token: qrToken,
          visit_id: activeVisitId,
          request_type: type,
          age_confirmed: cartHasAlcohol && ageConfirmed,
          payload:
            type === 'order'
              ? {
                  note: orderNote.trim(),
                  items: cart.map((c) => ({
                    menu_item_id: c.item.id,
                    variant_id: c.variant?.id || null,
                    quantity: c.quantity,
                    special_instructions: c.note,
                  })),
                }
              : { note: type === 'request_bill' ? 'Guest requested bill' : 'Guest requested server assistance' },
        },
      });

      if (type === 'order') {
        toast.success('Order request sent! Our staff will confirm and forward it to the kitchen/bar.');
        setCart([]);
        setOrderNote('');
        setCartOpen(false);
        setOrdersOpen(true);
      } else if (type === 'call_waiter') {
        toast.success('Server notified — someone will be right with you!');
      } else {
        toast.success('Bill request sent to our team.');
      }
      queryClient.invalidateQueries({ queryKey: ['guest-orders', qrToken, activeVisitId] });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to send request');
    } finally {
      setSubmitting(false);
    }
  }

  async function submitFeedback() {
    if (!activeVisitId) return;
    setSubmitting(true);
    try {
      await callPosApi('guest/feedback', {
        method: 'POST',
        skipAuth: true,
        body: { qr_token: qrToken, visit_id: activeVisitId, rating, comments },
      });
      toast.success('Thank you for your feedback!');
      setFeedbackOpen(false);
      setComments('');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to submit feedback');
    } finally {
      setSubmitting(false);
    }
  }

  if (isLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background p-6">
        <div className="pos-surface max-w-sm w-full p-8 text-center space-y-3">
          <AlertTriangle className="mx-auto h-10 w-10 text-amber-600" />
          <h1 className="font-display text-2xl font-semibold">Invalid Table QR</h1>
          <p className="text-sm text-muted-foreground">
            This QR code is inactive or has been rotated. Please ask your server for the current table code.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-background pb-28">
      {/* Editorial Guest Header */}
      <header className="sticky top-0 z-30 border-b bg-card/95 backdrop-blur-md">
        <div className="mx-auto max-w-2xl px-4 py-3 flex items-center justify-between gap-3">
          <LaDrizzleMark />
          <div className="text-right">
            <div className="rounded-full bg-primary/10 px-3 py-1 text-xs font-bold text-primary">
              {data.table.label}
            </div>
          </div>
        </div>

        {/* Quick service strip */}
        <div className="mx-auto max-w-2xl px-4 pb-2.5 flex items-center gap-2 overflow-x-auto custom-scrollbar">
          <Button size="sm" variant="outline" className="h-8 rounded-full text-xs gap-1.5 shrink-0" disabled={!activeVisitId || submitting} onClick={() => submitRequest('call_waiter')}>
            <Bell className="h-3.5 w-3.5 text-amber-700" /> Call Waiter
          </Button>
          <Button size="sm" variant="outline" className="h-8 rounded-full text-xs gap-1.5 shrink-0" disabled={!activeVisitId || submitting} onClick={() => submitRequest('request_bill')}>
            <Receipt className="h-3.5 w-3.5 text-primary" /> Request Bill
          </Button>
          <Button size="sm" variant="outline" className="h-8 rounded-full text-xs gap-1.5 shrink-0" disabled={!activeVisitId} onClick={() => setOrdersOpen(true)}>
            <Clock className="h-3.5 w-3.5" /> My Orders ({visitData?.orders.length || 0})
          </Button>
          <Button size="sm" variant="outline" className="h-8 rounded-full text-xs gap-1.5 shrink-0" disabled={!activeVisitId} onClick={() => setFeedbackOpen(true)}>
            <Star className="h-3.5 w-3.5 text-amber-500" /> Rate
          </Button>
        </div>
      </header>

      <main className="mx-auto max-w-2xl px-4 pt-4 space-y-4">
        {!activeVisitId && (
          <div className="rounded-xl border border-amber-400/40 bg-amber-50 p-3.5 text-xs text-amber-900">
            <strong>Browse-only mode:</strong> Please ask our team to open {data.table.label} before placing an order.
          </div>
        )}

        {/* Search & Dietary Filters */}
        <div className="space-y-2.5">
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search dishes, drinks, cocktails…"
              className="h-10 pl-9 rounded-xl bg-card"
            />
          </div>

          <div className="flex gap-1.5 overflow-x-auto custom-scrollbar pb-0.5">
            {(['all', 'veg', 'non_veg', 'vegan', 'egg'] as const).map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => setDietFilter(d)}
                className={cn(
                  'shrink-0 rounded-full border px-3 py-1 text-xs font-semibold capitalize transition-colors',
                  dietFilter === d ? 'border-primary bg-primary text-primary-foreground' : 'bg-card text-muted-foreground'
                )}
              >
                {d === 'all' ? 'All Diet' : d.replace('_', '-')}
              </button>
            ))}
          </div>

          <div className="flex gap-1.5 overflow-x-auto custom-scrollbar pb-0.5">
            <button
              type="button"
              onClick={() => setCategory('ALL')}
              className={cn(
                'shrink-0 rounded-full border px-3 py-1 text-xs font-semibold transition-colors',
                category === 'ALL' ? 'border-foreground bg-foreground text-background' : 'bg-card text-muted-foreground'
              )}
            >
              All Menu
            </button>
            {categoryList.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setCategory(cat)}
                className={cn(
                  'shrink-0 rounded-full border px-3 py-1 text-xs font-semibold whitespace-nowrap transition-colors',
                  category === cat ? 'border-foreground bg-foreground text-background' : 'bg-card text-muted-foreground'
                )}
              >
                {cat}
              </button>
            ))}
          </div>
        </div>

        {/* Menu List */}
        <div className="space-y-2.5">
          {filteredItems.map((item) => {
            const variants = item.variants || [];
            return (
              <div
                key={item.id}
                className={cn(
                  'pos-surface flex items-start justify-between gap-3 p-3.5',
                  !item.is_available && 'opacity-55'
                )}
              >
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex items-center gap-2">
                    <DietaryDot type={item.dietary_type} />
                    <span className="font-semibold text-sm text-foreground">{item.name}</span>
                    {item.is_alcohol && (
                      <span className="inline-flex items-center gap-0.5 rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-bold text-amber-800">
                        <Wine className="h-2.5 w-2.5" /> 21+
                      </span>
                    )}
                  </div>
                  {item.description && (
                    <p className="text-xs text-muted-foreground line-clamp-2">{item.description}</p>
                  )}
                  <div className="flex flex-wrap items-center gap-2 pt-0.5 text-xs">
                    <span className="font-mono-num font-bold text-primary">{formatINR(item.price)}</span>
                    {!item.is_available && (
                      <span className="rounded bg-destructive/10 px-1.5 py-0.5 text-[10px] font-bold text-destructive">
                        Sold Out
                      </span>
                    )}
                    {(item.allergens || []).map((a) => (
                      <span key={a} className="rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
                        {a}
                      </span>
                    ))}
                  </div>
                </div>

                {item.is_available && (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={!activeVisitId}
                    onClick={() => (variants.length > 0 ? setVariantItem(item) : addToCart(item))}
                    className="h-9 shrink-0 rounded-xl border-primary/40 text-primary hover:bg-primary hover:text-primary-foreground"
                  >
                    <Plus className="h-4 w-4 mr-1" /> Add
                  </Button>
                )}
              </div>
            );
          })}
        </div>
      </main>

      {/* Sticky Guest Cart Bar */}
      {cartCount > 0 && (
        <div className="fixed bottom-0 left-0 right-0 z-40 border-t bg-card/95 p-3 backdrop-blur-md">
          <div className="mx-auto max-w-2xl">
            <Button className="w-full h-12 rounded-xl justify-between px-5 font-semibold" onClick={() => setCartOpen(true)}>
              <span className="flex items-center gap-2">
                <ShoppingBag className="h-4 w-4" /> View Order ({cartCount})
              </span>
              <span className="font-mono-num">{formatINR(cartTotal)}</span>
            </Button>
          </div>
        </div>
      )}

      {/* Variant Picker */}
      <Dialog open={Boolean(variantItem)} onOpenChange={(o) => !o && setVariantItem(null)}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle className="font-display">{variantItem?.name}</DialogTitle>
            <DialogDescription>Select size or measure</DialogDescription>
          </DialogHeader>
          <div className="grid gap-2 pt-2">
            {(variantItem?.variants || []).filter((v) => v.is_available !== false).map((v) => (
              <button
                key={v.id}
                type="button"
                onClick={() => {
                  if (variantItem) addToCart(variantItem, v);
                  setVariantItem(null);
                }}
                className="flex items-center justify-between rounded-xl border p-3.5 hover:border-primary hover:bg-primary/5"
              >
                <span className="font-semibold text-sm">{v.variant_name}</span>
                <span className="font-mono-num font-bold text-primary">{formatINR(v.price)}</span>
              </button>
            ))}
          </div>
        </DialogContent>
      </Dialog>

      {/* Cart Drawer */}
      <Sheet open={cartOpen} onOpenChange={setCartOpen}>
        <SheetContent side="bottom" className="h-[85vh] rounded-t-2xl flex flex-col">
          <SheetHeader>
            <SheetTitle className="font-display">Your Order Request</SheetTitle>
          </SheetHeader>
          <div className="flex-1 overflow-y-auto py-4 space-y-3">
            {cart.map((line) => (
              <div key={line.key} className="rounded-xl border p-3 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="text-sm font-semibold">{line.item.name}</div>
                    {line.variant && <div className="text-xs text-muted-foreground">{line.variant.variant_name}</div>}
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      className="h-7 w-7 rounded-lg border flex items-center justify-center"
                      onClick={() =>
                        setCart((prev) =>
                          line.quantity <= 1
                            ? prev.filter((x) => x.key !== line.key)
                            : prev.map((x) => (x.key === line.key ? { ...x, quantity: x.quantity - 1 } : x))
                        )
                      }
                    >
                      <Minus className="h-3 w-3" />
                    </button>
                    <span className="font-mono-num text-sm font-bold w-5 text-center">{line.quantity}</span>
                    <button
                      type="button"
                      className="h-7 w-7 rounded-lg border flex items-center justify-center"
                      onClick={() =>
                        setCart((prev) => prev.map((x) => (x.key === line.key ? { ...x, quantity: x.quantity + 1 } : x)))
                      }
                    >
                      <Plus className="h-3 w-3" />
                    </button>
                  </div>
                </div>
                <Input
                  placeholder="Special instruction (optional)"
                  value={line.note}
                  onChange={(e) =>
                    setCart((prev) => prev.map((x) => (x.key === line.key ? { ...x, note: e.target.value } : x)))
                  }
                  className="h-8 text-xs"
                />
              </div>
            ))}
            <Textarea
              placeholder="Any dietary allergies or table notes?"
              value={orderNote}
              onChange={(e) => setOrderNote(e.target.value)}
              rows={2}
            />
            {cartHasAlcohol && (
              <label className="flex items-start gap-2.5 rounded-xl border border-amber-400/50 bg-amber-50 p-3 text-xs text-amber-950 cursor-pointer">
                <Checkbox checked={ageConfirmed} onCheckedChange={(c) => setAgeConfirmed(Boolean(c))} className="mt-0.5" />
                <span>I confirm that I am of legal drinking age to order alcoholic beverages.</span>
              </label>
            )}
          </div>
          <div className="border-t pt-3 space-y-2.5">
            <div className="flex justify-between text-sm font-bold">
              <span>Estimated Subtotal (pre-tax)</span>
              <span className="font-mono-num">{formatINR(cartTotal)}</span>
            </div>
            <p className="text-[11px] text-muted-foreground">
              Final taxes and bill are calculated by our POS upon staff confirmation.
            </p>
            <Button
              className="w-full h-12 font-semibold"
              disabled={submitting || (cartHasAlcohol && !ageConfirmed)}
              onClick={() => submitRequest('order')}
            >
              {submitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Send Request to Server
            </Button>
          </div>
        </SheetContent>
      </Sheet>

      {/* Active Visit Order Tracker */}
      <Sheet open={ordersOpen} onOpenChange={setOrdersOpen}>
        <SheetContent side="bottom" className="h-[75vh] rounded-t-2xl flex flex-col">
          <SheetHeader>
            <SheetTitle className="font-display">Your Table Orders</SheetTitle>
          </SheetHeader>
          <div className="flex-1 overflow-y-auto py-4 space-y-3">
            {(visitData?.requests || []).filter((r) => r.status === 'pending').map((r) => (
              <div key={r.id} className="rounded-xl border border-amber-300 bg-amber-50/60 p-3 text-xs flex justify-between items-center">
                <span className="font-semibold capitalize">{r.request_type.replace('_', ' ')} Request</span>
                <span className="rounded-full bg-amber-200 px-2 py-0.5 text-[10px] font-bold uppercase text-amber-900">
                  Awaiting Staff
                </span>
              </div>
            ))}
            {(visitData?.orders || []).map((o) => (
              <div key={o.id} className="pos-surface p-3.5 space-y-2">
                <div className="flex justify-between items-center text-xs">
                  <span className="font-mono-num font-bold">Order #{o.order_number}</span>
                  <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-bold uppercase text-primary">
                    {o.status}
                  </span>
                </div>
                <div className="space-y-1 text-xs">
                  {o.items.map((it, idx) => (
                    <div key={idx} className="flex justify-between">
                      <span>{it.quantity}× {it.name}{it.variant_name ? ` (${it.variant_name})` : ''}</span>
                      <span className="capitalize text-muted-foreground">{it.status}</span>
                    </div>
                  ))}
                </div>
              </div>
            ))}
            {(visitData?.orders || []).length === 0 && (visitData?.requests || []).length === 0 && (
              <div className="text-center text-sm text-muted-foreground py-12">
                No orders yet for this visit.
              </div>
            )}
          </div>
        </SheetContent>
      </Sheet>

      {/* Feedback Dialog */}
      <Dialog open={feedbackOpen} onOpenChange={setFeedbackOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle className="font-display">Rate Your Visit</DialogTitle>
            <DialogDescription>Help us make La Drizzle even better.</DialogDescription>
          </DialogHeader>
          <div className="space-y-4 pt-2">
            <div className="flex justify-center gap-2">
              {[1, 2, 3, 4, 5].map((n) => (
                <button key={n} type="button" onClick={() => setRating(n)} className="p-1">
                  <Star className={cn('h-8 w-8', n <= rating ? 'fill-amber-400 text-amber-500' : 'text-muted-foreground/30')} />
                </button>
              ))}
            </div>
            <Textarea value={comments} onChange={(e) => setComments(e.target.value)} placeholder="Tell us what you loved…" rows={3} />
            <Button className="w-full" disabled={submitting} onClick={submitFeedback}>
              Submit Feedback
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
