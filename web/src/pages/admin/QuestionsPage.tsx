import React, { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowRight,
  CheckSquare,
  GitCompare,
  History,
  MapPin,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Square,
  Tags,
  Trash2,
} from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import {
  bulkAssignQuestionMetadata,
  bulkTransitionQuestions,
  createManualQuestion,
  createNewQuestionVersion,
  getQuestionDetailsForStaff,
  listCourseImages,
  listCourseQuestions,
  listCourses,
  listTaxonomyNodes,
  restoreQuestionVersion,
  signImageUrls,
  transitionQuestionStatus,
} from '@/lib/dataService';
import { Button } from '@/components/ui/Button';
import { Card, SectionHeader } from '@/components/ui/Card';
import { Input, Select, Textarea } from '@/components/ui/Input';
import { Modal } from '@/components/ui/Modal';
import { EmptyState } from '@/components/ui/EmptyState';
import { ImageViewer } from '@/components/ui/ImageViewer';
import { useToast } from '@/components/ui/Toast';
import type {
  AnswerKey,
  Difficulty,
  ImageAnnotation,
  Question,
  QuestionPart,
  QuestionStatus,
  QuestionVersion,
} from '@shared/types';

interface EditablePart {
  key: string;
  label: string;
  prompt: string;
  marks: number;
  mode: 'single' | 'any_of' | 'all_of';
  acceptedText: string; // newline or comma separated accepted answers
  typoTolerance: 0 | 1 | 2;
}

const DEFAULT_PARTS: EditablePart[] = [
  {
    key: 'A',
    label: 'Part A',
    prompt: 'Identify the structure marked 1.',
    marks: 1,
    mode: 'single',
    acceptedText: '',
    typoTolerance: 0,
  },
  {
    key: 'B',
    label: 'Part B',
    prompt: 'State one clinical significance or primary relation of this structure.',
    marks: 1,
    mode: 'any_of',
    acceptedText: '',
    typoTolerance: 0,
  },
];

const STATUS_LABELS: Record<QuestionStatus, string> = {
  draft: 'Draft',
  processing: 'Processing',
  awaiting_verification: 'Awaiting verification',
  approved: 'Approved',
  published: 'Published',
  archived: 'Archived',
};

export function QuestionsPage() {
  const { profile } = useAuth();
  const { pushToast } = useToast();
  const qc = useQueryClient();

  const isAdmin = profile?.role === 'superadmin' || profile?.role === 'admin';
  const [courseId, setCourseId] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | QuestionStatus>('all');
  const [nodeFilter, setNodeFilter] = useState('all');
  const [searchText, setSearchText] = useState('');

  // Editor modal state
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingQuestion, setEditingQuestion] = useState<Question | null>(null);
  const [stem, setStem] = useState('');
  const [selectedNodeIds, setSelectedNodeIds] = useState<string[]>([]);
  const [difficulty, setDifficulty] = useState<Difficulty>('medium');
  const [tagsText, setTagsText] = useState('');
  const [selectedImageId, setSelectedImageId] = useState('');
  const [annotations, setAnnotations] = useState<ImageAnnotation[]>([]);
  const [placeMode, setPlaceMode] = useState<'pin' | 'arrow' | null>(null);
  const [nextPinLabel, setNextPinLabel] = useState('1');
  const [parts, setParts] = useState<EditablePart[]>(DEFAULT_PARTS);
  const [explanation, setExplanation] = useState('');
  const [changeNote, setChangeNote] = useState('');

  // History / Diff modal state
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyDetail, setHistoryDetail] = useState<{
    question: Question;
    versions: QuestionVersion[];
    answerKeys: Record<number, AnswerKey>;
  } | null>(null);
  const [diffV1, setDiffV1] = useState<number>(1);
  const [diffV2, setDiffV2] = useState<number>(1);
  const [restoringVersion, setRestoringVersion] = useState<number | null>(null);

  // Bulk selection & tools state
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkMetaOpen, setBulkMetaOpen] = useState(false);
  const [bulkNodeId, setBulkNodeId] = useState('');
  const [bulkTagsText, setBulkTagsText] = useState('');

  const [signedUrls, setSignedUrls] = useState<
    Record<string, { thumb: string; display: string; zoom: string }>
  >({});

  const coursesQuery = useQuery({
    queryKey: ['courses'],
    queryFn: () => listCourses(false),
  });
  const activeCourse = useMemo(() => {
    const list = coursesQuery.data ?? [];
    return list.find((c) => c.id === courseId) ?? list[0] ?? null;
  }, [coursesQuery.data, courseId]);

  const nodesQuery = useQuery({
    queryKey: ['taxonomy', activeCourse?.id],
    queryFn: () => listTaxonomyNodes(activeCourse!.id, false),
    enabled: Boolean(activeCourse?.id),
  });

  const imagesQuery = useQuery({
    queryKey: ['images', activeCourse?.id],
    queryFn: () => listCourseImages(activeCourse!.id),
    enabled: Boolean(activeCourse?.id),
  });

  const questionsQuery = useQuery({
    queryKey: ['questions', activeCourse?.id],
    queryFn: () => listCourseQuestions(activeCourse!.id),
    enabled: Boolean(activeCourse?.id),
  });

  const images = useMemo(() => imagesQuery.data ?? [], [imagesQuery.data]);
  const nodes = useMemo(() => nodesQuery.data ?? [], [nodesQuery.data]);

  useEffect(() => {
    const ids = images.map((i) => i.id);
    if (ids.length === 0) {
      setSignedUrls({});
      return;
    }
    let cancelled = false;
    void signImageUrls(ids).then((urls) => {
      if (!cancelled) setSignedUrls(urls);
    });
    return () => {
      cancelled = true;
    };
  }, [images]);

  const filteredQuestions = useMemo(() => {
    const list = questionsQuery.data ?? [];
    return list.filter((q) => {
      if (statusFilter !== 'all' && q.status !== statusFilter) return false;
      if (nodeFilter !== 'all' && !q.nodeIds.includes(nodeFilter)) return false;
      if (searchText.trim()) {
        const s = searchText.trim().toLowerCase();
        const hay = `${q.stemPreview ?? ''} ${q.tags.join(' ')} ${q.id}`.toLowerCase();
        if (!hay.includes(s)) return false;
      }
      return true;
    });
  }, [questionsQuery.data, statusFilter, nodeFilter, searchText]);

  const openNewQuestion = () => {
    setEditingQuestion(null);
    setStem('');
    setSelectedNodeIds(nodes[0] ? [nodes[0].id] : []);
    setDifficulty('medium');
    setTagsText('');
    setSelectedImageId(images[0]?.id ?? '');
    setAnnotations([]);
    setPlaceMode(null);
    setNextPinLabel('1');
    setParts(DEFAULT_PARTS.map((p) => ({ ...p })));
    setExplanation('');
    setChangeNote('Initial manual creation');
    setEditorOpen(true);
  };

  const openEditNewVersion = async (q: Question) => {
    try {
      const detail = await getQuestionDetailsForStaff(q.id);
      const latest = detail.versions.find((v) => v.version === q.currentVersion) ?? detail.versions[0];
      const latestKey = latest ? detail.answerKeys[latest.version] : undefined;

      setEditingQuestion(q);
      setStem(latest?.stem ?? '');
      setSelectedNodeIds(q.nodeIds);
      setDifficulty(q.difficulty ?? 'medium');
      setTagsText(q.tags.join(', '));
      setSelectedImageId(latest?.imageIds[0] ?? '');
      setAnnotations(latest?.annotations ?? []);
      setPlaceMode(null);
      setNextPinLabel(String((latest?.annotations.length ?? 0) + 1));
      setParts(
        (latest?.parts ?? []).map((pt) => {
          const k = latestKey?.parts?.[pt.key];
          return {
            key: pt.key,
            label: pt.label,
            prompt: pt.prompt,
            marks: pt.marks,
            mode: k?.mode ?? 'single',
            acceptedText: (k?.accepted ?? []).map((a) => a.text).join('\n'),
            typoTolerance: k?.accepted?.[0]?.typoTolerance ?? 0,
          };
        })
      );
      setExplanation(latest?.explanation ?? '');
      setChangeNote('');
      setEditorOpen(true);
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Failed to load question.', 'error');
    }
  };

  const openHistory = async (q: Question) => {
    try {
      const detail = await getQuestionDetailsForStaff(q.id);
      setHistoryDetail(detail);
      const versionsDesc = detail.versions.map((v) => v.version);
      setDiffV2(versionsDesc[0] ?? 1);
      setDiffV1(versionsDesc[1] ?? versionsDesc[0] ?? 1);
      setHistoryOpen(true);
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Failed to load version history.', 'error');
    }
  };

  const saveQuestionMutation = useMutation({
    mutationFn: async () => {
      if (!profile || !activeCourse) throw new Error('Select a course first.');
      if (!selectedImageId) throw new Error('Select an image from the repository for this spot question.');

      const cleanParts: QuestionPart[] = parts.map((p) => ({
        key: p.key,
        label: p.label,
        prompt: p.prompt.trim(),
        marks: Number(p.marks) || 1,
      }));

      const answersByPart: Record<
        string,
        {
          mode: 'single' | 'any_of' | 'all_of';
          acceptedTexts: { text: string; typoTolerance: 0 | 1 | 2 }[];
        }
      > = {};

      for (const p of parts) {
        const lines = p.acceptedText
          .split(/[\n,]/)
          .map((s) => s.trim())
          .filter(Boolean);
        if (lines.length === 0) {
          throw new Error(`Enter at least one accepted answer for ${p.label}.`);
        }
        answersByPart[p.key] = {
          mode: p.mode,
          acceptedTexts: lines.map((text) => ({ text, typoTolerance: p.typoTolerance })),
        };
      }

      const payload = {
        courseId: activeCourse.id,
        nodeIds: selectedNodeIds,
        difficulty,
        tags: tagsText
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
        stem,
        imageIds: [selectedImageId],
        annotations,
        parts: cleanParts,
        answersByPart,
        explanation,
        changeNote,
      };

      if (editingQuestion) {
        const ver = await createNewQuestionVersion(editingQuestion.id, payload, profile);
        return { mode: 'version' as const, ver };
      }
      await createManualQuestion(payload, profile);
      return { mode: 'create' as const, ver: 1 };
    },
    onSuccess: async (res) => {
      await qc.invalidateQueries({ queryKey: ['questions', activeCourse?.id] });
      await qc.invalidateQueries({ queryKey: ['images', activeCourse?.id] });
      await qc.invalidateQueries({ queryKey: ['taxonomy', activeCourse?.id] });
      setEditorOpen(false);
      pushToast(
        res.mode === 'version'
          ? `Saved immutable Version ${res.ver}.`
          : 'Question created in Draft status.',
        'success'
      );
    },
    onError: (err) => {
      pushToast(err instanceof Error ? err.message : 'Failed to save question.', 'error');
    },
  });

  const handleTransition = async (q: Question, nextStatus: QuestionStatus) => {
    if (!profile || !activeCourse) return;
    try {
      await transitionQuestionStatus(q.id, nextStatus, profile, activeCourse.rightsConfirmed);
      await qc.invalidateQueries({ queryKey: ['questions', activeCourse.id] });
      pushToast(`Question moved to ${STATUS_LABELS[nextStatus]}.`, 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Status transition blocked.', 'error');
    }
  };

  const selectedQuestions = useMemo(() => {
    const idSet = new Set(selectedIds);
    return filteredQuestions.filter((q) => idSet.has(q.id));
  }, [filteredQuestions, selectedIds]);

  const allVisibleSelected =
    filteredQuestions.length > 0 && selectedQuestions.length === filteredQuestions.length;

  const toggleSelectAllVisible = () => {
    if (allVisibleSelected) {
      setSelectedIds([]);
    } else {
      setSelectedIds(filteredQuestions.map((q) => q.id));
    }
  };

  const toggleOne = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const handleBulkTransition = async (nextStatus: QuestionStatus) => {
    if (!profile || !activeCourse || selectedQuestions.length === 0) return;
    setBulkBusy(true);
    try {
      const res = await bulkTransitionQuestions(
        selectedQuestions,
        nextStatus,
        profile,
        activeCourse.rightsConfirmed
      );
      await qc.invalidateQueries({ queryKey: ['questions', activeCourse.id] });
      setSelectedIds([]);
      if (res.skipped.length > 0) {
        pushToast(
          `Updated ${res.succeeded} question(s); skipped ${res.skipped.length} (${res.skipped[0]?.reason ?? ''}).`,
          res.succeeded > 0 ? 'info' : 'error'
        );
      } else {
        pushToast(`Moved ${res.succeeded} question(s) to ${STATUS_LABELS[nextStatus]}.`, 'success');
      }
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Bulk transition failed.', 'error');
    } finally {
      setBulkBusy(false);
    }
  };

  const handleBulkMetadataSave = async () => {
    if (!profile || !activeCourse || selectedQuestions.length === 0) return;
    const addTags = bulkTagsText
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (!bulkNodeId && addTags.length === 0) {
      pushToast('Select a topic node or enter tags to apply.', 'error');
      return;
    }
    setBulkBusy(true);
    try {
      const updated = await bulkAssignQuestionMetadata(
        activeCourse.id,
        selectedQuestions,
        {
          ...(bulkNodeId ? { nodeId: bulkNodeId } : {}),
          ...(addTags.length > 0 ? { addTags } : {}),
        },
        profile
      );
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['questions', activeCourse.id] }),
        qc.invalidateQueries({ queryKey: ['taxonomy', activeCourse.id] }),
      ]);
      setBulkMetaOpen(false);
      setBulkTagsText('');
      setSelectedIds([]);
      pushToast(`Updated metadata for ${updated} question(s).`, 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Bulk update failed.', 'error');
    } finally {
      setBulkBusy(false);
    }
  };

  const handleRestoreVersion = async (versionNumber: number) => {
    if (!profile || !historyDetail || !activeCourse) return;
    setRestoringVersion(versionNumber);
    try {
      const newVer = await restoreQuestionVersion(historyDetail.question.id, versionNumber, profile);
      const refreshed = await getQuestionDetailsForStaff(historyDetail.question.id);
      setHistoryDetail(refreshed);
      setDiffV2(newVer);
      setDiffV1(versionNumber);
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['questions', activeCourse.id] }),
        qc.invalidateQueries({ queryKey: ['images', activeCourse.id] }),
      ]);
      pushToast(`Restored v${versionNumber} as immutable Version ${newVer}.`, 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Could not restore version.', 'error');
    } finally {
      setRestoringVersion(null);
    }
  };

  const selectedImgObj = images.find((i) => i.id === selectedImageId);
  const v1Obj = historyDetail?.versions.find((v) => v.version === diffV1);
  const v2Obj = historyDetail?.versions.find((v) => v.version === diffV2);

  return (
    <div className="space-y-6">
      <SectionHeader
        kicker="Assessment Authoring"
        title="Question Bank"
        description="Author spot-test questions with SVG annotations, immutable versioning, and verified publishing workflow."
        action={
          activeCourse && (
            <Button onClick={openNewQuestion} disabled={images.length === 0}>
              <Plus className="w-4 h-4" />
              New Spot Question
            </Button>
          )
        }
      />

      {activeCourse && !activeCourse.rightsConfirmed && (
        <div className="flex items-start gap-2.5 p-3.5 rounded-[6px] border border-[var(--amber)]/50 bg-[var(--amber)]/10 text-sm text-[var(--amber)]">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>
            Content rights for <strong>{activeCourse.name}</strong> are not yet confirmed. Confirm rights in{' '}
            <em>Courses &amp; Taxonomy</em> before publishing questions.
          </span>
        </div>
      )}

      <Card className="p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 items-end">
        <Select
          label="Course"
          value={activeCourse?.id ?? ''}
          onChange={(e) => setCourseId(e.target.value)}
        >
          {(coursesQuery.data ?? []).map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </Select>

        <Select
          label="Topic node"
          value={nodeFilter}
          onChange={(e) => setNodeFilter(e.target.value)}
        >
          <option value="all">All topics</option>
          {nodes.map((n) => (
            <option key={n.id} value={n.id}>
              {'— '.repeat(n.depth)}
              {n.name}
            </option>
          ))}
        </Select>

        <Select
          label="Lifecycle status"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as 'all' | QuestionStatus)}
        >
          <option value="all">All statuses</option>
          <option value="draft">Draft</option>
          <option value="awaiting_verification">Awaiting verification</option>
          <option value="approved">Approved</option>
          <option value="published">Published</option>
          <option value="archived">Archived</option>
        </Select>

        <div className="relative">
          <Input
            label="Search"
            value={searchText}
            onChange={(e) => setSearchText(e.target.value)}
            placeholder="Stem, tag, ID…"
          />
          <Search className="w-4 h-4 text-[var(--ink-muted)] absolute right-3 bottom-3.5 pointer-events-none" />
        </div>
      </Card>

      {!activeCourse ? (
        <EmptyState
          title="No course available"
          description="Create a course and upload at least one image first."
        />
      ) : images.length === 0 ? (
        <EmptyState
          title="Upload an image before authoring"
          description="Spot questions require an image from the Image Repository. Upload an image in Image Repository first."
        />
      ) : questionsQuery.isLoading ? (
        <Card className="p-8 text-sm text-[var(--ink-muted)]">Loading questions…</Card>
      ) : filteredQuestions.length === 0 ? (
        <EmptyState
          title="No questions in this view"
          description="Create a manual spot question with annotations, accepted answers, and version tracking."
          action={
            <Button onClick={openNewQuestion}>
              <Plus className="w-4 h-4" />
              Create First Question
            </Button>
          }
        />
      ) : (
        <div className="space-y-3">
          {/* Bulk Action Bar */}
          <Card className="p-3 flex flex-wrap items-center justify-between gap-3 bg-[var(--bg-subtle)]">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={toggleSelectAllVisible}
                className="inline-flex items-center gap-2 text-xs font-medium text-[var(--ink)] hover:text-[var(--navy)] dark:hover:text-[var(--gold)]"
              >
                {allVisibleSelected ? (
                  <CheckSquare className="w-4 h-4 text-[var(--navy)] dark:text-[var(--gold)]" />
                ) : (
                  <Square className="w-4 h-4 text-[var(--ink-muted)]" />
                )}
                <span>{allVisibleSelected ? 'Deselect all' : `Select all (${filteredQuestions.length})`}</span>
              </button>
              {selectedQuestions.length > 0 && (
                <span className="text-xs font-mono-num text-[var(--ink-muted)]">
                  · {selectedQuestions.length} selected
                </span>
              )}
            </div>

            {selectedQuestions.length > 0 && (
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={bulkBusy}
                  onClick={() => void handleBulkTransition('awaiting_verification')}
                >
                  Submit Review
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={bulkBusy}
                  onClick={() => void handleBulkTransition('approved')}
                >
                  Approve
                </Button>
                {isAdmin && (
                  <>
                    <Button
                      size="sm"
                      disabled={bulkBusy}
                      onClick={() => void handleBulkTransition('published')}
                    >
                      Publish
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={bulkBusy}
                      onClick={() => void handleBulkTransition('archived')}
                    >
                      Archive
                    </Button>
                  </>
                )}
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={bulkBusy}
                  onClick={() => {
                    setBulkNodeId(nodes[0]?.id ?? '');
                    setBulkMetaOpen(true);
                  }}
                >
                  <Tags className="w-3.5 h-3.5" />
                  Tag / Topic
                </Button>
              </div>
            )}
          </Card>

          {filteredQuestions.map((q) => {
            const nodeNames = q.nodeIds
              .map((id) => nodes.find((n) => n.id === id)?.name)
              .filter(Boolean)
              .join(', ');
            const isChecked = selectedIds.includes(q.id);
            const statusTone =
              q.status === 'published'
                ? 'text-[var(--forest)]'
                : q.status === 'approved'
                ? 'text-[var(--navy)] dark:text-[var(--gold)]'
                : q.status === 'archived'
                ? 'text-[var(--ink-muted)]'
                : 'text-[var(--amber)]';

            return (
              <Card
                key={q.id}
                className={`p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4 ${
                  isChecked ? 'border-[var(--gold)]' : ''
                }`}
              >
                <div className="flex items-start gap-3 min-w-0">
                  <button
                    type="button"
                    onClick={() => toggleOne(q.id)}
                    aria-label={`Select question ${q.id}`}
                    className="mt-1 shrink-0 text-[var(--ink-muted)] hover:text-[var(--ink)]"
                  >
                    {isChecked ? (
                      <CheckSquare className="w-4 h-4 text-[var(--navy)] dark:text-[var(--gold)]" />
                    ) : (
                      <Square className="w-4 h-4" />
                    )}
                  </button>
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--ink-muted)]">
                      <span className={`font-semibold ${statusTone}`}>{STATUS_LABELS[q.status]}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono-num">
                        v{q.currentVersion}
                        {q.publishedVersion ? ` (live v${q.publishedVersion})` : ''}
                      </span>
                      {nodeNames && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>{nodeNames}</span>
                        </>
                      )}
                      {q.difficulty && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="capitalize">{q.difficulty}</span>
                        </>
                      )}
                    </div>
                    <p className="text-base font-medium text-[var(--ink)] truncate">
                      {q.stemPreview || 'Spot Identification Question'}
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <Button size="sm" variant="secondary" onClick={() => void openEditNewVersion(q)}>
                    <Pencil className="w-3.5 h-3.5" />
                    New Version
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => void openHistory(q)}>
                    <History className="w-3.5 h-3.5" />
                    Versions
                  </Button>

                  {q.status === 'draft' && (
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => void handleTransition(q, 'awaiting_verification')}
                    >
                      Submit for Review
                    </Button>
                  )}
                  {q.status === 'awaiting_verification' && (
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => void handleTransition(q, 'approved')}
                    >
                      Approve
                    </Button>
                  )}
                  {q.status === 'approved' && isAdmin && (
                    <Button size="sm" onClick={() => void handleTransition(q, 'published')}>
                      Publish
                    </Button>
                  )}
                  {q.status === 'published' && isAdmin && (
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => void handleTransition(q, 'archived')}
                    >
                      Archive
                    </Button>
                  )}
                  {q.status === 'archived' && isAdmin && (
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => void handleTransition(q, 'draft')}
                    >
                      Restore to Draft
                    </Button>
                  )}
                </div>
              </Card>
            );
          })}
        </div>
      )}

      {/* Manual Question Builder / New Version Modal */}
      <Modal
        open={editorOpen}
        onClose={() => setEditorOpen(false)}
        title={
          editingQuestion
            ? `Create Immutable Version ${(editingQuestion.currentVersion ?? 1) + 1}`
            : 'Create Manual Spot Question'
        }
        description={
          editingQuestion
            ? 'Previous versions remain permanently immutable for historical attempt integrity.'
            : 'New questions start as Draft and remain invisible to students until published.'
        }
        maxWidthClass="max-w-5xl"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void saveQuestionMutation.mutateAsync();
          }}
          className="grid grid-cols-1 lg:grid-cols-12 gap-6"
        >
          {/* Left: Image & SVG Annotation Editor */}
          <div className="lg:col-span-6 space-y-3">
            <Select
              label="Specimen image"
              value={selectedImageId}
              onChange={(e) => setSelectedImageId(e.target.value)}
            >
              {images.map((img) => (
                <option key={img.id} value={img.id}>
                  {img.rights.ownerOrSource || img.id} ({img.width}×{img.height})
                </option>
              ))}
            </Select>

            {selectedImgObj && signedUrls[selectedImgObj.id]?.display && (
              <div className="space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <Input
                    value={nextPinLabel}
                    onChange={(e) => setNextPinLabel(e.target.value)}
                    placeholder="Label"
                    className="!w-20 !h-9 text-xs"
                  />
                  <Button
                    type="button"
                    size="sm"
                    variant={placeMode === 'pin' ? 'primary' : 'secondary'}
                    onClick={() => setPlaceMode((m) => (m === 'pin' ? null : 'pin'))}
                  >
                    <MapPin className="w-3.5 h-3.5" />
                    {placeMode === 'pin' ? 'Click image to place pin' : 'Place Pin'}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant={placeMode === 'arrow' ? 'primary' : 'secondary'}
                    onClick={() => setPlaceMode((m) => (m === 'arrow' ? null : 'arrow'))}
                  >
                    <ArrowRight className="w-3.5 h-3.5" />
                    {placeMode === 'arrow' ? 'Click start then tip' : 'Place Arrow'}
                  </Button>
                </div>

                <ImageViewer
                  src={signedUrls[selectedImgObj.id]!.display}
                  alt={selectedImgObj.rights.ownerOrSource || 'Specimen'}
                  annotations={annotations}
                  interactivePlaceMode={placeMode}
                  onPlaceAnnotation={(coords) => {
                    const label = nextPinLabel.trim() || String(annotations.length + 1);
                    setAnnotations((prev) => [
                      ...prev,
                      {
                        id: `ann_${Date.now()}`,
                        imageId: selectedImgObj.id,
                        type: placeMode ?? 'pin',
                        label,
                        x: coords.x,
                        y: coords.y,
                        ...(coords.x2 !== undefined ? { x2: coords.x2, y2: coords.y2 } : {}),
                      },
                    ]);
                    const numeric = Number(label);
                    if (Number.isFinite(numeric)) setNextPinLabel(String(numeric + 1));
                    setPlaceMode(null);
                  }}
                  className="h-80"
                />

                {annotations.length > 0 && (
                  <div className="flex flex-wrap gap-2 pt-1">
                    {annotations.map((a) => (
                      <button
                        key={a.id}
                        type="button"
                        onClick={() => setAnnotations((prev) => prev.filter((x) => x.id !== a.id))}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs rounded-[6px] border border-[var(--border)] bg-[var(--bg-subtle)] hover:border-[var(--crimson)]"
                      >
                        <span>
                          {a.type} {a.label}
                        </span>
                        <Trash2 className="w-3 h-3 text-[var(--crimson)]" />
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Right: Question Stem, Taxonomy, Parts, Answer Keys */}
          <div className="lg:col-span-6 space-y-4">
            <Input
              label="Question stem / context"
              value={stem}
              onChange={(e) => setStem(e.target.value)}
              placeholder="Examine the marked anatomical specimen."
              required
            />

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Select
                label="Primary taxonomy topic"
                value={selectedNodeIds[0] ?? ''}
                onChange={(e) => setSelectedNodeIds(e.target.value ? [e.target.value] : [])}
              >
                <option value="">Unassigned</option>
                {nodes.map((n) => (
                  <option key={n.id} value={n.id}>
                    {'— '.repeat(n.depth)}
                    {n.name}
                  </option>
                ))}
              </Select>

              <Select
                label="Difficulty"
                value={difficulty}
                onChange={(e) => setDifficulty(e.target.value as Difficulty)}
              >
                <option value="easy">Easy</option>
                <option value="medium">Medium</option>
                <option value="hard">Hard</option>
              </Select>
            </div>

            <div className="space-y-3">
              {parts.map((part, idx) => (
                <Card key={part.key} className="p-3.5 space-y-2.5 bg-[var(--bg-paper)]">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-[var(--ink)]">{part.label}</span>
                    <div className="flex items-center gap-2">
                      <Select
                        value={part.mode}
                        onChange={(e) => {
                          const mode = e.target.value as 'single' | 'any_of' | 'all_of';
                          setParts((prev) => prev.map((p, i) => (i === idx ? { ...p, mode } : p)));
                        }}
                        className="!h-8 text-xs !w-28"
                      >
                        <option value="single">Single</option>
                        <option value="any_of">Any of</option>
                        <option value="all_of">All of</option>
                      </Select>
                      <Select
                        value={String(part.typoTolerance)}
                        onChange={(e) => {
                          const tol = Number(e.target.value) as 0 | 1 | 2;
                          setParts((prev) =>
                            prev.map((p, i) => (i === idx ? { ...p, typoTolerance: tol } : p))
                          );
                        }}
                        className="!h-8 text-xs !w-32"
                      >
                        <option value="0">0 typos (exact)</option>
                        <option value="1">1 edit tolerance</option>
                        <option value="2">2 edits tolerance</option>
                      </Select>
                    </div>
                  </div>
                  <Input
                    label="Prompt"
                    value={part.prompt}
                    onChange={(e) => {
                      const val = e.target.value;
                      setParts((prev) => prev.map((p, i) => (i === idx ? { ...p, prompt: val } : p)));
                    }}
                    required
                  />
                  <Textarea
                    label="Accepted answers & synonyms (one per line or comma-separated)"
                    rows={2}
                    value={part.acceptedText}
                    onChange={(e) => {
                      const val = e.target.value;
                      setParts((prev) =>
                        prev.map((p, i) => (i === idx ? { ...p, acceptedText: val } : p))
                      );
                    }}
                    placeholder="e.g., Brachial plexus"
                    required
                  />
                </Card>
              ))}
            </div>

            <Textarea
              label="Post-exam explanation"
              rows={2}
              value={explanation}
              onChange={(e) => setExplanation(e.target.value)}
              placeholder="Concise anatomical teaching note shown in revision mode…"
              required
            />

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Input
                label="Tags (comma-separated)"
                value={tagsText}
                onChange={(e) => setTagsText(e.target.value)}
                placeholder="thorax, heart"
              />
              <Input
                label="Version change note"
                value={changeNote}
                onChange={(e) => setChangeNote(e.target.value)}
                placeholder="Reason for this version"
                required={Boolean(editingQuestion)}
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="secondary" onClick={() => setEditorOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" loading={saveQuestionMutation.isPending}>
                {editingQuestion ? 'Save New Version' : 'Create Draft Question'}
              </Button>
            </div>
          </div>
        </form>
      </Modal>

      {/* Version History & Diff Modal */}
      <Modal
        open={historyOpen}
        onClose={() => setHistoryOpen(false)}
        title="Immutable Version History & Diff"
        description={historyDetail?.question.stemPreview || ''}
        maxWidthClass="max-w-4xl"
      >
        {historyDetail && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Select
                label="Compare Version A"
                value={String(diffV1)}
                onChange={(e) => setDiffV1(Number(e.target.value))}
              >
                {historyDetail.versions.map((v) => (
                  <option key={v.version} value={v.version}>
                    v{v.version} — {v.changeNote}
                  </option>
                ))}
              </Select>
              <Select
                label="Compare Version B"
                value={String(diffV2)}
                onChange={(e) => setDiffV2(Number(e.target.value))}
              >
                {historyDetail.versions.map((v) => (
                  <option key={v.version} value={v.version}>
                    v{v.version} — {v.changeNote}
                  </option>
                ))}
              </Select>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {[v1Obj, v2Obj].map((ver, idx) => (
                <Card key={idx} className="p-4 space-y-2 text-sm">
                  <div className="flex items-center justify-between border-b border-[var(--border)] pb-2 gap-2">
                    <span className="font-semibold flex items-center gap-1.5">
                      <GitCompare className="w-4 h-4 text-[var(--gold)]" />
                      Version {ver?.version ?? '—'}
                    </span>
                    <div className="flex items-center gap-2">
                      <span className="text-xs text-[var(--ink-muted)] truncate max-w-[160px]">
                        {ver?.changeNote}
                      </span>
                      {ver && ver.version !== historyDetail.question.currentVersion && (
                        <Button
                          size="sm"
                          variant="secondary"
                          loading={restoringVersion === ver.version}
                          onClick={() => void handleRestoreVersion(ver.version)}
                        >
                          <RotateCcw className="w-3 h-3" />
                          Restore
                        </Button>
                      )}
                    </div>
                  </div>
                  <p>
                    <strong>Stem:</strong> {ver?.stem || '—'}
                  </p>
                  <p>
                    <strong>Annotations:</strong> {ver?.annotations.length ?? 0}
                  </p>
                  {(ver?.parts ?? []).map((p) => {
                    const keyAnswers =
                      ver && historyDetail.answerKeys[ver.version]?.parts?.[p.key]?.accepted;
                    return (
                      <div key={p.key} className="pt-1 border-t border-[var(--border)]">
                        <p className="font-medium">
                          {p.label}: {p.prompt}
                        </p>
                        <p className="text-xs text-[var(--forest)]">
                          Accepted: {(keyAnswers ?? []).map((a) => a.text).join(', ') || '—'}
                        </p>
                      </div>
                    );
                  })}
                  <p className="text-xs text-[var(--ink-muted)] pt-1">
                    <strong>Explanation:</strong> {ver?.explanation || '—'}
                  </p>
                </Card>
              ))}
            </div>
          </div>
        )}
      </Modal>

      {/* Bulk Taxonomy & Tag Assignment Modal */}
      <Modal
        open={bulkMetaOpen}
        onClose={() => setBulkMetaOpen(false)}
        title={`Update ${selectedQuestions.length} Selected Question(s)`}
        description="Assign a primary taxonomy topic node and/or append tags across all selected questions."
        maxWidthClass="max-w-md"
      >
        <div className="space-y-4">
          <Select
            label="Assign primary topic (optional)"
            value={bulkNodeId}
            onChange={(e) => setBulkNodeId(e.target.value)}
          >
            <option value="">Keep existing topic</option>
            {nodes.map((n) => (
              <option key={n.id} value={n.id}>
                {'— '.repeat(n.depth)}
                {n.name}
              </option>
            ))}
          </Select>
          <Input
            label="Append tags (comma-separated)"
            value={bulkTagsText}
            onChange={(e) => setBulkTagsText(e.target.value)}
            placeholder="spot-exam, block-1"
          />
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" onClick={() => setBulkMetaOpen(false)}>
              Cancel
            </Button>
            <Button loading={bulkBusy} onClick={() => void handleBulkMetadataSave()}>
              Apply to Selected
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
