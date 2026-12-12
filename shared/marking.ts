import {
  normaliseAnswerText,
  type AcceptedAnswer,
  type AnswerKey,
  type AnswerKeyPart,
  type AttemptPartMark,
  type AttemptQuestionResult,
  type AttemptResultSummary,
  type QuestionPart,
  type QuestionVersion,
  type TimingStatus,
} from './types';

export const CURRENT_MARKING_VERSION = 1;

export function editDistance(a: string, b: string): number {
  if (a === b) return 0;
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;

  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));
  for (let i = 0; i <= m; i += 1) dp[i]![0] = i;
  for (let j = 0; j <= n; j += 1) dp[0]![j] = j;

  for (let i = 1; i <= m; i += 1) {
    for (let j = 1; j <= n; j += 1) {
      const cost = a.charCodeAt(i - 1) === b.charCodeAt(j - 1) ? 0 : 1;
      let val = Math.min(
        dp[i - 1]![j]! + 1,
        dp[i]![j - 1]! + 1,
        dp[i - 1]![j - 1]! + cost
      );
      if (
        i > 1 &&
        j > 1 &&
        a.charCodeAt(i - 1) === b.charCodeAt(j - 2) &&
        a.charCodeAt(i - 2) === b.charCodeAt(j - 1)
      ) {
        val = Math.min(val, dp[i - 2]![j - 2]! + cost);
      }
      dp[i]![j] = val;
    }
  }

  return dp[m]![n]!;
}

function buildConfusableSet(confusableTerms: string[]): Set<string> {
  const set = new Set<string>();
  for (const raw of confusableTerms) {
    const norm = normaliseAnswerText(raw);
    if (norm) set.add(norm);
  }
  return set;
}

export interface AnswerMatchResult {
  matched: boolean;
  matchType: 'exact' | 'fuzzy' | 'none' | 'confusable_rejected';
  matchedTerm?: string;
}

function isConfusableFuzzyConflict(
  normInput: string,
  acceptedNorm: string,
  allAcceptedNorms: Set<string>,
  confusableSet: Set<string>
): boolean {
  if (confusableSet.size === 0) return false;
  if (confusableSet.has(normInput) && !allAcceptedNorms.has(normInput)) {
    return true;
  }

  const inputWords = normInput.split(' ').filter(Boolean);
  const acceptedWords = new Set(acceptedNorm.split(' ').filter(Boolean));
  for (const w of inputWords) {
    if (confusableSet.has(w) && !acceptedWords.has(w)) {
      return true;
    }
  }
  return false;
}

export function isAnswerMatch(
  rawInput: string,
  acceptedList: AcceptedAnswer[],
  confusableTerms: string[] = []
): AnswerMatchResult {
  const normInput = normaliseAnswerText(rawInput);
  if (!normInput || acceptedList.length === 0) {
    return { matched: false, matchType: 'none' };
  }

  const confusableSet = buildConfusableSet(confusableTerms);
  const allAcceptedNorms = new Set(
    acceptedList.map((a) => normaliseAnswerText(a.normalised || a.text)).filter(Boolean)
  );

  // Pass 1: exact normalized match takes highest precedence
  for (const acc of acceptedList) {
    const target = normaliseAnswerText(acc.normalised || acc.text);
    if (target && normInput === target) {
      return { matched: true, matchType: 'exact', matchedTerm: acc.text };
    }
  }

  // Pass 2: bounded fuzzy match (short-token guard & confusable-term guard)
  let sawConfusableRejection = false;
  for (const acc of acceptedList) {
    const target = normaliseAnswerText(acc.normalised || acc.text);
    if (!target) continue;

    // Short-token guard: tokens shorter than 4 characters require exact normalized match only
    if (normInput.length < 4 || target.length < 4) {
      continue;
    }

    const rawTol = acc.typoTolerance ?? 0;
    if (rawTol <= 0) continue;

    // Cap tolerance for medium words (4-6 chars -> max 1 edit; >=7 chars -> max 2 edits)
    const effectiveTol = Math.min(rawTol, target.length >= 7 ? 2 : 1);
    const dist = editDistance(normInput, target);

    if (dist <= effectiveTol) {
      if (isConfusableFuzzyConflict(normInput, target, allAcceptedNorms, confusableSet)) {
        sawConfusableRejection = true;
        continue;
      }
      return { matched: true, matchType: 'fuzzy', matchedTerm: acc.text };
    }
  }

  return {
    matched: false,
    matchType: sawConfusableRejection ? 'confusable_rejected' : 'none',
  };
}

function splitMultiAnswerSegments(rawInput: string): string[] {
  return rawInput
    .split(/[,;\n&]+|\s+\band\b\s+/i)
    .map((s) => s.trim())
    .filter(Boolean);
}

export function markQuestionPart(params: {
  part: QuestionPart;
  keyPart: AnswerKeyPart | undefined;
  rawAnswer: string;
  timingStatus: TimingStatus;
  confusableTerms?: string[];
}): AttemptPartMark {
  const { part, keyPart, rawAnswer, timingStatus, confusableTerms = [] } = params;
  const studentAnswer = (rawAnswer ?? '').trim();
  const normalisedAnswer = normaliseAnswerText(studentAnswer);
  const maxMarks = Math.max(0, part.marks ?? 1);
  const accepted = keyPart?.accepted ?? [];
  const acceptedTerms = accepted.map((a) => a.text);

  if (timingStatus === 'timed_out' || timingStatus === 'late_rejected') {
    return {
      partKey: part.key,
      label: part.label,
      prompt: part.prompt,
      studentAnswer,
      normalisedAnswer,
      marksAwarded: 0,
      maxMarks,
      matched: false,
      matchType: 'timed_out',
      matchedTerms: [],
      acceptedTerms,
    };
  }

  if (!studentAnswer || accepted.length === 0) {
    return {
      partKey: part.key,
      label: part.label,
      prompt: part.prompt,
      studentAnswer,
      normalisedAnswer,
      marksAwarded: 0,
      maxMarks,
      matched: false,
      matchType: 'none',
      matchedTerms: [],
      acceptedTerms,
    };
  }

  const mode = keyPart?.mode ?? 'single';

  if (mode === 'all_of') {
    const required = Math.max(1, Math.min(keyPart?.requiredCount ?? accepted.length, accepted.length));
    const segments = splitMultiAnswerSegments(studentAnswer);
    const matchedDistinctNorms = new Set<string>();
    const matchedTerms: string[] = [];
    let sawFuzzy = false;
    let sawConfusable = false;

    for (const seg of segments) {
      const res = isAnswerMatch(seg, accepted, confusableTerms);
      if (res.matched && res.matchedTerm) {
        const canonical = normaliseAnswerText(res.matchedTerm);
        if (!matchedDistinctNorms.has(canonical)) {
          matchedDistinctNorms.add(canonical);
          matchedTerms.push(res.matchedTerm);
        }
        if (res.matchType === 'fuzzy') sawFuzzy = true;
      } else if (res.matchType === 'confusable_rejected') {
        sawConfusable = true;
      }
    }

    const matchedCount = Math.min(matchedDistinctNorms.size, required);
    if (matchedCount === 0) {
      return {
        partKey: part.key,
        label: part.label,
        prompt: part.prompt,
        studentAnswer,
        normalisedAnswer,
        marksAwarded: 0,
        maxMarks,
        matched: false,
        matchType: sawConfusable ? 'confusable_rejected' : 'none',
        matchedTerms: [],
        acceptedTerms,
      };
    }

    const marksAwarded =
      matchedCount >= required
        ? maxMarks
        : Math.round((matchedCount / required) * maxMarks * 100) / 100;

    return {
      partKey: part.key,
      label: part.label,
      prompt: part.prompt,
      studentAnswer,
      normalisedAnswer,
      marksAwarded,
      maxMarks,
      matched: matchedCount >= required,
      matchType: matchedCount < required ? 'partial' : sawFuzzy ? 'fuzzy' : 'exact',
      matchedTerms,
      acceptedTerms,
    };
  }

  // 'single' and 'any_of' modes
  const match = isAnswerMatch(studentAnswer, accepted, confusableTerms);
  if (match.matched && match.matchedTerm) {
    return {
      partKey: part.key,
      label: part.label,
      prompt: part.prompt,
      studentAnswer,
      normalisedAnswer,
      marksAwarded: maxMarks,
      maxMarks,
      matched: true,
      matchType: match.matchType === 'fuzzy' ? 'fuzzy' : 'exact',
      matchedTerms: [match.matchedTerm],
      acceptedTerms,
    };
  }

  return {
    partKey: part.key,
    label: part.label,
    prompt: part.prompt,
    studentAnswer,
    normalisedAnswer,
    marksAwarded: 0,
    maxMarks,
    matched: false,
    matchType: match.matchType === 'confusable_rejected' ? 'confusable_rejected' : 'none',
    matchedTerms: [],
    acceptedTerms,
  };
}

export function markQuestionAllParts(params: {
  index: number;
  questionId: string;
  version: QuestionVersion;
  answerKey: AnswerKey;
  studentAnswers: Record<string, string>;
  timingStatus: TimingStatus;
  confusableTerms?: string[];
  includeExplanation?: boolean;
}): AttemptQuestionResult {
  const {
    index,
    questionId,
    version,
    answerKey,
    studentAnswers,
    timingStatus,
    confusableTerms = [],
    includeExplanation = true,
  } = params;

  const partMarks: AttemptPartMark[] = version.parts.map((part) =>
    markQuestionPart({
      part,
      keyPart: answerKey.parts[part.key],
      rawAnswer: studentAnswers[part.key] ?? '',
      timingStatus,
      confusableTerms,
    })
  );

  const marksAwarded = Math.round(partMarks.reduce((acc, p) => acc + p.marksAwarded, 0) * 100) / 100;
  const maxMarks = Math.round(partMarks.reduce((acc, p) => acc + p.maxMarks, 0) * 100) / 100;

  return {
    index,
    questionId,
    version: version.version,
    ...(version.stem ? { stem: version.stem } : {}),
    imageIds: version.imageIds ?? [],
    annotations: version.annotations ?? [],
    timingStatus,
    marksAwarded,
    maxMarks,
    partMarks,
    ...(includeExplanation && version.explanation ? { explanation: version.explanation } : {}),
  };
}

export function markAttemptStations(params: {
  stations: Array<{
    index: number;
    questionId: string;
    version: QuestionVersion;
    answerKey: AnswerKey;
    studentAnswers: Record<string, string>;
    timingStatus: TimingStatus;
  }>;
  confusableTerms?: string[];
  markedAtMs: number;
}): {
  summary: AttemptResultSummary;
  questionResults: AttemptQuestionResult[];
} {
  const { stations, confusableTerms = [], markedAtMs } = params;

  let score = 0;
  let maxScore = 0;
  let onTimeCount = 0;
  let graceCount = 0;
  let timedOutCount = 0;

  const questionResults = stations.map((st) => {
    if (st.timingStatus === 'on_time') onTimeCount += 1;
    else if (st.timingStatus === 'grace') graceCount += 1;
    else if (st.timingStatus === 'timed_out' || st.timingStatus === 'late_rejected') timedOutCount += 1;

    const qr = markQuestionAllParts({
      index: st.index,
      questionId: st.questionId,
      version: st.version,
      answerKey: st.answerKey,
      studentAnswers: st.studentAnswers,
      timingStatus: st.timingStatus,
      confusableTerms,
      includeExplanation: true,
    });
    score += qr.marksAwarded;
    maxScore += qr.maxMarks;
    return qr;
  });

  score = Math.round(score * 100) / 100;
  maxScore = Math.round(maxScore * 100) / 100;
  const percentage = maxScore > 0 ? Math.round((score / maxScore) * 1000) / 10 : 0;

  return {
    summary: {
      score,
      maxScore,
      percentage,
      onTimeCount,
      graceCount,
      timedOutCount,
      markedAtMs,
      markingVersion: CURRENT_MARKING_VERSION,
    },
    questionResults,
  };
}
