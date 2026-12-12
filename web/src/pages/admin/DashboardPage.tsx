import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowUpRight,
  BarChart3,
  BookOpen,
  CheckSquare,
  ClipboardList,
  Database,
  FileQuestion,
  FileUp,
  Flag,
  FolderTree,
  Image as ImageIcon,
  ShieldAlert,
  Users,
} from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { getAdminDashboardSummary, listStaffDisputes } from '@/lib/dataService';
import { seedDemoAnatomySpotBank } from '@/lib/demoSeed';
import { Button } from '@/components/ui/Button';
import { Card, SectionHeader } from '@/components/ui/Card';
import { useToast } from '@/components/ui/Toast';

function formatWhen(ts: unknown): string {
  if (!ts) return '—';
  if (
    typeof ts === 'object' &&
    ts !== null &&
    'toDate' in ts &&
    typeof (ts as { toDate: () => Date }).toDate === 'function'
  ) {
    return (ts as { toDate: () => Date }).toDate().toLocaleString();
  }
  return String(ts);
}

export function DashboardPage() {
  const { profile } = useAuth();
  const { pushToast } = useToast();
  const qc = useQueryClient();
  const isAdmin = profile?.role === 'superadmin' || profile?.role === 'admin';
  const [seedingDetail, setSeedingDetail] = useState<string | null>(null);

  const summaryQuery = useQuery({
    queryKey: ['admin-dashboard-summary'],
    queryFn: getAdminDashboardSummary,
  });

  const disputesQuery = useQuery({
    queryKey: ['staff-disputes', 'all'],
    queryFn: () => listStaffDisputes(),
  });

  const openDisputesCount = useMemo(
    () =>
      (disputesQuery.data ?? []).filter(
        (d) => d.status === 'open' || d.status === 'under_review'
      ).length,
    [disputesQuery.data]
  );

  const summary = summaryQuery.data;

  const stats = useMemo(() => {
    const courses = summary?.courses ?? [];
    const questions = summary?.questions ?? [];
    const images = summary?.images ?? [];
    const imports = summary?.imports ?? [];
    const assessments = summary?.assessments ?? [];

    const activeCourses = courses.filter((c) => c.status === 'active');
    const pendingRightsCourses = activeCourses.filter((c) => !c.rightsConfirmed);

    const byStatus = {
      draft: questions.filter((q) => q.status === 'draft').length,
      awaiting_verification: questions.filter((q) => q.status === 'awaiting_verification').length,
      approved: questions.filter((q) => q.status === 'approved').length,
      published: questions.filter((q) => q.status === 'published').length,
      archived: questions.filter((q) => q.status === 'archived').length,
    };

    const unverifiedImages = images.filter(
      (i) => i.status === 'active' && i.rights.permissionStatus !== 'granted'
    );
    const pendingClarifications = imports.reduce((acc, b) => acc + (b.clarificationCount ?? 0), 0);
    const activeImports = imports.filter((b) => b.status === 'ready_for_review').length;
    const publishedAssessments = assessments.filter((a) => a.status === 'published').length;
    const draftAssessments = assessments.filter((a) => a.status === 'draft').length;

    return {
      activeCourses,
      pendingRightsCourses,
      byStatus,
      totalQuestions: questions.length,
      totalImages: images.filter((i) => i.status === 'active').length,
      unverifiedImages,
      pendingClarifications,
      activeImports,
      publishedAssessments,
      draftAssessments,
      totalAssessments: assessments.length,
      cohortsCount: summary?.cohorts.filter((c) => c.status === 'active').length ?? 0,
    };
  }, [summary]);

  const seedMutation = useMutation({
    mutationFn: async () => {
      if (!profile) throw new Error('Not signed in');
      return seedDemoAnatomySpotBank(profile);
    },
    onSuccess: async (res) => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['admin-dashboard-summary'] }),
        qc.invalidateQueries({ queryKey: ['courses'] }),
        qc.invalidateQueries({ queryKey: ['questions'] }),
        qc.invalidateQueries({ queryKey: ['images'] }),
        qc.invalidateQueries({ queryKey: ['assessments'] }),
        qc.invalidateQueries({ queryKey: ['cohorts'] }),
      ]);
      if (res.alreadySeeded) {
        setSeedingDetail(
          `${res.courseName} already contains ${res.questionCount} questions.`
        );
        pushToast('Demo ANAT 201 bank is already populated.', 'info');
      } else {
        setSeedingDetail(
          `Seeded ${res.courseName} with ${res.imageCount} anatomical plates, ${res.questionCount} approved 2-part spot questions, cohort, and draft Standard 30-Question Spot Test.`
        );
        pushToast('Demo 30-question anatomy bank seeded successfully.', 'success');
      }
    },
    onError: (err) => {
      pushToast(err instanceof Error ? err.message : 'Demo seeding failed.', 'error');
    },
  });

  return (
    <div className="space-y-6">
      <SectionHeader
        kicker="Academic Command"
        title="Administration Overview"
        description="Curriculum readiness, question bank verification pipeline, image rights governance, and scheduled spot-test assessments."
        action={
          isAdmin && (
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="secondary"
                loading={seedMutation.isPending}
                onClick={() => void seedMutation.mutateAsync()}
              >
                <Database className="w-4 h-4" />
                Seed Demo Anatomy Bank (30 Qs)
              </Button>
              <Link to="/admin/assessments">
                <Button>
                  <ClipboardList className="w-4 h-4" />
                  Manage Assessments
                </Button>
              </Link>
            </div>
          )
        }
      />

      {seedingDetail && (
        <Card className="p-4 border-[var(--gold)] bg-[var(--bg-surface)] flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-[var(--ink)]">{seedingDetail}</p>
          <Link
            to="/admin/assessments"
            className="text-sm font-medium text-[var(--navy)] dark:text-[var(--gold)] inline-flex items-center gap-1 hover:underline"
          >
            Open Assessments to publish
            <ArrowUpRight className="w-4 h-4" />
          </Link>
        </Card>
      )}

      {/* Primary KPI Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <Card className="p-4 space-y-1.5">
          <div className="flex items-center justify-between text-xs text-[var(--ink-muted)]">
            <span>Active Courses</span>
            <BookOpen className="w-4 h-4" strokeWidth={1.5} />
          </div>
          <p className="font-display text-3xl text-[var(--ink)] tabular-nums">
            {summaryQuery.isLoading ? '—' : stats.activeCourses.length}
          </p>
          <p className="text-xs text-[var(--ink-muted)] tabular-nums">
            {stats.cohortsCount} active cohort(s)
          </p>
        </Card>

        <Card className="p-4 space-y-1.5">
          <div className="flex items-center justify-between text-xs text-[var(--ink-muted)]">
            <span>Question Bank</span>
            <FileQuestion className="w-4 h-4" strokeWidth={1.5} />
          </div>
          <p className="font-display text-3xl text-[var(--ink)] tabular-nums">
            {summaryQuery.isLoading ? '—' : stats.totalQuestions}
          </p>
          <p className="text-xs text-[var(--ink-muted)] tabular-nums">
            {stats.byStatus.approved} approved · {stats.byStatus.published} published
          </p>
        </Card>

        <Card className="p-4 space-y-1.5">
          <div className="flex items-center justify-between text-xs text-[var(--ink-muted)]">
            <span>Verification Queue</span>
            <CheckSquare className="w-4 h-4" strokeWidth={1.5} />
          </div>
          <p className="font-display text-3xl text-[var(--ink)] tabular-nums">
            {summaryQuery.isLoading
              ? '—'
              : stats.byStatus.awaiting_verification + stats.pendingClarifications}
          </p>
          <p className="text-xs text-[var(--ink-muted)] tabular-nums">
            {stats.activeImports} batch(es) ready · {stats.pendingClarifications} clarifications
          </p>
        </Card>

        <Card className="p-4 space-y-1.5">
          <div className="flex items-center justify-between text-xs text-[var(--ink-muted)]">
            <span>Assessments</span>
            <ClipboardList className="w-4 h-4" strokeWidth={1.5} />
          </div>
          <p className="font-display text-3xl text-[var(--ink)] tabular-nums">
            {summaryQuery.isLoading ? '—' : stats.totalAssessments}
          </p>
          <p className="text-xs text-[var(--ink-muted)] tabular-nums">
            {stats.publishedAssessments} published · {stats.draftAssessments} draft
          </p>
        </Card>
      </div>

      {/* Compliance Alerts */}
      {(stats.pendingRightsCourses.length > 0 || stats.unverifiedImages.length > 0) && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {stats.pendingRightsCourses.length > 0 && (
            <Card className="p-4 border-[var(--amber)]/60 flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 text-[var(--amber)] shrink-0 mt-0.5" />
              <div className="space-y-1 min-w-0">
                <p className="text-sm font-semibold text-[var(--ink)]">
                  Course Content Rights Pending ({stats.pendingRightsCourses.length})
                </p>
                <p className="text-xs text-[var(--ink-muted)]">
                  {stats.pendingRightsCourses.map((c) => c.name).join(', ')} — confirm institutional rights before publishing questions or assessments.
                </p>
                <Link
                  to="/admin/courses"
                  className="inline-flex items-center gap-1 text-xs font-medium text-[var(--navy)] dark:text-[var(--gold)] hover:underline pt-1"
                >
                  Review in Courses &amp; Taxonomy
                  <ArrowUpRight className="w-3.5 h-3.5" />
                </Link>
              </div>
            </Card>
          )}

          {stats.unverifiedImages.length > 0 && (
            <Card className="p-4 border-[var(--amber)]/60 flex items-start gap-3">
              <ShieldAlert className="w-5 h-5 text-[var(--amber)] shrink-0 mt-0.5" />
              <div className="space-y-1 min-w-0">
                <p className="text-sm font-semibold text-[var(--ink)]">
                  Unverified Image Rights ({stats.unverifiedImages.length})
                </p>
                <p className="text-xs text-[var(--ink-muted)]">
                  Images imported or uploaded with Unknown/Restricted permission require rights clearance in Image Repository.
                </p>
                <Link
                  to="/admin/images"
                  className="inline-flex items-center gap-1 text-xs font-medium text-[var(--navy)] dark:text-[var(--gold)] hover:underline pt-1"
                >
                  Inspect Image Repository
                  <ArrowUpRight className="w-3.5 h-3.5" />
                </Link>
              </div>
            </Card>
          )}
        </div>
      )}

      {/* Middle Split: Question Lifecycle Breakdown & Quick Actions */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <Card className="lg:col-span-7 p-5 space-y-4">
          <div className="flex items-center justify-between border-b border-[var(--border)] pb-3">
            <div>
              <p className="small-caps-label">Content Pipeline</p>
              <h2 className="text-xl text-[var(--ink)]">Question Bank Lifecycle</h2>
            </div>
            <Link
              to="/admin/questions"
              className="text-xs font-medium text-[var(--navy)] dark:text-[var(--gold)] hover:underline inline-flex items-center gap-1"
            >
              Open Bank <ArrowUpRight className="w-3.5 h-3.5" />
            </Link>
          </div>

          <div className="divide-y divide-[var(--border)] text-sm">
            {[
              { label: 'Draft', count: stats.byStatus.draft, note: 'Being authored or edited' },
              { label: 'Awaiting Verification', count: stats.byStatus.awaiting_verification, note: 'Pending reviewer sign-off' },
              { label: 'Approved (Ready)', count: stats.byStatus.approved, note: 'Verified and eligible for assessments' },
              { label: 'Published (Live)', count: stats.byStatus.published, note: 'Available to enrolled students' },
              { label: 'Archived', count: stats.byStatus.archived, note: 'Retired from active exams' },
            ].map((row) => {
              const pct = stats.totalQuestions
                ? Math.round((row.count / stats.totalQuestions) * 100)
                : 0;
              return (
                <div key={row.label} className="py-2.5 flex items-center justify-between gap-4">
                  <div>
                    <p className="font-medium text-[var(--ink)]">{row.label}</p>
                    <p className="text-xs text-[var(--ink-muted)]">{row.note}</p>
                  </div>
                  <div className="flex items-center gap-3 shrink-0 tabular-nums">
                    <span className="text-xs text-[var(--ink-muted)]">{pct}%</span>
                    <span className="font-mono-num font-semibold text-base text-[var(--ink)] w-10 text-right">
                      {row.count}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </Card>

        <Card className="lg:col-span-5 p-5 space-y-4">
          <div className="border-b border-[var(--border)] pb-3">
            <p className="small-caps-label">Workflow Shortcuts</p>
            <h2 className="text-xl text-[var(--ink)]">Administrative Tools</h2>
          </div>

          <div className="grid grid-cols-1 gap-2">
            {[
              { to: '/admin/assessments', label: 'Configure & Publish Spot Tests', sub: 'Standard 30-question template, scheduling & preview', icon: ClipboardList },
              { to: '/admin/analytics', label: 'Analytics & Item Analysis', sub: 'Facility p, discrimination D, CSV & PDF cohort reports', icon: BarChart3 },
              { to: '/admin/disputes', label: 'Disputes & Rescoring Queue', sub: `${openDisputesCount} open student challenge(s) awaiting review`, icon: Flag },
              { to: '/admin/imports', label: 'Ingest Documents (PDF / DOCX / PPTX)', sub: 'AI extraction & per-page verification queue', icon: FileUp },
              { to: '/admin/images', label: 'Manage Specimen Images & Rights', sub: `${stats.totalImages} active image plates stored`, icon: ImageIcon },
              { to: '/admin/courses', label: 'Courses & Materialized Taxonomy', sub: 'Regions, systems, and confusable term lists', icon: FolderTree },
              { to: '/admin/users', label: 'Cohorts & Student Enrolment', sub: 'Bulk CSV/email enrolment and cohort assignment', icon: Users },
            ].map((item) => {
              const Icon = item.icon;
              return (
                <Link
                  key={item.to}
                  to={item.to}
                  className="flex items-center justify-between gap-3 p-3 rounded-[6px] border border-[var(--border)] hover:border-[var(--gold)] transition-colors"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <Icon className="w-4 h-4 text-[var(--navy)] dark:text-[var(--gold)] shrink-0" strokeWidth={1.5} />
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-[var(--ink)] truncate">{item.label}</p>
                      <p className="text-xs text-[var(--ink-muted)] truncate">{item.sub}</p>
                    </div>
                  </div>
                  <ArrowUpRight className="w-4 h-4 text-[var(--ink-muted)] shrink-0" />
                </Link>
              );
            })}
          </div>
        </Card>
      </div>

      {/* Assessments Snapshot & Audit Trail */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <Card className="lg:col-span-6 p-5 space-y-3">
          <div className="flex items-center justify-between border-b border-[var(--border)] pb-3">
            <div>
              <p className="small-caps-label">Spot Examinations</p>
              <h2 className="text-xl text-[var(--ink)]">Recent Assessments</h2>
            </div>
            <Link
              to="/admin/assessments"
              className="text-xs font-medium text-[var(--navy)] dark:text-[var(--gold)] hover:underline"
            >
              View all
            </Link>
          </div>
          {(summary?.assessments ?? []).length === 0 ? (
            <p className="text-sm text-[var(--ink-muted)] py-4">
              No assessments configured yet. Seed the demo bank or create one in Assessments.
            </p>
          ) : (
            <div className="divide-y divide-[var(--border)] text-sm">
              {(summary?.assessments ?? []).slice(0, 5).map((a) => (
                <div key={a.id} className="py-2.5 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-medium text-[var(--ink)] truncate">{a.title}</p>
                    <p className="text-xs text-[var(--ink-muted)] tabular-nums">
                      {a.questionCount} questions · {a.totalMarks} marks · {a.config.secondsPerQuestion}s/station
                    </p>
                  </div>
                  <span
                    className={`text-xs font-semibold capitalize shrink-0 ${
                      a.status === 'published'
                        ? 'text-[var(--forest)]'
                        : a.status === 'closed'
                        ? 'text-[var(--amber)]'
                        : 'text-[var(--ink-muted)]'
                    }`}
                  >
                    {a.status}
                  </span>
                </div>
              ))}
            </div>
          )}
        </Card>

        <Card className="lg:col-span-6 p-5 space-y-3">
          <div className="flex items-center justify-between border-b border-[var(--border)] pb-3">
            <div>
              <p className="small-caps-label">Governance</p>
              <h2 className="text-xl text-[var(--ink)]">Recent Audit Activity</h2>
            </div>
            <Link
              to="/admin/audit"
              className="text-xs font-medium text-[var(--navy)] dark:text-[var(--gold)] hover:underline"
            >
              Full log
            </Link>
          </div>
          {(summary?.recentLogs ?? []).length === 0 ? (
            <p className="text-sm text-[var(--ink-muted)] py-4">No audit entries recorded yet.</p>
          ) : (
            <div className="divide-y divide-[var(--border)] text-xs">
              {(summary?.recentLogs ?? []).slice(0, 6).map((log) => (
                <div key={log.id} className="py-2 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-mono-num text-[var(--ink)] truncate">{log.action}</p>
                    <p className="text-[var(--ink-muted)] truncate">
                      {log.actorEmail ?? log.actorUid} · {log.targetType}: {log.targetId}
                    </p>
                  </div>
                  <span className="font-mono-num text-[var(--ink-muted)] whitespace-nowrap shrink-0">
                    {formatWhen(log.at)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}
