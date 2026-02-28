import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import type { OrderWithItems, MenuItem } from '@/types/database';
import { useAuth } from '@/hooks/useAuth';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { toast } from 'sonner';
import {
  LogOut, LayoutDashboard, Receipt, UtensilsCrossed, Plus, Pencil, Trash2, DollarSign, ChefHat,
} from 'lucide-react';
import { cn } from '@/lib/utils';

type Tab = 'orders' | 'menu';

export default function Billing() {
  const { signOut } = useAuth();
  const [tab, setTab] = useState<Tab>('orders');

  const sidebarItems = [
    { id: 'orders' as Tab, label: 'Orders & Billing', icon: Receipt },
    { id: 'menu' as Tab, label: 'Menu Management', icon: UtensilsCrossed },
  ];

  return (
    <div className="flex h-screen bg-background">
      {/* Sidebar */}
      <aside className="flex w-64 flex-col bg-sidebar border-r border-sidebar-border">
        <div className="flex items-center gap-2 p-5">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-sidebar-primary">
            <ChefHat className="h-5 w-5 text-sidebar-primary-foreground" />
          </div>
          <div>
            <h1 className="font-display text-lg font-bold text-sidebar-foreground">La Drizzle</h1>
            <p className="text-[10px] uppercase tracking-widest text-sidebar-foreground/50">Admin Panel</p>
          </div>
        </div>
        <nav className="flex-1 space-y-1 px-3">
          {sidebarItems.map((item) => (
            <button
              key={item.id}
              onClick={() => setTab(item.id)}
              className={cn(
                'flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors',
                tab === item.id
                  ? 'bg-sidebar-accent text-sidebar-primary'
                  : 'text-sidebar-foreground/70 hover:bg-sidebar-accent/50 hover:text-sidebar-foreground'
              )}
            >
              <item.icon className="h-4 w-4" />
              {item.label}
            </button>
          ))}
        </nav>
        <div className="border-t border-sidebar-border p-3">
          <Button variant="ghost" size="sm" className="w-full justify-start text-sidebar-foreground/70" onClick={signOut}>
            <LogOut className="mr-2 h-4 w-4" /> Sign Out
          </Button>
        </div>
      </aside>

      {/* Main */}
      <main className="flex-1 overflow-auto p-6">
        {tab === 'orders' ? <OrdersPanel /> : <MenuPanel />}
      </main>
    </div>
  );
}

function OrdersPanel() {
  const queryClient = useQueryClient();

  const { data: orders = [] } = useQuery({
    queryKey: ['billing-orders'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('orders')
        .select('*, order_items(*, menu_items(*)), tables(*)')
        .in('status', ['pending', 'preparing', 'ready', 'served'])
        .order('created_at', { ascending: false });
      if (error) throw error;
      return (data || []).map((o: any) => ({
        ...o,
        table: o.tables,
        order_items: (o.order_items || []).map((oi: any) => ({ ...oi, menu_item: oi.menu_items })),
      })) as OrderWithItems[];
    },
  });

  async function settleTable(order: OrderWithItems) {
    try {
      await supabase.from('orders').update({ status: 'paid' }).eq('id', order.id);
      await supabase.from('tables').update({ status: 'available' }).eq('id', order.table_id);
      queryClient.invalidateQueries({ queryKey: ['billing-orders'] });
      queryClient.invalidateQueries({ queryKey: ['tables'] });
      toast.success(`Table ${order.table?.number} settled — $${order.total.toFixed(2)}`);
    } catch {
      toast.error('Failed to settle');
    }
  }

  return (
    <div>
      <div className="mb-6 flex items-center gap-3">
        <LayoutDashboard className="h-6 w-6 text-primary" />
        <h2 className="font-display text-2xl font-bold">Active Orders</h2>
      </div>
      {orders.length === 0 && <p className="text-muted-foreground">No active orders</p>}
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {orders.map((order) => (
          <div key={order.id} className="pos-surface p-4">
            <div className="mb-3 flex items-center justify-between">
              <span className="text-lg font-bold">Table {order.table?.number}</span>
              <span className={cn(
                'rounded-full px-2 py-0.5 text-xs font-bold',
                order.status === 'ready' ? 'bg-kds-success/20 text-kds-success' :
                order.status === 'preparing' ? 'bg-kds-warning/20 text-kds-warning' :
                'bg-muted text-muted-foreground'
              )}>
                {order.status}
              </span>
            </div>
            <div className="space-y-1 mb-3 text-sm">
              {order.order_items.map((item) => (
                <div key={item.id} className="flex justify-between">
                  <span>{item.quantity}× {item.menu_item?.name}</span>
                  <span className="text-muted-foreground">${((item.menu_item?.price || 0) * item.quantity).toFixed(2)}</span>
                </div>
              ))}
            </div>
            <div className="border-t pt-2 space-y-0.5 text-sm">
              <div className="flex justify-between"><span className="text-muted-foreground">Subtotal</span><span>${Number(order.subtotal).toFixed(2)}</span></div>
              <div className="flex justify-between"><span className="text-muted-foreground">Tax</span><span>${Number(order.tax).toFixed(2)}</span></div>
              <div className="flex justify-between font-bold text-base"><span>Total</span><span>${Number(order.total).toFixed(2)}</span></div>
            </div>
            <Button onClick={() => settleTable(order)} className="mt-3 w-full gap-2 touch-target">
              <DollarSign className="h-4 w-4" /> Settle Table
            </Button>
          </div>
        ))}
      </div>
    </div>
  );
}

function MenuPanel() {
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState<MenuItem | null>(null);
  const [name, setName] = useState('');
  const [category, setCategory] = useState('');
  const [price, setPrice] = useState('');

  const { data: items = [] } = useQuery({
    queryKey: ['admin-menu'],
    queryFn: async () => {
      const { data, error } = await supabase.from('menu_items').select('*').order('category').order('name');
      if (error) throw error;
      return data as MenuItem[];
    },
  });

  function startEdit(item: MenuItem) {
    setEditing(item);
    setName(item.name);
    setCategory(item.category);
    setPrice(item.price.toString());
  }

  function resetForm() {
    setEditing(null);
    setName('');
    setCategory('');
    setPrice('');
  }

  async function handleSave() {
    if (!name || !category || !price) { toast.error('All fields required'); return; }
    const payload = { name, category, price: parseFloat(price) };

    if (editing) {
      // Optimistic update
      queryClient.setQueryData<MenuItem[]>(['admin-menu'], (old) =>
        old?.map((i) => (i.id === editing.id ? { ...i, ...payload } : i))
      );
      const { error } = await supabase.from('menu_items').update(payload).eq('id', editing.id);
      if (error) { toast.error(error.message); queryClient.invalidateQueries({ queryKey: ['admin-menu'] }); }
      else toast.success('Item updated');
    } else {
      const { error } = await supabase.from('menu_items').insert({ ...payload, is_available: true });
      if (error) toast.error(error.message);
      else toast.success('Item added');
    }
    queryClient.invalidateQueries({ queryKey: ['admin-menu'] });
    resetForm();
  }

  async function handleDelete(id: string) {
    queryClient.setQueryData<MenuItem[]>(['admin-menu'], (old) => old?.filter((i) => i.id !== id));
    const { error } = await supabase.from('menu_items').delete().eq('id', id);
    if (error) { toast.error(error.message); queryClient.invalidateQueries({ queryKey: ['admin-menu'] }); }
    else toast.success('Item deleted');
  }

  const categories = [...new Set(items.map((i) => i.category))];

  return (
    <div>
      <div className="mb-6 flex items-center gap-3">
        <UtensilsCrossed className="h-6 w-6 text-primary" />
        <h2 className="font-display text-2xl font-bold">Menu Management</h2>
      </div>

      {/* Add/Edit Form */}
      <div className="pos-surface mb-6 p-4">
        <h3 className="mb-3 font-semibold">{editing ? 'Edit Item' : 'Add New Item'}</h3>
        <div className="flex flex-wrap gap-3">
          <div className="flex-1 min-w-[150px]">
            <Label>Name</Label>
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Wagyu Burger" />
          </div>
          <div className="w-40">
            <Label>Category</Label>
            <Input value={category} onChange={(e) => setCategory(e.target.value)} placeholder="Mains" />
          </div>
          <div className="w-28">
            <Label>Price</Label>
            <Input type="number" step="0.01" value={price} onChange={(e) => setPrice(e.target.value)} placeholder="28.00" />
          </div>
          <div className="flex items-end gap-2">
            <Button onClick={handleSave} className="gap-1">
              {editing ? <Pencil className="h-3 w-3" /> : <Plus className="h-3 w-3" />}
              {editing ? 'Save' : 'Add'}
            </Button>
            {editing && <Button variant="ghost" onClick={resetForm}>Cancel</Button>}
          </div>
        </div>
      </div>

      {/* Items List */}
      {categories.map((cat) => (
        <div key={cat} className="mb-4">
          <h3 className="mb-2 text-xs font-bold uppercase tracking-widest text-muted-foreground">{cat}</h3>
          <div className="space-y-1">
            {items.filter((i) => i.category === cat).map((item) => (
              <div key={item.id} className="flex items-center gap-3 rounded-lg bg-card p-3 border">
                <div className="flex-1">
                  <span className="font-medium">{item.name}</span>
                  <span className="ml-2 text-sm font-bold text-primary">${item.price.toFixed(2)}</span>
                </div>
                <div className="flex gap-1">
                  <Button size="sm" variant="ghost" onClick={() => startEdit(item)}>
                    <Pencil className="h-3 w-3" />
                  </Button>
                  <Button size="sm" variant="ghost" className="text-destructive" onClick={() => handleDelete(item.id)}>
                    <Trash2 className="h-3 w-3" />
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
