import React, { useEffect, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { submitStudentDispute } from '@/lib/dataService';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import { Input, Textarea } from '@/components/ui/Input';
import { useToast } from '@/components/ui/Toast';
import type { DisputeKind, DisputeReason } from '@shared/types';

export interface DisputeDraftTarget {
  courseId: string;
  questionId: string;
  version: number;
  attemptId?: string;
  stationIndex?: number;
  partKey?: string;
  partLabel?: string;
  studentAnswer?: string;
  defaultKind?: DisputeKind;
}

const REASON_LABELS: Array<{ value: DisputeReason; label: string }> = [
  { value: 'alternative_term', label: 'Valid anatomical synonym or alternative spelling' },
  { value: 'typo_or_spelling', label: 'Minor spelling variation / Latin-English variant' },
  { value: 'pin_or_image_error', label: 'Pin placement or specimen plate discrepancy' },
  { value: 'ambiguous_prompt', label: 'Ambiguous wording or prompt detail' },
  { value: 'other', label: 'Other academic or technical issue' },
];

export function DisputeModal({
  target,
  onClose,
  onSubmitted,
}: {
  target: DisputeDraftTarget | null;
  onClose: () => void;
  onSubmitted?: (disputeId: string) => void;
}) {
  const { pushToast } = useToast();
  const [kind, setKind] = useState<DisputeKind>('answer_dispute');
  const [reason, setReason] = useState<DisputeReason>('alternative_term');
  const [proposedTerm, setProposedTerm] = useState('');
  const [explanation, setExplanation] = useState('');

  useEffect(() => {
    if (!target) return;
    setKind(target.defaultKind ?? (target.attemptId ? 'answer_dispute' : 'issue'));
    setReason(target.attemptId ? 'alternative_term' : 'pin_or_image_error');
    setProposedTerm(target.studentAnswer?.trim() || '');
    setExplanation('');
  }, [target]);

  const submitMutation = useMutation({
    mutationFn: async () => {
      if (!target) throw new Error('No question selected.');
      return submitStudentDispute({
        courseId: target.courseId,
        questionId: target.questionId,
        version: target.version || 1,
        ...(target.attemptId ? { attemptId: target.attemptId } : {}),
        ...(target.stationIndex !== undefined ? { stationIndex: target.stationIndex } : {}),
        ...(target.partKey ? { partKey: target.partKey } : {}),
        kind,
        reason,
        ...(target.studentAnswer ? { studentAnswer: target.studentAnswer } : {}),
        ...(proposedTerm.trim() ? { proposedTerm: proposedTerm.trim() } : {}),
        explanation: explanation.trim(),
      });
    },
    onSuccess: (res) => {
      pushToast('Report submitted to academic reviewers.', 'success');
      onSubmitted?.(res.disputeId);
      onClose();
    },
    onError: (err) => {
      pushToast(err instanceof Error ? err.message : 'Unable to submit report.', 'error');
    },
  });

  const canSubmit = explanation.trim().length >= 5;

  return (
    <Modal
      open={Boolean(target)}
      onClose={onClose}
      title="Report Issue or Dispute Answer"
      description={
        target
          ? `Question ${target.questionId} (v${target.version})${target.partLabel ? ` · ${target.partLabel}` : ''}`
          : undefined
      }
      maxWidthClass="max-w-lg"
    >
      {target && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (canSubmit) void submitMutation.mutateAsync();
          }}
          className="space-y-4"
        >
          {target.studentAnswer !== undefined && (
            <div className="p-3 rounded-[6px] border border-[var(--border)] bg-[var(--bg-paper)] text-xs space-y-1">
              <p className="small-caps-label text-[var(--ink-muted)]">Recorded Response</p>
              <p className="font-medium text-[var(--ink)]">{target.studentAnswer || '— (blank)'}</p>
            </div>
          )}

          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-[var(--ink)]">Submission Type</label>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setKind('answer_dispute')}
                className={`min-h-[44px] px-3 py-2 rounded-[6px] border text-xs font-medium text-left transition-colors ${
                  kind === 'answer_dispute'
                    ? 'border-[var(--gold)] bg-[var(--gold-soft)] text-[var(--ink)]'
                    : 'border-[var(--border)] text-[var(--ink-muted)]'
                }`}
              >
                Answer Dispute
              </button>
              <button
                type="button"
                onClick={() => setKind('issue')}
                className={`min-h-[44px] px-3 py-2 rounded-[6px] border text-xs font-medium text-left transition-colors ${
                  kind === 'issue'
                    ? 'border-[var(--gold)] bg-[var(--gold-soft)] text-[var(--ink)]'
                    : 'border-[var(--border)] text-[var(--ink-muted)]'
                }`}
              >
                Specimen / Pin Issue
              </button>
            </div>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="dispute-reason" className="block text-xs font-medium text-[var(--ink)]">
              Primary Reason
            </label>
            <select
              id="dispute-reason"
              value={reason}
              onChange={(e) => setReason(e.target.value as DisputeReason)}
              className="w-full h-11 px-3 rounded-[6px] border border-[var(--border)] bg-[var(--bg-surface)] text-sm text-[var(--ink)] focus:outline-none focus:ring-2 focus:ring-[var(--gold)]"
            >
              {REASON_LABELS.map((r) => (
                <option key={r.value} value={r.value}>
                  {r.label}
                </option>
              ))}
            </select>
          </div>

          {kind === 'answer_dispute' && (
            <div className="space-y-1.5">
              <label htmlFor="proposed-term" className="block text-xs font-medium text-[var(--ink)]">
                Proposed Accepted Term (optional)
              </label>
              <Input
                id="proposed-term"
                value={proposedTerm}
                onChange={(e) => setProposedTerm(e.target.value)}
                placeholder="e.g. musculocutaneous nerve"
                maxLength={300}
              />
            </div>
          )}

          <div className="space-y-1.5">
            <label htmlFor="dispute-explanation" className="block text-xs font-medium text-[var(--ink)]">
              Academic Justification / Details
            </label>
            <Textarea
              id="dispute-explanation"
              rows={4}
              value={explanation}
              onChange={(e) => setExplanation(e.target.value)}
              placeholder="Explain why your answer is anatomically valid or describe the pin/prompt defect (at least 5 characters)…"
              maxLength={2000}
              required
            />
          </div>

          <div className="flex items-center justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={!canSubmit} loading={submitMutation.isPending}>
              Submit for Review
            </Button>
          </div>
        </form>
      )}
    </Modal>
  );
}
