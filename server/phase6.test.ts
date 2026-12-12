import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createExamEngine, type ExamCaller, type ExamFirestoreAdapter } from './examEngine';
import { generateCourseAnalyticsPdf } from './pdfExport';
import { buildAnalyticsCsv } from './analyticsEngine';
import { computeCourseAnalytics, verifyAnalyticsParity } from '../shared/analytics';
import {
  normaliseAnswerText,
  type AnswerKey,
  type Question,
  type QuestionVersion,
  type TaxonomyNode,
} from '../shared/types';

function createMemoryFirestore(initialDocs: Record<string, Record<string, unknown>>): ExamFirestoreAdapter {
  const store = new Map<string, Record<string, unknown>>(Object.entries(initialDocs));
  return {
    async getDoc(_token, docPath) {
      return store.get(docPath) ?? null;
    },
    async runQuery(_token, params) {
      const prefix = params.parentPath ? `${params.parentPath}/${params.collectionId}/` : `${params.collectionId}/`;
      const out: Record<string, unknown>[] = [];
      for (const [k, v] of store.entries()) {
        if (!k.startsWith(prefix)) continue;
        if (params.whereField && params.whereOp === 'EQUAL' && v[params.whereField] !== params.whereValue) {
          continue;
        }
        out.push(v);
      }
      return out;
    },
    async commitWrite(_token, params) {
      if (params.mode === 'update') {
        const prev = store.get(params.docPath) ?? {};
        store.set(params.docPath, { ...prev, ...params.data });
      } else {
        store.set(params.docPath, { ...params.data });
      }
    },
  };
}

describe('Phase 6 server revision, rescoring, CSV & PDF exports', () => {
  let vaultDir: string;
  const nowMs = 1_710_000_000_000;

  const q1Version: QuestionVersion = {
    version: 1,
    stem: 'Identify the structure tagged in the posterior triangle.',
    imageIds: ['img_p6_1'],
    annotations: [],
    parts: [
      { key: 'a', label: 'Part A', prompt: 'Identify the nerve.', marks: 1 },
      { key: 'b', label: 'Part B', prompt: 'State its main motor target.', marks: 1 },
    ],
    explanation: 'Spinal accessory nerve supplies sternocleidomastoid and trapezius.',
    changeNote: 'Initial seed',
    createdBy: 'admin1',
    createdAt: '2026-01-01',
  };

  const q1Key: AnswerKey = {
    questionId: 'q_rev_1',
    version: 1,
    courseId: 'crs_p6',
    markingVersion: 1,
    updatedAt: '2026-01-01',
    parts: {
      a: {
        mode: 'single',
        accepted: [
          {
            text: 'Spinal accessory nerve',
            normalised: normaliseAnswerText('Spinal accessory nerve'),
            typoTolerance: 1,
            origin: 'admin',
            approvedBy: 'admin1',
            approvedAt: '2026-01-01',
          },
        ],
      },
      b: {
        mode: 'single',
        accepted: [
          {
            text: 'Trapezius',
            normalised: normaliseAnswerText('Trapezius'),
            typoTolerance: 1,
            origin: 'admin',
            approvedBy: 'admin1',
            approvedAt: '2026-01-01',
          },
        ],
      },
    },
  };

  const docs: Record<string, Record<string, unknown>> = {
    'courses/crs_p6': {
      id: 'crs_p6',
      name: 'Anatomy Phase 6 Course',
      confusableTerms: ['Phrenic nerve'],
    },
    'enrollments/crs_p6_stu1': {
      id: 'crs_p6_stu1',
      courseId: 'crs_p6',
      uid: 'stu1',
      status: 'active',
    },
    'assessments/asm_p6': {
      id: 'asm_p6',
      courseId: 'crs_p6',
      title: 'Spot Test Phase 6',
      status: 'published',
      selectionMode: 'fixed',
      questionIds: ['q_rev_1'],
      questionCount: 1,
      totalMarks: 2,
      cohortIds: [],
      config: {
        questionCount: 1,
        secondsPerQuestion: 45,
        partsPerQuestion: 2,
        marksPerPart: 1,
        graceMs: 1500,
        allowBackNavigation: false,
        shuffleQuestions: false,
        showExplanationAfterClose: true,
        maxAttempts: 2,
      },
    },
    'questions/q_rev_1': {
      id: 'q_rev_1',
      courseId: 'crs_p6',
      nodeIds: ['n_neck'],
      status: 'published',
      publishedVersion: 1,
      currentVersion: 1,
      stemPreview: q1Version.stem,
    },
    'questions/q_draft_only': {
      id: 'q_draft_only',
      courseId: 'crs_p6',
      nodeIds: ['n_neck'],
      status: 'approved',
      publishedVersion: null,
      currentVersion: 1,
      stemPreview: 'Unpublished exam station',
    },
    'questions/q_rev_1/versions/1': q1Version as unknown as Record<string, unknown>,
    'answerKeys/q_rev_1_1': q1Key as unknown as Record<string, unknown>,
  };

  const studentCaller: ExamCaller = {
    uid: 'stu1',
    email: 'stu1@example.edu',
    role: 'student',
    idToken: 'test-token',
  };

  const adminCaller: ExamCaller = {
    uid: 'admin1',
    email: 'admin1@example.edu',
    role: 'admin',
    idToken: 'test-token',
  };

  let engine: ReturnType<typeof createExamEngine>;

  beforeAll(async () => {
    vaultDir = await fs.mkdtemp(path.join(os.tmpdir(), 'loom-p6-'));
    engine = createExamEngine({
      vaultDir,
      now: () => nowMs,
      signImage: (id, variant) => `/api/images/${id}/${variant}?sig=test`,
      firestore: createMemoryFirestore(docs),
    });
    await engine.saveCourseMetaToVault({
      id: 'crs_p6',
      name: 'Anatomy Phase 6 Course',
      confusableTerms: ['Phrenic nerve'],
      updatedAtMs: nowMs,
    });
    await engine.saveQuestionVersionToVault('q_rev_1', q1Version);
    await engine.saveAnswerKeyToVault(q1Key);
  });

  afterAll(async () => {
    await fs.rm(vaultDir, { recursive: true, force: true });
  });

  it('1. Serves only published questions in Revision Mode and checks student answers immediately', async () => {
    const stations = await engine.serveRevisionSession({
      caller: studentCaller,
      courseId: 'crs_p6',
      questionIds: ['q_rev_1', 'q_draft_only'],
    });

    expect(stations).toHaveLength(1);
    expect(stations[0]!.questionId).toBe('q_rev_1');

    const checkRes = await engine.checkRevisionAnswer({
      caller: studentCaller,
      courseId: 'crs_p6',
      questionId: 'q_rev_1',
      answers: { a: 'Spinal accessory nerve', b: 'Trapezius' },
    });
    expect(checkRes.marksAwarded).toBe(2);
    expect(checkRes.maxMarks).toBe(2);
    expect(checkRes.explanation).toContain('sternocleidomastoid');

    await expect(
      engine.checkRevisionAnswer({
        caller: studentCaller,
        courseId: 'crs_p6',
        questionId: 'q_draft_only',
        answers: { a: 'anything' },
      })
    ).rejects.toThrow(/Published question not found/);
  });

  it('2. Rescores completed attempts across vault when an accepted synonym is approved for a dispute', async () => {
    // Student submits "CN XI" for Part A (initially unmarked synonym)
    const started = await engine.createOrResumeAttempt(studentCaller, 'asm_p6');
    const submitted = await engine.submitAttemptAnswer(started.attemptId, studentCaller, {
      stationIndex: 0,
      answers: { a: 'CN XI', b: 'Trapezius' },
      action: 'submit_next',
      idempotencyKey: 'k_rescore_1',
    });
    expect(submitted.finished).toBe(true);

    const beforeRes = await engine.getAttemptResults(started.attemptId, studentCaller);
    expect(beforeRes.summary.score).toBe(1); // Only Part B matched initially

    // Admin resolves answer dispute by adding "CN XI" and rescoring
    const rescoreOutcome = await engine.rescoreQuestionAttempts({
      caller: adminCaller,
      courseId: 'crs_p6',
      questionId: 'q_rev_1',
      version: 1,
      partKey: 'a',
      addAcceptedTerm: 'CN XI',
      typoTolerance: 0,
    });

    expect(rescoreOutcome.affectedAttempts).toBe(1);
    expect(rescoreOutcome.changedAttempts).toBe(1);
    expect(rescoreOutcome.addedAcceptedTerm).toBe('CN XI');

    const afterRes = await engine.getAttemptResults(started.attemptId, studentCaller);
    expect(afterRes.summary.score).toBe(2);
    expect(afterRes.summary.percentage).toBe(100);
  });

  it('3. Generates valid PDF binary and formula-safe CSV exports aligned with parity-verified snapshot', async () => {
    const attempts = await engine.listCourseAttemptsVault('crs_p6');
    const questions = [docs['questions/q_rev_1'] as unknown as Question];
    const nodes: TaxonomyNode[] = [
      {
        id: 'n_neck',
        name: 'Posterior Triangle',
        parentId: null,
        path: ['n_neck'],
        depth: 0,
        order: 1,
        status: 'active',
        questionCount: 1,
        createdAt: '2026-01-01',
        updatedAt: '2026-01-01',
      },
    ];

    const snapshot = computeCourseAnalytics({
      courseId: 'crs_p6',
      attempts,
      questions,
      nodes,
      computedAtMs: nowMs,
    });
    const parity = verifyAnalyticsParity(snapshot, {
      courseId: 'crs_p6',
      attempts,
      questions,
      nodes,
    });
    expect(parity.exactMatch).toBe(true);

    const csvAttempts = buildAnalyticsCsv({ type: 'attempts', attempts, snapshot });
    expect(csvAttempts).toContain('"Attempt ID",');
    expect(csvAttempts).toContain('Spot Test Phase 6');

    const csvItems = buildAnalyticsCsv({ type: 'items', attempts, snapshot });
    expect(csvItems).toContain('Facility Index (p)');
    expect(csvItems).toContain('q_rev_1');

    const pdf = generateCourseAnalyticsPdf({
      courseName: 'Anatomy Phase 6 Course',
      courseCode: 'ANAT 201',
      snapshot,
    });
    const pdfStr = pdf.toString('latin1');
    expect(pdfStr.startsWith('%PDF-1.4')).toBe(true);
    expect(pdfStr).toContain('Loom Academia Analytics Report - ANAT 201');
    expect(pdfStr).toContain('xref');
    expect(pdfStr).toContain('%%EOF');
  });
});
