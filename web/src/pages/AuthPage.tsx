import React, { useMemo, useState } from 'react';
import { motion } from 'motion/react';
import { Eye, EyeOff, ShieldCheck } from 'lucide-react';
import { AnatomicalHero } from '@/components/auth/AnatomicalHero';
import { Button } from '@/components/ui/Button';
import { FloatingInput } from '@/components/ui/Input';
import { ThemeToggle } from '@/components/ui/ThemeToggle';
import { PWAInstallButton } from '@/components/ui/PWAInstallButton';
import { OfflineIndicator } from '@/components/ui/OfflineIndicator';
import { useAuth } from '@/contexts/AuthContext';
import { useToast } from '@/components/ui/Toast';
import { POLICY_VERSION } from '@shared/types';

type AuthTab = 'signin' | 'register' | 'reset';

function getPasswordStrength(password: string): { score: number; label: string; color: string } {
  let score = 0;
  if (password.length >= 8) score++;
  if (/[A-Z]/.test(password) && /[a-z]/.test(password)) score++;
  if (/[0-9]/.test(password)) score++;
  if (/[^A-Za-z0-9]/.test(password)) score++;

  if (score <= 1) return { score: 1, label: 'Weak', color: 'bg-[var(--crimson)]' };
  if (score === 2) return { score: 2, label: 'Fair', color: 'bg-[var(--amber)]' };
  if (score === 3) return { score: 3, label: 'Good', color: 'bg-[var(--gold)]' };
  return { score: 4, label: 'Strong', color: 'bg-[var(--forest)]' };
}

export function AuthPage() {
  const { signInEmail, registerEmail, signInGoogle, resetPassword } = useAuth();
  const { pushToast } = useToast();

  const [tab, setTab] = useState<AuthTab>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [regNumber, setRegNumber] = useState('');
  const [yearOfStudy, setYearOfStudy] = useState('');
  const [consentChecked, setConsentChecked] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [shakeKey, setShakeKey] = useState(0);
  const [curtainWipe, setCurtainWipe] = useState(false);

  const strength = useMemo(() => getPasswordStrength(password), [password]);

  const triggerError = (msg: string) => {
    setErrorMsg(msg);
    setShakeKey((k) => k + 1);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');

    if (!email.trim()) {
      triggerError('Please enter your email address.');
      return;
    }

    setSubmitting(true);
    try {
      if (tab === 'signin') {
        if (!password) {
          triggerError('Please enter your password.');
          return;
        }
        await signInEmail(email, password);
        setCurtainWipe(true);
      } else if (tab === 'register') {
        if (!displayName.trim()) {
          triggerError('Please enter your full name.');
          return;
        }
        if (password.length < 8) {
          triggerError('Password must be at least 8 characters.');
          return;
        }
        if (!consentChecked) {
          triggerError('You must accept the privacy notice and data processing terms to register.');
          return;
        }
        await registerEmail({
          email,
          password,
          displayName,
          regNumber: regNumber.trim() || undefined,
          yearOfStudy: yearOfStudy.trim() || undefined,
        });
        pushToast('Account created. Check your inbox to verify your email.', 'success');
      } else {
        await resetPassword(email);
        pushToast('Password reset link sent if an account exists for that email.', 'success');
        setTab('signin');
      }
    } catch (err) {
      setCurtainWipe(false);
      const raw = err instanceof Error ? err.message : 'Authentication failed.';
      if (raw.includes('auth/invalid-credential') || raw.includes('auth/wrong-password')) {
        triggerError('Invalid email or password.');
      } else if (raw.includes('auth/email-already-in-use')) {
        triggerError('An account with this email already exists.');
      } else if (raw.includes('auth/operation-not-allowed')) {
        triggerError(
          'Email/Password sign-in is not yet enabled in Firebase Console (Authentication → Sign-in method).'
        );
      } else {
        triggerError(raw);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleGoogle = async () => {
    setErrorMsg('');
    setSubmitting(true);
    try {
      await signInGoogle();
      setCurtainWipe(true);
    } catch (err) {
      setCurtainWipe(false);
      triggerError(err instanceof Error ? err.message : 'Google sign-in failed.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen grid grid-cols-1 lg:grid-cols-12 relative">
      {/* Curtain transition on sign-in */}
      {curtainWipe && (
        <motion.div
          initial={{ scaleX: 0 }}
          animate={{ scaleX: 1 }}
          transition={{ duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
          style={{ transformOrigin: 'left center' }}
          className="fixed inset-0 z-50 bg-[#14284B] pointer-events-none"
        />
      )}

      <div className="lg:col-span-7">
        <AnatomicalHero />
      </div>

      <main className="lg:col-span-5 flex flex-col justify-center items-center p-6 sm:p-10 bg-[var(--bg-paper)] relative">
        <div className="absolute top-0 left-0 right-0">
          <OfflineIndicator />
        </div>
        <div className="absolute top-4 right-4 flex items-center gap-2">
          <PWAInstallButton />
          <ThemeToggle />
        </div>

        <motion.div
          key={shakeKey}
          animate={shakeKey > 0 ? { x: [0, -7, 7, -4, 4, 0] } : undefined}
          transition={{ duration: 0.35 }}
          className="w-full max-w-md bg-[var(--bg-surface)] border border-[var(--border)] rounded-[6px] shadow-[0_6px_28px_rgba(20,40,75,0.07)] overflow-hidden"
        >
          <div className="h-[2px] w-full bg-[var(--gold)]" />
          <div className="p-6 sm:p-8 space-y-6">
            <div className="space-y-1">
              <p className="small-caps-label">Academic Portal</p>
              <h1 className="text-2xl sm:text-3xl text-[var(--ink)]">
                {tab === 'signin'
                  ? 'Welcome back'
                  : tab === 'register'
                  ? 'Create scholar account'
                  : 'Reset password'}
              </h1>
            </div>

            {/* Animated Underline Tabs */}
            <div className="flex border-b border-[var(--border)] gap-6" role="tablist">
              {(
                [
                  { id: 'signin', label: 'Sign in' },
                  { id: 'register', label: 'Create account' },
                  { id: 'reset', label: 'Reset password' },
                ] as const
              ).map((item) => {
                const active = tab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => {
                      setTab(item.id);
                      setErrorMsg('');
                    }}
                    className={`relative pb-2.5 text-sm font-medium whitespace-nowrap transition-colors ${
                      active ? 'text-[var(--ink)]' : 'text-[var(--ink-muted)] hover:text-[var(--ink)]'
                    }`}
                  >
                    {item.label}
                    {active && (
                      <motion.div
                        layoutId="auth-tab-underline"
                        transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
                        className="absolute bottom-0 left-0 right-0 h-[2px] bg-[var(--gold)]"
                      />
                    )}
                  </button>
                );
              })}
            </div>

            {errorMsg && (
              <div
                role="alert"
                className="p-3 rounded-[6px] border border-[var(--crimson)]/40 bg-[var(--crimson)]/8 text-sm text-[var(--crimson)]"
              >
                {errorMsg}
              </div>
            )}

            <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
              {tab === 'register' && (
                <motion.div
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.2, delay: 0.04 }}
                >
                  <FloatingInput
                    label="Full name"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    autoComplete="name"
                    required
                  />
                </motion.div>
              )}

              <motion.div
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.2, delay: 0.08 }}
              >
                <FloatingInput
                  label="Email address"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  autoComplete="email"
                  required
                />
              </motion.div>

              {tab !== 'reset' && (
                <motion.div
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.2, delay: 0.14 }}
                  className="space-y-2"
                >
                  <FloatingInput
                    label="Password"
                    type={showPassword ? 'text' : 'password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    autoComplete={tab === 'register' ? 'new-password' : 'current-password'}
                    required
                    rightSlot={
                      <button
                        type="button"
                        onClick={() => setShowPassword((s) => !s)}
                        aria-label={showPassword ? 'Hide password' : 'Show password'}
                        className="h-8 w-8 inline-flex items-center justify-center text-[var(--ink-muted)] hover:text-[var(--ink)]"
                      >
                        {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    }
                  />
                  {tab === 'register' && password.length > 0 && (
                    <div className="space-y-1">
                      <div className="grid grid-cols-4 gap-1.5 h-1.5">
                        {[1, 2, 3, 4].map((level) => (
                          <div
                            key={level}
                            className={`rounded-sm ${
                              strength.score >= level ? strength.color : 'bg-[var(--border)]'
                            }`}
                          />
                        ))}
                      </div>
                      <p className="text-xs text-[var(--ink-muted)]">
                        Password strength: <span className="font-medium text-[var(--ink)]">{strength.label}</span>
                      </p>
                    </div>
                  )}
                </motion.div>
              )}

              {tab === 'register' && (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <FloatingInput
                      label="Reg. number (optional)"
                      value={regNumber}
                      onChange={(e) => setRegNumber(e.target.value)}
                    />
                    <FloatingInput
                      label="Year of study (optional)"
                      value={yearOfStudy}
                      onChange={(e) => setYearOfStudy(e.target.value)}
                    />
                  </div>

                  <label className="flex items-start gap-2.5 text-xs text-[var(--ink-muted)] leading-relaxed cursor-pointer pt-1">
                    <input
                      type="checkbox"
                      checked={consentChecked}
                      onChange={(e) => setConsentChecked(e.target.checked)}
                      className="mt-0.5 h-4 w-4 accent-[var(--navy)] rounded"
                    />
                    <span>
                      I acknowledge the Privacy Notice (Policy {POLICY_VERSION}, designed to support the Kenya Data
                      Protection Act, 2019), including cross-border processing on Google Cloud / Firebase, and consent
                      to storing my name, email, and optional academic identifiers for coursework and examinations.
                    </span>
                  </label>
                </>
              )}

              <Button type="submit" className="w-full" loading={submitting}>
                {tab === 'signin'
                  ? 'Sign in'
                  : tab === 'register'
                  ? 'Create account'
                  : 'Send reset link'}
              </Button>
            </form>

            {tab !== 'reset' && (
              <>
                <div className="flex items-center gap-3 text-xs text-[var(--ink-muted)]">
                  <div className="h-[1px] flex-1 bg-[var(--border)]" />
                  <span>or</span>
                  <div className="h-[1px] flex-1 bg-[var(--border)]" />
                </div>

                <Button
                  type="button"
                  variant="secondary"
                  className="w-full"
                  disabled={submitting}
                  onClick={() => void handleGoogle()}
                >
                  Continue with Google
                </Button>
              </>
            )}

            <p className="flex items-center gap-1.5 text-[11px] text-[var(--ink-muted)] pt-1">
              <ShieldCheck className="w-3.5 h-3.5 text-[var(--gold)] shrink-0" />
              <span>Enrolled academic access only. All examination records are audited.</span>
            </p>
          </div>
        </motion.div>
      </main>
    </div>
  );
}
