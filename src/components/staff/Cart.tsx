import { useCartStore } from '@/stores/cartStore';
import { Button } from '@/components/ui/button';
import { supabase } from '@/integrations/supabase/client';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { useState } from 'react';
import { Minus, Plus, Send, Trash2 } from 'lucide-react';

export function Cart() {
  const { items, selectedTableId, clearCart, updateQuantity, removeItem, getSubtotal, getTax, getTotal } = useCartStore();
  const queryClient = useQueryClient();
  const [sending, setSending] = useState(false);

  async function handleSendToKitchen() {
    if (!selectedTableId || items.length === 0) return;
    setSending(true);

    const subtotal = getSubtotal();
    const tax = getTax();
    const total = getTotal();

    // Optimistic: invalidate tables
    queryClient.invalidateQueries({ queryKey: ['tables'] });

    try {
      const { data: session } = await supabase.auth.getSession();
      const userId = session.session?.user?.id;

      // Insert order
      const { data: order, error: orderError } = await supabase
        .from('orders')
        .insert({
          table_id: selectedTableId,
          status: 'pending',
          subtotal,
          tax,
          total,
          created_by: userId,
        })
        .select()
        .single();

      if (orderError) throw orderError;

      // Insert order items
      const orderItems = items.map((i) => ({
        order_id: order.id,
        menu_item_id: i.menu_item.id,
        quantity: i.quantity,
        special_instructions: i.special_instructions,
        status: 'pending' as const,
      }));

      const { error: itemsError } = await supabase.from('order_items').insert(orderItems);
      if (itemsError) throw itemsError;

      // Update table status
      await supabase.from('tables').update({ status: 'occupied' }).eq('id', selectedTableId);

      clearCart();
      queryClient.invalidateQueries({ queryKey: ['orders'] });
      queryClient.invalidateQueries({ queryKey: ['tables'] });
      toast.success('Order sent to kitchen!');
    } catch (err: any) {
      toast.error(err.message || 'Failed to send order');
    } finally {
      setSending(false);
    }
  }

  if (items.length === 0) {
    return (
      <div className="pos-surface flex flex-col items-center justify-center p-6 text-center">
        <p className="text-sm text-muted-foreground">Cart is empty</p>
        <p className="text-xs text-muted-foreground">Select a table, then add items</p>
      </div>
    );
  }

  return (
    <div className="pos-surface flex flex-col p-4">
      <h2 className="mb-3 font-display text-lg font-semibold">Current Order</h2>
      <div className="flex-1 space-y-2 overflow-auto">
        {items.map((item) => (
          <div key={item.menu_item.id} className="flex items-center gap-2 rounded-lg bg-muted/50 p-2">
            <div className="flex-1 min-w-0">
              <p className="text-sm font-medium truncate">{item.menu_item.name}</p>
              <p className="text-xs text-muted-foreground">${(item.menu_item.price * item.quantity).toFixed(2)}</p>
            </div>
            <div className="flex items-center gap-1">
              <button
                onClick={() => updateQuantity(item.menu_item.id, item.quantity - 1)}
                className="touch-target flex h-8 w-8 items-center justify-center rounded-lg bg-secondary text-secondary-foreground active:scale-95"
              >
                <Minus className="h-3 w-3" />
              </button>
              <span className="w-6 text-center text-sm font-bold">{item.quantity}</span>
              <button
                onClick={() => updateQuantity(item.menu_item.id, item.quantity + 1)}
                className="touch-target flex h-8 w-8 items-center justify-center rounded-lg bg-secondary text-secondary-foreground active:scale-95"
              >
                <Plus className="h-3 w-3" />
              </button>
              <button
                onClick={() => removeItem(item.menu_item.id)}
                className="touch-target flex h-8 w-8 items-center justify-center rounded-lg text-destructive active:scale-95"
              >
                <Trash2 className="h-3 w-3" />
              </button>
            </div>
          </div>
        ))}
      </div>
      <div className="mt-4 space-y-1 border-t pt-3">
        <div className="flex justify-between text-sm">
          <span className="text-muted-foreground">Subtotal</span>
          <span>${getSubtotal().toFixed(2)}</span>
        </div>
        <div className="flex justify-between text-sm">
          <span className="text-muted-foreground">Tax (8%)</span>
          <span>${getTax().toFixed(2)}</span>
        </div>
        <div className="flex justify-between text-base font-bold">
          <span>Total</span>
          <span>${getTotal().toFixed(2)}</span>
        </div>
      </div>
      <Button
        onClick={handleSendToKitchen}
        disabled={sending || !selectedTableId}
        className="touch-target mt-4 w-full gap-2 text-base font-semibold"
      >
        <Send className="h-4 w-4" />
        {sending ? 'Sending...' : 'Send to Kitchen'}
      </Button>
    </div>
  );
}
