import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@/hooks/useAuth';
import { usePosBootstrap } from '@/hooks/usePosBootstrap';
import { supabase } from '@/integrations/supabase/client';
import { callPosApi, createIdempotencyKey, formatINR } from '@/lib/posApi';
import { generateInvoicePDF, printThermalReceipt } from '@/lib/pdfGenerator';
import type { DiscountType, Invoice, OrderWithItems, PaymentMethod } from '@/types/database';
import { ConnectionStatusBadge, LaDrizzleMark } from '@/components/LaDrizzleBrand';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Checkbox } from '@/components/ui/checkbox';
import { toast } from 'sonner';
import { format } from 'date-fns';
import {
  Ban,
  CheckCircle2,
  CreditCard,
  FileDown,
  Grid3X3,
  LayoutDashboard,
  Loader2,
  Percent,
  Printer,
  Receipt,
  RefreshCw,
  RotateCcw,
  Search,
  ShoppingCart,
  Split,
  Trash2,
} from 'lucide-react';
import { cn } from '@/lib/utils';

interface TenderRow {
  method: PaymentMethod;
  amount: string;
  reference: string;
  tip: string;
  key: string;
}

export default function Billing() {
  const { isAdmin } = useAuth();
  const queryClient = useQueryClient();
  const { data, isFetching, refresh, invokeAction, useDirectAdmin } = usePosBootstrap();

  const [tab, setTab] = useState<'active' | 'open_invoices' | 'history'>('active');
  const [search, setSearch] = useState('');
  const [busy, setBusy] = useState(false);

  // Invoice Creation / Split Dialog
  const [billGroup, setBillGroup] = useState<{ label: string; orders: OrderWithItems[] } | null>(null);
  const [splitMode, setSplitMode] = useState(false);
  const [allocQty, setAllocQty] = useState<Record<string, number>>({});
  const [discType, setDiscType] = useState<DiscountType>('none');
  const [discVal, setDiscVal] = useState('');
  const [couponCode, setCouponCode] = useState('');
  const [invoiceIdemKey, setInvoiceIdemKey] = useState('');

  // Checkout / Split Tender Dialog
  const [payInvoice, setPayInvoice] = useState<Invoice | null>(null);
  const [tenders, setTenders] = useState<TenderRow[]>([]);
  const [cashTendered, setCashTendered] = useState('');

  // Void Item Dialog
  const [voidTarget, setVoidTarget] = useState<{ id: string; name: string } | null>(null);
  const [voidReason, setVoidReason] = useState('');
  const [preparedWastage, setPreparedWastage] = useState(false);

  // Admin Refund Dialog
  const [refundTarget, setRefundTarget] = useState<{ paymentId: string; maxAmount: number; invoiceNo: string } | null>(null);
  const [refundAmount, setRefundAmount] = useState('');
  const [refundReason, setRefundReason] = useState('');

  // Invoice History
  const { data: invoiceHistory = [] } = useQuery<Invoice[]>({
    queryKey: ['invoice-history', useDirectAdmin],
    queryFn: async () => {
      if (useDirectAdmin) {
        const { data: rows, error } = await supabase
          .from('invoices')
          .select('*, invoice_lines(*), payments(*, refunds(*))')
          .order('created_at', { ascending: false })
          .limit(100);
        if (error) throw error;
        return (rows ?? []) as Invoice[];
      }
      return callPosApi<Invoice[]>('staff/billing/history', { method: 'GET' });
    },
    enabled: tab === 'history',
  });

  // Group active orders by table (or keep takeaway/delivery individual)
  const billGroups = useMemo(() => {
    const map = new Map<string, { label: string; orders: OrderWithItems[]; total: number; status: string }>();
    for (const o of data?.active_orders || []) {
      const key = o.order_type === 'dine_in' && o.table_id ? `tbl:${o.table_id}` : `ord:${o.id}`;
      const label =
        o.order_type === 'dine_in' && o.tables
          ? o.tables.label || `Table ${o.tables.number}`
          : `${o.order_type.toUpperCase()} #${o.order_number || o.id.slice(0, 5)}`;
      const cur = map.get(key) ?? { label, orders: [], total: 0, status: o.status };
      cur.orders.push(o);
      cur.total += Number(o.total || 0);
      map.set(key, cur);
    }
    return Array.from(map.entries()).map(([key, val]) => ({ key, ...val }));
  }, [data?.active_orders]);

  function openBillModal(group: { label: string; orders: OrderWithItems[] }) {
    setBillGroup(group);
    setSplitMode(false);
    setDiscType('none');
    setDiscVal('');
    setCouponCode('');
    setInvoiceIdemKey(createIdempotencyKey());
    const defaults: Record<string, number> = {};
    for (const o of group.orders) {
      for (const oi of o.order_items) {
        if (!oi.is_void) defaults[oi.id] = oi.quantity;
      }
    }
    setAllocQty(defaults);
  }

  function openCheckout(inv: Invoice) {
    const paid = (inv.payments || []).filter((p) => p.status === 'confirmed').reduce((s, p) => s + Number(p.amount), 0);
    const balance = Math.max(0, Math.round((Number(inv.total) - paid) * 100) / 100);
    setPayInvoice(inv);
    setCashTendered('');
    setTenders([{ method: 'cash', amount: String(balance), reference: '', tip: '0', key: createIdempotencyKey() }]);
  }

  async function handleGenerateInvoice() {
    if (!billGroup) return;
    setBusy(true);
    try {
      const orderIds = billGroup.orders.map((o) => o.id);
      const allocations = splitMode
        ? Object.entries(allocQty)
            .filter(([, q]) => q > 0)
            .map(([order_item_id, quantity]) => ({ order_item_id, quantity }))
        : null;

      if (splitMode && (!allocations || allocations.length === 0)) {
        toast.error('Select at least one item quantity to split onto this invoice.');
        setBusy(false);
        return;
      }

      if (couponCode.trim() && billGroup.orders.length > 0) {
        await invokeAction(
          'staff/order/discount',
          { order_id: billGroup.orders[0].id, discount_type: 'none', discount_value: 0, coupon_code: couponCode.trim() },
          {
            name: 'pos_update_order_discount',
            params: {
              p_order_id: billGroup.orders[0].id,
              p_discount_type: 'none',
              p_discount_value: 0,
              p_coupon_code: couponCode.trim(),
            },
          }
        );
      }

      const res = await invokeAction<{ invoice: Invoice }>(
        'staff/billing/create-invoice',
        {
          order_ids: orderIds,
          allocations,
          discount_type: discType,
          discount_value: parseFloat(discVal) || 0,
          idempotency_key: invoiceIdemKey,
          apply_round_off: true,
        },
        {
          name: 'pos_create_invoice',
          params: {
            p_order_ids: orderIds,
            p_allocations: allocations,
            p_discount_type: discType,
            p_discount_value: parseFloat(discVal) || 0,
            p_customer_id: null,
            p_staff_id: null,
            p_idempotency_key: invoiceIdemKey,
            p_notes: null,
            p_apply_round_off: true,
          },
        }
      );

      toast.success(`Invoice ${res.invoice.display_number || res.invoice.invoice_number} created`);
      setBillGroup(null);
      openCheckout(res.invoice);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to create invoice');
    } finally {
      setBusy(false);
    }
  }

  async function handleConfirmPayments() {
    if (!payInvoice) return;
    const valid = tenders.filter((t) => parseFloat(t.amount) > 0);
    if (valid.length === 0) {
      toast.error('Enter a valid payment amount');
      return;
    }

    setBusy(true);
    try {
      let lastRes: { invoice: Invoice; table_released?: boolean } | null = null;
      for (const row of valid) {
        lastRes = await invokeAction<{ invoice: Invoice; table_released?: boolean }>(
          'staff/billing/record-payment',
          {
            invoice_id: payInvoice.id,
            method: row.method,
            amount: parseFloat(row.amount),
            external_reference: row.reference.trim() || null,
            idempotency_key: row.key,
            tip_amount: parseFloat(row.tip) || 0,
            source: 'manual',
          },
          {
            name: 'pos_record_payment',
            params: {
              p_invoice_id: payInvoice.id,
              p_method: row.method,
              p_amount: parseFloat(row.amount),
              p_external_reference: row.reference.trim() || null,
              p_idempotency_key: row.key,
              p_staff_id: null,
              p_tip_amount: parseFloat(row.tip) || 0,
              p_source: 'manual',
              p_notes: null,
            },
          }
        );
      }

      if (lastRes?.invoice.status === 'paid') {
        toast.success(
          `Settled ${lastRes.invoice.display_number || ''} · ${lastRes.table_released ? 'Table released' : 'Other rounds remain open'}`
        );
      } else {
        toast.success('Partial payment recorded');
      }
      setPayInvoice(null);
      queryClient.invalidateQueries({ queryKey: ['invoice-history'] });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Payment recording failed');
    } finally {
      setBusy(false);
    }
  }

  async function handleVoidItem() {
    if (!voidTarget || voidReason.trim().length < 2) {
      toast.error('Enter a void reason');
      return;
    }
    setBusy(true);
    try {
      await invokeAction(
        'staff/order/void-item',
        { order_item_id: voidTarget.id, reason: voidReason.trim(), is_prepared_wastage: preparedWastage },
        {
          name: 'pos_void_order_item',
          params: {
            p_order_item_id: voidTarget.id,
            p_reason: voidReason.trim(),
            p_is_prepared_wastage: preparedWastage,
            p_staff_id: null,
          },
        }
      );
      toast.success(`Voided ${voidTarget.name}`);
      setVoidTarget(null);
      setVoidReason('');
      setPreparedWastage(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to void item');
    } finally {
      setBusy(false);
    }
  }

  async function handleIssueRefund() {
    if (!refundTarget) return;
    setBusy(true);
    try {
      const { error } = await supabase.rpc('pos_issue_refund', {
        p_payment_id: refundTarget.paymentId,
        p_amount: parseFloat(refundAmount),
        p_reason: refundReason.trim(),
        p_reference: null,
        p_idempotency_key: createIdempotencyKey(),
      });
      if (error) throw error;
      toast.success('Refund issued & recorded in ledger');
      setRefundTarget(null);
      setRefundAmount('');
      setRefundReason('');
      queryClient.invalidateQueries({ queryKey: ['invoice-history'] });
      refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Refund failed');
    } finally {
      setBusy(false);
    }
  }

  // Admin Void Invoice helper
  async function handleVoidInvoice(inv: Invoice) {
    const reason = window.prompt(`Reason to VOID invoice ${inv.display_number || inv.invoice_number}?`);
    if (!reason || reason.trim().length < 3) return;
    setBusy(true);
    try {
      const { error } = await supabase.rpc('pos_void_invoice', { p_invoice_id: inv.id, p_reason: reason.trim() });
      if (error) throw error;
      toast.success('Invoice voided');
      queryClient.invalidateQueries({ queryKey: ['invoice-history'] });
      refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to void invoice');
    } finally {
      setBusy(false);
    }
  }

  async function handleAmendQty(orderItemId: string, name: string, currentQty: number) {
    const nextStr = window.prompt(`Update quantity for "${name}" (current: ${currentQty})`, String(currentQty));
    if (!nextStr) return;
    const nextQty = parseInt(nextStr, 10);
    if (!nextQty || nextQty <= 0) {
      toast.error('Enter a positive quantity (or use Void to remove)');
      return;
    }
    setBusy(true);
    try {
      await invokeAction(
        'staff/order/amend',
        { order_item_id: orderItemId, quantity: nextQty },
        { name: 'pos_amend_order_item', params: { p_order_item_id: orderItemId, p_new_quantity: nextQty, p_special_instructions: null } }
      );
      toast.success(`Updated ${name} to ${nextQty}×`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to update item');
    } finally {
      setBusy(false);
    }
  }

  async function handleRefireTicket(ticketId: string, label: string) {
    const reason = window.prompt(`Reason to re-fire ${label}?`, 'Re-fire requested');
    if (!reason) return;
    setBusy(true);
    try {
      await invokeAction(
        'staff/ticket/refire',
        { ticket_id: ticketId, reason: reason.trim() },
        { name: 'pos_refire_ticket', params: { p_ticket_id: ticketId, p_reason: reason.trim() } }
      );
      toast.success(`Re-fire sent for ${label}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to re-fire ticket');
    } finally {
      setBusy(false);
    }
  }

  function handleEqualSplit(ways: number) {
    if (ways < 2 || modalBalance <= 0) return;
    const base = Math.floor((modalBalance * 100) / ways) / 100;
    const rows: TenderRow[] = [];
    let remaining = Math.round(modalBalance * 100);
    for (let i = 0; i < ways; i++) {
      const amtCents = i === ways - 1 ? remaining : Math.round(base * 100);
      remaining -= amtCents;
      rows.push({
        method: i === 0 ? 'cash' : 'upi',
        amount: (amtCents / 100).toFixed(2),
        reference: '',
        tip: '0',
        key: createIdempotencyKey(),
      });
    }
    setTenders(rows);
  }

  const paidOnModal = payInvoice
    ? (payInvoice.payments || []).filter((p) => p.status === 'confirmed').reduce((s, p) => s + Number(p.amount), 0)
    : 0;
  const modalBalance = payInvoice ? Math.max(0, Number(payInvoice.total) - paidOnModal) : 0;
  const enteredTotal = tenders.reduce((s, t) => s + (parseFloat(t.amount) || 0), 0);
  const cashChange =
    cashTendered && parseFloat(cashTendered) > 0
      ? Math.max(0, parseFloat(cashTendered) - tenders.filter((t) => t.method === 'cash').reduce((s, t) => s + (parseFloat(t.amount) || 0), 0))
      : 0;

  const filteredHistory = invoiceHistory.filter((inv) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      (inv.display_number || '').toLowerCase().includes(q) ||
      String(inv.invoice_number).includes(q) ||
      inv.status.toLowerCase().includes(q)
    );
  });

  return (
    <div className="min-h-screen bg-background flex flex-col">
      <header className="flex flex-wrap items-center justify-between gap-2 border-b bg-card px-4 py-3 sm:px-6">
        <div className="flex items-center gap-3">
          <LaDrizzleMark />
          <span className="hidden sm:inline border-l pl-3 text-xs font-semibold uppercase tracking-widest text-muted-foreground">
            Billing &amp; Checkout
          </span>
        </div>
        <div className="flex items-center gap-2">
          <Button asChild size="sm" variant="outline" className="gap-1.5">
            <Link to="/staff"><ShoppingCart className="h-4 w-4" /> POS</Link>
          </Button>
          <Button asChild size="sm" variant="outline" className="gap-1.5">
            <Link to="/floor"><Grid3X3 className="h-4 w-4" /> Floor</Link>
          </Button>
          {isAdmin && (
            <Button asChild size="sm" variant="outline" className="gap-1.5">
              <Link to="/admin"><LayoutDashboard className="h-4 w-4" /> Admin</Link>
            </Button>
          )}
          <Button size="icon" variant="ghost" onClick={() => { refresh(); queryClient.invalidateQueries({ queryKey: ['invoice-history'] }); }}>
            <RefreshCw className={cn('h-4 w-4', isFetching && 'animate-spin')} />
          </Button>
          <ConnectionStatusBadge className="hidden md:flex" />
        </div>
      </header>

      <main className="mx-auto w-full max-w-7xl flex-1 p-4 sm:p-6 space-y-5">
        <Tabs value={tab} onValueChange={(v) => setTab(v as typeof tab)} className="space-y-4">
          <TabsList className="bg-secondary/70 p-1">
            <TabsTrigger value="active" className="gap-1.5">
              <Receipt className="h-3.5 w-3.5" /> Active Orders ({billGroups.length})
            </TabsTrigger>
            <TabsTrigger value="open_invoices" className="gap-1.5">
              <CreditCard className="h-3.5 w-3.5" /> Open Invoices ({(data?.open_invoices || []).length})
            </TabsTrigger>
            <TabsTrigger value="history" className="gap-1.5">
              <FileDown className="h-3.5 w-3.5" /> Invoice History
            </TabsTrigger>
          </TabsList>

          {/* ACTIVE ORDERS */}
          <TabsContent value="active" className="mt-0">
            {billGroups.length === 0 ? (
              <div className="pos-surface p-12 text-center text-sm text-muted-foreground">
                No open orders awaiting billing.
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                {billGroups.map((g) => (
                  <div key={g.key} className="pos-surface p-4 flex flex-col justify-between gap-4">
                    <div className="space-y-3">
                      <div className="flex items-start justify-between">
                        <div>
                          <h3 className="font-display text-xl font-semibold">{g.label}</h3>
                          <p className="text-xs text-muted-foreground">
                            {g.orders.length} order round{g.orders.length > 1 ? 's' : ''}
                          </p>
                        </div>
                        <span className="font-mono-num text-lg font-bold text-primary">
                          {formatINR(g.total)}
                        </span>
                      </div>

                      <div className="space-y-1.5 border-t pt-2.5 max-h-[210px] overflow-y-auto custom-scrollbar pr-1">
                        {g.orders.flatMap((o) =>
                          o.order_items
                            .filter((oi) => !oi.is_void)
                            .map((oi) => (
                              <div key={oi.id} className="flex items-center justify-between gap-2 text-xs">
                                <span className="truncate">
                                  <strong>{oi.quantity}×</strong> {oi.item_name_snapshot || 'Item'}
                                  {oi.variant_name ? ` (${oi.variant_name})` : ''}
                                </span>
                                <div className="flex items-center gap-1.5 shrink-0">
                                  <span className="font-mono-num text-muted-foreground">
                                    {formatINR(Number(oi.unit_price || 0) * oi.quantity)}
                                  </span>
                                  <button
                                    type="button"
                                    title="Edit quantity"
                                    onClick={() => handleAmendQty(oi.id, oi.item_name_snapshot || 'Item', oi.quantity)}
                                    className="text-muted-foreground hover:text-primary p-0.5 text-[10px] font-bold"
                                  >
                                    Qty
                                  </button>
                                  <button
                                    type="button"
                                    title="Void item"
                                    onClick={() => setVoidTarget({ id: oi.id, name: oi.item_name_snapshot || 'Item' })}
                                    className="text-muted-foreground hover:text-destructive p-0.5"
                                  >
                                    <Ban className="h-3.5 w-3.5" />
                                  </button>
                                </div>
                              </div>
                            ))
                        )}
                      </div>
                    </div>

                    <div className="space-y-2 border-t pt-3">
                      {g.orders.flatMap((o) => o.preparation_tickets || []).length > 0 && (
                        <div className="flex flex-wrap gap-1">
                          {g.orders.flatMap((o) => o.preparation_tickets || []).map((tk) => (
                            <button
                              key={tk.id}
                              type="button"
                              onClick={() => handleRefireTicket(tk.id, `${tk.ticket_type} #${tk.ticket_number}`)}
                              className="inline-flex items-center gap-1 rounded border bg-muted/50 px-2 py-0.5 text-[10px] font-semibold hover:border-amber-500 hover:text-amber-800"
                              title="Re-fire ticket"
                            >
                              <RotateCcw className="h-2.5 w-2.5" /> {tk.ticket_type} #{tk.ticket_number}
                            </button>
                          ))}
                        </div>
                      )}
                      <Button className="w-full gap-1.5 font-semibold" onClick={() => openBillModal(g)}>
                        <Receipt className="h-4 w-4" /> Create Bill / Split
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </TabsContent>

          {/* OPEN UNPAID / PART-PAID INVOICES */}
          <TabsContent value="open_invoices" className="mt-0">
            {(data?.open_invoices || []).length === 0 ? (
              <div className="pos-surface p-12 text-center text-sm text-muted-foreground">
                No unpaid or partially paid invoices.
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                {(data?.open_invoices || []).map((inv) => {
                  const paid = (inv.payments || []).filter((p) => p.status === 'confirmed').reduce((s, p) => s + Number(p.amount), 0);
                  const balance = Math.max(0, Number(inv.total) - paid);
                  return (
                    <div key={inv.id} className="pos-surface p-4 space-y-3">
                      <div className="flex items-start justify-between">
                        <div>
                          <div className="font-mono-num text-sm font-bold">
                            {inv.display_number || `INV-${inv.invoice_number}`}
                          </div>
                          <div className="text-[11px] text-muted-foreground">
                            {format(new Date(inv.issued_at || inv.created_at), 'dd MMM, HH:mm')}
                          </div>
                        </div>
                        <span className="rounded-full bg-amber-500/15 px-2.5 py-0.5 text-[10px] font-bold uppercase text-amber-800">
                          {inv.status.replace('_', ' ')}
                        </span>
                      </div>

                      <div className="space-y-1 text-xs border-t pt-2">
                        <div className="flex justify-between"><span>Total</span><span className="font-mono-num font-bold">{formatINR(inv.total)}</span></div>
                        <div className="flex justify-between text-emerald-700"><span>Paid</span><span className="font-mono-num">{formatINR(paid)}</span></div>
                        <div className="flex justify-between font-bold text-primary"><span>Balance Due</span><span className="font-mono-num">{formatINR(balance)}</span></div>
                      </div>

                      <div className="flex gap-2 pt-1">
                        <Button className="flex-1 gap-1.5" onClick={() => openCheckout(inv)}>
                          <CreditCard className="h-4 w-4" /> Collect
                        </Button>
                        <Button size="icon" variant="outline" title="Print 80mm" onClick={() => printThermalReceipt(inv, data?.settings, '80mm')}>
                          <Printer className="h-4 w-4" />
                        </Button>
                        <Button size="icon" variant="outline" title="Download PDF" onClick={() => generateInvoicePDF(inv, data?.settings)}>
                          <FileDown className="h-4 w-4" />
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </TabsContent>

          {/* INVOICE HISTORY */}
          <TabsContent value="history" className="mt-0 space-y-4">
            <div className="relative max-w-sm">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search invoice number or status…" className="pl-9 bg-card" />
            </div>

            <div className="pos-surface overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="border-b bg-muted/40 text-xs uppercase tracking-wider text-muted-foreground">
                  <tr>
                    <th className="px-4 py-3 text-left">Invoice</th>
                    <th className="px-4 py-3 text-left">Date</th>
                    <th className="px-4 py-3 text-left">Status</th>
                    <th className="px-4 py-3 text-left">Tenders</th>
                    <th className="px-4 py-3 text-right">Total</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {filteredHistory.map((inv) => (
                    <tr key={inv.id} className="hover:bg-muted/20">
                      <td className="px-4 py-3 font-mono-num font-bold">
                        {inv.display_number || `INV-${inv.invoice_number}`}
                      </td>
                      <td className="px-4 py-3 text-xs text-muted-foreground whitespace-nowrap">
                        {format(new Date(inv.issued_at || inv.created_at), 'dd MMM yyyy, HH:mm')}
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={cn(
                            'rounded-full px-2 py-0.5 text-[10px] font-bold uppercase',
                            inv.status === 'paid'
                              ? 'bg-emerald-500/15 text-emerald-800'
                              : inv.status === 'refunded' || inv.status === 'void'
                              ? 'bg-destructive/15 text-destructive'
                              : 'bg-amber-500/15 text-amber-800'
                          )}
                        >
                          {inv.status.replace('_', ' ')}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-xs">
                        <div className="flex flex-wrap gap-1">
                          {(inv.payments || []).map((p) => (
                            <span key={p.id} className="inline-flex items-center gap-1 rounded border bg-background px-1.5 py-0.5 text-[11px]">
                              <span className="uppercase font-semibold">{p.method}</span>
                              <span className="font-mono-num">{formatINR(p.amount)}</span>
                              {isAdmin && p.status === 'confirmed' && (
                                <button
                                  type="button"
                                  title="Issue refund"
                                  onClick={() => {
                                    const refunded = (p.refunds || []).reduce((s, r) => s + Number(r.amount), 0);
                                    const maxAmount = Math.max(0, Number(p.amount) - refunded);
                                    if (maxAmount <= 0) {
                                      toast.info('Payment already fully refunded');
                                      return;
                                    }
                                    setRefundTarget({
                                      paymentId: p.id,
                                      maxAmount,
                                      invoiceNo: inv.display_number || String(inv.invoice_number),
                                    });
                                    setRefundAmount(String(maxAmount));
                                  }}
                                  className="text-amber-700 hover:text-destructive ml-0.5"
                                >
                                  <RotateCcw className="h-3 w-3" />
                                </button>
                              )}
                            </span>
                          ))}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right font-mono-num font-bold">
                        {formatINR(inv.total)}
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap space-x-1">
                        <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => printThermalReceipt(inv, data?.settings, '58mm')}>
                          58mm
                        </Button>
                        <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => printThermalReceipt(inv, data?.settings, '80mm')}>
                          80mm
                        </Button>
                        <Button size="icon" variant="outline" className="h-7 w-7" onClick={() => generateInvoicePDF(inv, data?.settings)}>
                          <FileDown className="h-3.5 w-3.5" />
                        </Button>
                        {isAdmin && inv.status !== 'void' && inv.status !== 'paid' && (
                          <Button size="sm" variant="ghost" className="h-7 px-2 text-xs text-destructive" onClick={() => handleVoidInvoice(inv)}>
                            Void
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                  {filteredHistory.length === 0 && (
                    <tr>
                      <td colSpan={6} className="px-4 py-10 text-center text-muted-foreground">
                        No invoices found.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </TabsContent>
        </Tabs>
      </main>

      {/* CREATE INVOICE / SPLIT DIALOG */}
      <Dialog open={Boolean(billGroup)} onOpenChange={(o) => !o && setBillGroup(null)}>
        <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="font-display text-2xl">Generate Invoice — {billGroup?.label}</DialogTitle>
            <DialogDescription>
              Totals, discounts &amp; taxes are recalculated securely on the server from frozen item snapshots.
            </DialogDescription>
          </DialogHeader>

          {billGroup && (
            <div className="space-y-4 pt-2">
              <div className="flex items-center justify-between rounded-xl border bg-muted/30 p-3">
                <div className="flex items-center gap-2 text-sm font-medium">
                  <Split className="h-4 w-4 text-primary" /> Split by Item / Quantity
                </div>
                <Checkbox checked={splitMode} onCheckedChange={(c) => setSplitMode(Boolean(c))} />
              </div>

              {splitMode && (
                <div className="space-y-2 max-h-52 overflow-y-auto rounded-xl border p-3">
                  {billGroup.orders.flatMap((o) =>
                    o.order_items
                      .filter((oi) => !oi.is_void)
                      .map((oi) => (
                        <div key={oi.id} className="flex items-center justify-between gap-2 text-xs">
                          <span className="truncate">{oi.item_name_snapshot} (max {oi.quantity})</span>
                          <Input
                            type="number"
                            min={0}
                            max={oi.quantity}
                            step="1"
                            value={allocQty[oi.id] ?? 0}
                            onChange={(e) =>
                              setAllocQty((p) => ({
                                ...p,
                                [oi.id]: Math.max(0, Math.min(oi.quantity, Number(e.target.value) || 0)),
                              }))
                            }
                            className="h-8 w-20 text-right font-mono-num"
                          />
                        </div>
                      ))
                  )}
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <Label className="text-xs flex items-center gap-1"><Percent className="h-3 w-3" /> Discount Type</Label>
                  <Select value={discType} onValueChange={(v) => setDiscType(v as DiscountType)}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">No Discount</SelectItem>
                      <SelectItem value="percentage">Percentage (%)</SelectItem>
                      <SelectItem value="flat">Flat Amount (₹)</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Value</Label>
                  <Input
                    type="number"
                    min="0"
                    step="0.01"
                    disabled={discType === 'none'}
                    value={discVal}
                    onChange={(e) => setDiscVal(e.target.value)}
                    placeholder={discType === 'percentage' ? '10' : '100'}
                  />
                </div>
              </div>

              <div className="space-y-1">
                <Label className="text-xs">Coupon Code (optional)</Label>
                <Input value={couponCode} onChange={(e) => setCouponCode(e.target.value.toUpperCase())} placeholder="e.g. WELCOME10" />
              </div>

              <div className="flex gap-2 pt-2">
                <Button variant="outline" className="flex-1" onClick={() => setBillGroup(null)}>Cancel</Button>
                <Button className="flex-1 font-semibold" disabled={busy} onClick={handleGenerateInvoice}>
                  {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                  Issue Invoice &amp; Pay
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* CHECKOUT / SPLIT TENDER DIALOG */}
      <Dialog open={Boolean(payInvoice)} onOpenChange={(o) => !o && setPayInvoice(null)}>
        <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="font-display text-2xl">
              Checkout — {payInvoice?.display_number || `INV-${payInvoice?.invoice_number}`}
            </DialogTitle>
            <DialogDescription>
              Manual tender entry is recorded as <strong>Manual</strong> (distinct from payment-gateway callbacks).
            </DialogDescription>
          </DialogHeader>

          {payInvoice && (
            <div className="space-y-4 pt-2">
              <div className="rounded-xl border bg-muted/30 p-3.5 grid grid-cols-3 gap-2 text-center">
                <div>
                  <div className="text-[10px] uppercase tracking-wider text-muted-foreground">Bill Total</div>
                  <div className="font-mono-num text-sm font-bold">{formatINR(payInvoice.total)}</div>
                </div>
                <div>
                  <div className="text-[10px] uppercase tracking-wider text-muted-foreground">Already Paid</div>
                  <div className="font-mono-num text-sm font-bold text-emerald-700">{formatINR(paidOnModal)}</div>
                </div>
                <div>
                  <div className="text-[10px] uppercase tracking-wider text-muted-foreground">Balance Due</div>
                  <div className="font-mono-num text-sm font-bold text-primary">{formatINR(modalBalance)}</div>
                </div>
              </div>

              <div className="space-y-2.5">
                {tenders.map((row, idx) => (
                  <div key={row.key} className="rounded-xl border p-3 space-y-2 bg-card">
                    <div className="flex items-center gap-2">
                      <Select
                        value={row.method}
                        onValueChange={(v) =>
                          setTenders((prev) => prev.map((x, i) => (i === idx ? { ...x, method: v as PaymentMethod } : x)))
                        }
                      >
                        <SelectTrigger className="w-32"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="cash">Cash</SelectItem>
                          <SelectItem value="upi">UPI</SelectItem>
                          <SelectItem value="card">Card</SelectItem>
                          <SelectItem value="credit">Credit Tab</SelectItem>
                          <SelectItem value="other">Other</SelectItem>
                        </SelectContent>
                      </Select>
                      <Input
                        type="number"
                        step="0.01"
                        placeholder="Amount"
                        value={row.amount}
                        onChange={(e) =>
                          setTenders((prev) => prev.map((x, i) => (i === idx ? { ...x, amount: e.target.value } : x)))
                        }
                        className="flex-1 font-mono-num font-semibold"
                      />
                      {tenders.length > 1 && (
                        <Button
                          size="icon"
                          variant="ghost"
                          className="h-9 w-9 text-destructive"
                          onClick={() => setTenders((prev) => prev.filter((_, i) => i !== idx))}
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      )}
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <Input
                        placeholder="Ref / UTR (optional)"
                        value={row.reference}
                        onChange={(e) =>
                          setTenders((prev) => prev.map((x, i) => (i === idx ? { ...x, reference: e.target.value } : x)))
                        }
                        className="h-8 text-xs"
                      />
                      <Input
                        type="number"
                        step="0.01"
                        placeholder="Tip ₹"
                        value={row.tip}
                        onChange={(e) =>
                          setTenders((prev) => prev.map((x, i) => (i === idx ? { ...x, tip: e.target.value } : x)))
                        }
                        className="h-8 text-xs font-mono-num"
                      />
                    </div>
                  </div>
                ))}

                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="flex-1"
                    onClick={() => {
                      const rem = Math.max(0, Math.round((modalBalance - enteredTotal) * 100) / 100);
                      setTenders((prev) => [
                        ...prev,
                        { method: 'upi', amount: rem > 0 ? String(rem) : '', reference: '', tip: '0', key: createIdempotencyKey() },
                      ]);
                    }}
                  >
                    + Split Tender
                  </Button>
                  <Button type="button" size="sm" variant="outline" onClick={() => handleEqualSplit(2)}>÷2</Button>
                  <Button type="button" size="sm" variant="outline" onClick={() => handleEqualSplit(3)}>÷3</Button>
                  <Button type="button" size="sm" variant="outline" onClick={() => handleEqualSplit(4)}>÷4</Button>
                </div>
              </div>

              {tenders.some((t) => t.method === 'cash') && (
                <div className="flex items-center justify-between gap-3 rounded-xl border bg-muted/20 p-3 text-xs">
                  <Label className="shrink-0">Cash Received (for change):</Label>
                  <Input
                    type="number"
                    placeholder="e.g. 1000"
                    value={cashTendered}
                    onChange={(e) => setCashTendered(e.target.value)}
                    className="h-8 w-28 font-mono-num text-right"
                  />
                  <span className="font-mono-num font-bold text-emerald-700 shrink-0">
                    Change: {formatINR(cashChange)}
                  </span>
                </div>
              )}

              <div className="flex gap-2 pt-2">
                <Button variant="outline" onClick={() => printThermalReceipt(payInvoice, data?.settings, '80mm')}>
                  <Printer className="h-4 w-4 mr-1" /> Preview
                </Button>
                <Button className="flex-1 font-semibold gap-1.5" disabled={busy} onClick={handleConfirmPayments}>
                  {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
                  Record {formatINR(enteredTotal)}
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* VOID ITEM DIALOG */}
      <Dialog open={Boolean(voidTarget)} onOpenChange={(o) => !o && setVoidTarget(null)}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle className="font-display">Void {voidTarget?.name}</DialogTitle>
            <DialogDescription>This action is permanently audited.</DialogDescription>
          </DialogHeader>
          <div className="space-y-3 pt-2">
            <Input value={voidReason} onChange={(e) => setVoidReason(e.target.value)} placeholder="Reason (required)" />
            <label className="flex items-center gap-2 text-xs cursor-pointer">
              <Checkbox checked={preparedWastage} onCheckedChange={(c) => setPreparedWastage(Boolean(c))} />
              <span>Already prepared (record as wastage, do not return to stock)</span>
            </label>
            <div className="flex gap-2 pt-1">
              <Button variant="outline" className="flex-1" onClick={() => setVoidTarget(null)}>Cancel</Button>
              <Button variant="destructive" className="flex-1" disabled={busy} onClick={handleVoidItem}>
                Confirm Void
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* ADMIN REFUND DIALOG */}
      <Dialog open={Boolean(refundTarget)} onOpenChange={(o) => !o && setRefundTarget(null)}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle className="font-display">Issue Refund</DialogTitle>
            <DialogDescription>Invoice {refundTarget?.invoiceNo} · Max {formatINR(refundTarget?.maxAmount || 0)}</DialogDescription>
          </DialogHeader>
          <div className="space-y-3 pt-2">
            <div>
              <Label className="text-xs">Refund Amount (₹)</Label>
              <Input type="number" step="0.01" max={refundTarget?.maxAmount} value={refundAmount} onChange={(e) => setRefundAmount(e.target.value)} />
            </div>
            <div>
              <Label className="text-xs">Reason (required)</Label>
              <Input value={refundReason} onChange={(e) => setRefundReason(e.target.value)} placeholder="e.g. Overcharge / quality issue" />
            </div>
            <div className="flex gap-2 pt-1">
              <Button variant="outline" className="flex-1" onClick={() => setRefundTarget(null)}>Cancel</Button>
              <Button variant="destructive" className="flex-1" disabled={busy} onClick={handleIssueRefund}>
                Confirm Refund
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
