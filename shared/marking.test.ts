import { describe, expect, it } from 'vitest';
import {
  editDistance,
  isAnswerMatch,
  markAttemptStations,
  markQuestionPart,
} from './marking';
import {
  normaliseAnswerText,
  type AcceptedAnswer,
  type AnswerKey,
  type AnswerKeyPart,
  type QuestionPart,
  type QuestionVersion,
} from './types';

function acc(text: string, typoTolerance: 0 | 1 | 2 = 0): AcceptedAnswer {
  return {
    text,
    normalised: normaliseAnswerText(text),
    typoTolerance,
    origin: 'admin',
    approvedBy: 'adm1',
    approvedAt: '2026-01-01T00:00:00.000Z',
  };
}

describe('Deterministic Marking Engine', () => {
  it('computes Damerau-Levenshtein edit distance accurately', () => {
    expect(editDistance('median', 'median')).toBe(0);
    expect(editDistance('ilium', 'ileum')).toBe(1);
    expect(editDistance('biceps', 'bicesp')).toBe(1);
    expect(editDistance('biceps', 'bxceps')).toBe(1);
    expect(editDistance('biceps', 'byxepz')).toBe(3);
  });

  it('normalises case, diacritics, articles, hyphens, slashes, and punctuation', () => {
    expect(normaliseAnswerText('  The  Brachial-Plexus! ')).toBe('brachial plexus');
    expect(normaliseAnswerText('An  Érb–Duchenne / C5-C6')).toBe('erb duchenne c5 c6');
    expect(isAnswerMatch('the MEDIAN nerve.', [acc('Median nerve', 0)])).toEqual({
      matched: true,
      matchType: 'exact',
      matchedTerm: 'Median nerve',
    });
  });

  it('respects typo tolerance 0, 1, and 2 while guarding short tokens (< 4 chars)', () => {
    // Typo tolerance 0 rejects 1-char typo
    expect(isAnswerMatch('Medain nerve', [acc('Median nerve', 0)]).matched).toBe(false);

    // Typo tolerance 1 accepts 1-char typo
    expect(isAnswerMatch('Medain nerve', [acc('Median nerve', 1)])).toEqual({
      matched: true,
      matchType: 'fuzzy',
      matchedTerm: 'Median nerve',
    });

    // Typo tolerance 2 accepts 2-char typo on longer words (>=7 chars)
    expect(isAnswerMatch('Musculocutaneus nerve', [acc('Musculocutaneous nerve', 2)]).matched).toBe(true);
    expect(isAnswerMatch('Musculocutaneos nerb', [acc('Musculocutaneous nerve', 2)]).matched).toBe(false);

    // Short token guard: C5 with typoTolerance 1 must NEVER fuzzy-match C6
    expect(isAnswerMatch('C6', [acc('C5', 1)]).matched).toBe(false);
    expect(isAnswerMatch('C5', [acc('C5', 1)]).matched).toBe(true);
  });

  it('blocks fuzzy matches onto course confusable terms (ilium vs ileum)', () => {
    const confusable = ['ilium', 'ileum', 'peroneal', 'perineal'];

    // Even with typoTolerance 1, 'ileum' (distance 1 from 'ilium') MUST NOT fuzzy-match 'ilium'
    const res = isAnswerMatch('ileum', [acc('Ilium', 1)], confusable);
    expect(res.matched).toBe(false);
    expect(res.matchType).toBe('confusable_rejected');

    // Exact match still works
    expect(isAnswerMatch('ilium', [acc('Ilium', 1)], confusable).matched).toBe(true);

    // Multi-word confusable token protection
    const multiRes = isAnswerMatch('Right ileum', [acc('Right ilium', 1)], confusable);
    expect(multiRes.matched).toBe(false);
    expect(multiRes.matchType).toBe('confusable_rejected');
  });

  it('marks any_of and single modes properly', () => {
    const part: QuestionPart = { key: 'A', label: 'Part A', prompt: 'Identify structure', marks: 1 };
    const keyPart: AnswerKeyPart = {
      mode: 'any_of',
      accepted: [acc('Upper trunk'), acc('Superior trunk'), acc('C5 and C6 roots')],
    };

    const m1 = markQuestionPart({ part, keyPart, rawAnswer: 'a superior trunk', timingStatus: 'on_time' });
    expect(m1.marksAwarded).toBe(1);
    expect(m1.matched).toBe(true);

    const m2 = markQuestionPart({ part, keyPart, rawAnswer: 'Inferior trunk', timingStatus: 'grace' });
    expect(m2.marksAwarded).toBe(0);
    expect(m2.matched).toBe(false);
  });

  it('marks all_of with requiredCount, partial credit, and duplicate prevention', () => {
    const part: QuestionPart = { key: 'B', label: 'Part B', prompt: 'Name two terminal arteries', marks: 2 };
    const keyPart: AnswerKeyPart = {
      mode: 'all_of',
      requiredCount: 2,
      accepted: [acc('Radial artery', 1), acc('Ulnar artery', 1), acc('Interosseous artery', 1)],
    };

    // Full marks for 2 distinct terms separated by 'and' or comma
    const full = markQuestionPart({
      part,
      keyPart,
      rawAnswer: 'Radial artery and Ulnar artery',
      timingStatus: 'on_time',
    });
    expect(full.marksAwarded).toBe(2);
    expect(full.matched).toBe(true);
    expect(full.matchedTerms).toHaveLength(2);

    // Duplicate answer only counts once (partial credit 1/2)
    const dup = markQuestionPart({
      part,
      keyPart,
      rawAnswer: 'Radial artery, the radial artery',
      timingStatus: 'on_time',
    });
    expect(dup.marksAwarded).toBe(1);
    expect(dup.matched).toBe(false);
    expect(dup.matchType).toBe('partial');
  });

  it('awards 0 marks on timed_out or late_rejected stations even with exact text', () => {
    const part: QuestionPart = { key: 'A', label: 'Part A', prompt: 'Name nerve', marks: 1 };
    const keyPart: AnswerKeyPart = { mode: 'single', accepted: [acc('Median nerve')] };

    const timedOut = markQuestionPart({
      part,
      keyPart,
      rawAnswer: 'Median nerve',
      timingStatus: 'timed_out',
    });
    expect(timedOut.marksAwarded).toBe(0);
    expect(timedOut.matchType).toBe('timed_out');

    const lateRejected = markQuestionPart({
      part,
      keyPart,
      rawAnswer: 'Median nerve',
      timingStatus: 'late_rejected',
    });
    expect(lateRejected.marksAwarded).toBe(0);
    expect(lateRejected.matchType).toBe('timed_out');
  });

  it('aggregates full attempt summary with on_time, grace, and timed_out stations', () => {
    const ver: QuestionVersion = {
      version: 1,
      stem: 'Spot specimen',
      imageIds: ['img1'],
      annotations: [],
      parts: [
        { key: 'A', label: 'Part A', prompt: 'Identify', marks: 1 },
        { key: 'B', label: 'Part B', prompt: 'Innervation', marks: 1 },
      ],
      explanation: 'Key landmark explanation.',
      changeNote: 'v1',
      createdBy: 'adm1',
      createdAt: '2026-01-01',
    };
    const key: AnswerKey = {
      questionId: 'q1',
      version: 1,
      courseId: 'c1',
      parts: {
        A: { mode: 'single', accepted: [acc('Deltoid')] },
        B: { mode: 'single', accepted: [acc('Axillary nerve')] },
      },
      markingVersion: 1,
      updatedAt: '2026-01-01',
    };

    const result = markAttemptStations({
      stations: [
        { index: 0, questionId: 'q1', version: ver, answerKey: key, studentAnswers: { A: 'Deltoid', B: 'Axillary nerve' }, timingStatus: 'on_time' },
        { index: 1, questionId: 'q2', version: ver, answerKey: key, studentAnswers: { A: 'Deltoid', B: 'Radial nerve' }, timingStatus: 'grace' },
        { index: 2, questionId: 'q3', version: ver, answerKey: key, studentAnswers: { A: 'Deltoid', B: 'Axillary nerve' }, timingStatus: 'timed_out' },
      ],
      markedAtMs: 1700000000000,
    });

    expect(result.summary.score).toBe(3);
    expect(result.summary.maxScore).toBe(6);
    expect(result.summary.percentage).toBe(50);
    expect(result.summary.onTimeCount).toBe(1);
    expect(result.summary.graceCount).toBe(1);
    expect(result.summary.timedOutCount).toBe(1);
    expect(result.questionResults).toHaveLength(3);
  });
});
