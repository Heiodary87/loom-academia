import { describe, it, expect } from 'vitest';
import { canTransitionQuestionStatus } from './stateMachine';

describe('Question Status State Machine', () => {
  it('allows admin to move draft -> awaiting_verification -> approved -> published', () => {
    expect(canTransitionQuestionStatus('draft', 'awaiting_verification', 'admin').allowed).toBe(true);
    expect(canTransitionQuestionStatus('awaiting_verification', 'approved', 'admin').allowed).toBe(true);
    expect(
      canTransitionQuestionStatus('approved', 'published', 'admin', {
        courseRightsConfirmed: true,
        hasImages: true,
      }).allowed
    ).toBe(true);
  });

  it('blocks skipping directly from draft to published', () => {
    const res = canTransitionQuestionStatus('draft', 'published', 'superadmin', {
      courseRightsConfirmed: true,
      hasImages: true,
    });
    expect(res.allowed).toBe(false);
  });

  it('blocks reviewer from publishing or archiving', () => {
    expect(canTransitionQuestionStatus('approved', 'published', 'reviewer').allowed).toBe(false);
    expect(canTransitionQuestionStatus('approved', 'archived', 'reviewer').allowed).toBe(false);
    expect(canTransitionQuestionStatus('awaiting_verification', 'approved', 'reviewer').allowed).toBe(true);
  });

  it('blocks publishing if course rights are unconfirmed or image is missing', () => {
    expect(
      canTransitionQuestionStatus('approved', 'published', 'admin', {
        courseRightsConfirmed: false,
        hasImages: true,
      }).allowed
    ).toBe(false);
    expect(
      canTransitionQuestionStatus('approved', 'published', 'admin', {
        courseRightsConfirmed: true,
        hasImages: false,
      }).allowed
    ).toBe(false);
  });

  it('blocks all student transitions', () => {
    expect(canTransitionQuestionStatus('draft', 'awaiting_verification', 'student').allowed).toBe(false);
  });
});
