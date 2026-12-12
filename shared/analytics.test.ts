import { describe, expect, it } from 'vitest';
import {
  computeCourseAnalytics,
  computeStudentProgress,
  verifyAnalyticsParity,
} from './analytics';
import type { AttemptRecord, Question, TaxonomyNode } from './types';

function makeQuestion(id: string, stem: string, nodeIds: string[]): Question {
  return {
    id,
    courseId: 'course_anat',
    nodeIds,
    format: 'spot_2part',
    currentVersion: 1,
    publishedVersion: 1,
    status: 'published',
    tags: [],
    stemPreview: stem,
    createdBy: 'admin_1',
    createdAt: '2026-01-01',
    updatedAt: '2026-01-01',
  };
}

function makeNode(id: string, name: string): TaxonomyNode {
  return {
    id,
    name,
    parentId: null,
    path: [id],
    depth: 0,
    order: 1,
    status: 'active',
    questionCount: 1,
    createdAt: '2026-01-01',
    updatedAt: '2026-01-01',
  };
}

function makeAttempt(params: {
  id: string;
  uid: string;
  pct: number;
  q1Marks: number;
  q2Marks: number;
  q2Confusable?: boolean;
  q2TimedOut?: boolean;
}): AttemptRecord {
  const totalAwarded = params.q1Marks + params.q2Marks;
  return {
    id: params.id,
    uid: params.uid,
    courseId: 'course_anat',
    assessmentId: 'asm_1',
    assessmentTitle: 'Midterm Spot',
    attemptNumber: 1,
    status: params.q2TimedOut ? 'timed_out_submitted' : 'submitted',
    stationOrder: [
      { questionId: 'q1', version: 1 },
      { questionId: 'q2', version: 1 },
    ],
    currentIndex: 2,
    secondsPerQuestion: 45,
    graceMs: 1500,
    allowBackNavigation: false,
    showExplanationAfterClose: true,
    startedAtMs: 1_000_000,
    finishedAtMs: 1_060_000,
    stations: [],
    resultSummary: {
      score: totalAwarded,
      maxScore: 4,
      percentage: params.pct,
      onTimeCount: params.q2TimedOut ? 1 : 2,
      graceCount: 0,
      timedOutCount: params.q2TimedOut ? 1 : 0,
      markedAtMs: 1_060_000,
      markingVersion: 1,
    },
    questionResults: [
      {
        index: 0,
        questionId: 'q1',
        version: 1,
        stem: 'Identify Median nerve',
        imageIds: ['img1'],
        annotations: [],
        timingStatus: 'on_time',
        marksAwarded: params.q1Marks,
        maxMarks: 2,
        partMarks: [
          {
            partKey: 'a',
            label: 'Part A',
            prompt: 'Structure',
            studentAnswer: params.q1Marks >= 1 ? 'Median nerve' : 'Ulnar nerve',
            normalisedAnswer: params.q1Marks >= 1 ? 'median nerve' : 'ulnar nerve',
            marksAwarded: Math.min(1, params.q1Marks),
            maxMarks: 1,
            matched: params.q1Marks >= 1,
            matchType: params.q1Marks >= 1 ? 'exact' : 'none',
            matchedTerms: params.q1Marks >= 1 ? ['Median nerve'] : [],
            acceptedTerms: ['Median nerve'],
          },
          {
            partKey: 'b',
            label: 'Part B',
            prompt: 'Roots',
            studentAnswer: params.q1Marks === 2 ? 'C5-T1' : 'C5-C6',
            normalisedAnswer: params.q1Marks === 2 ? 'c5 t1' : 'c5 c6',
            marksAwarded: params.q1Marks === 2 ? 1 : 0,
            maxMarks: 1,
            matched: params.q1Marks === 2,
            matchType: params.q1Marks === 2 ? 'exact' : 'none',
            matchedTerms: params.q1Marks === 2 ? ['C5-T1'] : [],
            acceptedTerms: ['C5-T1'],
          },
        ],
      },
      {
        index: 1,
        questionId: 'q2',
        version: 1,
        stem: 'Identify Axillary artery',
        imageIds: ['img2'],
        annotations: [],
        timingStatus: params.q2TimedOut ? 'timed_out' : 'on_time',
        marksAwarded: params.q2Marks,
        maxMarks: 2,
        partMarks: [
          {
            partKey: 'a',
            label: 'Part A',
            prompt: 'Vessel',
            studentAnswer: params.q2Marks >= 1 ? 'Axillary artery' : 'Brachial artery',
            normalisedAnswer: params.q2Marks >= 1 ? 'axillary artery' : 'brachial artery',
            marksAwarded: Math.min(1, params.q2Marks),
            maxMarks: 1,
            matched: params.q2Marks >= 1,
            matchType: params.q2TimedOut
              ? 'timed_out'
              : params.q2Confusable
                ? 'confusable_rejected'
                : params.q2Marks >= 1
                  ? 'exact'
                  : 'none',
            matchedTerms: params.q2Marks >= 1 ? ['Axillary artery'] : [],
            acceptedTerms: ['Axillary artery'],
          },
          {
            partKey: 'b',
            label: 'Part B',
            prompt: 'Origin',
            studentAnswer: params.q2Marks === 2 ? 'Subclavian artery' : '',
            normalisedAnswer: params.q2Marks === 2 ? 'subclavian artery' : '',
            marksAwarded: params.q2Marks === 2 ? 1 : 0,
            maxMarks: 1,
            matched: params.q2Marks === 2,
            matchType: params.q2TimedOut ? 'timed_out' : params.q2Marks === 2 ? 'exact' : 'none',
            matchedTerms: params.q2Marks === 2 ? ['Subclavian artery'] : [],
            acceptedTerms: ['Subclavian artery'],
          },
        ],
      },
    ],
    createdAtMs: 1_000_000,
    updatedAtMs: 1_060_000,
  };
}

describe('analytics & denormalised parity verification', () => {
  const nodes = [makeNode('n_limb', 'Upper Limb'), makeNode('n_thorax', 'Thorax')];
  const questions = [
    makeQuestion('q1', 'Identify Median nerve', ['n_limb']),
    makeQuestion('q2', 'Identify Axillary artery', ['n_thorax']),
  ];
  const attempts: AttemptRecord[] = [
    makeAttempt({ id: 'a1', uid: 'u1', pct: 100, q1Marks: 2, q2Marks: 2 }),
    makeAttempt({ id: 'a2', uid: 'u2', pct: 75, q1Marks: 2, q2Marks: 1 }),
    makeAttempt({ id: 'a3', uid: 'u3', pct: 50, q1Marks: 1, q2Marks: 1 }),
    makeAttempt({ id: 'a4', uid: 'u4', pct: 25, q1Marks: 1, q2Marks: 0, q2Confusable: true }),
    makeAttempt({ id: 'a5', uid: 'u5', pct: 0, q1Marks: 0, q2Marks: 0, q2TimedOut: true }),
  ];

  it('computes accurate KPIs, facility index, discrimination index, and confusable hits', () => {
    const snap = computeCourseAnalytics({
      courseId: 'course_anat',
      attempts,
      questions,
      nodes,
      openDisputesCount: 1,
      computedAtMs: 2_000_000,
    });

    expect(snap.totalAttempts).toBe(5);
    expect(snap.completedAttempts).toBe(5);
    expect(snap.distinctStudents).toBe(5);
    expect(snap.meanScorePct).toBe(50);
    expect(snap.medianScorePct).toBe(50);
    expect(snap.passRatePct).toBe(60); // 100, 75, 50 >= 50
    expect(snap.meanDurationSeconds).toBe(60);

    const q1 = snap.itemAnalysis.find((r) => r.questionId === 'q1')!;
    const q2 = snap.itemAnalysis.find((r) => r.questionId === 'q2')!;

    // q1: (2+2+1+1+0)/10 = 0.60; upper 27% = round(5*0.27)=1 -> a1 (2/2=1), lower 27% = a5 (0/2=0) => D = 1.0
    expect(q1.facilityIndex).toBe(0.6);
    expect(q1.discriminationIndex).toBe(1);

    // q2: (2+1+1+0+0)/10 = 0.40; upper a1=1, lower a5=0 => D = 1.0, confusable=1, timeout=1
    expect(q2.facilityIndex).toBe(0.4);
    expect(q2.discriminationIndex).toBe(1);
    expect(q2.confusableRejectCount).toBe(1);
    expect(q2.timeoutCount).toBe(1);
    expect(q2.topWrongAnswers[0]?.answer).toBe('Brachial artery');
  });

  it('verifies denormalised aggregate parity against raw attempts and detects stale drift', () => {
    const snap = computeCourseAnalytics({
      courseId: 'course_anat',
      attempts,
      questions,
      nodes,
      computedAtMs: 2_000_000,
    });

    const cleanCheck = verifyAnalyticsParity(snap, {
      courseId: 'course_anat',
      attempts,
      questions,
      nodes,
    });
    expect(cleanCheck.exactMatch).toBe(true);
    expect(cleanCheck.diffs).toHaveLength(0);

    // Introduce artificial drift into cached snapshot
    const drifted = { ...snap, meanScorePct: 99.9 };
    const staleCheck = verifyAnalyticsParity(drifted, {
      courseId: 'course_anat',
      attempts,
      questions,
      nodes,
    });
    expect(staleCheck.exactMatch).toBe(false);
    expect(staleCheck.diffs.length).toBeGreaterThan(0);
  });

  it('computes per-student progress, mastered/weak items, and topic accuracy', () => {
    const progress = computeStudentProgress({
      uid: 'u4',
      courseId: 'course_anat',
      attempts,
      questions,
      nodes,
    });

    expect(progress.completedCount).toBe(1);
    expect(progress.averageScorePct).toBe(25);
    expect(progress.bestScorePct).toBe(25);
    expect(progress.weakQuestionIds).toContain('q1'); // 1/2 = 50% < 60%
    expect(progress.weakQuestionIds).toContain('q2'); // 0/2 = 0%
    expect(progress.masteredQuestionIds).toHaveLength(0);
    expect(progress.topicProgress).toHaveLength(2);
  });
});
