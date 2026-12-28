import { createClient, type SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.49.4';

export function getServiceClient(): SupabaseClient {
  const url = Deno.env.get('SUPABASE_URL');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !serviceKey) {
    throw new Error('Server is missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY');
  }
  return createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export function getUserClient(authHeader: string): SupabaseClient {
  const url = Deno.env.get('SUPABASE_URL');
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY');
  if (!url || !anonKey) {
    throw new Error('Server is missing SUPABASE_URL or SUPABASE_ANON_KEY');
  }
  return createClient(url, anonKey, {
    global: { headers: { Authorization: authHeader } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export async function requireAdmin(req: Request, service: SupabaseClient): Promise<{ userId: string } | null> {
  const authHeader = req.headers.get('Authorization');
  if (!authHeader?.startsWith('Bearer ')) return null;
  const userClient = getUserClient(authHeader);
  const { data: userData, error: userErr } = await userClient.auth.getUser();
  if (userErr || !userData?.user) return null;

  const { data: roleRow } = await service
    .from('user_roles')
    .select('role')
    .eq('user_id', userData.user.id)
    .eq('role', 'owner')
    .maybeSingle();

  if (!roleRow) return null;
  return { userId: userData.user.id };
}

export interface VerifiedSession {
  id: string;
  device_id: string;
  staff_id: string | null;
  station: 'staff' | 'kitchen' | 'bar';
  staff_code_snapshot: string | null;
  expires_at: string;
  staff_name: string | null;
  device_name: string;
}

export async function verifyTerminalSession(
  req: Request,
  service: SupabaseClient,
  allowedStations?: Array<'staff' | 'kitchen' | 'bar'>
): Promise<VerifiedSession | null> {
  const sessionId = req.headers.get('x-pos-session-id')?.trim();
  const sessionToken = req.headers.get('x-pos-session-token')?.trim();
  if (!sessionId || !sessionToken) return null;

  const { data: verifiedId, error: vErr } = await service.rpc('pos_verify_session', {
    p_session_id: sessionId,
    p_session_token: sessionToken,
  });
  if (vErr || !verifiedId) return null;

  const { data: row, error: rErr } = await service
    .from('pos_sessions')
    .select('id, device_id, staff_id, station, staff_code_snapshot, expires_at, staff_members(full_name), pos_devices(name)')
    .eq('id', verifiedId)
    .single();
  if (rErr || !row) return null;

  const station = row.station as 'staff' | 'kitchen' | 'bar';
  if (allowedStations && !allowedStations.includes(station)) return null;

  return {
    id: row.id,
    device_id: row.device_id,
    staff_id: row.staff_id,
    station,
    staff_code_snapshot: row.staff_code_snapshot,
    expires_at: row.expires_at,
    staff_name: (row.staff_members as { full_name?: string } | null)?.full_name ?? null,
    device_name: (row.pos_devices as { name?: string } | null)?.name ?? 'Terminal',
  };
}

export async function broadcastEvent(service: SupabaseClient, topic: string, event: string, payload: Record<string, unknown> = {}) {
  try {
    const channel = service.channel(topic);
    await channel.send({
      type: 'broadcast',
      event,
      payload: { ...payload, ts: Date.now() },
    });
    await service.removeChannel(channel);
  } catch {
    // Non-blocking: polling remains the reliable fallback
  }
}
