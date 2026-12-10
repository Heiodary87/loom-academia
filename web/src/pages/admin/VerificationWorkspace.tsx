import React, { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  BookmarkPlus,
  Check,
  CheckCircle2,
  Copy,
  MapPin,
  Plus,
  Save,
  ShieldAlert,
  Trash2,
  XCircle,
} from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import {
  approveImportItemToQuestion,
  deleteCourseImportRule,
  getImportBatch,
  listCourseImages,
  listCourseImportRules,
  listCourseImports,
  listCourses,
  listImportItems,
  listTaxonomyNodes,
  rejectImportItem,
  saveCourseImportRule,
  signImageUrls,
  updateImportItemDraft,
} from '@/lib/dataService';
import { Button } from '@/components/ui/Button';
import { Card, SectionHeader } from '@/components/ui/Card';
import { Input, Select, Textarea } from '@/components/ui/Input';
import { Modal } from '@/components/ui/Modal';
import { EmptyState } from '@/components/ui/EmptyState';
import { ImageViewer } from '@/components/ui/ImageViewer';
import { useToast } from '@/components/ui/Toast';
import { canApproveImportItem } from '@shared/importValidation';
import type {
  AssociationConfidence,
  Difficulty,
  ImageAnnotation,
  ImportItem,
  ImportItemStatus,
  ImportPartDraft,
} from '@shared/types';

type QueueFilter = 'all' | ImportItemStatus;

const ITEM_STATUS_LABELS: Record<ImportItemStatus, string> = {
  needs_clarification: 'Needs clarification',
  pending_review: 'Pending review',
  approved: 'Approved',
  rejected: 'Rejected',
};

export function VerificationWorkspace() {
  const { importId: paramImportId } = useParams<{ importId?: string }>();
  const navigate = useNavigate();
  const { profile } = useAuth();
  const { pushToast } = useToast();
  const qc = useQueryClient();

  const [courseId, setCourseId] = useState('');
  const [selectedImportId, setSelectedImportId] = useState(paramImportId ?? '');
  const [statusFilter, setStatusFilter] = useState<QueueFilter>('all');
  const [selectedItemId, setSelectedItemId] = useState('');
  const [activeViewerImageId, setActiveViewerImageId] = useState('');

  // Editable draft state for active item
  const [stem, setStem] = useState('');
  const [nodeIds, setNodeIds] = useState<string[]>([]);
  const [difficulty, setDifficulty] = useState<Difficulty>('medium');
  const [tagsText, setTagsText] = useState('');
  const [imageIds, setImageIds] = useState<string[]>([]);
  const [annotations, setAnnotations] = useState<ImageAnnotation[]>([]);
  const [placeMode, setPlaceMode] = useState<'pin' | 'arrow' | null>(null);
  const [nextPinLabel, setNextPinLabel] = useState('1');
  const [parts, setParts] = useState<ImportPartDraft[]>([]);
  const [explanation, setExplanation] = useState('');
  const [associationConfidence, setAssociationConfidence] = useState<AssociationConfidence>('medium');

  // Import rules memory panel
  const [rulesModalOpen, setRulesModalOpen] = useState(false);
  const [ruleName, setRuleName] = useState('');
  const [rulePattern, setRulePattern] = useState('');
  const [ruleOpenInline, setRuleOpenInline] = useState(false);

  // Signed URL cache
  const [signedUrls, setSignedUrls] = useState<
    Record<string, { thumb: string; display: string; zoom: string }>
  >({});

  useEffect(() => {
    if (paramImportId) {
      setSelectedImportId(paramImportId);
    }
  }, [paramImportId]);

  const coursesQuery = useQuery({
    queryKey: ['courses'],
    queryFn: () => listCourses(),
  });

  const explicitBatchQuery = useQuery({
    queryKey: ['import-batch', paramImportId],
    queryFn: () => getImportBatch(paramImportId!),
    enabled: Boolean(paramImportId),
  });

  useEffect(() => {
    if (explicitBatchQuery.data?.courseId) {
      setCourseId(explicitBatchQuery.data.courseId);
    } else if (!courseId && coursesQuery.data && coursesQuery.data.length > 0) {
      setCourseId(coursesQuery.data[0]!.id);
    }
  }, [explicitBatchQuery.data, courseId, coursesQuery.data]);

  const courseImportsQuery = useQuery({
    queryKey: ['course-imports', courseId],
    queryFn: () => listCourseImports(courseId),
    enabled: Boolean(courseId),
  });

  useEffect(() => {
    if (!paramImportId && courseImportsQuery.data && courseImportsQuery.data.length > 0) {
      const currentExists = courseImportsQuery.data.some((b) => b.id === selectedImportId);
      if (!selectedImportId || !currentExists) {
        setSelectedImportId(courseImportsQuery.data[0]!.id);
      }
    }
  }, [paramImportId, courseImportsQuery.data, selectedImportId]);

  const activeBatch = useMemo(
    () =>
      explicitBatchQuery.data ??
      courseImportsQuery.data?.find((b) => b.id === selectedImportId) ??
      null,
    [explicitBatchQuery.data, courseImportsQuery.data, selectedImportId]
  );

  const itemsQuery = useQuery({
    queryKey: ['import-items', selectedImportId],
    queryFn: () => listImportItems(selectedImportId),
    enabled: Boolean(selectedImportId),
  });

  const nodesQuery = useQuery({
    queryKey: ['taxonomy', courseId],
    queryFn: () => listTaxonomyNodes(courseId, true),
    enabled: Boolean(courseId),
  });

  const courseImagesQuery = useQuery({
    queryKey: ['course-images', courseId],
    queryFn: () => listCourseImages(courseId),
    enabled: Boolean(courseId),
  });

  const rulesQuery = useQuery({
    queryKey: ['import-rules', courseId],
    queryFn: () => listCourseImportRules(courseId),
    enabled: Boolean(courseId),
  });

  const items = itemsQuery.data ?? [];
  const filteredItems = useMemo(() => {
    if (statusFilter === 'all') return items;
    return items.filter((it) => it.status === statusFilter);
  }, [items, statusFilter]);

  useEffect(() => {
    if (filteredItems.length === 0) {
      setSelectedItemId('');
      return;
    }
    if (!filteredItems.some((it) => it.id === selectedItemId)) {
      setSelectedItemId(filteredItems[0]!.id);
    }
  }, [filteredItems, selectedItemId]);

  const activeItem: ImportItem | null = useMemo(
    () => items.find((it) => it.id === selectedItemId) ?? null,
    [items, selectedItemId]
  );

  // Sync editor fields when active item changes
  useEffect(() => {
    if (!activeItem) return;
    setStem(activeItem.stem);
    setNodeIds(activeItem.suggestedNodeIds);
    setDifficulty(activeItem.difficulty ?? 'medium');
    setTagsText(activeItem.tags.join(', '));
    setImageIds(activeItem.imageIds);
    setAnnotations(activeItem.annotations);
    setParts(activeItem.parts);
    setExplanation(activeItem.explanation);
    setAssociationConfidence(activeItem.associationConfidence);
    setPlaceMode(null);
    setActiveViewerImageId(
      activeItem.imageIds[0] ?? activeItem.pageImageId ?? activeItem.candidateImageIds[0] ?? ''
    );
    const words = activeItem.stem
      .split(/\s+/)
      .filter((w) => w.length >= 5)
      .slice(0, 2);
    setRulePattern(words.join(', '));
    setRuleName(activeItem.sourceSection || activeItem.taxonomyPathSuggestion[0] || 'Topic mapping rule');
  }, [activeItem]);

  // Sign all relevant images for active item & course pool
  useEffect(() => {
    const idsToSign = new Set<string>();
    if (activeItem) {
      activeItem.imageIds.forEach((id) => idsToSign.add(id));
      activeItem.candidateImageIds.forEach((id) => idsToSign.add(id));
      if (activeItem.pageImageId) idsToSign.add(activeItem.pageImageId);
    }
    (courseImagesQuery.data ?? []).slice(0, 20).forEach((img) => idsToSign.add(img.id));

    const missing = Array.from(idsToSign).filter((id) => id && !signedUrls[id]).slice(0, 30);
    if (missing.length === 0) return;

    void signImageUrls(missing).then((urls) => {
      if (Object.keys(urls).length > 0) {
        setSignedUrls((prev) => ({ ...prev, ...urls }));
      }
    });
  }, [activeItem, courseImagesQuery.data, signedUrls]);

  const parsedTags = useMemo(
    () =>
      tagsText
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean),
    [tagsText]
  );

  const approvalCheck = useMemo(
    () => canApproveImportItem({ stem, parts, imageIds }),
    [stem, parts, imageIds]
  );

  const confirmAiAnswer = (partIdx: number, ansIdx: number) => {
    if (!profile) return;
    setParts((prev) =>
      prev.map((p, pi) =>
        pi !== partIdx
          ? p
          : {
              ...p,
              answers: p.answers.map((a, ai) =>
                ai !== ansIdx
                  ? a
                  : {
                      ...a,
                      origin: 'ai_proposed_approved',
                      confirmedBy: profile.uid,
                      confirmedAt: new Date().toISOString(),
                    }
              ),
            }
      )
    );
  };

  const updateAnswerText = (partIdx: number, ansIdx: number, nextText: string) => {
    if (!profile) return;
    setParts((prev) =>
      prev.map((p, pi) =>
        pi !== partIdx
          ? p
          : {
              ...p,
              answers: p.answers.map((a, ai) =>
                ai !== ansIdx
                  ? a
                  : {
                      ...a,
                      text: nextText,
                      origin: 'admin',
                      confirmedBy: profile.uid,
                      confirmedAt: new Date().toISOString(),
                    }
              ),
            }
      )
    );
  };

  const saveDraftMutation = useMutation({
    mutationFn: async () => {
      if (!activeItem) throw new Error('Select an item first.');
      await updateImportItemDraft(activeItem.importId, activeItem.id, {
        stem,
        parts,
        explanation,
        difficulty,
        tags: parsedTags,
        suggestedNodeIds: nodeIds,
        imageIds,
        annotations,
        associationConfidence,
        needsClarification: associationConfidence !== 'high' || imageIds.length === 0,
        uncertainReasons: associationConfidence === 'high' ? [] : activeItem.uncertainReasons,
      });
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['import-items', selectedImportId] });
      pushToast('Draft changes saved.', 'success');
    },
    onError: (err) => {
      pushToast(err instanceof Error ? err.message : 'Unable to save draft.', 'error');
    },
  });

  const approveMutation = useMutation({
    mutationFn: async () => {
      if (!activeItem || !profile) throw new Error('Missing item or reviewer profile.');
      return approveImportItemToQuestion({
        item: activeItem,
        batchFilename: activeBatch?.filename,
        draft: {
          stem,
          nodeIds,
          difficulty,
          tags: parsedTags,
          imageIds,
          annotations,
          parts,
          explanation,
        },
        actor: profile,
      });
    },
    onSuccess: (questionId) => {
      void qc.invalidateQueries({ queryKey: ['import-items', selectedImportId] });
      void qc.invalidateQueries({ queryKey: ['course-imports', courseId] });
      void qc.invalidateQueries({ queryKey: ['import-batch', paramImportId] });
      pushToast(
        `Approved into Question Bank (${questionId}) in Approved (unpublished) status.`,
        'success'
      );
    },
    onError: (err) => {
      pushToast(err instanceof Error ? err.message : 'Approval checks failed.', 'error');
    },
  });

  const rejectMutation = useMutation({
    mutationFn: async () => {
      if (!activeItem || !profile) throw new Error('Missing item or reviewer profile.');
      await rejectImportItem(activeItem.importId, activeItem.id, profile);
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['import-items', selectedImportId] });
      void qc.invalidateQueries({ queryKey: ['course-imports', courseId] });
      pushToast('Extracted item rejected.', 'success');
    },
    onError: (err) => {
      pushToast(err instanceof Error ? err.message : 'Unable to reject item.', 'error');
    },
  });

  const saveRuleMutation = useMutation({
    mutationFn: async () => {
      if (!profile || !courseId) throw new Error('Course context missing.');
      if (!ruleName.trim() || !rulePattern.trim() || nodeIds.length === 0) {
        throw new Error('Rule name, keyword pattern, and at least one selected taxonomy node are required.');
      }
      return saveCourseImportRule(
        courseId,
        {
          name: ruleName,
          keywordPattern: rulePattern,
          targetNodeIds: nodeIds,
          defaultDifficulty: difficulty,
          defaultTags: parsedTags,
        },
        profile
      );
    },
    onSuccess: () => {
      setRuleOpenInline(false);
      void qc.invalidateQueries({ queryKey: ['import-rules', courseId] });
      pushToast('Import rule remembered for future document imports.', 'success');
    },
    onError: (err) => {
      pushToast(err instanceof Error ? err.message : 'Unable to save import rule.', 'error');
    },
  });

  const deleteRuleMutation = useMutation({
    mutationFn: async (ruleId: string) => {
      if (!profile || !courseId) return;
      await deleteCourseImportRule(courseId, ruleId, profile);
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['import-rules', courseId] });
    },
  });

  const candidateIdsForActive = useMemo(() => {
    if (!activeItem) return [];
    const set = new Set<string>([
      ...activeItem.imageIds,
      ...activeItem.candidateImageIds,
      ...(activeItem.pageImageId ? [activeItem.pageImageId] : []),
      ...imageIds,
    ]);
    return Array.from(set).filter(Boolean);
  }, [activeItem, imageIds]);

  const counts = useMemo(() => {
    const out = { all: items.length, needs_clarification: 0, pending_review: 0, approved: 0, rejected: 0 };
    for (const it of items) {
      out[it.status]++;
    }
    return out;
  }, [items]);

  const toggleImageAssociation = (imgId: string) => {
    setImageIds((prev) =>
      prev.includes(imgId) ? prev.filter((id) => id !== imgId) : [...prev, imgId]
    );
  };

  return (
    <div className="space-y-5">
      <SectionHeader
        kicker="Phase 3 · Three-Pane Verification Workspace"
        title={activeBatch ? `Verify: ${activeBatch.filename}` : 'Verification Workspace'}
        description="Inspect source pages and cropped figures, resolve uncertain associations, confirm or replace any AI-proposed answers, and approve vetted questions into the bank (unpublished)."
        action={
          <div className="flex flex-wrap items-center gap-2">
            <Link to="/admin/imports">
              <Button variant="ghost" size="sm">
                <ArrowLeft className="w-4 h-4" />
                Imports
              </Button>
            </Link>
            <Select
              aria-label="Course"
              value={courseId}
              onChange={(e) => {
                setCourseId(e.target.value);
                setSelectedImportId('');
                if (paramImportId) navigate('/admin/verify');
              }}
              className="w-48"
            >
              {(coursesQuery.data ?? []).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.code ? `${c.code} — ${c.name}` : c.name}
                </option>
              ))}
            </Select>
            <Select
              aria-label="Import batch"
              value={selectedImportId}
              onChange={(e) => navigate(`/admin/imports/${e.target.value}/verify`)}
              className="w-56"
            >
              {(courseImportsQuery.data ?? []).map((b) => (
                <option key={b.id} value={b.id}>
                  {b.filename} ({b.extractedCount})
                </option>
              ))}
            </Select>
            <Button variant="secondary" size="sm" onClick={() => setRulesModalOpen(true)}>
              <BookmarkPlus className="w-4 h-4" />
              Import Rules ({rulesQuery.data?.length ?? 0})
            </Button>
          </div>
        }
      />

      {!selectedImportId || items.length === 0 ? (
        <EmptyState
          title="No extracted items in this batch"
          description="Select an import batch with extracted questions or upload a new source document in Document Imports."
          action={
            <Link to="/admin/imports">
              <Button>
                Go to Document Imports
                <ArrowRight className="w-4 h-4" />
              </Button>
            </Link>
          }
        />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          {/* LEFT PANE: Source Page + Candidate Figure Viewer & Pin/Arrow Tools */}
          <Card className="lg:col-span-4 p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="small-caps-label">Source Page & Figures</span>
              {activeItem && (
                <span className="text-xs font-mono-num text-[var(--ink-muted)]">
                  Unit / Page {activeItem.page}
                </span>
              )}
            </div>

            {activeViewerImageId && signedUrls[activeViewerImageId] ? (
              <ImageViewer
                src={signedUrls[activeViewerImageId]!.display}
                alt="Extracted document figure"
                annotations={annotations.filter((a) => a.imageId === activeViewerImageId)}
                interactivePlaceMode={placeMode}
                onPlaceAnnotation={(coords) => {
                  const newAnn: ImageAnnotation = {
                    id: `ann_${Date.now()}`,
                    imageId: activeViewerImageId,
                    type: placeMode === 'arrow' ? 'arrow' : 'pin',
                    label: nextPinLabel.trim() || String(annotations.length + 1),
                    x: coords.x,
                    y: coords.y,
                    ...(coords.x2 !== undefined ? { x2: coords.x2, y2: coords.y2 } : {}),
                  };
                  setAnnotations((prev) => [...prev, newAnn]);
                  setNextPinLabel((cur) => (/^\d+$/.test(cur) ? String(Number(cur) + 1) : cur));
                  setPlaceMode(null);
                }}
                className="aspect-[4/3]"
              />
            ) : (
              <div className="aspect-[4/3] rounded-[6px] border border-dashed border-[var(--border)] bg-[var(--bg-paper)] flex items-center justify-center text-xs text-[var(--ink-muted)] p-4 text-center">
                No image currently linked or preview loading. Choose a candidate figure or course image below.
              </div>
            )}

            {/* Annotation Toolbar */}
            {activeViewerImageId && (
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <Input
                  aria-label="Pin label"
                  value={nextPinLabel}
                  onChange={(e) => setNextPinLabel(e.target.value)}
                  className="w-16 h-8 text-xs"
                  placeholder="1"
                />
                <Button
                  size="sm"
                  variant={placeMode === 'pin' ? 'primary' : 'secondary'}
                  onClick={() => setPlaceMode((m) => (m === 'pin' ? null : 'pin'))}
                >
                  <MapPin className="w-3.5 h-3.5" />
                  Pin
                </Button>
                <Button
                  size="sm"
                  variant={placeMode === 'arrow' ? 'primary' : 'secondary'}
                  onClick={() => setPlaceMode((m) => (m === 'arrow' ? null : 'arrow'))}
                >
                  <ArrowRight className="w-3.5 h-3.5" />
                  Arrow
                </Button>
                {annotations.length > 0 && (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setAnnotations((prev) => prev.slice(0, -1))}
                  >
                    Undo
                  </Button>
                )}
              </div>
            )}

            {/* Candidate Figure Switcher & Association Checkboxes */}
            <div className="space-y-2 pt-2 border-t border-[var(--border)]">
              <p className="small-caps-label">Candidate & Page Images</p>
              <div className="grid grid-cols-3 gap-2">
                {candidateIdsForActive.map((cid) => {
                  const url = signedUrls[cid]?.thumb;
                  const isAttached = imageIds.includes(cid);
                  const isViewing = activeViewerImageId === cid;
                  const isPageRender = cid === activeItem?.pageImageId;
                  return (
                    <div
                      key={cid}
                      className={`border rounded-[6px] p-1 space-y-1 transition-colors ${
                        isViewing
                          ? 'border-[var(--gold)] bg-[var(--gold-soft)]'
                          : 'border-[var(--border)] bg-[var(--bg-paper)]'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => setActiveViewerImageId(cid)}
                        className="w-full aspect-square rounded-[4px] overflow-hidden bg-[var(--bg-subtle)] flex items-center justify-center"
                      >
                        {url ? (
                          <img src={url} alt={cid} className="w-full h-full object-cover" />
                        ) : (
                          <span className="text-[10px] font-mono-num text-[var(--ink-muted)]">Loading</span>
                        )}
                      </button>
                      <label className="flex items-center justify-between gap-1 text-[11px] px-1 cursor-pointer">
                        <span className="truncate text-[var(--ink-muted)]">
                          {isPageRender ? 'Full Page' : 'Figure'}
                        </span>
                        <input
                          type="checkbox"
                          checked={isAttached}
                          onChange={() => toggleImageAssociation(cid)}
                        />
                      </label>
                    </div>
                  );
                })}
              </div>

              {/* Swap from Course Repository */}
              <div className="pt-1">
                <Select
                  aria-label="Attach existing course image"
                  value=""
                  onChange={(e) => {
                    const id = e.target.value;
                    if (!id) return;
                    if (!imageIds.includes(id)) setImageIds((prev) => [...prev, id]);
                    setActiveViewerImageId(id);
                  }}
                >
                  <option value="">+ Link image from course repository…</option>
                  {(courseImagesQuery.data ?? []).map((img) => (
                    <option key={img.id} value={img.id}>
                      {img.rights.ownerOrSource} ({img.width}×{img.height})
                    </option>
                  ))}
                </Select>
              </div>
            </div>
          </Card>

          {/* CENTRE PANE: Filterable Queue of Extracted Questions */}
          <Card className="lg:col-span-3 p-3 space-y-3">
            <div className="flex flex-wrap gap-1 border-b border-[var(--border)] pb-2">
              {(
                [
                  ['all', `All (${counts.all})`],
                  ['needs_clarification', `Clarify (${counts.needs_clarification})`],
                  ['pending_review', `Pending (${counts.pending_review})`],
                  ['approved', `Approved (${counts.approved})`],
                  ['rejected', `Rejected (${counts.rejected})`],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setStatusFilter(key)}
                  className={`px-2 py-1 text-xs rounded-[4px] border transition-colors ${
                    statusFilter === key
                      ? 'bg-[var(--navy)] text-white border-transparent'
                      : 'bg-[var(--bg-paper)] text-[var(--ink-muted)] border-[var(--border)] hover:text-[var(--ink)]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="space-y-2 max-h-[70vh] overflow-y-auto pr-1">
              {filteredItems.map((it) => {
                const selected = it.id === selectedItemId;
                return (
                  <button
                    key={it.id}
                    type="button"
                    onClick={() => setSelectedItemId(it.id)}
                    className={`w-full text-left p-3 rounded-[6px] border transition-colors space-y-1.5 ${
                      selected
                        ? 'border-[var(--gold)] bg-[var(--gold-soft)]'
                        : 'border-[var(--border)] bg-[var(--bg-paper)] hover:border-[var(--navy)]/40'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-mono-num font-semibold text-[var(--ink)]">
                        P.{it.page} {it.originalNumber ? `· #${it.originalNumber}` : ''}
                      </span>
                      <span
                        className={`text-[11px] font-medium ${
                          it.status === 'approved'
                            ? 'text-[var(--forest)]'
                            : it.status === 'needs_clarification'
                            ? 'text-[var(--amber)]'
                            : it.status === 'rejected'
                            ? 'text-[var(--crimson)]'
                            : 'text-[var(--ink-muted)]'
                        }`}
                      >
                        {ITEM_STATUS_LABELS[it.status]}
                      </span>
                    </div>
                    <p className="text-xs text-[var(--ink)] line-clamp-2">
                      {it.stem || '(Empty stem — needs review)'}
                    </p>
                    <div className="flex flex-wrap gap-2 text-[11px]">
                      {it.hasUnconfirmedAiAnswers && (
                        <span className="text-[var(--amber)] font-medium">AI-Proposed</span>
                      )}
                      {it.duplicateMatches.length > 0 && (
                        <span className="text-[var(--crimson)] font-medium">Duplicate?</span>
                      )}
                      {it.associationConfidence !== 'high' && (
                        <span className="text-[var(--ink-muted)]">
                          Conf: {it.associationConfidence}
                        </span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          </Card>

          {/* RIGHT PANE: Detailed Verification, AI-Proposed Confirmation, Taxonomy & Approval */}
          <Card className="lg:col-span-5 p-4 sm:p-5 space-y-4">
            {!activeItem ? (
              <p className="text-sm text-[var(--ink-muted)]">Select an extracted item from the queue.</p>
            ) : (
              <>
                {/* Clarification Queue & Duplicate Alert */}
                {(activeItem.needsClarification ||
                  activeItem.uncertainReasons.length > 0 ||
                  activeItem.duplicateMatches.length > 0) && (
                  <div className="p-3.5 rounded-[6px] border border-[var(--amber)]/40 bg-[var(--amber)]/10 space-y-2 text-xs">
                    <div className="flex items-center gap-1.5 font-semibold text-[var(--amber)]">
                      <AlertTriangle className="w-4 h-4 shrink-0" />
                      <span>Clarification & Quality Queue</span>
                    </div>
                    {activeItem.clarificationQuestion && (
                      <p className="text-[var(--ink)] font-medium">{activeItem.clarificationQuestion}</p>
                    )}
                    {activeItem.uncertainReasons.length > 0 && (
                      <ul className="list-disc pl-4 space-y-0.5 text-[var(--ink-muted)]">
                        {activeItem.uncertainReasons.map((r, idx) => (
                          <li key={idx}>{r}</li>
                        ))}
                      </ul>
                    )}
                    {activeItem.duplicateMatches.length > 0 && (
                      <div className="pt-1 border-t border-[var(--amber)]/30 space-y-1">
                        <div className="flex items-center gap-1 font-semibold text-[var(--crimson)]">
                          <Copy className="w-3.5 h-3.5" />
                          <span>Potential Duplicates Detected</span>
                        </div>
                        {activeItem.duplicateMatches.map((d, idx) => (
                          <p key={idx} className="text-[var(--ink)] font-mono-num">
                            • {d.label}
                          </p>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {activeItem.status === 'approved' && activeItem.createdQuestionId && (
                  <div className="p-3 rounded-[6px] border border-[var(--forest)]/40 bg-[var(--forest)]/10 flex items-center justify-between text-xs">
                    <span className="flex items-center gap-1.5 text-[var(--forest)] font-medium">
                      <CheckCircle2 className="w-4 h-4" />
                      Approved to Bank ({activeItem.createdQuestionId}) — Unpublished until explicitly published
                    </span>
                    <Link to="/admin/questions" className="underline font-medium text-[var(--ink)]">
                      Open Bank
                    </Link>
                  </div>
                )}

                <div className="space-y-3">
                  <div>
                    <label className="small-caps-label block mb-1">Question Stem</label>
                    <Textarea
                      rows={3}
                      value={stem}
                      onChange={(e) => setStem(e.target.value)}
                      placeholder="Clinical vignette or anatomical prompt..."
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="small-caps-label block mb-1">Difficulty</label>
                      <Select
                        value={difficulty}
                        onChange={(e) => setDifficulty(e.target.value as Difficulty)}
                      >
                        <option value="easy">Easy</option>
                        <option value="medium">Medium</option>
                        <option value="hard">Hard</option>
                      </Select>
                    </div>
                    <div>
                      <label className="small-caps-label block mb-1">Figure Link Confidence</label>
                      <Select
                        value={associationConfidence}
                        onChange={(e) => setAssociationConfidence(e.target.value as AssociationConfidence)}
                      >
                        <option value="high">High (Verified)</option>
                        <option value="medium">Medium</option>
                        <option value="low">Low</option>
                      </Select>
                    </div>
                    <div>
                      <label className="small-caps-label block mb-1">Tags (comma-separated)</label>
                      <Input
                        value={tagsText}
                        onChange={(e) => setTagsText(e.target.value)}
                        placeholder="thorax, radiograph"
                      />
                    </div>
                  </div>

                  {/* Taxonomy Picker + Remember ImportRule */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <label className="small-caps-label">
                        Taxonomy Topics
                        {activeItem.taxonomyPathSuggestion.length > 0 && (
                          <span className="ml-2 normal-case font-normal text-[var(--ink-muted)]">
                            (AI path: {activeItem.taxonomyPathSuggestion.join(' › ')})
                          </span>
                        )}
                      </label>
                      <button
                        type="button"
                        onClick={() => setRuleOpenInline((v) => !v)}
                        className="text-xs text-[var(--navy)] dark:text-[var(--gold)] hover:underline inline-flex items-center gap-1"
                      >
                        <BookmarkPlus className="w-3.5 h-3.5" />
                        Remember rule
                      </button>
                    </div>

                    <div className="max-h-28 overflow-y-auto border border-[var(--border)] rounded-[6px] p-2 bg-[var(--bg-paper)] flex flex-wrap gap-2">
                      {(nodesQuery.data ?? []).length === 0 ? (
                        <span className="text-xs text-[var(--ink-muted)]">
                          No taxonomy nodes configured yet for this course.
                        </span>
                      ) : (
                        (nodesQuery.data ?? []).map((n) => {
                          const checked = nodeIds.includes(n.id);
                          return (
                            <label
                              key={n.id}
                              className={`inline-flex items-center gap-1.5 px-2 py-1 rounded-[4px] border text-xs cursor-pointer ${
                                checked
                                  ? 'bg-[var(--navy)] text-white border-transparent'
                                  : 'bg-[var(--bg-surface)] text-[var(--ink)] border-[var(--border)]'
                              }`}
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() =>
                                  setNodeIds((prev) =>
                                    prev.includes(n.id) ? prev.filter((id) => id !== n.id) : [...prev, n.id]
                                  )
                                }
                                className="sr-only"
                              />
                              <span>{'— '.repeat(n.depth)}{n.name}</span>
                            </label>
                          );
                        })
                      )}
                    </div>

                    {ruleOpenInline && (
                      <div className="p-3 rounded-[6px] border border-[var(--gold)]/40 bg-[var(--gold-soft)] space-y-2">
                        <p className="text-xs font-medium text-[var(--ink)]">
                          Save Course Mapping Rule (`importRules`)
                        </p>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          <Input
                            value={ruleName}
                            onChange={(e) => setRuleName(e.target.value)}
                            placeholder="Rule name (e.g., Brachial plexus)"
                          />
                          <Input
                            value={rulePattern}
                            onChange={(e) => setRulePattern(e.target.value)}
                            placeholder="Keywords (comma-separated)"
                          />
                        </div>
                        <div className="flex justify-end gap-2">
                          <Button variant="ghost" size="sm" onClick={() => setRuleOpenInline(false)}>
                            Cancel
                          </Button>
                          <Button
                            size="sm"
                            loading={saveRuleMutation.isPending}
                            onClick={() => saveRuleMutation.mutate()}
                          >
                            Save Mapping Rule
                          </Button>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Question Parts & AI-Proposed Answer Verification */}
                  <div className="space-y-3 pt-2 border-t border-[var(--border)]">
                    <div className="flex items-center justify-between">
                      <span className="small-caps-label">Question Parts & Answer Keys</span>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() =>
                          setParts((prev) => [
                            ...prev,
                            {
                              key: String.fromCharCode(65 + prev.length),
                              label: `Part ${String.fromCharCode(65 + prev.length)}`,
                              prompt: '',
                              marks: 1,
                              mode: 'single',
                              answers: [{ text: '', origin: 'admin', typoTolerance: 0 }],
                            },
                          ])
                        }
                      >
                        <Plus className="w-3.5 h-3.5" />
                        Add part
                      </Button>
                    </div>

                    {parts.map((part, pIdx) => (
                      <div
                        key={`${part.key}_${pIdx}`}
                        className="p-3 rounded-[6px] border border-[var(--border)] bg-[var(--bg-paper)] space-y-2.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-[var(--ink)]">{part.label}</span>
                          <div className="flex items-center gap-2">
                            <Select
                              aria-label={`${part.label} matching mode`}
                              value={part.mode}
                              onChange={(e) =>
                                setParts((prev) =>
                                  prev.map((p, idx) =>
                                    idx === pIdx
                                      ? { ...p, mode: e.target.value as ImportPartDraft['mode'] }
                                      : p
                                  )
                                )
                              }
                              className="h-8 text-xs w-28"
                            >
                              <option value="single">Single</option>
                              <option value="any_of">Any of</option>
                              <option value="all_of">All of</option>
                            </Select>
                            {parts.length > 1 && (
                              <button
                                type="button"
                                aria-label="Remove part"
                                onClick={() => setParts((prev) => prev.filter((_, idx) => idx !== pIdx))}
                                className="text-[var(--ink-muted)] hover:text-[var(--crimson)]"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </div>

                        <Input
                          value={part.prompt}
                          onChange={(e) =>
                            setParts((prev) =>
                              prev.map((p, idx) => (idx === pIdx ? { ...p, prompt: e.target.value } : p))
                            )
                          }
                          placeholder="Sub-question prompt..."
                        />

                        <div className="space-y-2">
                          {part.answers.map((ans, aIdx) => {
                            const isAiUnconfirmed = ans.origin === 'ai_proposed';
                            return (
                              <div
                                key={aIdx}
                                className={`p-2 rounded-[6px] border space-y-1.5 ${
                                  isAiUnconfirmed
                                    ? 'border-[var(--amber)] bg-[var(--amber)]/10'
                                    : 'border-[var(--border)] bg-[var(--bg-surface)]'
                                }`}
                              >
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  {isAiUnconfirmed ? (
                                    <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--amber)]">
                                      <ShieldAlert className="w-3.5 h-3.5" />
                                      AI-Proposed — Confirm before saving
                                    </span>
                                  ) : (
                                    <span className="text-[11px] font-medium text-[var(--forest)]">
                                      {ans.origin === 'document'
                                        ? 'Source Document'
                                        : ans.origin === 'ai_proposed_approved'
                                        ? 'AI-Proposed (Confirmed)'
                                        : 'Faculty Entered'}
                                    </span>
                                  )}

                                  <div className="flex items-center gap-1.5">
                                    {isAiUnconfirmed && (
                                      <Button
                                        size="sm"
                                        variant="secondary"
                                        onClick={() => confirmAiAnswer(pIdx, aIdx)}
                                        className="h-7 px-2 text-xs"
                                      >
                                        <Check className="w-3 h-3" />
                                        Confirm AI Answer
                                      </Button>
                                    )}
                                    <button
                                      type="button"
                                      aria-label="Remove answer"
                                      onClick={() =>
                                        setParts((prev) =>
                                          prev.map((p, idx) =>
                                            idx === pIdx
                                              ? {
                                                  ...p,
                                                  answers: p.answers.filter((_, j) => j !== aIdx),
                                                }
                                              : p
                                          )
                                        )
                                      }
                                      className="text-[var(--ink-muted)] hover:text-[var(--crimson)]"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  </div>
                                </div>

                                <Input
                                  value={ans.text}
                                  onChange={(e) => updateAnswerText(pIdx, aIdx, e.target.value)}
                                  placeholder="Accepted answer text..."
                                />
                              </div>
                            );
                          })}

                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() =>
                              setParts((prev) =>
                                prev.map((p, idx) =>
                                  idx === pIdx
                                    ? {
                                        ...p,
                                        answers: [
                                          ...p.answers,
                                          {
                                            text: '',
                                            origin: 'admin',
                                            typoTolerance: 0,
                                          },
                                        ],
                                      }
                                    : p
                                )
                              )
                            }
                          >
                            <Plus className="w-3.5 h-3.5" />
                            Add accepted answer
                          </Button>
                        </div>
                      </div>
                    ))}
                  </div>

                  <div>
                    <label className="small-caps-label block mb-1">Academic Explanation</label>
                    <Textarea
                      rows={2}
                      value={explanation}
                      onChange={(e) => setExplanation(e.target.value)}
                      placeholder="Concise rationale shown during post-exam review..."
                    />
                  </div>
                </div>

                {!approvalCheck.allowed && activeItem.status !== 'approved' && (
                  <p className="text-xs text-[var(--amber)] font-medium">
                    Approval blocked: {approvalCheck.reason}
                  </p>
                )}

                <div className="pt-3 border-t border-[var(--border)] flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Button
                      variant="secondary"
                      size="sm"
                      loading={saveDraftMutation.isPending}
                      onClick={() => saveDraftMutation.mutate()}
                    >
                      <Save className="w-3.5 h-3.5" />
                      Save Draft
                    </Button>
                    <Button
                      variant="danger"
                      size="sm"
                      disabled={activeItem.status === 'approved'}
                      loading={rejectMutation.isPending}
                      onClick={() => rejectMutation.mutate()}
                    >
                      <XCircle className="w-3.5 h-3.5" />
                      Reject
                    </Button>
                  </div>

                  <Button
                    disabled={!approvalCheck.allowed || activeItem.status === 'approved'}
                    loading={approveMutation.isPending}
                    onClick={() => approveMutation.mutate()}
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    {activeItem.status === 'approved' ? 'Approved' : 'Approve to Bank'}
                  </Button>
                </div>
              </>
            )}
          </Card>
        </div>
      )}

      {/* Course Import Rules Modal */}
      <Modal
        open={rulesModalOpen}
        onClose={() => setRulesModalOpen(false)}
        title="Course Import Mapping Rules"
      >
        <div className="space-y-4">
          <p className="text-xs text-[var(--ink-muted)]">
            Remembered keyword-to-taxonomy rules are automatically applied during future document ingestion runs in this course.
          </p>
          {(rulesQuery.data ?? []).length === 0 ? (
            <p className="text-sm text-[var(--ink-muted)] py-4 text-center">
              No saved import rules yet. Use “Remember rule” while verifying an item to create one.
            </p>
          ) : (
            <div className="space-y-2 max-h-72 overflow-y-auto">
              {(rulesQuery.data ?? []).map((rule) => (
                <div
                  key={rule.id}
                  className="p-3 rounded-[6px] border border-[var(--border)] bg-[var(--bg-paper)] flex items-start justify-between gap-3"
                >
                  <div className="space-y-0.5 text-xs">
                    <p className="font-semibold text-[var(--ink)]">{rule.name}</p>
                    <p className="font-mono-num text-[var(--ink-muted)]">
                      Keywords: {rule.keywordPattern}
                    </p>
                    <p className="text-[var(--ink-muted)]">
                      Target nodes: {rule.targetNodeIds.length} · Difficulty: {rule.defaultDifficulty ?? 'unchanged'}
                    </p>
                  </div>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => deleteRuleMutation.mutate(rule.id)}
                  >
                    <Trash2 className="w-3.5 h-3.5 text-[var(--crimson)]" />
                  </Button>
                </div>
              ))}
            </div>
          )}
        </div>
      </Modal>
    </div>
  );
}
