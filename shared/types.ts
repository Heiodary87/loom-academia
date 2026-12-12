import { z } from 'zod';

export const ROLES = ['superadmin', 'admin', 'reviewer', 'student'] as const;
export type Role = (typeof ROLES)[number];

export const USER_STATUSES = ['active', 'suspended'] as const;
export type UserStatus = (typeof USER_STATUSES)[number];

export const COURSE_STATUSES = ['active', 'archived'] as const;
export type CourseStatus = (typeof COURSE_STATUSES)[number];

export const ENROLMENT_MODES = ['invite', 'code', 'open'] as const;
export type EnrolmentMode = (typeof ENROLMENT_MODES)[number];

export const QUESTION_STATUSES = [
  'draft',
  'processing',
  'awaiting_verification',
  'approved',
  'published',
  'archived',
] as const;
export type QuestionStatus = (typeof QUESTION_STATUSES)[number];

export const DIFFICULTIES = ['easy', 'medium', 'hard'] as const;
export type Difficulty = (typeof DIFFICULTIES)[number];

export const PERMISSION_STATUSES = ['unknown', 'granted', 'restricted'] as const;
export type PermissionStatus = (typeof PERMISSION_STATUSES)[number];

export const POLICY_VERSION = '2026-01';

export const ConsentSchema = z.object({
  policyVersion: z.string().min(1).max(32),
  acceptedAt: z.unknown(),
});

export const UserProfileSchema = z.object({
  uid: z.string().min(1).max(128),
  email: z.string().email().max(254),
  displayName: z.string().min(1).max(120),
  role: z.enum(ROLES),
  status: z.enum(USER_STATUSES),
  regNumber: z.string().max(64).optional(),
  yearOfStudy: z.string().max(32).optional(),
  assignedCourseIds: z.array(z.string().max(128)).max(50).optional(),
  consent: ConsentSchema,
  createdAt: z.unknown(),
  updatedAt: z.unknown(),
  lastLoginAt: z.unknown().optional(),
});
export type UserProfile = z.infer<typeof UserProfileSchema>;

export const FormatDefaultsSchema = z.object({
  questionCount: z.number().int().min(1).max(200).default(30),
  secondsPerQuestion: z.number().int().min(10).max(600).default(45),
  partsPerQuestion: z.number().int().min(1).max(10).default(2),
  marksPerPart: z.number().int().min(1).max(20).default(1),
  graceMs: z.number().int().min(0).max(10000).default(1500),
  allowBackNavigation: z.boolean().default(false),
});
export type FormatDefaults = z.infer<typeof FormatDefaultsSchema>;

export const CourseInputSchema = z.object({
  name: z.string().trim().min(2, 'Course name must be at least 2 characters').max(160),
  code: z.string().trim().max(32).optional(),
  description: z.string().trim().max(2000).default(''),
  enrolmentMode: z.enum(ENROLMENT_MODES).default('invite'),
  enrolmentCode: z.string().trim().min(3).max(32).optional(),
  rightsConfirmed: z.boolean().default(false),
  confusableTerms: z.array(z.string().trim().min(1).max(80)).max(200).default([]),
  formatDefaults: FormatDefaultsSchema.default({
    questionCount: 30,
    secondsPerQuestion: 45,
    partsPerQuestion: 2,
    marksPerPart: 1,
    graceMs: 1500,
    allowBackNavigation: false,
  }),
});

export interface Course {
  id: string;
  name: string;
  code?: string;
  description: string;
  status: CourseStatus;
  enrolmentMode: EnrolmentMode;
  rightsConfirmed: boolean;
  formatDefaults: FormatDefaults;
  confusableTerms: string[];
  createdBy: string;
  createdAt: unknown;
  updatedAt: unknown;
}

export interface TaxonomyNode {
  id: string;
  name: string;
  parentId: string | null;
  path: string[];
  depth: number;
  order: number;
  label?: string;
  status: 'active' | 'archived';
  questionCount: number;
  createdAt: unknown;
  updatedAt: unknown;
}

export const ImageAnnotationSchema = z.object({
  id: z.string().min(1).max(64),
  imageId: z.string().min(1).max(128),
  type: z.enum(['pin', 'arrow', 'outline']),
  label: z.string().min(1).max(32),
  x: z.number().min(0).max(1),
  y: z.number().min(0).max(1),
  x2: z.number().min(0).max(1).optional(),
  y2: z.number().min(0).max(1).optional(),
});
export type ImageAnnotation = z.infer<typeof ImageAnnotationSchema>;

export interface ImageRights {
  ownerOrSource: string;
  licence: string;
  permissionStatus: PermissionStatus;
  attribution?: string;
  notes?: string;
}

export interface ImageAsset {
  id: string;
  courseId: string;
  originalPath: string;
  variants: {
    thumb: string;
    display: string;
    zoom: string;
  };
  width: number;
  height: number;
  bytes: number;
  mime: string;
  sha256: string;
  phash?: string;
  source?: {
    type: 'import' | 'manual';
    importId?: string;
    page?: number;
  };
  rights: ImageRights;
  refCount: number;
  status: 'active' | 'archived';
  createdBy: string;
  createdAt: unknown;
  updatedAt: unknown;
}

export const QuestionPartSchema = z.object({
  key: z.string().trim().min(1).max(8),
  label: z.string().trim().min(1).max(60),
  prompt: z.string().trim().min(1).max(1000),
  marks: z.number().int().min(1).max(20).default(1),
});
export type QuestionPart = z.infer<typeof QuestionPartSchema>;

export const AcceptedAnswerSchema = z.object({
  text: z.string().trim().min(1).max(300),
  normalised: z.string().trim().min(1).max(300),
  typoTolerance: z.union([z.literal(0), z.literal(1), z.literal(2)]).default(0),
  origin: z.enum(['document', 'admin', 'ai_proposed_approved']).default('admin'),
  approvedBy: z.string().min(1).max(128),
  approvedAt: z.string().min(1).max(64),
});
export type AcceptedAnswer = z.infer<typeof AcceptedAnswerSchema>;

export const AnswerKeyPartSchema = z.object({
  mode: z.enum(['single', 'any_of', 'all_of']).default('single'),
  requiredCount: z.number().int().min(1).max(10).optional(),
  accepted: z.array(AcceptedAnswerSchema).min(1).max(50),
});
export type AnswerKeyPart = z.infer<typeof AnswerKeyPartSchema>;

export interface Question {
  id: string;
  courseId: string;
  nodeIds: string[];
  format: string;
  currentVersion: number;
  publishedVersion: number | null;
  status: QuestionStatus;
  difficulty?: Difficulty;
  tags: string[];
  stemPreview?: string;
  source?: {
    importId?: string;
    itemId?: string;
    docName?: string;
    page?: number;
    originalNumber?: string;
  };
  createdBy: string;
  createdAt: unknown;
  updatedAt: unknown;
}

export interface QuestionVersion {
  version: number;
  stem?: string;
  imageIds: string[];
  annotations: ImageAnnotation[];
  parts: QuestionPart[];
  explanation: string;
  changeNote: string;
  createdBy: string;
  createdAt: unknown;
}

export interface AnswerKey {
  questionId: string;
  version: number;
  courseId: string;
  parts: Record<string, AnswerKeyPart>;
  markingVersion: number;
  updatedAt: unknown;
}

export interface Enrollment {
  id: string;
  courseId: string;
  uid: string;
  cohortId?: string | null;
  status: 'active' | 'revoked';
  grantedBy: string;
  createdAt: unknown;
}

export interface AuditLog {
  id: string;
  actorUid: string;
  actorEmail?: string;
  actorRole: Role;
  action: string;
  targetType: string;
  targetId: string;
  before?: Record<string, unknown>;
  after?: Record<string, unknown>;
  at: unknown;
}

export function normaliseAnswerText(raw: string): string {
  return raw
    .normalize('NFKC')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[\u2018\u2019\u201C\u201D]/g, "'")
    .replace(/[-/\u2013\u2014]/g, ' ')
    .replace(/[.,;:!?()"']/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^(the|a|an)\s+/i, '');
}

// --- Phase 3: Document Ingestion & Verification Types ---

export const IMPORT_SOURCE_TYPES = ['pdf', 'docx', 'pptx', 'csv_zip'] as const;
export type ImportSourceType = (typeof IMPORT_SOURCE_TYPES)[number];

export const IMPORT_STATUSES = [
  'uploaded',
  'validating',
  'parsing',
  'extracting',
  'ready_for_review',
  'completed',
  'failed',
] as const;
export type ImportStatus = (typeof IMPORT_STATUSES)[number];

export const IMPORT_ITEM_STATUSES = [
  'pending_review',
  'needs_clarification',
  'approved',
  'rejected',
] as const;
export type ImportItemStatus = (typeof IMPORT_ITEM_STATUSES)[number];

export const IMPORT_ANSWER_ORIGINS = [
  'document',
  'ai_proposed',
  'admin',
  'ai_proposed_approved',
] as const;
export type ImportAnswerOrigin = (typeof IMPORT_ANSWER_ORIGINS)[number];

export const ASSOCIATION_CONFIDENCES = ['high', 'medium', 'low'] as const;
export type AssociationConfidence = (typeof ASSOCIATION_CONFIDENCES)[number];

export interface ImportProposedAnswer {
  text: string;
  origin: ImportAnswerOrigin;
  typoTolerance: 0 | 1 | 2;
  confirmedBy?: string;
  confirmedAt?: string;
}

export interface ImportPartDraft {
  key: string;
  label: string;
  prompt: string;
  marks: number;
  mode: 'single' | 'any_of' | 'all_of';
  requiredCount?: number;
  answers: ImportProposedAnswer[];
}

export interface ImportCostEstimate {
  model: string;
  unitCount: number;
  estimatedInputTokens: number;
  estimatedOutputTokens: number;
  estimatedUsd: number;
  actualInputTokens?: number;
  actualOutputTokens?: number;
  actualUsd?: number;
}

export interface ImportPerPageResult {
  page: number;
  label: string;
  isScanned: boolean;
  textLength: number;
  extractedImageIds: string[];
  pageImageId?: string;
  extractedItemCount: number;
  uncertainCount: number;
  uncertainReasons: string[];
  status: 'ok' | 'warning' | 'failed';
  error?: string;
}

export interface ImportBatch {
  id: string;
  courseId: string;
  filename: string;
  companionFilename?: string;
  sourceType: ImportSourceType;
  bytes: number;
  sha256: string;
  status: ImportStatus;
  currentStep: string;
  totalUnits: number;
  processedUnits: number;
  extractedCount: number;
  clarificationCount: number;
  approvedCount: number;
  rejectedCount: number;
  costEstimate: ImportCostEstimate;
  perPageResults: ImportPerPageResult[];
  pageImageIds: string[];
  extractedImageIds: string[];
  errorMessage?: string;
  createdBy: string;
  createdAt: unknown;
  updatedAt: unknown;
}

export interface ImportDuplicateMatch {
  kind: 'image_exact' | 'image_perceptual' | 'question_text';
  targetId: string;
  score: number;
  label: string;
}

export interface ImportItem {
  id: string;
  importId: string;
  courseId: string;
  page: number;
  originalNumber?: string;
  sourceSection?: string;
  stem: string;
  parts: ImportPartDraft[];
  explanation: string;
  difficulty?: Difficulty;
  tags: string[];
  taxonomyPathSuggestion: string[];
  suggestedNodeIds: string[];
  imageIds: string[];
  candidateImageIds: string[];
  pageImageId?: string;
  annotations: ImageAnnotation[];
  associationConfidence: AssociationConfidence;
  needsClarification: boolean;
  clarificationQuestion?: string;
  uncertainReasons: string[];
  validationFlags: string[];
  duplicateMatches: ImportDuplicateMatch[];
  hasUnconfirmedAiAnswers: boolean;
  status: ImportItemStatus;
  createdQuestionId?: string;
  reviewedBy?: string;
  reviewedAt?: unknown;
  createdAt: unknown;
  updatedAt: unknown;
}

export interface ImportRule {
  id: string;
  courseId: string;
  name: string;
  keywordPattern: string;
  targetNodeIds: string[];
  defaultDifficulty?: Difficulty;
  defaultTags: string[];
  createdBy: string;
  createdAt: unknown;
  updatedAt: unknown;
}

// --- Phase 4: Cohorts, Assessment Templates & Scheduling ---

export const COHORT_STATUSES = ['active', 'archived'] as const;
export type CohortStatus = (typeof COHORT_STATUSES)[number];

export interface Cohort {
  id: string;
  courseId: string;
  name: string;
  academicYear?: string;
  status: CohortStatus;
  createdBy: string;
  createdAt: unknown;
  updatedAt: unknown;
}

export const ASSESSMENT_STATUSES = ['draft', 'published', 'closed', 'archived'] as const;
export type AssessmentStatus = (typeof ASSESSMENT_STATUSES)[number];

export const ASSESSMENT_TEMPLATE_IDS = [
  'standard_anatomy_spot',
  'quick_formative_spot',
  'custom',
] as const;
export type AssessmentTemplateId = (typeof ASSESSMENT_TEMPLATE_IDS)[number];

export const ASSESSMENT_SELECTION_MODES = ['fixed', 'rule_based'] as const;
export type AssessmentSelectionMode = (typeof ASSESSMENT_SELECTION_MODES)[number];

export const AssessmentConfigSchema = z.object({
  questionCount: z.number().int().min(1).max(200),
  secondsPerQuestion: z.number().int().min(10).max(600),
  partsPerQuestion: z.number().int().min(1).max(10),
  marksPerPart: z.number().int().min(1).max(20),
  graceMs: z.number().int().min(0).max(10000),
  allowBackNavigation: z.boolean(),
  shuffleQuestions: z.boolean().default(false),
  showExplanationAfterClose: z.boolean().default(true),
  maxAttempts: z.number().int().min(1).max(10).default(1),
});
export type AssessmentConfig = z.infer<typeof AssessmentConfigSchema>;

export interface AssessmentRulePool {
  nodeIds: string[];
  difficulties: Difficulty[];
  tags: string[];
}

export const AssessmentInputSchema = z.object({
  courseId: z.string().min(1).max(128),
  title: z.string().trim().min(2, 'Assessment title must be at least 2 characters').max(160),
  description: z.string().trim().max(2000).default(''),
  templateId: z.enum(ASSESSMENT_TEMPLATE_IDS),
  selectionMode: z.enum(ASSESSMENT_SELECTION_MODES),
  questionIds: z.array(z.string().min(1).max(128)).max(200).default([]),
  rulePool: z
    .object({
      nodeIds: z.array(z.string().min(1).max(128)).max(50).default([]),
      difficulties: z.array(z.enum(DIFFICULTIES)).max(3).default([]),
      tags: z.array(z.string().trim().min(1).max(64)).max(30).default([]),
    })
    .optional(),
  cohortIds: z.array(z.string().min(1).max(128)).max(50).default([]),
  openAt: z.string().max(64).optional(),
  closeAt: z.string().max(64).optional(),
  config: AssessmentConfigSchema,
});

export interface Assessment {
  id: string;
  courseId: string;
  title: string;
  description: string;
  templateId: AssessmentTemplateId;
  status: AssessmentStatus;
  selectionMode: AssessmentSelectionMode;
  questionIds: string[];
  rulePool?: AssessmentRulePool;
  questionCount: number;
  totalMarks: number;
  cohortIds: string[];
  openAt?: string | null;
  closeAt?: string | null;
  config: AssessmentConfig;
  publishedAt?: unknown;
  publishedBy?: string;
  createdBy: string;
  createdAt: unknown;
  updatedAt: unknown;
}

// --- Phase 5: Student Platform, Exam Engine & Deterministic Marking ---

export const ATTEMPT_STATUSES = [
  'in_progress',
  'submitted',
  'timed_out_submitted',
  'abandoned',
] as const;
export type AttemptStatus = (typeof ATTEMPT_STATUSES)[number];

export const TIMING_STATUSES = [
  'pending',
  'on_time',
  'grace',
  'timed_out',
  'late_rejected',
] as const;
export type TimingStatus = (typeof TIMING_STATUSES)[number];

export interface AttemptStationOrderEntry {
  questionId: string;
  version: number;
}

export interface AttemptStationState {
  index: number;
  questionId: string;
  version: number;
  servedAtMs: number | null;
  deadlineAtMs: number | null;
  graceDeadlineAtMs: number | null;
  submittedAtMs: number | null;
  timingStatus: TimingStatus;
  answers: Record<string, string>;
  idempotencyKeys: string[];
  lastIdempotencyKey?: string;
}

export interface AttemptPartMark {
  partKey: string;
  label: string;
  prompt: string;
  studentAnswer: string;
  normalisedAnswer: string;
  marksAwarded: number;
  maxMarks: number;
  matched: boolean;
  matchType: 'exact' | 'fuzzy' | 'partial' | 'none' | 'timed_out' | 'confusable_rejected';
  matchedTerms: string[];
  acceptedTerms: string[];
}

export interface AttemptQuestionResult {
  index: number;
  questionId: string;
  version: number;
  stem?: string;
  imageIds: string[];
  annotations: ImageAnnotation[];
  timingStatus: TimingStatus;
  marksAwarded: number;
  maxMarks: number;
  partMarks: AttemptPartMark[];
  explanation?: string;
}

export interface AttemptResultSummary {
  score: number;
  maxScore: number;
  percentage: number;
  onTimeCount: number;
  graceCount: number;
  timedOutCount: number;
  markedAtMs: number;
  markingVersion: number;
}

export interface AttemptRecord {
  id: string;
  uid: string;
  courseId: string;
  assessmentId: string;
  assessmentTitle: string;
  cohortId?: string | null;
  attemptNumber: number;
  status: AttemptStatus;
  stationOrder: AttemptStationOrderEntry[];
  currentIndex: number;
  secondsPerQuestion: number;
  graceMs: number;
  allowBackNavigation: boolean;
  showExplanationAfterClose: boolean;
  assessmentCloseAtMs?: number | null;
  startedAtMs: number;
  hardCloseAtMs?: number | null;
  finishedAtMs?: number | null;
  stations: AttemptStationState[];
  resultSummary?: AttemptResultSummary | null;
  questionResults?: AttemptQuestionResult[] | null;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface AttemptServeStation {
  index: number;
  questionId: string;
  version: number;
  stem?: string;
  imageIds: string[];
  signedUrls: Record<string, { thumb: string; display: string; zoom: string }>;
  annotations: ImageAnnotation[];
  parts: QuestionPart[];
  servedAtMs: number | null;
  deadlineAtMs: number | null;
  graceDeadlineAtMs: number | null;
  submittedAtMs: number | null;
  timingStatus: TimingStatus;
  answers: Record<string, string>;
}

export interface AttemptServePayload {
  attemptId: string;
  assessmentId: string;
  courseId: string;
  assessmentTitle: string;
  attemptNumber: number;
  status: AttemptStatus;
  serverNowMs: number;
  totalStations: number;
  currentIndex: number;
  secondsPerQuestion: number;
  graceMs: number;
  allowBackNavigation: boolean;
  startedAtMs: number;
  finishedAtMs?: number | null;
  station: AttemptServeStation | null;
  completedIndices: number[];
  visitedStations: Array<{
    index: number;
    timingStatus: TimingStatus;
    answers: Record<string, string>;
  }>;
}

export const SubmitAnswerRequestSchema = z.object({
  stationIndex: z.number().int().min(0).max(500),
  answers: z.record(z.string().max(16), z.string().max(1000)).default({}),
  action: z.enum(['submit_next', 'save_draft', 'navigate']).default('submit_next'),
  targetIndex: z.number().int().min(0).max(500).optional(),
  idempotencyKey: z.string().min(4).max(128),
  clientTimestampMs: z.number().optional(),
});
export type SubmitAnswerRequest = z.infer<typeof SubmitAnswerRequestSchema>;

export interface SubmitAnswerResult {
  accepted: boolean;
  timingStatus: TimingStatus;
  idempotentReplay: boolean;
  serverNowMs: number;
  finished: boolean;
  state: AttemptServePayload;
  message?: string;
}

export interface AttemptResultsPayload {
  attemptId: string;
  assessmentId: string;
  courseId: string;
  assessmentTitle: string;
  attemptNumber: number;
  status: AttemptStatus;
  startedAtMs: number;
  finishedAtMs: number;
  explanationVisible: boolean;
  explanationHiddenReason?: string;
  summary: AttemptResultSummary;
  questionResults: AttemptQuestionResult[];
  signedImageUrls: Record<string, { thumb: string; display: string; zoom: string }>;
}

// --- Phase 6: Revision, Bookmarks, Notes, Disputes, Rescoring & Analytics ---

export interface Bookmark {
  id: string;
  uid: string;
  courseId: string;
  questionId: string;
  stemPreview?: string;
  createdAt: unknown;
  updatedAt: unknown;
}

export const StudyNoteInputSchema = z.object({
  courseId: z.string().min(1).max(128),
  questionId: z.string().min(1).max(128),
  text: z.string().trim().min(1, 'Note cannot be empty').max(2000),
});

export interface StudyNote {
  id: string;
  uid: string;
  courseId: string;
  questionId: string;
  text: string;
  createdAt: unknown;
  updatedAt: unknown;
}

export const DISPUTE_KINDS = ['issue', 'answer_dispute'] as const;
export type DisputeKind = (typeof DISPUTE_KINDS)[number];

export const DISPUTE_REASONS = [
  'alternative_term',
  'typo_or_spelling',
  'pin_or_image_error',
  'ambiguous_prompt',
  'other',
] as const;
export type DisputeReason = (typeof DISPUTE_REASONS)[number];

export const DISPUTE_STATUSES = [
  'open',
  'under_review',
  'accepted_rescore',
  'rejected',
] as const;
export type DisputeStatus = (typeof DISPUTE_STATUSES)[number];

export const CreateDisputeSchema = z.object({
  courseId: z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/),
  questionId: z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/),
  version: z.number().int().min(1).max(1000).default(1),
  attemptId: z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/).optional(),
  stationIndex: z.number().int().min(0).max(500).optional(),
  partKey: z.string().trim().min(1).max(16).optional(),
  kind: z.enum(DISPUTE_KINDS),
  reason: z.enum(DISPUTE_REASONS),
  studentAnswer: z.string().trim().max(300).optional(),
  proposedTerm: z.string().trim().max(300).optional(),
  explanation: z.string().trim().min(5, 'Please explain the issue or dispute clearly').max(2000),
});
export type CreateDisputeInput = z.infer<typeof CreateDisputeSchema>;

export const ResolveDisputeSchema = z.object({
  action: z.enum(['under_review', 'accepted_rescore', 'rejected']),
  reviewerNote: z.string().trim().min(2, 'Enter a brief resolution note').max(2000),
  addAcceptedTerm: z.string().trim().max(300).optional(),
  typoTolerance: z.union([z.literal(0), z.literal(1), z.literal(2)]).default(1),
  partKey: z.string().trim().min(1).max(16).optional(),
});
export type ResolveDisputeInput = z.infer<typeof ResolveDisputeSchema>;

export interface DisputeRescoreSummary {
  affectedAttempts: number;
  changedAttempts: number;
  addedAcceptedTerm?: string;
  partKey?: string;
}

export interface Dispute {
  id: string;
  courseId: string;
  questionId: string;
  version: number;
  attemptId?: string;
  stationIndex?: number;
  partKey?: string;
  kind: DisputeKind;
  reason: DisputeReason;
  studentUid: string;
  studentEmail?: string;
  studentAnswer?: string;
  proposedTerm?: string;
  explanation: string;
  status: DisputeStatus;
  reviewerNote?: string;
  resolvedBy?: string;
  resolvedAtMs?: number;
  rescoreSummary?: DisputeRescoreSummary;
  createdAt: unknown;
  updatedAt: unknown;
}

export type ItemFlag =
  | 'too_hard'
  | 'too_easy'
  | 'low_discrimination'
  | 'negative_discrimination'
  | 'high_timeout_rate';

export interface ItemAnalysisRow {
  questionId: string;
  stemPreview: string;
  nodeIds: string[];
  attemptsCount: number;
  totalMarksAwarded: number;
  totalMaxMarks: number;
  facilityIndex: number; // 0.00 - 1.00
  discriminationIndex: number | null; // -1.00 - +1.00 (null if < 3 completed attempts)
  onTimeRate: number; // 0.00 - 1.00
  timeoutCount: number;
  confusableRejectCount: number;
  topWrongAnswers: Array<{ answer: string; count: number }>;
  flags: ItemFlag[];
}

export interface TopicAnalyticsRow {
  nodeId: string;
  nodeName: string;
  questionCount: number;
  responsesCount: number;
  accuracyPct: number;
}

export interface CourseAnalyticsSnapshot {
  courseId: string;
  totalAttempts: number;
  completedAttempts: number;
  inProgressAttempts: number;
  distinctStudents: number;
  meanScorePct: number;
  medianScorePct: number;
  passRatePct: number;
  meanDurationSeconds: number;
  onTimeRatePct: number;
  openDisputesCount: number;
  itemAnalysis: ItemAnalysisRow[];
  topicStats: TopicAnalyticsRow[];
  computedAtMs: number;
  updatedAt?: unknown;
}

export interface StudentTopicProgress {
  nodeId: string;
  nodeName: string;
  answeredCount: number;
  marksAwarded: number;
  maxMarks: number;
  accuracyPct: number;
}

export interface StudentProgressSummary {
  uid: string;
  courseId: string;
  attemptsCount: number;
  completedCount: number;
  averageScorePct: number;
  bestScorePct: number;
  onTimeRatePct: number;
  masteredQuestionIds: string[];
  weakQuestionIds: string[];
  topicProgress: StudentTopicProgress[];
  recentAttempts: Array<{
    attemptId: string;
    assessmentTitle: string;
    attemptNumber: number;
    score: number;
    maxScore: number;
    percentage: number;
    finishedAtMs: number;
  }>;
  lastActivityMs: number;
  updatedAt?: unknown;
}

export interface RevisionSessionStation {
  questionId: string;
  version: number;
  nodeIds: string[];
  difficulty?: Difficulty;
  stem?: string;
  imageIds: string[];
  signedUrls: Record<string, { thumb: string; display: string; zoom: string }>;
  annotations: ImageAnnotation[];
  parts: QuestionPart[];
}

export interface RevisionCheckResult {
  questionId: string;
  version: number;
  marksAwarded: number;
  maxMarks: number;
  partMarks: AttemptPartMark[];
  explanation: string;
}

