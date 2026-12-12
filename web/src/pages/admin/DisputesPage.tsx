import React, { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Clock, Flag, RefreshCw, XCircle } from 'lucide-react';
import { listCourses, listStaffDisputes, resolveDisputeApi } from '@/lib/dataService';
import { Button } from '@/components/ui/Button';
import { Card, SectionHeader } from '@/components/ui/Card';
import { EmptyState } from '@/components/ui/EmptyState';
import { Input, Textarea } from '@/components/ui/Input';
import { Modal } from '@/components/ui/Modal';
import { useToast } from '@/components/ui/Toast';
import type { Dispute, DisputeStatus } from '@shared/types';

function formatStatusMeta(status: DisputeStatus): { label: string; className: string } {
  switch (status) {
    case 'accepted_rescore':
      return { label: 'Accepted & Rescored', className: 'text-[var(--forest)]' };
    case 'under_review':
      return { label: 'Under Review', className: 'text-[var(--gold-ink)]' };
    case 'rejected':
      return { label: 'Rejected', className: 'text-[var(--crimson)]' };
    default:
      return { label: 'Open', className: 'text-[var(--amber)]' };
  }
}

export function DisputesPage() {
  const { pushToast } = useToast();
  const qc = useQueryClient();

  const [courseFilter, setCourseFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState<'all' | DisputeStatus>('all');
  const [activeDispute, setActiveDispute] = useState<Dispute | null>(null);

  const [action, setAction] = useState<'under_review' | 'accepted_rescore' | 'rejected'>(
    'accepted_rescore'
  );
  const [reviewerNote, setReviewerNote] = useState('');
  const [addAcceptedTerm, setAddAcceptedTerm] = useState('');
  const [partKey, setPartKey] = useState('p1');
  const [typoTolerance, setTypoTolerance] = useState<0 | 1 | 2>(1);

  const coursesQuery = useQuery({
    queryKey: ['courses'],
    queryFn: () => listCourses(false),
  });

  const disputesQuery = useQuery({
    queryKey: ['staff-disputes', courseFilter],
    queryFn: () => listStaffDisputes(courseFilter === 'all' ? undefined : courseFilter),
  });

  const openModal = (d: Dispute) => {
    setActiveDispute(d);
    setAction(d.kind === 'answer_dispute' ? 'accepted_rescore' : 'under_review');
    setReviewerNote(d.reviewerNote || '');
    setAddAcceptedTerm(d.proposedTerm || d.studentAnswer || '');
    setPartKey(d.partKey || 'p1');
    setTypoTolerance(1);
  };

  const resolveMutation = useMutation({
    mutationFn: async () => {
      if (!activeDispute) throw new Error('No dispute selected.');
      return resolveDisputeApi(activeDispute.id, {
        action,
        reviewerNote: reviewerNote.trim(),
        typoTolerance,
        ...(action === 'accepted_rescore' && addAcceptedTerm.trim()
          ? { addAcceptedTerm: addAcceptedTerm.trim(), partKey: partKey.trim() || undefined }
          : {}),
      });
    },
    onSuccess: async (res) => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['staff-disputes'] }),
        qc.invalidateQueries({ queryKey: ['admin-analytics'] }),
      ]);
      if (res.rescoreSummary) {
        pushToast(
          `Dispute resolved: ${res.rescoreSummary.affectedAttempts} attempt(s) inspected, ${res.rescoreSummary.changedAttempts} score(s) updated.`,
          'success'
        );
      } else {
        pushToast(`Dispute updated (${res.status}).`, 'success');
      }
      setActiveDispute(null);
    },
    onError: (err) => {
      pushToast(err instanceof Error ? err.message : 'Failed to resolve dispute.', 'error');
    },
  });

  const coursesById = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of coursesQuery.data ?? []) {
      map.set(c.id, c.code ? `${c.code} · ${c.name}` : c.name);
    }
    return map;
  }, [coursesQuery.data]);

  const disputes = useMemo(() => {
    const all = disputesQuery.data ?? [];
    if (statusFilter === 'all') return all;
    return all.filter((d) => d.status === statusFilter);
  }, [disputesQuery.data, statusFilter]);

  const openCount = (disputesQuery.data ?? []).filter(
    (d) => d.status === 'open' || d.status === 'under_review'
  ).length;

  return (
    <div className="space-y-6">
      <SectionHeader
        kicker="Academic Governance"
        title="Dispute & Issue Queue"
        description="Review student answer challenges and specimen issue reports. Accepting an alternative term updates the marking key and deterministically rescores affected attempts."
        action={
          <Button
            variant="secondary"
            size="sm"
            onClick={() => void disputesQuery.refetch()}
          >
            <RefreshCw className="w-4 h-4" />
            Refresh ({openCount} open)
          </Button>
        }
      />

      {/* Filter Bar */}
      <Card className="p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <label htmlFor="disputes-course-filter" className="text-xs font-medium text-[var(--ink-muted)]">
            Course:
          </label>
          <select
            id="disputes-course-filter"
            value={courseFilter}
            onChange={(e) => setCourseFilter(e.target.value)}
            className="h-10 px-3 rounded-[6px] border border-[var(--border)] bg-[var(--bg-surface)] text-sm text-[var(--ink)]"
          >
            <option value="all">All Courses</option>
            {(coursesQuery.data ?? []).map((c) => (
              <option key={c.id} value={c.id}>
                {c.code ? `${c.code} · ${c.name}` : c.name}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { id: 'all', label: 'All' },
              { id: 'open', label: 'Open' },
              { id: 'under_review', label: 'Under Review' },
              { id: 'accepted_rescore', label: 'Accepted & Rescored' },
              { id: 'rejected', label: 'Rejected' },
            ] as const
          ).map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => setStatusFilter(s.id)}
              className={`h-9 px-3 rounded-[6px] border text-xs font-medium transition-colors ${
                statusFilter === s.id
                  ? 'border-[var(--navy)] bg-[var(--navy)] text-white'
                  : 'border-[var(--border)] text-[var(--ink-muted)]'
              }`}
            >
              {s.label}
            </button>
          ))}
        </div>
      </Card>

      {disputesQuery.isLoading ? (
        <Card className="p-6 text-sm text-[var(--ink-muted)]">Loading dispute queue…</Card>
      ) : disputes.length === 0 ? (
        <EmptyState
          title="No matching disputes"
          description="No answer challenges or specimen issue reports match the selected filters."
        />
      ) : (
        <div className="space-y-3">
          {disputes.map((d) => {
            const st = formatStatusMeta(d.status);
            return (
              <Card key={d.id} className="p-4 sm:p-5 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--ink-muted)]">
                      <span className={`font-semibold ${st.className}`}>{st.label}</span>
                      <span>·</span>
                      <span className="capitalize">{d.kind.replace('_', ' ')}</span>
                      <span>·</span>
                      <span>{coursesById.get(d.courseId) || d.courseId}</span>
                    </div>
                    <p className="text-sm font-semibold text-[var(--ink)] font-mono-num">
                      {d.questionId} (v{d.version}){d.partKey ? ` · Part ${d.partKey}` : ''}
                      {d.attemptId ? ` · Attempt ${d.attemptId}` : ''}
                    </p>
                    <p className="text-xs text-[var(--ink-muted)]">
                      Submitted by {d.studentEmail || d.studentUid} · Reason:{' '}
                      <span className="capitalize">{d.reason.replace(/_/g, ' ')}</span>
                    </p>
                  </div>

                  <Button
                    size="sm"
                    variant={d.status === 'open' || d.status === 'under_review' ? 'primary' : 'secondary'}
                    onClick={() => openModal(d)}
                  >
                    <Flag className="w-3.5 h-3.5" />
                    {d.status === 'open' || d.status === 'under_review' ? 'Review & Resolve' : 'Update'}
                  </Button>
                </div>

                {(d.studentAnswer || d.proposedTerm) && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3 rounded-[6px] border border-[var(--border)] bg-[var(--bg-paper)] text-xs">
                    <div>
                      <p className="small-caps-label text-[var(--ink-muted)]">Student Answer</p>
                      <p className="font-medium text-[var(--ink)] mt-0.5">
                        {d.studentAnswer || '—'}
                      </p>
                    </div>
                    <div>
                      <p className="small-caps-label text-[var(--ink-muted)]">Proposed Term</p>
                      <p className="font-medium text-[var(--forest)] mt-0.5">
                        {d.proposedTerm || '—'}
                      </p>
                    </div>
                  </div>
                )}

                <p className="text-sm text-[var(--ink)] leading-relaxed">{d.explanation}</p>

                {d.reviewerNote && (
                  <div className="p-3 rounded-[6px] border border-[var(--border)] bg-[var(--bg-subtle)] text-xs space-y-1">
                    <p className="font-medium text-[var(--ink)]">
                      Reviewer Note: {d.reviewerNote}
                    </p>
                    {d.rescoreSummary && (
                      <p className="font-mono-num text-[var(--forest)]">
                        Rescore applied: added &ldquo;{d.rescoreSummary.addedAcceptedTerm}&rdquo; on{' '}
                        {d.rescoreSummary.partKey || 'part'} · {d.rescoreSummary.affectedAttempts}{' '}
                        attempt(s) evaluated, {d.rescoreSummary.changedAttempts} score(s) updated.
                      </p>
                    )}
                  </div>
                )}
              </Card>
            );
          })}
        </div>
      )}

      {/* Resolve & Rescore Modal */}
      <Modal
        open={Boolean(activeDispute)}
        onClose={() => setActiveDispute(null)}
        title="Resolve Dispute & Apply Rescore"
        description={
          activeDispute
            ? `${activeDispute.questionId} (v${activeDispute.version}) · ${activeDispute.studentEmail || activeDispute.studentUid}`
            : undefined
        }
        maxWidthClass="max-w-lg"
      >
        {activeDispute && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (reviewerNote.trim().length >= 2) void resolveMutation.mutateAsync();
            }}
            className="space-y-4"
          >
            <div className="p-3 rounded-[6px] border border-[var(--border)] bg-[var(--bg-paper)] text-xs space-y-1">
              <p className="small-caps-label text-[var(--ink-muted)]">Student Justification</p>
              <p className="text-[var(--ink)]">{activeDispute.explanation}</p>
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-[var(--ink)]">Resolution Action</label>
              <div className="grid grid-cols-1 gap-2">
                <button
                  type="button"
                  onClick={() => setAction('accepted_rescore')}
                  className={`p-3 rounded-[6px] border text-left text-xs transition-colors flex items-start gap-2.5 ${
                    action === 'accepted_rescore'
                      ? 'border-[var(--forest)] bg-[var(--bg-paper)] text-[var(--ink)]'
                      : 'border-[var(--border)] text-[var(--ink-muted)]'
                  }`}
                >
                  <CheckCircle2 className="w-4 h-4 text-[var(--forest)] shrink-0 mt-0.5" />
                  <div>
                    <p className="font-semibold text-[var(--ink)]">
                      Accept Synonym &amp; Rescore Completed Attempts
                    </p>
                    <p className="text-[var(--ink-muted)]">
                      Adds the approved term to the server marking key and recalculates scores across all submitted attempts in this course.
                    </p>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => setAction('under_review')}
                  className={`p-3 rounded-[6px] border text-left text-xs transition-colors flex items-start gap-2.5 ${
                    action === 'under_review'
                      ? 'border-[var(--gold)] bg-[var(--bg-paper)] text-[var(--ink)]'
                      : 'border-[var(--border)] text-[var(--ink-muted)]'
                  }`}
                >
                  <Clock className="w-4 h-4 text-[var(--gold)] shrink-0 mt-0.5" />
                  <div>
                    <p className="font-semibold text-[var(--ink)]">Mark Under Review</p>
                    <p className="text-[var(--ink-muted)]">
                      Records an interim reviewer note without altering answer keys yet.
                    </p>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => setAction('rejected')}
                  className={`p-3 rounded-[6px] border text-left text-xs transition-colors flex items-start gap-2.5 ${
                    action === 'rejected'
                      ? 'border-[var(--crimson)] bg-[var(--bg-paper)] text-[var(--ink)]'
                      : 'border-[var(--border)] text-[var(--ink-muted)]'
                  }`}
                >
                  <XCircle className="w-4 h-4 text-[var(--crimson)] shrink-0 mt-0.5" />
                  <div>
                    <p className="font-semibold text-[var(--ink)]">Reject Dispute</p>
                    <p className="text-[var(--ink-muted)]">
                      Closes the dispute and keeps existing marks unchanged.
                    </p>
                  </div>
                </button>
              </div>
            </div>

            {action === 'accepted_rescore' && (
              <div className="p-3.5 rounded-[6px] border border-[var(--border)] bg-[var(--bg-paper)] space-y-3">
                <div className="space-y-1">
                  <label htmlFor="rescore-term" className="block text-xs font-medium text-[var(--ink)]">
                    Accepted Term to Add to Answer Key
                  </label>
                  <Input
                    id="rescore-term"
                    value={addAcceptedTerm}
                    onChange={(e) => setAddAcceptedTerm(e.target.value)}
                    placeholder="e.g. biceps brachii tendon"
                    maxLength={300}
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label htmlFor="rescore-part" className="block text-xs font-medium text-[var(--ink)]">
                      Target Part Key
                    </label>
                    <Input
                      id="rescore-part"
                      value={partKey}
                      onChange={(e) => setPartKey(e.target.value)}
                      placeholder="p1"
                      maxLength={16}
                    />
                  </div>
                  <div className="space-y-1">
                    <label htmlFor="rescore-typo" className="block text-xs font-medium text-[var(--ink)]">
                      Typo Tolerance
                    </label>
                    <select
                      id="rescore-typo"
                      value={typoTolerance}
                      onChange={(e) => setTypoTolerance(Number(e.target.value) as 0 | 1 | 2)}
                      className="w-full h-11 px-3 rounded-[6px] border border-[var(--border)] bg-[var(--bg-surface)] text-sm text-[var(--ink)]"
                    >
                      <option value={0}>0 (Exact)</option>
                      <option value={1}>1 (1 typo)</option>
                      <option value={2}>2 (2 typos)</option>
                    </select>
                  </div>
                </div>
              </div>
            )}

            <div className="space-y-1.5">
              <label htmlFor="reviewer-note" className="block text-xs font-medium text-[var(--ink)]">
                Reviewer Note (visible to student)
              </label>
              <Textarea
                id="reviewer-note"
                rows={3}
                value={reviewerNote}
                onChange={(e) => setReviewerNote(e.target.value)}
                placeholder="Document academic decision for audit and student feedback…"
                required
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <Button type="button" variant="secondary" onClick={() => setActiveDispute(null)}>
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={reviewerNote.trim().length < 2}
                loading={resolveMutation.isPending}
              >
                Save Decision
              </Button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}
