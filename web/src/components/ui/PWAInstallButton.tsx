import { Download } from 'lucide-react';
import { usePWAInstall } from '@/lib/usePWAInstall';

export function PWAInstallButton({ compact = false }: { compact?: boolean }) {
  const { isInstallable, isInstalled, installApp } = usePWAInstall();

  if (isInstalled || !isInstallable) {
    return null;
  }

  return (
    <button
      type="button"
      onClick={() => void installApp()}
      aria-label="Install Loom Academia app"
      className="h-10 px-3 inline-flex items-center gap-1.5 rounded-[6px] border border-[var(--border)] bg-[var(--bg-surface)] text-xs font-medium text-[var(--ink)] hover:border-[var(--gold)] transition-colors whitespace-nowrap shrink-0"
    >
      <Download className="w-3.5 h-3.5 text-[var(--navy)] dark:text-[var(--gold)]" strokeWidth={1.5} />
      {!compact && <span>Install App</span>}
    </button>
  );
}
