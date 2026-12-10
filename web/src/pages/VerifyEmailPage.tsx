import React, { useState } from 'react';
import { MailCheck, RefreshCw, LogOut } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { useToast } from '@/components/ui/Toast';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';

export function VerifyEmailPage() {
  const { firebaseUser, resendVerification, refreshSession, logout } = useAuth();
  const { pushToast } = useToast();
  const [busy, setBusy] = useState(false);

  const handleResend = async () => {
    setBusy(true);
    try {
      await resendVerification();
      pushToast('Verification email sent. Check your inbox and spam folder.', 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Could not send verification email.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleRefresh = async () => {
    setBusy(true);
    try {
      await refreshSession();
      pushToast('Checked verification status.', 'info');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center p-6 bg-[var(--bg-paper)]">
      <Card className="max-w-md w-full p-8 space-y-5 text-center">
        <div className="mx-auto h-12 w-12 rounded-[6px] bg-[var(--gold-soft)] text-[var(--gold)] flex items-center justify-center">
          <MailCheck className="w-6 h-6" strokeWidth={1.5} />
        </div>
        <div className="space-y-2">
          <p className="small-caps-label">Email Verification Required</p>
          <h1 className="text-2xl text-[var(--ink)]">Verify your academic email</h1>
          <p className="text-sm text-[var(--ink-muted)]">
            We sent a verification link to{' '}
            <span className="font-medium text-[var(--ink)]">{firebaseUser?.email}</span>. Click the link in that
            message, then select the button below to continue.
          </p>
        </div>
        <div className="flex flex-col gap-2.5 pt-2">
          <Button onClick={() => void handleRefresh()} loading={busy}>
            <RefreshCw className="w-4 h-4" />
            I&apos;ve verified — Continue
          </Button>
          <Button variant="secondary" onClick={() => void handleResend()} disabled={busy}>
            Resend verification email
          </Button>
          <Button variant="ghost" onClick={() => void logout()} disabled={busy}>
            <LogOut className="w-4 h-4" />
            Sign out
          </Button>
        </div>
      </Card>
    </div>
  );
}
