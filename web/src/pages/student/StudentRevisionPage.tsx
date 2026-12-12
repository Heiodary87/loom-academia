import React, { useEffect, useMemo, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  Bookmark as BookmarkIcon,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Flag,
  NotebookPen,
  RotateCcw,
  Trash2,
  XCircle,
} from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import {
  checkRevisionQuestion,
  deleteStudyNote,
  fetchMyCourseProgress,
  listCourses,
  listMyBookmarks,
  listMyEnrollments,
  listMyStudyNotes,
  listPublishedQuestionsForCourse,
  startRevisionSession,
  toggleBookmark,
  upsertStudyNote,
} from '@/lib/dataService';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { EmptyState } from '@/components/ui/EmptyState';
import { ImageViewer } from '@/components/ui/ImageViewer';
import { Input, Textarea } from '@/components/ui/Input';
import { useToast } from '@/components/ui/Toast';
import { DisputeModal, type DisputeDraftTarget } from '@/components/student/DisputeModal';
import type { RevisionCheckResult } from '@shared/types';

type RevisionFilterMode = 'all' | 'bookmarks' | 'weak' | 'topic';

export function StudentRevisionPage() {
  const { courseId = '' } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const { profile } = useAuth();
  const { pushToast } = useToast();
  const qc = useQueryClient();

  const rawMode = searchParams.get('mode');
  const filterMode: RevisionFilterMode =
    rawMode === 'bookmarks' || rawMode === 'weak' || rawMode === 'topic' ? rawMode : 'all';
  const topicNodeId = searchParams.get('nodeId') || '';
  const targetQuestionId = searchParams.get('questionId') || '';

  const [stationIdx, setStationIdx] = useState(0);
  const [activeImageIdx, setActiveImageIdx] = useState(0);
  const [draftAnswers, setDraftAnswers] = useState<Record<string, Record<string, string>>>({});
  const [checkResults, setCheckResults] = useState<Record<string, RevisionCheckResult>>({});
  const [noteDraft, setNoteDraft] = useState('');
  const [disputeTarget, setDisputeTarget] = useState<DisputeDraftTarget | null>(null);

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

  const isEnrolled = useMemo(() => {
    if (!profile) return false;
    if (isStaff) return true;
    return (enrollmentsQuery.data ?? []).some((e) => e.courseId === courseId && e.status === 'active');
  }, [profile, isStaff, enrollmentsQuery.data, courseId]);

  const publishedQuery = useQuery({
    queryKey: ['student-published-questions', courseId],
    queryFn: () => listPublishedQuestionsForCourse(courseId),
    enabled: Boolean(courseId) && isEnrolled,
  });

  const bookmarksQuery = useQuery({
    queryKey: ['my-bookmarks', profile?.uid, courseId],
    queryFn: () => listMyBookmarks(profile!.uid, courseId),
    enabled: Boolean(profile?.uid) && Boolean(courseId) && isEnrolled,
  });

  const notesQuery = useQuery({
    queryKey: ['my-notes', profile?.uid, courseId],
    queryFn: () => listMyStudyNotes(profile!.uid, courseId),
    enabled: Boolean(profile?.uid) && Boolean(courseId) && isEnrolled,
  });

  const progressQuery = useQuery({
    queryKey: ['student-progress', courseId, profile?.uid],
    queryFn: () => fetchMyCourseProgress(courseId),
    enabled: Boolean(courseId) && Boolean(profile?.uid) && isEnrolled,
  });

  const bookmarkedSet = useMemo(
    () => new Set((bookmarksQuery.data ?? []).map((b) => b.questionId)),
    [bookmarksQuery.data]
  );

  const weakSet = useMemo(
    () => new Set(progressQuery.data?.weakQuestionIds ?? []),
    [progressQuery.data]
  );

  const notesByQuestion = useMemo(() => {
    const map = new Map<string, string>();
    for (const n of notesQuery.data ?? []) {
      map.set(n.questionId, n.text);
    }
    return map;
  }, [notesQuery.data]);

  const filteredQuestionIds = useMemo(() => {
    const all = publishedQuery.data ?? [];
    if (targetQuestionId) {
      const exists = all.find((q) => q.id === targetQuestionId);
      if (exists && filterMode === 'all' && !topicNodeId) {
        return all.map((q) => q.id);
      }
    }
    return all
      .filter((q) => {
        if (filterMode === 'bookmarks') return bookmarkedSet.has(q.id);
        if (filterMode === 'weak') return weakSet.has(q.id);
        if (filterMode === 'topic' && topicNodeId) return q.nodeIds.includes(topicNodeId);
        return true;
      })
      .map((q) => q.id);
  }, [publishedQuery.data, filterMode, topicNodeId, bookmarkedSet, weakSet, targetQuestionId]);

  const sessionQuery = useQuery({
    queryKey: ['revision-session', courseId, filteredQuestionIds.join(',')],
    queryFn: () => startRevisionSession(courseId, filteredQuestionIds),
    enabled: Boolean(courseId) && isEnrolled && filteredQuestionIds.length > 0,
  });

  const stations = sessionQuery.data ?? [];

  useEffect(() => {
    if (stations.length === 0) {
      setStationIdx(0);
      return;
    }
    if (targetQuestionId) {
      const foundIdx = stations.findIndex((s) => s.questionId === targetQuestionId);
      if (foundIdx >= 0) {
        setStationIdx(foundIdx);
        return;
      }
    }
    if (stationIdx >= stations.length) {
      setStationIdx(0);
    }
  }, [stations, targetQuestionId, stationIdx]);

  const activeStation = stations[stationIdx] ?? null;

  useEffect(() => {
    setActiveImageIdx(0);
    if (activeStation) {
      setNoteDraft(notesByQuestion.get(activeStation.questionId) ?? '');
    } else {
      setNoteDraft('');
    }
  }, [activeStation, notesByQuestion]);

  const checkMutation = useMutation({
    mutationFn: async () => {
      if (!activeStation) throw new Error('No specimen selected.');
      return checkRevisionQuestion({
        courseId,
        questionId: activeStation.questionId,
        version: activeStation.version,
        answers: draftAnswers[activeStation.questionId] ?? {},
      });
    },
    onSuccess: (res) => {
      setCheckResults((prev) => ({ ...prev, [res.questionId]: res }));
    },
    onError: (err) => {
      pushToast(err instanceof Error ? err.message : 'Unable to check answers.', 'error');
    },
  });

  const bookmarkMutation = useMutation({
    mutationFn: async () => {
      if (!profile || !activeStation) throw new Error('Not ready.');
      return toggleBookmark({
        uid: profile.uid,
        courseId,
        questionId: activeStation.questionId,
        stemPreview: activeStation.stem || activeStation.parts[0]?.prompt || 'Spot specimen',
        currentlyBookmarked: bookmarkedSet.has(activeStation.questionId),
      });
    },
    onSuccess: async (nowBookmarked) => {
      await qc.invalidateQueries({ queryKey: ['my-bookmarks', profile?.uid, courseId] });
      pushToast(nowBookmarked ? 'Specimen bookmarked for revision.' : 'Bookmark removed.', 'info');
    },
    onError: (err) => {
      pushToast(err instanceof Error ? err.message : 'Unable to update bookmark.', 'error');
    },
  });

  const saveNoteMutation = useMutation({
    mutationFn: async () => {
      if (!profile || !activeStation) throw new Error('Not ready.');
      await upsertStudyNote({
        uid: profile.uid,
        courseId,
        questionId: activeStation.questionId,
        text: noteDraft,
      });
    },
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['my-notes', profile?.uid, courseId] });
      pushToast('Study note saved privately.', 'success');
    },
    onError: (err) => {
      pushToast(err instanceof Error ? err.message : 'Unable to save note.', 'error');
    },
  });

  const deleteNoteMutation = useMutation({
    mutationFn: async () => {
      if (!profile || !activeStation) throw new Error('Not ready.');
      await deleteStudyNote(profile.uid, activeStation.questionId);
    },
    onSuccess: async () => {
      setNoteDraft('');
      await qc.invalidateQueries({ queryKey: ['my-notes', profile?.uid, courseId] });
      pushToast('Study note deleted.', 'info');
    },
    onError: (err) => {
      pushToast(err instanceof Error ? err.message : 'Unable to delete note.', 'error');
    },
  });

  const course = useMemo(
    () => (coursesQuery.data ?? []).find((c) => c.id === courseId),
    [coursesQuery.data, courseId]
  );

  if (coursesQuery.isLoading || enrollmentsQuery.isLoading || publishedQuery.isLoading) {
    return <Card className="p-6 text-sm text-[var(--ink-muted)]">Preparing revision workspace…</Card>;
  }

  if (!course || !isEnrolled) {
    return (
      <EmptyState
        title="Revision Unavailable"
        description="You must be enrolled in this active course to open Revision Mode."
        action={
          <Link to="/student/courses">
            <Button variant="secondary">Return to courses</Button>
          </Link>
        }
      />
    );
  }

  const setMode = (nextMode: RevisionFilterMode) => {
    const next = new URLSearchParams();
    if (nextMode !== 'all') next.set('mode', nextMode);
    if (nextMode === 'topic' && topicNodeId) next.set('nodeId', topicNodeId);
    setStationIdx(0);
    setSearchParams(next, { replace: true });
  };

  const currentResult = activeStation ? checkResults[activeStation.questionId] : undefined;
  const currentAnswers = activeStation ? draftAnswers[activeStation.questionId] ?? {} : {};
  const isBookmarked = activeStation ? bookmarkedSet.has(activeStation.questionId) : false;
  const hasSavedNote = activeStation ? notesByQuestion.has(activeStation.questionId) : false;

  const currentImgId = activeStation?.imageIds[activeImageIdx];
  const currentImgUrls = currentImgId ? activeStation?.signedUrls[currentImgId] : undefined;
  const currentAnnotations =
    activeStation?.annotations.filter((a) => !currentImgId || a.imageId === currentImgId) ?? [];

  return (
    <div className="space-y-5 max-w-4xl mx-auto">
      <div className="space-y-3 pb-4 border-b border-[var(--border)]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Link
            to={`/student/courses/${encodeURIComponent(courseId)}`}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--ink-muted)] hover:text-[var(--ink)]"
          >
            <ArrowLeft className="w-3.5 h-3.5" strokeWidth={1.5} />
            Back to {course.code || course.name}
          </Link>
          <Link
            to="/student/progress"
            className="text-xs font-medium text-[var(--navy)] dark:text-[var(--gold)] hover:underline"
          >
            My Progress &amp; Bookmarks
          </Link>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
          <div>
            <p className="small-caps-label text-[var(--gold-ink)]">Untimed Self-Study · Published Items Only</p>
            <h1 className="text-2xl sm:text-3xl text-[var(--ink)]">Revision Mode</h1>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'all', label: `All (${(publishedQuery.data ?? []).length})` },
                { id: 'bookmarks', label: `Bookmarked (${bookmarkedSet.size})` },
                { id: 'weak', label: `Weak (${weakSet.size})` },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setMode(tab.id)}
                className={`min-h-[38px] px-3 py-1.5 rounded-[6px] border text-xs font-medium transition-colors ${
                  filterMode === tab.id
                    ? 'border-[var(--navy)] bg-[var(--navy)] text-white'
                    : 'border-[var(--border)] bg-[var(--bg-surface)] text-[var(--ink-muted)] hover:text-[var(--ink)]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {filteredQuestionIds.length === 0 ? (
        <EmptyState
          title="No specimens match this filter"
          description={
            filterMode === 'bookmarks'
              ? 'Bookmark specimens during revision or exam review to focus on them here.'
              : filterMode === 'weak'
                ? 'Complete a spot assessment first, or switch back to All published items.'
                : 'No published specimens exist in this selection yet.'
          }
          action={
            filterMode !== 'all' ? (
              <Button variant="secondary" onClick={() => setMode('all')}>
                View all published items
              </Button>
            ) : undefined
          }
        />
      ) : sessionQuery.isLoading ? (
        <Card className="p-6 text-sm text-[var(--ink-muted)]">Loading signed specimen plates…</Card>
      ) : sessionQuery.isError || !activeStation ? (
        <EmptyState
          title="Revision Session Error"
          description={
            sessionQuery.error instanceof Error
              ? sessionQuery.error.message
              : 'Unable to load published revision stations.'
          }
        />
      ) : (
        <div className="space-y-5">
          {/* Station Navigation Strip */}
          <Card className="p-3 sm:p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                className="min-h-[44px]"
                disabled={stationIdx <= 0}
                onClick={() => setStationIdx((i) => Math.max(0, i - 1))}
              >
                <ChevronLeft className="w-4 h-4" />
                Prev
              </Button>
              <span className="text-xs sm:text-sm font-mono-num text-[var(--ink)] px-2">
                Item {stationIdx + 1} / {stations.length}
              </span>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                className="min-h-[44px]"
                disabled={stationIdx >= stations.length - 1}
                onClick={() => setStationIdx((i) => Math.min(stations.length - 1, i + 1))}
              >
                Next
                <ChevronRight className="w-4 h-4" />
              </Button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                className="min-h-[44px]"
                loading={bookmarkMutation.isPending}
                onClick={() => void bookmarkMutation.mutateAsync()}
              >
                <BookmarkIcon
                  className={`w-4 h-4 ${isBookmarked ? 'fill-[var(--gold)] text-[var(--gold)]' : ''}`}
                  strokeWidth={1.5}
                />
                {isBookmarked ? 'Bookmarked' : 'Bookmark'}
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                className="min-h-[44px]"
                onClick={() =>
                  setDisputeTarget({
                    courseId,
                    questionId: activeStation.questionId,
                    version: activeStation.version,
                    partKey: activeStation.parts[0]?.key,
                    partLabel: activeStation.parts[0]?.label,
                    studentAnswer: activeStation.parts[0]
                      ? currentAnswers[activeStation.parts[0].key]
                      : undefined,
                    defaultKind: currentResult ? 'answer_dispute' : 'issue',
                  })
                }
              >
                <Flag className="w-4 h-4" strokeWidth={1.5} />
                Report Issue
              </Button>
            </div>
          </Card>

          {/* Specimen Plate */}
          {currentImgUrls ? (
            <div className="space-y-2">
              <ImageViewer
                src={currentImgUrls.zoom || currentImgUrls.display}
                alt={`Revision specimen ${stationIdx + 1}`}
                annotations={currentAnnotations}
                className="h-72 sm:h-96"
                watermarkText={profile?.email}
              />
              {activeStation.imageIds.length > 1 && (
                <div className="flex items-center gap-2 flex-wrap">
                  {activeStation.imageIds.map((imgId, idx) => (
                    <button
                      key={imgId}
                      type="button"
                      onClick={() => setActiveImageIdx(idx)}
                      className={`px-3 py-1.5 text-xs rounded-[6px] border ${
                        idx === activeImageIdx
                          ? 'border-[var(--gold)] bg-[var(--gold-soft)] font-medium text-[var(--ink)]'
                          : 'border-[var(--border)] text-[var(--ink-muted)]'
                      }`}
                    >
                      Plate {idx + 1}
                    </button>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <Card className="p-4 text-xs text-[var(--ink-muted)]">
              No image plate attached to this revision question.
            </Card>
          )}

          {/* Prompt + Interactive Answer Form */}
          <Card className="p-4 sm:p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[var(--border)] text-xs text-[var(--ink-muted)]">
              <span className="font-mono-num">
                {activeStation.questionId} · v{activeStation.version}
                {activeStation.difficulty ? ` · ${activeStation.difficulty}` : ''}
              </span>
              {currentResult && (
                <span
                  className={`font-semibold font-mono-num ${
                    currentResult.marksAwarded >= currentResult.maxMarks
                      ? 'text-[var(--forest)]'
                      : 'text-[var(--amber)]'
                  }`}
                >
                  Score: {currentResult.marksAwarded} / {currentResult.maxMarks}
                </span>
              )}
            </div>

            {activeStation.stem && (
              <p className="text-[16px] sm:text-[17px] leading-relaxed text-[var(--ink)]">
                {activeStation.stem}
              </p>
            )}

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void checkMutation.mutateAsync();
              }}
              className="space-y-4"
            >
              {activeStation.parts.map((part) => {
                const partMark = currentResult?.partMarks.find((pm) => pm.partKey === part.key);
                return (
                  <div
                    key={part.key}
                    className="p-3.5 rounded-[6px] border border-[var(--border)] bg-[var(--bg-paper)] space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-[var(--ink)]">{part.label}</span>
                      <span className="font-mono-num text-[var(--ink-muted)]">
                        {partMark
                          ? `${partMark.marksAwarded} / ${partMark.maxMarks} marks`
                          : `${part.marks} ${part.marks === 1 ? 'mark' : 'marks'}`}
                      </span>
                    </div>
                    <p className="text-sm text-[var(--ink)]">{part.prompt}</p>
                    <Input
                      value={currentAnswers[part.key] ?? ''}
                      onChange={(e) => {
                        const val = e.target.value;
                        setDraftAnswers((prev) => ({
                          ...prev,
                          [activeStation.questionId]: {
                            ...(prev[activeStation.questionId] ?? {}),
                            [part.key]: val,
                          },
                        }));
                      }}
                      placeholder={`Type answer for ${part.label}…`}
                      aria-label={`${part.label}: ${part.prompt}`}
                    />

                    {partMark && (
                      <div className="pt-1 space-y-1 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className={`inline-flex items-center gap-1.5 font-medium ${
                              partMark.matched ? 'text-[var(--forest)]' : 'text-[var(--crimson)]'
                            }`}
                          >
                            {partMark.matched ? (
                              <CheckCircle2 className="w-3.5 h-3.5" />
                            ) : (
                              <XCircle className="w-3.5 h-3.5" />
                            )}
                            {partMark.matched
                              ? partMark.matchType === 'fuzzy'
                                ? 'Accepted (typo tolerance)'
                                : 'Exact match'
                              : partMark.matchType === 'confusable_rejected'
                                ? 'Rejected (confusable structure)'
                                : 'Not matched'}
                          </span>

                          {!partMark.matched && (
                            <button
                              type="button"
                              onClick={() =>
                                setDisputeTarget({
                                  courseId,
                                  questionId: activeStation.questionId,
                                  version: activeStation.version,
                                  partKey: part.key,
                                  partLabel: part.label,
                                  studentAnswer: currentAnswers[part.key] ?? '',
                                  defaultKind: 'answer_dispute',
                                })
                              }
                              className="text-[var(--navy)] dark:text-[var(--gold)] hover:underline font-medium"
                            >
                              Dispute Part
                            </button>
                          )}
                        </div>
                        {partMark.acceptedTerms.length > 0 && (
                          <p className="text-[var(--ink-muted)]">
                            Accepted:{' '}
                            <span className="font-medium text-[var(--forest)]">
                              {partMark.acceptedTerms.join(' · ')}
                            </span>
                          </p>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}

              <div className="flex flex-wrap items-center gap-2">
                <Button type="submit" loading={checkMutation.isPending} className="min-h-[44px]">
                  Check Answer
                </Button>
                {currentResult && (
                  <Button
                    type="button"
                    variant="secondary"
                    className="min-h-[44px]"
                    onClick={() => {
                      setCheckResults((prev) => {
                        const copy = { ...prev };
                        delete copy[activeStation.questionId];
                        return copy;
                      });
                      setDraftAnswers((prev) => ({ ...prev, [activeStation.questionId]: {} }));
                    }}
                  >
                    <RotateCcw className="w-4 h-4" />
                    Reset &amp; Retry
                  </Button>
                )}
              </div>
            </form>

            {currentResult && currentResult.explanation && (
              <div className="p-4 rounded-[6px] border border-[var(--border)] bg-[var(--bg-subtle)] space-y-1 text-sm">
                <p className="small-caps-label text-[var(--gold-ink)]">Examiner Explanation</p>
                <p className="leading-relaxed text-[var(--ink)]">{currentResult.explanation}</p>
              </div>
            )}
          </Card>

          {/* Private Per-Question Study Notes */}
          <Card className="p-4 sm:p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <p className="small-caps-label flex items-center gap-1.5 text-[var(--ink)]">
                <NotebookPen className="w-3.5 h-3.5 text-[var(--gold)]" strokeWidth={1.5} />
                Private Study Note
              </p>
              <span className="text-xs text-[var(--ink-muted)]">Visible only to you</span>
            </div>

            <Textarea
              rows={3}
              value={noteDraft}
              onChange={(e) => setNoteDraft(e.target.value)}
              placeholder="Write mnemonics, anatomical relationships, or key pitfalls for this specimen…"
              maxLength={2000}
            />

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  className="min-h-[40px]"
                  disabled={!noteDraft.trim()}
                  loading={saveNoteMutation.isPending}
                  onClick={() => void saveNoteMutation.mutateAsync()}
                >
                  Save Note
                </Button>
                {hasSavedNote && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="min-h-[40px] text-[var(--crimson)]"
                    loading={deleteNoteMutation.isPending}
                    onClick={() => void deleteNoteMutation.mutateAsync()}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Delete
                  </Button>
                )}
              </div>
              <span className="text-xs font-mono-num text-[var(--ink-muted)]">
                {noteDraft.length} / 2000
              </span>
            </div>
          </Card>
        </div>
      )}

      <DisputeModal target={disputeTarget} onClose={() => setDisputeTarget(null)} />
    </div>
  );
}
