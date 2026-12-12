import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowUpRight,
  Bookmark as BookmarkIcon,
  CheckCircle2,
  Clock,
  Flag,
  NotebookPen,
  Play,
  Target,
  TrendingUp,
} from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import {
  fetchMyCourseProgress,
  listCourses,
  listMyBookmarks,
  listMyDisputes,
  listMyEnrollments,
  listMyStudyNotes,
} from '@/lib/dataService';
import { Button } from '@/components/ui/Button';
import { Card, SectionHeader } from '@/components/ui/Card';
import { EmptyState } from '@/components/ui/EmptyState';

function formatDisputeStatus(status: string): { label: string; colorClass: string } {
  switch (status) {
    case 'accepted_rescore':
      return { label: 'Accepted & Rescored', colorClass: 'text-[var(--forest)]' };
    case 'under_review':
      return { label: 'Under Review', colorClass: 'text-[var(--gold-ink)]' };
    case 'rejected':
      return { label: 'Declined', colorClass: 'text-[var(--crimson)]' };
    default:
      return { label: 'Open', colorClass: 'text-[var(--amber)]' };
  }
}

export function StudentProgressPage() {
  const { profile } = useAuth();
  const [selectedCourseId, setSelectedCourseId] = useState('');

  const coursesQuery = useQuery({
    queryKey: ['student-courses'],
    queryFn: () => listCourses(true),
  });

  const enrollmentsQuery = useQuery({
    queryKey: ['my-enrollments', profile?.uid],
    queryFn: () => listMyEnrollments(profile!.uid),
    enabled: Boolean(profile?.uid),
  });

  const isStaff =
    profile?.role === 'superadmin' || profile?.role === 'admin' || profile?.role === 'reviewer';

  const enrolledCourses = useMemo(() => {
    const courses = coursesQuery.data ?? [];
    if (isStaff) return courses;
    const activeIds = new Set(
      (enrollmentsQuery.data ?? []).filter((e) => e.status === 'active').map((e) => e.courseId)
    );
    return courses.filter((c) => activeIds.has(c.id));
  }, [coursesQuery.data, enrollmentsQuery.data, isStaff]);

  useEffect(() => {
    if (!selectedCourseId && enrolledCourses.length > 0) {
      setSelectedCourseId(enrolledCourses[0]!.id);
    }
  }, [enrolledCourses, selectedCourseId]);

  const progressQuery = useQuery({
    queryKey: ['student-progress', selectedCourseId, profile?.uid],
    queryFn: () => fetchMyCourseProgress(selectedCourseId),
    enabled: Boolean(selectedCourseId) && Boolean(profile?.uid),
  });

  const bookmarksQuery = useQuery({
    queryKey: ['my-bookmarks', profile?.uid, selectedCourseId],
    queryFn: () => listMyBookmarks(profile!.uid, selectedCourseId),
    enabled: Boolean(selectedCourseId) && Boolean(profile?.uid),
  });

  const notesQuery = useQuery({
    queryKey: ['my-notes', profile?.uid, selectedCourseId],
    queryFn: () => listMyStudyNotes(profile!.uid, selectedCourseId),
    enabled: Boolean(selectedCourseId) && Boolean(profile?.uid),
  });

  const disputesQuery = useQuery({
    queryKey: ['my-disputes', profile?.uid],
    queryFn: () => listMyDisputes(profile!.uid),
    enabled: Boolean(profile?.uid),
  });

  if (coursesQuery.isLoading || enrollmentsQuery.isLoading) {
    return <Card className="p-6 text-sm text-[var(--ink-muted)]">Loading academic progress…</Card>;
  }

  if (enrolledCourses.length === 0) {
    return (
      <EmptyState
        title="No Active Course Enrolments"
        description="Enrol in a course from the catalogue to track spot-test performance, bookmarks, and revision progress."
        action={
          <Link to="/student/courses">
            <Button variant="secondary">Browse Courses</Button>
          </Link>
        }
      />
    );
  }

  const progress = progressQuery.data;
  const bookmarks = bookmarksQuery.data ?? [];
  const notes = notesQuery.data ?? [];
  const courseDisputes = (disputesQuery.data ?? []).filter(
    (d) => !selectedCourseId || d.courseId === selectedCourseId
  );

  return (
    <div className="space-y-6">
      <SectionHeader
        kicker="Scholar Analytics"
        title="Progress & Study Archive"
        description="Track your spot-test accuracy across anatomical topics, revisit weak specimens, and inspect submitted disputes."
        action={
          selectedCourseId && (
            <div className="flex flex-wrap items-center gap-2">
              <Link to={`/student/courses/${encodeURIComponent(selectedCourseId)}/revision`}>
                <Button size="sm" className="min-h-[40px]">
                  <Play className="w-3.5 h-3.5" />
                  Launch Revision
                </Button>
              </Link>
            </div>
          )
        }
      />

      {/* Course Selector */}
      <div className="flex flex-wrap items-center gap-3">
        <label htmlFor="progress-course-select" className="text-xs font-medium text-[var(--ink-muted)]">
          Course:
        </label>
        <select
          id="progress-course-select"
          value={selectedCourseId}
          onChange={(e) => setSelectedCourseId(e.target.value)}
          className="h-10 px-3 rounded-[6px] border border-[var(--border)] bg-[var(--bg-surface)] text-sm text-[var(--ink)] focus:outline-none focus:ring-2 focus:ring-[var(--gold)]"
        >
          {enrolledCourses.map((c) => (
            <option key={c.id} value={c.id}>
              {c.code ? `${c.code} · ${c.name}` : c.name}
            </option>
          ))}
        </select>
      </div>

      {/* KPI Row */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <Card className="p-4 space-y-1">
          <div className="flex items-center justify-between text-xs text-[var(--ink-muted)]">
            <span>Completed Exams</span>
            <CheckCircle2 className="w-4 h-4" strokeWidth={1.5} />
          </div>
          <p className="font-display text-2xl sm:text-3xl text-[var(--ink)] font-mono-num">
            {progressQuery.isLoading ? '—' : progress?.completedCount ?? 0}
          </p>
          <p className="text-xs text-[var(--ink-muted)] font-mono-num">
            {progress?.attemptsCount ?? 0} total attempts
          </p>
        </Card>

        <Card className="p-4 space-y-1">
          <div className="flex items-center justify-between text-xs text-[var(--ink-muted)]">
            <span>Average Score</span>
            <TrendingUp className="w-4 h-4" strokeWidth={1.5} />
          </div>
          <p className="font-display text-2xl sm:text-3xl text-[var(--ink)] font-mono-num">
            {progressQuery.isLoading ? '—' : `${progress?.averageScorePct ?? 0}%`}
          </p>
          <p className="text-xs text-[var(--ink-muted)] font-mono-num">
            Best: {progress?.bestScorePct ?? 0}%
          </p>
        </Card>

        <Card className="p-4 space-y-1">
          <div className="flex items-center justify-between text-xs text-[var(--ink-muted)]">
            <span>On-Time Rate</span>
            <Clock className="w-4 h-4" strokeWidth={1.5} />
          </div>
          <p className="font-display text-2xl sm:text-3xl text-[var(--ink)] font-mono-num">
            {progressQuery.isLoading ? '—' : `${progress?.onTimeRatePct ?? 0}%`}
          </p>
          <p className="text-xs text-[var(--ink-muted)]">Stations within deadline</p>
        </Card>

        <Card className="p-4 space-y-1">
          <div className="flex items-center justify-between text-xs text-[var(--ink-muted)]">
            <span>Specimens to Practise</span>
            <Target className="w-4 h-4" strokeWidth={1.5} />
          </div>
          <p className="font-display text-2xl sm:text-3xl text-[var(--ink)] font-mono-num">
            {progressQuery.isLoading ? '—' : progress?.weakQuestionIds.length ?? 0}
          </p>
          <p className="text-xs text-[var(--ink-muted)] font-mono-num">
            {progress?.masteredQuestionIds.length ?? 0} mastered
          </p>
        </Card>
      </div>

      {/* Topic Mastery + Recent Attempts */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <Card className="lg:col-span-6 p-5 space-y-4">
          <div className="flex items-center justify-between border-b border-[var(--border)] pb-3">
            <div>
              <p className="small-caps-label">Syllabus Breakdown</p>
              <h2 className="text-xl text-[var(--ink)]">Topic Mastery</h2>
            </div>
            {(progress?.weakQuestionIds.length ?? 0) > 0 && (
              <Link
                to={`/student/courses/${encodeURIComponent(selectedCourseId)}/revision?mode=weak`}
                className="text-xs font-medium text-[var(--navy)] dark:text-[var(--gold)] hover:underline inline-flex items-center gap-1"
              >
                Practise weak items <ArrowUpRight className="w-3.5 h-3.5" />
              </Link>
            )}
          </div>

          {!progress || progress.topicProgress.length === 0 ? (
            <p className="text-sm text-[var(--ink-muted)]">
              Complete a spot assessment to unlock per-topic accuracy metrics.
            </p>
          ) : (
            <div className="space-y-3">
              {progress.topicProgress.map((tp) => (
                <div key={tp.nodeId} className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs gap-2">
                    <span className="font-medium text-[var(--ink)] truncate">{tp.nodeName}</span>
                    <span className="font-mono-num text-[var(--ink-muted)] shrink-0">
                      {tp.accuracyPct}% ({tp.marksAwarded}/{tp.maxMarks})
                    </span>
                  </div>
                  <div className="h-2 rounded-[3px] bg-[var(--bg-subtle)] overflow-hidden">
                    <div
                      className={`h-full transition-all ${
                        tp.accuracyPct >= 75
                          ? 'bg-[var(--forest)]'
                          : tp.accuracyPct >= 50
                            ? 'bg-[var(--gold)]'
                            : 'bg-[var(--crimson)]'
                      }`}
                      style={{ width: `${Math.min(100, Math.max(2, tp.accuracyPct))}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>

        <Card className="lg:col-span-6 p-5 space-y-4">
          <div className="flex items-center justify-between border-b border-[var(--border)] pb-3">
            <div>
              <p className="small-caps-label">Assessment Record</p>
              <h2 className="text-xl text-[var(--ink)]">Recent Attempts</h2>
            </div>
            <Link
              to={`/student/courses/${encodeURIComponent(selectedCourseId)}`}
              className="text-xs font-medium text-[var(--navy)] dark:text-[var(--gold)] hover:underline"
            >
              Open course
            </Link>
          </div>

          {!progress || progress.recentAttempts.length === 0 ? (
            <p className="text-sm text-[var(--ink-muted)]">No completed spot assessments yet.</p>
          ) : (
            <div className="divide-y divide-[var(--border)] text-sm">
              {progress.recentAttempts.map((att) => (
                <div key={att.attemptId} className="py-2.5 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-medium text-[var(--ink)] truncate">{att.assessmentTitle}</p>
                    <p className="text-xs text-[var(--ink-muted)] font-mono-num">
                      Attempt #{att.attemptNumber} ·{' '}
                      {att.finishedAtMs ? new Date(att.finishedAtMs).toLocaleDateString() : '—'}
                    </p>
                  </div>
                  <Link
                    to={`/student/results/${encodeURIComponent(att.attemptId)}`}
                    className="shrink-0 text-right hover:underline"
                  >
                    <span className="font-mono-num font-semibold text-[var(--ink)]">
                      {att.score}/{att.maxScore} ({att.percentage}%)
                    </span>
                  </Link>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>

      {/* Bookmarks & Study Notes */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <Card className="lg:col-span-6 p-5 space-y-3">
          <div className="flex items-center justify-between border-b border-[var(--border)] pb-3">
            <div className="flex items-center gap-2">
              <BookmarkIcon className="w-4 h-4 text-[var(--gold)]" strokeWidth={1.5} />
              <h2 className="text-lg font-medium text-[var(--ink)]">Bookmarked Specimens ({bookmarks.length})</h2>
            </div>
            {bookmarks.length > 0 && (
              <Link
                to={`/student/courses/${encodeURIComponent(selectedCourseId)}/revision?mode=bookmarks`}
                className="text-xs font-medium text-[var(--navy)] dark:text-[var(--gold)] hover:underline"
              >
                Revise bookmarks
              </Link>
            )}
          </div>
          {bookmarks.length === 0 ? (
            <p className="text-sm text-[var(--ink-muted)]">
              No bookmarked specimens in this course yet.
            </p>
          ) : (
            <div className="divide-y divide-[var(--border)] text-sm">
              {bookmarks.map((bm) => (
                <div key={bm.id} className="py-2.5 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm text-[var(--ink)] truncate">
                      {bm.stemPreview || bm.questionId}
                    </p>
                    <p className="text-xs font-mono-num text-[var(--ink-muted)]">{bm.questionId}</p>
                  </div>
                  <Link
                    to={`/student/courses/${encodeURIComponent(selectedCourseId)}/revision?questionId=${encodeURIComponent(bm.questionId)}`}
                    className="text-xs font-medium text-[var(--navy)] dark:text-[var(--gold)] hover:underline shrink-0"
                  >
                    Open
                  </Link>
                </div>
              ))}
            </div>
          )}
        </Card>

        <Card className="lg:col-span-6 p-5 space-y-3">
          <div className="flex items-center gap-2 border-b border-[var(--border)] pb-3">
            <NotebookPen className="w-4 h-4 text-[var(--gold)]" strokeWidth={1.5} />
            <h2 className="text-lg font-medium text-[var(--ink)]">My Study Notes ({notes.length})</h2>
          </div>
          {notes.length === 0 ? (
            <p className="text-sm text-[var(--ink-muted)]">
              Add private revision notes while inspecting specimens in Revision Mode.
            </p>
          ) : (
            <div className="divide-y divide-[var(--border)] text-sm">
              {notes.map((n) => (
                <div key={n.id} className="py-2.5 space-y-1">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-mono-num text-[var(--ink-muted)]">{n.questionId}</span>
                    <Link
                      to={`/student/courses/${encodeURIComponent(selectedCourseId)}/revision?questionId=${encodeURIComponent(n.questionId)}`}
                      className="font-medium text-[var(--navy)] dark:text-[var(--gold)] hover:underline"
                    >
                      Edit in Revision
                    </Link>
                  </div>
                  <p className="text-sm text-[var(--ink)] line-clamp-3">{n.text}</p>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>

      {/* Submitted Disputes & Issue Reports */}
      <Card className="p-5 space-y-3">
        <div className="flex items-center gap-2 border-b border-[var(--border)] pb-3">
          <Flag className="w-4 h-4 text-[var(--gold)]" strokeWidth={1.5} />
          <h2 className="text-lg font-medium text-[var(--ink)]">
            My Issue Reports &amp; Answer Disputes ({courseDisputes.length})
          </h2>
        </div>

        {courseDisputes.length === 0 ? (
          <p className="text-sm text-[var(--ink-muted)]">
            No disputes or specimen reports submitted yet. You can flag any station from an exam scorecard or Revision Mode.
          </p>
        ) : (
          <div className="divide-y divide-[var(--border)] text-sm">
            {courseDisputes.map((d) => {
              const st = formatDisputeStatus(d.status);
              return (
                <div key={d.id} className="py-3 space-y-1">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-mono-num text-[var(--ink)]">
                      {d.questionId} (v{d.version}){d.partKey ? ` · Part ${d.partKey}` : ''} ·{' '}
                      <span className="capitalize">{d.kind.replace('_', ' ')}</span>
                    </span>
                    <span className={`font-semibold ${st.colorClass}`}>{st.label}</span>
                  </div>
                  <p className="text-xs text-[var(--ink-muted)]">{d.explanation}</p>
                  {d.proposedTerm && (
                    <p className="text-xs text-[var(--ink)]">
                      Proposed term: <span className="font-medium">{d.proposedTerm}</span>
                    </p>
                  )}
                  {d.reviewerNote && (
                    <p className="text-xs text-[var(--ink-muted)] bg-[var(--bg-subtle)] p-2 rounded-[4px]">
                      Reviewer response: {d.reviewerNote}
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </Card>
    </div>
  );
}
