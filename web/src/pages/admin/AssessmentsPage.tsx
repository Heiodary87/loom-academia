import React, { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Eye,
  Lock,
  Pause,
  Play,
  Plus,
  Send,
  Settings2,
  Trash2,
  Wand2,
} from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import {
  createAssessment,
  deleteDraftAssessment,
  getAssessmentPreviewPayload,
  listCourseAssessments,
  listCourseCohorts,
  listCourseQuestions,
  listCourses,
  listTaxonomyNodes,
  syncAnswerKeysToServer,
  transitionAssessmentStatus,
  updateAssessment,
  type PreviewQuestionItem,
} from '@/lib/dataService';
import { Button } from '@/components/ui/Button';
import { Card, SectionHeader } from '@/components/ui/Card';
import { EmptyState } from '@/components/ui/EmptyState';
import { ImageViewer } from '@/components/ui/ImageViewer';
import { Input, Select, Textarea } from '@/components/ui/Input';
import { ConfirmModal, Modal } from '@/components/ui/Modal';
import { useToast } from '@/components/ui/Toast';
import {
  ASSESSMENT_TEMPLATES,
  matchQuestionsForRulePool,
  validateAssessmentPublishReadiness,
} from '@shared/assessmentTemplates';
import {
  DIFFICULTIES,
  type Assessment,
  type AssessmentConfig,
  type AssessmentRulePool,
  type AssessmentSelectionMode,
  type AssessmentStatus,
  type AssessmentTemplateId,
  type Difficulty,
} from '@shared/types';

function toDatetimeLocal(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(
    d.getMinutes()
  )}`;
}

function fromDatetimeLocal(val: string): string | null {
  if (!val.trim()) return null;
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString();
}

function formatWindow(openAt?: string | null, closeAt?: string | null): string {
  if (!openAt && !closeAt) return 'Always open while published';
  const fmt = (s: string) => {
    const d = new Date(s);
    return Number.isNaN(d.getTime()) ? s : d.toLocaleString();
  };
  if (openAt && closeAt) return `${fmt(openAt)} → ${fmt(closeAt)}`;
  if (openAt) return `Opens ${fmt(openAt)}`;
  return `Closes ${fmt(closeAt!)}`;
}

function formatTimer(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function AssessmentsPage() {
  const { profile } = useAuth();
  const { pushToast } = useToast();
  const qc = useQueryClient();

  const isAdmin = profile?.role === 'superadmin' || profile?.role === 'admin';

  const coursesQuery = useQuery({ queryKey: ['courses'], queryFn: () => listCourses(true) });
  const courses = coursesQuery.data ?? [];

  const [selectedCourseId, setSelectedCourseId] = useState('');
  const activeCourseId = selectedCourseId || courses[0]?.id || '';
  const activeCourse = courses.find((c) => c.id === activeCourseId) ?? null;

  const [statusFilter, setStatusFilter] = useState<AssessmentStatus | 'all'>('all');

  const assessmentsQuery = useQuery({
    queryKey: ['assessments', activeCourseId],
    queryFn: () => listCourseAssessments(activeCourseId),
    enabled: Boolean(activeCourseId),
  });
  const questionsQuery = useQuery({
    queryKey: ['questions', activeCourseId],
    queryFn: () => listCourseQuestions(activeCourseId),
    enabled: Boolean(activeCourseId),
  });
  const cohortsQuery = useQuery({
    queryKey: ['cohorts', activeCourseId],
    queryFn: () => listCourseCohorts(activeCourseId),
    enabled: Boolean(activeCourseId),
  });

  useEffect(() => {
    if (!activeCourseId) return;
    const hasPublished = (assessmentsQuery.data ?? []).some((a) => a.status === 'published');
    if (hasPublished) {
      void syncAnswerKeysToServer(activeCourseId).catch(() => undefined);
    }
  }, [activeCourseId, assessmentsQuery.data]);
  const nodesQuery = useQuery({
    queryKey: ['nodes', activeCourseId],
    queryFn: () => listTaxonomyNodes(activeCourseId, true),
    enabled: Boolean(activeCourseId),
  });

  const assessments = assessmentsQuery.data ?? [];
  const courseQuestions = questionsQuery.data ?? [];
  const courseCohorts = cohortsQuery.data ?? [];
  const courseNodes = nodesQuery.data ?? [];

  const eligibleQuestions = useMemo(
    () => courseQuestions.filter((q) => q.status === 'approved' || q.status === 'published'),
    [courseQuestions]
  );

  const visibleAssessments = useMemo(
    () =>
      statusFilter === 'all'
        ? assessments
        : assessments.filter((a) => a.status === statusFilter),
    [assessments, statusFilter]
  );

  // Configure / Create Modal State
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingAssessment, setEditingAssessment] = useState<Assessment | null>(null);
  const [formTitle, setFormTitle] = useState('');
  const [formDescription, setFormDescription] = useState('');
  const [formTemplateId, setFormTemplateId] = useState<AssessmentTemplateId>('standard_anatomy_spot');
  const [formSelectionMode, setFormSelectionMode] = useState<AssessmentSelectionMode>('fixed');
  const [formConfig, setFormConfig] = useState<AssessmentConfig>(
    ASSESSMENT_TEMPLATES.standard_anatomy_spot.config
  );
  const [formQuestionIds, setFormQuestionIds] = useState<string[]>([]);
  const [formRulePool, setFormRulePool] = useState<AssessmentRulePool>({
    nodeIds: [],
    difficulties: [],
    tags: [],
  });
  const [ruleTagsText, setRuleTagsText] = useState('');
  const [formCohortIds, setFormCohortIds] = useState<string[]>([]);
  const [formOpenAt, setFormOpenAt] = useState('');
  const [formCloseAt, setFormCloseAt] = useState('');
  const [questionSearch, setQuestionSearch] = useState('');

  // Confirmations
  const [publishConfirm, setPublishConfirm] = useState<Assessment | null>(null);
  const [deleteConfirm, setDeleteConfirm] = useState<Assessment | null>(null);

  // Student Preview Modal State
  const [previewTarget, setPreviewTarget] = useState<Assessment | null>(null);
  const [previewItems, setPreviewItems] = useState<PreviewQuestionItem[]>([]);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewIdx, setPreviewIdx] = useState(0);
  const [previewResponses, setPreviewResponses] = useState<Record<string, string>>({});
  const [previewTimerRunning, setPreviewTimerRunning] = useState(false);
  const [previewSecondsLeft, setPreviewSecondsLeft] = useState(45);

  useEffect(() => {
    if (!previewTarget || !previewTimerRunning) return;
    const handle = window.setInterval(() => {
      setPreviewSecondsLeft((s) => (s > 0 ? s - 1 : 0));
    }, 1000);
    return () => window.clearInterval(handle);
  }, [previewTarget, previewTimerRunning]);

  const parsedRulePool: AssessmentRulePool = useMemo(
    () => ({
      nodeIds: formRulePool.nodeIds,
      difficulties: formRulePool.difficulties,
      tags: ruleTagsText
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean),
    }),
    [formRulePool.nodeIds, formRulePool.difficulties, ruleTagsText]
  );

  const ruleMatchedQuestions = useMemo(
    () => matchQuestionsForRulePool(courseQuestions, parsedRulePool, ['approved', 'published']),
    [courseQuestions, parsedRulePool]
  );

  const editorReadiness = useMemo(
    () =>
      validateAssessmentPublishReadiness({
        templateId: formTemplateId,
        selectionMode: formSelectionMode,
        questionIds: formQuestionIds,
        rulePool: parsedRulePool,
        config: formConfig,
        openAt: fromDatetimeLocal(formOpenAt),
        closeAt: fromDatetimeLocal(formCloseAt),
        courseRightsConfirmed: activeCourse?.rightsConfirmed ?? false,
        courseQuestions,
      }),
    [
      formTemplateId,
      formSelectionMode,
      formQuestionIds,
      parsedRulePool,
      formConfig,
      formOpenAt,
      formCloseAt,
      activeCourse?.rightsConfirmed,
      courseQuestions,
    ]
  );

  const filteredPickerQuestions = useMemo(() => {
    const q = questionSearch.trim().toLowerCase();
    return eligibleQuestions.filter((item) => {
      if (!q) return true;
      return (
        (item.stemPreview ?? '').toLowerCase().includes(q) ||
        item.tags.some((t) => t.toLowerCase().includes(q)) ||
        item.id.toLowerCase().includes(q)
      );
    });
  }, [eligibleQuestions, questionSearch]);

  const openCreateModal = (templateId: AssessmentTemplateId) => {
    const tpl = ASSESSMENT_TEMPLATES[templateId];
    setEditingAssessment(null);
    setFormTemplateId(templateId);
    setFormSelectionMode(tpl.recommendedSelectionMode);
    setFormConfig({ ...tpl.config });
    setFormTitle(
      templateId === 'standard_anatomy_spot'
        ? 'Standard 30-Question Anatomy Spot Test'
        : templateId === 'quick_formative_spot'
        ? 'Formative Spot Practice Quiz'
        : 'Custom Spot Assessment'
    );
    setFormDescription(tpl.description);
    setFormQuestionIds(
      tpl.recommendedSelectionMode === 'fixed'
        ? eligibleQuestions.slice(0, tpl.config.questionCount).map((q) => q.id)
        : []
    );
    setFormRulePool({ nodeIds: [], difficulties: [], tags: [] });
    setRuleTagsText('');
    setFormCohortIds([]);
    setFormOpenAt('');
    setFormCloseAt('');
    setQuestionSearch('');
    setEditorOpen(true);
  };

  const openEditModal = (a: Assessment) => {
    setEditingAssessment(a);
    setFormTemplateId(a.templateId);
    setFormSelectionMode(a.selectionMode);
    setFormConfig({ ...a.config });
    setFormTitle(a.title);
    setFormDescription(a.description);
    setFormQuestionIds([...a.questionIds]);
    setFormRulePool(a.rulePool ?? { nodeIds: [], difficulties: [], tags: [] });
    setRuleTagsText((a.rulePool?.tags ?? []).join(', '));
    setFormCohortIds([...a.cohortIds]);
    setFormOpenAt(toDatetimeLocal(a.openAt));
    setFormCloseAt(toDatetimeLocal(a.closeAt));
    setQuestionSearch('');
    setEditorOpen(true);
  };

  const saveMutation = useMutation({
    mutationFn: async (publishAfterSave: boolean) => {
      if (!profile || !activeCourseId) throw new Error('Select a course first.');
      if (formTitle.trim().length < 2) throw new Error('Assessment title is required.');

      const payload = {
        courseId: activeCourseId,
        title: formTitle.trim(),
        description: formDescription.trim(),
        templateId: formTemplateId,
        selectionMode: formSelectionMode,
        questionIds: formQuestionIds,
        rulePool: parsedRulePool,
        cohortIds: formCohortIds,
        openAt: fromDatetimeLocal(formOpenAt),
        closeAt: fromDatetimeLocal(formCloseAt),
        config: formConfig,
      };

      let targetId: string;
      if (editingAssessment) {
        await updateAssessment(editingAssessment.id, payload, profile);
        targetId = editingAssessment.id;
      } else {
        targetId = await createAssessment(payload, profile);
      }

      if (publishAfterSave) {
        const res = await transitionAssessmentStatus(targetId, 'published', profile);
        return { published: true, promoted: res.promotedQuestionCount };
      }
      return { published: false, promoted: 0 };
    },
    onSuccess: async (res) => {
      setEditorOpen(false);
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['assessments'] }),
        qc.invalidateQueries({ queryKey: ['questions'] }),
        qc.invalidateQueries({ queryKey: ['admin-dashboard-summary'] }),
      ]);
      if (res.published) {
        pushToast(
          `Assessment published (${res.promoted} approved question(s) promoted to Published).`,
          'success'
        );
      } else {
        pushToast(editingAssessment ? 'Assessment updated.' : 'Draft assessment created.', 'success');
      }
    },
    onError: (err) => {
      pushToast(err instanceof Error ? err.message : 'Failed to save assessment.', 'error');
    },
  });

  const transitionMutation = useMutation({
    mutationFn: async ({
      assessmentId,
      nextStatus,
    }: {
      assessmentId: string;
      nextStatus: AssessmentStatus;
    }) => {
      if (!profile) throw new Error('Not signed in.');
      return transitionAssessmentStatus(assessmentId, nextStatus, profile);
    },
    onSuccess: async (res, vars) => {
      setPublishConfirm(null);
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['assessments'] }),
        qc.invalidateQueries({ queryKey: ['questions'] }),
        qc.invalidateQueries({ queryKey: ['admin-dashboard-summary'] }),
      ]);
      if (vars.nextStatus === 'published') {
        pushToast(
          `Assessment published.${
            res.promotedQuestionCount > 0
              ? ` Promoted ${res.promotedQuestionCount} approved question(s) to Published.`
              : ''
          }`,
          'success'
        );
      } else {
        pushToast(`Assessment status changed to ${vars.nextStatus}.`, 'info');
      }
    },
    onError: (err) => {
      pushToast(err instanceof Error ? err.message : 'Status update failed.', 'error');
    },
  });

  const openStudentPreview = async (a: Assessment) => {
    setPreviewTarget(a);
    setPreviewLoading(true);
    setPreviewItems([]);
    setPreviewIdx(0);
    setPreviewResponses({});
    setPreviewTimerRunning(false);
    setPreviewSecondsLeft(a.config.secondsPerQuestion);

    try {
      const readiness = validateAssessmentPublishReadiness({
        templateId: a.templateId,
        selectionMode: a.selectionMode,
        questionIds: a.questionIds,
        rulePool: a.rulePool,
        config: a.config,
        openAt: a.openAt,
        closeAt: a.closeAt,
        courseRightsConfirmed: activeCourse?.rightsConfirmed ?? false,
        courseQuestions,
      });
      const targetIds =
        readiness.resolvedQuestionIds.length > 0 ? readiness.resolvedQuestionIds : a.questionIds;
      const items = await getAssessmentPreviewPayload(targetIds);
      setPreviewItems(items);
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Could not load student preview.', 'error');
    } finally {
      setPreviewLoading(false);
    }
  };

  const publishReadinessForConfirm = useMemo(() => {
    if (!publishConfirm) return null;
    return validateAssessmentPublishReadiness({
      templateId: publishConfirm.templateId,
      selectionMode: publishConfirm.selectionMode,
      questionIds: publishConfirm.questionIds,
      rulePool: publishConfirm.rulePool,
      config: publishConfirm.config,
      openAt: publishConfirm.openAt,
      closeAt: publishConfirm.closeAt,
      courseRightsConfirmed: activeCourse?.rightsConfirmed ?? false,
      courseQuestions,
    });
  }, [publishConfirm, activeCourse?.rightsConfirmed, courseQuestions]);

  const currentPreviewItem = previewItems[previewIdx] ?? null;

  return (
    <div className="space-y-6">
      <SectionHeader
        kicker="Spot Examination Engine"
        title="Assessments & Templates"
        description="Configure standard 30-question Anatomy Spot Tests, assign cohorts, preview as a student, and publish approved question banks."
        action={
          isAdmin &&
          activeCourseId && (
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="secondary" onClick={() => openCreateModal('standard_anatomy_spot')}>
                <Wand2 className="w-4 h-4" />
                New Standard Spot Test (30 Qs)
              </Button>
              <Button onClick={() => openCreateModal('custom')}>
                <Plus className="w-4 h-4" />
                Create Assessment
              </Button>
            </div>
          )
        }
      />

      <Card className="p-4 flex flex-wrap items-end justify-between gap-4">
        <div className="w-full sm:w-80">
          <Select
            label="Course"
            value={activeCourseId}
            onChange={(e) => setSelectedCourseId(e.target.value)}
          >
            {courses.map((c) => (
              <option key={c.id} value={c.id}>
                {c.code ? `${c.code} — ${c.name}` : c.name}
              </option>
            ))}
          </Select>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          {(['all', 'draft', 'published', 'closed', 'archived'] as const).map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`h-9 px-3 rounded-[6px] border capitalize font-medium ${
                statusFilter === st
                  ? 'bg-[var(--navy)] text-white border-[var(--navy)]'
                  : 'bg-[var(--bg-surface)] text-[var(--ink-muted)] border-[var(--border)] hover:text-[var(--ink)]'
              }`}
            >
              {st}
            </button>
          ))}
        </div>
      </Card>

      {activeCourse && !activeCourse.rightsConfirmed && (
        <Card className="p-4 border-[var(--amber)]/60 flex items-start gap-3">
          <AlertTriangle className="w-5 h-5 text-[var(--amber)] shrink-0 mt-0.5" />
          <p className="text-sm text-[var(--ink)]">
            Course content rights are currently unconfirmed for <strong>{activeCourse.name}</strong>. Draft assessments can be configured, but publishing is blocked until rights are confirmed under Courses &amp; Taxonomy.
          </p>
        </Card>
      )}

      {visibleAssessments.length === 0 ? (
        <EmptyState
          title="No assessments found"
          description="Create a Standard 30-Question Anatomy Spot Test or configure a custom spot assessment from approved question bank content."
          action={
            isAdmin && activeCourseId ? (
              <Button onClick={() => openCreateModal('standard_anatomy_spot')}>
                <Plus className="w-4 h-4" />
                Configure Standard Spot Test
              </Button>
            ) : undefined
          }
        />
      ) : (
        <div className="space-y-4">
          {visibleAssessments.map((a) => {
            const tpl = ASSESSMENT_TEMPLATES[a.templateId];
            const readiness = validateAssessmentPublishReadiness({
              templateId: a.templateId,
              selectionMode: a.selectionMode,
              questionIds: a.questionIds,
              rulePool: a.rulePool,
              config: a.config,
              openAt: a.openAt,
              closeAt: a.closeAt,
              courseRightsConfirmed: activeCourse?.rightsConfirmed ?? false,
              courseQuestions,
            });
            const cohortLabels =
              a.cohortIds.length === 0
                ? 'All enrolled students'
                : a.cohortIds
                    .map((cid) => courseCohorts.find((c) => c.id === cid)?.name ?? cid)
                    .join(', ');

            return (
              <Card key={a.id} className="p-5 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="space-y-1 min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span
                        className={`font-semibold uppercase tracking-wide ${
                          a.status === 'published'
                            ? 'text-[var(--forest)]'
                            : a.status === 'closed'
                            ? 'text-[var(--amber)]'
                            : a.status === 'archived'
                            ? 'text-[var(--crimson)]'
                            : 'text-[var(--ink-muted)]'
                        }`}
                      >
                        {a.status}
                      </span>
                      <span className="text-[var(--ink-muted)]">·</span>
                      <span className="text-[var(--ink-muted)]">{tpl?.name ?? a.templateId}</span>
                      <span className="text-[var(--ink-muted)]">·</span>
                      <span className="text-[var(--ink-muted)]">
                        {a.selectionMode === 'fixed' ? 'Fixed Question List' : 'Rule-Based Pool'}
                      </span>
                    </div>

                    <h3 className="font-display text-2xl text-[var(--ink)]">{a.title}</h3>
                    {a.description && (
                      <p className="text-sm text-[var(--ink-muted)]">{a.description}</p>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => void openStudentPreview(a)}
                    >
                      <Eye className="w-3.5 h-3.5" />
                      Preview as Student
                    </Button>

                    {isAdmin && a.status !== 'archived' && (
                      <Button size="sm" variant="secondary" onClick={() => openEditModal(a)}>
                        <Settings2 className="w-3.5 h-3.5" />
                        Configure
                      </Button>
                    )}

                    {isAdmin && a.status === 'draft' && (
                      <Button size="sm" onClick={() => setPublishConfirm(a)}>
                        <Send className="w-3.5 h-3.5" />
                        Publish
                      </Button>
                    )}

                    {isAdmin && a.status === 'published' && (
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() =>
                          void transitionMutation.mutateAsync({
                            assessmentId: a.id,
                            nextStatus: 'closed',
                          })
                        }
                      >
                        <Pause className="w-3.5 h-3.5" />
                        Deactivate
                      </Button>
                    )}

                    {isAdmin && a.status === 'closed' && (
                      <Button size="sm" onClick={() => setPublishConfirm(a)}>
                        <Play className="w-3.5 h-3.5" />
                        Reopen
                      </Button>
                    )}

                    {isAdmin && a.status === 'draft' && (
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => setDeleteConfirm(a)}
                        aria-label="Delete draft assessment"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </Button>
                    )}

                    {isAdmin && (a.status === 'published' || a.status === 'closed') && (
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() =>
                          void transitionMutation.mutateAsync({
                            assessmentId: a.id,
                            nextStatus: 'archived',
                          })
                        }
                        aria-label="Archive assessment"
                      >
                        <Archive className="w-3.5 h-3.5" />
                      </Button>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-2 border-t border-[var(--border)] text-xs text-[var(--ink-muted)]">
                  <div className="tabular-nums">
                    <span className="font-semibold text-[var(--ink)]">Specification:</span>{' '}
                    {readiness.resolvedQuestionIds.length || a.questionCount} stations ·{' '}
                    {a.totalMarks} marks · {a.config.secondsPerQuestion}s/station ·{' '}
                    {a.config.graceMs}ms grace ·{' '}
                    {a.config.allowBackNavigation ? 'Back-nav allowed' : 'Forward-only'}
                  </div>
                  <div>
                    <span className="font-semibold text-[var(--ink)]">Schedule:</span>{' '}
                    {formatWindow(a.openAt, a.closeAt)}
                  </div>
                  <div>
                    <span className="font-semibold text-[var(--ink)]">Audience:</span>{' '}
                    {cohortLabels}
                  </div>
                </div>

                {a.status === 'draft' && !readiness.ready && (
                  <div className="p-3 rounded-[6px] bg-[var(--bg-subtle)] border border-[var(--amber)]/50 text-xs text-[var(--ink)] space-y-1">
                    <p className="font-semibold text-[var(--amber)]">Publish Readiness Blockers:</p>
                    <ul className="list-disc pl-4 space-y-0.5 text-[var(--ink-muted)]">
                      {readiness.reasons.map((r) => (
                        <li key={r}>{r}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </Card>
            );
          })}
        </div>
      )}

      {/* Create / Configure Assessment Modal */}
      <Modal
        open={editorOpen}
        onClose={() => setEditorOpen(false)}
        title={editingAssessment ? 'Configure Assessment' : 'Create Assessment'}
        description="Choose a template, configure spot-test timing, pick questions or rule pools, and set cohort scheduling."
        maxWidthClass="max-w-4xl"
      >
        <div className="space-y-6">
          {/* Template Selector */}
          <div className="space-y-2">
            <p className="small-caps-label">Assessment Template</p>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              {(['standard_anatomy_spot', 'quick_formative_spot', 'custom'] as const).map((tid) => {
                const tpl = ASSESSMENT_TEMPLATES[tid];
                const selected = formTemplateId === tid;
                return (
                  <button
                    key={tid}
                    type="button"
                    onClick={() => {
                      setFormTemplateId(tid);
                      setFormConfig({ ...tpl.config });
                      setFormSelectionMode(tpl.recommendedSelectionMode);
                      if (!editingAssessment) {
                        setFormTitle(tpl.name);
                        setFormDescription(tpl.description);
                        if (tpl.recommendedSelectionMode === 'fixed') {
                          setFormQuestionIds(
                            eligibleQuestions.slice(0, tpl.config.questionCount).map((q) => q.id)
                          );
                        }
                      }
                    }}
                    className={`text-left p-3.5 rounded-[6px] border transition-colors ${
                      selected
                        ? 'border-[var(--navy)] bg-[var(--bg-subtle)] ring-1 ring-[var(--navy)]'
                        : 'border-[var(--border)] hover:border-[var(--gold)]'
                    }`}
                  >
                    <p className="font-semibold text-sm text-[var(--ink)]">{tpl.name}</p>
                    <p className="text-xs text-[var(--ink-muted)] mt-1">{tpl.subtitle}</p>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <Input
              label="Assessment Title"
              value={formTitle}
              onChange={(e) => setFormTitle(e.target.value)}
            />
            <div className="grid grid-cols-2 gap-3">
              <Input
                label="Opens At (optional)"
                type="datetime-local"
                value={formOpenAt}
                onChange={(e) => setFormOpenAt(e.target.value)}
              />
              <Input
                label="Closes At (optional)"
                type="datetime-local"
                value={formCloseAt}
                onChange={(e) => setFormCloseAt(e.target.value)}
              />
            </div>
          </div>

          <Textarea
            label="Instructions / Description"
            rows={2}
            value={formDescription}
            onChange={(e) => setFormDescription(e.target.value)}
          />

          {/* Timing & Attempt Parameters */}
          <div className="space-y-3 border-t border-[var(--border)] pt-4">
            <p className="small-caps-label">Timing, Marks &amp; Attempt Rules</p>
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-6 gap-3">
              <Input
                label="Stations"
                type="number"
                min={1}
                max={200}
                value={formConfig.questionCount}
                onChange={(e) =>
                  setFormConfig((c) => ({ ...c, questionCount: Math.max(1, Number(e.target.value) || 1) }))
                }
              />
              <Input
                label="Sec / Station"
                type="number"
                min={10}
                max={600}
                value={formConfig.secondsPerQuestion}
                onChange={(e) =>
                  setFormConfig((c) => ({
                    ...c,
                    secondsPerQuestion: Math.max(10, Number(e.target.value) || 45),
                  }))
                }
              />
              <Input
                label="Parts / Q"
                type="number"
                min={1}
                max={10}
                value={formConfig.partsPerQuestion}
                onChange={(e) =>
                  setFormConfig((c) => ({
                    ...c,
                    partsPerQuestion: Math.max(1, Number(e.target.value) || 2),
                  }))
                }
              />
              <Input
                label="Marks / Part"
                type="number"
                min={1}
                max={20}
                value={formConfig.marksPerPart}
                onChange={(e) =>
                  setFormConfig((c) => ({
                    ...c,
                    marksPerPart: Math.max(1, Number(e.target.value) || 1),
                  }))
                }
              />
              <Input
                label="Grace (ms)"
                type="number"
                min={0}
                max={10000}
                value={formConfig.graceMs}
                onChange={(e) =>
                  setFormConfig((c) => ({
                    ...c,
                    graceMs: Math.max(0, Number(e.target.value) || 0),
                  }))
                }
              />
              <Input
                label="Max Attempts"
                type="number"
                min={1}
                max={10}
                value={formConfig.maxAttempts}
                onChange={(e) =>
                  setFormConfig((c) => ({
                    ...c,
                    maxAttempts: Math.max(1, Number(e.target.value) || 1),
                  }))
                }
              />
            </div>

            <div className="flex flex-wrap gap-5 pt-1 text-sm">
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={formConfig.allowBackNavigation}
                  onChange={(e) =>
                    setFormConfig((c) => ({ ...c, allowBackNavigation: e.target.checked }))
                  }
                  className="h-4 w-4 accent-[var(--navy)]"
                />
                <span>Allow back-navigation</span>
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={formConfig.shuffleQuestions}
                  onChange={(e) =>
                    setFormConfig((c) => ({ ...c, shuffleQuestions: e.target.checked }))
                  }
                  className="h-4 w-4 accent-[var(--navy)]"
                />
                <span>Shuffle station order per student</span>
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={formConfig.showExplanationAfterClose}
                  onChange={(e) =>
                    setFormConfig((c) => ({ ...c, showExplanationAfterClose: e.target.checked }))
                  }
                  className="h-4 w-4 accent-[var(--navy)]"
                />
                <span>Show explanations after close</span>
              </label>
            </div>
          </div>

          {/* Cohort Targeting */}
          <div className="space-y-2 border-t border-[var(--border)] pt-4">
            <p className="small-caps-label">Target Cohorts (leave empty for all enrolled scholars)</p>
            {courseCohorts.length === 0 ? (
              <p className="text-xs text-[var(--ink-muted)]">
                No cohorts defined for this course yet. All active course students will have access when published.
              </p>
            ) : (
              <div className="flex flex-wrap gap-3">
                {courseCohorts.map((coh) => {
                  const checked = formCohortIds.includes(coh.id);
                  return (
                    <label
                      key={coh.id}
                      className="inline-flex items-center gap-2 px-3 py-1.5 rounded-[6px] border border-[var(--border)] text-xs cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() =>
                          setFormCohortIds((prev) =>
                            checked ? prev.filter((id) => id !== coh.id) : [...prev, coh.id]
                          )
                        }
                        className="h-3.5 w-3.5 accent-[var(--navy)]"
                      />
                      <span>{coh.name}</span>
                    </label>
                  );
                })}
              </div>
            )}
          </div>

          {/* Question Selection: Fixed vs Rule-Based */}
          <div className="space-y-3 border-t border-[var(--border)] pt-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="small-caps-label">
                Question Selection (Only Approved / Published Questions Eligible)
              </p>
              <div className="flex items-center gap-2">
                {(['fixed', 'rule_based'] as const).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => setFormSelectionMode(mode)}
                    className={`h-8 px-3 rounded-[6px] text-xs font-medium border ${
                      formSelectionMode === mode
                        ? 'bg-[var(--navy)] text-white border-[var(--navy)]'
                        : 'bg-[var(--bg-surface)] text-[var(--ink-muted)] border-[var(--border)]'
                    }`}
                  >
                    {mode === 'fixed' ? 'Fixed Question List' : 'Rule-Based Pool'}
                  </button>
                ))}
              </div>
            </div>

            {formSelectionMode === 'fixed' ? (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="w-full sm:w-72">
                    <Input
                      placeholder="Filter eligible questions…"
                      value={questionSearch}
                      onChange={(e) => setQuestionSearch(e.target.value)}
                    />
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-mono-num text-[var(--ink-muted)]">
                      Selected: {formQuestionIds.length} / {formConfig.questionCount}
                    </span>
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        const existingSet = new Set(formQuestionIds);
                        const merged = [...formQuestionIds];
                        for (const q of eligibleQuestions) {
                          if (merged.length >= formConfig.questionCount) break;
                          if (!existingSet.has(q.id)) {
                            merged.push(q.id);
                            existingSet.add(q.id);
                          }
                        }
                        setFormQuestionIds(merged);
                      }}
                    >
                      Fill to {formConfig.questionCount}
                    </Button>
                    <Button size="sm" variant="secondary" onClick={() => setFormQuestionIds([])}>
                      Clear
                    </Button>
                  </div>
                </div>

                <div className="max-h-64 overflow-y-auto divide-y divide-[var(--border)] border border-[var(--border)] rounded-[6px]">
                  {filteredPickerQuestions.length === 0 ? (
                    <p className="p-4 text-xs text-[var(--ink-muted)]">
                      No approved or published questions found in this course yet. Approve items in Verification or Question Bank, or seed the Demo Anatomy Bank from Dashboard.
                    </p>
                  ) : (
                    filteredPickerQuestions.map((q) => {
                      const checked = formQuestionIds.includes(q.id);
                      return (
                        <label
                          key={q.id}
                          className="flex items-start gap-3 p-2.5 text-xs hover:bg-[var(--bg-subtle)] cursor-pointer"
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() =>
                              setFormQuestionIds((prev) =>
                                checked ? prev.filter((id) => id !== q.id) : [...prev, q.id]
                              )
                            }
                            className="h-4 w-4 mt-0.5 accent-[var(--navy)] shrink-0"
                          />
                          <div className="min-w-0 flex-1">
                            <p className="font-medium text-[var(--ink)] line-clamp-1">
                              {q.stemPreview || q.id}
                            </p>
                            <p className="text-[var(--ink-muted)] capitalize">
                              {q.status}
                              {q.difficulty ? ` · ${q.difficulty}` : ''}
                              {q.tags.length > 0 ? ` · ${q.tags.slice(0, 3).join(', ')}` : ''}
                            </p>
                          </div>
                        </label>
                      );
                    })
                  )}
                </div>
              </div>
            ) : (
              <div className="space-y-3 p-4 rounded-[6px] border border-[var(--border)] bg-[var(--bg-subtle)]">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <p className="text-xs font-medium text-[var(--ink)]">Taxonomy Nodes</p>
                    <div className="max-h-36 overflow-y-auto space-y-1 border border-[var(--border)] rounded-[6px] bg-[var(--bg-surface)] p-2">
                      {courseNodes.map((n) => {
                        const checked = formRulePool.nodeIds.includes(n.id);
                        return (
                          <label key={n.id} className="flex items-center gap-2 text-xs cursor-pointer">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() =>
                                setFormRulePool((rp) => ({
                                  ...rp,
                                  nodeIds: checked
                                    ? rp.nodeIds.filter((id) => id !== n.id)
                                    : [...rp.nodeIds, n.id],
                                }))
                              }
                              className="h-3.5 w-3.5 accent-[var(--navy)]"
                            />
                            <span style={{ paddingLeft: `${n.depth * 10}px` }}>{n.name}</span>
                          </label>
                        );
                      })}
                    </div>
                  </div>

                  <div className="space-y-3">
                    <div className="space-y-1.5">
                      <p className="text-xs font-medium text-[var(--ink)]">Difficulties</p>
                      <div className="flex gap-3 text-xs">
                        {DIFFICULTIES.map((diff) => {
                          const checked = formRulePool.difficulties.includes(diff);
                          return (
                            <label key={diff} className="inline-flex items-center gap-1.5 capitalize cursor-pointer">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() =>
                                  setFormRulePool((rp) => ({
                                    ...rp,
                                    difficulties: checked
                                      ? rp.difficulties.filter((d) => d !== diff)
                                      : [...rp.difficulties, diff as Difficulty],
                                  }))
                                }
                                className="h-3.5 w-3.5 accent-[var(--navy)]"
                              />
                              <span>{diff}</span>
                            </label>
                          );
                        })}
                      </div>
                    </div>

                    <Input
                      label="Required Tags (comma-separated, optional)"
                      placeholder="e.g. brachial-plexus, upper-limb"
                      value={ruleTagsText}
                      onChange={(e) => setRuleTagsText(e.target.value)}
                    />
                  </div>
                </div>

                <p className="text-xs text-[var(--ink)] tabular-nums">
                  Matching pool: <strong>{ruleMatchedQuestions.length}</strong> approved/published question(s) (requires {formConfig.questionCount}).
                </p>
              </div>
            )}
          </div>

          {/* Publish Readiness Checklist */}
          <div
            className={`p-3.5 rounded-[6px] border text-xs space-y-1 ${
              editorReadiness.ready
                ? 'border-[var(--forest)]/50 bg-[var(--bg-subtle)]'
                : 'border-[var(--amber)]/60 bg-[var(--bg-subtle)]'
            }`}
          >
            {editorReadiness.ready ? (
              <div className="flex items-center gap-2 text-[var(--forest)] font-semibold">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>
                  Ready to publish ({editorReadiness.resolvedQuestionIds.length} stations ·{' '}
                  {editorReadiness.approvedToPromoteIds.length} approved question(s) will promote to Published).
                </span>
              </div>
            ) : (
              <div>
                <p className="font-semibold text-[var(--amber)]">Publish Readiness Warnings:</p>
                <ul className="list-disc pl-4 space-y-0.5 text-[var(--ink-muted)] mt-1">
                  {editorReadiness.reasons.map((r) => (
                    <li key={r}>{r}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>

          <div className="flex flex-wrap justify-end gap-2 pt-2 border-t border-[var(--border)]">
            <Button variant="secondary" onClick={() => setEditorOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="secondary"
              loading={saveMutation.isPending}
              onClick={() => void saveMutation.mutateAsync(false)}
            >
              Save Draft
            </Button>
            {(!editingAssessment || editingAssessment.status === 'draft') && (
              <Button
                disabled={!editorReadiness.ready}
                loading={saveMutation.isPending}
                onClick={() => void saveMutation.mutateAsync(true)}
              >
                <Send className="w-4 h-4" />
                Save &amp; Publish
              </Button>
            )}
          </div>
        </div>
      </Modal>

      {/* Preview as Student Modal (Strictly NO answerKeys) */}
      <Modal
        open={Boolean(previewTarget)}
        onClose={() => {
          setPreviewTarget(null);
          setPreviewTimerRunning(false);
        }}
        title={previewTarget ? `Student Preview: ${previewTarget.title}` : 'Student Preview'}
        description="Read-only preview of what enrolled students see during the timed spot examination. Answer keys are never queried or shown."
        maxWidthClass="max-w-5xl"
      >
        {previewTarget && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-[6px] bg-[var(--bg-subtle)] border border-[var(--border)] text-xs">
              <div className="flex items-center gap-3">
                <span className="font-mono-num font-semibold text-sm text-[var(--ink)] tabular-nums">
                  Station {previewItems.length ? previewIdx + 1 : 0} / {previewItems.length}
                </span>
                <span className="text-[var(--ink-muted)]">·</span>
                <span className="text-[var(--ink-muted)]">
                  {previewTarget.config.allowBackNavigation ? 'Back-navigation allowed' : 'Forward-only navigation'}
                </span>
              </div>

              <div className="flex items-center gap-3">
                <div className="inline-flex items-center gap-1.5 font-mono-num text-sm font-semibold text-[var(--ink)] tabular-nums">
                  <Clock className="w-4 h-4 text-[var(--navy)] dark:text-[var(--gold)]" />
                  <span>{formatTimer(previewSecondsLeft)}</span>
                  <span className="text-[11px] font-normal text-[var(--ink-muted)]">
                    (+{previewTarget.config.graceMs}ms grace)
                  </span>
                </div>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => setPreviewTimerRunning((r) => !r)}
                >
                  {previewTimerRunning ? 'Pause Timer' : 'Run Timer'}
                </Button>
              </div>
            </div>

            {previewLoading ? (
              <p className="py-12 text-center text-sm text-[var(--ink-muted)]">
                Loading signed specimen plates and station prompts…
              </p>
            ) : !currentPreviewItem ? (
              <p className="py-8 text-center text-sm text-[var(--ink-muted)]">
                No resolved questions available to preview for this assessment yet.
              </p>
            ) : (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
                <div className="lg:col-span-7 space-y-2">
                  {currentPreviewItem.version.imageIds[0] &&
                  currentPreviewItem.displayUrls[currentPreviewItem.version.imageIds[0]] ? (
                    <ImageViewer
                      src={currentPreviewItem.displayUrls[currentPreviewItem.version.imageIds[0]]!}
                      alt={`Station ${previewIdx + 1} specimen`}
                      annotations={currentPreviewItem.version.annotations}
                      aspectRatio={4 / 3}
                      watermarkText={`STUDENT PREVIEW · ${profile?.email ?? ''}`}
                    />
                  ) : (
                    <div className="aspect-[4/3] flex items-center justify-center rounded-[6px] border border-[var(--border)] bg-[var(--bg-subtle)] text-xs text-[var(--ink-muted)]">
                      No specimen image attached to this question.
                    </div>
                  )}
                </div>

                <div className="lg:col-span-5 space-y-4">
                  <div className="p-4 rounded-[6px] border border-[var(--border)] bg-[var(--bg-surface)] space-y-4">
                    <p className="text-sm leading-relaxed text-[var(--ink)]">
                      {currentPreviewItem.version.stem}
                    </p>

                    <div className="space-y-3 border-t border-[var(--border)] pt-3">
                      {currentPreviewItem.version.parts.map((part) => {
                        const key = `${currentPreviewItem.question.id}_${part.key}`;
                        return (
                          <div key={part.key} className="space-y-1">
                            <div className="flex items-center justify-between text-xs">
                              <span className="font-semibold text-[var(--ink)]">
                                {part.label}: {part.prompt}
                              </span>
                              <span className="font-mono-num text-[var(--ink-muted)]">
                                {part.marks} mk
                              </span>
                            </div>
                            <Input
                              placeholder="Type concise anatomical answer (preview only)…"
                              value={previewResponses[key] ?? ''}
                              onChange={(e) =>
                                setPreviewResponses((prev) => ({
                                  ...prev,
                                  [key]: e.target.value,
                                }))
                              }
                            />
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <Button
                      variant="secondary"
                      disabled={!previewTarget.config.allowBackNavigation || previewIdx === 0}
                      title={
                        !previewTarget.config.allowBackNavigation
                          ? 'Back-navigation is disabled in this assessment template'
                          : undefined
                      }
                      onClick={() => {
                        setPreviewIdx((i) => Math.max(0, i - 1));
                        setPreviewSecondsLeft(previewTarget.config.secondsPerQuestion);
                      }}
                    >
                      {!previewTarget.config.allowBackNavigation && (
                        <Lock className="w-3.5 h-3.5" />
                      )}
                      <ChevronLeft className="w-4 h-4" />
                      Previous
                    </Button>

                    <Button
                      disabled={previewIdx >= previewItems.length - 1}
                      onClick={() => {
                        setPreviewIdx((i) => Math.min(previewItems.length - 1, i + 1));
                        setPreviewSecondsLeft(previewTarget.config.secondsPerQuestion);
                      }}
                    >
                      Next Station
                      <ChevronRight className="w-4 h-4" />
                    </Button>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}
      </Modal>

      {/* Publish Confirmation Modal */}
      <ConfirmModal
        open={Boolean(publishConfirm)}
        onClose={() => setPublishConfirm(null)}
        title={`Publish "${publishConfirm?.title ?? ''}"`}
        description={
          publishReadinessForConfirm?.ready
            ? `This makes the assessment live for ${
                publishConfirm?.cohortIds.length ? 'selected cohorts' : 'all enrolled scholars'
              } (${publishReadinessForConfirm.resolvedQuestionIds.length} stations). ${
                publishReadinessForConfirm.approvedToPromoteIds.length > 0
                  ? `${publishReadinessForConfirm.approvedToPromoteIds.length} approved question(s) will be promoted to Published.`
                  : 'All referenced questions are already Published.'
              }`
            : `Cannot publish yet: ${publishReadinessForConfirm?.reasons.join(' ') ?? ''}`
        }
        confirmLabel="Publish Assessment"
        loading={transitionMutation.isPending}
        onConfirm={async () => {
          if (!publishConfirm) return;
          if (publishReadinessForConfirm && !publishReadinessForConfirm.ready) {
            pushToast(publishReadinessForConfirm.reasons.join(' '), 'error');
            setPublishConfirm(null);
            return;
          }
          await transitionMutation.mutateAsync({
            assessmentId: publishConfirm.id,
            nextStatus: 'published',
          });
        }}
      />

      {/* Delete Draft Confirmation Modal */}
      <ConfirmModal
        open={Boolean(deleteConfirm)}
        onClose={() => setDeleteConfirm(null)}
        title="Delete Draft Assessment"
        description={`Delete draft assessment "${deleteConfirm?.title ?? ''}"? Questions in the Question Bank are not affected.`}
        confirmLabel="Delete Draft"
        danger
        onConfirm={async () => {
          if (!profile || !deleteConfirm) return;
          await deleteDraftAssessment(deleteConfirm.id, profile);
          setDeleteConfirm(null);
          await qc.invalidateQueries({ queryKey: ['assessments'] });
          pushToast('Draft assessment deleted.', 'info');
        }}
      />
    </div>
  );
}
