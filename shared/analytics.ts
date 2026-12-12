import type {
  AttemptRecord,
  CourseAnalyticsSnapshot,
  ItemAnalysisRow,
  ItemFlag,
  Question,
  StudentProgressSummary,
  StudentTopicProgress,
  TaxonomyNode,
  TopicAnalyticsRow,
} from './types';

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

export function computeMedian(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) {
    return round1(sorted[mid]!);
  }
  return round1((sorted[mid - 1]! + sorted[mid]!) / 2);
}

export interface ComputeCourseAnalyticsInput {
  courseId: string;
  attempts: AttemptRecord[];
  questions: Question[];
  nodes: TaxonomyNode[];
  openDisputesCount?: number;
  computedAtMs?: number;
}

export function computeCourseAnalytics(input: ComputeCourseAnalyticsInput): CourseAnalyticsSnapshot {
  const { courseId, attempts, questions, nodes } = input;
  const computedAtMs = input.computedAtMs ?? Date.now();
  const openDisputesCount = input.openDisputesCount ?? 0;

  const courseAttempts = attempts.filter((a) => a.courseId === courseId);
  const completed = courseAttempts.filter(
    (a) =>
      (a.status === 'submitted' || a.status === 'timed_out_submitted') &&
      Boolean(a.resultSummary) &&
      Array.isArray(a.questionResults)
  );
  const inProgressCount = courseAttempts.filter((a) => a.status === 'in_progress').length;
  const distinctStudents = new Set(courseAttempts.map((a) => a.uid)).size;

  const percentages = completed.map((a) => a.resultSummary?.percentage ?? 0);
  const meanScorePct =
    percentages.length > 0
      ? round1(percentages.reduce((acc, v) => acc + v, 0) / percentages.length)
      : 0;
  const medianScorePct = computeMedian(percentages);
  const passCount = percentages.filter((p) => p >= 50).length;
  const passRatePct = percentages.length > 0 ? round1((passCount / percentages.length) * 100) : 0;

  const durationsSec = completed
    .map((a) => {
      const endMs = a.finishedAtMs ?? a.updatedAtMs;
      return Math.max(0, Math.round((endMs - a.startedAtMs) / 1000));
    })
    .filter((d) => Number.isFinite(d));
  const meanDurationSeconds =
    durationsSec.length > 0
      ? Math.round(durationsSec.reduce((acc, v) => acc + v, 0) / durationsSec.length)
      : 0;

  let totalStationsCompleted = 0;
  let totalOnTimeOrGrace = 0;
  for (const att of completed) {
    const sum = att.resultSummary;
    if (!sum) continue;
    totalStationsCompleted += sum.onTimeCount + sum.graceCount + sum.timedOutCount;
    totalOnTimeOrGrace += sum.onTimeCount + sum.graceCount;
  }
  const onTimeRatePct =
    totalStationsCompleted > 0 ? round1((totalOnTimeOrGrace / totalStationsCompleted) * 100) : 0;

  // Sort completed attempts descending by percentage to form top-27% and bottom-27% cohorts for Discrimination Index
  const rankedAttempts = [...completed].sort(
    (a, b) => (b.resultSummary?.percentage ?? 0) - (a.resultSummary?.percentage ?? 0)
  );
  const cohortN = rankedAttempts.length >= 4 ? Math.max(1, Math.round(rankedAttempts.length * 0.27)) : 0;
  const upperIds = new Set(rankedAttempts.slice(0, cohortN).map((a) => a.id));
  const lowerIds = new Set(
    cohortN > 0 ? rankedAttempts.slice(rankedAttempts.length - cohortN).map((a) => a.id) : []
  );

  const questionLookup = new Map<string, Question>();
  for (const q of questions) {
    if (q.courseId === courseId) {
      questionLookup.set(q.id, q);
    }
  }

  interface ItemAcc {
    questionId: string;
    stemPreview: string;
    nodeIds: string[];
    attemptsCount: number;
    totalMarksAwarded: number;
    totalMaxMarks: number;
    onTimeCount: number;
    timeoutCount: number;
    confusableRejectCount: number;
    wrongCounts: Map<string, number>;
    upperAwarded: number;
    upperMax: number;
    lowerAwarded: number;
    lowerMax: number;
  }

  const itemMap = new Map<string, ItemAcc>();

  for (const att of completed) {
    const inUpper = upperIds.has(att.id);
    const inLower = lowerIds.has(att.id);

    for (const qr of att.questionResults ?? []) {
      const qMeta = questionLookup.get(qr.questionId);
      let acc = itemMap.get(qr.questionId);
      if (!acc) {
        acc = {
          questionId: qr.questionId,
          stemPreview: qMeta?.stemPreview || qr.stem || qr.questionId,
          nodeIds: qMeta?.nodeIds ?? [],
          attemptsCount: 0,
          totalMarksAwarded: 0,
          totalMaxMarks: 0,
          onTimeCount: 0,
          timeoutCount: 0,
          confusableRejectCount: 0,
          wrongCounts: new Map<string, number>(),
          upperAwarded: 0,
          upperMax: 0,
          lowerAwarded: 0,
          lowerMax: 0,
        };
        itemMap.set(qr.questionId, acc);
      }

      acc.attemptsCount += 1;
      acc.totalMarksAwarded += qr.marksAwarded;
      acc.totalMaxMarks += qr.maxMarks;

      if (qr.timingStatus === 'timed_out' || qr.timingStatus === 'late_rejected') {
        acc.timeoutCount += 1;
      } else {
        acc.onTimeCount += 1;
      }

      if (inUpper) {
        acc.upperAwarded += qr.marksAwarded;
        acc.upperMax += qr.maxMarks;
      }
      if (inLower) {
        acc.lowerAwarded += qr.marksAwarded;
        acc.lowerMax += qr.maxMarks;
      }

      for (const pm of qr.partMarks ?? []) {
        if (pm.matchType === 'confusable_rejected') {
          acc.confusableRejectCount += 1;
        }
        if (!pm.matched && pm.studentAnswer.trim()) {
          const ansKey = pm.studentAnswer.trim();
          acc.wrongCounts.set(ansKey, (acc.wrongCounts.get(ansKey) ?? 0) + 1);
        }
      }
    }
  }

  const itemAnalysis: ItemAnalysisRow[] = Array.from(itemMap.values())
    .map((acc): ItemAnalysisRow => {
      const facilityIndex = acc.totalMaxMarks > 0 ? round2(acc.totalMarksAwarded / acc.totalMaxMarks) : 0;
      const discriminationIndex =
        acc.upperMax > 0 && acc.lowerMax > 0
          ? round2(acc.upperAwarded / acc.upperMax - acc.lowerAwarded / acc.lowerMax)
          : null;
      const onTimeRate = acc.attemptsCount > 0 ? round2(acc.onTimeCount / acc.attemptsCount) : 0;
      const topWrongAnswers = Array.from(acc.wrongCounts.entries())
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
        .slice(0, 3)
        .map(([answer, count]) => ({ answer, count }));

      const flags: ItemFlag[] = [];
      if (acc.attemptsCount >= 2) {
        if (facilityIndex < 0.25) flags.push('too_hard');
        if (facilityIndex > 0.92) flags.push('too_easy');
        if (acc.timeoutCount / acc.attemptsCount > 0.35) flags.push('high_timeout_rate');
      }
      if (discriminationIndex !== null) {
        if (discriminationIndex < 0) flags.push('negative_discrimination');
        else if (discriminationIndex < 0.15) flags.push('low_discrimination');
      }

      return {
        questionId: acc.questionId,
        stemPreview: acc.stemPreview,
        nodeIds: acc.nodeIds,
        attemptsCount: acc.attemptsCount,
        totalMarksAwarded: acc.totalMarksAwarded,
        totalMaxMarks: acc.totalMaxMarks,
        facilityIndex,
        discriminationIndex,
        onTimeRate,
        timeoutCount: acc.timeoutCount,
        confusableRejectCount: acc.confusableRejectCount,
        topWrongAnswers,
        flags,
      };
    })
    .sort((a, b) => a.facilityIndex - b.facilityIndex || a.questionId.localeCompare(b.questionId));

  // Topic rollups
  const nodeNameById = new Map<string, string>();
  for (const n of nodes) {
    nodeNameById.set(n.id, n.name);
  }

  const topicAccMap = new Map<
    string,
    { nodeName: string; qIds: Set<string>; responses: number; awarded: number; max: number }
  >();

  for (const row of itemAnalysis) {
    const targetNodes = row.nodeIds.length > 0 ? row.nodeIds : ['unassigned'];
    for (const nodeId of targetNodes) {
      let bucket = topicAccMap.get(nodeId);
      if (!bucket) {
        bucket = {
          nodeName: nodeId === 'unassigned' ? 'General / Unassigned' : nodeNameById.get(nodeId) ?? nodeId,
          qIds: new Set<string>(),
          responses: 0,
          awarded: 0,
          max: 0,
        };
        topicAccMap.set(nodeId, bucket);
      }
      bucket.qIds.add(row.questionId);
      bucket.responses += row.attemptsCount;
      bucket.awarded += row.totalMarksAwarded;
      bucket.max += row.totalMaxMarks;
    }
  }

  const topicStats: TopicAnalyticsRow[] = Array.from(topicAccMap.entries())
    .map(([nodeId, bucket]) => ({
      nodeId,
      nodeName: bucket.nodeName,
      questionCount: bucket.qIds.size,
      responsesCount: bucket.responses,
      accuracyPct: bucket.max > 0 ? round1((bucket.awarded / bucket.max) * 100) : 0,
    }))
    .sort((a, b) => a.accuracyPct - b.accuracyPct || a.nodeName.localeCompare(b.nodeName));

  return {
    courseId,
    totalAttempts: courseAttempts.length,
    completedAttempts: completed.length,
    inProgressAttempts: inProgressCount,
    distinctStudents,
    meanScorePct,
    medianScorePct,
    passRatePct,
    meanDurationSeconds,
    onTimeRatePct,
    openDisputesCount,
    itemAnalysis,
    topicStats,
    computedAtMs,
  };
}

export function computeStudentProgress(input: {
  uid: string;
  courseId: string;
  attempts: AttemptRecord[];
  questions: Question[];
  nodes: TaxonomyNode[];
}): StudentProgressSummary {
  const { uid, courseId, attempts, questions, nodes } = input;
  const mine = attempts.filter((a) => a.uid === uid && a.courseId === courseId);
  const completed = mine.filter(
    (a) =>
      (a.status === 'submitted' || a.status === 'timed_out_submitted') &&
      Boolean(a.resultSummary)
  );

  const pcts = completed.map((a) => a.resultSummary?.percentage ?? 0);
  const averageScorePct =
    pcts.length > 0 ? round1(pcts.reduce((acc, v) => acc + v, 0) / pcts.length) : 0;
  const bestScorePct = pcts.length > 0 ? round1(Math.max(...pcts)) : 0;

  let stationsTotal = 0;
  let stationsOnTime = 0;
  let lastActivityMs = 0;

  const qStats = new Map<string, { awarded: number; max: number; lastTimedOut: boolean }>();
  const qMap = new Map<string, Question>();
  for (const q of questions) {
    if (q.courseId === courseId) qMap.set(q.id, q);
  }
  const nodeMap = new Map<string, TaxonomyNode>();
  for (const n of nodes) nodeMap.set(n.id, n);

  const topicMap = new Map<
    string,
    { nodeName: string; answeredCount: number; marksAwarded: number; maxMarks: number }
  >();

  for (const att of mine) {
    lastActivityMs = Math.max(lastActivityMs, att.finishedAtMs ?? att.updatedAtMs ?? att.startedAtMs);
  }

  for (const att of completed) {
    const sum = att.resultSummary!;
    stationsTotal += sum.onTimeCount + sum.graceCount + sum.timedOutCount;
    stationsOnTime += sum.onTimeCount + sum.graceCount;

    for (const qr of att.questionResults ?? []) {
      const prev = qStats.get(qr.questionId) ?? { awarded: 0, max: 0, lastTimedOut: false };
      prev.awarded += qr.marksAwarded;
      prev.max += qr.maxMarks;
      prev.lastTimedOut = qr.timingStatus === 'timed_out' || qr.timingStatus === 'late_rejected';
      qStats.set(qr.questionId, prev);

      const qMeta = qMap.get(qr.questionId);
      const qNodes = qMeta?.nodeIds.length ? qMeta.nodeIds : ['general'];
      for (const nid of qNodes) {
        const bucket = topicMap.get(nid) ?? {
          nodeName: nid === 'general' ? 'General' : nodeMap.get(nid)?.name ?? nid,
          answeredCount: 0,
          marksAwarded: 0,
          maxMarks: 0,
        };
        bucket.answeredCount += 1;
        bucket.marksAwarded += qr.marksAwarded;
        bucket.maxMarks += qr.maxMarks;
        topicMap.set(nid, bucket);
      }
    }
  }

  const masteredQuestionIds: string[] = [];
  const weakQuestionIds: string[] = [];
  for (const [qId, st] of qStats.entries()) {
    const ratio = st.max > 0 ? st.awarded / st.max : 0;
    if (ratio >= 0.8 && !st.lastTimedOut) {
      masteredQuestionIds.push(qId);
    } else if (ratio < 0.6 || st.lastTimedOut) {
      weakQuestionIds.push(qId);
    }
  }

  const topicProgress: StudentTopicProgress[] = Array.from(topicMap.entries())
    .map(([nodeId, t]) => ({
      nodeId,
      nodeName: t.nodeName,
      answeredCount: t.answeredCount,
      marksAwarded: t.marksAwarded,
      maxMarks: t.maxMarks,
      accuracyPct: t.maxMarks > 0 ? round1((t.marksAwarded / t.maxMarks) * 100) : 0,
    }))
    .sort((a, b) => a.accuracyPct - b.accuracyPct || a.nodeName.localeCompare(b.nodeName));

  const recentAttempts = [...completed]
    .sort((a, b) => (b.finishedAtMs ?? b.updatedAtMs) - (a.finishedAtMs ?? a.updatedAtMs))
    .slice(0, 10)
    .map((a) => ({
      attemptId: a.id,
      assessmentTitle: a.assessmentTitle,
      attemptNumber: a.attemptNumber,
      score: a.resultSummary!.score,
      maxScore: a.resultSummary!.maxScore,
      percentage: a.resultSummary!.percentage,
      finishedAtMs: a.finishedAtMs ?? a.updatedAtMs,
    }));

  return {
    uid,
    courseId,
    attemptsCount: mine.length,
    completedCount: completed.length,
    averageScorePct,
    bestScorePct,
    onTimeRatePct: stationsTotal > 0 ? round1((stationsOnTime / stationsTotal) * 100) : 0,
    masteredQuestionIds,
    weakQuestionIds,
    topicProgress,
    recentAttempts,
    lastActivityMs,
  };
}

export function verifyAnalyticsParity(
  snapshot: CourseAnalyticsSnapshot,
  raw: ComputeCourseAnalyticsInput
): { exactMatch: boolean; diffs: string[] } {
  const recomputed = computeCourseAnalytics({
    ...raw,
    openDisputesCount: snapshot.openDisputesCount,
    computedAtMs: snapshot.computedAtMs,
  });

  const diffs: string[] = [];
  const scalarFields: Array<keyof CourseAnalyticsSnapshot> = [
    'totalAttempts',
    'completedAttempts',
    'inProgressAttempts',
    'distinctStudents',
    'meanScorePct',
    'medianScorePct',
    'passRatePct',
    'meanDurationSeconds',
    'onTimeRatePct',
  ];

  for (const field of scalarFields) {
    if (snapshot[field] !== recomputed[field]) {
      diffs.push(
        `Metric ${field} mismatch: denormalised=${String(snapshot[field])} vs raw=${String(recomputed[field])}`
      );
    }
  }

  if (snapshot.itemAnalysis.length !== recomputed.itemAnalysis.length) {
    diffs.push(
      `Item count mismatch: denormalised=${snapshot.itemAnalysis.length} vs raw=${recomputed.itemAnalysis.length}`
    );
  } else {
    const rawMap = new Map(recomputed.itemAnalysis.map((r) => [r.questionId, r]));
    for (const item of snapshot.itemAnalysis) {
      const expected = rawMap.get(item.questionId);
      if (!expected) {
        diffs.push(`Unexpected question ${item.questionId} in denormalised snapshot`);
        continue;
      }
      if (
        item.attemptsCount !== expected.attemptsCount ||
        item.facilityIndex !== expected.facilityIndex ||
        item.discriminationIndex !== expected.discriminationIndex ||
        item.totalMarksAwarded !== expected.totalMarksAwarded
      ) {
        diffs.push(
          `Item ${item.questionId} mismatch (attempts ${item.attemptsCount}/${expected.attemptsCount}, p=${item.facilityIndex}/${expected.facilityIndex}, D=${item.discriminationIndex}/${expected.discriminationIndex})`
        );
      }
    }
  }

  if (snapshot.topicStats.length !== recomputed.topicStats.length) {
    diffs.push(
      `Topic stats count mismatch: denormalised=${snapshot.topicStats.length} vs raw=${recomputed.topicStats.length}`
    );
  }

  return {
    exactMatch: diffs.length === 0,
    diffs,
  };
}
