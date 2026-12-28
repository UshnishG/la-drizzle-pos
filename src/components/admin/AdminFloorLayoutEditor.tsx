import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import type { RestaurantTable, TableSection } from '@/types/database';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import { Circle, Grid, Loader2, RectangleHorizontal, RefreshCw, Save, Square, Users } from 'lucide-react';

interface LayoutDraft {
  id: string;
  pos_x: number;
  pos_y: number;
  shape: 'square' | 'round' | 'rect';
  width_px: number;
  height_px: number;
  label: string;
  capacity: number;
}

interface AdminFloorLayoutEditorProps {
  sections: TableSection[];
  tables: RestaurantTable[];
  onRefresh?: () => void;
}

function makeDefaultDraft(t: RestaurantTable, idx: number): LayoutDraft {
  return {
    id: t.id,
    pos_x: t.pos_x !== null && t.pos_x !== undefined ? Number(t.pos_x) : 8 + (idx % 4) * 23,
    pos_y: t.pos_y !== null && t.pos_y !== undefined ? Number(t.pos_y) : 12 + Math.floor(idx / 4) * 24,
    shape: t.shape || 'square',
    width_px: t.width_px || (t.shape === 'rect' ? 148 : 104),
    height_px: t.height_px || (t.shape === 'rect' ? 88 : 96),
    label: t.label || `Table ${t.number}`,
    capacity: t.capacity || 4,
  };
}

export function AdminFloorLayoutEditor({ sections, tables, onRefresh }: AdminFloorLayoutEditorProps) {
  const queryClient = useQueryClient();
  const canvasRef = useRef<HTMLDivElement | null>(null);
  const [sectionId, setSectionId] = useState<string>(() => sections[0]?.id || 'all');
  const [snapToGrid, setSnapToGrid] = useState(true);
  const [drafts, setDrafts] = useState<Record<string, LayoutDraft>>({});
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);

  const draggingRef = useRef<{ id: string; startX: number; startY: number; origX: number; origY: number } | null>(null);

  useEffect(() => {
    if (sectionId === 'all' && sections.length > 0) {
      // Pick the first floor that actually has tables, or fallback to first section
      const withTables = sections.find((s) => tables.some((t) => t.section_id === s.id));
      setSectionId((withTables || sections[0]).id);
    }
  }, [sections, tables, sectionId]);

  useEffect(() => {
    const next: Record<string, LayoutDraft> = {};
    tables.forEach((t, i) => {
      next[t.id] = makeDefaultDraft(t, i);
    });
    setDrafts(next);
    setDirty(false);
  }, [tables]);

  const floorTables =
    !sectionId || sectionId === 'all'
      ? tables
      : tables.filter((t) => t.section_id === sectionId);
  const selectedTable = selectedId ? tables.find((t) => t.id === selectedId) : null;
  const selectedDraft = selectedId && selectedTable ? drafts[selectedId] ?? makeDefaultDraft(selectedTable, 0) : null;

  function onPointerDown(e: React.PointerEvent, tableId: string) {
    e.stopPropagation();
    const d = drafts[tableId];
    if (!d) return;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    setSelectedId(tableId);
    draggingRef.current = {
      id: tableId,
      startX: e.clientX,
      startY: e.clientY,
      origX: d.pos_x,
      origY: d.pos_y,
    };
  }

  function onPointerMove(e: React.PointerEvent) {
    const drag = draggingRef.current;
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!drag || !rect) return;

    const dxPct = ((e.clientX - drag.startX) / rect.width) * 100;
    const dyPct = ((e.clientY - drag.startY) / rect.height) * 100;
    let nx = drag.origX + dxPct;
    let ny = drag.origY + dyPct;

    if (snapToGrid) {
      nx = Math.round(nx / 2) * 2;
      ny = Math.round(ny / 2) * 2;
    }

    nx = Math.max(2, Math.min(86, nx));
    ny = Math.max(3, Math.min(82, ny));

    setDrafts((prev) => ({
      ...prev,
      [drag.id]: { ...prev[drag.id], pos_x: nx, pos_y: ny },
    }));
    setDirty(true);
  }

  function onPointerUp() {
    draggingRef.current = null;
  }

  function autoArrange() {
    if (floorTables.length === 0) return;
    setDrafts((prev) => {
      const next = { ...prev };
      floorTables.forEach((t, idx) => {
        next[t.id] = {
          ...(next[t.id] ?? makeDefaultDraft(t, idx)),
          pos_x: 6 + (idx % 4) * 23,
          pos_y: 8 + Math.floor(idx / 4) * 24,
        };
      });
      return next;
    });
    setDirty(true);
    toast.info('Tables auto-arranged — click Save Layout to persist');
  }

  function updateSelected(patch: Partial<LayoutDraft>) {
    if (!selectedId) return;
    setDrafts((prev) => {
      const cur = prev[selectedId];
      if (!cur) return prev;
      const updated = { ...cur, ...patch };
      if (patch.shape === 'rect') {
        updated.width_px = 152;
        updated.height_px = 86;
      } else if (patch.shape === 'round') {
        updated.width_px = 96;
        updated.height_px = 96;
      } else if (patch.shape === 'square') {
        updated.width_px = 104;
        updated.height_px = 92;
      }
      return { ...prev, [selectedId]: updated };
    });
    setDirty(true);
  }

  async function saveLayout() {
    setSaving(true);
    try {
      for (const t of floorTables) {
        const d = drafts[t.id];
        if (!d) continue;
        const { error } = await supabase
          .from('tables')
          .update({
            pos_x: d.pos_x,
            pos_y: d.pos_y,
            shape: d.shape,
            width_px: d.width_px,
            height_px: d.height_px,
            label: d.label.trim() || `Table ${t.number}`,
            capacity: Math.max(1, d.capacity),
          })
          .eq('id', t.id);
        if (error) throw error;
      }
      setDirty(false);
      toast.success('Floor layout saved — Staff Floor View updated live!');
      queryClient.invalidateQueries({ queryKey: ['admin-tables'] });
      queryClient.invalidateQueries({ queryKey: ['pos-bootstrap'] });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to save layout');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="pos-surface p-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => { setSectionId('all'); setSelectedId(null); }}
            className={cn(
              'rounded-full px-3 py-1.5 text-xs font-semibold transition-colors',
              sectionId === 'all' ? 'bg-primary text-primary-foreground' : 'bg-secondary text-secondary-foreground hover:bg-secondary/80'
            )}
          >
            All ({tables.length})
          </button>
          {sections.map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => {
                setSectionId(s.id);
                setSelectedId(null);
              }}
              className={cn(
                'rounded-full px-3.5 py-1.5 text-xs font-semibold transition-colors',
                sectionId === s.id
                  ? 'bg-primary text-primary-foreground'
                  : 'bg-secondary text-secondary-foreground hover:bg-secondary/80'
              )}
            >
              {s.name} ({tables.filter((t) => t.section_id === s.id).length})
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {onRefresh && (
            <Button size="icon" variant="ghost" className="h-8 w-8" onClick={onRefresh} title="Refresh tables">
              <RefreshCw className="h-3.5 w-3.5" />
            </Button>
          )}
          <label className="flex items-center gap-2 text-xs font-medium cursor-pointer">
            <Switch checked={snapToGrid} onCheckedChange={setSnapToGrid} /> Snap
          </label>
          <Button size="sm" variant="outline" className="gap-1.5 text-xs" onClick={autoArrange}>
            <Grid className="h-3.5 w-3.5" /> Auto-Arrange
          </Button>
          <Button size="sm" disabled={saving || !dirty} onClick={saveLayout} className="gap-1.5 text-xs font-semibold">
            {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
            {dirty ? 'Save Layout*' : 'Saved'}
          </Button>
        </div>
      </div>

      <div className="grid xl:grid-cols-12 gap-4 items-start">
        {/* Drag & Drop Canvas */}
        <div className="xl:col-span-9 overflow-x-auto custom-scrollbar">
          <div
            ref={canvasRef}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
            onClick={() => setSelectedId(null)}
            className="relative min-w-[680px] h-[520px] rounded-2xl border-2 border-border bg-[#F7F3EC] shadow-inner select-none overflow-hidden"
            style={{
              backgroundImage: 'radial-gradient(#CFC4B4 1.15px, transparent 1.15px)',
              backgroundSize: '24px 24px',
            }}
          >
            <div className="pointer-events-none absolute top-3 left-4 rounded-full bg-white/80 px-3 py-1 text-[10px] font-bold uppercase tracking-widest text-muted-foreground border">
              {sections.find((s) => s.id === sectionId)?.name || 'Floor Plan'} · Drag tables to position
            </div>

            {floorTables.length === 0 ? (
              <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
                No tables assigned to this floor yet. Add tables or move existing tables into this floor from the QR Cards tab.
              </div>
            ) : (
              floorTables.map((t, idx) => {
                const d = drafts[t.id] ?? makeDefaultDraft(t, idx);
                const isSelected = selectedId === t.id;
                return (
                  <div
                    key={t.id}
                    onPointerDown={(e) => onPointerDown(e, t.id)}
                    onClick={(e) => {
                      e.stopPropagation();
                      setSelectedId(t.id);
                    }}
                    style={{
                      left: `${d.pos_x}%`,
                      top: `${d.pos_y}%`,
                      width: `${d.width_px}px`,
                      height: `${d.height_px}px`,
                    }}
                    className={cn(
                      'absolute flex flex-col items-center justify-center border-2 bg-card shadow-md cursor-grab active:cursor-grabbing transition-shadow touch-none',
                      d.shape === 'round' ? 'rounded-full' : d.shape === 'rect' ? 'rounded-2xl' : 'rounded-xl',
                      isSelected
                        ? 'border-primary ring-4 ring-primary/20 shadow-lg z-20'
                        : 'border-emerald-700/40 hover:border-primary z-10'
                    )}
                  >
                    <span className="font-display text-base font-semibold leading-tight text-foreground truncate max-w-[90%]">
                      {d.label}
                    </span>
                    <span className="mt-0.5 inline-flex items-center gap-0.5 text-[10px] text-muted-foreground font-mono-num">
                      <Users className="h-2.5 w-2.5" /> {d.capacity}
                    </span>
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* Selected Table Inspector */}
        <div className="xl:col-span-3 pos-surface p-4 space-y-4">
          <h3 className="font-display text-lg font-semibold">Table Properties</h3>
          {!selectedDraft || !selectedTable ? (
            <p className="text-xs text-muted-foreground leading-relaxed">
              Click or drag any table on the canvas to adjust its shape, size, seats, and label. Changes show up immediately on the Staff <strong>Floor View</strong> after saving.
            </p>
          ) : (
            <div className="space-y-3.5 text-xs">
              <div className="space-y-1">
                <Label className="text-xs">Table Label</Label>
                <Input value={selectedDraft.label} onChange={(e) => updateSelected({ label: e.target.value })} className="h-9" />
              </div>

              <div className="space-y-1">
                <Label className="text-xs">Seats (Capacity)</Label>
                <Input
                  type="number"
                  min={1}
                  max={30}
                  value={selectedDraft.capacity}
                  onChange={(e) => updateSelected({ capacity: parseInt(e.target.value, 10) || 1 })}
                  className="h-9 font-mono-num"
                />
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs">Shape</Label>
                <div className="grid grid-cols-3 gap-1.5">
                  {[
                    { id: 'square', label: 'Square', icon: Square },
                    { id: 'round', label: 'Round', icon: Circle },
                    { id: 'rect', label: 'Rect', icon: RectangleHorizontal },
                  ].map((sh) => (
                    <button
                      key={sh.id}
                      type="button"
                      onClick={() => updateSelected({ shape: sh.id as LayoutDraft['shape'] })}
                      className={cn(
                        'flex flex-col items-center gap-1 rounded-lg border py-2 text-[10px] font-semibold transition-colors',
                        selectedDraft.shape === sh.id ? 'border-primary bg-primary/10 text-primary' : 'hover:bg-muted/50'
                      )}
                    >
                      <sh.icon className="h-4 w-4" />
                      {sh.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2 pt-1">
                <div className="space-y-1">
                  <Label className="text-[11px]">Width (px)</Label>
                  <Input
                    type="number"
                    min={64}
                    max={240}
                    value={selectedDraft.width_px}
                    onChange={(e) => updateSelected({ width_px: Math.max(64, Math.min(240, Number(e.target.value) || 96)) })}
                    className="h-8 font-mono-num"
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-[11px]">Height (px)</Label>
                  <Input
                    type="number"
                    min={64}
                    max={180}
                    value={selectedDraft.height_px}
                    onChange={(e) => updateSelected({ height_px: Math.max(64, Math.min(180, Number(e.target.value) || 88)) })}
                    className="h-8 font-mono-num"
                  />
                </div>
              </div>

              <div className="pt-2 border-t text-[11px] text-muted-foreground font-mono-num">
                Position: {selectedDraft.pos_x.toFixed(0)}%, {selectedDraft.pos_y.toFixed(0)}%
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
