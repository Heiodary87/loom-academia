import { describe, expect, it } from 'vitest';
import {
  ASSESSMENT_TEMPLATES,
  canTransitionAssessmentStatus,
  matchQuestionsForRulePool,
  validateAssessmentPublishReadiness,
} from './assessmentTemplates';
import type { Question } from './types';

function makeQuestion(id: string, status: Question['status'], nodeId = 'node_1'): Question {
  return {
    id,
    courseId: 'crs_1',
    nodeIds: [nodeId],
    format: 'spot',
    currentVersion: 1,
    publishedVersion: status === 'published' ? 1 : null,
    status,
    difficulty: 'medium',
    tags: ['thorax'],
    stemPreview: `Specimen ${id}`,
    createdBy: 'admin1',
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
  };
}

describe('Assessment templates & publish readiness', () => {
  it('defines the Standard Anatomy Spot Test with canonical defaults', () => {
    const std = ASSESSMENT_TEMPLATES.standard_anatomy_spot;
    expect(std.config.questionCount).toBe(30);
    expect(std.config.secondsPerQuestion).toBe(45);
    expect(std.config.partsPerQuestion).toBe(2);
    expect(std.config.marksPerPart).toBe(1);
    expect(std.config.graceMs).toBe(1500);
    expect(std.config.allowBackNavigation).toBe(false);
  });

  it('requires 30 approved/published questions and confirmed rights for Standard Anatomy Spot Test', () => {
    const thirtyApproved = Array.from({ length: 30 }, (_, i) =>
      makeQuestion(`q_${i + 1}`, i < 20 ? 'approved' : 'published')
    );

    const blockedNoRights = validateAssessmentPublishReadiness({
      templateId: 'standard_anatomy_spot',
      selectionMode: 'fixed',
      questionIds: thirtyApproved.map((q) => q.id),
      config: ASSESSMENT_TEMPLATES.standard_anatomy_spot.config,
      courseRightsConfirmed: false,
      courseQuestions: thirtyApproved,
    });
    expect(blockedNoRights.ready).toBe(false);
    expect(blockedNoRights.reasons[0]).toMatch(/rights/i);

    const blockedShort = validateAssessmentPublishReadiness({
      templateId: 'standard_anatomy_spot',
      selectionMode: 'fixed',
      questionIds: thirtyApproved.slice(0, 12).map((q) => q.id),
      config: ASSESSMENT_TEMPLATES.standard_anatomy_spot.config,
      courseRightsConfirmed: true,
      courseQuestions: thirtyApproved,
    });
    expect(blockedShort.ready).toBe(false);
    expect(blockedShort.reasons.some((r) => r.includes('30'))).toBe(true);

    const ready = validateAssessmentPublishReadiness({
      templateId: 'standard_anatomy_spot',
      selectionMode: 'fixed',
      questionIds: thirtyApproved.map((q) => q.id),
      config: ASSESSMENT_TEMPLATES.standard_anatomy_spot.config,
      courseRightsConfirmed: true,
      courseQuestions: thirtyApproved,
    });
    expect(ready.ready).toBe(true);
    expect(ready.resolvedQuestionIds).toHaveLength(30);
    expect(ready.approvedToPromoteIds).toHaveLength(20);
  });

  it('rejects draft questions and invalid schedule windows', () => {
    const qs = [makeQuestion('q_draft', 'draft')];
    const check = validateAssessmentPublishReadiness({
      templateId: 'custom',
      selectionMode: 'fixed',
      questionIds: ['q_draft'],
      config: ASSESSMENT_TEMPLATES.custom.config,
      openAt: '2026-05-10T10:00:00Z',
      closeAt: '2026-05-10T09:00:00Z',
      courseRightsConfirmed: true,
      courseQuestions: qs,
    });
    expect(check.ready).toBe(false);
    expect(check.reasons.some((r) => r.includes('Closing time'))).toBe(true);
    expect(check.reasons.some((r) => r.includes('Approved or Published'))).toBe(true);
  });

  it('matches rule-based question pools and lifecycle transitions cleanly', () => {
    const qs = [
      makeQuestion('q1', 'approved', 'n_thorax'),
      makeQuestion('q2', 'published', 'n_limb'),
      makeQuestion('q3', 'draft', 'n_thorax'),
    ];
    const matched = matchQuestionsForRulePool(qs, {
      nodeIds: ['n_thorax'],
      difficulties: ['medium'],
      tags: ['thorax'],
    });
    expect(matched.map((q) => q.id)).toEqual(['q1']);

    expect(canTransitionAssessmentStatus('draft', 'published').allowed).toBe(true);
    expect(canTransitionAssessmentStatus('published', 'closed').allowed).toBe(true);
    expect(canTransitionAssessmentStatus('closed', 'published').allowed).toBe(true);
    expect(canTransitionAssessmentStatus('archived', 'published').allowed).toBe(false);
  });
});
