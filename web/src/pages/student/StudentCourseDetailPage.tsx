import React, { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, BookOpen, Eye, FolderTree, Lock } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import {
  getPublishedVersionForStudent,
  listCourses,
  listMyEnrollments,
  listPublishedQuestionsForCourse,
  listTaxonomyNodes,
  signImageUrls,
} from '@/lib/dataService';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Modal } from '@/components/ui/Modal';
import { EmptyState } from '@/components/ui/EmptyState';
import { ImageViewer } from '@/components/ui/ImageViewer';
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

  const [selectedNodeId, setSelectedNodeId] = useState<string>('all');
  const [inspectQuestion, setInspectQuestion] = useState<Question | null>(null);
  const [activeVersion, setActiveVersion] = useState<QuestionVersion | null>(null);
  const [activeImageIdx, setActiveImageIdx] = useState(0);
  const [signedUrls, setSignedUrls] = useState<Record<string, { thumb: string; display: string; zoom: string }>>({});
  const [loadingSpecimen, setLoadingSpecimen] = useState(false);

  const coursesQuery = useQuery({
    queryKey: ['student-courses'],
    queryFn: () => listCourses(true),
  });

  const enrollmentsQuery = useQuery({
    queryKey: ['my-enrollments', profile?.uid],
    queryFn: () => listMyEnrollments(profile!.uid),
    enabled: Boolean(profile?.uid),
  });

  const isEnrolled = useMemo(() => {
    if (!profile) return false;
    if (profile.role === 'superadmin' || profile.role === 'admin' || profile.role === 'reviewer') return true;
    return (enrollmentsQuery.data ?? []).some((e) => e.courseId === courseId && e.status === 'active');
  }, [profile, enrollmentsQuery.data, courseId]);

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
      return;
    }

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
  }, [inspectQuestion]);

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
            <p className="small-caps-label text-[var(--gold)]">{course.code || 'Academic Course'}</p>
            <h1 className="text-2xl sm:text-3xl text-[var(--ink)]">{course.name}</h1>
            {course.description && (
              <p className="text-sm text-[var(--ink-muted)] max-w-2xl">{course.description}</p>
            )}
          </div>
          <div className="text-xs text-[var(--ink-muted)] font-mono-num shrink-0">
            {publishedQuestions.length} published {publishedQuestions.length === 1 ? 'item' : 'items'}
          </div>
        </div>
      </div>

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
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => setInspectQuestion(q)}
                  >
                    <Eye className="w-3.5 h-3.5" strokeWidth={1.5} />
                    Inspect item
                  </Button>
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

            <div className="p-3 rounded-[6px] border border-[var(--border)] bg-[var(--bg-subtle)] flex items-center gap-2.5 text-xs text-[var(--ink-muted)]">
              <Lock className="w-4 h-4 text-[var(--gold)] shrink-0" strokeWidth={1.5} />
              <span>
                Answer keys and scoring rubrics are never transmitted to student clients. Timed spot-test mode is
                unlocked in the examination engine phase.
              </span>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
