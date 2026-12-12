import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createExamEngine, ExamError, type ExamCaller, type ExamFirestoreAdapter } from './examEngine';
import { normaliseAnswerText, type AnswerKey, type QuestionVersion } from '../shared/types';

function makeAcc(text: string, typoTolerance: 0 | 1 | 2 = 0) {
  return {
    text,
    normalised: normaliseAnswerText(text),
    typoTolerance,
    origin: 'admin' as const,
    approvedBy: 'adm1',
    approvedAt: '2026-01-01T00:00:00.000Z',
  };
}

describe('Server Exam Engine — Timing Integrity, Idempotency & Recovery', () => {
  let tmpDir: string;
  let currentNowMs: number;
  let docs: Map<string, Record<string, unknown>>;
  let engine: ReturnType<typeof createExamEngine>;

  const studentCaller: ExamCaller = {
    uid: 'stu_1',
    email: 'student1@loom.edu',
    role: 'student',
    idToken: 'test-token',
  };

  const otherCohortCaller: ExamCaller = {
    uid: 'stu_2',
    email: 'student2@loom.edu',
    role: 'student',
    idToken: 'test-token',
  };

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'loom-exam-engine-'));
    currentNowMs = 1_700_000_000_000;
    docs = new Map<string, Record<string, unknown>>();

    docs.set('courses/crs_1', {
      id: 'crs_1',
      name: 'ANAT 201',
      confusableTerms: ['ilium', 'ileum'],
    });

    docs.set('enrollments/crs_1_stu_1', {
      id: 'crs_1_stu_1',
      courseId: 'crs_1',
      uid: 'stu_1',
      cohortId: 'coh_a',
      status: 'active',
    });

    docs.set('enrollments/crs_1_stu_2', {
      id: 'crs_1_stu_2',
      courseId: 'crs_1',
      uid: 'stu_2',
      cohortId: 'coh_other',
      status: 'active',
    });

    docs.set('assessments/asm_spot', {
      id: 'asm_spot',
      courseId: 'crs_1',
      title: 'Standard Timed Spot Test',
      status: 'published',
      selectionMode: 'fixed',
      questionIds: ['q1', 'q2'],
      cohortIds: ['coh_a'],
      openAt: new Date(currentNowMs - 60_000).toISOString(),
      closeAt: new Date(currentNowMs + 3_600_000).toISOString(),
      config: {
        questionCount: 2,
        secondsPerQuestion: 45,
        partsPerQuestion: 2,
        marksPerPart: 1,
        graceMs: 1500,
        allowBackNavigation: false,
        shuffleQuestions: false,
        showExplanationAfterClose: true,
        maxAttempts: 1,
      },
    });

    const q1Ver: QuestionVersion = {
      version: 1,
      stem: 'Identify pelvic bone pin 1.',
      imageIds: ['img_1'],
      annotations: [{ id: 'a1', imageId: 'img_1', type: 'pin', label: '1', x: 0.4, y: 0.5 }],
      parts: [
        { key: 'A', label: 'Part A', prompt: 'Name the bone.', marks: 1 },
        { key: 'B', label: 'Part B', prompt: 'Name the nerve.', marks: 1 },
      ],
      explanation: 'Ilium articulates at sacroiliac joint; median nerve supplies thenar eminence.',
      changeNote: 'v1',
      createdBy: 'adm1',
      createdAt: '2026-01-01',
    };

    const q2Ver: QuestionVersion = {
      version: 1,
      stem: 'Identify brachial plexus trunk pin 2.',
      imageIds: ['img_2'],
      annotations: [{ id: 'a2', imageId: 'img_2', type: 'pin', label: '2', x: 0.6, y: 0.3 }],
      parts: [
        { key: 'A', label: 'Part A', prompt: 'Name the artery.', marks: 1 },
        { key: 'B', label: 'Part B', prompt: 'Name the root.', marks: 1 },
      ],
      explanation: 'Brachial artery bifurcates opposite neck of radius.',
      changeNote: 'v1',
      createdBy: 'adm1',
      createdAt: '2026-01-01',
    };

    docs.set('questions/q1', {
      id: 'q1',
      courseId: 'crs_1',
      status: 'published',
      publishedVersion: 1,
      currentVersion: 1,
    });
    docs.set('questions/q2', {
      id: 'q2',
      courseId: 'crs_1',
      status: 'published',
      publishedVersion: 1,
      currentVersion: 1,
    });
    docs.set('questions/q1/versions/1', q1Ver as unknown as Record<string, unknown>);
    docs.set('questions/q2/versions/1', q2Ver as unknown as Record<string, unknown>);

    const k1: AnswerKey = {
      questionId: 'q1',
      version: 1,
      courseId: 'crs_1',
      parts: {
        A: { mode: 'single', accepted: [makeAcc('Ilium', 1)] },
        B: { mode: 'single', accepted: [makeAcc('Median nerve', 1)] },
      },
      markingVersion: 1,
      updatedAt: '2026-01-01',
    };
    const k2: AnswerKey = {
      questionId: 'q2',
      version: 1,
      courseId: 'crs_1',
      parts: {
        A: { mode: 'single', accepted: [makeAcc('Brachial artery', 1)] },
        B: { mode: 'single', accepted: [makeAcc('C5', 1)] },
      },
      markingVersion: 1,
      updatedAt: '2026-01-01',
    };

    const adapter: ExamFirestoreAdapter = {
      getDoc: async (_token, docPath) => docs.get(docPath) ?? null,
      runQuery: async (_token, params) => {
        if (params.collectionId === 'questions') {
          return Array.from(docs.entries())
            .filter(([k]) => /^questions\/[^/]+$/.test(k))
            .map(([, v]) => v);
        }
        return [];
      },
      commitWrite: async () => undefined,
    };

    engine = createExamEngine({
      vaultDir: tmpDir,
      now: () => currentNowMs,
      signImage: (id, variant) => `/api/images/${id}/${variant}?sig=test`,
      firestore: adapter,
    });

    await engine.saveCourseMetaToVault({
      id: 'crs_1',
      name: 'ANAT 201',
      confusableTerms: ['ilium', 'ileum'],
      updatedAtMs: currentNowMs,
    });
    await engine.saveQuestionVersionToVault('q1', q1Ver);
    await engine.saveQuestionVersionToVault('q2', q2Ver);
    await engine.saveAnswerKeyToVault(k1);
    await engine.saveAnswerKeyToVault(k2);
  });

  afterEach(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it('1. Altered client clock cannot extend server deadlines (rejects late submission despite rewound clientTimestampMs)', async () => {
    const startState = await engine.createOrResumeAttempt(studentCaller, 'asm_spot');
    const attemptId = startState.attemptId;
    const deadlineAtMs = startState.station!.deadlineAtMs!;
    expect(deadlineAtMs).toBe(1_700_000_000_000 + 45_000);

    // Advance real server clock past deadline + grace (45s + 1.5s = 46.5s -> go to +48s)
    currentNowMs += 48_000;

    // Malicious client rewinds local clock back by 2 minutes to try to appear "on time"
    const res = await engine.submitAttemptAnswer(attemptId, studentCaller, {
      stationIndex: 0,
      answers: { A: 'Ilium', B: 'Median nerve' },
      action: 'submit_next',
      idempotencyKey: 'idem_spoof_clock_0',
      clientTimestampMs: 1_700_000_000_000 - 120_000,
    });

    expect(res.accepted).toBe(false);
    expect(res.timingStatus).toBe('late_rejected');
    expect(res.state.currentIndex).toBe(1);
    expect(res.state.visitedStations[0]?.timingStatus).toBe('timed_out');

    // Submit Station 1 on time and inspect final score -> Station 0 gets 0 marks despite exact answers
    currentNowMs += 10_000;
    const res2 = await engine.submitAttemptAnswer(attemptId, studentCaller, {
      stationIndex: 1,
      answers: { A: 'Brachial artery', B: 'C5' },
      action: 'submit_next',
      idempotencyKey: 'idem_station_1',
    });
    expect(res2.accepted).toBe(true);
    expect(res2.finished).toBe(true);

    const results = await engine.getAttemptResults(attemptId, studentCaller);
    expect(results.summary.score).toBe(2); // Only Station 1 marks awarded
    expect(results.summary.timedOutCount).toBe(1);
    expect(results.questionResults[0]?.marksAwarded).toBe(0);
    expect(results.questionResults[1]?.marksAwarded).toBe(2);
  });

  it('2. Tab refresh resumes exact attempt with unchanged servedAtMs, deadlineAtMs, and stationOrder', async () => {
    const initial = await engine.createOrResumeAttempt(studentCaller, 'asm_spot');
    const origServed = initial.station!.servedAtMs;
    const origDeadline = initial.station!.deadlineAtMs;

    // 20 seconds elapse, student refreshes browser tab or hits Start/Resume again
    currentNowMs += 20_000;
    const resumed = await engine.createOrResumeAttempt(studentCaller, 'asm_spot');
    const polled = await engine.serveAttemptState(initial.attemptId, studentCaller);

    expect(resumed.attemptId).toBe(initial.attemptId);
    expect(resumed.currentIndex).toBe(0);
    expect(resumed.station!.questionId).toBe('q1');
    expect(resumed.station!.servedAtMs).toBe(origServed);
    expect(resumed.station!.deadlineAtMs).toBe(origDeadline);
    expect(polled.serverNowMs).toBe(origServed! + 20_000);
    expect(polled.station!.deadlineAtMs! - polled.serverNowMs).toBe(25_000);
  });

  it('3. Network drop + retry with same idempotencyKey replays once cleanly without double-advancing, while duplicate new key fails', async () => {
    const start = await engine.createOrResumeAttempt(studentCaller, 'asm_spot');

    currentNowMs += 10_000;
    const first = await engine.submitAttemptAnswer(start.attemptId, studentCaller, {
      stationIndex: 0,
      answers: { A: 'Ilium', B: 'Medain nerve' }, // Also verifies fuzzy typoTolerance 1
      action: 'submit_next',
      idempotencyKey: 'idem_drop_retry_key',
    });

    expect(first.accepted).toBe(true);
    expect(first.timingStatus).toBe('on_time');
    expect(first.idempotentReplay).toBe(false);
    expect(first.state.currentIndex).toBe(1);

    // Network dropped response; client retries exact same idempotencyKey 5 seconds later
    currentNowMs += 5_000;
    const replay = await engine.submitAttemptAnswer(start.attemptId, studentCaller, {
      stationIndex: 0,
      answers: { A: 'Ilium', B: 'Medain nerve' },
      action: 'submit_next',
      idempotencyKey: 'idem_drop_retry_key',
    });

    expect(replay.accepted).toBe(true);
    expect(replay.idempotentReplay).toBe(true);
    expect(replay.timingStatus).toBe('on_time');
    expect(replay.state.currentIndex).toBe(1); // Did NOT double advance to index 2!

    // Sending a NEW duplicate submission targeting stale Station 0 is rejected
    const duplicate = await engine.submitAttemptAnswer(start.attemptId, studentCaller, {
      stationIndex: 0,
      answers: { A: 'Ilium', B: 'Median nerve' },
      action: 'submit_next',
      idempotencyKey: 'idem_new_duplicate_key',
    });
    expect(duplicate.accepted).toBe(false);
    expect(duplicate.timingStatus).toBe('late_rejected');
  });

  it('4. Accepts within grace period (grace) and rejects past grace + protects confusable terms', async () => {
    const start = await engine.createOrResumeAttempt(studentCaller, 'asm_spot');

    // Submit Station 0 inside grace window: +45,900ms (deadline 45,000ms, grace ends 46,500ms)
    currentNowMs += 45_900;
    const graceRes = await engine.submitAttemptAnswer(start.attemptId, studentCaller, {
      stationIndex: 0,
      // 'Ileum' MUST NOT fuzzy-match 'Ilium' even with typoTolerance: 1!
      answers: { A: 'Ileum', B: 'Median nerve' },
      action: 'submit_next',
      idempotencyKey: 'idem_grace_0',
    });

    expect(graceRes.accepted).toBe(true);
    expect(graceRes.timingStatus).toBe('grace');

    // Station 1 started at +45,900ms; submit past grace at +45,900 + 47,000ms
    currentNowMs += 47_000;
    const lateRes = await engine.submitAttemptAnswer(start.attemptId, studentCaller, {
      stationIndex: 1,
      answers: { A: 'Brachial artery', B: 'C5' },
      action: 'submit_next',
      idempotencyKey: 'idem_late_1',
    });

    expect(lateRes.accepted).toBe(false);
    expect(lateRes.timingStatus).toBe('late_rejected');
    expect(lateRes.finished).toBe(true);

    const results = await engine.getAttemptResults(start.attemptId, studentCaller);
    expect(results.summary.graceCount).toBe(1);
    expect(results.summary.timedOutCount).toBe(1);
    // Station 0 part A rejected as confusable ('ileum' != 'ilium'), part B scored 1; Station 1 timed_out = 0
    expect(results.questionResults[0]?.partMarks[0]?.matchType).toBe('confusable_rejected');
    expect(results.questionResults[0]?.partMarks[0]?.marksAwarded).toBe(0);
    expect(results.questionResults[0]?.partMarks[1]?.marksAwarded).toBe(1);
    expect(results.summary.score).toBe(1);
    // Explanations withheld while assessment closeAt window is still in future
    expect(results.explanationVisible).toBe(false);

    // Advance past closeAt -> explanations + accepted answers unlock!
    currentNowMs += 4_000_000;
    const unlocked = await engine.getAttemptResults(start.attemptId, studentCaller);
    expect(unlocked.explanationVisible).toBe(true);
    expect(unlocked.questionResults[0]?.explanation).toContain('Ilium');
    expect(unlocked.questionResults[0]?.partMarks[0]?.acceptedTerms).toContain('Ilium');
  });

  it('5. Sweeper auto-expires abandoned multi-station attempt and marks it timed_out_submitted', async () => {
    const start = await engine.createOrResumeAttempt(studentCaller, 'asm_spot');
    expect(start.status).toBe('in_progress');

    // Student closes browser completely; 3 minutes pass without any client requests
    currentNowMs += 180_000;
    const sweptCount = await engine.sweepAllActiveAttempts();
    expect(sweptCount).toBe(1);

    const results = await engine.getAttemptResults(start.attemptId, studentCaller);
    expect(results.status).toBe('timed_out_submitted');
    expect(results.summary.timedOutCount).toBe(2);
    expect(results.summary.score).toBe(0);
  });

  it('6. Enforces cohort restriction and maxAttempts limit', async () => {
    await expect(engine.createOrResumeAttempt(otherCohortCaller, 'asm_spot')).rejects.toThrowError(
      ExamError
    );

    const s1 = await engine.createOrResumeAttempt(studentCaller, 'asm_spot');
    await engine.submitAttemptAnswer(s1.attemptId, studentCaller, {
      stationIndex: 0,
      answers: { A: 'Ilium', B: 'Median nerve' },
      action: 'submit_next',
      idempotencyKey: 'idem_max_0',
    });
    await engine.submitAttemptAnswer(s1.attemptId, studentCaller, {
      stationIndex: 1,
      answers: { A: 'Brachial artery', B: 'C5' },
      action: 'submit_next',
      idempotencyKey: 'idem_max_1',
    });

    // Attempt #2 rejected since maxAttempts === 1
    await expect(engine.createOrResumeAttempt(studentCaller, 'asm_spot')).rejects.toThrow(
      /Maximum attempts/i
    );
  });
});
