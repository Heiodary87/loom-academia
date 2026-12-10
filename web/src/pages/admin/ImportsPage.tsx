import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  FileArchive,
  FileSpreadsheet,
  FileText,
  FileUp,
  Presentation,
  RefreshCw,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import {
  fetchImportState,
  listCourseImports,
  listCourses,
  retryImportJob,
  signImportUpload,
  startImportJob,
  uploadImportFileToSignedUrl,
  type SignedImportUploadInfo,
} from '@/lib/dataService';
import { Button } from '@/components/ui/Button';
import { Card, SectionHeader } from '@/components/ui/Card';
import { Select } from '@/components/ui/Input';
import { EmptyState } from '@/components/ui/EmptyState';
import { useToast } from '@/components/ui/Toast';
import { estimateImportCost } from '@shared/importValidation';
import type { ImportBatch, ImportCostEstimate, ImportSourceType } from '@shared/types';

function inferClientSourceType(filename: string): ImportSourceType | null {
  const lower = filename.toLowerCase();
  if (lower.endsWith('.pdf')) return 'pdf';
  if (lower.endsWith('.docx')) return 'docx';
  if (lower.endsWith('.pptx')) return 'pptx';
  if (lower.endsWith('.csv') || lower.endsWith('.zip')) return 'csv_zip';
  return null;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function SourceIcon({ type }: { type: ImportSourceType }) {
  if (type === 'pptx') return <Presentation className="w-4 h-4 text-[var(--gold)]" strokeWidth={1.5} />;
  if (type === 'csv_zip') return <FileSpreadsheet className="w-4 h-4 text-[var(--forest)]" strokeWidth={1.5} />;
  return <FileText className="w-4 h-4 text-[var(--navy)] dark:text-[var(--gold)]" strokeWidth={1.5} />;
}

const STATUS_STYLE: Record<ImportBatch['status'], { label: string; cls: string }> = {
  uploaded: { label: 'Uploaded', cls: 'bg-[var(--bg-subtle)] text-[var(--ink)] border-[var(--border)]' },
  validating: { label: 'Validating', cls: 'bg-[var(--gold-soft)] text-[var(--amber)] border-[var(--gold)]/40' },
  parsing: { label: 'Parsing', cls: 'bg-[var(--gold-soft)] text-[var(--amber)] border-[var(--gold)]/40' },
  extracting: { label: 'Extracting', cls: 'bg-[var(--gold-soft)] text-[var(--amber)] border-[var(--gold)]/40' },
  ready_for_review: {
    label: 'Ready for Review',
    cls: 'bg-[var(--forest)]/10 text-[var(--forest)] border-[var(--forest)]/30',
  },
  completed: {
    label: 'Completed',
    cls: 'bg-[var(--forest)]/15 text-[var(--forest)] border-[var(--forest)]/40',
  },
  failed: {
    label: 'Failed',
    cls: 'bg-[var(--crimson)]/10 text-[var(--crimson)] border-[var(--crimson)]/30',
  },
};

export function ImportsPage() {
  const { profile } = useAuth();
  const { pushToast } = useToast();
  const qc = useQueryClient();

  const isAdmin = profile?.role === 'superadmin' || profile?.role === 'admin';
  const [courseId, setCourseId] = useState('');
  const [primaryFile, setPrimaryFile] = useState<File | null>(null);
  const [companionZip, setCompanionZip] = useState<File | null>(null);
  const [stagedUpload, setStagedUpload] = useState<{
    signed: SignedImportUploadInfo;
    sha256: string;
    detectedMime: string;
    estimatedUnits: number;
    costEstimate: ImportCostEstimate;
  } | null>(null);
  const [uploadingStage, setUploadingStage] = useState(false);
  const [expandedBatchId, setExpandedBatchId] = useState<string | null>(null);
  const [activePollingId, setActivePollingId] = useState<string | null>(null);

  const coursesQuery = useQuery({
    queryKey: ['courses'],
    queryFn: () => listCourses(),
  });

  useEffect(() => {
    if (!courseId && coursesQuery.data && coursesQuery.data.length > 0) {
      setCourseId(coursesQuery.data[0]!.id);
    }
  }, [courseId, coursesQuery.data]);

  const importsQuery = useQuery({
    queryKey: ['course-imports', courseId],
    queryFn: () => listCourseImports(courseId),
    enabled: Boolean(courseId),
    refetchInterval: (query) => {
      const list = query.state.data;
      const hasActive =
        Boolean(activePollingId) ||
        Boolean(
          list?.some((b) => ['uploaded', 'validating', 'parsing', 'extracting'].includes(b.status))
        );
      return hasActive ? 2500 : false;
    },
  });

  const activeStateQuery = useQuery({
    queryKey: ['import-live-state', activePollingId],
    queryFn: () => fetchImportState(activePollingId!),
    enabled: Boolean(activePollingId),
    refetchInterval: 2000,
  });

  useEffect(() => {
    const st = activeStateQuery.data?.batch?.status;
    if (st === 'ready_for_review' || st === 'completed' || st === 'failed') {
      setActivePollingId(null);
      void qc.invalidateQueries({ queryKey: ['course-imports', courseId] });
    }
  }, [activeStateQuery.data, courseId, qc]);

  const preflightEstimate = useMemo(() => {
    if (!primaryFile) return null;
    const sourceType = inferClientSourceType(primaryFile.name);
    if (!sourceType) return null;
    const roughUnits =
      sourceType === 'csv_zip'
        ? Math.max(1, Math.round(primaryFile.size / 220))
        : Math.max(1, Math.ceil(primaryFile.size / 85_000));
    return estimateImportCost({
      sourceType,
      bytes: primaryFile.size + (companionZip?.size ?? 0),
      unitCount: Math.min(80, roughUnits),
    });
  }, [primaryFile, companionZip]);

  const handleStageAndValidate = async () => {
    if (!courseId || !primaryFile) return;
    setUploadingStage(true);
    try {
      const signed = await signImportUpload({
        courseId,
        filename: primaryFile.name,
        bytes: primaryFile.size,
        ...(companionZip ? { companionFilename: companionZip.name, companionBytes: companionZip.size } : {}),
      });

      const primaryRes = await uploadImportFileToSignedUrl(signed.uploadUrl, primaryFile);
      if (companionZip && signed.companionUploadUrl) {
        await uploadImportFileToSignedUrl(signed.companionUploadUrl, companionZip);
      }

      setStagedUpload({
        signed,
        sha256: primaryRes.sha256,
        detectedMime: primaryRes.detectedMime,
        estimatedUnits: primaryRes.estimatedUnits,
        costEstimate: primaryRes.costEstimate,
      });

      pushToast(
        `Document validated (${primaryRes.detectedMime}, ${primaryRes.estimatedUnits} unit(s)). Ready to start extraction.`,
        'success'
      );
    } catch (err) {
      pushToast(
        err instanceof Error ? err.message : 'Invalid document upload.',
        'error'
      );
    } finally {
      setUploadingStage(false);
    }
  };

  const startJobMutation = useMutation({
    mutationFn: async () => {
      if (!stagedUpload) throw new Error('Stage and validate a document first.');
      return startImportJob(stagedUpload.signed.importId);
    },
    onSuccess: (batch) => {
      setActivePollingId(batch.id);
      setExpandedBatchId(batch.id);
      setStagedUpload(null);
      setPrimaryFile(null);
      setCompanionZip(null);
      void qc.invalidateQueries({ queryKey: ['course-imports', courseId] });
      pushToast(`Extraction job queued for ${batch.filename}.`, 'success');
    },
    onError: (err) => {
      pushToast(err instanceof Error ? err.message : 'Unable to start ingestion job.', 'error');
    },
  });

  const retryMutation = useMutation({
    mutationFn: (importId: string) => retryImportJob(importId),
    onSuccess: (batch) => {
      setActivePollingId(batch.id);
      void qc.invalidateQueries({ queryKey: ['course-imports', courseId] });
      pushToast('Batch re-queued.', 'success');
    },
    onError: (err) => {
      pushToast(err instanceof Error ? err.message : 'Unable to retry batch.', 'error');
    },
  });

  const batches = importsQuery.data ?? [];

  return (
    <div className="space-y-6">
      <SectionHeader
        kicker="Phase 3 · Document Ingestion Pipeline"
        title="Document Imports"
        description="Upload academic PDFs, DOCX handouts, PPTX spot decks, or CSV+ZIP packages. Every extraction enters the human verification workspace and is never auto-published."
        action={
          <div className="flex items-center gap-2">
            <Select
              aria-label="Course"
              value={courseId}
              onChange={(e) => {
                setCourseId(e.target.value);
                setStagedUpload(null);
              }}
              className="w-60"
            >
              {(coursesQuery.data ?? []).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.code ? `${c.code} — ${c.name}` : c.name}
                </option>
              ))}
            </Select>
            <Link to="/admin/verify">
              <Button variant="secondary">
                Verification Queue
                <ArrowRight className="w-4 h-4" />
              </Button>
            </Link>
          </div>
        }
      />

      {isAdmin && (
        <Card className="p-5 sm:p-6 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h2 className="text-lg font-display text-[var(--ink)]">Upload & Validate Source Document</h2>
              <p className="text-xs text-[var(--ink-muted)]">
                Magic-byte signature verification, ZIP-bomb & XML-entity guards, Ghostscript page rendering, and token cost estimation run before AI extraction.
              </p>
            </div>
            <span className="inline-flex items-center gap-1.5 text-xs text-[var(--forest)] font-medium">
              <ShieldCheck className="w-4 h-4" />
              Never auto-published
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <label className="block border border-dashed border-[var(--border)] rounded-[6px] p-4 bg-[var(--bg-paper)] hover:border-[var(--gold)] transition-colors cursor-pointer">
              <span className="small-caps-label block mb-1">Primary Document (.pdf, .docx, .pptx, .csv, .zip)</span>
              <input
                type="file"
                accept=".pdf,.docx,.pptx,.csv,.zip"
                onChange={(e) => {
                  const file = e.target.files?.[0] ?? null;
                  setPrimaryFile(file);
                  setStagedUpload(null);
                }}
                className="block w-full text-sm text-[var(--ink-muted)] file:mr-3 file:py-1.5 file:px-3 file:rounded-[6px] file:border file:border-[var(--border)] file:bg-[var(--bg-surface)] file:text-xs file:font-medium file:text-[var(--ink)]"
              />
              {primaryFile && (
                <p className="mt-2 text-xs font-mono-num text-[var(--ink)]">
                  Selected: {primaryFile.name} ({formatBytes(primaryFile.size)})
                </p>
              )}
            </label>

            <label className="block border border-dashed border-[var(--border)] rounded-[6px] p-4 bg-[var(--bg-paper)] hover:border-[var(--gold)] transition-colors cursor-pointer">
              <span className="small-caps-label flex items-center gap-1.5 mb-1">
                <FileArchive className="w-3.5 h-3.5" />
                Companion Images Archive (.zip, optional for CSV)
              </span>
              <input
                type="file"
                accept=".zip"
                onChange={(e) => {
                  const file = e.target.files?.[0] ?? null;
                  setCompanionZip(file);
                  setStagedUpload(null);
                }}
                className="block w-full text-sm text-[var(--ink-muted)] file:mr-3 file:py-1.5 file:px-3 file:rounded-[6px] file:border file:border-[var(--border)] file:bg-[var(--bg-surface)] file:text-xs file:font-medium file:text-[var(--ink)]"
              />
              {companionZip && (
                <p className="mt-2 text-xs font-mono-num text-[var(--ink)]">
                  Companion: {companionZip.name} ({formatBytes(companionZip.size)})
                </p>
              )}
            </label>
          </div>

          {(stagedUpload || preflightEstimate) && (
            <div className="border border-[var(--border)] rounded-[6px] p-4 bg-[var(--bg-paper)] grid grid-cols-2 sm:grid-cols-4 gap-4">
              <div>
                <p className="small-caps-label">Model</p>
                <p className="text-sm font-medium font-mono-num text-[var(--ink)]">
                  {(stagedUpload?.costEstimate ?? preflightEstimate)!.model}
                </p>
              </div>
              <div>
                <p className="small-caps-label">
                  {stagedUpload ? 'Verified Units' : 'Estimated Units'}
                </p>
                <p className="text-sm font-medium font-mono-num text-[var(--ink)]">
                  {(stagedUpload?.costEstimate ?? preflightEstimate)!.unitCount}
                </p>
              </div>
              <div>
                <p className="small-caps-label">Estimated Tokens</p>
                <p className="text-sm font-medium font-mono-num text-[var(--ink)]">
                  {(
                    (stagedUpload?.costEstimate ?? preflightEstimate)!.estimatedInputTokens +
                    (stagedUpload?.costEstimate ?? preflightEstimate)!.estimatedOutputTokens
                  ).toLocaleString()}
                </p>
              </div>
              <div>
                <p className="small-caps-label">Estimated Cost (USD)</p>
                <p className="text-sm font-semibold font-mono-num text-[var(--navy)] dark:text-[var(--gold)]">
                  ${(stagedUpload?.costEstimate ?? preflightEstimate)!.estimatedUsd.toFixed(4)}
                </p>
              </div>

              {stagedUpload && (
                <div className="col-span-2 sm:col-span-4 pt-2 border-t border-[var(--border)] flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-mono-num text-[var(--ink-muted)]">
                    SHA-256: {stagedUpload.sha256.slice(0, 16)}… · MIME: {stagedUpload.detectedMime}
                  </span>
                  {!stagedUpload.signed.geminiConfigured && stagedUpload.signed.sourceType !== 'csv_zip' && (
                    <span className="text-[var(--amber)] flex items-center gap-1 font-medium">
                      <AlertTriangle className="w-3.5 h-3.5" />
                      GEMINI_API_KEY not detected in server environment — configure Settings &gt; Secrets before starting PDF/DOCX/PPTX extraction.
                    </span>
                  )}
                </div>
              )}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-end gap-3">
            <Button
              variant="secondary"
              disabled={!primaryFile || !courseId}
              loading={uploadingStage}
              onClick={() => void handleStageAndValidate()}
            >
              <FileUp className="w-4 h-4" />
              1. Sign Upload & Validate File
            </Button>
            <Button
              disabled={!stagedUpload}
              loading={startJobMutation.isPending}
              onClick={() => startJobMutation.mutate()}
            >
              <Sparkles className="w-4 h-4" />
              2. Start Extraction Job
            </Button>
          </div>
        </Card>
      )}

      {/* Batch History & Per-Page Results */}
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-xl font-display text-[var(--ink)]">Ingestion Batches</h2>
          <Button variant="ghost" size="sm" onClick={() => void importsQuery.refetch()}>
            <RefreshCw className="w-3.5 h-3.5" />
            Refresh
          </Button>
        </div>

        {batches.length === 0 ? (
          <EmptyState
            title="No document imports yet"
            description="Upload a multi-page PDF, Word handout, PowerPoint deck, or structured CSV+ZIP package above to begin extracting candidate spot questions."
          />
        ) : (
          <div className="space-y-3">
            {batches.map((batch) => {
              const style = STATUS_STYLE[batch.status] ?? STATUS_STYLE.uploaded;
              const isRunning = ['uploaded', 'validating', 'parsing', 'extracting'].includes(batch.status);
              const pct =
                batch.totalUnits > 0
                  ? Math.min(100, Math.round((batch.processedUnits / batch.totalUnits) * 100))
                  : 0;
              const expanded = expandedBatchId === batch.id;

              return (
                <Card key={batch.id} className="p-4 sm:p-5 space-y-4">
                  <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <SourceIcon type={batch.sourceType} />
                        <span className="font-medium text-[var(--ink)] truncate">{batch.filename}</span>
                        <span className={`text-xs px-2 py-0.5 rounded-[4px] border font-medium ${style.cls}`}>
                          {style.label}
                        </span>
                        <span className="text-xs font-mono-num text-[var(--ink-muted)]">
                          {formatBytes(batch.bytes)} · {batch.sourceType.toUpperCase()}
                        </span>
                      </div>
                      <p className="text-xs text-[var(--ink-muted)] flex items-center gap-1.5">
                        {isRunning ? (
                          <Clock className="w-3.5 h-3.5 text-[var(--amber)] animate-pulse" />
                        ) : batch.status === 'failed' ? (
                          <AlertTriangle className="w-3.5 h-3.5 text-[var(--crimson)]" />
                        ) : (
                          <CheckCircle2 className="w-3.5 h-3.5 text-[var(--forest)]" />
                        )}
                        <span>{batch.currentStep}</span>
                      </p>
                      {batch.errorMessage && (
                        <p className="text-xs text-[var(--crimson)] bg-[var(--crimson)]/5 border border-[var(--crimson)]/20 rounded-[4px] px-2.5 py-1.5">
                          {batch.errorMessage}
                        </p>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <div className="text-right mr-2 text-xs font-mono-num">
                        <div className="text-[var(--ink)]">
                          {batch.extractedCount} extracted · {batch.clarificationCount} flagged · {batch.approvedCount} approved
                        </div>
                        <div className="text-[var(--ink-muted)]">
                          {batch.costEstimate.actualUsd !== undefined
                            ? `Actual: $${batch.costEstimate.actualUsd.toFixed(4)} (${(
                                (batch.costEstimate.actualInputTokens ?? 0) +
                                (batch.costEstimate.actualOutputTokens ?? 0)
                              ).toLocaleString()} tok)`
                            : `Est: $${batch.costEstimate.estimatedUsd.toFixed(4)}`}
                        </div>
                      </div>

                      {isAdmin && batch.status === 'failed' && (
                        <Button
                          variant="secondary"
                          size="sm"
                          loading={retryMutation.isPending}
                          onClick={() => retryMutation.mutate(batch.id)}
                        >
                          <RefreshCw className="w-3.5 h-3.5" />
                          Retry
                        </Button>
                      )}

                      <Link to={`/admin/imports/${batch.id}/verify`}>
                        <Button size="sm" variant={batch.extractedCount > 0 ? 'primary' : 'secondary'}>
                          Verify Questions
                          <ArrowRight className="w-3.5 h-3.5" />
                        </Button>
                      </Link>

                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => setExpandedBatchId(expanded ? null : batch.id)}
                      >
                        {expanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                        Per-page
                      </Button>
                    </div>
                  </div>

                  {isRunning && (
                    <div className="space-y-1">
                      <div className="h-1.5 w-full bg-[var(--bg-subtle)] rounded-full overflow-hidden">
                        <div
                          className="h-full bg-[var(--gold)] transition-all duration-300"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                      <p className="text-[11px] font-mono-num text-[var(--ink-muted)]">
                        {batch.processedUnits} / {batch.totalUnits} unit(s) processed ({pct}%)
                      </p>
                    </div>
                  )}

                  {expanded && (
                    <div className="pt-3 border-t border-[var(--border)]">
                      <h3 className="small-caps-label mb-2">Per-Page / Slide Extraction Results</h3>
                      {batch.perPageResults.length === 0 ? (
                        <p className="text-xs text-[var(--ink-muted)]">No per-page checkpoints recorded yet.</p>
                      ) : (
                        <div className="overflow-x-auto">
                          <table className="w-full text-left border-collapse text-xs">
                            <thead>
                              <tr className="border-b border-[var(--border)] text-[var(--ink-muted)]">
                                <th className="py-2 pr-3 font-medium">Unit</th>
                                <th className="py-2 pr-3 font-medium">Mode</th>
                                <th className="py-2 pr-3 font-medium">Text</th>
                                <th className="py-2 pr-3 font-medium">Figures</th>
                                <th className="py-2 pr-3 font-medium">Items</th>
                                <th className="py-2 pr-3 font-medium">Uncertain</th>
                                <th className="py-2 font-medium">Association Notes</th>
                              </tr>
                            </thead>
                            <tbody>
                              {batch.perPageResults.map((pr) => (
                                <tr key={pr.page} className="border-b border-[var(--border)]/60 last:border-none">
                                  <td className="py-2 pr-3 font-medium text-[var(--ink)]">{pr.label}</td>
                                  <td className="py-2 pr-3 font-mono-num text-[var(--ink-muted)]">
                                    {pr.isScanned ? 'Scanned' : 'Digital'}
                                  </td>
                                  <td className="py-2 pr-3 font-mono-num text-[var(--ink-muted)]">
                                    {pr.textLength} ch
                                  </td>
                                  <td className="py-2 pr-3 font-mono-num text-[var(--ink)]">
                                    {pr.extractedImageIds.length}
                                  </td>
                                  <td className="py-2 pr-3 font-mono-num text-[var(--ink)]">
                                    {pr.extractedItemCount}
                                  </td>
                                  <td className="py-2 pr-3 font-mono-num">
                                    {pr.uncertainCount > 0 ? (
                                      <span className="text-[var(--amber)] font-semibold">{pr.uncertainCount}</span>
                                    ) : (
                                      <span className="text-[var(--forest)]">0</span>
                                    )}
                                  </td>
                                  <td className="py-2 text-[var(--ink-muted)]">
                                    {pr.error
                                      ? pr.error
                                      : pr.uncertainReasons.length > 0
                                      ? pr.uncertainReasons.join(' • ')
                                      : 'High-confidence extraction'}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  )}
                </Card>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
