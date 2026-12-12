import React from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MotionConfig } from 'motion/react';
import { ErrorBoundary } from '@/components/ui/ErrorBoundary';
import { ToastProvider } from '@/components/ui/Toast';
import { AuthProvider, useAuth } from '@/contexts/AuthContext';
import { AppShell } from '@/components/layout/AppShell';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { AuthPage } from '@/pages/AuthPage';
import { VerifyEmailPage } from '@/pages/VerifyEmailPage';
import { DashboardPage } from '@/pages/admin/DashboardPage';
import { CoursesPage } from '@/pages/admin/CoursesPage';
import { ImagesPage } from '@/pages/admin/ImagesPage';
import { ImportsPage } from '@/pages/admin/ImportsPage';
import { VerificationWorkspace } from '@/pages/admin/VerificationWorkspace';
import { QuestionsPage } from '@/pages/admin/QuestionsPage';
import { AssessmentsPage } from '@/pages/admin/AssessmentsPage';
import { AnalyticsPage } from '@/pages/admin/AnalyticsPage';
import { DisputesPage } from '@/pages/admin/DisputesPage';
import { UsersPage } from '@/pages/admin/UsersPage';
import { AuditPage } from '@/pages/admin/AuditPage';
import { StudentCoursesPage } from '@/pages/student/StudentCoursesPage';
import { StudentCourseDetailPage } from '@/pages/student/StudentCourseDetailPage';
import { StudentRevisionPage } from '@/pages/student/StudentRevisionPage';
import { StudentProgressPage } from '@/pages/student/StudentProgressPage';
import { StudentExamPage } from '@/pages/student/StudentExamPage';
import { StudentResultsPage } from '@/pages/student/StudentResultsPage';
import { StudentProfilePage } from '@/pages/student/StudentProfilePage';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
});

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
    return <VerifyEmailPage />;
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

  const isStaff = profile.role === 'superadmin' || profile.role === 'admin' || profile.role === 'reviewer';
  const defaultHome = isStaff ? '/admin/dashboard' : '/student/courses';

  return (
    <AppShell>
      <Routes>
        <Route path="/admin/dashboard" element={isStaff ? <DashboardPage /> : <Navigate to="/student/courses" replace />} />
        <Route path="/admin/courses" element={isStaff ? <CoursesPage /> : <Navigate to="/student/courses" replace />} />
        <Route path="/admin/images" element={isStaff ? <ImagesPage /> : <Navigate to="/student/courses" replace />} />
        <Route path="/admin/imports" element={isStaff ? <ImportsPage /> : <Navigate to="/student/courses" replace />} />
        <Route path="/admin/verify" element={isStaff ? <VerificationWorkspace /> : <Navigate to="/student/courses" replace />} />
        <Route path="/admin/imports/:importId/verify" element={isStaff ? <VerificationWorkspace /> : <Navigate to="/student/courses" replace />} />
        <Route path="/admin/questions" element={isStaff ? <QuestionsPage /> : <Navigate to="/student/courses" replace />} />
        <Route path="/admin/assessments" element={isStaff ? <AssessmentsPage /> : <Navigate to="/student/courses" replace />} />
        <Route path="/admin/analytics" element={isStaff ? <AnalyticsPage /> : <Navigate to="/student/courses" replace />} />
        <Route path="/admin/disputes" element={isStaff ? <DisputesPage /> : <Navigate to="/student/courses" replace />} />
        <Route path="/admin/users" element={isStaff ? <UsersPage /> : <Navigate to="/student/courses" replace />} />
        <Route path="/admin/audit" element={isStaff ? <AuditPage /> : <Navigate to="/student/courses" replace />} />

        <Route path="/student/courses" element={<StudentCoursesPage />} />
        <Route path="/student/courses/:courseId" element={<StudentCourseDetailPage />} />
        <Route path="/student/courses/:courseId/revision" element={<StudentRevisionPage />} />
        <Route path="/student/progress" element={<StudentProgressPage />} />
        <Route path="/student/exams/:attemptId" element={<StudentExamPage />} />
        <Route path="/student/results/:attemptId" element={<StudentResultsPage />} />
        <Route path="/student/profile" element={<StudentProfilePage />} />

        <Route path="/" element={<Navigate to={defaultHome} replace />} />
        <Route path="*" element={<Navigate to={defaultHome} replace />} />
      </Routes>
    </AppShell>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <MotionConfig reducedMotion="user">
        <QueryClientProvider client={queryClient}>
          <ToastProvider>
            <AuthProvider>
              <BrowserRouter>
                <AppRoutes />
              </BrowserRouter>
            </AuthProvider>
          </ToastProvider>
        </QueryClientProvider>
      </MotionConfig>
    </ErrorBoundary>
  );
}
