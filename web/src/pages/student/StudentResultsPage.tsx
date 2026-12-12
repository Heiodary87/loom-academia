import React, { useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  Bookmark as BookmarkIcon,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Flag,
  Lock,
  Play,
  XCircle,
} from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import {
  fetchAttemptResults,
  listMyBookmarks,
  toggleBookmark,
} from '@/lib/dataService';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { EmptyState } from '@/components/ui/EmptyState';
import { ImageViewer } from '@/components/ui/ImageViewer';
import { useToast } from '@/components/ui/Toast';
import { DisputeModal, type DisputeDraftTarget } from '@/components/student/DisputeModal';
import type { TimingStatus } from '@shared/types';

function formatTimingLabel(status: TimingStatus): string {
  switch (status) {
    case 'on_time':
      return 'On time';
    case 'grace':
      return 'Within grace';
    case 'timed_out':
    case 'late_rejected':
      return 'Timed out';
    default:
      return 'Recorded';
  }
}

function formatMatchNote(matchType: string): string {
  switch (matchType) {
    case 'exact':
      return 'Exact match';
    case 'fuzzy':
      return 'Typo tolerance match';
    case 'partial':
      return 'Partial credit';
    case 'confusable_rejected':
      return 'Rejected (confusable term)';
    case 'timed_out':
      return 'Timed out (0 marks)';
    default:
      return 'Incorrect';
  }
}

export function StudentResultsPage() {
  const { attemptId = '' } = useParams();
  const { profile } = useAuth();
  const { pushToast } = useToast();
  const qc = useQueryClient();
  const [expandedPlates, setExpandedPlates] = useState<Record<number, boolean>>({});
  const [disputeTarget, setDisputeTarget] = useState<DisputeDraftTarget | null>(null);

  const resultsQuery = useQuery({
    queryKey: ['attempt-results', attemptId],
    queryFn: () => fetchAttemptResults(attemptId),
    enabled: Boolean(attemptId),
  });

  const bookmarksQuery = useQuery({
    queryKey: ['my-bookmarks', profile?.uid, resultsQuery.data?.courseId],
    queryFn: () => listMyBookmarks(profile!.uid, resultsQuery.data!.courseId),
    enabled: Boolean(profile?.uid) && Boolean(resultsQuery.data?.courseId),
  });

  const bookmarkedIds = useMemo(
    () => new Set((bookmarksQuery.data ?? []).map((b) => b.questionId)),
    [bookmarksQuery.data]
  );

  const bookmarkMutation = useMutation({
    mutationFn: async (qr: { questionId: string; stem?: string }) => {
      if (!profile || !resultsQuery.data) throw new Error('Not ready');
      return toggleBookmark({
        uid: profile.uid,
        courseId: resultsQuery.data.courseId,
        questionId: qr.questionId,
        stemPreview: qr.stem || 'Exam station',
        currentlyBookmarked: bookmarkedIds.has(qr.questionId),
      });
    },
    onSuccess: async (saved) => {
      await qc.invalidateQueries({
        queryKey: ['my-bookmarks', profile?.uid, resultsQuery.data?.courseId],
      });
      pushToast(saved ? 'Saved to bookmarks for revision.' : 'Bookmark removed.', 'info');
    },
    onError: (err) => {
      pushToast(err instanceof Error ? err.message : 'Unable to update bookmark.', 'error');
    },
  });

  if (resultsQuery.isLoading) {
    return <Card className="p-6 text-sm text-[var(--ink-muted)]">Computing marked scorecard…</Card>;
  }

  if (resultsQuery.isError || !resultsQuery.data) {
    return (
      <EmptyState
        title="Results Unavailable"
        description={
          resultsQuery.error instanceof Error
            ? resultsQuery.error.message
            : 'Unable to load attempt scorecard.'
        }
        action={
          <Link to="/student/courses">
            <Button variant="secondary">Return to courses</Button>
          </Link>
        }
      />
    );
  }

  const res = resultsQuery.data;
  const { summary } = res;

  return (
    <div className="space-y-6 max-w-4xl mx-auto">
      <div className="space-y-3 pb-4 border-b border-[var(--border)]">
        <Link
          to={`/student/courses/${encodeURIComponent(res.courseId)}`}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--ink-muted)] hover:text-[var(--ink)]"
        >
          <ArrowLeft className="w-3.5 h-3.5" strokeWidth={1.5} />
          Back to course
        </Link>
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <p className="small-caps-label text-[var(--gold)]">
              Attempt #{res.attemptNumber} ·{' '}
              {res.status === 'timed_out_submitted' ? 'Auto-Finalized' : 'Submitted'}
            </p>
            <h1 className="text-2xl sm:text-3xl text-[var(--ink)] break-words">
              {res.assessmentTitle}
            </h1>
            <p className="text-xs text-[var(--ink-muted)]">
              Completed {new Date(res.finishedAtMs).toLocaleString()}
            </p>
          </div>
          <div className="shrink-0 sm:text-right">
            <p className="small-caps-label text-[var(--ink-muted)]">Total Score</p>
            <p className="font-display text-3xl sm:text-4xl text-[var(--ink)] font-mono-num">
              {summary.score} / {summary.maxScore}{' '}
              <span className="text-lg text-[var(--gold)]">({summary.percentage}%)</span>
            </p>
          </div>
        </div>
      </div>

      {/* Timing & Marking Summary Metrics */}
      <div className="grid grid-cols-3 gap-3">
        <Card className="p-3 sm:p-4 text-center space-y-1">
          <p className="small-caps-label text-[var(--ink-muted)]">On Time</p>
          <p className="text-xl sm:text-2xl font-display font-mono-num text-[var(--forest)]">
            {summary.onTimeCount}
          </p>
        </Card>
        <Card className="p-3 sm:p-4 text-center space-y-1">
          <p className="small-caps-label text-[var(--ink-muted)]">Grace</p>
          <p className="text-xl sm:text-2xl font-display font-mono-num text-[var(--gold)]">
            {summary.graceCount}
          </p>
        </Card>
        <Card className="p-3 sm:p-4 text-center space-y-1">
          <p className="small-caps-label text-[var(--ink-muted)]">Timed Out</p>
          <p className="text-xl sm:text-2xl font-display font-mono-num text-[var(--crimson)]">
            {summary.timedOutCount}
          </p>
        </Card>
      </div>

      {!res.explanationVisible && res.explanationHiddenReason && (
        <Card className="p-4 flex items-start gap-3 text-sm text-[var(--ink-muted)] bg-[var(--bg-subtle)]">
          <Lock className="w-4 h-4 text-[var(--gold)] shrink-0 mt-0.5" strokeWidth={1.5} />
          <p>{res.explanationHiddenReason}</p>
        </Card>
      )}

      {/* Per-Station Breakdown */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-medium text-[var(--ink)]">Station Breakdown</h2>
          <div className="flex items-center gap-3 text-xs">
            <Link
              to={`/student/courses/${encodeURIComponent(res.courseId)}/revision?mode=weak`}
              className="inline-flex items-center gap-1 font-medium text-[var(--navy)] dark:text-[var(--gold)] hover:underline"
            >
              <Play className="w-3.5 h-3.5" />
              Practise weak items
            </Link>
            <Link
              to="/student/progress"
              className="font-medium text-[var(--ink-muted)] hover:text-[var(--ink)]"
            >
              View Progress
            </Link>
          </div>
        </div>
        {res.questionResults.map((qr) => {
          const primaryImgId = qr.imageIds[0];
          const primaryUrls = primaryImgId ? res.signedImageUrls[primaryImgId] : undefined;
          const plateOpen = Boolean(expandedPlates[qr.index]);
          const timedOut = qr.timingStatus === 'timed_out' || qr.timingStatus === 'late_rejected';

          return (
            <Card key={qr.index} className="p-4 sm:p-5 space-y-3">
              <div className="flex flex-wrap items-baseline justify-between gap-2 pb-2 border-b border-[var(--border)]">
                <div className="flex items-center gap-2">
                  <span className="font-semibold text-sm text-[var(--ink)] font-mono-num">
                    Station {qr.index + 1}
                  </span>
                  <span className="text-xs text-[var(--ink-muted)] inline-flex items-center gap-1">
                    <Clock className="w-3 h-3" strokeWidth={1.5} />
                    {formatTimingLabel(qr.timingStatus)}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void bookmarkMutation.mutateAsync(qr)}
                    aria-label={bookmarkedIds.has(qr.questionId) ? 'Remove bookmark' : 'Bookmark station'}
                    className="h-8 w-8 inline-flex items-center justify-center rounded-[4px] border border-[var(--border)] text-[var(--ink-muted)] hover:border-[var(--gold)]"
                  >
                    <BookmarkIcon
                      className={`w-3.5 h-3.5 ${
                        bookmarkedIds.has(qr.questionId) ? 'fill-[var(--gold)] text-[var(--gold)]' : ''
                      }`}
                      strokeWidth={1.5}
                    />
                  </button>
                  <span
                    className={`text-sm font-semibold font-mono-num ${
                      timedOut
                        ? 'text-[var(--crimson)]'
                        : qr.marksAwarded >= qr.maxMarks
                          ? 'text-[var(--forest)]'
                          : 'text-[var(--ink)]'
                    }`}
                  >
                    {qr.marksAwarded} / {qr.maxMarks} marks
                  </span>
                </div>
              </div>

              {qr.stem && <p className="text-sm text-[var(--ink)]">{qr.stem}</p>}

              {primaryUrls && (
                <div>
                  <button
                    type="button"
                    onClick={() =>
                      setExpandedPlates((prev) => ({ ...prev, [qr.index]: !prev[qr.index] }))
                    }
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--navy)] dark:text-[var(--gold)] hover:underline py-1"
                  >
                    {plateOpen ? (
                      <>
                        <ChevronUp className="w-3.5 h-3.5" />
                        Hide specimen plate
                      </>
                    ) : (
                      <>
                        <ChevronDown className="w-3.5 h-3.5" />
                        Inspect specimen plate
                      </>
                    )}
                  </button>
                  {plateOpen && (
                    <div className="mt-2">
                      <ImageViewer
                        src={primaryUrls.display || primaryUrls.zoom}
                        alt={`Station ${qr.index + 1} plate`}
                        annotations={qr.annotations.filter(
                          (a) => !primaryImgId || a.imageId === primaryImgId
                        )}
                        className="h-60 sm:h-72"
                        watermarkText={profile?.email}
                      />
                    </div>
                  )}
                </div>
              )}

              <div className="space-y-2">
                {qr.partMarks.map((pm) => (
                  <div
                    key={pm.partKey}
                    className="p-3 rounded-[6px] border border-[var(--border)] bg-[var(--bg-paper)] space-y-1.5"
                  >
                    <div className="flex items-start justify-between gap-2 text-xs">
                      <div className="flex items-center gap-1.5 font-semibold text-[var(--ink)]">
                        {pm.matched ? (
                          <CheckCircle2 className="w-3.5 h-3.5 text-[var(--forest)] shrink-0" />
                        ) : (
                          <XCircle className="w-3.5 h-3.5 text-[var(--crimson)] shrink-0" />
                        )}
                        <span>{pm.label}</span>
                      </div>
                      <span className="font-mono-num text-[var(--ink-muted)] shrink-0">
                        {pm.marksAwarded} / {pm.maxMarks}
                      </span>
                    </div>
                    <p className="text-xs text-[var(--ink-muted)]">{pm.prompt}</p>
                    <div className="text-xs space-y-0.5 pt-1">
                      <p>
                        <span className="text-[var(--ink-muted)]">Your answer: </span>
                        <span className="font-medium text-[var(--ink)]">
                          {pm.studentAnswer || '— (blank)'}
                        </span>{' '}
                        <span className="text-[var(--ink-muted)]">
                          · {formatMatchNote(pm.matchType)}
                        </span>
                      </p>
                      {res.explanationVisible && pm.acceptedTerms.length > 0 && (
                        <p>
                          <span className="text-[var(--ink-muted)]">Accepted: </span>
                          <span className="font-medium text-[var(--forest)]">
                            {pm.acceptedTerms.join(' · ')}
                          </span>
                        </p>
                      )}
                      <div className="pt-1">
                        <button
                          type="button"
                          onClick={() =>
                            setDisputeTarget({
                              courseId: res.courseId,
                              questionId: qr.questionId,
                              version: qr.version,
                              attemptId: res.attemptId,
                              stationIndex: qr.index,
                              partKey: pm.partKey,
                              partLabel: pm.label,
                              studentAnswer: pm.studentAnswer,
                              defaultKind: pm.matched ? 'issue' : 'answer_dispute',
                            })
                          }
                          className="inline-flex items-center gap-1 text-xs font-medium text-[var(--navy)] dark:text-[var(--gold)] hover:underline"
                        >
                          <Flag className="w-3 h-3" />
                          {pm.matched ? 'Report issue' : 'Dispute answer'}
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>

              {res.explanationVisible && qr.explanation && (
                <div className="p-3 rounded-[6px] border border-[var(--border)] bg-[var(--bg-subtle)] text-xs text-[var(--ink)] space-y-1">
                  <p className="small-caps-label text-[var(--gold-ink)]">Examiner Note</p>
                  <p className="leading-relaxed">{qr.explanation}</p>
                </div>
              )}
            </Card>
          );
        })}
      </div>

      <DisputeModal target={disputeTarget} onClose={() => setDisputeTarget(null)} />
    </div>
  );
}
