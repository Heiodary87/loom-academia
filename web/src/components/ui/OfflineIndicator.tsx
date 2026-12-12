import { useEffect, useState } from 'react';
import { RefreshCw, WifiOff } from 'lucide-react';
import { usePWAInstall } from '@/lib/usePWAInstall';

export function OfflineIndicator() {
  const [isOffline, setIsOffline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? !navigator.onLine : false
  );
  const { needRefresh, updateApp, dismissRefresh } = usePWAInstall();

  useEffect(() => {
    const goOffline = () => setIsOffline(true);
    const goOnline = () => setIsOffline(false);

    window.addEventListener('offline', goOffline);
    window.addEventListener('online', goOnline);
    return () => {
      window.removeEventListener('offline', goOffline);
      window.removeEventListener('online', goOnline);
    };
  }, []);

  if (!isOffline && !needRefresh) {
    return null;
  }

  return (
    <div
      role="status"
      aria-live="polite"
      className="border-b border-[var(--border)] bg-[var(--bg-subtle)] px-4 sm:px-6 py-2 text-xs text-[var(--ink)] flex flex-wrap items-center justify-between gap-2"
    >
      {isOffline ? (
        <div className="flex items-center gap-2 text-[var(--crimson)] font-medium">
          <WifiOff className="w-3.5 h-3.5 shrink-0" strokeWidth={1.5} />
          <span>
            Offline mode — cached pages remain available; exam submissions queue until connection returns.
          </span>
        </div>
      ) : (
        <div className="flex items-center gap-2 text-[var(--ink)]">
          <RefreshCw className="w-3.5 h-3.5 text-[var(--navy)] dark:text-[var(--gold)] shrink-0" strokeWidth={1.5} />
          <span>A newer version of Loom Academia is ready.</span>
        </div>
      )}

      {needRefresh && !isOffline && (
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void updateApp()}
            className="px-2.5 py-1 rounded-[6px] bg-[var(--navy)] text-white text-xs font-medium hover:bg-[var(--navy-hover)]"
          >
            Reload to update
          </button>
          <button
            type="button"
            onClick={dismissRefresh}
            className="px-2 py-1 rounded-[6px] border border-[var(--border)] text-xs text-[var(--ink-muted)] hover:text-[var(--ink)]"
          >
            Later
          </button>
        </div>
      )}
    </div>
  );
}
