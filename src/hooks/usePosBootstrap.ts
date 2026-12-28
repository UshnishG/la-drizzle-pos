import { useQuery, useQueryClient } from '@tanstack/react-query';
import { callPosApi } from '@/lib/posApi';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/hooks/useAuth';
import { usePosRealtime } from '@/hooks/usePosRealtime';
import type {
  Invoice,
  MenuCategory,
  MenuItem,
  OrderReadyNotification,
  OrderWithItems,
  RestaurantSettings,
  RestaurantTable,
  TableRequest,
  TableSection,
  TableVisit,
  TaxProfile,
  TaxRate,
} from '@/types/database';

export interface PosBootstrapData {
  actor: {
    type: 'staff' | 'admin';
    staff_id?: string | null;
    staff_code?: string | null;
    name?: string | null;
    device_name?: string | null;
    user_id?: string;
  };
  settings: RestaurantSettings | null;
  sections: TableSection[];
  tables: RestaurantTable[];
  active_visits: TableVisit[];
  categories: MenuCategory[];
  menu_items: MenuItem[];
  tax_profiles: TaxProfile[];
  tax_rates: TaxRate[];
  active_orders: OrderWithItems[];
  table_requests: TableRequest[];
  ready_notifications: OrderReadyNotification[];
  open_invoices: Invoice[];
}

export function usePosBootstrap() {
  const { isAdmin, terminalSession } = useAuth();
  const queryClient = useQueryClient();
  const useDirectAdmin = isAdmin && !terminalSession;

  const query = useQuery<PosBootstrapData>({
    queryKey: ['pos-bootstrap', useDirectAdmin ? 'admin' : terminalSession?.session_id],
    queryFn: async () => {
      if (useDirectAdmin) {
        const [
          settingsRes,
          sectionsRes,
          tablesRes,
          visitsRes,
          categoriesRes,
          menuRes,
          taxProfilesRes,
          taxRatesRes,
          ordersRes,
          requestsRes,
          readyRes,
          invoicesRes,
        ] = await Promise.all([
          supabase.from('restaurant_settings').select('*').eq('id', true).maybeSingle(),
          supabase.from('table_sections').select('*').eq('is_active', true).order('display_order'),
          supabase.from('tables').select('*, table_sections(name)').eq('is_active', true).order('number'),
          supabase.from('table_visits').select('*').is('closed_at', null),
          supabase.from('menu_categories').select('*').eq('is_active', true).order('display_order'),
          supabase
            .from('menu_items')
            .select('*, menu_item_variants(*), menu_addons(*)')
            .is('archived_at', null)
            .order('category')
            .order('sort_order')
            .order('name'),
          supabase.from('tax_profiles').select('*').eq('is_active', true),
          supabase.from('tax_rates').select('*'),
          supabase
            .from('orders')
            .select('*, order_items(*, order_item_addons(*)), tables(number, label), preparation_tickets(id, ticket_number, ticket_type, station, status, created_at, ready_at, served_at)')
            .in('status', ['pending', 'preparing', 'ready', 'served', 'held'])
            .order('created_at', { ascending: false }),
          supabase
            .from('table_requests')
            .select('*, tables(number, label)')
            .in('status', ['pending', 'accepted'])
            .order('created_at', { ascending: false }),
          supabase
            .from('order_ready_notifications')
            .select('*, preparation_tickets(id, ticket_number, ticket_type, station, table_number_snapshot, order_id, preparation_ticket_items(item_name, variant_name, quantity, status))')
            .is('read_at', null)
            .order('created_at', { ascending: false }),
          supabase
            .from('invoices')
            .select('*, invoice_lines(*), payments(*, refunds(*))')
            .in('status', ['issued', 'part_paid'])
            .order('created_at', { ascending: false }),
        ]);

        const firstErr = [
          settingsRes.error,
          tablesRes.error,
          menuRes.error,
          ordersRes.error,
        ].find(Boolean);
        if (firstErr) throw firstErr;

        return {
          actor: { type: 'admin', name: 'Administrator', staff_code: 'ADMIN' },
          settings: settingsRes.data as RestaurantSettings | null,
          sections: (sectionsRes.data ?? []) as TableSection[],
          tables: (tablesRes.data ?? []) as RestaurantTable[],
          active_visits: (visitsRes.data ?? []) as TableVisit[],
          categories: (categoriesRes.data ?? []) as MenuCategory[],
          menu_items: (menuRes.data ?? []) as MenuItem[],
          tax_profiles: (taxProfilesRes.data ?? []) as TaxProfile[],
          tax_rates: (taxRatesRes.data ?? []) as TaxRate[],
          active_orders: (ordersRes.data ?? []) as OrderWithItems[],
          table_requests: (requestsRes.data ?? []) as TableRequest[],
          ready_notifications: (readyRes.data ?? []) as OrderReadyNotification[],
          open_invoices: (invoicesRes.data ?? []) as Invoice[],
        };
      }

      return callPosApi<PosBootstrapData>('staff/bootstrap', { method: 'GET', useAdminAuth: false });
    },
    refetchInterval: 8000,
    enabled: Boolean(isAdmin || terminalSession),
  });

  const { connected } = usePosRealtime(
    () => queryClient.invalidateQueries({ queryKey: ['pos-bootstrap'] }),
    {
      enabled: Boolean(isAdmin || terminalSession),
      tables: useDirectAdmin
        ? ['tables', 'table_visits', 'orders', 'order_items', 'preparation_tickets', 'table_requests', 'order_ready_notifications', 'invoices', 'payments']
        : [],
    }
  );

  /**
   * Executes a trusted POS mutation — uses direct Supabase RPC when signed in as Admin without a staff device,
   * or always goes through the verified `pos-api` Edge Function for paired Staff terminals.
   */
  async function invokeAction<T = unknown>(
    edgeAction: string,
    body: Record<string, unknown>,
    adminRpc?: { name: string; params: Record<string, unknown> }
  ): Promise<T> {
    if (useDirectAdmin && adminRpc) {
      const { data, error } = await supabase.rpc(adminRpc.name, adminRpc.params);
      if (error) throw new Error(error.message);
      queryClient.invalidateQueries({ queryKey: ['pos-bootstrap'] });
      return data as T;
    }
    const res = await callPosApi<T>(edgeAction, { method: 'POST', body });
    queryClient.invalidateQueries({ queryKey: ['pos-bootstrap'] });
    return res;
  }

  return {
    ...query,
    connected,
    useDirectAdmin,
    invokeAction,
    refresh: () => queryClient.invalidateQueries({ queryKey: ['pos-bootstrap'] }),
  };
}
