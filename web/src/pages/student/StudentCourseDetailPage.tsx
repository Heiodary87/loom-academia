import React, { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  Bookmark as BookmarkIcon,
  BookOpen,
  ClipboardCheck,
  Clock,
  Eye,
  Flag,
  FolderTree,
  Lock,
  Play,
  RotateCw,
  TrendingUp,
} from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import {
  getPublishedVersionForStudent,
  listCourses,
  listMyBookmarks,
  listMyEnrollments,
  listMyServerAttempts,
  listMyStudyNotes,
  listPublishedCourseAssessments,
  listPublishedQuestionsForCourse,
  listTaxonomyNodes,
  signImageUrls,
  startOrResumeAttempt,
  toggleBookmark,
  upsertStudyNote,
} from '@/lib/dataService';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Modal } from '@/components/ui/Modal';
import { EmptyState } from '@/components/ui/EmptyState';
import { ImageViewer } from '@/components/ui/ImageViewer';
import { Textarea } from '@/components/ui/Input';
import { useToast } from '@/components/ui/Toast';
import { DisputeModal, type DisputeDraftTarget } from '@/components/student/DisputeModal';
import type { Question, QuestionVersion, TaxonomyNode } from '@shared/types';

function sortHierarchy(nodes: TaxonomyNode[]): TaxonomyNode[] {
  const byParent = new Map<string | null, TaxonomyNode[]>();
  for (const n of nodes) {
    const arr = byParent.get(n.parentId) ?? [];
    arr.push(n);
    byParent.set(n.parentId, arr);
  }
  for (const arr of byParent.values()) {
    arr.sort((a, b) => a.order - b.order);
  }
  const ordered: TaxonomyNode[] = [];
  const walk = (parentId: string | null) => {
    for (const child of byParent.get(parentId) ?? []) {
      ordered.push(child);
      walk(child.id);
    }
  };
  walk(null);
  return ordered;
}

export function StudentCourseDetailPage() {
  const { courseId = '' } = useParams();
  const { profile } = useAuth();
  const { pushToast } = useToast();
  const navigate = useNavigate();
  const qc = useQueryClient();

  const [selectedNodeId, setSelectedNodeId] = useState<string>('all');
  const [inspectQuestion, setInspectQuestion] = useState<Question | null>(null);
  const [activeVersion, setActiveVersion] = useState<QuestionVersion | null>(null);
  const [activeImageIdx, setActiveImageIdx] = useState(0);
  const [signedUrls, setSignedUrls] = useState<Record<string, { thumb: string; display: string; zoom: string }>>({});
  const [loadingSpecimen, setLoadingSpecimen] = useState(false);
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

  const myEnrollment = useMemo(
    () => (enrollmentsQuery.data ?? []).find((e) => e.courseId === courseId && e.status === 'active') ?? null,
    [enrollmentsQuery.data, courseId]
  );

  const isStaff =
    profile?.role === 'superadmin' || profile?.role === 'admin' || profile?.role === 'reviewer';

  const isEnrolled = useMemo(() => {
    if (!profile) return false;
    if (isStaff) return true;
    return Boolean(myEnrollment);
  }, [profile, isStaff, myEnrollment]);

  const nodesQuery = useQuery({
    queryKey: ['student-nodes', courseId],
    queryFn: () => listTaxonomyNodes(courseId, true),
    enabled: Boolean(courseId) && isEnrolled,
  });

  const publishedQuery = useQuery({
    queryKey: ['student-published-questions', courseId],
    queryFn: () => listPublishedQuestionsForCourse(courseId),
    enabled: Boolean(courseId) && isEnrolled,
  });

  const assessmentsQuery = useQuery({
    queryKey: ['student-assessments', courseId],
    queryFn: () => listPublishedCourseAssessments(courseId),
    enabled: Boolean(courseId) && isEnrolled,
  });

  const attemptsQuery = useQuery({
    queryKey: ['student-attempts', courseId, profile?.uid],
    queryFn: () => listMyServerAttempts(courseId),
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

  const bookmarkedIds = useMemo(
    () => new Set((bookmarksQuery.data ?? []).map((b) => b.questionId)),
    [bookmarksQuery.data]
  );

  const notesByQuestion = useMemo(() => {
    const map = new Map<string, string>();
    for (const n of notesQuery.data ?? []) map.set(n.questionId, n.text);
    return map;
  }, [notesQuery.data]);

  const toggleBookmarkMutation = useMutation({
    mutationFn: async (q: Question) => {
      if (!profile) throw new Error('Not signed in');
      return toggleBookmark({
        uid: profile.uid,
        courseId,
        questionId: q.id,
        stemPreview: q.stemPreview,
        currentlyBookmarked: bookmarkedIds.has(q.id),
      });
    },
    onSuccess: async (saved) => {
      await qc.invalidateQueries({ queryKey: ['my-bookmarks', profile?.uid, courseId] });
      pushToast(saved ? 'Specimen bookmarked.' : 'Bookmark removed.', 'info');
    },
    onError: (err) => {
      pushToast(err instanceof Error ? err.message : 'Unable to update bookmark.', 'error');
    },
  });

  const saveNoteMutation = useMutation({
    mutationFn: async () => {
      if (!profile || !inspectQuestion) throw new Error('No specimen selected');
      await upsertStudyNote({
        uid: profile.uid,
        courseId,
        questionId: inspectQuestion.id,
        text: noteDraft,
      });
    },
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['my-notes', profile?.uid, courseId] });
      pushToast('Study note saved.', 'success');
    },
    onError: (err) => {
      pushToast(err instanceof Error ? err.message : 'Unable to save note.', 'error');
    },
  });

  const startAttemptMutation = useMutation({
    mutationFn: (assessmentId: string) => startOrResumeAttempt(assessmentId),
    onSuccess: (state) => {
      navigate(`/student/exams/${encodeURIComponent(state.attemptId)}`);
    },
    onError: (err) => {
      pushToast(err instanceof Error ? err.message : 'Unable to start assessment.', 'error');
    },
  });

  const course = useMemo(
    () => (coursesQuery.data ?? []).find((c) => c.id === courseId),
    [coursesQuery.data, courseId]
  );

  const orderedNodes = useMemo(() => sortHierarchy(nodesQuery.data ?? []), [nodesQuery.data]);
  const publishedQuestions = publishedQuery.data ?? [];

  const filteredQuestions = useMemo(() => {
    if (selectedNodeId === 'all') return publishedQuestions;
    return publishedQuestions.filter((q) => q.nodeIds.includes(selectedNodeId));
  }, [publishedQuestions, selectedNodeId]);

  useEffect(() => {
    if (!inspectQuestion || !inspectQuestion.publishedVersion) {
      setActiveVersion(null);
      setSignedUrls({});
      setNoteDraft('');
      return;
    }

    setNoteDraft(notesByQuestion.get(inspectQuestion.id) ?? '');

    let cancelled = false;
    setLoadingSpecimen(true);
    setActiveImageIdx(0);

    void (async () => {
      try {
        const ver = await getPublishedVersionForStudent(inspectQuestion.id, inspectQuestion.publishedVersion!);
        if (cancelled) return;
        setActiveVersion(ver);
        if (ver && ver.imageIds.length > 0) {
          const urls = await signImageUrls(ver.imageIds);
          if (!cancelled) setSignedUrls(urls);
        } else {
          setSignedUrls({});
        }
      } finally {
        if (!cancelled) setLoadingSpecimen(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [inspectQuestion, notesByQuestion]);

  if (coursesQuery.isLoading || enrollmentsQuery.isLoading) {
    return <Card className="p-8 text-sm text-[var(--ink-muted)]">Loading course details…</Card>;
  }

  if (!course) {
    return (
      <EmptyState
        title="Course not found"
        description="This course may be archived or unavailable."
        action={
          <Link to="/student/courses">
            <Button variant="secondary">Return to courses</Button>
          </Link>
        }
      />
    );
  }

  if (!isEnrolled) {
    return (
      <EmptyState
        title="Enrolment required"
        description="You must be enrolled in this course to view its syllabus and published specimens."
        action={
          <Link to="/student/courses">
            <Button variant="secondary">Go to course catalogue</Button>
          </Link>
        }
      />
    );
  }

  const currentImgId = activeVersion?.imageIds[activeImageIdx];
  const currentImgUrls = currentImgId ? signedUrls[currentImgId] : undefined;
  const currentImgAnnotations =
    activeVersion?.annotations.filter((a) => !currentImgId || a.imageId === currentImgId) ?? [];

  return (
    <div className="space-y-6">
      <div className="space-y-3 pb-4 border-b border-[var(--border)]">
        <Link
          to="/student/courses"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--ink-muted)] hover:text-[var(--ink)]"
        >
          <ArrowLeft className="w-3.5 h-3.5" strokeWidth={1.5} />
          Back to courses
        </Link>
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
          <div className="space-y-1">
            <p className="small-caps-label text-[var(--gold-ink)]">{course.code || 'Academic Course'}</p>
            <h1 className="text-2xl sm:text-3xl text-[var(--ink)]">{course.name}</h1>
            {course.description && (
              <p className="text-sm text-[var(--ink-muted)] max-w-2xl">{course.description}</p>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {publishedQuestions.length > 0 && (
              <Link
                to={
                  selectedNodeId !== 'all'
                    ? `/student/courses/${encodeURIComponent(courseId)}/revision?mode=topic&nodeId=${encodeURIComponent(selectedNodeId)}`
                    : `/student/courses/${encodeURIComponent(courseId)}/revision`
                }
              >
                <Button size="sm" className="min-h-[40px]">
                  <Play className="w-3.5 h-3.5" />
                  Revision Mode ({filteredQuestions.length})
                </Button>
              </Link>
            )}
            <Link to="/student/progress">
              <Button size="sm" variant="secondary" className="min-h-[40px]">
                <TrendingUp className="w-3.5 h-3.5" />
                My Progress
              </Button>
            </Link>
          </div>
        </div>
      </div>

      {/* Timed Spot Assessments Section */}
      <section className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-lg font-medium text-[var(--ink)] flex items-center gap-2">
            <ClipboardCheck className="w-4 h-4 text-[var(--gold)]" strokeWidth={1.5} />
            Timed Spot Assessments
          </h2>
          <span className="text-xs font-mono-num text-[var(--ink-muted)]">
            {(assessmentsQuery.data ?? []).length} published
          </span>
        </div>

        {assessmentsQuery.isLoading ? (
          <Card className="p-4 text-sm text-[var(--ink-muted)]">Checking published assessments…</Card>
        ) : (assessmentsQuery.data ?? []).length === 0 ? (
          <Card className="p-4 text-sm text-[var(--ink-muted)]">
            No published spot tests are open for this course yet.
          </Card>
        ) : (
          <div className="space-y-3">
            {(assessmentsQuery.data ?? []).map((asm) => {
              const allMyAttempts = (attemptsQuery.data ?? []).filter((a) => a.assessmentId === asm.id);
              const activeAttempt = allMyAttempts.find((a) => a.status === 'in_progress');
              const completedAttempts = allMyAttempts.filter((a) => a.status !== 'in_progress');
              const latestCompleted = completedAttempts[0] ?? null;

              const nowMs = Date.now();
              const openMs = asm.openAt ? Date.parse(asm.openAt) : null;
              const closeMs = asm.closeAt ? Date.parse(asm.closeAt) : null;
              const notOpenYet = openMs !== null && Number.isFinite(openMs) && nowMs < openMs;
              const windowClosed = closeMs !== null && Number.isFinite(closeMs) && nowMs > closeMs;
              const cohortBlocked =
                !isStaff &&
                asm.cohortIds.length > 0 &&
                (!myEnrollment?.cohortId || !asm.cohortIds.includes(myEnrollment.cohortId));
              const maxReached = allMyAttempts.length >= (asm.config.maxAttempts ?? 1);
              const canStartNew = !activeAttempt && !notOpenYet && !windowClosed && !cohortBlocked && !maxReached;

              return (
                <Card key={asm.id} className="p-4 sm:p-5 space-y-3">
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                    <div className="space-y-1 min-w-0">
                      <p className="small-caps-label text-[var(--gold-ink)]">
                        {asm.questionCount} stations · {asm.config.secondsPerQuestion}s/station ·{' '}
                        {asm.totalMarks} marks
                      </p>
                      <h3 className="text-base sm:text-lg font-medium text-[var(--ink)]">{asm.title}</h3>
                      {asm.description && (
                        <p className="text-xs sm:text-sm text-[var(--ink-muted)] line-clamp-2">
                          {asm.description}
                        </p>
                      )}
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-1 text-xs text-[var(--ink-muted)] font-mono-num">
                        <span className="inline-flex items-center gap-1">
                          <Clock className="w-3.5 h-3.5" strokeWidth={1.5} />
                          {asm.config.allowBackNavigation ? 'Free navigation' : 'Forward-only'}
                        </span>
                        <span>
                          Attempts: {allMyAttempts.length} / {asm.config.maxAttempts}
                        </span>
                        {asm.closeAt && (
                          <span>Closes {new Date(asm.closeAt).toLocaleString()}</span>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 shrink-0">
                      {activeAttempt && (
                        <Link to={`/student/exams/${encodeURIComponent(activeAttempt.id)}`}>
                          <Button className="w-full sm:w-auto min-h-[44px]">
                            <RotateCw className="w-4 h-4" />
                            Resume Attempt
                          </Button>
                        </Link>
                      )}
                      {canStartNew && (
                        <Button
                          className="w-full sm:w-auto min-h-[44px]"
                          onClick={() => startAttemptMutation.mutate(asm.id)}
                          loading={startAttemptMutation.isPending}
                        >
                          <Play className="w-4 h-4" />
                          {completedAttempts.length > 0 ? 'Start New Attempt' : 'Start Assessment'}
                        </Button>
                      )}
                      {latestCompleted && (
                        <Link to={`/student/results/${encodeURIComponent(latestCompleted.id)}`}>
                          <Button variant="secondary" className="w-full sm:w-auto min-h-[44px]">
                            View Results ({latestCompleted.resultSummary?.score ?? 0}/
                            {latestCompleted.resultSummary?.maxScore ?? asm.totalMarks})
                          </Button>
                        </Link>
                      )}
                    </div>
                  </div>

                  {(notOpenYet || windowClosed || cohortBlocked) && !activeAttempt && (
                    <p className="text-xs text-[var(--crimson)]">
                      {cohortBlocked
                        ? 'Restricted to assigned student cohorts.'
                        : notOpenYet
                          ? `Assessment opens ${new Date(asm.openAt!).toLocaleString()}.`
                          : 'Assessment window has closed.'}
                    </p>
                  )}
                </Card>
              );
            })}
          </div>
        )}
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Syllabus Tree */}
        <Card className="lg:col-span-4 p-4 space-y-3">
          <div className="flex items-center justify-between pb-2 border-b border-[var(--border)]">
            <span className="small-caps-label flex items-center gap-1.5">
              <FolderTree className="w-3.5 h-3.5" strokeWidth={1.5} />
              Syllabus Topics
            </span>
          </div>

          <div className="space-y-1">
            <button
              type="button"
              onClick={() => setSelectedNodeId('all')}
              className={`w-full flex items-center justify-between px-3 py-2 rounded-[6px] text-sm text-left transition-colors ${
                selectedNodeId === 'all'
                  ? 'bg-[var(--navy)] text-white font-medium'
                  : 'text-[var(--ink)] hover:bg-[var(--bg-subtle)]'
              }`}
            >
              <span>All topics</span>
              <span className="text-xs font-mono-num opacity-80">{publishedQuestions.length}</span>
            </button>

            {orderedNodes.map((node) => {
              const count = publishedQuestions.filter((q) => q.nodeIds.includes(node.id)).length;
              const active = selectedNodeId === node.id;
              return (
                <button
                  key={node.id}
                  type="button"
                  onClick={() => setSelectedNodeId(node.id)}
                  style={{ paddingLeft: `${12 + node.depth * 14}px` }}
                  className={`w-full flex items-center justify-between pr-3 py-2 rounded-[6px] text-sm text-left transition-colors ${
                    active
                      ? 'bg-[var(--navy)] text-white font-medium'
                      : 'text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle)]'
                  }`}
                >
                  <span className="truncate">{node.name}</span>
                  <span className="text-xs font-mono-num opacity-75 ml-2">{count}</span>
                </button>
              );
            })}
          </div>
        </Card>

        {/* Published Questions */}
        <div className="lg:col-span-8 space-y-4">
          {publishedQuery.isLoading ? (
            <Card className="p-8 text-sm text-[var(--ink-muted)]">Loading published items…</Card>
          ) : filteredQuestions.length === 0 ? (
            <EmptyState
              title="No published spot questions yet"
              description="Only items approved and explicitly published by faculty appear here. Draft, awaiting-verification, and unpublished items remain hidden from students."
            />
          ) : (
            <div className="space-y-3">
              {filteredQuestions.map((q) => (
                <Card key={q.id} interactive className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="space-y-1.5 min-w-0">
                    <div className="flex items-center gap-2 text-xs text-[var(--ink-muted)]">
                      <span className="small-caps-label text-[var(--forest)]">Published</span>
                      <span className="font-mono-num">v{q.publishedVersion}</span>
                      {q.difficulty && <span className="capitalize">· {q.difficulty}</span>}
                    </div>
                    <p className="text-base text-[var(--ink)] font-medium line-clamp-2">
                      {q.stemPreview || 'Spot specimen item'}
                    </p>
                    {q.tags.length > 0 && (
                      <p className="text-xs text-[var(--ink-muted)] truncate">
                        Tags: {q.tags.join(', ')}
                      </p>
                    )}
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => void toggleBookmarkMutation.mutateAsync(q)}
                      aria-label={bookmarkedIds.has(q.id) ? 'Remove bookmark' : 'Bookmark item'}
                      className="h-9 w-9 inline-flex items-center justify-center rounded-[6px] border border-[var(--border)] text-[var(--ink-muted)] hover:border-[var(--gold)]"
                    >
                      <BookmarkIcon
                        className={`w-4 h-4 ${
                          bookmarkedIds.has(q.id) ? 'fill-[var(--gold)] text-[var(--gold)]' : ''
                        }`}
                        strokeWidth={1.5}
                      />
                    </button>
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => setInspectQuestion(q)}
                    >
                      <Eye className="w-3.5 h-3.5" strokeWidth={1.5} />
                      Inspect item
                    </Button>
                  </div>
                </Card>
              ))}
            </div>
          )}
        </div>
      </div>

      <Modal
        open={Boolean(inspectQuestion)}
        onClose={() => setInspectQuestion(null)}
        title="Published Specimen Preview"
        description={
          inspectQuestion
            ? `Version v${inspectQuestion.publishedVersion} · Answer keys are withheld server-side.`
            : undefined
        }
        maxWidthClass="max-w-3xl"
      >
        {loadingSpecimen ? (
          <div className="py-12 text-center text-sm text-[var(--ink-muted)]">Loading specimen version…</div>
        ) : !activeVersion ? (
          <div className="py-8 text-center text-sm text-[var(--crimson)]">
            Unable to load published version.
          </div>
        ) : (
          <div className="space-y-5">
            {currentImgUrls ? (
              <div className="space-y-2">
                <ImageViewer
                  src={currentImgUrls.zoom || currentImgUrls.display}
                  alt="Course specimen"
                  annotations={currentImgAnnotations}
                  className="h-80 sm:h-96"
                  watermarkText={profile?.email}
                />
                {activeVersion.imageIds.length > 1 && (
                  <div className="flex items-center gap-2 flex-wrap">
                    {activeVersion.imageIds.map((imgId, idx) => (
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
                        Image {idx + 1}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <div className="p-4 rounded-[6px] border border-[var(--border)] text-xs text-[var(--ink-muted)]">
                No signed image available for this item.
              </div>
            )}

            {activeVersion.stem && (
              <div className="space-y-1">
                <p className="small-caps-label">Prompt</p>
                <p className="text-[17px] leading-relaxed text-[var(--ink)]">{activeVersion.stem}</p>
              </div>
            )}

            <div className="space-y-2.5">
              <p className="small-caps-label flex items-center gap-1.5">
                <BookOpen className="w-3.5 h-3.5" strokeWidth={1.5} />
                Questions ({activeVersion.parts.length} {activeVersion.parts.length === 1 ? 'part' : 'parts'})
              </p>
              {activeVersion.parts.map((part) => (
                <div
                  key={part.key}
                  className="p-3.5 rounded-[6px] border border-[var(--border)] bg-[var(--bg-paper)] space-y-1"
                >
                  <div className="flex items-center justify-between text-xs text-[var(--ink-muted)]">
                    <span className="font-semibold text-[var(--ink)]">{part.label}</span>
                    <span className="font-mono-num">
                      {part.marks} {part.marks === 1 ? 'mark' : 'marks'}
                    </span>
                  </div>
                  <p className="text-sm text-[var(--ink)]">{part.prompt}</p>
                </div>
              ))}
            </div>

            <div className="p-3 rounded-[6px] border border-[var(--border)] bg-[var(--bg-paper)] space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="small-caps-label text-[var(--ink)]">Private Study Note</p>
                {inspectQuestion && (
                  <div className="flex items-center gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      onClick={() => void toggleBookmarkMutation.mutateAsync(inspectQuestion)}
                    >
                      <BookmarkIcon
                        className={`w-3.5 h-3.5 ${
                          bookmarkedIds.has(inspectQuestion.id)
                            ? 'fill-[var(--gold)] text-[var(--gold)]'
                            : ''
                        }`}
                      />
                      {bookmarkedIds.has(inspectQuestion.id) ? 'Bookmarked' : 'Bookmark'}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      onClick={() =>
                        setDisputeTarget({
                          courseId,
                          questionId: inspectQuestion.id,
                          version: inspectQuestion.publishedVersion ?? 1,
                          partKey: activeVersion.parts[0]?.key,
                          partLabel: activeVersion.parts[0]?.label,
                          defaultKind: 'issue',
                        })
                      }
                    >
                      <Flag className="w-3.5 h-3.5" />
                      Report Issue
                    </Button>
                  </div>
                )}
              </div>
              <Textarea
                rows={2}
                value={noteDraft}
                onChange={(e) => setNoteDraft(e.target.value)}
                placeholder="Save a private revision reminder for this specimen…"
                maxLength={2000}
              />
              <div className="flex items-center justify-between gap-2">
                <Button
                  type="button"
                  size="sm"
                  disabled={!noteDraft.trim()}
                  loading={saveNoteMutation.isPending}
                  onClick={() => void saveNoteMutation.mutateAsync()}
                >
                  Save Note
                </Button>
                {inspectQuestion && (
                  <Link
                    to={`/student/courses/${encodeURIComponent(courseId)}/revision?questionId=${encodeURIComponent(inspectQuestion.id)}`}
                    className="text-xs font-medium text-[var(--navy)] dark:text-[var(--gold)] hover:underline"
                  >
                    Practise in Revision Mode
                  </Link>
                )}
              </div>
            </div>

            <div className="p-3 rounded-[6px] border border-[var(--border)] bg-[var(--bg-subtle)] flex items-center gap-2.5 text-xs text-[var(--ink-muted)]">
              <Lock className="w-4 h-4 text-[var(--gold)] shrink-0" strokeWidth={1.5} />
              <span>
                Answer keys and scoring rubrics are withheld here; use Revision Mode for untimed instant checking or start a timed assessment above.
              </span>
            </div>
          </div>
        )}
      </Modal>

      <DisputeModal target={disputeTarget} onClose={() => setDisputeTarget(null)} />
    </div>
  );
}
