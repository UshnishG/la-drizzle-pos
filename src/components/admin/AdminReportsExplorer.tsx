import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { formatINR } from '@/lib/posApi';
import { generateZReportPDF } from '@/lib/pdfGenerator';
import type { RestaurantSettings } from '@/types/database';
import type { AnalyticsPayload } from './AdminOverview';
import * as XLSX from 'xlsx';
import { format } from 'date-fns';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { toast } from 'sonner';
import { ChevronLeft, ChevronRight, Database, FileDown, Save, Search } from 'lucide-react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';

const ALLOWED_TABLES = [
  'profiles','user_roles','admin_invitations','restaurant_settings',
  'staff_members','staff_registration_requests','staff_shifts','staff_login_attempts',
  'pos_devices','pos_sessions',
  'table_sections','tables','table_visits','reservations','table_transfers','table_requests',
  'menu_categories','menu_items','menu_item_variants','menu_addons','promotions','tax_profiles','tax_rates',
  'orders','order_items','order_item_addons',
  'preparation_tickets','preparation_ticket_items','preparation_events','order_ready_notifications',
  'invoices','invoice_lines','invoice_adjustments','payments','refunds',
  'cash_shifts','cash_movements','expenses','daily_closures',
  'inventory_items','inventory_lots','recipe_components','stock_movements','stock_counts',
  'liquor_bottles','liquor_pours','suppliers','purchase_orders','purchase_items',
  'customers','customer_feedback','loyalty_ledger',
  'integration_orders','print_jobs','pos_audit_log',
];

export function AdminReportsPanel({ settings }: { settings: RestaurantSettings | null }) {
  const today = format(new Date(), 'yyyy-MM-dd');
  const [fromDate, setFromDate] = useState(today);
  const [toDate, setToDate] = useState(today);

  const { data } = useQuery<AnalyticsPayload>({
    queryKey: ['admin-report-analytics', fromDate, toDate],
    queryFn: async () => {
      const { data: res, error } = await supabase.rpc('pos_admin_analytics', {
        p_from_date: fromDate,
        p_to_date: toDate,
      });
      if (error) throw error;
      return res as AnalyticsPayload;
    },
  });

  function exportExcel() {
    if (!data) return;
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet([data.summary]), 'Summary');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(data.tenders), 'Tenders');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(data.best_sellers), 'BestSellers');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(data.staff_performance), 'Staff');
    XLSX.writeFile(wb, `LaDrizzle_Report_${fromDate}_to_${toDate}.xlsx`);
    toast.success('Excel report downloaded');
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="font-display text-2xl sm:text-3xl font-semibold">Reports &amp; Analytics</h2>
          <p className="text-xs text-muted-foreground mt-0.5">Separates gross billed, net collections, refunds &amp; outstanding clearly.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Input type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} className="h-9 w-36 bg-card text-xs" />
          <Input type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} className="h-9 w-36 bg-card text-xs" />
          <Button size="sm" variant="outline" className="gap-1.5" onClick={exportExcel}>
            <FileDown className="h-4 w-4" /> Excel
          </Button>
          <Button
            size="sm"
            className="gap-1.5"
            onClick={() =>
              data &&
              generateZReportPDF(
                {
                  dateLabel: `${fromDate} to ${toDate}`,
                  invoiceCount: data.summary.invoice_count,
                  grossBilled: Number(data.summary.gross_billed),
                  netCollections: Number(data.summary.net_collections),
                  refunds: Number(data.summary.refunds),
                  discounts: Number(data.summary.discounts),
                  tax: Number(data.summary.tax),
                  expenses: Number(data.expenses),
                  tenders: data.tenders,
                },
                settings
              )
            }
          >
            <FileDown className="h-4 w-4" /> PDF Z-Report
          </Button>
        </div>
      </div>

      {data && (
        <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
          {[
            ['Gross Billed', formatINR(data.summary.gross_billed)],
            ['Net Collections', formatINR(data.summary.net_collections)],
            ['Refunds Issued', formatINR(data.summary.refunds)],
            ['Outstanding Due', formatINR(data.summary.outstanding)],
            ['Discounts', formatINR(data.summary.discounts)],
            ['Total Tax', formatINR(data.summary.tax)],
            ['Tips', formatINR(data.summary.tips)],
            ['Expenses', formatINR(data.expenses)],
          ].map(([k, v]) => (
            <div key={k} className="pos-surface p-4">
              <div className="text-xs text-muted-foreground">{k}</div>
              <div className="font-mono-num text-xl font-bold mt-1">{v}</div>
            </div>
          ))}
        </div>
      )}

      {data && (
        <div className="grid lg:grid-cols-2 gap-4">
          <div className="pos-surface p-4 space-y-2">
            <h3 className="font-display text-lg font-semibold">Staff Performance</h3>
            {data.staff_performance.length === 0 ? <p className="text-xs text-muted-foreground">No orders in range.</p> : (
              data.staff_performance.map((s) => (
                <div key={s.staff_code} className="flex justify-between text-xs border-b py-1.5 last:border-0">
                  <span><strong className="font-mono text-primary">{s.staff_code}</strong> · {s.full_name}</span>
                  <span className="font-mono-num">{s.orders} orders · <strong>{formatINR(s.revenue)}</strong></span>
                </div>
              ))
            )}
          </div>
          <div className="pos-surface p-4 space-y-2">
            <h3 className="font-display text-lg font-semibold">Best Sellers</h3>
            {data.best_sellers.length === 0 ? <p className="text-xs text-muted-foreground">No sales in range.</p> : (
              data.best_sellers.map((b) => (
                <div key={b.name} className="flex justify-between text-xs border-b py-1.5 last:border-0">
                  <span className="font-medium">{b.name}</span>
                  <span className="font-mono-num">{b.qty}× · <strong>{formatINR(b.revenue)}</strong></span>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export function AdminRecordsExplorer() {
  const [table, setTable] = useState('pos_audit_log');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [selectedRow, setSelectedRow] = useState<Record<string, unknown> | null>(null);

  const { data, isFetching, error } = useQuery<{ table: string; total: number; page: number; page_size: number; rows: Record<string, unknown>[] }>({
    queryKey: ['admin-explorer', table, search, page],
    queryFn: async () => {
      const { data: res, error: err } = await supabase.rpc('pos_admin_query_table', {
        p_table_name: table,
        p_search: search.trim() || null,
        p_page: page,
        p_page_size: 25,
      });
      if (err) throw err;
      return res;
    },
  });

  const rows = data?.rows || [];
  const columns = rows.length > 0 ? Object.keys(rows[0]).slice(0, 7) : [];
  const totalPages = data ? Math.max(1, Math.ceil(data.total / data.page_size)) : 1;

  return (
    <div className="space-y-5">
      <div>
        <h2 className="font-display text-2xl sm:text-3xl font-semibold flex items-center gap-2">
          <Database className="h-6 w-6 text-primary" /> Records Explorer &amp; Audit
        </h2>
        <p className="text-xs text-muted-foreground mt-0.5">
          Server-allowlisted read-only explorer covering all 54 public domain tables. Credential hashes &amp; arbitrary SQL are strictly excluded.
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Select value={table} onValueChange={(v) => { setTable(v); setPage(1); }}>
          <SelectTrigger className="w-64 bg-card font-mono text-xs"><SelectValue /></SelectTrigger>
          <SelectContent className="max-h-80">
            {ALLOWED_TABLES.map((t) => <SelectItem key={t} value={t} className="font-mono text-xs">{t}</SelectItem>)}
          </SelectContent>
        </Select>

        <div className="relative flex-1 min-w-[200px]">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} placeholder="Filter rows…" className="pl-9 bg-card" />
        </div>

        <span className="text-xs text-muted-foreground font-mono-num">{data?.total ?? 0} rows</span>
        <Button
          size="sm"
          variant="outline"
          disabled={rows.length === 0}
          className="h-9 gap-1.5 text-xs"
          onClick={() => {
            const blob = new Blob([JSON.stringify(rows, null, 2)], { type: 'application/json' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `LaDrizzle_${table}_p${page}.json`;
            a.click();
            URL.revokeObjectURL(url);
            toast.success('Exported current page as JSON');
          }}
        >
          <FileDown className="h-3.5 w-3.5" /> Export JSON
        </Button>
      </div>

      {error && (
        <div className="rounded-xl border border-destructive/30 bg-destructive/5 p-3 text-xs text-destructive">
          {error instanceof Error ? error.message : 'Unable to query table'}
        </div>
      )}

      <div className="pos-surface overflow-x-auto">
        <table className="w-full text-xs">
          <thead className="border-b bg-muted/40 uppercase tracking-wider text-muted-foreground">
            <tr>
              {columns.map((c) => <th key={c} className="px-3 py-2.5 text-left whitespace-nowrap">{c}</th>)}
            </tr>
          </thead>
          <tbody className="divide-y font-mono">
            {rows.map((r, i) => (
              <tr key={i} className="hover:bg-primary/5 cursor-pointer" onClick={() => setSelectedRow(r)}>
                {columns.map((c) => {
                  const val = r[c];
                  const text = val === null || val === undefined ? '—' : typeof val === 'object' ? JSON.stringify(val) : String(val);
                  return (
                    <td key={c} className="px-3 py-2 max-w-[220px] truncate" title={text}>
                      {text}
                    </td>
                  );
                })}
              </tr>
            ))}
            {rows.length === 0 && (
              <tr><td colSpan={Math.max(1, columns.length)} className="p-8 text-center font-sans text-muted-foreground">{isFetching ? 'Loading…' : 'No rows found.'}</td></tr>
            )}
          </tbody>
        </table>
      </div>

      <div className="flex items-center justify-between text-xs">
        <span>Page {page} of {totalPages} · Click any row to inspect details / audit diff</span>
        <div className="flex gap-1.5">
          <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
            <ChevronLeft className="h-4 w-4" /> Prev
          </Button>
          <Button size="sm" variant="outline" disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)}>
            Next <ChevronRight className="h-4 w-4" />
          </Button>
        </div>
      </div>

      <Dialog open={Boolean(selectedRow)} onOpenChange={(o) => !o && setSelectedRow(null)}>
        <DialogContent className="max-w-3xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="font-display">Record Inspector — {table}</DialogTitle>
            <DialogDescription>Read-only persisted snapshot from PostgreSQL.</DialogDescription>
          </DialogHeader>
          {selectedRow && table === 'pos_audit_log' ? (
            <div className="grid md:grid-cols-2 gap-3 text-xs pt-2">
              <div className="space-y-1">
                <div className="font-bold uppercase tracking-wider text-muted-foreground">Before</div>
                <pre className="rounded-lg border bg-muted/40 p-3 overflow-auto max-h-96 font-mono text-[11px]">
                  {JSON.stringify(selectedRow.before_data ?? null, null, 2)}
                </pre>
              </div>
              <div className="space-y-1">
                <div className="font-bold uppercase tracking-wider text-emerald-700">After</div>
                <pre className="rounded-lg border bg-emerald-50/40 p-3 overflow-auto max-h-96 font-mono text-[11px]">
                  {JSON.stringify(selectedRow.after_data ?? null, null, 2)}
                </pre>
              </div>
            </div>
          ) : selectedRow ? (
            <pre className="rounded-lg border bg-muted/40 p-3 overflow-auto max-h-[60vh] font-mono text-[11px] mt-2">
              {JSON.stringify(selectedRow, null, 2)}
            </pre>
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}

export function AdminSettingsPanel({ settings }: { settings: RestaurantSettings | null }) {
  const queryClient = useQueryClient();
  const [form, setForm] = useState({
    name: settings?.name || 'La Drizzle',
    address: settings?.address || '',
    phone: settings?.phone || '',
    email: settings?.email || '',
    gstin: settings?.gstin || '',
    fssai_number: settings?.fssai_number || '',
    licence_number: settings?.licence_number || '',
    upi_vpa: settings?.upi_vpa || '',
    invoice_prefix: settings?.invoice_prefix || 'LD',
    receipt_footer: settings?.receipt_footer || '',
    receipt_width: settings?.receipt_width || '80mm',
    auto_deduct_inventory: settings?.auto_deduct_inventory ?? true,
    guest_qr_enabled: settings?.guest_qr_enabled ?? true,
  });

  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [pwSaving, setPwSaving] = useState(false);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    const { error } = await supabase.from('restaurant_settings').update({ ...form, updated_at: new Date().toISOString() }).eq('id', true);
    if (error) toast.error(error.message);
    else {
      toast.success('Restaurant settings saved');
      queryClient.invalidateQueries({ queryKey: ['admin-settings'] });
      queryClient.invalidateQueries({ queryKey: ['pos-bootstrap'] });
    }
  }

  async function handleUpdatePassword(e: React.FormEvent) {
    e.preventDefault();
    if (newPassword.length < 8) {
      toast.error('Password must be at least 8 characters');
      return;
    }
    if (newPassword !== confirmPassword) {
      toast.error('Passwords do not match');
      return;
    }
    setPwSaving(true);
    try {
      const { error } = await supabase.auth.updateUser({ password: newPassword });
      if (error) throw error;
      toast.success('Admin password updated — you can now sign in with email & password!');
      setNewPassword('');
      setConfirmPassword('');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not update password');
    } finally {
      setPwSaving(false);
    }
  }

  return (
    <div className="space-y-6 max-w-3xl">
      <div>
        <h2 className="font-display text-2xl sm:text-3xl font-semibold">Settings &amp; Integrations</h2>
        <p className="text-xs text-muted-foreground mt-0.5">Configure outlet identity, invoice fields, receipt format &amp; external integration status.</p>
      </div>

      <form onSubmit={save} className="pos-surface p-6 space-y-4">
        <div className="grid sm:grid-cols-2 gap-3">
          <div><Label className="text-xs">Restaurant Name</Label><Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></div>
          <div><Label className="text-xs">Invoice Prefix</Label><Input value={form.invoice_prefix} onChange={(e) => setForm({ ...form, invoice_prefix: e.target.value })} /></div>
          <div className="sm:col-span-2"><Label className="text-xs">Address</Label><Input value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} /></div>
          <div><Label className="text-xs">Phone</Label><Input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></div>
          <div><Label className="text-xs">Email</Label><Input value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></div>
          <div><Label className="text-xs">GSTIN</Label><Input value={form.gstin} onChange={(e) => setForm({ ...form, gstin: e.target.value })} /></div>
          <div><Label className="text-xs">FSSAI Number</Label><Input value={form.fssai_number} onChange={(e) => setForm({ ...form, fssai_number: e.target.value })} /></div>
          <div><Label className="text-xs">Bar / Excise Licence</Label><Input value={form.licence_number} onChange={(e) => setForm({ ...form, licence_number: e.target.value })} /></div>
          <div><Label className="text-xs">UPI VPA (for reference)</Label><Input value={form.upi_vpa} onChange={(e) => setForm({ ...form, upi_vpa: e.target.value })} placeholder="ladrizzle@upi" /></div>
          <div className="sm:col-span-2"><Label className="text-xs">Receipt Footer</Label><Input value={form.receipt_footer} onChange={(e) => setForm({ ...form, receipt_footer: e.target.value })} /></div>
        </div>

        <div className="flex flex-wrap gap-6 pt-2 border-t text-xs">
          <label className="flex items-center gap-2"><Switch checked={form.auto_deduct_inventory} onCheckedChange={(c) => setForm({ ...form, auto_deduct_inventory: c })} /> Auto-deduct recipes on order</label>
          <label className="flex items-center gap-2"><Switch checked={form.guest_qr_enabled} onCheckedChange={(c) => setForm({ ...form, guest_qr_enabled: c })} /> Guest QR ordering enabled</label>
        </div>

        <Button type="submit" className="gap-1.5"><Save className="h-4 w-4" /> Save Settings</Button>
      </form>

      {/* Admin Password Setup / Change */}
      <form onSubmit={handleUpdatePassword} className="pos-surface p-5 space-y-3">
        <div>
          <h3 className="font-display text-lg font-semibold">Set / Change Admin Password</h3>
          <p className="text-xs text-muted-foreground">
            Set a password for your signed-in Admin account so you can log in with Email &amp; Password anytime (without waiting for an email OTP/link).
          </p>
        </div>
        <div className="grid sm:grid-cols-2 gap-3">
          <div>
            <Label className="text-xs">New Password (min 8 chars)</Label>
            <Input type="password" minLength={8} required value={newPassword} onChange={(e) => setNewPassword(e.target.value)} placeholder="••••••••" />
          </div>
          <div>
            <Label className="text-xs">Confirm Password</Label>
            <Input type="password" minLength={8} required value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} placeholder="••••••••" />
          </div>
        </div>
        <Button type="submit" variant="outline" disabled={pwSaving}>
          {pwSaving ? 'Updating…' : 'Save Password'}
        </Button>
      </form>

      <div className="pos-surface p-5 space-y-2.5 text-xs">
        <h3 className="font-display text-lg font-semibold">External Integration Status</h3>
        {[
          ['Automated Payment Gateway (UPI/Card Webhooks)', 'Not configured — Manual tender recording active'],
          ['Thermal Printer Bridge (ESC/POS)', 'Browser print fallback (58mm / 80mm / A4 PDF) active'],
          ['WhatsApp / Email Receipts', 'Not configured — Provider credentials required'],
          ['Swiggy / Zomato Aggregators', 'Schema ready (integration_orders) — API keys required'],
        ].map(([name, status]) => (
          <div key={name} className="flex flex-wrap justify-between gap-2 border-b py-2 last:border-0">
            <span className="font-medium">{name}</span>
            <span className="text-amber-800">{status}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
