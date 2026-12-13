import React, { Suspense, lazy } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AppShell } from '@/components/layout/AppShell';
import type { UserProfile } from '@shared/types';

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

function RouteFallback() {
  return (
    <div className="min-h-[50vh] flex items-center justify-center p-6">
      <div className="text-center space-y-3">
        <div
          aria-hidden="true"
          className="mx-auto h-7 w-7 rounded-full border-2 border-[var(--border)] border-t-[var(--gold)] animate-spin"
        />
        <p className="text-sm text-[var(--ink-muted)]">Loading view…</p>
      </div>
    </div>
  );
}

export function AuthenticatedApp({ profile }: { profile: UserProfile }) {
  const isStaff = profile.role === 'superadmin' || profile.role === 'admin' || profile.role === 'reviewer';
  const defaultHome = isStaff ? '/admin/dashboard' : '/student/courses';

  return (
    <QueryClientProvider client={queryClient}>
      <AppShell>
        <Suspense fallback={<RouteFallback />}>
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
    </QueryClientProvider>
  );
}
