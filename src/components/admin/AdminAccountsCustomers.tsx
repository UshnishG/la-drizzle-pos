import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { formatINR } from '@/lib/posApi';
import { generateZReportPDF } from '@/lib/pdfGenerator';
import type { CashShift, Customer, Expense, RestaurantSettings } from '@/types/database';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { toast } from 'sonner';
import { format } from 'date-fns';
import { FileDown, Lock, Plus, Star, Wallet } from 'lucide-react';
import type { AnalyticsPayload } from './AdminOverview';

export function AdminAccountsCustomers({ settings }: { settings: RestaurantSettings | null }) {
  const queryClient = useQueryClient();
  const [openingCash, setOpeningCash] = useState('2000');
  const [declaredCash, setDeclaredCash] = useState('');
  const [closeDate, setCloseDate] = useState(format(new Date(), 'yyyy-MM-dd'));

  // Cash shift movement form
  const [movType, setMovType] = useState<'deposit' | 'withdrawal' | 'expense'>('deposit');
  const [movAmt, setMovAmt] = useState('');
  const [movReason, setMovReason] = useState('');

  // Expense form
  const [expCat, setExpCat] = useState('Supplies');
  const [expDesc, setExpDesc] = useState('');
  const [expAmt, setExpAmt] = useState('');

  // Customer form
  const [custName, setCustName] = useState('');
  const [custPhone, setCustPhone] = useState('');

  const { data: shifts = [] } = useQuery<CashShift[]>({
    queryKey: ['admin-cash-shifts'],
    queryFn: async () => {
      const { data, error } = await supabase.from('cash_shifts').select('*').order('opened_at', { ascending: false }).limit(20);
      if (error) throw error;
      return (data ?? []) as CashShift[];
    },
  });

  const { data: expenses = [] } = useQuery<Expense[]>({
    queryKey: ['admin-expenses'],
    queryFn: async () => {
      const { data, error } = await supabase.from('expenses').select('*').order('expense_date', { ascending: false }).limit(50);
      if (error) throw error;
      return (data ?? []) as Expense[];
    },
  });

  const { data: closures = [] } = useQuery({
    queryKey: ['admin-daily-closures'],
    queryFn: async () => {
      const { data } = await supabase.from('daily_closures').select('*').order('business_date', { ascending: false }).limit(30);
      return data ?? [];
    },
  });

  const { data: customers = [] } = useQuery<Customer[]>({
    queryKey: ['admin-customers'],
    queryFn: async () => {
      const { data, error } = await supabase.from('customers').select('*').order('created_at', { ascending: false }).limit(100);
      if (error) throw error;
      return (data ?? []) as Customer[];
    },
  });

  const { data: feedback = [] } = useQuery({
    queryKey: ['admin-feedback'],
    queryFn: async () => {
      const { data } = await supabase.from('customer_feedback').select('*').order('created_at', { ascending: false }).limit(50);
      return data ?? [];
    },
  });

  const openShift = shifts.find((s) => !s.closed_at);

  async function handleOpenShift() {
    const { error } = await supabase.rpc('pos_open_cash_shift', { p_opening_cash: parseFloat(openingCash) || 0 });
    if (error) toast.error(error.message);
    else {
      toast.success('Cash shift opened');
      queryClient.invalidateQueries({ queryKey: ['admin-cash-shifts'] });
    }
  }

  async function handleCloseShift() {
    if (!openShift) return;
    const { error } = await supabase.rpc('pos_close_cash_shift', {
      p_shift_id: openShift.id,
      p_declared_closing_cash: parseFloat(declaredCash) || 0,
    });
    if (error) toast.error(error.message);
    else {
      toast.success('Cash shift closed & reconciled');
      setDeclaredCash('');
      queryClient.invalidateQueries({ queryKey: ['admin-cash-shifts'] });
    }
  }

  async function handleCashMovement(e: React.FormEvent) {
    e.preventDefault();
    if (!openShift || !movAmt || !movReason.trim()) return;
    const { error } = await supabase.rpc('pos_record_cash_movement', {
      p_shift_id: openShift.id,
      p_movement_type: movType,
      p_amount: parseFloat(movAmt),
      p_reason: movReason.trim(),
    });
    if (error) toast.error(error.message);
    else {
      toast.success(`Cash ${movType} recorded`);
      setMovAmt(''); setMovReason('');
      queryClient.invalidateQueries({ queryKey: ['admin-cash-shifts'] });
    }
  }

  async function handleAddExpense(e: React.FormEvent) {
    e.preventDefault();
    if (!expDesc.trim() || !expAmt) return;
    const { error } = await supabase.from('expenses').insert({
      category: expCat.trim() || 'General',
      description: expDesc.trim(),
      amount: parseFloat(expAmt),
    });
    if (error) toast.error(error.message);
    else {
      toast.success('Expense recorded');
      setExpDesc(''); setExpAmt('');
      queryClient.invalidateQueries({ queryKey: ['admin-expenses'] });
    }
  }

  async function handleCloseDay() {
    if (!window.confirm(`Close business day ${closeDate}? Daily closures are immutable.`)) return;
    const { error } = await supabase.rpc('pos_close_business_day', { p_business_date: closeDate });
    if (error) toast.error(error.message);
    else {
      toast.success(`Closed ${closeDate} permanently`);
      queryClient.invalidateQueries({ queryKey: ['admin-daily-closures'] });
    }
  }

  async function handleAddCustomer(e: React.FormEvent) {
    e.preventDefault();
    if (!custName.trim()) return;
    const { error } = await supabase.from('customers').insert({ full_name: custName.trim(), phone: custPhone.trim() || null });
    if (error) toast.error(error.message);
    else {
      toast.success('Customer added');
      setCustName(''); setCustPhone('');
      queryClient.invalidateQueries({ queryKey: ['admin-customers'] });
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h2 className="font-display text-2xl sm:text-3xl font-semibold">Accounts, Cash &amp; Customers</h2>
        <p className="text-xs text-muted-foreground mt-0.5">Cash drawer reconciliation, expenses, immutable daily closing &amp; guest feedback.</p>
      </div>

      <Tabs defaultValue="cash" className="space-y-4">
        <TabsList className="bg-secondary/70 p-1 flex-wrap h-auto">
          <TabsTrigger value="cash">Cash Drawer &amp; Closing</TabsTrigger>
          <TabsTrigger value="expenses">Expenses ({expenses.length})</TabsTrigger>
          <TabsTrigger value="customers">Customers ({customers.length})</TabsTrigger>
          <TabsTrigger value="feedback">Feedback ({feedback.length})</TabsTrigger>
        </TabsList>

        <TabsContent value="cash" className="mt-0 space-y-4">
          <div className="grid lg:grid-cols-2 gap-4">
            <div className="pos-surface p-5 space-y-4">
              <div className="flex items-center gap-2 font-display text-lg font-semibold">
                <Wallet className="h-5 w-5 text-primary" /> Cash Drawer Shift
              </div>
              {openShift ? (
                <div className="space-y-3 text-sm">
                  <div className="rounded-lg bg-emerald-50 border border-emerald-200 p-3 text-xs">
                    Active shift opened {format(new Date(openShift.opened_at), 'dd MMM, HH:mm')} with <strong>{formatINR(openShift.opening_cash)}</strong>
                  </div>
                  <div className="flex gap-2">
                    <Input type="number" step="0.01" value={declaredCash} onChange={(e) => setDeclaredCash(e.target.value)} placeholder="Declared closing cash (₹)" />
                    <Button onClick={handleCloseShift}>Close Shift</Button>
                  </div>
                  <form onSubmit={handleCashMovement} className="grid grid-cols-3 gap-1.5 pt-2 border-t">
                    <select
                      value={movType}
                      onChange={(e) => setMovType(e.target.value as 'deposit' | 'withdrawal' | 'expense')}
                      className="h-9 rounded-md border bg-background px-2 text-xs"
                    >
                      <option value="deposit">Deposit (+)</option>
                      <option value="withdrawal">Withdraw (-)</option>
                      <option value="expense">Expense (-)</option>
                    </select>
                    <Input type="number" step="0.01" placeholder="Amt ₹" value={movAmt} onChange={(e) => setMovAmt(e.target.value)} className="h-9 text-xs" />
                    <Input placeholder="Reason" value={movReason} onChange={(e) => setMovReason(e.target.value)} className="h-9 text-xs" />
                    <Button type="submit" size="sm" variant="outline" className="col-span-3 h-8 text-xs">Record Cash Movement</Button>
                  </form>
                </div>
              ) : (
                <div className="flex gap-2">
                  <Input type="number" step="0.01" value={openingCash} onChange={(e) => setOpeningCash(e.target.value)} placeholder="Opening cash (₹)" />
                  <Button onClick={handleOpenShift}>Open Shift</Button>
                </div>
              )}
            </div>

            <div className="pos-surface p-5 space-y-4">
              <div className="flex items-center gap-2 font-display text-lg font-semibold">
                <Lock className="h-5 w-5 text-amber-700" /> Immutable Daily Closure
              </div>
              <div className="flex gap-2">
                <Input type="date" value={closeDate} onChange={(e) => setCloseDate(e.target.value)} />
                <Button onClick={handleCloseDay}>Close Day</Button>
              </div>
              {shifts.filter((s) => s.closed_at).length > 0 && (
                <div className="pt-2 border-t space-y-1.5 text-xs">
                  <div className="font-semibold text-muted-foreground uppercase tracking-wider text-[10px]">Recent Closed Shifts</div>
                  {shifts.filter((s) => s.closed_at).slice(0, 4).map((sh) => {
                    const diff = Number(sh.declared_closing_cash ?? 0) - Number(sh.expected_closing_cash ?? 0);
                    return (
                      <div key={sh.id} className="flex justify-between items-center">
                        <span>{format(new Date(sh.opened_at), 'dd MMM')} · Exp {formatINR(sh.expected_closing_cash)}</span>
                        <span className={`font-mono-num font-bold ${diff === 0 ? 'text-emerald-700' : diff > 0 ? 'text-sky-700' : 'text-red-700'}`}>
                          {diff >= 0 ? '+' : ''}{formatINR(diff)}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          <div className="pos-surface overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-b bg-muted/40 text-xs uppercase tracking-wider text-muted-foreground">
                <tr>
                  <th className="px-4 py-3 text-left">Business Date</th>
                  <th className="px-4 py-3 text-right">Gross Billed</th>
                  <th className="px-4 py-3 text-right">Collections</th>
                  <th className="px-4 py-3 text-right">Refunds</th>
                  <th className="px-4 py-3 text-right">Z-Report</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {closures.map((c: { id: string; business_date: string; snapshot: AnalyticsPayload }) => (
                  <tr key={c.id}>
                    <td className="px-4 py-2.5 font-mono-num font-bold">{c.business_date}</td>
                    <td className="px-4 py-2.5 text-right font-mono-num">{formatINR(c.snapshot?.summary?.gross_billed)}</td>
                    <td className="px-4 py-2.5 text-right font-mono-num">{formatINR(c.snapshot?.summary?.net_collections)}</td>
                    <td className="px-4 py-2.5 text-right font-mono-num">{formatINR(c.snapshot?.summary?.refunds)}</td>
                    <td className="px-4 py-2.5 text-right">
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7 gap-1 text-xs"
                        onClick={() =>
                          generateZReportPDF(
                            {
                              dateLabel: c.business_date,
                              invoiceCount: c.snapshot?.summary?.invoice_count || 0,
                              grossBilled: Number(c.snapshot?.summary?.gross_billed || 0),
                              netCollections: Number(c.snapshot?.summary?.net_collections || 0),
                              refunds: Number(c.snapshot?.summary?.refunds || 0),
                              discounts: Number(c.snapshot?.summary?.discounts || 0),
                              tax: Number(c.snapshot?.summary?.tax || 0),
                              expenses: Number(c.snapshot?.expenses || 0),
                              tenders: c.snapshot?.tenders || [],
                            },
                            settings
                          )
                        }
                      >
                        <FileDown className="h-3.5 w-3.5" /> PDF
                      </Button>
                    </td>
                  </tr>
                ))}
                {closures.length === 0 && (
                  <tr><td colSpan={5} className="p-8 text-center text-muted-foreground">No daily closures yet.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </TabsContent>

        <TabsContent value="expenses" className="mt-0 space-y-4">
          <form onSubmit={handleAddExpense} className="pos-surface p-4 grid sm:grid-cols-4 gap-2 items-end">
            <div><Label className="text-xs">Category</Label><Input value={expCat} onChange={(e) => setExpCat(e.target.value)} /></div>
            <div><Label className="text-xs">Description</Label><Input required value={expDesc} onChange={(e) => setExpDesc(e.target.value)} placeholder="Vegetables / Gas cylinder" /></div>
            <div><Label className="text-xs">Amount (₹)</Label><Input required type="number" step="0.01" value={expAmt} onChange={(e) => setExpAmt(e.target.value)} /></div>
            <Button type="submit" className="gap-1"><Plus className="h-4 w-4" /> Record</Button>
          </form>
          <div className="pos-surface overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-b bg-muted/40 text-xs uppercase tracking-wider text-muted-foreground">
                <tr>
                  <th className="px-4 py-3 text-left">Date</th>
                  <th className="px-4 py-3 text-left">Category</th>
                  <th className="px-4 py-3 text-left">Description</th>
                  <th className="px-4 py-3 text-right">Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {expenses.map((ex) => (
                  <tr key={ex.id}>
                    <td className="px-4 py-2.5 text-xs font-mono-num">{ex.expense_date}</td>
                    <td className="px-4 py-2.5 text-xs font-semibold">{ex.category}</td>
                    <td className="px-4 py-2.5">{ex.description}</td>
                    <td className="px-4 py-2.5 text-right font-mono-num font-bold">{formatINR(ex.amount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </TabsContent>

        <TabsContent value="customers" className="mt-0 space-y-4">
          <form onSubmit={handleAddCustomer} className="pos-surface p-4 flex flex-wrap gap-2 items-end">
            <div className="flex-1 min-w-[160px]"><Label className="text-xs">Guest Name</Label><Input required value={custName} onChange={(e) => setCustName(e.target.value)} /></div>
            <div className="w-48"><Label className="text-xs">Phone</Label><Input value={custPhone} onChange={(e) => setCustPhone(e.target.value)} /></div>
            <Button type="submit">Add Customer</Button>
          </form>
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {customers.map((c) => (
              <div key={c.id} className="pos-surface p-3.5">
                <div className="font-semibold text-sm">{c.full_name || 'Guest'}</div>
                <div className="text-xs text-muted-foreground">{c.phone || c.email || 'No contact'}</div>
              </div>
            ))}
          </div>
        </TabsContent>

        <TabsContent value="feedback" className="mt-0 space-y-3">
          {feedback.map((f: { id: string; rating: number; comments: string | null; created_at: string }) => (
            <div key={f.id} className="pos-surface p-4 flex items-start justify-between gap-3">
              <div>
                <div className="flex items-center gap-1 text-amber-500">
                  {Array.from({ length: f.rating }).map((_, i) => <Star key={i} className="h-4 w-4 fill-amber-400" />)}
                </div>
                <p className="text-sm mt-1">{f.comments || 'No comment left.'}</p>
              </div>
              <span className="text-xs text-muted-foreground shrink-0">{format(new Date(f.created_at), 'dd MMM, HH:mm')}</span>
            </div>
          ))}
          {feedback.length === 0 && <div className="pos-surface p-10 text-center text-sm text-muted-foreground">No guest feedback yet.</div>}
        </TabsContent>
      </Tabs>
    </div>
  );
}
