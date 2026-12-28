import { cn } from '@/lib/utils';
import { Wifi, WifiOff, CloudUpload } from 'lucide-react';
import { useEffect, useState } from 'react';
import { getOfflineQueue } from '@/lib/offlineQueue';

export function LaDrizzleMark({ className, light = false }: { className?: string; light?: boolean }) {
  return (
    <div className={cn('flex items-center gap-2.5', className)}>
      <div
        className={cn(
          'flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border font-display text-lg font-bold tracking-tight',
          light
            ? 'border-amber-400/35 bg-[#1B4D3E] text-[#FAF7F2]'
            : 'border-primary/20 bg-primary text-primary-foreground'
        )}
      >
        LD
      </div>
      <div className="min-w-0 leading-none">
        <div
          className={cn(
            'font-display text-lg font-semibold tracking-tight',
            light ? 'text-[#FAF7F2]' : 'text-foreground'
          )}
        >
          La Drizzle
        </div>
        <div
          className={cn(
            'mt-0.5 text-[10px] font-medium uppercase tracking-[0.2em]',
            light ? 'text-amber-300/80' : 'text-accent'
          )}
        >
          Kitchen &amp; Bar
        </div>
      </div>
    </div>
  );
}

export function DietaryDot({ type }: { type?: string }) {
  const isNonVeg = type === 'non_veg';
  const isEgg = type === 'egg';
  const isVegan = type === 'vegan';
  const color = isNonVeg
    ? 'border-red-600 text-red-600'
    : isEgg
    ? 'border-amber-600 text-amber-600'
    : isVegan
    ? 'border-emerald-700 text-emerald-700'
    : 'border-emerald-600 text-emerald-600';
  const fill = isNonVeg
    ? 'bg-red-600'
    : isEgg
    ? 'bg-amber-600'
    : isVegan
    ? 'bg-emerald-700'
    : 'bg-emerald-600';
  const label = isNonVeg ? 'Non-Veg' : isEgg ? 'Egg' : isVegan ? 'Vegan' : 'Veg';

  return (
    <span
      title={label}
      aria-label={label}
      className={cn('inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-[3px] border', color)}
    >
      <span className={cn('h-1.5 w-1.5 rounded-full', fill)} />
    </span>
  );
}

export function ConnectionStatusBadge({ className }: { className?: string }) {
  const [online, setOnline] = useState(() => navigator.onLine);
  const [queued, setQueued] = useState(() => getOfflineQueue().length);

  useEffect(() => {
    const onOnline = () => setOnline(true);
    const onOffline = () => setOnline(false);
    const onQueue = (e: Event) => {
      const ce = e as CustomEvent<number>;
      setQueued(typeof ce.detail === 'number' ? ce.detail : getOfflineQueue().length);
    };
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    window.addEventListener('la-drizzle:offline-queue-changed', onQueue);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('la-drizzle:offline-queue-changed', onQueue);
    };
  }, []);

  return (
    <div className={cn('flex items-center gap-1.5', className)}>
      <span
        className={cn(
          'inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium border',
          online
            ? 'border-emerald-600/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
            : 'border-destructive/30 bg-destructive/10 text-destructive'
        )}
      >
        {online ? <Wifi className="h-3 w-3" /> : <WifiOff className="h-3 w-3" />}
        {online ? 'Live' : 'Offline'}
      </span>
      {queued > 0 && (
        <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-1 text-[11px] font-medium text-amber-700">
          <CloudUpload className="h-3 w-3" />
          {queued} queued
        </span>
      )}
    </div>
  );
}
