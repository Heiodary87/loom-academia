import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  Database,
  Download,
  FileSpreadsheet,
  FileText,
  Flag,
  RefreshCw,
  Users,
} from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import {
  downloadAnalyticsCsv,
  downloadAnalyticsPdf,
  fetchAdminCourseAnalytics,
  listCourses,
  recomputeCourseAnalyticsApi,
  seedAnalyticsDemoApi,
} from '@/lib/dataService';
import { Button } from '@/components/ui/Button';
import { Card, SectionHeader } from '@/components/ui/Card';
import { EmptyState } from '@/components/ui/EmptyState';
import { Input } from '@/components/ui/Input';
import { useToast } from '@/components/ui/Toast';
import type { ItemFlag } from '@shared/types';

const FLAG_LABELS: Record<ItemFlag, string> = {
  too_hard: 'Too hard (p < 0.25)',
  too_easy: 'Too easy (p > 0.90)',
  low_discrimination: 'Low D (< 0.15)',
  negative_discrimination: 'Negative D (< 0)',
  high_timeout_rate: 'High timeout (> 25%)',
};

export function AnalyticsPage() {
  const { profile } = useAuth();
  const { pushToast } = useToast();
  const qc = useQueryClient();
  const isAdmin = profile?.role === 'superadmin' || profile?.role === 'admin';

  const [selectedCourseId, setSelectedCourseId] = useState('');
  const [searchTerm, setSearchTerm] = useState('');
  const [flaggedOnly, setFlaggedOnly] = useState(false);
  const [downloadingKey, setDownloadingKey] = useState<string | null>(null);

  const coursesQuery = useQuery({
    queryKey: ['courses'],
    queryFn: () => listCourses(false),
  });

  const courses = useMemo(() => coursesQuery.data ?? [], [coursesQuery.data]);

  useEffect(() => {
    if (!selectedCourseId && courses.length > 0) {
      setSelectedCourseId(courses[0]!.id);
    }
  }, [courses, selectedCourseId]);

  const analyticsQuery = useQuery({
    queryKey: ['admin-analytics', selectedCourseId],
    queryFn: () => fetchAdminCourseAnalytics(selectedCourseId),
    enabled: Boolean(selectedCourseId),
  });

  const recomputeMutation = useMutation({
    mutationFn: () => recomputeCourseAnalyticsApi(selectedCourseId),
    onSuccess: async (res) => {
      await qc.invalidateQueries({ queryKey: ['admin-analytics', selectedCourseId] });
      pushToast(
        res.parity.exactMatch
          ? 'Denormalised courseAnalytics snapshot recomputed and verified against raw attempts.'
          : `Recomputed with ${res.parity.diffs.length} difference(s).`,
        res.parity.exactMatch ? 'success' : 'info'
      );
    },
    onError: (err) => {
      pushToast(err instanceof Error ? err.message : 'Recompute failed.', 'error');
    },
  });

  const seedDemoMutation = useMutation({
    mutationFn: () => seedAnalyticsDemoApi(selectedCourseId),
    onSuccess: async (res) => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['admin-analytics', selectedCourseId] }),
        qc.invalidateQueries({ queryKey: ['staff-disputes'] }),
      ]);
      pushToast(
        `Seeded ${res.seededAttempts} student attempts & ${res.seededDisputes} sample disputes (${res.parity.exactMatch ? 'parity verified' : 'check parity'}).`,
        'success'
      );
    },
    onError: (err) => {
      pushToast(err instanceof Error ? err.message : 'Analytics demo seeding failed.', 'error');
    },
  });

  const handleDownload = async (kind: 'csv_attempts' | 'csv_items' | 'pdf') => {
    if (!selectedCourseId) return;
    setDownloadingKey(kind);
    try {
      if (kind === 'csv_attempts') await downloadAnalyticsCsv(selectedCourseId, 'attempts');
      else if (kind === 'csv_items') await downloadAnalyticsCsv(selectedCourseId, 'items');
      else await downloadAnalyticsPdf(selectedCourseId);
      pushToast('Report exported.', 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Export failed.', 'error');
    } finally {
      setDownloadingKey(null);
    }
  };

  const payload = analyticsQuery.data;
  const snapshot = payload?.snapshot;
  const parity = payload?.parity;

  const filteredItems = useMemo(() => {
    const rows = snapshot?.itemAnalysis ?? [];
    const needle = searchTerm.trim().toLowerCase();
    return rows.filter((row) => {
      if (flaggedOnly && row.flags.length === 0) return false;
      if (!needle) return true;
      return (
        row.questionId.toLowerCase().includes(needle) ||
        row.stemPreview.toLowerCase().includes(needle) ||
        row.topWrongAnswers.some((w) => w.answer.toLowerCase().includes(needle))
      );
    });
  }, [snapshot?.itemAnalysis, searchTerm, flaggedOnly]);

  const completedAttempts = useMemo(
    () =>
      (payload?.attempts ?? [])
        .filter((a) => a.status === 'submitted' || a.status === 'timed_out_submitted')
        .sort((a, b) => (b.finishedAtMs ?? b.updatedAtMs) - (a.finishedAtMs ?? a.updatedAtMs)),
    [payload?.attempts]
  );

  if (coursesQuery.isLoading) {
    return <Card className="p-6 text-sm text-[var(--ink-muted)]">Loading courses…</Card>;
  }

  if (courses.length === 0) {
    return (
      <EmptyState
        title="No Courses Found"
        description="Create or seed a course first before inspecting spot-test analytics."
        action={
          <Link to="/admin/dashboard">
            <Button variant="secondary">Return to Dashboard</Button>
          </Link>
        }
      />
    );
  }

  return (
    <div className="space-y-6">
      <SectionHeader
        kicker="Psychometrics & Cohort Reporting"
        title="Assessment Analytics"
        description="Item analysis (facility & discrimination), topic mastery, denormalised snapshot parity verification, and CSV/PDF reporting."
        action={
          <div className="flex flex-wrap items-center gap-2">
            {isAdmin && selectedCourseId && (
              <Button
                variant="secondary"
                size="sm"
                loading={seedDemoMutation.isPending}
                onClick={() => void seedDemoMutation.mutateAsync()}
              >
                <Database className="w-4 h-4" />
                Seed Demo Attempts
              </Button>
            )}
            <Button
              variant="secondary"
              size="sm"
              loading={recomputeMutation.isPending}
              disabled={!selectedCourseId}
              onClick={() => void recomputeMutation.mutateAsync()}
            >
              <RefreshCw className="w-4 h-4" />
              Recompute &amp; Verify
            </Button>
          </div>
        }
      />

      {/* Course Selector + Export Actions */}
      <Card className="p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <label htmlFor="analytics-course-select" className="text-xs font-medium text-[var(--ink-muted)]">
            Course:
          </label>
          <select
            id="analytics-course-select"
            value={selectedCourseId}
            onChange={(e) => setSelectedCourseId(e.target.value)}
            className="h-10 px-3 rounded-[6px] border border-[var(--border)] bg-[var(--bg-surface)] text-sm text-[var(--ink)] focus:outline-none focus:ring-2 focus:ring-[var(--gold)]"
          >
            {courses.map((c) => (
              <option key={c.id} value={c.id}>
                {c.code ? `${c.code} · ${c.name}` : c.name}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="secondary"
            size="sm"
            loading={downloadingKey === 'csv_attempts'}
            disabled={!selectedCourseId}
            onClick={() => void handleDownload('csv_attempts')}
          >
            <FileSpreadsheet className="w-4 h-4" />
            Attempts CSV
          </Button>
          <Button
            variant="secondary"
            size="sm"
            loading={downloadingKey === 'csv_items'}
            disabled={!selectedCourseId}
            onClick={() => void handleDownload('csv_items')}
          >
            <Download className="w-4 h-4" />
            Item Analysis CSV
          </Button>
          <Button
            size="sm"
            loading={downloadingKey === 'pdf'}
            disabled={!selectedCourseId}
            onClick={() => void handleDownload('pdf')}
          >
            <FileText className="w-4 h-4" />
            PDF Report
          </Button>
        </div>
      </Card>

      {/* Denormalised vs Raw Parity Status */}
      {parity && snapshot && (
        <Card
          className={`p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
            parity.exactMatch ? 'border-[var(--forest)]/50' : 'border-[var(--amber)]'
          }`}
        >
          <div className="flex items-start gap-3">
            {parity.exactMatch ? (
              <CheckCircle2 className="w-5 h-5 text-[var(--forest)] shrink-0 mt-0.5" />
            ) : (
              <AlertTriangle className="w-5 h-5 text-[var(--amber)] shrink-0 mt-0.5" />
            )}
            <div className="space-y-0.5 text-xs">
              <p className="text-sm font-semibold text-[var(--ink)]">
                {parity.exactMatch
                  ? 'Denormalised Aggregate Parity Verified (Exact Match)'
                  : parity.hasCachedSnapshot
                    ? `Aggregate Drift Detected (${parity.diffs.length} field(s))`
                    : 'Denormalised Snapshot Not Stored Yet'}
              </p>
              <p className="text-[var(--ink-muted)] font-mono-num">
                Raw attempts evaluated: {snapshot.totalAttempts} ({snapshot.completedAttempts}{' '}
                completed) ·{' '}
                {payload.cachedAtMs
                  ? `Cached snapshot at ${new Date(payload.cachedAtMs).toLocaleString()}`
                  : 'Click Recompute & Verify to persist courseAnalytics snapshot'}
              </p>
              {!parity.exactMatch && parity.diffs.length > 0 && (
                <p className="text-[var(--amber)] font-mono-num">
                  Diffs: {parity.diffs.join(' · ')}
                </p>
              )}
            </div>
          </div>

          {!parity.exactMatch && (
            <Button
              size="sm"
              variant="secondary"
              loading={recomputeMutation.isPending}
              onClick={() => void recomputeMutation.mutateAsync()}
            >
              Sync Snapshot
            </Button>
          )}
        </Card>
      )}

      {/* KPI Row */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <Card className="p-4 space-y-1">
          <div className="flex items-center justify-between text-xs text-[var(--ink-muted)]">
            <span>Completed Attempts</span>
            <Users className="w-4 h-4" strokeWidth={1.5} />
          </div>
          <p className="font-display text-3xl text-[var(--ink)] font-mono-num">
            {analyticsQuery.isLoading ? '—' : snapshot?.completedAttempts ?? 0}
          </p>
          <p className="text-xs text-[var(--ink-muted)] font-mono-num">
            {snapshot?.distinctStudents ?? 0} distinct students · {snapshot?.inProgressAttempts ?? 0} active
          </p>
        </Card>

        <Card className="p-4 space-y-1">
          <div className="flex items-center justify-between text-xs text-[var(--ink-muted)]">
            <span>Cohort Score</span>
            <BarChart3 className="w-4 h-4" strokeWidth={1.5} />
          </div>
          <p className="font-display text-3xl text-[var(--ink)] font-mono-num">
            {analyticsQuery.isLoading ? '—' : `${snapshot?.meanScorePct ?? 0}%`}
          </p>
          <p className="text-xs text-[var(--ink-muted)] font-mono-num">
            Median {snapshot?.medianScorePct ?? 0}% · Pass {snapshot?.passRatePct ?? 0}%
          </p>
        </Card>

        <Card className="p-4 space-y-1">
          <div className="flex items-center justify-between text-xs text-[var(--ink-muted)]">
            <span>Timing Integrity</span>
            <CheckCircle2 className="w-4 h-4" strokeWidth={1.5} />
          </div>
          <p className="font-display text-3xl text-[var(--ink)] font-mono-num">
            {analyticsQuery.isLoading ? '—' : `${snapshot?.onTimeRatePct ?? 0}%`}
          </p>
          <p className="text-xs text-[var(--ink-muted)] font-mono-num">
            Avg duration {snapshot?.meanDurationSeconds ?? 0}s
          </p>
        </Card>

        <Card className="p-4 space-y-1">
          <div className="flex items-center justify-between text-xs text-[var(--ink-muted)]">
            <span>Open Disputes</span>
            <Flag className="w-4 h-4" strokeWidth={1.5} />
          </div>
          <p className="font-display text-3xl text-[var(--ink)] font-mono-num">
            {analyticsQuery.isLoading ? '—' : snapshot?.openDisputesCount ?? 0}
          </p>
          <Link
            to="/admin/disputes"
            className="text-xs font-medium text-[var(--navy)] dark:text-[var(--gold)] hover:underline inline-block"
          >
            Open Dispute Queue
          </Link>
        </Card>
      </div>

      {/* Topic Accuracy Breakdown */}
      <Card className="p-5 space-y-4">
        <div className="border-b border-[var(--border)] pb-3">
          <p className="small-caps-label">Curriculum Coverage</p>
          <h2 className="text-xl text-[var(--ink)]">Topic Accuracy Breakdown</h2>
        </div>

        {!snapshot || snapshot.topicStats.length === 0 ? (
          <p className="text-sm text-[var(--ink-muted)]">
            No topic responses recorded yet. Complete an exam or click &ldquo;Seed Demo Attempts&rdquo; above.
          </p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {snapshot.topicStats.map((t) => (
              <div key={t.nodeId} className="space-y-1.5">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-medium text-[var(--ink)] truncate">{t.nodeName}</span>
                  <span className="font-mono-num text-[var(--ink-muted)] shrink-0">
                    {t.accuracyPct}% · {t.responsesCount} responses
                  </span>
                </div>
                <div className="h-2 rounded-[3px] bg-[var(--bg-subtle)] overflow-hidden">
                  <div
                    className={`h-full ${
                      t.accuracyPct >= 75
                        ? 'bg-[var(--forest)]'
                        : t.accuracyPct >= 50
                          ? 'bg-[var(--gold)]'
                          : 'bg-[var(--crimson)]'
                    }`}
                    style={{ width: `${Math.min(100, Math.max(2, t.accuracyPct))}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>

      {/* Item Analysis Table */}
      <Card className="p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[var(--border)] pb-3">
          <div>
            <p className="small-caps-label">Psychometric Evaluation</p>
            <h2 className="text-xl text-[var(--ink)]">
              Item Analysis ({filteredItems.length})
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Input
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Filter question or wrong term…"
              className="w-56 h-9 text-xs"
            />
            <button
              type="button"
              onClick={() => setFlaggedOnly((f) => !f)}
              className={`h-9 px-3 rounded-[6px] border text-xs font-medium transition-colors ${
                flaggedOnly
                  ? 'border-[var(--crimson)] text-[var(--crimson)] bg-[var(--bg-paper)]'
                  : 'border-[var(--border)] text-[var(--ink-muted)]'
              }`}
            >
              {flaggedOnly ? 'Showing Flagged Only' : 'Flagged Items Only'}
            </button>
          </div>
        </div>

        {filteredItems.length === 0 ? (
          <p className="text-sm text-[var(--ink-muted)]">No item analysis rows match this filter.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-[var(--border)] text-[var(--ink-muted)]">
                  <th className="py-2 pr-3 font-medium">Question</th>
                  <th className="py-2 px-2 font-medium text-right">N</th>
                  <th className="py-2 px-2 font-medium text-right">Facility (p)</th>
                  <th className="py-2 px-2 font-medium text-right">Discrim (D)</th>
                  <th className="py-2 px-2 font-medium text-right">On-Time</th>
                  <th className="py-2 px-2 font-medium text-right">Confusables</th>
                  <th className="py-2 px-2 font-medium">Flags</th>
                  <th className="py-2 pl-2 font-medium">Top Wrong Answers</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {filteredItems.map((row) => (
                  <tr key={row.questionId} className="align-top">
                    <td className="py-2.5 pr-3 max-w-xs">
                      <p className="font-medium text-[var(--ink)] line-clamp-2">
                        {row.stemPreview || row.questionId}
                      </p>
                      <p className="font-mono-num text-[11px] text-[var(--ink-muted)]">
                        {row.questionId}
                      </p>
                    </td>
                    <td className="py-2.5 px-2 text-right font-mono-num text-[var(--ink)]">
                      {row.attemptsCount}
                    </td>
                    <td className="py-2.5 px-2 text-right font-mono-num text-[var(--ink)]">
                      {row.facilityIndex.toFixed(2)}
                    </td>
                    <td
                      className={`py-2.5 px-2 text-right font-mono-num font-semibold ${
                        row.discriminationIndex === null
                          ? 'text-[var(--ink-muted)] font-normal'
                          : row.discriminationIndex < 0
                            ? 'text-[var(--crimson)]'
                            : row.discriminationIndex < 0.15
                              ? 'text-[var(--amber)]'
                              : 'text-[var(--forest)]'
                      }`}
                    >
                      {row.discriminationIndex === null ? '—' : row.discriminationIndex.toFixed(2)}
                    </td>
                    <td className="py-2.5 px-2 text-right font-mono-num text-[var(--ink)]">
                      {Math.round(row.onTimeRate * 100)}%
                      {row.timeoutCount > 0 && (
                        <span className="block text-[11px] text-[var(--crimson)]">
                          {row.timeoutCount} late
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 px-2 text-right font-mono-num text-[var(--ink)]">
                      {row.confusableRejectCount}
                    </td>
                    <td className="py-2.5 px-2">
                      {row.flags.length === 0 ? (
                        <span className="text-[var(--ink-muted)]">—</span>
                      ) : (
                        <span className="text-[var(--crimson)] font-medium">
                          {row.flags.map((f) => FLAG_LABELS[f]).join(' · ')}
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 pl-2 text-[var(--ink-muted)]">
                      {row.topWrongAnswers.length === 0
                        ? '—'
                        : row.topWrongAnswers.map((w) => `${w.answer} (${w.count})`).join(', ')}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {/* Recent Completed Attempts */}
      <Card className="p-5 space-y-4">
        <div className="border-b border-[var(--border)] pb-3">
          <p className="small-caps-label">Attempt Ledger</p>
          <h2 className="text-xl text-[var(--ink)]">
            Completed Attempts ({completedAttempts.length})
          </h2>
        </div>

        {completedAttempts.length === 0 ? (
          <p className="text-sm text-[var(--ink-muted)]">No completed attempts in this course yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-[var(--border)] text-[var(--ink-muted)]">
                  <th className="py-2 pr-3 font-medium">Assessment</th>
                  <th className="py-2 px-2 font-medium">Student UID</th>
                  <th className="py-2 px-2 font-medium text-right">Score</th>
                  <th className="py-2 px-2 font-medium text-right">Timing (On/Gr/TO)</th>
                  <th className="py-2 pl-2 font-medium text-right">Finished</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {completedAttempts.slice(0, 25).map((att) => (
                  <tr key={att.id}>
                    <td className="py-2 pr-3">
                      <p className="font-medium text-[var(--ink)]">{att.assessmentTitle}</p>
                      <p className="font-mono-num text-[11px] text-[var(--ink-muted)]">
                        {att.id} · Attempt #{att.attemptNumber}
                      </p>
                    </td>
                    <td className="py-2 px-2 font-mono-num text-[var(--ink-muted)]">{att.uid}</td>
                    <td className="py-2 px-2 text-right font-mono-num font-semibold text-[var(--ink)]">
                      {att.resultSummary
                        ? `${att.resultSummary.score}/${att.resultSummary.maxScore} (${att.resultSummary.percentage}%)`
                        : '—'}
                    </td>
                    <td className="py-2 px-2 text-right font-mono-num text-[var(--ink-muted)]">
                      {att.resultSummary
                        ? `${att.resultSummary.onTimeCount}/${att.resultSummary.graceCount}/${att.resultSummary.timedOutCount}`
                        : '—'}
                    </td>
                    <td className="py-2 pl-2 text-right font-mono-num text-[var(--ink-muted)] whitespace-nowrap">
                      {att.finishedAtMs ? new Date(att.finishedAtMs).toLocaleString() : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
