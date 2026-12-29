import { POS_API_BASE_URL, supabase } from '@/integrations/supabase/client';
import type { TerminalStation } from '@/types/database';

const DEVICE_STORAGE_KEY = 'la_drizzle_device_credential';
const SESSION_STORAGE_KEY = 'la_drizzle_terminal_session';

export interface PairedDeviceCredential {
  device_id: string;
  device_token: string;
  device_name: string;
  station: TerminalStation;
  paired_at: string;
}

export interface TerminalSession {
  session_id: string;
  session_token: string;
  station: TerminalStation;
  staff_id: string | null;
  staff_code: string | null;
  staff_name: string | null;
  device_name: string;
  expires_at: string;
}

export function getPairedDevice(): PairedDeviceCredential | null {
  try {
    const raw = localStorage.getItem(DEVICE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PairedDeviceCredential;
    if (!parsed.device_id || !parsed.device_token || !parsed.station) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function savePairedDevice(cred: PairedDeviceCredential) {
  localStorage.setItem(DEVICE_STORAGE_KEY, JSON.stringify(cred));
}

export function clearPairedDevice() {
  localStorage.removeItem(DEVICE_STORAGE_KEY);
  clearTerminalSession();
}

export async function claimDevicePairingCode(code: string): Promise<PairedDeviceCredential> {
  const clean = code.replace(/\D/g, '');
  if (clean.length !== 6) {
    throw new PosApiError('Enter the 6-digit pairing code from Admin → Staff & Devices.', 400, 'INVALID_CODE');
  }
  const cred = await callPosApi<PairedDeviceCredential>('device/pair-claim', {
    method: 'POST',
    skipAuth: true,
    body: { code: clean },
  });
  savePairedDevice(cred);
  window.dispatchEvent(new CustomEvent('la-drizzle:session-changed'));
  return cred;
}

export function getTerminalSession(): TerminalSession | null {
  try {
    const raw = localStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as TerminalSession;
    if (!parsed.session_id || !parsed.session_token || !parsed.expires_at) return null;
    if (new Date(parsed.expires_at).getTime() <= Date.now()) {
      localStorage.removeItem(SESSION_STORAGE_KEY);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function saveTerminalSession(session: TerminalSession) {
  localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(session));
}

export function clearTerminalSession() {
  localStorage.removeItem(SESSION_STORAGE_KEY);
}

export class PosApiError extends Error {
  status: number;
  code?: string;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = 'PosApiError';
    this.status = status;
    this.code = code;
  }
}

export function createIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

interface CallOptions {
  method?: 'GET' | 'POST';
  body?: unknown;
  query?: Record<string, string | undefined>;
  useTerminalSession?: boolean;
  useAdminAuth?: boolean;
  skipAuth?: boolean;
}

export async function callPosApi<T = unknown>(action: string, options: CallOptions = {}): Promise<T> {
  if (!POS_API_BASE_URL) {
    throw new PosApiError('Supabase URL is not configured in environment.', 500, 'UNCONFIGURED');
  }

  const url = new URL(`${POS_API_BASE_URL}/${action.replace(/^\/+/, '')}`);
  if (options.query) {
    for (const [k, v] of Object.entries(options.query)) {
      if (v !== undefined) url.searchParams.set(k, v);
    }
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };

  const anonKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined;
  if (anonKey) {
    headers['apikey'] = anonKey;
  }

  if (!options.skipAuth) {
    const session = getTerminalSession();
    if (options.useTerminalSession !== false && session) {
      headers['x-pos-session-id'] = session.session_id;
      headers['x-pos-session-token'] = session.session_token;
    }

    if (options.useAdminAuth !== false) {
      const { data } = await supabase.auth.getSession();
      if (data.session?.access_token) {
        headers['Authorization'] = `Bearer ${data.session.access_token}`;
      }
    }
  }

  const device = getPairedDevice();
  if (device && action === 'session/start') {
    headers['x-pos-device-id'] = device.device_id;
    headers['x-pos-device-token'] = device.device_token;
  }

  const method = options.method ?? (options.body !== undefined ? 'POST' : 'GET');
  let res: Response;
  try {
    res = await fetch(url.toString(), {
      method,
      headers,
      body: method === 'POST' ? JSON.stringify(options.body ?? {}) : undefined,
    });
  } catch (err) {
    throw new PosApiError(
      err instanceof Error ? `Network unavailable: ${err.message}` : 'Network unavailable',
      0,
      'NETWORK_ERROR'
    );
  }

  let json: { ok?: boolean; data?: T; error?: string; code?: string } = {};
  try {
    json = await res.json();
  } catch {
    throw new PosApiError(`Unexpected server response (${res.status})`, res.status);
  }

  if (!res.ok || !json.ok) {
    if (json.code === 'SESSION_INVALID') {
      clearTerminalSession();
      window.dispatchEvent(new CustomEvent('la-drizzle:session-expired'));
    }
    throw new PosApiError(json.error || `Request failed (${res.status})`, res.status, json.code);
  }

  return json.data as T;
}

export async function startStaffCodeSession(staffCode: string): Promise<TerminalSession> {
  const device = getPairedDevice();
  if (!device) {
    throw new PosApiError('This device is not paired. Ask an Admin to pair it first.', 401, 'UNPAIRED_DEVICE');
  }
  const data = await callPosApi<TerminalSession>('session/start', {
    method: 'POST',
    skipAuth: true,
    body: {
      device_id: device.device_id,
      device_token: device.device_token,
      staff_code: staffCode.trim().toUpperCase(),
    },
  });
  saveTerminalSession(data);
  window.dispatchEvent(new CustomEvent('la-drizzle:session-changed'));
  return data;
}

export async function startStationSession(): Promise<TerminalSession> {
  const device = getPairedDevice();
  if (!device) {
    throw new PosApiError('This device is not paired for a Kitchen or Bar terminal.', 401, 'UNPAIRED_DEVICE');
  }
  if (device.station === 'staff') {
    throw new PosApiError('This device is paired as Staff POS. Enter your staff code.', 400, 'STAFF_CODE_REQUIRED');
  }
  const data = await callPosApi<TerminalSession>('session/start', {
    method: 'POST',
    skipAuth: true,
    body: {
      device_id: device.device_id,
      device_token: device.device_token,
      staff_code: null,
    },
  });
  saveTerminalSession(data);
  window.dispatchEvent(new CustomEvent('la-drizzle:session-changed'));
  return data;
}

export async function endTerminalSession(): Promise<void> {
  const session = getTerminalSession();
  if (session) {
    try {
      await callPosApi('session/end', { method: 'POST', useAdminAuth: false });
    } catch {
      // Clear local session even if server is unreachable
    }
  }
  clearTerminalSession();
  window.dispatchEvent(new CustomEvent('la-drizzle:session-changed'));
}

export async function checkApiHealth(): Promise<boolean> {
  try {
    await callPosApi('health', { method: 'GET', skipAuth: true });
    return true;
  } catch {
    return false;
  }
}

export function formatINR(value: number | string | null | undefined): string {
  const num = Number(value ?? 0);
  if (Number.isNaN(num)) return '₹0.00';
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(num);
}

export function formatElapsed(isoDate: string): { label: string; minutes: number } {
  const diffSec = Math.max(0, Math.floor((Date.now() - new Date(isoDate).getTime()) / 1000));
  const mins = Math.floor(diffSec / 60);
  const secs = diffSec % 60;
  if (mins >= 60) {
    const hrs = Math.floor(mins / 60);
    return { label: `${hrs}h ${mins % 60}m`, minutes: mins };
  }
  return { label: `${mins}:${secs.toString().padStart(2, '0')}`, minutes: mins };
}
