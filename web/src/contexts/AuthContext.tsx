import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import {
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  reload,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
  type User,
} from 'firebase/auth';
import { auth, googleProvider } from '@/lib/firebase';
import type { UserProfile } from '@shared/types';

interface AuthContextValue {
  firebaseUser: User | null;
  profile: UserProfile | null;
  profileError: string | null;
  authReady: boolean;
  loadingProfile: boolean;
  signInEmail: (email: string, password: string) => Promise<void>;
  registerEmail: (params: {
    email: string;
    password: string;
    displayName: string;
    regNumber?: string;
    yearOfStudy?: string;
  }) => Promise<void>;
  signInGoogle: () => Promise<void>;
  resetPassword: (email: string) => Promise<void>;
  resendVerification: () => Promise<void>;
  refreshSession: () => Promise<void>;
  retryProfileSync: () => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [loadingProfile, setLoadingProfile] = useState(false);
  const pendingExtraRef = useRef<{ displayName?: string; regNumber?: string; yearOfStudy?: string } | null>(null);

  const syncProfile = useCallback(
    async (user: User, extra?: { displayName?: string; regNumber?: string; yearOfStudy?: string }) => {
      const mergedExtra = extra ?? pendingExtraRef.current ?? undefined;
      pendingExtraRef.current = null;
      setLoadingProfile(true);
      setProfileError(null);
      try {
        const { bootstrapUserProfile } = await import('@/lib/dataService');
        const p = await bootstrapUserProfile({
          uid: user.uid,
          email: user.email ?? '',
          displayName:
            mergedExtra?.displayName ?? user.displayName ?? user.email?.split('@')[0] ?? 'Scholar',
          emailVerified: user.emailVerified,
          regNumber: mergedExtra?.regNumber,
          yearOfStudy: mergedExtra?.yearOfStudy,
        });
        setProfile(p);
      } catch (err) {
        setProfileError(err instanceof Error ? err.message : 'Unable to load scholar profile.');
        throw err;
      } finally {
        setLoadingProfile(false);
      }
    },
    []
  );

  const connectionCheckedRef = useRef(false);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (user) => {
      setFirebaseUser(user);
      if (user) {
        if (!connectionCheckedRef.current) {
          connectionCheckedRef.current = true;
          void import('@/lib/firestoreDb').then(({ testConnection }) => testConnection());
        }
        try {
          await syncProfile(user);
        } catch (err) {
          console.error('Profile sync failed:', err);
        }
      } else {
        setProfile(null);
        setProfileError(null);
      }
      setAuthReady(true);
    });
    return unsub;
  }, [syncProfile]);

  const signInEmail = useCallback(async (email: string, password: string) => {
    const cred = await signInWithEmailAndPassword(auth, email.trim(), password);
    await syncProfile(cred.user);
  }, [syncProfile]);

  const registerEmail = useCallback(
    async (params: {
      email: string;
      password: string;
      displayName: string;
      regNumber?: string;
      yearOfStudy?: string;
    }) => {
      const regExtra = {
        displayName: params.displayName.trim(),
        regNumber: params.regNumber,
        yearOfStudy: params.yearOfStudy,
      };
      pendingExtraRef.current = regExtra;
      try {
        const cred = await createUserWithEmailAndPassword(auth, params.email.trim(), params.password);
        await updateProfile(cred.user, { displayName: params.displayName.trim() });
        await sendEmailVerification(cred.user);
        await syncProfile(cred.user, regExtra);
      } catch (err) {
        pendingExtraRef.current = null;
        throw err;
      }
    },
    [syncProfile]
  );

  const signInGoogle = useCallback(async () => {
    const cred = await signInWithPopup(auth, googleProvider);
    await syncProfile(cred.user);
  }, [syncProfile]);

  const resetPassword = useCallback(async (email: string) => {
    await sendPasswordResetEmail(auth, email.trim());
  }, []);

  const resendVerification = useCallback(async () => {
    if (!auth.currentUser) throw new Error('Not signed in');
    await sendEmailVerification(auth.currentUser);
  }, []);

  const refreshSession = useCallback(async () => {
    if (!auth.currentUser) return;
    await reload(auth.currentUser);
    await auth.currentUser.getIdToken(true);
    setFirebaseUser(auth.currentUser);
    await syncProfile(auth.currentUser);
  }, [syncProfile]);

  const retryProfileSync = useCallback(async () => {
    if (!auth.currentUser) return;
    await syncProfile(auth.currentUser);
  }, [syncProfile]);

  const logout = useCallback(async () => {
    await signOut(auth);
    setProfile(null);
    setProfileError(null);
  }, []);

  return (
    <AuthContext.Provider
      value={{
        firebaseUser,
        profile,
        profileError,
        authReady,
        loadingProfile,
        signInEmail,
        registerEmail,
        signInGoogle,
        resetPassword,
        resendVerification,
        refreshSession,
        retryProfileSync,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
