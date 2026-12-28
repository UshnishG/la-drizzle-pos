import { useEffect, useState } from 'react';
import { supabase, isSupabaseConfigured } from '@/integrations/supabase/client';

const REALTIME_TOPIC = 'la-drizzle-pos-sync';

/**
 * Subscribes to Supabase Realtime Broadcast hints (+ Postgres Changes when admin)
 * and invokes onSync whenever operational data updates on any device.
 * Also reports live socket status so terminals can show accurate reconnection indicators.
 */
export function usePosRealtime(
  onSync: () => void,
  options: { tables?: string[]; enabled?: boolean } = {}
) {
  const { tables = [], enabled = true } = options;
  const [connected, setConnected] = useState(false);

  useEffect(() => {
    if (!enabled || !isSupabaseConfigured) return;

    let channel = supabase.channel(REALTIME_TOPIC, {
      config: { broadcast: { self: false } },
    });

    channel = channel.on('broadcast', { event: '*' }, () => {
      onSync();
    });

    for (const table of tables) {
      channel = channel.on(
        'postgres_changes',
        { event: '*', schema: 'public', table },
        () => onSync()
      );
    }

    channel.subscribe((status) => {
      setConnected(status === 'SUBSCRIBED');
    });

    return () => {
      supabase.removeChannel(channel);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, tables.join(',')]);

  return { connected };
}
