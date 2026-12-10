import React from 'react';

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center text-center py-12 px-6 bg-[var(--bg-surface)] border border-[var(--border)] rounded-[6px]">
      <svg
        width="76"
        height="76"
        viewBox="0 0 80 80"
        fill="none"
        aria-hidden="true"
        className="mb-4 text-[var(--gold)] opacity-80"
      >
        <circle cx="40" cy="40" r="30" stroke="currentColor" strokeWidth="1.2" strokeDasharray="3 3" />
        <path
          d="M40 16v48M27 28c6 3 20 3 26 0M24 38c8 4 24 4 32 0M26 48c7 3 21 3 28 0"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
        />
      </svg>
      <h3 className="text-xl text-[var(--ink)] mb-1">{title}</h3>
      <p className="text-sm text-[var(--ink-muted)] max-w-md mb-5">{description}</p>
      {action}
    </div>
  );
}
