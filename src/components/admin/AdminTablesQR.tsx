import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import type { RestaurantTable, TableSection } from '@/types/database';
import QRCode from 'qrcode';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { toast } from 'sonner';
import { Download, ExternalLink, LayoutGrid, Move, Plus, Printer, RefreshCw } from 'lucide-react';
import { AdminFloorLayoutEditor } from './AdminFloorLayoutEditor';

function TableQRCard({
  table,
  sections,
  onRotate,
  onChangeSection,
}: {
  table: RestaurantTable;
  sections: TableSection[];
  onRotate: (id: string) => void;
  onChangeSection: (tableId: string, sectionId: string) => void;
}) {
  const [dataUrl, setDataUrl] = useState('');
  const qrUrl = `${window.location.origin}/q/${table.qr_token}`;

  useEffect(() => {
    QRCode.toDataURL(qrUrl, { width: 280, margin: 2, color: { dark: '#1A1D1B', light: '#FFFFFF' } })
      .then(setDataUrl)
      .catch(() => setDataUrl(''));
  }, [qrUrl]);

  function handlePrintCard() {
    const w = window.open('', '_blank', 'width=420,height=560');
    if (!w) return;
    w.document.write(`<!doctype html><html><head><title>${table.label || `Table ${table.number}`} QR</title>
    <style>body{font-family:Georgia,serif;text-align:center;padding:32px;color:#1A1D1B}
    .card{border:2px solid #1B4D3E;border-radius:16px;padding:28px;max-width:300px;margin:0 auto}
    h1{margin:0;font-size:26px;color:#1B4D3E}p{font-family:sans-serif;font-size:12px;color:#666}
    img{width:220px;height:220px;margin:16px 0}
    .tbl{font-family:sans-serif;font-size:18px;font-weight:700;letter-spacing:0.08em}</style></head>
    <body><div class="card"><h1>La Drizzle</h1><p>Scan to view menu &amp; order</p>
    <img src="${dataUrl}" /><div class="tbl">${(table.label || `Table ${table.number}`).toUpperCase()}</div>
    <p style="margin-top:8px;font-size:10px">${qrUrl}</p></div>
    <script>window.onload=function(){window.print();}</script></body></html>`);
    w.document.close();
  }

  return (
    <div className="pos-surface p-4 flex flex-col items-center text-center gap-2.5">
      <div className="w-full flex items-center justify-between gap-2">
        <div className="text-left min-w-0">
          <div className="font-display text-lg font-semibold leading-tight truncate">{table.label || `Table ${table.number}`}</div>
          <div className="text-[11px] text-muted-foreground">{table.capacity} seats</div>
        </div>
        <span className="rounded-full bg-secondary px-2 py-0.5 text-[10px] font-bold uppercase shrink-0">{table.status}</span>
      </div>

      <Select
        value={table.section_id || sections[0]?.id || ''}
        onValueChange={(val) => onChangeSection(table.id, val)}
      >
        <SelectTrigger className="h-8 text-xs w-full">
          <SelectValue placeholder="Assign floor / section" />
        </SelectTrigger>
        <SelectContent>
          {sections.map((s) => (
            <SelectItem key={s.id} value={s.id} className="text-xs">
              {s.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>

      {dataUrl ? (
        <img src={dataUrl} alt={`QR for ${table.label || `Table ${table.number}`}`} className="h-40 w-40 rounded-lg border bg-white p-1" />
      ) : (
        <div className="h-40 w-40 rounded-lg border bg-muted animate-pulse" />
      )}

      <div className="grid grid-cols-2 gap-1.5 w-full">
        <Button size="sm" variant="outline" className="h-8 text-xs gap-1" asChild>
          <a href={dataUrl} download={`LaDrizzle_Table_${table.number}_QR.png`}>
            <Download className="h-3.5 w-3.5" /> PNG
          </a>
        </Button>
        <Button size="sm" variant="outline" className="h-8 text-xs gap-1" onClick={handlePrintCard}>
          <Printer className="h-3.5 w-3.5" /> Print
        </Button>
        <Button size="sm" variant="ghost" className="h-8 text-xs gap-1" onClick={() => onRotate(table.id)}>
          <RefreshCw className="h-3.5 w-3.5" /> Rotate
        </Button>
        <Button size="sm" variant="ghost" className="h-8 text-xs gap-1" asChild>
          <a href={qrUrl} target="_blank" rel="noreferrer">
            <ExternalLink className="h-3.5 w-3.5" /> Open
          </a>
        </Button>
      </div>
    </div>
  );
}

export function AdminTablesQR() {
  const queryClient = useQueryClient();
  const [sectionName, setSectionName] = useState('');
  const [activeFilter, setActiveFilter] = useState<string>('all');
  const [newNumber, setNewNumber] = useState('');
  const [newLabel, setNewLabel] = useState('');
  const [newCap, setNewCap] = useState('4');
  const [newSectionId, setNewSectionId] = useState('');

  const {
    data: sections = [],
    isLoading: sectionsLoading,
    error: sectionsError,
    refetch: refetchSections,
  } = useQuery<TableSection[]>({
    queryKey: ['admin-sections'],
    queryFn: async () => {
      const { data, error } = await supabase.from('table_sections').select('*').order('display_order').order('name');
      if (error) throw error;
      return (data ?? []) as TableSection[];
    },
  });

  const {
    data: rawTables = [],
    isLoading: tablesLoading,
    error: tablesError,
    refetch: refetchTables,
  } = useQuery<RestaurantTable[]>({
    queryKey: ['admin-tables'],
    queryFn: async () => {
      const { data, error } = await supabase.from('tables').select('*').order('number');
      if (error) throw error;
      return (data ?? []) as RestaurantTable[];
    },
  });

  // Join section names in memory so schema reloads never break table reads
  const sectionMap = new Map(sections.map((s) => [s.id, s.name]));
  const tables = rawTables.map((t) => ({
    ...t,
    table_sections: t.section_id && sectionMap.has(t.section_id) ? { name: sectionMap.get(t.section_id)! } : null,
  }));

  const loadError = sectionsError || tablesError;
  const isLoading = sectionsLoading || tablesLoading;

  async function addSection(e: React.FormEvent) {
    e.preventDefault();
    const cleaned = sectionName.trim();
    if (!cleaned) {
      toast.error('Enter a floor section name (e.g. Rooftop, Lounge, Bar Area)');
      return;
    }
    if (sections.some((s) => s.name.toLowerCase() === cleaned.toLowerCase())) {
      toast.info(`Floor section "${cleaned}" already exists.`);
      setSectionName('');
      return;
    }
    const { error } = await supabase.from('table_sections').insert({ name: cleaned });
    if (error) {
      toast.error(
        error.code === '23505'
          ? `Floor section "${cleaned}" already exists.`
          : error.message
      );
    } else {
      toast.success(`Section "${cleaned}" created`);
      setSectionName('');
      queryClient.invalidateQueries({ queryKey: ['admin-sections'] });
      queryClient.invalidateQueries({ queryKey: ['pos-bootstrap'] });
    }
  }

  async function addTable(e: React.FormEvent) {
    e.preventDefault();
    const num = parseInt(newNumber, 10);
    if (!num || num <= 0) { toast.error('Valid table number required'); return; }
    if (tables.some((t) => t.number === num)) {
      toast.error(`Table ${num} already exists. Use a different table number.`);
      return;
    }
    const { error } = await supabase.from('tables').insert({
      number: num,
      label: newLabel.trim() || `Table ${num}`,
      capacity: Math.max(1, parseInt(newCap, 10) || 4),
      section_id: newSectionId || sections[0]?.id || null,
      status: 'available',
      is_active: true,
    });
    if (error) {
      toast.error(
        error.code === '23505'
          ? `Table ${num} already exists.`
          : error.message
      );
    } else {
      toast.success(`Table ${num} created with unique QR code`);
      setNewNumber(''); setNewLabel('');
      queryClient.invalidateQueries({ queryKey: ['admin-tables'] });
      queryClient.invalidateQueries({ queryKey: ['pos-bootstrap'] });
    }
  }

  async function handleChangeSection(tableId: string, sectionId: string) {
    const { error } = await supabase.from('tables').update({ section_id: sectionId }).eq('id', tableId);
    if (error) toast.error(error.message);
    else {
      const target = sections.find((s) => s.id === sectionId)?.name || 'section';
      toast.success(`Moved table to ${target}`);
      queryClient.invalidateQueries({ queryKey: ['admin-tables'] });
      queryClient.invalidateQueries({ queryKey: ['pos-bootstrap'] });
    }
  }

  async function rotateQR(tableId: string) {
    if (!window.confirm('Rotate QR token? Previously printed QR codes for this table will stop working immediately.')) return;
    const { error } = await supabase.rpc('pos_rotate_table_qr', { p_table_id: tableId });
    if (error) toast.error(error.message);
    else {
      toast.success('QR code rotated');
      queryClient.invalidateQueries({ queryKey: ['admin-tables'] });
    }
  }

  const visibleTables =
    activeFilter === 'all' ? tables : tables.filter((t) => t.section_id === activeFilter);

  return (
    <div className="space-y-6">
      <div>
        <h2 className="font-display text-2xl sm:text-3xl font-semibold">Tables &amp; Unique QR Codes</h2>
        <p className="text-xs text-muted-foreground mt-0.5">
          Organize tables by floor / section (e.g. Ground Floor, Garden, Lounge, Rooftop). Reassign any table directly from its card.
        </p>
      </div>

      {loadError && (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-destructive/30 bg-destructive/5 p-3.5 text-xs text-destructive">
          <span>Could not load floors/tables: {loadError instanceof Error ? loadError.message : 'Unknown error'}</span>
          <Button size="sm" variant="outline" onClick={() => { refetchSections(); refetchTables(); }}>Retry</Button>
        </div>
      )}

      <Tabs defaultValue="qr" className="space-y-5">
        <TabsList className="bg-secondary/70 p-1">
          <TabsTrigger value="qr" className="gap-1.5"><LayoutGrid className="h-3.5 w-3.5" /> Tables &amp; QR Cards ({tables.length})</TabsTrigger>
          <TabsTrigger value="layout" className="gap-1.5"><Move className="h-3.5 w-3.5" /> Visual Floor Layout</TabsTrigger>
        </TabsList>

        <TabsContent value="layout" className="mt-0">
          {isLoading ? (
            <div className="pos-surface p-12 text-center text-sm text-muted-foreground">Loading floor layout…</div>
          ) : (
            <AdminFloorLayoutEditor
              sections={sections}
              tables={tables}
              onRefresh={() => { refetchSections(); refetchTables(); }}
            />
          )}
        </TabsContent>

        <TabsContent value="qr" className="mt-0 space-y-5">
          <div className="grid xl:grid-cols-12 gap-4">
        <form onSubmit={addSection} className="pos-surface p-4 xl:col-span-5 space-y-3">
          <div className="flex items-end gap-2">
            <div className="flex-1 space-y-1">
              <Label className="text-xs">New Floor / Section</Label>
              <Input value={sectionName} onChange={(e) => setSectionName(e.target.value)} placeholder="e.g. First Floor / Rooftop" />
            </div>
            <Button type="submit" className="gap-1 shrink-0"><Plus className="h-4 w-4" /> Add Floor</Button>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            <button
              type="button"
              onClick={() => setActiveFilter('all')}
              className={`rounded-full border px-2.5 py-0.5 font-medium transition-colors ${activeFilter === 'all' ? 'border-primary bg-primary text-primary-foreground' : 'bg-secondary/70 hover:bg-secondary'}`}
            >
              All ({tables.length})
            </button>
            {sections.map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => {
                  setActiveFilter(s.id);
                  setNewSectionId(s.id);
                }}
                className={`rounded-full border px-2.5 py-0.5 font-medium transition-colors ${activeFilter === s.id ? 'border-primary bg-primary text-primary-foreground' : 'bg-secondary/70 hover:bg-secondary'}`}
              >
                {s.name} ({tables.filter((t) => t.section_id === s.id).length})
              </button>
            ))}
          </div>
        </form>

        <form onSubmit={addTable} className="pos-surface p-4 xl:col-span-7 grid grid-cols-2 sm:grid-cols-12 items-end gap-2">
          <div className="sm:col-span-2 space-y-1"><Label className="text-xs">No.</Label><Input type="number" min={1} value={newNumber} onChange={(e) => setNewNumber(e.target.value)} placeholder="13" /></div>
          <div className="sm:col-span-3 space-y-1"><Label className="text-xs">Label</Label><Input value={newLabel} onChange={(e) => setNewLabel(e.target.value)} placeholder="G1 / VIP 1" /></div>
          <div className="sm:col-span-2 space-y-1"><Label className="text-xs">Seats</Label><Input type="number" min={1} value={newCap} onChange={(e) => setNewCap(e.target.value)} /></div>
          <div className="sm:col-span-3 space-y-1">
            <Label className="text-xs">Floor / Section</Label>
            <Select value={newSectionId || sections[0]?.id || ''} onValueChange={setNewSectionId}>
              <SelectTrigger><SelectValue placeholder="Floor / Area" /></SelectTrigger>
              <SelectContent>
                {sections.map((s) => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <Button type="submit" className="col-span-2 sm:col-span-2 gap-1"><Plus className="h-4 w-4" /> Add</Button>
        </form>
      </div>

      {visibleTables.length === 0 ? (
        <div className="pos-surface p-10 text-center text-sm text-muted-foreground">
          No tables in this floor / section yet. Add one above or reassign an existing table from the “All” tab.
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
          {visibleTables.map((t) => (
            <TableQRCard
              key={t.id}
              table={t}
              sections={sections}
              onRotate={rotateQR}
              onChangeSection={handleChangeSection}
            />
          ))}
        </div>
      )}
        </TabsContent>
      </Tabs>
    </div>
  );
}
