import { useState, useMemo, useEffect } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import type { OrderWithItems, MenuItem, DiscountType, CartItem, PaymentMethod, TaxType } from '@/types/database';
import { useAuth } from '@/hooks/useAuth';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { toast } from 'sonner';
import {
  LogOut, LayoutDashboard, Receipt, UtensilsCrossed, Plus, Minus, Pencil, Trash2, DollarSign, ChefHat,
  FileDown, Upload, Calendar, TrendingUp, Menu,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { generateBillPDF, generateZReportPDF } from '@/lib/pdfGenerator';
import { parseMenuCSV, uploadMenuItems } from '@/lib/csvUpload';
import { calculateIndianTaxes } from '@/lib/taxCalculations';
import { format, startOfDay, endOfDay } from 'date-fns';
import * as XLSX from 'xlsx';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Sheet, SheetContent } from '@/components/ui/sheet';

type Tab = 'orders' | 'menu' | 'reports';

type EditableOrderItem = {
  orderItemId?: string;
  menuItem: MenuItem;
  quantity: number;
  specialInstructions: string;
};

function downloadBillPDF(order: OrderWithItems) {
  generateBillPDF(order);
  toast.success('PDF downloaded');
}

export default function Billing() {
  const { signOut } = useAuth();
  const [tab, setTab] = useState<Tab>('orders');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Close mobile menu when resizing to desktop
  useEffect(() => {
    const mq = window.matchMedia('(min-width: 768px)');
    const handler = () => mq.matches && setMobileMenuOpen(false);
    mq.addEventListener('change', handler);
    return () => mq.removeEventListener('change', handler);
  }, []);

  const sidebarItems = [
    { id: 'orders' as Tab, label: 'Orders & Billing', icon: Receipt },
    { id: 'menu' as Tab, label: 'Menu Management', icon: UtensilsCrossed },
    { id: 'reports' as Tab, label: 'Daily Reports', icon: TrendingUp },
  ];

  function handleNavClick(id: Tab) {
    setTab(id);
    setMobileMenuOpen(false);
  }

  return (
    <div className="flex flex-col md:flex-row h-screen bg-background">
      {/* Mobile: compact header with burger; Desktop: full sidebar */}
      <aside className="flex flex-col md:w-64 shrink-0 bg-sidebar border-b md:border-b-0 md:border-r border-sidebar-border">
        {/* Header row: logo + burger (mobile) or full (desktop) */}
        <div className="flex items-center justify-between p-3 md:p-5">
          <div className="flex items-center gap-2 min-w-0">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-sidebar-primary shrink-0">
              <ChefHat className="h-5 w-5 text-sidebar-primary-foreground" />
            </div>
            <div className="min-w-0">
              <h1 className="font-display text-lg font-bold text-sidebar-foreground truncate">La Drizzle</h1>
              <p className="text-[10px] uppercase tracking-widest text-sidebar-foreground/50 hidden md:block">Admin Panel</p>
              <p className="text-xs text-sidebar-foreground/70 truncate md:hidden">
                {sidebarItems.find((i) => i.id === tab)?.label ?? tab}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {/* Mobile: burger menu */}
            <Button
              variant="ghost"
              size="icon"
              className="md:hidden shrink-0 text-sidebar-foreground hover:bg-sidebar-accent/50"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open menu"
            >
              <Menu className="h-5 w-5" />
            </Button>
            <Button variant="outline" size="sm" className="shrink-0 text-sidebar-foreground md:hidden" onClick={() => { window.location.href = '/staff'; setMobileMenuOpen(false); }}>
              <LayoutDashboard className="h-4 w-4" />
            </Button>
            <Button variant="ghost" size="sm" className="shrink-0 text-red-500 hover:text-red-600 hover:bg-red-100 md:hidden" onClick={signOut}>
              <LogOut className="h-4 w-4" />
            </Button>
          </div>
        </div>

        {/* Mobile: Sheet with nav + actions */}
        <Sheet open={mobileMenuOpen} onOpenChange={setMobileMenuOpen}>
          <SheetContent side="left" className="w-72 p-0 bg-sidebar border-sidebar-border [&>button]:text-sidebar-foreground [&>button]:hover:bg-sidebar-accent/50">
            <div className="flex flex-col h-full pt-6">
              <div className="px-4 pb-4 border-b border-sidebar-border">
                <h2 className="font-display text-lg font-bold text-sidebar-foreground">Navigation</h2>
              </div>
              <nav className="flex-1 overflow-y-auto p-3 space-y-1">
                {sidebarItems.map((item) => (
                  <button
                    key={item.id}
                    onClick={() => handleNavClick(item.id)}
                    className={cn(
                      'flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors',
                      tab === item.id
                        ? 'bg-sidebar-accent text-sidebar-primary'
                        : 'text-sidebar-foreground/70 hover:bg-sidebar-accent/50 hover:text-sidebar-foreground'
                    )}
                  >
                    <item.icon className="h-4 w-4 shrink-0" />
                    {item.label}
                  </button>
                ))}
              </nav>
              <div className="border-t border-sidebar-border p-3 grid gap-2">
                <Button variant="outline" size="sm" className="w-full justify-start text-sidebar-foreground" onClick={() => { window.location.href = '/staff'; setMobileMenuOpen(false); }}>
                  <LayoutDashboard className="mr-2 h-4 w-4" /> Take Orders (POS)
                </Button>
                <Button variant="ghost" size="sm" className="w-full justify-start text-red-500 hover:text-red-600 hover:bg-red-100" onClick={() => { signOut(); setMobileMenuOpen(false); }}>
                  <LogOut className="mr-2 h-4 w-4" /> Sign Out
                </Button>
              </div>
            </div>
          </SheetContent>
        </Sheet>

        {/* Desktop: vertical nav + actions */}
        <nav className="hidden md:flex flex-col flex-1 px-3 pb-3 space-y-1">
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
              <item.icon className="h-4 w-4 shrink-0" />
              {item.label}
            </button>
          ))}
        </nav>
        <div className="hidden md:block border-t border-sidebar-border p-3 grid gap-2">
          <Button variant="outline" size="sm" className="w-full justify-start text-sidebar-foreground" onClick={() => window.location.href = '/staff'}>
            <LayoutDashboard className="mr-2 h-4 w-4" /> Take Orders (POS)
          </Button>
          <Button variant="ghost" size="sm" className="w-full justify-start text-red-500 hover:text-red-600 hover:bg-red-100" onClick={signOut}>
            <LogOut className="mr-2 h-4 w-4" /> Sign Out
          </Button>
        </div>
      </aside>

      <main className="flex-1 overflow-auto p-4 md:p-6 min-w-0">
        {tab === 'orders' ? <OrdersPanel /> : tab === 'menu' ? <MenuPanel /> : <ReportsPanel />}
      </main>
    </div>
  );
}

function OrdersPanel() {
  const queryClient = useQueryClient();
  const [discountDialogOpen, setDiscountDialogOpen] = useState(false);
  const [selectedOrder, setSelectedOrder] = useState<OrderWithItems | null>(null);
  const [discountType, setDiscountType] = useState<DiscountType>('none');
  const [discountValue, setDiscountValue] = useState('');
  const [editDialogOpen, setEditDialogOpen] = useState(false);
  const [editOrder, setEditOrder] = useState<OrderWithItems | null>(null);
  const [editLines, setEditLines] = useState<EditableOrderItem[]>([]);
  const [paymentDialogOpen, setPaymentDialogOpen] = useState(false);
  const [settleOrder, setSettleOrder] = useState<OrderWithItems | null>(null);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('cash');

  const { data: menuItems = [] } = useQuery({
    queryKey: ['billing-menu-all'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('menu_items')
        .select('*')
        .order('category')
        .order('name');
      if (error) throw error;
      return data as MenuItem[];
    },
  });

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
        order_items: (o.order_items || []).map((oi: any) => {
          // Robust fallback: if unit_price is 0/null, try to use the variant price (if variant exists),
          // otherwise fallback to the base menu item price
          const fallbackPrice = oi.variant_id ? oi.menu_items?.menu_item_variants?.find((v: any) => v.id === oi.variant_id)?.price || oi.menu_items?.price : oi.menu_items?.price;

          return {
            ...oi,
            unit_price: oi.unit_price || fallbackPrice || 0,
            menu_item: oi.menu_items
          };
        }),
      })) as OrderWithItems[];
    },
  });

  function openDiscountDialog(order: OrderWithItems) {
    setSelectedOrder(order);
    setDiscountType(order.discount_type || 'none');
    setDiscountValue(order.discount_value?.toString() || '');
    setDiscountDialogOpen(true);
  }

  function openSettleDialog(order: OrderWithItems) {
    setSettleOrder(order);
    setPaymentMethod(order.payment_method || 'cash');
    setPaymentDialogOpen(true);
  }

  function openEditDialog(order: OrderWithItems) {
    setEditOrder(order);
    const lines: EditableOrderItem[] = order.order_items
      .filter((item) => !item.is_void)
      .map((item) => ({
        orderItemId: item.id,
        menuItem: item.menu_item!,
        quantity: item.quantity,
        specialInstructions: item.special_instructions,
      }));
    setEditLines(lines);
    setEditDialogOpen(true);
  }

  function updateLineQuantity(index: number, quantity: number) {
    setEditLines((prev) => {
      if (quantity <= 0) {
        return prev.filter((_, i) => i !== index);
      }
      return prev.map((line, i) =>
        i === index ? { ...line, quantity } : line
      );
    });
  }

  function updateLineInstructions(index: number, instructions: string) {
    setEditLines((prev) =>
      prev.map((line, i) =>
        i === index ? { ...line, specialInstructions: instructions } : line
      )
    );
  }

  function removeLine(index: number) {
    setEditLines((prev) => prev.filter((_, i) => i !== index));
  }

  function handleAddMenuItem(menuItemId: string) {
    const item = menuItems.find((m) => m.id === menuItemId);
    if (!item) return;

    setEditLines((prev) => {
      const existingIndex = prev.findIndex((line) => line.menuItem.id === item.id && !line.orderItemId);
      if (existingIndex !== -1) {
        return prev.map((line, i) =>
          i === existingIndex ? { ...line, quantity: line.quantity + 1 } : line
        );
      }
      return [
        ...prev,
        {
          menuItem: item,
          quantity: 1,
          specialInstructions: '',
        },
      ];
    });
  }

  async function saveOrderEdits() {
    if (!editOrder) return;
    if (editLines.length === 0) {
      toast.error('Order must have at least one item');
      return;
    }

    try {
      const user = null;

      const originalItems = editOrder.order_items.filter((i) => !i.is_void);
      const currentById = new Map<string, EditableOrderItem>();
      editLines.forEach((line) => {
        if (line.orderItemId) currentById.set(line.orderItemId, line);
      });

      const voidIds: string[] = [];
      const changes: { orderItemId: string; line: EditableOrderItem }[] = [];

      for (const original of originalItems) {
        const line = currentById.get(original.id);
        if (!line) {
          voidIds.push(original.id);
        } else if (
          line.quantity !== original.quantity ||
          line.specialInstructions !== original.special_instructions
        ) {
          changes.push({ orderItemId: original.id, line });
        }
      }

      const newLines = editLines.filter((line) => !line.orderItemId);

      // Apply voids
      for (const id of voidIds) {
        const { error } = await supabase
          .from('order_items')
          .update({
            is_void: true,
            voided_at: new Date().toISOString(),
            voided_by: user?.id ?? null,
            void_reason: 'Edited from billing screen',
          } as any)
          .eq('id', id);
        if (error) throw error;
      }

      // Apply quantity/instruction changes
      for (const change of changes) {
        const { error } = await supabase
          .from('order_items')
          .update({
            quantity: change.line.quantity,
            special_instructions: change.line.specialInstructions,
          } as any)
          .eq('id', change.orderItemId);
        if (error) throw error;
      }

      // Insert new items
      if (newLines.length > 0) {
        const insertPayload = newLines.map((line) => ({
          order_id: editOrder.id,
          menu_item_id: line.menuItem.id,
          quantity: line.quantity,
          unit_price: line.menuItem.price,
          special_instructions: line.specialInstructions,
          status: 'pending' as const,
          is_void: false,
          tax_type: line.menuItem.tax_type,
        }));
        const { error } = await supabase
          .from('order_items')
          .insert(insertPayload as any);
        if (error) throw error;
      }

      // Recalculate totals with existing discount
      const cartItems: CartItem[] = editLines.map((line) => ({
        menu_item: line.menuItem,
        quantity: line.quantity,
        special_instructions: line.specialInstructions,
      }));

      const taxes = calculateIndianTaxes(
        cartItems,
        editOrder.discount_type || 'none',
        editOrder.discount_value || 0
      );

      const { error: orderError } = await supabase
        .from('orders')
        .update({
          subtotal: taxes.subtotal,
          discount_type: editOrder.discount_type,
          discount_value: editOrder.discount_value,
          discount_amount: taxes.discountAmount,
          cgst: taxes.cgst,
          sgst: taxes.sgst,
          vat: taxes.vat,
          tax: taxes.totalTax,
          total: taxes.grandTotal,
        } as any)
        .eq('id', editOrder.id);

      if (orderError) throw orderError;

      queryClient.invalidateQueries({ queryKey: ['billing-orders'] });
      queryClient.invalidateQueries({ queryKey: ['kds-orders'] });
      toast.success('Order updated');
      setEditDialogOpen(false);
      setEditOrder(null);
    } catch (error) {
      console.error(error);
      toast.error('Failed to update order');
    }
  }

  async function applyDiscount() {
    if (!selectedOrder) return;

    const discVal = parseFloat(discountValue) || 0;

    const cartItems = selectedOrder.order_items
      .filter(item => !item.is_void)
      .map(item => ({
        menu_item: item.menu_item!,
        variant: item.variant_id ? { id: item.variant_id, menu_item_id: item.menu_item_id, variant_name: item.variant_name!, price: item.unit_price, created_at: '' } : undefined,
        quantity: item.quantity,
        special_instructions: item.special_instructions,
      }));

    const taxes = calculateIndianTaxes(cartItems, discountType, discVal);

    try {
      const { error } = await supabase
        .from('orders')
        .update({
          discount_type: discountType,
          discount_value: discVal,
          discount_amount: taxes.discountAmount,
          subtotal: taxes.subtotal,
          cgst: taxes.cgst,
          sgst: taxes.sgst,
          vat: taxes.vat,
          tax: taxes.totalTax,
          total: taxes.grandTotal,
        })
        .eq('id', selectedOrder.id);

      if (error) throw error;

      queryClient.invalidateQueries({ queryKey: ['billing-orders'] });
      toast.success('Discount applied');
      setDiscountDialogOpen(false);
    } catch (error) {
      toast.error('Failed to apply discount');
    }
  }

  async function settleTable(order: OrderWithItems, method: PaymentMethod) {
    try {
      const user = null;

      // Find all active orders for this table
      const { data: activeOrders } = await supabase
        .from('orders')
        .select('id, total')
        .eq('table_id', order.table_id)
        .in('status', ['pending', 'preparing', 'ready', 'served']);

      if (activeOrders && activeOrders.length > 0) {
        const orderIds = activeOrders.map(o => o.id);
        const combinedTotal = activeOrders.reduce((sum, o) => sum + Number(o.total || 0), 0);

        // Update all active orders for this table to paid
        await supabase
          .from('orders')
          .update({
            status: 'paid',
            settled_at: new Date().toISOString(),
            settled_by: user,
            payment_method: method,
          } as any)
          .in('id', orderIds);

        // Clear the table map status
        await supabase.from('tables').update({ status: 'available' }).eq('id', order.table_id);

        queryClient.invalidateQueries({ queryKey: ['billing-orders'] });
        queryClient.invalidateQueries({ queryKey: ['tables'] });

        toast.success(`Table ${order.table?.number} settled — ₹${combinedTotal.toFixed(2)} via ${method.toUpperCase()} (${activeOrders.length} orders)`);
      }
    } catch {
      toast.error('Failed to settle');
    }
  }

  // Group orders by table ID so that multiple active orders for a single table appear as one consolidated bill
  const consolidatedOrders = useMemo(() => {
    const tableMap = new Map<string, OrderWithItems>();

    orders.forEach((o) => {
      if (!o.table_id) return;

      const existing = tableMap.get(o.table_id);
      if (existing) {
        // Merge this order into the existing one for the same table
        existing.subtotal = Number(existing.subtotal) + Number(o.subtotal);
        existing.tax = Number(existing.tax) + Number(o.tax);
        existing.total = Number(existing.total) + Number(o.total);
        existing.cgst = Number(existing.cgst) + Number(o.cgst);
        existing.sgst = Number(existing.sgst) + Number(o.sgst);
        existing.vat = Number(existing.vat) + Number(o.vat);
        existing.discount_amount = Number(existing.discount_amount) + Number(o.discount_amount);

        // Combine items
        existing.order_items = [...existing.order_items, ...o.order_items];
      } else {
        // Deep copy so we don't mutate the react-query cache
        tableMap.set(o.table_id, JSON.parse(JSON.stringify(o)));
      }
    });

    return Array.from(tableMap.values());
  }, [orders]);

  return (
    <div className="min-w-0">
      <div className="mb-4 md:mb-6 flex flex-wrap items-center gap-2 md:gap-3">
        <LayoutDashboard className="h-5 w-5 md:h-6 md:w-6 text-primary shrink-0" />
        <h2 className="font-display text-xl md:text-2xl font-bold">Active Orders</h2>
      </div>
      {consolidatedOrders.length === 0 && <p className="text-muted-foreground">No active orders</p>}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
        {consolidatedOrders.map((order) => (
          <div key={order.table_id || order.id} className="pos-surface p-4">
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
              {order.order_items.filter(item => !item.is_void).map((item) => (
                <div key={item.id} className="flex justify-between">
                  <span>{item.quantity}× {item.menu_item?.name}</span>
                  <span className="text-muted-foreground">₹{((item.unit_price || item.menu_item?.price || 0) * item.quantity).toFixed(2)}</span>
                </div>
              ))}
            </div>
            <div className="border-t pt-2 space-y-0.5 text-sm">
              <div className="flex justify-between"><span className="text-muted-foreground">Subtotal</span><span>₹{Number(order.subtotal).toFixed(2)}</span></div>
              {order.discount_amount > 0 && (
                <div className="flex justify-between text-green-600">
                  <span>Discount ({order.discount_type === 'percentage' ? order.discount_value + '%' : 'Flat'})</span>
                  <span>-₹{Number(order.discount_amount).toFixed(2)}</span>
                </div>
              )}
              {order.cgst > 0 && <div className="flex justify-between"><span className="text-muted-foreground">CGST</span><span>₹{Number(order.cgst).toFixed(2)}</span></div>}
              {order.sgst > 0 && <div className="flex justify-between"><span className="text-muted-foreground">SGST</span><span>₹{Number(order.sgst).toFixed(2)}</span></div>}
              <div className="flex justify-between font-bold text-base"><span>Total</span><span>₹{Number(order.total).toFixed(2)}</span></div>
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button onClick={() => openDiscountDialog(order)} variant="outline" size="sm" className="flex-1 min-w-[80px]">
                <Pencil className="h-3 w-3 mr-1 shrink-0" /> Discount
              </Button>
              <Button onClick={() => openEditDialog(order)} variant="outline" size="sm" className="flex-1 min-w-[80px]">
                <Pencil className="h-3 w-3 mr-1 shrink-0" /> Edit
              </Button>
              <Button onClick={() => downloadBillPDF(order)} variant="outline" size="sm" className="shrink-0">
                <FileDown className="h-4 w-4" />
              </Button>
            </div>
            <Button onClick={() => openSettleDialog(order)} className="mt-2 w-full gap-2 touch-target">
              <DollarSign className="h-4 w-4" /> Settle Table
            </Button>
          </div>
        ))}
      </div>

      <Dialog open={discountDialogOpen} onOpenChange={setDiscountDialogOpen}>
        <DialogContent className="max-h-[90vh] overflow-y-auto w-[calc(100vw-2rem)] max-w-lg">
          <DialogHeader>
            <DialogTitle>Apply Discount</DialogTitle>
            <DialogDescription>
              Add a custom discount to Table {selectedOrder?.table?.number}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-4">
            <div>
              <Label>Discount Type</Label>
              <Select value={discountType} onValueChange={(v) => setDiscountType(v as DiscountType)}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">No Discount</SelectItem>
                  <SelectItem value="flat">Flat Amount (₹)</SelectItem>
                  <SelectItem value="percentage">Percentage (%)</SelectItem>
                </SelectContent>
              </Select>
            </div>
            {discountType !== 'none' && (
              <div>
                <Label>Discount Value</Label>
                <Input
                  type="number"
                  step="0.01"
                  value={discountValue}
                  onChange={(e) => setDiscountValue(e.target.value)}
                  placeholder={discountType === 'percentage' ? 'e.g., 10' : 'e.g., 50'}
                />
              </div>
            )}
          </div>
          <div className="flex gap-2 justify-end">
            <Button variant="outline" onClick={() => setDiscountDialogOpen(false)}>Cancel</Button>
            <Button onClick={applyDiscount}>Apply Discount</Button>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={editDialogOpen} onOpenChange={setEditDialogOpen}>
        <DialogContent className="max-h-[90vh] overflow-y-auto w-[calc(100vw-2rem)] max-w-lg">
          <DialogHeader>
            <DialogTitle>Edit Order Items</DialogTitle>
            <DialogDescription>
              Update items for Table {editOrder?.table?.number}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-2 max-h-[420px] overflow-auto">
            {editLines.map((line, index) => (
              <div
                key={line.orderItemId ?? `${line.menuItem.id}-${index}`}
                className="flex items-center gap-3 rounded-lg border bg-card p-2"
              >
                <div className="flex-1 min-w-0">
                  <div className="text-sm font-medium truncate">{line.menuItem.name}</div>
                  <Input
                    value={line.specialInstructions}
                    onChange={(e) => updateLineInstructions(index, e.target.value)}
                    placeholder="Special instructions"
                    className="mt-1 h-8 text-xs"
                  />
                </div>
                <div className="flex items-center gap-1">
                  <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    className="h-7 w-7"
                    onClick={() => updateLineQuantity(index, line.quantity - 1)}
                  >
                    <Minus className="h-3 w-3" />
                  </Button>
                  <span className="w-6 text-center text-sm font-bold">
                    {line.quantity}
                  </span>
                  <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    className="h-7 w-7"
                    onClick={() => updateLineQuantity(index, line.quantity + 1)}
                  >
                    <Plus className="h-3 w-3" />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="h-7 w-7 text-destructive"
                    onClick={() => removeLine(index)}
                  >
                    <Trash2 className="h-3 w-3" />
                  </Button>
                </div>
              </div>
            ))}

            <div>
              <Label className="mb-1 block text-xs">Add item</Label>
              <Select onValueChange={handleAddMenuItem}>
                <SelectTrigger>
                  <SelectValue placeholder="Choose menu item" />
                </SelectTrigger>
                <SelectContent>
                  {menuItems.map((item) => (
                    <SelectItem key={item.id} value={item.id}>
                      {item.name} — ₹{item.price.toFixed(2)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="outline" type="button" onClick={() => setEditDialogOpen(false)}>
              Cancel
            </Button>
            <Button type="button" onClick={saveOrderEdits}>
              Save Changes
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={paymentDialogOpen} onOpenChange={setPaymentDialogOpen}>
        <DialogContent className="max-h-[90vh] overflow-y-auto w-[calc(100vw-2rem)] max-w-2xl">
          <DialogHeader>
            <DialogTitle>Settle Table {settleOrder?.table?.number}</DialogTitle>
            <DialogDescription>
              Review the final bill and collect payment.
            </DialogDescription>
          </DialogHeader>

          {settleOrder && (
            <div className="space-y-4 py-2">
              <div className="rounded-lg border bg-muted/30 p-4 text-sm">
                <div className="mb-2 font-semibold">Order Summary</div>
                <div className="max-h-[300px] overflow-y-auto pr-2 space-y-1">
                  {settleOrder.order_items.filter(i => !i.is_void).map((item, idx) => (
                    <div key={idx} className="flex justify-between">
                      <span>{item.quantity}× {item.menu_item?.name}</span>
                      <span className="text-muted-foreground">₹{((item.unit_price || item.menu_item?.price || 0) * item.quantity).toFixed(2)}</span>
                    </div>
                  ))}
                </div>

                <div className="mt-4 border-t pt-3 space-y-1">
                  <div className="flex justify-between"><span className="text-muted-foreground">Subtotal</span><span>₹{Number(settleOrder.subtotal).toFixed(2)}</span></div>
                  {settleOrder.discount_amount > 0 && (
                    <div className="flex justify-between text-green-600">
                      <span>Discount ({settleOrder.discount_type === 'percentage' ? settleOrder.discount_value + '%' : 'Flat'})</span>
                      <span>-₹{Number(settleOrder.discount_amount).toFixed(2)}</span>
                    </div>
                  )}
                  {settleOrder.tax > 0 && (
                    <div className="flex justify-between"><span className="text-muted-foreground">Taxes</span><span>₹{Number(settleOrder.tax).toFixed(2)}</span></div>
                  )}
                  <div className="flex justify-between font-bold text-lg pt-1">
                    <span>Amount to Collect</span>
                    <span>₹{Number(settleOrder.total).toFixed(2)}</span>
                  </div>
                </div>
              </div>

              <div>
                <Label>Payment Method</Label>
                <Select
                  value={paymentMethod}
                  onValueChange={(v) => setPaymentMethod(v as PaymentMethod)}
                >
                  <SelectTrigger className="mt-1">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="cash">Cash</SelectItem>
                    <SelectItem value="card">Card</SelectItem>
                    <SelectItem value="upi">UPI / QR Code</SelectItem>
                    <SelectItem value="split">Split Payment</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
          )}

          <div className="flex gap-2 justify-end mt-2">
            <Button
              variant="outline"
              type="button"
              onClick={() => setPaymentDialogOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              className="gap-2"
              onClick={async () => {
                if (!settleOrder) return;

                // Automatically generate and download the bill on settlement
                downloadBillPDF(settleOrder);

                await settleTable(settleOrder, paymentMethod);
                setPaymentDialogOpen(false);
                setSettleOrder(null);
              }}
            >
              <FileDown className="h-4 w-4" /> Settle & Print
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function MenuPanel() {
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState<MenuItem | null>(null);
  const [name, setName] = useState('');
  const [category, setCategory] = useState('');
  const [price, setPrice] = useState('');
  const [taxType, setTaxType] = useState<TaxType>('food_gst');
  const [price30ml, setPrice30ml] = useState('');
  const [price60ml, setPrice60ml] = useState('');
  const [price90ml, setPrice90ml] = useState('');
  const [priceBottle, setPriceBottle] = useState('');
  const [uploading, setUploading] = useState(false);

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
    setTaxType(item.tax_type);

    if (item.tax_type === 'alcohol_vat' && item.description) {
      try {
        const prices = JSON.parse(item.description);
        setPrice30ml(prices['30ml']?.toString() || '');
        setPrice60ml(prices['60ml']?.toString() || '');
        setPrice90ml(prices['90ml']?.toString() || '');
        setPriceBottle(prices['Bottle']?.toString() || '');
      } catch (e) {
        // Fallback or ignore if not JSON
        setPrice30ml(''); setPrice60ml(''); setPrice90ml(''); setPriceBottle('');
      }
    } else {
      setPrice30ml(''); setPrice60ml(''); setPrice90ml(''); setPriceBottle('');
    }
  }

  function resetForm() {
    setEditing(null);
    setName('');
    setCategory('');
    setPrice('');
    setTaxType('food_gst');
    setPrice30ml('');
    setPrice60ml('');
    setPrice90ml('');
    setPriceBottle('');
  }

  async function handleSave() {
    if (!name || !category || !price) { toast.error('All fields required'); return; }

    let description = '';
    if (taxType === 'alcohol_vat') {
      description = JSON.stringify({
        '30ml': parseFloat(price30ml) || 0,
        '60ml': parseFloat(price60ml) || 0,
        '90ml': parseFloat(price90ml) || 0,
        'Bottle': parseFloat(priceBottle) || 0
      });
    }

    const payload = {
      name,
      category,
      price: parseFloat(price),
      tax_type: taxType,
      description
    };

    if (editing) {
      queryClient.setQueryData<MenuItem[]>(['admin-menu'], (old) =>
        old?.map((i) => (i.id === editing.id ? { ...i, ...payload } : i))
      );
      const { error } = await supabase.from('menu_items').update(payload).eq('id', editing.id);
      if (error) { toast.error(error.message); queryClient.invalidateQueries({ queryKey: ['admin-menu'] }); }
      else toast.success('Item updated');
    } else {
      const { error } = await supabase.from('menu_items').insert({ ...payload, is_available: true, has_variants: false });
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

  async function handleCSVUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;

    setUploading(true);
    try {
      const items = await parseMenuCSV(file);
      const result = await uploadMenuItems(items);

      if (result.errors.length > 0) {
        toast.error(`Uploaded ${result.success} items. ${result.errors.length} errors: ${result.errors[0]}`);
      } else {
        toast.success(`Successfully uploaded ${result.success} menu items`);
      }

      queryClient.invalidateQueries({ queryKey: ['admin-menu'] });
    } catch (error: any) {
      toast.error(`CSV upload failed: ${error.message}`);
    } finally {
      setUploading(false);
      e.target.value = '';
    }
  }

  const categories = [...new Set(items.map((i) => i.category))];

  return (
    <div className="min-w-0">
      <div className="mb-4 md:mb-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-2 md:gap-3">
          <UtensilsCrossed className="h-5 w-5 md:h-6 md:w-6 text-primary shrink-0" />
          <h2 className="font-display text-xl md:text-2xl font-bold">Menu Management</h2>
        </div>
        <div>
          <input
            type="file"
            accept=".csv"
            onChange={handleCSVUpload}
            className="hidden"
            id="csv-upload"
            disabled={uploading}
          />
          <Button asChild disabled={uploading}>
            <label htmlFor="csv-upload" className="cursor-pointer">
              <Upload className="h-4 w-4 mr-2" />
              {uploading ? 'Uploading...' : 'Upload CSV'}
            </label>
          </Button>
        </div>
      </div>

      <div className="pos-surface mb-6 p-4 overflow-x-hidden">
        <h3 className="mb-3 font-semibold">{editing ? 'Edit Item' : 'Add New Item'}</h3>
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap gap-3">
            <div className="flex-1 min-w-[140px] sm:min-w-[150px]">
              <Label>Name</Label>
              <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Butter Chicken" />
            </div>
            <div className="w-40">
              <Label>Category</Label>
              <Input value={category} onChange={(e) => setCategory(e.target.value)} placeholder="Mains" />
            </div>
            <div className="w-40">
              <Label>Tax/Route Type</Label>
              <Select value={taxType} onValueChange={(v) => setTaxType(v as TaxType)}>
                <SelectTrigger className="h-10 mt-1">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="food_gst">Food (Kitchen) - GST 5%</SelectItem>
                  <SelectItem value="alcohol_vat">Alcohol (Bar) - GST 5%</SelectItem>
                  <SelectItem value="none">None</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="w-28">
              <Label>Base Price (₹)</Label>
              <Input type="number" step="0.01" value={price} onChange={(e) => setPrice(e.target.value)} placeholder="450" />
            </div>
            <div className="flex items-end gap-2">
              <Button onClick={handleSave} className="gap-1">
                {editing ? <Pencil className="h-3 w-3" /> : <Plus className="h-3 w-3" />}
                {editing ? 'Save' : 'Add'}
              </Button>
              {editing && <Button variant="ghost" onClick={resetForm}>Cancel</Button>}
            </div>
          </div>

          {taxType === 'alcohol_vat' && (
            <div className="flex flex-wrap gap-3 mt-2 pt-4 border-t border-border/50 bg-primary/5 -mx-4 px-4 pb-2 rounded-b-xl">
              <div className="w-full text-xs font-bold text-primary uppercase tracking-widest mb-1">Bar Measure Pricing</div>
              <div className="flex-1 min-w-[100px]">
                <Label className="text-xs">30ml (₹)</Label>
                <Input type="number" step="0.01" value={price30ml} onChange={(e) => setPrice30ml(e.target.value)} placeholder="200" className="h-9 mt-1" />
              </div>
              <div className="flex-1 min-w-[100px]">
                <Label className="text-xs">60ml (₹)</Label>
                <Input type="number" step="0.01" value={price60ml} onChange={(e) => setPrice60ml(e.target.value)} placeholder="400" className="h-9 mt-1" />
              </div>
              <div className="flex-1 min-w-[100px]">
                <Label className="text-xs">90ml (₹)</Label>
                <Input type="number" step="0.01" value={price90ml} onChange={(e) => setPrice90ml(e.target.value)} placeholder="600" className="h-9 mt-1" />
              </div>
              <div className="flex-1 min-w-[100px]">
                <Label className="text-xs">Full Bottle (₹)</Label>
                <Input type="number" step="0.01" value={priceBottle} onChange={(e) => setPriceBottle(e.target.value)} placeholder="3000" className="h-9 mt-1" />
              </div>
            </div>
          )}
        </div>
      </div>

      {categories.map((cat) => (
        <div key={cat} className="mb-4">
          <h3 className="mb-2 text-xs font-bold uppercase tracking-widest text-muted-foreground">{cat}</h3>
          <div className="space-y-1">
            {items.filter((i) => i.category === cat).map((item) => (
              <div key={item.id} className="flex items-center gap-3 rounded-lg bg-card p-3 border">
                <div className="flex-1">
                  <span className="font-medium">{item.name}</span>
                  <span className="ml-2 text-sm font-bold text-primary">₹{item.price.toFixed(2)}</span>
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

function ReportsPanel() {
  const [selectedDate, setSelectedDate] = useState(format(new Date(), 'yyyy-MM-dd'));
  const [isShiftOpen, setIsShiftOpen] = useState(false);
  const [startingCash, setStartingCash] = useState<number>(0);
  const [actualCash, setActualCash] = useState<number>(0);

  const { data: dailyOrders = [] } = useQuery({
    queryKey: ['daily-orders', selectedDate],
    queryFn: async () => {
      const start = startOfDay(new Date(selectedDate)).toISOString();
      const end = endOfDay(new Date(selectedDate)).toISOString();

      const { data, error } = await supabase
        .from('orders')
        .select('*, order_items(*, menu_items(*)), tables(*)')
        .eq('status', 'paid')
        .gte('settled_at', start)
        .lte('settled_at', end)
        .order('settled_at', { ascending: true });

      if (error) throw error;
      return (data || []).map((o: any) => ({
        ...o,
        table: o.tables,
        order_items: (o.order_items || []).map((oi: any) => ({ ...oi, menu_item: oi.menu_items })),
      })) as OrderWithItems[];
    },
  });

  const totals = dailyOrders.reduce((acc, order) => {
    const revenue = acc.revenue + order.total;
    const cgst = acc.cgst + order.cgst;
    const sgst = acc.sgst + order.sgst;
    const vat = acc.vat + order.vat;
    const discounts = acc.discounts + order.discount_amount;
    const orders = acc.orders + 1;

    let cashRevenue = acc.cashRevenue;
    let cardRevenue = acc.cardRevenue;
    let upiRevenue = acc.upiRevenue;
    let splitRevenue = acc.splitRevenue;

    if (order.payment_method === 'cash') cashRevenue += order.total;
    else if (order.payment_method === 'card') cardRevenue += order.total;
    else if (order.payment_method === 'upi') upiRevenue += order.total;
    else if (order.payment_method === 'split') splitRevenue += order.total;

    return {
      revenue,
      cgst,
      sgst,
      vat,
      discounts,
      orders,
      cashRevenue,
      cardRevenue,
      upiRevenue,
      splitRevenue,
    };
  }, {
    revenue: 0,
    cgst: 0,
    sgst: 0,
    vat: 0,
    discounts: 0,
    orders: 0,
    cashRevenue: 0,
    cardRevenue: 0,
    upiRevenue: 0,
    splitRevenue: 0,
  });

  function exportDailyOrdersToExcel() {
    if (dailyOrders.length === 0) {
      toast.error('No orders to export for this date');
      return;
    }

    const rows = dailyOrders.flatMap((order) => {
      const base = {
        DateTime: order.settled_at
          ? format(new Date(order.settled_at), 'yyyy-MM-dd HH:mm')
          : format(new Date(order.created_at), 'yyyy-MM-dd HH:mm'),
        OrderID: order.id,
        Table: order.table?.number ?? '',
        Status: order.status,
        Subtotal: Number(order.subtotal),
        DiscountAmount: Number(order.discount_amount),
        CGST: Number(order.cgst),
        SGST: Number(order.sgst),
        TotalTax: Number(order.tax),
        GrandTotal: Number(order.total),
      };

      const visibleItems = order.order_items.filter((i) => !i.is_void);
      if (visibleItems.length === 0) {
        return [base];
      }

      return visibleItems.map((item) => ({
        ...base,
        ItemName: item.menu_item?.name ?? '',
        Quantity: item.quantity,
        UnitPrice: item.unit_price,
        LineTotal: item.unit_price * item.quantity,
      }));
    });

    const worksheet = XLSX.utils.json_to_sheet(rows);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, 'Orders');

    const fileName = `Orders_${format(new Date(selectedDate), 'yyyyMMdd')}.xlsx`;
    XLSX.writeFile(workbook, fileName);
  }

  return (
    <div className="min-w-0">
      <div className="mb-4 md:mb-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-2 md:gap-3">
          <Calendar className="h-5 w-5 md:h-6 md:w-6 text-primary shrink-0" />
          <h2 className="font-display text-xl md:text-2xl font-bold">Daily Reports</h2>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Label className="shrink-0">Date:</Label>
          <Input
            type="date"
            value={selectedDate}
            onChange={(e) => setSelectedDate(e.target.value)}
            className="w-40"
          />
          <Button
            type="button"
            className="gap-1 bg-green-600 hover:bg-green-700 text-white"
            onClick={() => generateZReportPDF(totals, selectedDate, {
              startingCash, actualCash
            })}
          >
            <FileDown className="h-4 w-4" />
            Print Z-Report
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="gap-1"
            onClick={exportDailyOrdersToExcel}
          >
            <FileDown className="h-4 w-4" />
            Download Excel
          </Button>
        </div>
      </div>

      <div className="pos-surface p-5 mb-6 border-l-4 border-l-primary">
        <h3 className="font-display text-lg font-bold mb-4">Cash Drawer (Till) Management</h3>
        <div className="grid grid-cols-1 gap-6 md:grid-cols-4">
          <div>
            <Label>Starting Cash (₹)</Label>
            <Input
              type="number"
              value={startingCash}
              onChange={(e) => setStartingCash(parseFloat(e.target.value) || 0)}
              className="mt-1 font-bold"
            />
          </div>
          <div>
            <Label>Cash Sales Today (₹)</Label>
            <div className="h-10 mt-1 flex items-center px-3 border rounded-md bg-muted/50 font-bold text-muted-foreground">
              +{totals.cashRevenue.toFixed(2)}
            </div>
          </div>
          <div>
            <Label>Expected in Drawer (₹)</Label>
            <div className="h-10 mt-1 flex items-center px-3 border rounded-md bg-primary/10 font-bold text-primary">
              ={(totals.cashRevenue + startingCash).toFixed(2)}
            </div>
          </div>
          <div>
            <Label>Actual Cash at Close (₹)</Label>
            <Input
              type="number"
              value={actualCash}
              onChange={(e) => setActualCash(parseFloat(e.target.value) || 0)}
              className="mt-1 font-bold bg-secondary/20"
            />
          </div>
        </div>

        {actualCash > 0 && (
          <div className="mt-4 pt-4 border-t flex justify-end">
            <div className={cn(
              "px-4 py-2 rounded-lg font-bold flex items-center gap-2",
              (actualCash - (totals.cashRevenue + startingCash)) >= 0 ? "bg-green-100 text-green-700" : "bg-red-100 text-red-700"
            )}>
              Drawer Discrepancy:
              <span>{(actualCash - (totals.cashRevenue + startingCash)) > 0 ? '+' : ''}{(actualCash - (totals.cashRevenue + startingCash)).toFixed(2)}</span>
            </div>
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-3 mb-6">
        <div className="pos-surface p-4">
          <div className="text-sm text-muted-foreground mb-1">Total Revenue</div>
          <div className="text-2xl font-bold">₹{totals.revenue.toFixed(2)}</div>
        </div>
        <div className="pos-surface p-4">
          <div className="text-sm text-muted-foreground mb-1">Total Orders</div>
          <div className="text-2xl font-bold">{totals.orders}</div>
        </div>
        <div className="pos-surface p-4">
          <div className="text-sm text-muted-foreground mb-1">Total Discounts</div>
          <div className="text-2xl font-bold text-green-600">₹{totals.discounts.toFixed(2)}</div>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-3 mb-6">
        <div className="pos-surface p-4">
          <div className="text-sm text-muted-foreground mb-1">Cash Revenue</div>
          <div className="text-xl font-bold">₹{totals.cashRevenue.toFixed(2)}</div>
        </div>
        <div className="pos-surface p-4">
          <div className="text-sm text-muted-foreground mb-1">Card Revenue</div>
          <div className="text-xl font-bold">₹{totals.cardRevenue.toFixed(2)}</div>
        </div>
        <div className="pos-surface p-4">
          <div className="text-sm text-muted-foreground mb-1">UPI / Split Revenue</div>
          <div className="text-xl font-bold">
            ₹{(totals.upiRevenue + totals.splitRevenue).toFixed(2)}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-3 mb-6">
        <div className="pos-surface p-4">
          <div className="text-sm text-muted-foreground mb-1">CGST Collected</div>
          <div className="text-xl font-bold">₹{totals.cgst.toFixed(2)}</div>
        </div>
        <div className="pos-surface p-4">
          <div className="text-sm text-muted-foreground mb-1">SGST Collected</div>
          <div className="text-xl font-bold">₹{totals.sgst.toFixed(2)}</div>
        </div>
        <div className="pos-surface p-4">
          <div className="text-sm text-muted-foreground mb-1">Total GST</div>
          <div className="text-xl font-bold">₹{(totals.cgst + totals.sgst).toFixed(2)}</div>
        </div>
      </div>

      <div className="pos-surface p-4">
        <h3 className="font-semibold mb-4">Orders for {format(new Date(selectedDate), 'dd MMM yyyy')}</h3>
        {dailyOrders.length === 0 ? (
          <p className="text-muted-foreground">No orders for this date</p>
        ) : (
          <div className="space-y-2">
            {dailyOrders.map((order) => (
              <div key={order.id} className="flex items-center justify-between gap-3 p-3 border rounded-lg">
                <div className="flex-1">
                  <div className="font-medium">Table {order.table?.number}</div>
                  <div className="text-sm text-muted-foreground">
                    {order.settled_at && format(new Date(order.settled_at), 'HH:mm')} •{' '}
                    {order.order_items.filter(i => !i.is_void).length} items
                  </div>
                </div>
                <div className="flex items-center gap-3">
                  <div className="text-right">
                    <div className="font-bold">₹{order.total.toFixed(2)}</div>
                    {order.discount_amount > 0 && (
                      <div className="text-xs text-green-600">
                        -₹{order.discount_amount.toFixed(2)} discount
                      </div>
                    )}
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => downloadBillPDF(order)}
                  >
                    <FileDown className="h-4 w-4" />
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
