import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { formatINR } from '@/lib/posApi';
import { format } from 'date-fns';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import {
  AlertTriangle,
  BarChart3,
  Clock,
  Receipt,
  RefreshCw,
  TrendingUp,
  Users,
  Wallet,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';

export interface AnalyticsPayload {
  range: { from: string; to: string };
  summary: {
    invoice_count: number;
    gross_billed: number;
    subtotal: number;
    discounts: number;
    tax: number;
    tips: number;
    avg_bill: number;
    net_collections: number;
    refunds: number;
    outstanding: number;
  };
  tenders: Array<{ method: string; amount: number; count: number }>;
  station_split: Array<{ station: string; revenue: number; qty: number }>;
  best_sellers: Array<{ name: string; qty: number; revenue: number }>;
  staff_performance: Array<{ staff_code: string; full_name: string; orders: number; revenue: number }>;
  hourly: Array<{ hour: number; revenue: number; orders: number }>;
  expenses: number;
  low_stock: Array<{ id: string; name: string; on_hand: number; reorder_level: number; base_unit: string }>;
  active_tables: number;
  open_orders: number;
  avg_prep_minutes: number;
  void_count: number;
}

const PIE_COLORS = ['#1B4D3E', '#BD8538', '#3B82F6', '#7C3AED', '#64748B'];

export function AdminOverview({ onNavigate }: { onNavigate: (tab: string) => void }) {
  const today = format(new Date(), 'yyyy-MM-dd');
  const [fromDate, setFromDate] = useState(today);
  const [toDate, setToDate] = useState(today);

  const { data, isLoading, isFetching, refetch, error } = useQuery<AnalyticsPayload>({
    queryKey: ['admin-analytics', fromDate, toDate],
    queryFn: async () => {
      const { data: res, error: err } = await supabase.rpc('pos_admin_analytics', {
        p_from_date: fromDate,
        p_to_date: toDate,
      });
      if (err) throw err;
      return res as AnalyticsPayload;
    },
    refetchInterval: 20000,
  });

  const { data: recentAudit = [] } = useQuery({
    queryKey: ['admin-recent-audit'],
    queryFn: async () => {
      const { data: rows } = await supabase
        .from('pos_audit_log')
        .select('id, entity, action, entity_id, changed_at')
        .order('id', { ascending: false })
        .limit(8);
      return rows ?? [];
    },
  });

  const s = data?.summary;
  const foodRev = data?.station_split.find((x) => x.station === 'kitchen')?.revenue ?? 0;
  const barRev = data?.station_split.find((x) => x.station === 'bar')?.revenue ?? 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="font-display text-2xl sm:text-3xl font-semibold">Executive Overview</h2>
          <p className="text-xs text-muted-foreground mt-0.5">
            Live database metrics (Asia/Kolkata). Zero hardcoded values.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Input type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} className="h-9 w-36 bg-card text-xs" />
          <span className="text-xs text-muted-foreground">to</span>
          <Input type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} className="h-9 w-36 bg-card text-xs" />
          <Button size="sm" variant="outline" onClick={() => refetch()} className="h-9 gap-1.5">
            <RefreshCw className={`h-3.5 w-3.5 ${isFetching ? 'animate-spin' : ''}`} /> Refresh
          </Button>
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive">
          Unable to load live analytics: {error instanceof Error ? error.message : 'Ensure the POS database migrations are applied.'}
        </div>
      )}

      {/* Primary KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <KpiCard label="Gross Billed" value={formatINR(s?.gross_billed)} sub={`${s?.invoice_count ?? 0} invoices`} icon={Receipt} accent />
        <KpiCard label="Net Collections" value={formatINR(s?.net_collections)} sub={`Refunds: ${formatINR(s?.refunds)}`} icon={Wallet} />
        <KpiCard label="Average Bill" value={formatINR(s?.avg_bill)} sub={`Discounts: ${formatINR(s?.discounts)}`} icon={TrendingUp} />
        <KpiCard label="Active Floor" value={`${data?.active_tables ?? 0} tables`} sub={`${data?.open_orders ?? 0} open orders`} icon={Users} />
      </div>

      {/* Secondary KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <KpiCard label="Outstanding" value={formatINR(s?.outstanding)} sub="Unpaid / partial bills" icon={Clock} />
        <KpiCard label="Kitchen vs Bar" value={`${formatINR(foodRev).replace('.00', '')} / ${formatINR(barRev).replace('.00', '')}`} sub="Food / Bar order value" icon={BarChart3} />
        <KpiCard label="Avg Prep Time" value={`${data?.avg_prep_minutes ?? 0} min`} sub={`${data?.void_count ?? 0} voided items`} icon={Clock} />
        <KpiCard label="Expenses" value={formatINR(data?.expenses)} sub={`Low stock: ${data?.low_stock.length ?? 0}`} icon={AlertTriangle} />
      </div>

      {/* Charts */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
        <div className="pos-surface p-5 xl:col-span-2">
          <h3 className="font-display text-lg font-semibold mb-4">Hourly Sales Trend</h3>
          <div className="h-[240px]">
            {(data?.hourly || []).length === 0 ? (
              <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
                {isLoading ? 'Loading…' : 'No orders recorded in this date range yet.'}
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={(data?.hourly || []).map((h) => ({ ...h, label: `${h.hour}:00` }))}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E8E0D5" />
                  <XAxis dataKey="label" tick={{ fontSize: 11 }} />
                  <YAxis tick={{ fontSize: 11 }} />
                  <Tooltip formatter={(val: number) => formatINR(val)} />
                  <Bar dataKey="revenue" fill="#1B4D3E" radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>

        <div className="pos-surface p-5">
          <h3 className="font-display text-lg font-semibold mb-4">Tender Mix</h3>
          <div className="h-[240px]">
            {(data?.tenders || []).length === 0 ? (
              <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
                No confirmed payments yet.
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={data?.tenders || []}
                    dataKey="amount"
                    nameKey="method"
                    cx="50%"
                    cy="50%"
                    innerRadius={48}
                    outerRadius={80}
                    paddingAngle={3}
                  >
                    {(data?.tenders || []).map((_, idx) => (
                      <Cell key={idx} fill={PIE_COLORS[idx % PIE_COLORS.length]} />
                    ))}
                  </Pie>
                  <Tooltip formatter={(val: number) => formatINR(val)} />
                </PieChart>
              </ResponsiveContainer>
            )}
          </div>
          <div className="mt-2 flex flex-wrap gap-2 justify-center text-xs">
            {(data?.tenders || []).map((t, i) => (
              <span key={t.method} className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-full" style={{ background: PIE_COLORS[i % PIE_COLORS.length] }} />
                <span className="uppercase font-medium">{t.method}</span>
                <span className="font-mono-num text-muted-foreground">{formatINR(t.amount)}</span>
              </span>
            ))}
          </div>
        </div>
      </div>

      {/* Bottom Drilldown Panels */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="pos-surface p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="font-display text-lg font-semibold">Best Sellers</h3>
            <button type="button" onClick={() => onNavigate('reports')} className="text-xs font-semibold text-primary hover:underline">
              Full report
            </button>
          </div>
          {(data?.best_sellers || []).length === 0 ? (
            <p className="text-xs text-muted-foreground py-4">No sales in range.</p>
          ) : (
            <div className="space-y-2">
              {(data?.best_sellers || []).slice(0, 6).map((b) => (
                <div key={b.name} className="flex items-center justify-between text-xs border-b pb-1.5 last:border-0">
                  <span className="font-medium truncate">{b.name}</span>
                  <span className="font-mono-num shrink-0 text-muted-foreground">
                    {b.qty}× · <strong className="text-foreground">{formatINR(b.revenue)}</strong>
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="pos-surface p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="font-display text-lg font-semibold">Low Stock Alerts</h3>
            <button type="button" onClick={() => onNavigate('inventory')} className="text-xs font-semibold text-primary hover:underline">
              Manage stock
            </button>
          </div>
          {(data?.low_stock || []).length === 0 ? (
            <p className="text-xs text-emerald-700 py-4">All tracked ingredients are above reorder level.</p>
          ) : (
            <div className="space-y-2">
              {(data?.low_stock || []).slice(0, 6).map((item) => (
                <div key={item.id} className="flex items-center justify-between text-xs rounded-lg border border-amber-300/60 bg-amber-50/70 px-3 py-2">
                  <span className="font-medium truncate">{item.name}</span>
                  <span className="font-mono-num font-bold text-amber-900 shrink-0">
                    {item.on_hand} / {item.reorder_level} {item.base_unit}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="pos-surface p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="font-display text-lg font-semibold">Recent Activity</h3>
            <button type="button" onClick={() => onNavigate('explorer')} className="text-xs font-semibold text-primary hover:underline">
              Audit log
            </button>
          </div>
          {recentAudit.length === 0 ? (
            <p className="text-xs text-muted-foreground py-4">No audit events recorded yet.</p>
          ) : (
            <div className="space-y-2">
              {recentAudit.map((ev: { id: number; entity: string; action: string; changed_at: string }) => (
                <div key={ev.id} className="flex items-center justify-between text-xs border-b pb-1.5 last:border-0">
                  <span className="truncate">
                    <span className="rounded bg-secondary px-1.5 py-0.5 text-[10px] font-bold mr-1.5">{ev.action}</span>
                    <span className="font-medium">{ev.entity}</span>
                  </span>
                  <span className="font-mono-num text-[11px] text-muted-foreground shrink-0">
                    {format(new Date(ev.changed_at), 'HH:mm:ss')}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function KpiCard({
  label,
  value,
  sub,
  icon: Icon,
  accent = false,
}: {
  label: string;
  value: string;
  sub: string;
  icon: React.ComponentType<{ className?: string }>;
  accent?: boolean;
}) {
  return (
    <div className={`pos-surface p-4 space-y-2 ${accent ? 'border-primary/35 bg-primary/[0.03]' : ''}`}>
      <div className="flex items-center justify-between">
        <span className="text-xs font-medium text-muted-foreground">{label}</span>
        <span className={`flex h-8 w-8 items-center justify-center rounded-lg ${accent ? 'bg-primary text-primary-foreground' : 'bg-secondary text-foreground'}`}>
          <Icon className="h-4 w-4" />
        </span>
      </div>
      <div className="font-mono-num text-xl sm:text-2xl font-bold tracking-tight truncate">{value}</div>
      <div className="text-[11px] text-muted-foreground truncate">{sub}</div>
    </div>
  );
}
