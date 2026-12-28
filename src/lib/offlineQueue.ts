import { callPosApi, PosApiError } from '@/lib/posApi';

export interface QueuedAction {
  id: string;
  action: string;
  body: Record<string, unknown>;
  createdAt: string;
  attempts: number;
  lastError?: string;
}

const QUEUE_KEY = 'la_drizzle_offline_queue';

// Payments are explicitly excluded from silent offline queueing (per handoff brief).
const BLOCKED_OFFLINE_ACTIONS = new Set(['staff/billing/record-payment', 'staff/billing/create-invoice']);

export function getOfflineQueue(): QueuedAction[] {
  try {
    const raw = localStorage.getItem(QUEUE_KEY);
    return raw ? (JSON.parse(raw) as QueuedAction[]) : [];
  } catch {
    return [];
  }
}

function saveOfflineQueue(items: QueuedAction[]) {
  localStorage.setItem(QUEUE_KEY, JSON.stringify(items));
  window.dispatchEvent(new CustomEvent('la-drizzle:offline-queue-changed', { detail: items.length }));
}

export function enqueueOfflineAction(action: string, body: Record<string, unknown>): QueuedAction {
  if (BLOCKED_OFFLINE_ACTIONS.has(action)) {
    throw new Error('Payments and invoice settlements cannot be confirmed while offline.');
  }
  const items = getOfflineQueue();
  const entry: QueuedAction = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    action,
    body,
    createdAt: new Date().toISOString(),
    attempts: 0,
  };
  items.push(entry);
  saveOfflineQueue(items);
  return entry;
}

export function removeQueuedAction(id: string) {
  saveOfflineQueue(getOfflineQueue().filter((q) => q.id !== id));
}

export async function flushOfflineQueue(): Promise<{ succeeded: number; failed: number }> {
  const queue = getOfflineQueue();
  if (queue.length === 0) return { succeeded: 0, failed: 0 };

  const remaining: QueuedAction[] = [];
  let succeeded = 0;
  let failed = 0;

  for (const item of queue) {
    try {
      await callPosApi(item.action, { method: 'POST', body: item.body });
      succeeded++;
    } catch (err) {
      failed++;
      const message = err instanceof Error ? err.message : 'Retry failed';
      // Permanent 4xx errors other than 401/408/429 remain visible for manual review
      remaining.push({
        ...item,
        attempts: item.attempts + 1,
        lastError: err instanceof PosApiError ? `${err.status}: ${message}` : message,
      });
    }
  }

  saveOfflineQueue(remaining);
  return { succeeded, failed };
}
