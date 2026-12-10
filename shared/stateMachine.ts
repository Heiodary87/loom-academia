import type { QuestionStatus, Role } from './types';

const ALLOWED_TRANSITIONS: Record<QuestionStatus, QuestionStatus[]> = {
  draft: ['awaiting_verification', 'archived'],
  processing: ['awaiting_verification', 'draft'],
  awaiting_verification: ['draft', 'approved', 'archived'],
  approved: ['draft', 'awaiting_verification', 'published', 'archived'],
  published: ['approved', 'archived'],
  archived: ['draft', 'approved'],
};

export interface TransitionCheckResult {
  allowed: boolean;
  reason?: string;
}

export function canTransitionQuestionStatus(
  from: QuestionStatus,
  to: QuestionStatus,
  role: Role,
  options?: { courseRightsConfirmed?: boolean; hasImages?: boolean }
): TransitionCheckResult {
  if (role === 'student') {
    return { allowed: false, reason: 'Students cannot modify question statuses.' };
  }

  if (from === to) {
    return { allowed: false, reason: `Question is already in '${to}' status.` };
  }

  const allowedTargets = ALLOWED_TRANSITIONS[from] ?? [];
  if (!allowedTargets.includes(to)) {
    return {
      allowed: false,
      reason: `Illegal status transition from '${from}' to '${to}'.`,
    };
  }

  if (role === 'reviewer' && (to === 'published' || to === 'archived')) {
    return {
      allowed: false,
      reason: 'Reviewers cannot publish or archive questions.',
    };
  }

  if (to === 'published') {
    if (options?.courseRightsConfirmed === false) {
      return {
        allowed: false,
        reason: 'Course content rights must be confirmed before publishing questions.',
      };
    }
    if (options?.hasImages === false) {
      return {
        allowed: false,
        reason: 'Spot questions require at least one associated image before publishing.',
      };
    }
  }

  return { allowed: true };
}
