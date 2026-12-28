import { useState } from 'react';
import { useCartStore, getCartItemKey } from '@/stores/cartStore';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { toast } from 'sonner';
import {
  ChefHat,
  Clock,
  Loader2,
  Minus,
  Plus,
  Send,
  ShoppingBag,
  Trash2,
  Wine,
} from 'lucide-react';
import { calculateDynamicTaxes } from '@/lib/taxCalculations';
import { createIdempotencyKey, formatINR, PosApiError } from '@/lib/posApi';
import { enqueueOfflineAction } from '@/lib/offlineQueue';
import type { OrderType, OrderWithItems, RestaurantSettings, RestaurantTable, TaxProfile, TaxRate } from '@/types/database';
import { cn } from '@/lib/utils';

interface CartProps {
  tables: RestaurantTable[];
  activeOrders: OrderWithItems[];
  taxProfiles: TaxProfile[];
  taxRates: TaxRate[];
  settings: RestaurantSettings | null;
  submitOrder: (body: Record<string, unknown>) => Promise<{ order: OrderWithItems; tickets: Array<{ ticket_type: string; ticket_number: number }> }>;
  onSuccess?: () => void;
}

export function Cart({
  tables,
  activeOrders,
  taxProfiles,
  taxRates,
  settings,
  submitOrder,
  onSuccess,
}: CartProps) {
  const {
    items,
    selectedTableId,
    orderType,
    orderNotes,
    customerName,
    customerPhone,
    deliveryAddress,
    setOrderType,
    setOrderNotes,
    setCustomerInfo,
    updateQuantity,
    updateInstructions,
    removeItem,
    clearCart,
  } = useCartStore();

  const [sending, setSending] = useState(false);
  const [tab, setTab] = useState<'cart' | 'rounds'>('cart');

  const selectedTable = tables.find((t) => t.id === selectedTableId);
  const tableOrders = selectedTableId
    ? activeOrders.filter((o) => o.table_id === selectedTableId)
    : [];

  const taxPreview = calculateDynamicTaxes(
    items,
    'none',
    0,
    taxProfiles,
    taxRates,
    settings?.default_tax_profile_id
  );

  async function handleSubmit(hold = false) {
    if (orderType === 'dine_in' && !selectedTableId) {
      toast.error('Select a table first');
      return;
    }
    if (items.length === 0) {
      toast.error('Add at least one item');
      return;
    }

    const idempotencyKey = createIdempotencyKey();
    const payload = {
      table_id: orderType === 'dine_in' ? selectedTableId : null,
      order_type: orderType,
      source: 'pos',
      idempotency_key: idempotencyKey,
      notes: orderNotes.trim() || null,
      customer_name: customerName.trim() || null,
      customer_phone: customerPhone.trim() || null,
      delivery_address: orderType === 'delivery' ? deliveryAddress.trim() || null : null,
      hold,
      items: items.map((i) => ({
        menu_item_id: i.menu_item.id,
        variant_id: i.variant?.id || null,
        quantity: i.quantity,
        special_instructions: i.special_instructions || '',
        addons: (i.addons || []).map((a) => ({ addon_id: a.id, quantity: 1 })),
      })),
    };

    setSending(true);
    try {
      const res = await submitOrder(payload);
      const ticketsSummary = (res.tickets || [])
        .map((t) => `${t.ticket_type} #${t.ticket_number}`)
        .join(' · ');
      toast.success(
        hold
          ? `Order #${res.order.order_number || ''} held`
          : `Sent! ${ticketsSummary || `Order #${res.order.order_number || ''}`}`,
        { duration: 3000 }
      );
      clearCart(true);
      onSuccess?.();
    } catch (err) {
      if (err instanceof PosApiError && err.code === 'NETWORK_ERROR' && !hold) {
        enqueueOfflineAction('staff/order/submit', payload);
        toast.warning('Offline: order queued for sync. Verify once connection returns.');
        clearCart(true);
      } else {
        toast.error(err instanceof Error ? err.message : 'Failed to submit order');
      }
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="pos-surface flex h-full flex-col overflow-hidden">
      {/* Mode Switcher */}
      <div className="border-b p-3 space-y-2.5">
        <div className="grid grid-cols-3 rounded-lg bg-muted p-1 gap-1">
          {(['dine_in', 'takeaway', 'delivery'] as OrderType[]).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setOrderType(t)}
              className={cn(
                'rounded-md py-1.5 text-[11px] font-semibold uppercase tracking-wide transition-colors',
                orderType === t ? 'bg-card text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground'
              )}
            >
              {t === 'dine_in' ? 'Dine-In' : t === 'takeaway' ? 'Takeaway' : 'Delivery'}
            </button>
          ))}
        </div>

        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="text-sm font-semibold truncate">
              {orderType === 'dine_in'
                ? selectedTable
                  ? selectedTable.label || `Table ${selectedTable.number}`
                  : 'No table selected'
                : orderType === 'takeaway'
                ? 'Takeaway Order'
                : 'Delivery Order'}
            </div>
            {tableOrders.length > 0 && orderType === 'dine_in' && (
              <div className="text-[11px] text-amber-700 font-medium">
                {tableOrders.length} active round{tableOrders.length > 1 ? 's' : ''} ·{' '}
                {formatINR(tableOrders.reduce((s, o) => s + Number(o.total || 0), 0))}
              </div>
            )}
          </div>
          {orderType === 'dine_in' && tableOrders.length > 0 && (
            <div className="flex rounded-lg border p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => setTab('cart')}
                className={cn('px-2 py-1 rounded-md font-semibold', tab === 'cart' ? 'bg-primary text-primary-foreground' : 'text-muted-foreground')}
              >
                New
              </button>
              <button
                type="button"
                onClick={() => setTab('rounds')}
                className={cn('px-2 py-1 rounded-md font-semibold', tab === 'rounds' ? 'bg-primary text-primary-foreground' : 'text-muted-foreground')}
              >
                Prior ({tableOrders.length})
              </button>
            </div>
          )}
        </div>
      </div>

      {tab === 'rounds' && orderType === 'dine_in' ? (
        <div className="flex-1 overflow-y-auto p-3 space-y-2.5 custom-scrollbar">
          {tableOrders.map((o) => (
            <div key={o.id} className="rounded-xl border bg-muted/30 p-3 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-mono-num font-bold">Order #{o.order_number || o.id.slice(0, 6)}</span>
                <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-bold uppercase text-primary">
                  {o.status}
                </span>
              </div>
              <div className="space-y-1 text-xs">
                {o.order_items
                  .filter((oi) => !oi.is_void)
                  .map((oi) => (
                    <div key={oi.id} className="flex justify-between gap-2">
                      <span className="truncate">
                        {oi.quantity}× {oi.item_name_snapshot || 'Item'}
                        {oi.variant_name ? ` (${oi.variant_name})` : ''}
                      </span>
                      <span className="font-mono-num shrink-0 text-muted-foreground">
                        {formatINR(Number(oi.unit_price || 0) * oi.quantity)}
                      </span>
                    </div>
                  ))}
              </div>
              <div className="flex justify-between border-t pt-1.5 text-xs font-bold">
                <span>Round Total</span>
                <span className="font-mono-num">{formatINR(o.total)}</span>
              </div>
            </div>
          ))}
        </div>
      ) : (
        <>
          {/* Cart Items */}
          <div className="flex-1 overflow-y-auto p-3 space-y-2 custom-scrollbar">
            {orderType !== 'dine_in' && (
              <div className="space-y-2 pb-2 mb-2 border-b">
                <Input
                  placeholder="Guest name (optional)"
                  value={customerName}
                  onChange={(e) => setCustomerInfo({ name: e.target.value })}
                  className="h-8 text-xs"
                />
                <Input
                  placeholder="Phone (optional)"
                  value={customerPhone}
                  onChange={(e) => setCustomerInfo({ phone: e.target.value })}
                  className="h-8 text-xs"
                />
                {orderType === 'delivery' && (
                  <Input
                    placeholder="Delivery address"
                    value={deliveryAddress}
                    onChange={(e) => setCustomerInfo({ address: e.target.value })}
                    className="h-8 text-xs"
                  />
                )}
              </div>
            )}

            {items.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-12 text-center text-muted-foreground">
                <ShoppingBag className="h-8 w-8 mb-2 opacity-25" />
                <p className="text-sm font-medium">Cart is empty</p>
                <p className="text-xs opacity-75 mt-0.5">Tap any menu item to begin</p>
              </div>
            ) : (
              items.map((item) => {
                const key = getCartItemKey(item);
                const unitPrice = Number(item.variant?.price ?? item.menu_item.price ?? 0);
                const addonTotal = (item.addons || []).reduce((s, a) => s + Number(a.price), 0);
                const isBar = item.menu_item.station === 'bar' || item.menu_item.is_alcohol;
                return (
                  <div key={key} className="rounded-xl border bg-background/70 p-2.5 space-y-1.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          {isBar ? (
                            <Wine className="h-3 w-3 shrink-0 text-amber-700" />
                          ) : (
                            <ChefHat className="h-3 w-3 shrink-0 text-emerald-700" />
                          )}
                          <span className="text-xs font-semibold truncate">{item.menu_item.name}</span>
                        </div>
                        {item.variant && (
                          <div className="text-[11px] text-muted-foreground">{item.variant.variant_name}</div>
                        )}
                        {(item.addons || []).length > 0 && (
                          <div className="text-[10px] text-muted-foreground">
                            + {(item.addons || []).map((a) => a.name).join(', ')}
                          </div>
                        )}
                      </div>
                      <span className="font-mono-num text-xs font-bold shrink-0">
                        {formatINR((unitPrice + addonTotal) * item.quantity)}
                      </span>
                    </div>

                    <div className="flex items-center justify-between gap-2">
                      <Input
                        value={item.special_instructions}
                        onChange={(e) => updateInstructions(key, e.target.value)}
                        placeholder="Note…"
                        className="h-7 text-[11px] flex-1 bg-card"
                      />
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => updateQuantity(key, item.quantity - 1)}
                          className="flex h-7 w-7 items-center justify-center rounded-lg border bg-card hover:bg-muted active:scale-95"
                        >
                          <Minus className="h-3 w-3" />
                        </button>
                        <span className="w-5 text-center font-mono-num text-xs font-bold">{item.quantity}</span>
                        <button
                          type="button"
                          onClick={() => updateQuantity(key, item.quantity + 1)}
                          className="flex h-7 w-7 items-center justify-center rounded-lg border bg-card hover:bg-muted active:scale-95"
                        >
                          <Plus className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => removeItem(key)}
                          className="flex h-7 w-7 items-center justify-center rounded-lg text-muted-foreground hover:text-destructive"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })
            )}

            {items.length > 0 && (
              <Input
                value={orderNotes}
                onChange={(e) => setOrderNotes(e.target.value)}
                placeholder="Whole order note (optional)"
                className="h-8 text-xs"
              />
            )}
          </div>

          {/* Totals & Actions */}
          <div className="border-t bg-muted/20 p-3 space-y-2.5">
            <div className="space-y-1 text-xs">
              <div className="flex justify-between">
                <span className="text-muted-foreground">Subtotal</span>
                <span className="font-mono-num font-medium">{formatINR(taxPreview.subtotal)}</span>
              </div>
              {taxPreview.totalTax > 0 && (
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Est. Tax (configured)</span>
                  <span className="font-mono-num font-medium">{formatINR(taxPreview.totalTax)}</span>
                </div>
              )}
              <div className="flex justify-between text-sm font-bold pt-1 border-t">
                <span>Est. Total</span>
                <span className="font-mono-num text-primary">{formatINR(taxPreview.grandTotal)}</span>
              </div>
            </div>

            <div className="flex gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={sending || items.length === 0}
                onClick={() => handleSubmit(true)}
                className="h-11 px-3 gap-1"
              >
                <Clock className="h-3.5 w-3.5" /> Hold
              </Button>
              <Button
                type="button"
                disabled={sending || items.length === 0 || (orderType === 'dine_in' && !selectedTableId)}
                onClick={() => handleSubmit(false)}
                className="h-11 flex-1 gap-2 font-semibold"
              >
                {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                Send KOT / BOT
              </Button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
