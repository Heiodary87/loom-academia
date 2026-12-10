import React, { useId } from 'react';

interface InputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  error?: string;
  hint?: string;
}

export function Input({ label, error, hint, className = '', id, ...props }: InputProps) {
  const autoId = useId();
  const inputId = id ?? autoId;

  return (
    <div className="space-y-1.5 w-full">
      {label && (
        <label htmlFor={inputId} className="block text-sm font-medium text-[var(--ink)]">
          {label}
        </label>
      )}
      <input
        id={inputId}
        className={`w-full h-11 px-3.5 rounded-[6px] bg-[var(--bg-surface)] text-[var(--ink)] border ${
          error ? 'border-[var(--crimson)]' : 'border-[var(--border)]'
        } text-sm placeholder:text-[var(--ink-muted)]/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--gold)] transition-colors ${className}`}
        {...props}
      />
      {error && <p className="text-xs text-[var(--crimson)]">{error}</p>}
      {!error && hint && <p className="text-xs text-[var(--ink-muted)]">{hint}</p>}
    </div>
  );
}

interface TextareaProps extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {
  label?: string;
  error?: string;
}

export function Textarea({ label, error, className = '', id, ...props }: TextareaProps) {
  const autoId = useId();
  const inputId = id ?? autoId;
  return (
    <div className="space-y-1.5 w-full">
      {label && (
        <label htmlFor={inputId} className="block text-sm font-medium text-[var(--ink)]">
          {label}
        </label>
      )}
      <textarea
        id={inputId}
        className={`w-full p-3 rounded-[6px] bg-[var(--bg-surface)] text-[var(--ink)] border ${
          error ? 'border-[var(--crimson)]' : 'border-[var(--border)]'
        } text-sm placeholder:text-[var(--ink-muted)]/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--gold)] transition-colors ${className}`}
        {...props}
      />
      {error && <p className="text-xs text-[var(--crimson)]">{error}</p>}
    </div>
  );
}

interface SelectProps extends React.SelectHTMLAttributes<HTMLSelectElement> {
  label?: string;
  error?: string;
}

export function Select({ label, error, className = '', id, children, ...props }: SelectProps) {
  const autoId = useId();
  const inputId = id ?? autoId;
  return (
    <div className="space-y-1.5 w-full">
      {label && (
        <label htmlFor={inputId} className="block text-sm font-medium text-[var(--ink)]">
          {label}
        </label>
      )}
      <select
        id={inputId}
        className={`w-full h-11 px-3 rounded-[6px] bg-[var(--bg-surface)] text-[var(--ink)] border ${
          error ? 'border-[var(--crimson)]' : 'border-[var(--border)]'
        } text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--gold)] ${className}`}
        {...props}
      >
        {children}
      </select>
      {error && <p className="text-xs text-[var(--crimson)]">{error}</p>}
    </div>
  );
}

interface FloatingInputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  label: string;
  rightSlot?: React.ReactNode;
  error?: string;
}

export function FloatingInput({
  label,
  rightSlot,
  error,
  className = '',
  id,
  placeholder = ' ',
  ...props
}: FloatingInputProps) {
  const autoId = useId();
  const inputId = id ?? autoId;

  return (
    <div className="space-y-1 w-full">
      <div className="relative">
        <input
          id={inputId}
          placeholder={placeholder}
          className={`peer w-full h-12 px-3.5 pt-4 pb-1 ${
            rightSlot ? 'pr-11' : ''
          } rounded-[6px] bg-[var(--bg-surface)] text-[var(--ink)] border ${
            error ? 'border-[var(--crimson)]' : 'border-[var(--border)]'
          } text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--gold)] transition-colors ${className}`}
          {...props}
        />
        <label
          htmlFor={inputId}
          className="pointer-events-none absolute left-3.5 top-1.5 text-[11px] font-medium text-[var(--ink-muted)] transition-all peer-placeholder-shown:top-3.5 peer-placeholder-shown:text-sm peer-focus:top-1.5 peer-focus:text-[11px] peer-focus:text-[var(--navy)] dark:peer-focus:text-[var(--gold)]"
        >
          {label}
        </label>
        {rightSlot && (
          <div className="absolute right-2 top-1/2 -translate-y-1/2 flex items-center">
            {rightSlot}
          </div>
        )}
      </div>
      {error && <p className="text-xs text-[var(--crimson)]">{error}</p>}
    </div>
  );
}
