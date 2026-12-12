import crypto from 'node:crypto';
import {
  computeCourseAnalytics,
  computeStudentProgress,
  verifyAnalyticsParity,
} from '../shared/analytics';
import {
  type AttemptRecord,
  type CourseAnalyticsSnapshot,
  type Dispute,
  type Question,
  type ResolveDisputeInput,
  type Role,
  type StudentProgressSummary,
  type TaxonomyNode,
} from '../shared/types';
import {
  commitFirestoreWriteWithUserToken,
  getFirestoreDocWithUserToken,
  runFirestoreQueryWithUserToken,
} from './firestoreRest';
import { examEngine, ExamError, type ExamCaller, type StoredAttemptInternal } from './examEngine';
import { markAttemptStations } from '../shared/marking';

function safeCsvCell(raw: unknown): string {
  const s = String(raw ?? '');
  const formulaProtected = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return `"${formulaProtected.replace(/"/g, '""')}"`;
}

export function buildAnalyticsCsv(params: {
  type: 'attempts' | 'items';
  attempts: AttemptRecord[];
  snapshot: CourseAnalyticsSnapshot;
}): string {
  if (params.type === 'items') {
    const header = [
      'Question ID',
      'Prompt Preview',
      'Attempts',
      'Total Awarded',
      'Total Max',
      'Facility Index (p)',
      'Discrimination Index (D)',
      'On-Time Rate',
      'Timeouts',
      'Confusable Rejections',
      'Flags',
      'Top Wrong Answers',
    ];
    const rows = params.snapshot.itemAnalysis.map((r) => [
      r.questionId,
      r.stemPreview,
      r.attemptsCount,
      r.totalMarksAwarded,
      r.totalMaxMarks,
      r.facilityIndex.toFixed(2),
      r.discriminationIndex === null ? '' : r.discriminationIndex.toFixed(2),
      r.onTimeRate.toFixed(2),
      r.timeoutCount,
      r.confusableRejectCount,
      r.flags.join('; '),
      r.topWrongAnswers.map((w) => `${w.answer} (${w.count})`).join('; '),
    ]);
    return [header, ...rows].map((row) => row.map(safeCsvCell).join(',')).join('\r\n');
  }

  const header = [
    'Attempt ID',
    'Student UID',
    'Assessment ID',
    'Assessment Title',
    'Attempt #',
    'Status',
    'Score',
    'Max Score',
    'Percentage',
    'On Time Stations',
    'Grace Stations',
    'Timed Out Stations',
    'Started At',
    'Finished At',
    'Duration Seconds',
  ];

  const rows = params.attempts.map((a) => {
    const endMs = a.finishedAtMs ?? a.updatedAtMs;
    const durationSec = Math.max(0, Math.round((endMs - a.startedAtMs) / 1000));
    return [
      a.id,
      a.uid,
      a.assessmentId,
      a.assessmentTitle,
      a.attemptNumber,
      a.status,
      a.resultSummary?.score ?? 0,
      a.resultSummary?.maxScore ?? 0,
      a.resultSummary?.percentage ?? 0,
      a.resultSummary?.onTimeCount ?? 0,
      a.resultSummary?.graceCount ?? 0,
      a.resultSummary?.timedOutCount ?? 0,
      new Date(a.startedAtMs).toISOString(),
      a.finishedAtMs ? new Date(a.finishedAtMs).toISOString() : '',
      durationSec,
    ];
  });

  return [header, ...rows].map((row) => row.map(safeCsvCell).join(',')).join('\r\n');
}

async function fetchCourseCatalogInputs(idToken: string, courseId: string): Promise<{
  questions: Question[];
  nodes: TaxonomyNode[];
  openDisputesCount: number;
}> {
  const [rawQuestions, rawNodes, rawDisputes] = await Promise.all([
    runFirestoreQueryWithUserToken(idToken, {
      collectionId: 'questions',
      whereField: 'courseId',
      whereOp: 'EQUAL',
      whereValue: courseId,
      limitCount: 250,
    }),
    runFirestoreQueryWithUserToken(idToken, {
      collectionId: 'nodes',
      parentPath: `courses/${courseId}`,
      limitCount: 200,
    }),
    runFirestoreQueryWithUserToken(idToken, {
      collectionId: 'disputes',
      whereField: 'courseId',
      whereOp: 'EQUAL',
      whereValue: courseId,
      limitCount: 200,
    }).catch(() => []),
  ]);

  const questions = rawQuestions as unknown as Question[];
  const nodes = rawNodes as unknown as TaxonomyNode[];
  const openDisputesCount = (rawDisputes as unknown as Dispute[]).filter(
    (d) => d.status === 'open' || d.status === 'under_review'
  ).length;

  return { questions, nodes, openDisputesCount };
}

export async function recomputeAndPersistCourseAnalytics(params: {
  caller: ExamCaller;
  courseId: string;
}): Promise<{
  snapshot: CourseAnalyticsSnapshot;
  parity: { exactMatch: boolean; diffs: string[] };
  attempts: AttemptRecord[];
}> {
  const { caller, courseId } = params;
  const [attempts, catalog] = await Promise.all([
    examEngine.listCourseAttemptsVault(courseId),
    fetchCourseCatalogInputs(caller.idToken, courseId),
  ]);

  const snapshot = computeCourseAnalytics({
    courseId,
    attempts,
    questions: catalog.questions,
    nodes: catalog.nodes,
    openDisputesCount: catalog.openDisputesCount,
    computedAtMs: Date.now(),
  });

  const existing = await getFirestoreDocWithUserToken(caller.idToken, `courseAnalytics/${courseId}`);
  await commitFirestoreWriteWithUserToken(caller.idToken, {
    mode: existing ? 'update' : 'create',
    docPath: `courseAnalytics/${courseId}`,
    data: {
      courseId: snapshot.courseId,
      totalAttempts: snapshot.totalAttempts,
      completedAttempts: snapshot.completedAttempts,
      inProgressAttempts: snapshot.inProgressAttempts,
      distinctStudents: snapshot.distinctStudents,
      meanScorePct: snapshot.meanScorePct,
      medianScorePct: snapshot.medianScorePct,
      passRatePct: snapshot.passRatePct,
      meanDurationSeconds: snapshot.meanDurationSeconds,
      onTimeRatePct: snapshot.onTimeRatePct,
      openDisputesCount: snapshot.openDisputesCount,
      itemAnalysis: snapshot.itemAnalysis,
      topicStats: snapshot.topicStats,
      computedAtMs: snapshot.computedAtMs,
    },
    serverTimestampFields: ['updatedAt'],
  });

  const parity = verifyAnalyticsParity(snapshot, {
    courseId,
    attempts,
    questions: catalog.questions,
    nodes: catalog.nodes,
  });

  return { snapshot, parity, attempts };
}

export async function getCourseAnalyticsWithParity(params: {
  caller: ExamCaller;
  courseId: string;
}): Promise<{
  snapshot: CourseAnalyticsSnapshot;
  cachedSnapshot: CourseAnalyticsSnapshot | null;
  parity: { exactMatch: boolean; diffs: string[] };
  attempts: AttemptRecord[];
}> {
  const { caller, courseId } = params;
  const [attempts, catalog, cachedRaw] = await Promise.all([
    examEngine.listCourseAttemptsVault(courseId),
    fetchCourseCatalogInputs(caller.idToken, courseId),
    getFirestoreDocWithUserToken(caller.idToken, `courseAnalytics/${courseId}`),
  ]);

  const liveSnapshot = computeCourseAnalytics({
    courseId,
    attempts,
    questions: catalog.questions,
    nodes: catalog.nodes,
    openDisputesCount: catalog.openDisputesCount,
    computedAtMs: Date.now(),
  });

  const cachedSnapshot = cachedRaw ? (cachedRaw as unknown as CourseAnalyticsSnapshot) : null;
  const targetForParity = cachedSnapshot ?? liveSnapshot;
  const parity = verifyAnalyticsParity(targetForParity, {
    courseId,
    attempts,
    questions: catalog.questions,
    nodes: catalog.nodes,
  });

  return {
    snapshot: liveSnapshot,
    cachedSnapshot,
    parity,
    attempts,
  };
}

export async function computeAndPersistStudentProgress(params: {
  caller: ExamCaller;
  courseId: string;
  targetUid?: string;
}): Promise<StudentProgressSummary> {
  const uid = params.targetUid ?? params.caller.uid;
  const [userAttempts, rawQuestions, rawNodes] = await Promise.all([
    examEngine.listUserAttempts(
      { ...params.caller, uid },
      params.courseId
    ),
    runFirestoreQueryWithUserToken(params.caller.idToken, {
      collectionId: 'questions',
      whereField: 'courseId',
      whereOp: 'EQUAL',
      whereValue: params.courseId,
      limitCount: 250,
    }),
    runFirestoreQueryWithUserToken(params.caller.idToken, {
      collectionId: 'nodes',
      parentPath: `courses/${params.courseId}`,
      limitCount: 200,
    }),
  ]);

  const progress = computeStudentProgress({
    uid,
    courseId: params.courseId,
    attempts: userAttempts,
    questions: rawQuestions as unknown as Question[],
    nodes: rawNodes as unknown as TaxonomyNode[],
  });

  const docPath = `studentProgress/${params.courseId}_${uid}`;
  try {
    const existing = await getFirestoreDocWithUserToken(params.caller.idToken, docPath);
    await commitFirestoreWriteWithUserToken(params.caller.idToken, {
      mode: existing ? 'update' : 'create',
      docPath,
      data: {
        uid: progress.uid,
        courseId: progress.courseId,
        attemptsCount: progress.attemptsCount,
        completedCount: progress.completedCount,
        averageScorePct: progress.averageScorePct,
        bestScorePct: progress.bestScorePct,
        onTimeRatePct: progress.onTimeRatePct,
        masteredQuestionIds: progress.masteredQuestionIds,
        weakQuestionIds: progress.weakQuestionIds,
        topicProgress: progress.topicProgress,
        recentAttempts: progress.recentAttempts,
        lastActivityMs: progress.lastActivityMs,
      },
      serverTimestampFields: ['updatedAt'],
    });
  } catch (err) {
    console.warn(`Could not persist denormalised studentProgress (${docPath}):`, err);
  }

  return progress;
}

export async function resolveDisputeOnServer(params: {
  caller: ExamCaller;
  disputeId: string;
  input: ResolveDisputeInput;
}): Promise<{
  disputeId: string;
  status: ResolveDisputeInput['action'];
  rescoreSummary?: {
    affectedAttempts: number;
    changedAttempts: number;
    addedAcceptedTerm?: string;
    partKey?: string;
  };
}> {
  const { caller, disputeId, input } = params;
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(disputeId)) {
    throw new ExamError(400, 'Invalid disputeId.');
  }

  const raw = await getFirestoreDocWithUserToken(caller.idToken, `disputes/${disputeId}`);
  if (!raw) {
    throw new ExamError(404, 'Dispute record not found.');
  }
  const dispute = raw as unknown as Dispute;
  const resolvedAtMs = Date.now();

  let rescoreSummary:
    | {
        affectedAttempts: number;
        changedAttempts: number;
        addedAcceptedTerm?: string;
        partKey?: string;
      }
    | undefined;

  if (input.action === 'accepted_rescore') {
    const res = await examEngine.rescoreQuestionAttempts({
      caller,
      courseId: dispute.courseId,
      questionId: dispute.questionId,
      version: dispute.version ?? 1,
      partKey: input.partKey ?? dispute.partKey,
      addAcceptedTerm: input.addAcceptedTerm ?? dispute.proposedTerm,
      typoTolerance: input.typoTolerance ?? 1,
    });

    rescoreSummary = {
      affectedAttempts: res.affectedAttempts,
      changedAttempts: res.changedAttempts,
      ...(res.addedAcceptedTerm ? { addedAcceptedTerm: res.addedAcceptedTerm } : {}),
      ...(res.partKey ? { partKey: res.partKey } : {}),
    };

    for (const affectedUid of res.affectedUids) {
      await computeAndPersistStudentProgress({
        caller,
        courseId: dispute.courseId,
        targetUid: affectedUid,
      });
    }
  }

  await commitFirestoreWriteWithUserToken(caller.idToken, {
    mode: 'update',
    docPath: `disputes/${disputeId}`,
    data: {
      status: input.action,
      reviewerNote: input.reviewerNote.trim(),
      resolvedBy: caller.uid,
      resolvedAtMs,
      ...(rescoreSummary ? { rescoreSummary } : {}),
    },
    serverTimestampFields: ['updatedAt'],
  });

  // Audit log entry
  const logId = `log_${crypto.randomUUID().replace(/-/g, '')}`;
  await commitFirestoreWriteWithUserToken(caller.idToken, {
    mode: 'create',
    docPath: `auditLogs/${logId}`,
    data: {
      actorUid: caller.uid,
      actorEmail: caller.email,
      actorRole: caller.role as Role,
      action:
        input.action === 'accepted_rescore'
          ? 'DISPUTE_ACCEPTED_AND_RESCORED'
          : input.action === 'rejected'
            ? 'DISPUTE_REJECTED'
            : 'DISPUTE_MARKED_REVIEW',
      targetType: 'dispute',
      targetId: disputeId,
      before: { status: dispute.status },
      after: {
        status: input.action,
        ...(rescoreSummary ? rescoreSummary : {}),
      },
    },
    serverTimestampFields: ['at'],
  });

  await recomputeAndPersistCourseAnalytics({ caller, courseId: dispute.courseId });

  return {
    disputeId,
    status: input.action,
    ...(rescoreSummary ? { rescoreSummary } : {}),
  };
}

export async function seedAnalyticsAndDisputesDemo(params: {
  caller: ExamCaller;
  courseId: string;
}): Promise<{
  seededAttempts: number;
  seededDisputes: number;
  snapshot: CourseAnalyticsSnapshot;
  parity: { exactMatch: boolean; diffs: string[] };
}> {
  const { caller, courseId } = params;

  // Ensure vault keys & course meta are synced first
  await examEngine.syncCourseVaultWithStaffToken({
    staffIdToken: caller.idToken,
    courseId,
  });

  const [rawQuestions, rawCourse, rawAssessments] = await Promise.all([
    runFirestoreQueryWithUserToken(caller.idToken, {
      collectionId: 'questions',
      whereField: 'courseId',
      whereOp: 'EQUAL',
      whereValue: courseId,
      limitCount: 40,
    }),
    getFirestoreDocWithUserToken(caller.idToken, `courses/${courseId}`),
    runFirestoreQueryWithUserToken(caller.idToken, {
      collectionId: 'assessments',
      whereField: 'courseId',
      whereOp: 'EQUAL',
      whereValue: courseId,
      limitCount: 10,
    }),
  ]);

  const questions = (rawQuestions as unknown as Question[]).filter(
    (q) => q.status === 'published' || q.status === 'approved'
  );
  if (questions.length < 3) {
    throw new ExamError(
      409,
      'At least 3 approved or published questions are required in this course to seed analytics.'
    );
  }

  const sampleQs = questions.slice(0, Math.min(8, questions.length));
  const targetAssessment = (rawAssessments[0] as { id?: string; title?: string } | undefined) ?? {
    id: `demo_asm_${courseId}`,
    title: 'Standard 30-Question Anatomy Spot Test',
  };
  const confusableTerms = Array.isArray(rawCourse?.confusableTerms)
    ? (rawCourse!.confusableTerms as string[])
    : [];

  // Load versions & answer keys via staff token
  const stationMeta = await Promise.all(
    sampleQs.map(async (q) => {
      const verNum = q.publishedVersion ?? q.currentVersion ?? 1;
      const [verDoc, keyDoc] = await Promise.all([
        getFirestoreDocWithUserToken(caller.idToken, `questions/${q.id}/versions/${verNum}`),
        getFirestoreDocWithUserToken(caller.idToken, `answerKeys/${q.id}_${verNum}`),
      ]);
      return { q, verNum, verDoc, keyDoc };
    })
  );

  const validStations = stationMeta.filter((s) => s.verDoc && s.keyDoc);
  if (validStations.length < 2) {
    throw new ExamError(409, 'Missing version or answerKey documents for course questions.');
  }

  const studentProfiles = [
    { uid: 'demo_scholar_amina', email: 'amina.njoroge@example.edu', profile: 'high' as const },
    { uid: 'demo_scholar_brian', email: 'brian.otieno@example.edu', profile: 'high' as const },
    { uid: 'demo_scholar_cynthia', email: 'cynthia.wanjiku@example.edu', profile: 'mid' as const },
    { uid: 'demo_scholar_david', email: 'david.kamau@example.edu', profile: 'mid' as const },
    { uid: 'demo_scholar_esther', email: 'esther.mutua@example.edu', profile: 'low' as const },
    { uid: 'demo_scholar_felix', email: 'felix.kiprop@example.edu', profile: 'low' as const },
  ];

  const baseMs = Date.now() - 3 * 24 * 60 * 60 * 1000;
  let seededAttempts = 0;

  for (const [sIdx, stu] of studentProfiles.entries()) {
    const attId = `att_demo_${courseId}_${stu.uid}`;
    const startMs = baseMs + sIdx * 3600 * 1000;
    const finishMs = startMs + (180 + sIdx * 28) * 1000;

    const stationsInput = validStations.map((st, idx) => {
      const keyParts = (st.keyDoc as unknown as { parts: Record<string, { accepted: Array<{ text: string }> }> }).parts;
      const answers: Record<string, string> = {};
      let timingStatus: 'on_time' | 'grace' | 'timed_out' = 'on_time';

      const partKeys = Object.keys(keyParts);
      for (const pKey of partKeys) {
        const expected = keyParts[pKey]?.accepted?.[0]?.text ?? '';
        if (stu.profile === 'high') {
          answers[pKey] = idx === validStations.length - 1 && sIdx === 1 ? 'wrong structure' : expected;
        } else if (stu.profile === 'mid') {
          if (idx % 2 === 0) {
            answers[pKey] = expected;
          } else if (idx === 1 && pKey === 'a') {
            answers[pKey] = confusableTerms[0] ?? 'Radial nerve';
          } else {
            answers[pKey] = 'Unknown branch';
          }
          if (idx === validStations.length - 1) timingStatus = 'grace';
        } else {
          if (idx === validStations.length - 1) {
            timingStatus = 'timed_out';
            answers[pKey] = '';
          } else if (idx === 0 && pKey === 'a') {
            answers[pKey] = expected;
          } else {
            answers[pKey] = confusableTerms[0] ?? 'Ulnar nerve';
          }
        }
      }

      return {
        index: idx,
        questionId: st.q.id,
        version: st.verDoc as unknown as import('../shared/types').QuestionVersion,
        answerKey: st.keyDoc as unknown as import('../shared/types').AnswerKey,
        studentAnswers: answers,
        timingStatus,
      };
    });

    const marked = markAttemptStations({
      confusableTerms,
      markedAtMs: finishMs,
      stations: stationsInput,
    });

    const attemptRecord: StoredAttemptInternal = {
      id: attId,
      uid: stu.uid,
      courseId,
      assessmentId: targetAssessment.id || `demo_asm_${courseId}`,
      assessmentTitle: targetAssessment.title || 'Standard 30-Question Anatomy Spot Test',
      attemptNumber: 1,
      status: stationsInput.some((s) => s.timingStatus === 'timed_out')
        ? 'timed_out_submitted'
        : 'submitted',
      stationOrder: validStations.map((s) => ({ questionId: s.q.id, version: s.verNum })),
      currentIndex: validStations.length,
      secondsPerQuestion: 45,
      graceMs: 1500,
      allowBackNavigation: false,
      showExplanationAfterClose: true,
      startedAtMs: startMs,
      finishedAtMs: finishMs,
      stations: stationsInput.map((s, idx) => ({
        index: idx,
        questionId: s.questionId,
        version: s.version.version,
        servedAtMs: startMs + idx * 30_000,
        deadlineAtMs: startMs + (idx + 1) * 30_000,
        graceDeadlineAtMs: startMs + (idx + 1) * 30_000 + 1500,
        submittedAtMs: startMs + idx * 30_000 + 22_000,
        timingStatus: s.timingStatus,
        answers: s.studentAnswers,
        idempotencyKeys: [`demo_seed_${idx}`],
      })),
      resultSummary: marked.summary,
      questionResults: marked.questionResults,
      idempotencyResults: {},
      createdAtMs: startMs,
      updatedAtMs: finishMs,
    };

    await examEngine.saveSeededAttempt(attemptRecord);
    seededAttempts += 1;
  }

  // Create 2 realistic sample disputes in Firestore (idempotent by fixed doc IDs)
  const firstStation = validStations[0]!;
  const secondStation = validStations[1]!;
  const disputeSpecs = [
    {
      id: `disp_demo_${courseId}_1`,
      questionId: firstStation.q.id,
      version: firstStation.verNum,
      partKey: 'a',
      kind: 'answer_dispute',
      reason: 'alternative_term',
      studentUid: caller.uid,
      studentEmail: caller.email,
      studentAnswer: 'Superior trunk of brachial plexus',
      proposedTerm: 'Superior trunk of brachial plexus',
      explanation:
        'Full anatomical phrasing includes "of brachial plexus" alongside "Upper trunk".',
    },
    {
      id: `disp_demo_${courseId}_2`,
      questionId: secondStation.q.id,
      version: secondStation.verNum,
      partKey: 'b',
      kind: 'issue',
      reason: 'pin_or_image_error',
      studentUid: caller.uid,
      studentEmail: caller.email,
      explanation: 'Pin 2 sits slightly lateral to the main trunk bifurcation at 200% zoom.',
    },
  ];

  let seededDisputes = 0;
  for (const d of disputeSpecs) {
    const existing = await getFirestoreDocWithUserToken(caller.idToken, `disputes/${d.id}`);
    if (!existing) {
      await commitFirestoreWriteWithUserToken(caller.idToken, {
        mode: 'create',
        docPath: `disputes/${d.id}`,
        data: {
          courseId,
          questionId: d.questionId,
          version: d.version,
          partKey: d.partKey,
          kind: d.kind,
          reason: d.reason,
          studentUid: d.studentUid,
          studentEmail: d.studentEmail,
          ...(d.studentAnswer ? { studentAnswer: d.studentAnswer } : {}),
          ...(d.proposedTerm ? { proposedTerm: d.proposedTerm } : {}),
          explanation: d.explanation,
          status: 'open',
        },
        serverTimestampFields: ['createdAt', 'updatedAt'],
      });
      seededDisputes += 1;
    }
  }

  const { snapshot, parity } = await recomputeAndPersistCourseAnalytics({ caller, courseId });

  return {
    seededAttempts,
    seededDisputes,
    snapshot,
    parity,
  };
}
