import React from 'react';

interface CardProps extends React.HTMLAttributes<HTMLDivElement> {
  interactive?: boolean;
}

export function Card({ interactive = false, className = '', children, ...props }: CardProps) {
  return (
    <div
      className={`bg-[var(--bg-surface)] border border-[var(--border)] rounded-[6px] shadow-[0_1px_2px_rgba(20,40,75,0.04)] ${
        interactive
          ? 'transition-all duration-200 ease-out hover:-translate-y-0.5 hover:border-[var(--gold)]'
          : ''
      } ${className}`}
      {...props}
    >
      {children}
    </div>
  );
}

export function SectionHeader({
  kicker,
  title,
  description,
  action,
}: {
  kicker?: string;
  title: string;
  description?: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-4 border-b border-[var(--border)]">
      <div className="space-y-1">
        {kicker && <p className="small-caps-label">{kicker}</p>}
        <h1 className="text-2xl sm:text-3xl text-[var(--ink)]">{title}</h1>
        {description && <p className="text-sm text-[var(--ink-muted)] max-w-2xl">{description}</p>}
      </div>
      {action && <div className="shrink-0 flex items-center gap-2">{action}</div>}
    </div>
  );
}
