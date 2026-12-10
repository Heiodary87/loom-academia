import type {
  AssessmentConfig,
  AssessmentRulePool,
  AssessmentSelectionMode,
  AssessmentStatus,
  AssessmentTemplateId,
  Question,
} from './types';

export interface AssessmentTemplateDefinition {
  id: AssessmentTemplateId;
  name: string;
  subtitle: string;
  description: string;
  recommendedSelectionMode: AssessmentSelectionMode;
  config: AssessmentConfig;
}

export const ASSESSMENT_TEMPLATES: Record<AssessmentTemplateId, AssessmentTemplateDefinition> = {
  standard_anatomy_spot: {
    id: 'standard_anatomy_spot',
    name: 'Standard Anatomy Spot Test',
    subtitle: '30 stations · 45s per station · 2 parts · No back-navigation',
    description:
      'Canonical timed medical spot examination: 30 two-part specimen questions, 45 seconds per question, 1 mark per part (60 marks total), 1,500 ms network grace window, forward-only navigation.',
    recommendedSelectionMode: 'fixed',
    config: {
      questionCount: 30,
      secondsPerQuestion: 45,
      partsPerQuestion: 2,
      marksPerPart: 1,
      graceMs: 1500,
      allowBackNavigation: false,
      shuffleQuestions: false,
      showExplanationAfterClose: true,
      maxAttempts: 1,
    },
  },
  quick_formative_spot: {
    id: 'quick_formative_spot',
    name: 'Quick Formative Spot Quiz',
    subtitle: '10 stations · 60s per station · Revision review enabled',
    description:
      'Low-stakes formative spot practice allowing back-navigation, shuffled station order, and up to 3 attempts.',
    recommendedSelectionMode: 'rule_based',
    config: {
      questionCount: 10,
      secondsPerQuestion: 60,
      partsPerQuestion: 2,
      marksPerPart: 1,
      graceMs: 1500,
      allowBackNavigation: true,
      shuffleQuestions: true,
      showExplanationAfterClose: true,
      maxAttempts: 3,
    },
  },
  custom: {
    id: 'custom',
    name: 'Custom Spot Assessment',
    subtitle: 'Configurable question count, timing, and attempt rules',
    description: 'Configure custom timing, station count, grace window, and cohort restrictions.',
    recommendedSelectionMode: 'fixed',
    config: {
      questionCount: 15,
      secondsPerQuestion: 45,
      partsPerQuestion: 2,
      marksPerPart: 1,
      graceMs: 1500,
      allowBackNavigation: false,
      shuffleQuestions: false,
      showExplanationAfterClose: true,
      maxAttempts: 1,
    },
  },
};

export function matchQuestionsForRulePool(
  questions: Question[],
  pool: AssessmentRulePool | undefined,
  eligibleStatuses: Array<Question['status']> = ['approved', 'published']
): Question[] {
  const nodeSet = new Set(pool?.nodeIds ?? []);
  const diffSet = new Set(pool?.difficulties ?? []);
  const tagSet = new Set((pool?.tags ?? []).map((t) => t.toLowerCase()));

  return questions.filter((q) => {
    if (!eligibleStatuses.includes(q.status)) return false;
    if (nodeSet.size > 0 && !q.nodeIds.some((nid) => nodeSet.has(nid))) return false;
    if (diffSet.size > 0 && (!q.difficulty || !diffSet.has(q.difficulty))) return false;
    if (tagSet.size > 0 && !q.tags.some((t) => tagSet.has(t.toLowerCase()))) return false;
    return true;
  });
}

export interface PublishReadinessResult {
  ready: boolean;
  reasons: string[];
  resolvedQuestionIds: string[];
  approvedToPromoteIds: string[];
}

export function validateAssessmentPublishReadiness(params: {
  templateId: AssessmentTemplateId;
  selectionMode: AssessmentSelectionMode;
  questionIds: string[];
  rulePool?: AssessmentRulePool;
  config: AssessmentConfig;
  openAt?: string | null;
  closeAt?: string | null;
  courseRightsConfirmed: boolean;
  courseQuestions: Question[];
}): PublishReadinessResult {
  const reasons: string[] = [];

  if (!params.courseRightsConfirmed) {
    reasons.push('Course content rights must be confirmed before publishing any assessment.');
  }

  if (params.openAt && params.closeAt) {
    const openMs = Date.parse(params.openAt);
    const closeMs = Date.parse(params.closeAt);
    if (!Number.isFinite(openMs) || !Number.isFinite(closeMs)) {
      reasons.push('Open and close dates must be valid ISO timestamps.');
    } else if (closeMs <= openMs) {
      reasons.push('Closing time must be strictly after opening time.');
    }
  }

  const questionMap = new Map(params.courseQuestions.map((q) => [q.id, q]));
  let resolvedQuestionIds: string[];

  if (params.selectionMode === 'fixed') {
    const validSelected = params.questionIds.filter((id) => {
      const q = questionMap.get(id);
      return q && (q.status === 'approved' || q.status === 'published');
    });
    const invalidCount = params.questionIds.length - validSelected.length;
    if (invalidCount > 0) {
      reasons.push(
        `${invalidCount} selected question(s) are not in Approved or Published status.`
      );
    }
    resolvedQuestionIds = validSelected;
  } else {
    const matched = matchQuestionsForRulePool(params.courseQuestions, params.rulePool, [
      'approved',
      'published',
    ]);
    resolvedQuestionIds = matched.slice(0, params.config.questionCount).map((q) => q.id);
    if (matched.length < params.config.questionCount) {
      reasons.push(
        `Rule pool matches ${matched.length} approved/published question(s), fewer than the configured ${params.config.questionCount}.`
      );
    }
  }

  if (resolvedQuestionIds.length === 0) {
    reasons.push('Select at least 1 approved or published question before publishing.');
  }

  if (
    params.templateId === 'standard_anatomy_spot' &&
    resolvedQuestionIds.length < 30
  ) {
    reasons.push(
      `Standard Anatomy Spot Test requires 30 approved/published questions (currently ${resolvedQuestionIds.length}).`
    );
  }

  const approvedToPromoteIds = resolvedQuestionIds.filter((id) => {
    const q = questionMap.get(id);
    return q?.status === 'approved';
  });

  return {
    ready: reasons.length === 0,
    reasons,
    resolvedQuestionIds,
    approvedToPromoteIds,
  };
}

export function canTransitionAssessmentStatus(
  from: AssessmentStatus,
  to: AssessmentStatus
): { allowed: boolean; reason?: string } {
  if (from === to) {
    return { allowed: false, reason: `Assessment is already '${to}'.` };
  }
  const map: Record<AssessmentStatus, AssessmentStatus[]> = {
    draft: ['published', 'archived'],
    published: ['closed', 'draft', 'archived'],
    closed: ['published', 'archived'],
    archived: ['draft'],
  };
  if (!map[from].includes(to)) {
    return { allowed: false, reason: `Cannot move assessment from '${from}' to '${to}'.` };
  }
  return { allowed: true };
}
