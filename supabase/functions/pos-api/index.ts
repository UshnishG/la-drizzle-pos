import { corsHeaders, ok, fail } from '../_shared/cors.ts';
import { checkRateLimit } from '../_shared/rateLimit.ts';
import {
  broadcastEvent,
  getServiceClient,
  requireAdmin,
  verifyTerminalSession,
} from '../_shared/supabase.ts';

const REALTIME_TOPIC = 'la-drizzle-pos-sync';

function getClientIp(req: Request): string {
  return req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
}

function getAction(req: Request): string {
  const url = new URL(req.url);
  // Supports both /pos-api/<action> and ?action=<action>
  const qAction = url.searchParams.get('action');
  if (qAction) return qAction.replace(/^\/+/, '');
  const parts = url.pathname.split('/').filter(Boolean);
  const idx = parts.indexOf('pos-api');
  if (idx >= 0 && idx + 1 < parts.length) {
    return parts.slice(idx + 1).join('/');
  }
  return parts.join('/');
}

async function parseBody<T = Record<string, unknown>>(req: Request): Promise<T> {
  if (req.method === 'GET' || req.method === 'HEAD') return {} as T;
  const text = await req.text();
  if (!text) return {} as T;
  return JSON.parse(text) as T;
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  const action = getAction(req);
  const ip = getClientIp(req);

  try {
    const service = getServiceClient();

    // -----------------------------------------------------------------------
    // 1. HEALTH & BOOTSTRAP
    // -----------------------------------------------------------------------
    if (action === 'health') {
      return ok({ status: 'healthy', service: 'la-drizzle-pos-api', timestamp: new Date().toISOString() });
    }

    if (action === 'admin/bootstrap' && req.method === 'POST') {
      const secret = Deno.env.get('POS_BOOTSTRAP_SECRET');
      if (!secret) return fail('Admin bootstrap is disabled on this server', 403);
      const body = await parseBody<{ bootstrap_secret?: string; user_id?: string }>(req);
      if (!body.bootstrap_secret || body.bootstrap_secret !== secret) {
        return fail('Invalid bootstrap secret', 403);
      }
      if (!body.user_id) return fail('user_id is required', 400);
      const { error } = await service.rpc('pos_provision_admin', { p_user_id: body.user_id });
      if (error) return fail(error.message, 400);
      return ok({ provisioned: true, user_id: body.user_id });
    }

    // Invite-only Admin Email OTP (creates Auth user ONLY if email has a pending admin_invitations row)
    if (action === 'admin/invite/request-otp' && req.method === 'POST') {
      const rl = checkRateLimit(`admin-otp:${ip}`, 8, 10 * 60 * 1000);
      if (!rl.allowed) return fail(`Too many requests. Try again in ${rl.retryAfterSec}s.`, 429);

      const body = await parseBody<{ email?: string; redirect_to?: string }>(req);
      const email = (body.email ?? '').trim().toLowerCase();
      if (!email || !email.includes('@')) return fail('Enter a valid email address', 400);

      const { data: invited, error: invErr } = await service.rpc('pos_check_admin_invite_exists', { p_email: email });
      if (invErr) return fail(invErr.message, 500);
      if (!invited) {
        return fail('This email is not registered or invited as an Administrator. Ask an existing Admin to invite you first.', 403, 'NOT_INVITED');
      }

      const { error: otpErr } = await service.auth.signInWithOtp({
        email,
        options: {
          shouldCreateUser: true,
          ...(body.redirect_to ? { emailRedirectTo: body.redirect_to } : {}),
        },
      });
      if (otpErr) return fail(otpErr.message, 400);
      return ok({ sent: true, invited: true });
    }

    // -----------------------------------------------------------------------
    // 2. PUBLIC STAFF SELF-REGISTRATION REQUEST (NEVER AUTO-APPROVED)
    // -----------------------------------------------------------------------
    if (action === 'staff/register-request' && req.method === 'POST') {
      const rl = checkRateLimit(`reg:${ip}`, 5, 10 * 60 * 1000);
      if (!rl.allowed) return fail(`Too many requests. Try again in ${rl.retryAfterSec}s.`, 429);

      const body = await parseBody<{ full_name?: string; phone?: string; email?: string; notes?: string }>(req);
      const { data, error } = await service.rpc('pos_submit_staff_request', {
        p_full_name: body.full_name ?? '',
        p_phone: body.phone ?? null,
        p_email: body.email ?? null,
        p_notes: body.notes ?? null,
      });
      if (error) return fail(error.message, 400);
      await broadcastEvent(service, REALTIME_TOPIC, 'staff_request');
      return ok(data, 201);
    }

    // -----------------------------------------------------------------------
    // 3. PAIRED DEVICE & CODE-ONLY STAFF SESSION AUTH
    // -----------------------------------------------------------------------
    if (action === 'device/pair-claim' && req.method === 'POST') {
      const rl = checkRateLimit(`pair-claim:${ip}`, 10, 10 * 60 * 1000);
      if (!rl.allowed) {
        return fail(`Too many pairing attempts. Wait ${rl.retryAfterSec}s.`, 429);
      }
      const body = await parseBody<{ code?: string }>(req);
      const { data, error } = await service.rpc('pos_claim_pairing_code', {
        p_code: body.code ?? '',
      });
      if (error || !data) {
        return fail(error?.message || 'Invalid or expired pairing code', 400, 'INVALID_PAIRING_CODE');
      }
      return ok(data);
    }

    if (action === 'session/start' && req.method === 'POST') {
      const body = await parseBody<{ device_id?: string; device_token?: string; staff_code?: string | null }>(req);
      const deviceId = body.device_id?.trim() || req.headers.get('x-pos-device-id')?.trim();
      const deviceToken = body.device_token?.trim() || req.headers.get('x-pos-device-token')?.trim();
      const staffCode = body.staff_code ? body.staff_code.trim().toUpperCase() : null;

      const rl = checkRateLimit(`login:${ip}:${deviceId ?? 'none'}`, 15, 5 * 60 * 1000);
      if (!rl.allowed) {
        return fail(`Too many login attempts. Please wait ${rl.retryAfterSec}s.`, 429);
      }

      if (!deviceId || !deviceToken) {
        await service.rpc('pos_record_failed_login', {
          p_device_id: null,
          p_attempted_code: staffCode,
          p_reason: 'Unpaired device attempted login',
        });
        return fail('This device is not paired. Ask Admin to pair it first.', 401, 'UNPAIRED_DEVICE');
      }

      const { data, error } = await service.rpc('pos_start_session', {
        p_device_id: deviceId,
        p_device_token: deviceToken,
        p_staff_code: staffCode,
      });

      if (error || !data) {
        await service.rpc('pos_record_failed_login', {
          p_device_id: deviceId,
          p_attempted_code: staffCode,
          p_reason: error?.message || 'Invalid device or staff code',
        });
        return fail(
          staffCode
            ? 'Invalid staff code, inactive account, or unpaired device.'
            : 'Invalid device pairing credentials.',
          401,
          'INVALID_CREDENTIALS'
        );
      }

      // Fetch display info without exposing secrets
      const { data: sessionInfo } = await service
        .from('pos_sessions')
        .select('id, device_id, staff_id, station, staff_code_snapshot, expires_at, staff_members(full_name), pos_devices(name)')
        .eq('id', data.session_id)
        .single();

      return ok({
        session_id: data.session_id,
        session_token: data.session_token,
        staff_id: data.staff_id,
        station: data.station,
        expires_at: data.expires_at,
        staff_code: sessionInfo?.staff_code_snapshot ?? null,
        staff_name: (sessionInfo?.staff_members as { full_name?: string } | null)?.full_name ?? null,
        device_name: (sessionInfo?.pos_devices as { name?: string } | null)?.name ?? 'Terminal',
      });
    }

    if (action === 'session/verify') {
      const session = await verifyTerminalSession(req, service);
      if (!session) return fail('Session expired or revoked', 401, 'SESSION_INVALID');
      return ok(session);
    }

    if (action === 'session/end' && req.method === 'POST') {
      const sessionId = req.headers.get('x-pos-session-id')?.trim();
      const sessionToken = req.headers.get('x-pos-session-token')?.trim();
      if (!sessionId || !sessionToken) return ok({ ended: true });
      await service.rpc('pos_end_session', {
        p_session_id: sessionId,
        p_session_token: sessionToken,
      });
      return ok({ ended: true });
    }

    // -----------------------------------------------------------------------
    // 4. GUEST QR ENDPOINTS (ISOLATED BY QR TOKEN & ACTIVE VISIT)
    // -----------------------------------------------------------------------
    if (action === 'guest/menu') {
      const url = new URL(req.url);
      const body = req.method === 'POST' ? await parseBody<{ qr_token?: string }>(req) : {};
      const qrToken = url.searchParams.get('qr_token') || body.qr_token;
      if (!qrToken) return fail('qr_token is required', 400);
      const { data, error } = await service.rpc('pos_get_guest_table_menu', { p_qr_token: qrToken });
      if (error) return fail(error.message, 404);
      return ok(data);
    }

    if (action === 'guest/orders') {
      const url = new URL(req.url);
      const body = req.method === 'POST' ? await parseBody<{ qr_token?: string; visit_id?: string }>(req) : {};
      const qrToken = url.searchParams.get('qr_token') || body.qr_token;
      const visitId = url.searchParams.get('visit_id') || body.visit_id;
      if (!qrToken || !visitId) return fail('qr_token and visit_id are required', 400);
      const { data, error } = await service.rpc('pos_get_guest_visit_orders', {
        p_qr_token: qrToken,
        p_visit_id: visitId,
      });
      if (error) return fail(error.message, 403);
      return ok(data);
    }

    if (action === 'guest/request' && req.method === 'POST') {
      const rl = checkRateLimit(`guest:${ip}`, 20, 60 * 1000);
      if (!rl.allowed) return fail(`Please wait ${rl.retryAfterSec}s before sending another request.`, 429);
      const body = await parseBody<{
        qr_token?: string;
        visit_id?: string;
        request_type?: string;
        payload?: Record<string, unknown>;
        age_confirmed?: boolean;
      }>(req);
      if (!body.qr_token || !body.visit_id || !body.request_type) {
        return fail('qr_token, visit_id, and request_type are required', 400);
      }
      const { data, error } = await service.rpc('pos_submit_guest_request', {
        p_qr_token: body.qr_token,
        p_visit_id: body.visit_id,
        p_request_type: body.request_type,
        p_payload: body.payload ?? {},
        p_age_confirmed: !!body.age_confirmed,
      });
      if (error) return fail(error.message, 400);
      await broadcastEvent(service, REALTIME_TOPIC, 'table_request', { table_id: data.table_id });
      return ok(data, 201);
    }

    if (action === 'guest/feedback' && req.method === 'POST') {
      const body = await parseBody<{ qr_token?: string; visit_id?: string; rating?: number; comments?: string }>(req);
      if (!body.qr_token || !body.visit_id || !body.rating) {
        return fail('qr_token, visit_id, and rating are required', 400);
      }
      const { data, error } = await service.rpc('pos_submit_guest_feedback', {
        p_qr_token: body.qr_token,
        p_visit_id: body.visit_id,
        p_rating: Number(body.rating),
        p_comments: body.comments ?? null,
      });
      if (error) return fail(error.message, 400);
      return ok(data, 201);
    }

    // -----------------------------------------------------------------------
    // 5. KITCHEN & BAR STATION TERMINALS (STRICT STATION ISOLATION)
    // -----------------------------------------------------------------------
    if (action === 'station/tickets') {
      const session = await verifyTerminalSession(req, service, ['kitchen', 'bar']);
      if (!session) return fail('Valid Kitchen or Bar terminal session required', 401, 'SESSION_INVALID');

      const { data: tickets, error } = await service
        .from('preparation_tickets')
        .select('*, preparation_ticket_items(*), orders(order_number, order_type, source, notes, staff_code_snapshot, tables(number, label))')
        .eq('station', session.station)
        .in('status', ['pending', 'preparing', 'ready'])
        .order('created_at', { ascending: true });

      if (error) return fail(error.message, 500);
      return ok({ station: session.station, tickets: tickets ?? [] });
    }

    if (action === 'station/history') {
      const session = await verifyTerminalSession(req, service, ['kitchen', 'bar']);
      if (!session) return fail('Valid Kitchen or Bar terminal session required', 401, 'SESSION_INVALID');

      const { data: tickets, error } = await service
        .from('preparation_tickets')
        .select('*, preparation_ticket_items(*), orders(order_number, order_type, staff_code_snapshot, tables(number, label))')
        .eq('station', session.station)
        .in('status', ['served', 'cancelled'])
        .order('created_at', { ascending: false })
        .limit(50);

      if (error) return fail(error.message, 500);
      return ok({ station: session.station, tickets: tickets ?? [] });
    }

    if (action === 'station/ticket/status' && req.method === 'POST') {
      const session = await verifyTerminalSession(req, service, ['kitchen', 'bar']);
      if (!session) return fail('Valid Kitchen or Bar terminal session required', 401, 'SESSION_INVALID');

      const sessionId = req.headers.get('x-pos-session-id')!.trim();
      const sessionToken = req.headers.get('x-pos-session-token')!.trim();
      const body = await parseBody<{ ticket_id?: string; status?: string }>(req);
      if (!body.ticket_id || !body.status) return fail('ticket_id and status are required', 400);

      const { error } = await service.rpc('pos_set_ticket_status', {
        p_session_id: sessionId,
        p_session_token: sessionToken,
        p_ticket_id: body.ticket_id,
        p_status: body.status,
      });
      if (error) return fail(error.message, 403);

      // Sync parent order status
      const { data: tRow } = await service
        .from('preparation_tickets')
        .select('order_id')
        .eq('id', body.ticket_id)
        .maybeSingle();
      if (tRow?.order_id) {
        await service.rpc('pos_sync_parent_order_status', { p_order_id: tRow.order_id });
      }

      await broadcastEvent(service, REALTIME_TOPIC, 'ticket_updated', { station: session.station, status: body.status });
      return ok({ updated: true, ticket_id: body.ticket_id, status: body.status });
    }

    // -----------------------------------------------------------------------
    // 6. STAFF POS TERMINAL (OR ADMIN)
    // -----------------------------------------------------------------------
    const staffSession = await verifyTerminalSession(req, service, ['staff']);
    const adminAuth = !staffSession ? await requireAdmin(req, service) : null;
    if (!staffSession && !adminAuth) {
      return fail('Authorized Staff session or Admin authentication required', 401, 'UNAUTHORIZED');
    }

    if (action === 'staff/bootstrap') {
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
        service.from('restaurant_settings').select('*').eq('id', true).maybeSingle(),
        service.from('table_sections').select('*').eq('is_active', true).order('display_order'),
        service.from('tables').select('*, table_sections(name)').eq('is_active', true).order('number'),
        service.from('table_visits').select('*').is('closed_at', null),
        service.from('menu_categories').select('*').eq('is_active', true).order('display_order'),
        service.from('menu_items').select('*, menu_item_variants(*), menu_addons(*)').is('archived_at', null).order('category').order('sort_order').order('name'),
        service.from('tax_profiles').select('*').eq('is_active', true),
        service.from('tax_rates').select('*'),
        service.from('orders').select('*, order_items(*, order_item_addons(*)), tables(number, label), preparation_tickets(id, ticket_number, ticket_type, station, status, created_at, ready_at)').in('status', ['pending', 'preparing', 'ready', 'served', 'held']).order('created_at', { ascending: false }),
        service.from('table_requests').select('*, tables(number, label)').in('status', ['pending', 'accepted']).order('created_at', { ascending: false }),
        service.from('order_ready_notifications').select('*, preparation_tickets(id, ticket_number, ticket_type, station, table_number_snapshot, order_id, preparation_ticket_items(item_name, variant_name, quantity, status))').is('read_at', null).order('created_at', { ascending: false }),
        service.from('invoices').select('*, invoice_lines(*), payments(*), refunds:payments(refunds(*))').in('status', ['issued', 'part_paid']).order('created_at', { ascending: false }),
      ]);

      return ok({
        actor: staffSession
          ? { type: 'staff', staff_id: staffSession.staff_id, staff_code: staffSession.staff_code_snapshot, name: staffSession.staff_name, device_name: staffSession.device_name }
          : { type: 'admin', user_id: adminAuth!.userId },
        settings: settingsRes.data,
        sections: sectionsRes.data ?? [],
        tables: tablesRes.data ?? [],
        active_visits: visitsRes.data ?? [],
        categories: categoriesRes.data ?? [],
        menu_items: menuRes.data ?? [],
        tax_profiles: taxProfilesRes.data ?? [],
        tax_rates: taxRatesRes.data ?? [],
        active_orders: ordersRes.data ?? [],
        table_requests: requestsRes.data ?? [],
        ready_notifications: readyRes.data ?? [],
        open_invoices: invoicesRes.data ?? [],
      });
    }

    if (action === 'staff/order/submit' && req.method === 'POST') {
      const body = await parseBody<Record<string, unknown>>(req);
      const { data, error } = await service.rpc('pos_submit_order', {
        p_table_id: body.table_id ?? null,
        p_items: body.items ?? [],
        p_order_type: body.order_type ?? 'dine_in',
        p_source: body.source ?? 'pos',
        p_session_id: staffSession?.id ?? null,
        p_staff_id: staffSession?.staff_id ?? null,
        p_idempotency_key: body.idempotency_key ?? null,
        p_discount_type: body.discount_type ?? 'none',
        p_discount_value: body.discount_value ?? 0,
        p_notes: body.notes ?? null,
        p_customer_id: body.customer_id ?? null,
        p_customer_name: body.customer_name ?? null,
        p_customer_phone: body.customer_phone ?? null,
        p_delivery_address: body.delivery_address ?? null,
        p_is_tab: !!body.is_tab,
        p_hold: !!body.hold,
      });
      if (error) return fail(error.message, 400);
      await broadcastEvent(service, REALTIME_TOPIC, 'order_submitted');
      return ok(data, 201);
    }

    if (action === 'staff/order/amend' && req.method === 'POST') {
      const body = await parseBody<{ order_item_id?: string; quantity?: number; special_instructions?: string }>(req);
      const { data, error } = await service.rpc('pos_amend_order_item', {
        p_order_item_id: body.order_item_id,
        p_new_quantity: body.quantity,
        p_special_instructions: body.special_instructions ?? null,
      });
      if (error) return fail(error.message, 400);
      await broadcastEvent(service, REALTIME_TOPIC, 'order_updated');
      return ok(data);
    }

    if (action === 'staff/order/void-item' && req.method === 'POST') {
      const body = await parseBody<{ order_item_id?: string; reason?: string; is_prepared_wastage?: boolean }>(req);
      const { data, error } = await service.rpc('pos_void_order_item', {
        p_order_item_id: body.order_item_id,
        p_reason: body.reason ?? '',
        p_is_prepared_wastage: !!body.is_prepared_wastage,
        p_staff_id: staffSession?.staff_id ?? null,
      });
      if (error) return fail(error.message, 400);
      await broadcastEvent(service, REALTIME_TOPIC, 'order_updated');
      return ok(data);
    }

    if (action === 'staff/order/discount' && req.method === 'POST') {
      const body = await parseBody<{ order_id?: string; discount_type?: string; discount_value?: number; coupon_code?: string }>(req);
      const { data, error } = await service.rpc('pos_update_order_discount', {
        p_order_id: body.order_id,
        p_discount_type: body.discount_type ?? 'none',
        p_discount_value: body.discount_value ?? 0,
        p_coupon_code: body.coupon_code ?? null,
      });
      if (error) return fail(error.message, 400);
      await broadcastEvent(service, REALTIME_TOPIC, 'order_updated');
      return ok(data);
    }

    if (action === 'staff/ticket/serve' && req.method === 'POST') {
      const body = await parseBody<{ ticket_id?: string }>(req);
      const { data, error } = await service.rpc('pos_mark_ticket_served', {
        p_ticket_id: body.ticket_id,
        p_staff_id: staffSession?.staff_id ?? null,
      });
      if (error) return fail(error.message, 400);
      await broadcastEvent(service, REALTIME_TOPIC, 'ticket_updated');
      return ok(data);
    }

    if (action === 'staff/ticket/refire' && req.method === 'POST') {
      const body = await parseBody<{ ticket_id?: string; reason?: string }>(req);
      const { data, error } = await service.rpc('pos_refire_ticket', {
        p_ticket_id: body.ticket_id,
        p_reason: body.reason ?? 'Re-fire requested',
      });
      if (error) return fail(error.message, 400);
      await broadcastEvent(service, REALTIME_TOPIC, 'ticket_updated');
      return ok(data);
    }

    if (action === 'staff/notification/ack' && req.method === 'POST') {
      const body = await parseBody<{ notification_id?: string }>(req);
      const { error } = await service.rpc('pos_acknowledge_ready_notification', {
        p_notification_id: body.notification_id,
      });
      if (error) return fail(error.message, 400);
      return ok({ acknowledged: true });
    }

    if (action === 'staff/table/open' && req.method === 'POST') {
      const body = await parseBody<{ table_id?: string; guest_count?: number; notes?: string }>(req);
      const { data, error } = await service.rpc('pos_open_table_visit', {
        p_table_id: body.table_id,
        p_guest_count: body.guest_count ?? 2,
        p_customer_id: null,
        p_staff_id: staffSession?.staff_id ?? null,
        p_notes: body.notes ?? null,
      });
      if (error) return fail(error.message, 400);
      await broadcastEvent(service, REALTIME_TOPIC, 'table_updated');
      return ok(data);
    }

    if (action === 'staff/table/transfer' && req.method === 'POST') {
      const body = await parseBody<{ from_table_id?: string; to_table_id?: string; action?: string; reason?: string }>(req);
      const { data, error } = await service.rpc('pos_transfer_table', {
        p_from_table_id: body.from_table_id,
        p_to_table_id: body.to_table_id,
        p_action: body.action ?? 'move',
        p_reason: body.reason ?? null,
        p_staff_id: staffSession?.staff_id ?? null,
      });
      if (error) return fail(error.message, 400);
      await broadcastEvent(service, REALTIME_TOPIC, 'table_updated');
      return ok(data);
    }

    if (action === 'staff/table/release' && req.method === 'POST') {
      const body = await parseBody<{ table_id?: string }>(req);
      const { data, error } = await service.rpc('pos_close_table_visit_if_clear', { p_table_id: body.table_id });
      if (error) return fail(error.message, 400);
      if (!data) return fail('Cannot release table with open orders or unpaid bills.', 409);
      await broadcastEvent(service, REALTIME_TOPIC, 'table_updated');
      return ok({ released: true });
    }

    if (action === 'staff/table/request/handle' && req.method === 'POST') {
      const body = await parseBody<{ request_id?: string; action?: string }>(req);
      const { data, error } = await service.rpc('pos_handle_table_request', {
        p_request_id: body.request_id,
        p_action: body.action,
        p_staff_id: staffSession?.staff_id ?? null,
        p_session_id: staffSession?.id ?? null,
      });
      if (error) return fail(error.message, 400);
      await broadcastEvent(service, REALTIME_TOPIC, 'table_request');
      return ok(data);
    }

    if (action === 'staff/billing/create-invoice' && req.method === 'POST') {
      const body = await parseBody<Record<string, unknown>>(req);
      const { data, error } = await service.rpc('pos_create_invoice', {
        p_order_ids: body.order_ids ?? null,
        p_allocations: body.allocations ?? null,
        p_discount_type: body.discount_type ?? 'none',
        p_discount_value: body.discount_value ?? 0,
        p_customer_id: body.customer_id ?? null,
        p_staff_id: staffSession?.staff_id ?? null,
        p_idempotency_key: body.idempotency_key ?? null,
        p_notes: body.notes ?? null,
        p_apply_round_off: body.apply_round_off !== false,
      });
      if (error) return fail(error.message, 400);
      await broadcastEvent(service, REALTIME_TOPIC, 'billing_updated');
      return ok(data, 201);
    }

    if (action === 'staff/billing/record-payment' && req.method === 'POST') {
      const body = await parseBody<Record<string, unknown>>(req);
      const { data, error } = await service.rpc('pos_record_payment', {
        p_invoice_id: body.invoice_id,
        p_method: body.method,
        p_amount: body.amount,
        p_external_reference: body.external_reference ?? null,
        p_idempotency_key: body.idempotency_key ?? null,
        p_staff_id: staffSession?.staff_id ?? null,
        p_tip_amount: body.tip_amount ?? 0,
        p_source: body.source ?? 'manual',
        p_notes: body.notes ?? null,
      });
      if (error) return fail(error.message, 400);
      await broadcastEvent(service, REALTIME_TOPIC, 'billing_updated');
      return ok(data);
    }

    if (action === 'staff/billing/history') {
      const { data, error } = await service
        .from('invoices')
        .select('*, invoice_lines(*), payments(*)')
        .order('created_at', { ascending: false })
        .limit(100);
      if (error) return fail(error.message, 500);
      return ok(data ?? []);
    }

    return fail(`Unknown POS API action: ${action}`, 404);
  } catch (err) {
    console.error('[pos-api]', action, err);
    return fail(err instanceof Error ? err.message : 'Internal server error', 500);
  }
});
