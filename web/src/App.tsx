import React, { Suspense, lazy } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MotionConfig } from 'motion/react';
import { ErrorBoundary } from '@/components/ui/ErrorBoundary';
import { ToastProvider } from '@/components/ui/Toast';
import { AuthProvider, useAuth } from '@/contexts/AuthContext';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { AuthPage } from '@/pages/AuthPage';

const AppShell = lazy(() => import('@/components/layout/AppShell').then((m) => ({ default: m.AppShell })));
const VerifyEmailPage = lazy(() =>
  import('@/pages/VerifyEmailPage').then((m) => ({ default: m.VerifyEmailPage }))
);
const DashboardPage = lazy(() =>
  import('@/pages/admin/DashboardPage').then((m) => ({ default: m.DashboardPage }))
);
const CoursesPage = lazy(() =>
  import('@/pages/admin/CoursesPage').then((m) => ({ default: m.CoursesPage }))
);
const ImagesPage = lazy(() =>
  import('@/pages/admin/ImagesPage').then((m) => ({ default: m.ImagesPage }))
);
const ImportsPage = lazy(() =>
  import('@/pages/admin/ImportsPage').then((m) => ({ default: m.ImportsPage }))
);
const VerificationWorkspace = lazy(() =>
  import('@/pages/admin/VerificationWorkspace').then((m) => ({ default: m.VerificationWorkspace }))
);
const QuestionsPage = lazy(() =>
  import('@/pages/admin/QuestionsPage').then((m) => ({ default: m.QuestionsPage }))
);
const AssessmentsPage = lazy(() =>
  import('@/pages/admin/AssessmentsPage').then((m) => ({ default: m.AssessmentsPage }))
);
const AnalyticsPage = lazy(() =>
  import('@/pages/admin/AnalyticsPage').then((m) => ({ default: m.AnalyticsPage }))
);
const DisputesPage = lazy(() =>
  import('@/pages/admin/DisputesPage').then((m) => ({ default: m.DisputesPage }))
);
const UsersPage = lazy(() =>
  import('@/pages/admin/UsersPage').then((m) => ({ default: m.UsersPage }))
);
const AuditPage = lazy(() =>
  import('@/pages/admin/AuditPage').then((m) => ({ default: m.AuditPage }))
);
const StudentCoursesPage = lazy(() =>
  import('@/pages/student/StudentCoursesPage').then((m) => ({ default: m.StudentCoursesPage }))
);
const StudentCourseDetailPage = lazy(() =>
  import('@/pages/student/StudentCourseDetailPage').then((m) => ({ default: m.StudentCourseDetailPage }))
);
const StudentRevisionPage = lazy(() =>
  import('@/pages/student/StudentRevisionPage').then((m) => ({ default: m.StudentRevisionPage }))
);
const StudentProgressPage = lazy(() =>
  import('@/pages/student/StudentProgressPage').then((m) => ({ default: m.StudentProgressPage }))
);
const StudentExamPage = lazy(() =>
  import('@/pages/student/StudentExamPage').then((m) => ({ default: m.StudentExamPage }))
);
const StudentResultsPage = lazy(() =>
  import('@/pages/student/StudentResultsPage').then((m) => ({ default: m.StudentResultsPage }))
);
const StudentProfilePage = lazy(() =>
  import('@/pages/student/StudentProfilePage').then((m) => ({ default: m.StudentProfilePage }))
);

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

  const isStaff = profile.role === 'superadmin' || profile.role === 'admin' || profile.role === 'reviewer';
  const defaultHome = isStaff ? '/admin/dashboard' : '/student/courses';

  return (
    <Suspense fallback={<LoadingScreen message="Loading workspace module…" />}>
      <AppShell>
        <Suspense fallback={<LoadingScreen message="Loading view…" />}>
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
        </Suspense>
      </AppShell>
    </Suspense>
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
