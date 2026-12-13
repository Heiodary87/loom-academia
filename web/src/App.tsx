import React, { Suspense, lazy } from 'react';
import { BrowserRouter } from 'react-router-dom';
import { ErrorBoundary } from '@/components/ui/ErrorBoundary';
import { ToastProvider } from '@/components/ui/Toast';
import { AuthProvider, useAuth } from '@/contexts/AuthContext';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { AuthPage } from '@/pages/AuthPage';

const VerifyEmailPage = lazy(() =>
  import('@/pages/VerifyEmailPage').then((m) => ({ default: m.VerifyEmailPage }))
);
const AuthenticatedApp = lazy(() =>
  import('@/AuthenticatedApp').then((m) => ({ default: m.AuthenticatedApp }))
);

function LoadingScreen({ message = 'Preparing academic workspace…' }: { message?: string }) {
  return (
    <main className="min-h-screen flex items-center justify-center bg-[var(--bg-paper)] p-6">
      <div className="text-center space-y-3">
        <div
          aria-hidden="true"
          className="mx-auto h-8 w-8 rounded-full border-2 border-[var(--border)] border-t-[var(--gold)] animate-spin"
        />
        <p className="text-sm text-[var(--ink-muted)]">{message}</p>
      </div>
    </main>
  );
}

function AppRoutes() {
  const { firebaseUser, profile, profileError, authReady, loadingProfile, retryProfileSync, logout } = useAuth();

  if (!authReady) {
    return <LoadingScreen />;
  }

  if (!firebaseUser) {
    return <AuthPage />;
  }

  if (!firebaseUser.emailVerified) {
    return (
      <Suspense fallback={<LoadingScreen message="Preparing verification view…" />}>
        <VerifyEmailPage />
      </Suspense>
    );
  }

  if (loadingProfile && !profile) {
    return <LoadingScreen message="Loading scholar profile…" />;
  }

  if (!profile) {
    return (
      <main className="min-h-screen flex items-center justify-center bg-[var(--bg-paper)] p-6">
        <Card className="max-w-md w-full p-6 space-y-4 text-center">
          <h1 className="text-2xl text-[var(--ink)]">Profile Unavailable</h1>
          <p className="text-sm text-[var(--ink-muted)]">
            Your account profile could not be synchronised. Please retry or sign out and try again.
          </p>
          {profileError && (
            <p className="text-xs text-[var(--crimson)] bg-[var(--bg-paper)] border border-[var(--border)] rounded-[6px] p-2.5 break-words text-left">
              {profileError}
            </p>
          )}
          <div className="flex items-center justify-center gap-2">
            <Button onClick={() => void retryProfileSync()}>Retry</Button>
            <Button variant="secondary" onClick={() => void logout()}>
              Sign out
            </Button>
          </div>
        </Card>
      </main>
    );
  }

  if (profile.status === 'suspended') {
    return (
      <main className="min-h-screen flex items-center justify-center bg-[var(--bg-paper)] p-6">
        <Card className="max-w-md w-full p-6 space-y-4 text-center">
          <p className="small-caps-label text-[var(--crimson)]">Account Suspended</p>
          <h1 className="text-2xl text-[var(--ink)]">Access Restricted</h1>
          <p className="text-sm text-[var(--ink-muted)]">
            Your scholar account has been suspended by an administrator. Contact your faculty office for assistance.
          </p>
          <Button variant="secondary" onClick={() => void logout()}>
            Sign out
          </Button>
        </Card>
      </main>
    );
  }

  return (
    <Suspense fallback={<LoadingScreen message="Loading workspace module…" />}>
      <AuthenticatedApp profile={profile} />
    </Suspense>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <ToastProvider>
        <AuthProvider>
          <BrowserRouter>
            <AppRoutes />
          </BrowserRouter>
        </AuthProvider>
      </ToastProvider>
    </ErrorBoundary>
  );
}
