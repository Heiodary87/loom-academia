import React from 'react';

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): State {
    let readable = error.message;
    try {
      const parsed = JSON.parse(error.message) as { error?: string; operationType?: string; path?: string };
      if (parsed.error && parsed.operationType) {
        readable = `${parsed.error} (${parsed.operationType} on ${parsed.path ?? 'unknown'})`;
      }
    } catch {
      // Plain error message
    }
    return { hasError: true, message: readable };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen flex items-center justify-center p-6 bg-[var(--bg-paper)] text-[var(--ink)]">
          <div className="max-w-md w-full bg-[var(--bg-surface)] border border-[var(--border)] rounded-[6px] p-6 space-y-4">
            <h1 className="text-2xl text-[var(--crimson)]">Something went wrong</h1>
            <p className="text-sm text-[var(--ink-muted)] break-words">{this.state.message}</p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="px-4 py-2 text-sm font-medium rounded-[6px] bg-[var(--navy)] text-white hover:bg-[var(--navy-hover)] transition-colors"
            >
              Reload page
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
