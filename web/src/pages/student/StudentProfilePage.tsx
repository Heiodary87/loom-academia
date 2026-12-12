import React, { useEffect, useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { updateOwnProfile } from '@/lib/dataService';
import { apiFetch, auth } from '@/lib/firebase';
import { Button } from '@/components/ui/Button';
import { Card, SectionHeader } from '@/components/ui/Card';
import { Input } from '@/components/ui/Input';
import { useToast } from '@/components/ui/Toast';

export function StudentProfilePage() {
  const { profile, firebaseUser, refreshSession } = useAuth();
  const { pushToast } = useToast();

  const [displayName, setDisplayName] = useState(profile?.displayName ?? '');
  const [regNumber, setRegNumber] = useState(profile?.regNumber ?? '');
  const [yearOfStudy, setYearOfStudy] = useState(profile?.yearOfStudy ?? '');
  const [saving, setSaving] = useState(false);

  const [probeResult, setProbeResult] = useState<{ status: number; body: string } | null>(null);
  const [probing, setProbing] = useState(false);

  useEffect(() => {
    if (profile) {
      setDisplayName(profile.displayName);
      setRegNumber(profile.regNumber ?? '');
      setYearOfStudy(profile.yearOfStudy ?? '');
    }
  }, [profile]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile || !displayName.trim()) return;
    setSaving(true);
    try {
      await updateOwnProfile(profile.uid, {
        displayName: displayName.trim(),
        regNumber: regNumber.trim() || undefined,
        yearOfStudy: yearOfStudy.trim() || undefined,
      });
      await refreshSession();
      pushToast('Profile updated.', 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Failed to update profile.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const runAdminRouteCheck = async () => {
    setProbing(true);
    try {
      const token = await auth.currentUser?.getIdToken();
      const res = await apiFetch('/api/admin/status', {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      const text = await res.text();
      setProbeResult({ status: res.status, body: text });
    } catch (err) {
      setProbeResult({
        status: 0,
        body: err instanceof Error ? err.message : 'Request failed',
      });
    } finally {
      setProbing(false);
    }
  };

  return (
    <div className="space-y-6">
      <SectionHeader
        kicker="Scholar Record"
        title="Profile & Privacy"
        description="Manage your minimal academic profile and review stored consent details."
      />

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <Card className="lg:col-span-7 p-6">
          <form onSubmit={(e) => void handleSave(e)} className="space-y-4">
            <h2 className="text-xl text-[var(--ink)]">Academic Identity</h2>
            <Input label="Email address" value={profile?.email ?? ''} disabled />
            <Input
              label="Full name"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              required
            />
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <Input
                label="Registration number (optional)"
                value={regNumber}
                onChange={(e) => setRegNumber(e.target.value)}
              />
              <Input
                label="Year of study (optional)"
                value={yearOfStudy}
                onChange={(e) => setYearOfStudy(e.target.value)}
              />
            </div>
            <div className="pt-2">
              <Button type="submit" loading={saving}>
                Save changes
              </Button>
            </div>
          </form>
        </Card>

        <div className="lg:col-span-5 space-y-6">
          <Card className="p-6 space-y-3">
            <h2 className="text-xl text-[var(--ink)]">Account & Consent</h2>
            <dl className="space-y-2 text-sm">
              <div className="flex justify-between py-1 border-b border-[var(--border)]">
                <dt className="text-[var(--ink-muted)]">Role</dt>
                <dd className="font-medium capitalize text-[var(--ink)]">{profile?.role}</dd>
              </div>
              <div className="flex justify-between py-1 border-b border-[var(--border)]">
                <dt className="text-[var(--ink-muted)]">Email verification</dt>
                <dd className="font-medium text-[var(--forest)]">
                  {firebaseUser?.emailVerified ? 'Verified' : 'Pending'}
                </dd>
              </div>
              <div className="flex justify-between py-1 border-b border-[var(--border)]">
                <dt className="text-[var(--ink-muted)]">Privacy policy version</dt>
                <dd className="font-mono-num text-[var(--ink)]">{profile?.consent?.policyVersion ?? '—'}</dd>
              </div>
            </dl>
            <p className="text-xs text-[var(--ink-muted)] leading-relaxed">
              Designed to support the Kenya Data Protection Act, 2019 through data minimisation (name, email, and
              optional registration number/year only) and cross-border processing notice for Google Cloud / Firebase.
            </p>
          </Card>

          <Card className="p-6 space-y-3">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-[var(--gold)]" strokeWidth={1.5} />
              <h2 className="text-lg text-[var(--ink)]">Role Guard Verification</h2>
            </div>
            <p className="text-xs text-[var(--ink-muted)]">
              Calls <code className="font-mono-num">GET /api/admin/status</code> with your current Firebase ID token.
              Students receive HTTP <span className="font-mono-num">403</span>; staff receive{' '}
              <span className="font-mono-num">200</span>.
            </p>
            <Button size="sm" variant="secondary" loading={probing} onClick={() => void runAdminRouteCheck()}>
              Test /api/admin/status
            </Button>
            {probeResult && (
              <pre className="p-3 rounded-[6px] bg-[var(--bg-paper)] border border-[var(--border)] text-xs font-mono-num overflow-x-auto text-[var(--ink)]">
                HTTP {probeResult.status}
                {'\n'}
                {probeResult.body}
              </pre>
            )}
          </Card>
        </div>
      </div>
    </div>
  );
}
