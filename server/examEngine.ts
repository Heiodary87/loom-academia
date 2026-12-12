import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { serverConfig } from './config';
import {
  commitFirestoreWriteWithUserToken,
  getFirestoreDocWithUserToken,
  runFirestoreQueryWithUserToken,
} from './firestoreRest';
import {
  getVariantFilePath,
  signImageUrl,
  type ImageVariantName,
} from './imageService';
import { restoreDemoAtlasImageIfMissing } from './demoSeedImages';
import { matchQuestionsForRulePool } from '../shared/assessmentTemplates';
import { markAttemptStations } from '../shared/marking';
import {
  normaliseAnswerText,
  type AcceptedAnswer,
  type AnswerKey,
  type Assessment,
  type AttemptQuestionResult,
  type AttemptRecord,
  type AttemptResultsPayload,
  type AttemptServePayload,
  type AttemptServeStation,
  type AttemptStationOrderEntry,
  type AttemptStationState,
  type Course,
  type Enrollment,
  type Question,
  type QuestionVersion,
  type RevisionCheckResult,
  type RevisionSessionStation,
  type Role,
  type SubmitAnswerRequest,
  type SubmitAnswerResult,
  type TimingStatus,
} from '../shared/types';

export class ExamError extends Error {
  statusCode: number;
  constructor(statusCode: number, message: string) {
    super(message);
    this.statusCode = statusCode;
  }
}

export interface ExamCaller {
  uid: string;
  email: string;
  role: Role;
  idToken: string;
}

export interface ExamFirestoreAdapter {
  getDoc: (idToken: string, docPath: string) => Promise<Record<string, unknown> | null>;
  runQuery: (
    idToken: string,
    params: {
      collectionId: string;
      parentPath?: string;
      whereField?: string;
      whereOp?: 'EQUAL' | 'ARRAY_CONTAINS';
      whereValue?: unknown;
      limitCount?: number;
    }
  ) => Promise<Record<string, unknown>[]>;
  commitWrite: (
    idToken: string,
    params: {
      mode: 'create' | 'update';
      docPath: string;
      data: Record<string, unknown>;
      serverTimestampFields?: string[];
    }
  ) => Promise<void>;
}

export interface StoredAttemptInternal extends AttemptRecord {
  idempotencyResults: Record<
    string,
    {
      accepted: boolean;
      timingStatus: TimingStatus;
      finished: boolean;
      message?: string;
    }
  >;
}

export interface ExamEngineDependencies {
  vaultDir?: string;
  now?: () => number;
  signImage?: (imageId: string, variant: ImageVariantName, uid: string) => string;
  firestore?: ExamFirestoreAdapter;
  randomInt?: (maxExclusive: number) => number;
}

interface CourseVaultMeta {
  id: string;
  name: string;
  confusableTerms: string[];
  updatedAtMs: number;
}

function isStaffRole(role: Role): boolean {
  return role === 'superadmin' || role === 'admin' || role === 'reviewer';
}

function safeId(raw: string): boolean {
  return /^[a-zA-Z0-9_-]{1,160}$/.test(raw);
}

function fisherYatesShuffle<T>(items: T[], randomInt: (max: number) => number): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = randomInt(i + 1);
    const tmp = copy[i]!;
    copy[i] = copy[j]!;
    copy[j] = tmp;
  }
  return copy;
}

export function createExamEngine(deps: ExamEngineDependencies = {}) {
  const vaultDir = deps.vaultDir ?? serverConfig.examVaultBaseDir;
  const now = deps.now ?? (() => Date.now());
  const signImage = deps.signImage ?? signImageUrl;
  const randomInt = deps.randomInt ?? ((max) => crypto.randomInt(0, max));
  const firestore: ExamFirestoreAdapter = deps.firestore ?? {
    getDoc: getFirestoreDocWithUserToken,
    runQuery: runFirestoreQueryWithUserToken,
    commitWrite: commitFirestoreWriteWithUserToken,
  };

  async function ensureImageAvailable(imageId: string, idToken?: string): Promise<void> {
    if (deps.signImage || !idToken || idToken === 'test-token' || !safeId(imageId)) return;
    try {
      const existing = await getVariantFilePath(imageId, 'display');
      if (existing) return;
      const imgDoc = await firestore.getDoc(idToken, `images/${imageId}`);
      if (imgDoc) {
        await restoreDemoAtlasImageIfMissing(imageId, imgDoc);
      }
    } catch {
      // Non-fatal: fallback UI handles any non-restorable custom upload
    }
  }

  const attemptLocks = new Map<string, Promise<unknown>>();

  async function withAttemptLock<T>(attemptId: string, fn: () => Promise<T>): Promise<T> {
    const prev = attemptLocks.get(attemptId) ?? Promise.resolve();
    const run = prev.catch(() => undefined).then(fn);
    const tail = run.then(
      () => undefined,
      () => undefined
    );
    attemptLocks.set(attemptId, tail);
    try {
      return await run;
    } finally {
      if (attemptLocks.get(attemptId) === tail) {
        attemptLocks.delete(attemptId);
      }
    }
  }

  function answerKeyPath(questionId: string, version: number): string {
    return path.join(vaultDir, 'answerKeys', `${questionId}_${version}.json`);
  }

  function questionVersionPath(questionId: string, version: number): string {
    return path.join(vaultDir, 'questions', `${questionId}_${version}.json`);
  }

  function courseMetaPath(courseId: string): string {
    return path.join(vaultDir, 'courses', `${courseId}.json`);
  }

  function attemptPath(attemptId: string): string {
    return path.join(vaultDir, 'attempts', `${attemptId}.json`);
  }

  async function writeJsonAtomic(filePath: string, payload: unknown): Promise<void> {
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    const tmpPath = `${filePath}.${crypto.randomUUID()}.tmp`;
    await fs.writeFile(tmpPath, JSON.stringify(payload, null, 2), 'utf8');
    await fs.rename(tmpPath, filePath);
  }

  async function readJsonOrNull<T>(filePath: string): Promise<T | null> {
    try {
      const raw = await fs.readFile(filePath, 'utf8');
      return JSON.parse(raw) as T;
    } catch {
      return null;
    }
  }

  async function saveCourseMetaToVault(meta: CourseVaultMeta): Promise<void> {
    if (!safeId(meta.id)) throw new ExamError(400, 'Invalid courseId.');
    await writeJsonAtomic(courseMetaPath(meta.id), meta);
  }

  async function saveQuestionVersionToVault(questionId: string, versionData: QuestionVersion): Promise<void> {
    if (!safeId(questionId)) throw new ExamError(400, 'Invalid questionId.');
    await writeJsonAtomic(questionVersionPath(questionId, versionData.version), versionData);
  }

  async function saveAnswerKeyToVault(keyData: AnswerKey): Promise<void> {
    if (!safeId(keyData.questionId)) throw new ExamError(400, 'Invalid questionId.');
    await writeJsonAtomic(answerKeyPath(keyData.questionId, keyData.version), keyData);
  }

  async function loadCourseMeta(courseId: string, idToken?: string): Promise<CourseVaultMeta | null> {
    const cached = await readJsonOrNull<CourseVaultMeta>(courseMetaPath(courseId));
    if (cached) return cached;
    if (!idToken) return null;
    const remote = (await firestore.getDoc(idToken, `courses/${courseId}`)) as unknown as Course | null;
    if (!remote) return null;
    const meta: CourseVaultMeta = {
      id: courseId,
      name: remote.name ?? '',
      confusableTerms: Array.isArray(remote.confusableTerms) ? remote.confusableTerms : [],
      updatedAtMs: now(),
    };
    await saveCourseMetaToVault(meta);
    return meta;
  }

  async function loadQuestionVersion(
    questionId: string,
    version: number,
    idToken?: string
  ): Promise<QuestionVersion | null> {
    const cached = await readJsonOrNull<QuestionVersion>(questionVersionPath(questionId, version));
    if (cached) return cached;
    if (!idToken) return null;
    const remote = (await firestore.getDoc(
      idToken,
      `questions/${questionId}/versions/${version}`
    )) as unknown as QuestionVersion | null;
    if (!remote) return null;
    await saveQuestionVersionToVault(questionId, remote);
    return remote;
  }

  async function loadAnswerKey(
    questionId: string,
    version: number,
    caller?: ExamCaller
  ): Promise<AnswerKey | null> {
    const cached = await readJsonOrNull<AnswerKey>(answerKeyPath(questionId, version));
    if (cached) return cached;
    if (caller && isStaffRole(caller.role)) {
      const remote = (await firestore.getDoc(
        caller.idToken,
        `answerKeys/${questionId}_${version}`
      )) as unknown as AnswerKey | null;
      if (remote) {
        await saveAnswerKeyToVault(remote);
        return remote;
      }
    }
    return null;
  }

  async function syncCourseVaultWithStaffToken(params: {
    staffIdToken: string;
    courseId: string;
    questionIds?: string[];
  }): Promise<{ syncedQuestions: number; courseId: string }> {
    const { staffIdToken, courseId, questionIds } = params;
    if (!safeId(courseId)) throw new ExamError(400, 'Invalid courseId.');

    const courseDoc = (await firestore.getDoc(staffIdToken, `courses/${courseId}`)) as unknown as Course | null;
    if (!courseDoc) {
      throw new ExamError(404, 'Course not found or staff access denied.');
    }
    await saveCourseMetaToVault({
      id: courseId,
      name: courseDoc.name ?? '',
      confusableTerms: Array.isArray(courseDoc.confusableTerms) ? courseDoc.confusableTerms : [],
      updatedAtMs: now(),
    });

    const questions: Question[] =
      questionIds && questionIds.length > 0
        ? ((
            await Promise.all(
              questionIds.slice(0, 200).map((qId) => firestore.getDoc(staffIdToken, `questions/${qId}`))
            )
          ).filter(Boolean) as unknown as Question[])
        : ((await firestore.runQuery(staffIdToken, {
            collectionId: 'questions',
            whereField: 'courseId',
            whereOp: 'EQUAL',
            whereValue: courseId,
            limitCount: 250,
          })) as unknown as Question[]);

    let syncedQuestions = 0;
    for (const q of questions) {
      if (!q?.id) continue;
      const targetVer = Number(q.publishedVersion ?? q.currentVersion ?? 1);
      const versionsToSync = Array.from(
        new Set([targetVer, Number(q.currentVersion ?? 1)].filter((v) => Number.isFinite(v) && v >= 1))
      );

      for (const ver of versionsToSync) {
        const [vDoc, kDoc] = await Promise.all([
          firestore.getDoc(staffIdToken, `questions/${q.id}/versions/${ver}`),
          firestore.getDoc(staffIdToken, `answerKeys/${q.id}_${ver}`),
        ]);
        if (vDoc) {
          await saveQuestionVersionToVault(q.id, vDoc as unknown as QuestionVersion);
        }
        if (kDoc) {
          await saveAnswerKeyToVault(kDoc as unknown as AnswerKey);
          if (ver === targetVer) syncedQuestions += 1;
        }
      }
    }

    return { syncedQuestions, courseId };
  }

  async function saveAttemptRecord(attempt: StoredAttemptInternal): Promise<void> {
    if (!safeId(attempt.id)) throw new ExamError(400, 'Invalid attemptId.');
    await writeJsonAtomic(attemptPath(attempt.id), attempt);
  }

  async function readAttemptRecord(attemptId: string): Promise<StoredAttemptInternal | null> {
    if (!safeId(attemptId)) return null;
    return readJsonOrNull<StoredAttemptInternal>(attemptPath(attemptId));
  }

  async function mirrorAttemptToFirestore(
    idToken: string,
    attempt: StoredAttemptInternal,
    isCreate: boolean
  ): Promise<void> {
    if (!idToken || idToken === 'test-token') return;
    const payload: Record<string, unknown> = {
      uid: attempt.uid,
      courseId: attempt.courseId,
      assessmentId: attempt.assessmentId,
      assessmentTitle: attempt.assessmentTitle.slice(0, 160),
      ...(attempt.cohortId ? { cohortId: attempt.cohortId } : {}),
      attemptNumber: attempt.attemptNumber,
      status: attempt.status,
      stationOrder: attempt.stationOrder.map((s) => ({
        questionId: s.questionId,
        version: s.version,
      })),
      currentIndex: attempt.currentIndex,
      secondsPerQuestion: attempt.secondsPerQuestion,
      graceMs: attempt.graceMs,
      allowBackNavigation: attempt.allowBackNavigation,
      startedAtMs: Math.trunc(attempt.startedAtMs),
      finishedAtMs: attempt.finishedAtMs ? Math.trunc(attempt.finishedAtMs) : null,
      resultSummary: attempt.resultSummary ?? null,
    };

    try {
      await firestore.commitWrite(idToken, {
        mode: isCreate ? 'create' : 'update',
        docPath: `attempts/${attempt.id}`,
        data: payload,
        serverTimestampFields: isCreate ? ['createdAt', 'updatedAt'] : ['updatedAt'],
      });
    } catch (err) {
      // Do not break authoritative vault commit on transient Firestore mirror errors
      console.warn(`Firestore mirror failed for attempt ${attempt.id}:`, err instanceof Error ? err.message : err);
    }
  }

  function computeStationDeadlines(
    attempt: StoredAttemptInternal,
    startMs: number
  ): { servedAtMs: number; deadlineAtMs: number; graceDeadlineAtMs: number } {
    if (attempt.allowBackNavigation) {
      const totalMs = attempt.stations.length * attempt.secondsPerQuestion * 1000;
      let deadlineAtMs = attempt.startedAtMs + totalMs;
      if (attempt.hardCloseAtMs && Number.isFinite(attempt.hardCloseAtMs)) {
        deadlineAtMs = Math.min(deadlineAtMs, attempt.hardCloseAtMs);
      }
      return {
        servedAtMs: startMs,
        deadlineAtMs,
        graceDeadlineAtMs: deadlineAtMs + attempt.graceMs,
      };
    }

    let deadlineAtMs = startMs + attempt.secondsPerQuestion * 1000;
    if (attempt.hardCloseAtMs && Number.isFinite(attempt.hardCloseAtMs)) {
      deadlineAtMs = Math.min(deadlineAtMs, attempt.hardCloseAtMs);
    }
    return {
      servedAtMs: startMs,
      deadlineAtMs,
      graceDeadlineAtMs: deadlineAtMs + attempt.graceMs,
    };
  }

  function ensureStationServed(
    attempt: StoredAttemptInternal,
    index: number,
    serveAtMs: number
  ): boolean {
    const st = attempt.stations[index];
    if (!st) return false;
    if (st.servedAtMs !== null && st.deadlineAtMs !== null && st.graceDeadlineAtMs !== null) {
      return false;
    }
    const timings = computeStationDeadlines(attempt, serveAtMs);
    st.servedAtMs = timings.servedAtMs;
    st.deadlineAtMs = timings.deadlineAtMs;
    st.graceDeadlineAtMs = timings.graceDeadlineAtMs;
    return true;
  }

  async function finalizeAndMarkAttempt(
    attempt: StoredAttemptInternal,
    finalStatus: 'submitted' | 'timed_out_submitted',
    finishedAtMs: number,
    caller?: ExamCaller
  ): Promise<void> {
    for (const st of attempt.stations) {
      if (st.timingStatus === 'pending') {
        st.timingStatus = finalStatus === 'timed_out_submitted' ? 'timed_out' : 'on_time';
        if (st.timingStatus === 'on_time' && st.submittedAtMs === null) {
          st.submittedAtMs = finishedAtMs;
        }
      }
    }

    const courseMeta = await loadCourseMeta(attempt.courseId, caller?.idToken);
    const confusableTerms = courseMeta?.confusableTerms ?? [];

    const markInputs: Array<{
      index: number;
      questionId: string;
      version: QuestionVersion;
      answerKey: AnswerKey;
      studentAnswers: Record<string, string>;
      timingStatus: TimingStatus;
    }> = [];

    for (const st of attempt.stations) {
      const [ver, key] = await Promise.all([
        loadQuestionVersion(st.questionId, st.version, caller?.idToken),
        loadAnswerKey(st.questionId, st.version, caller),
      ]);
      if (!ver || !key) {
        throw new ExamError(
          409,
          `Missing answer key or question snapshot for ${st.questionId} v${st.version} in marking vault. Ask an admin to publish or open the Assessment Manager to sync keys.`
        );
      }
      markInputs.push({
        index: st.index,
        questionId: st.questionId,
        version: ver,
        answerKey: key,
        studentAnswers: st.answers,
        timingStatus: st.timingStatus,
      });
    }

    const marked = markAttemptStations({
      stations: markInputs,
      confusableTerms,
      markedAtMs: finishedAtMs,
    });

    attempt.status = finalStatus;
    attempt.finishedAtMs = finishedAtMs;
    attempt.currentIndex = attempt.stations.length;
    attempt.resultSummary = marked.summary;
    attempt.questionResults = marked.questionResults;
    attempt.updatedAtMs = finishedAtMs;
  }

  async function sweepAttemptRecord(
    attempt: StoredAttemptInternal,
    nowMs: number,
    caller?: ExamCaller
  ): Promise<boolean> {
    if (attempt.status !== 'in_progress') {
      return false;
    }

    let changed = false;

    // Case 1: Hard assessment closeAt + grace has elapsed across the whole exam
    if (
      attempt.hardCloseAtMs &&
      Number.isFinite(attempt.hardCloseAtMs) &&
      nowMs > attempt.hardCloseAtMs + attempt.graceMs
    ) {
      for (const st of attempt.stations) {
        if (st.timingStatus === 'pending') {
          st.timingStatus = 'timed_out';
        }
      }
      await finalizeAndMarkAttempt(
        attempt,
        'timed_out_submitted',
        attempt.hardCloseAtMs + attempt.graceMs,
        caller
      );
      return true;
    }

    // Case 2: Back-navigation mode shares a single exam-wide deadline
    if (attempt.allowBackNavigation) {
      const totalMs = attempt.stations.length * attempt.secondsPerQuestion * 1000;
      const attemptGraceEnd = attempt.startedAtMs + totalMs + attempt.graceMs;
      if (nowMs > attemptGraceEnd) {
        for (const st of attempt.stations) {
          if (st.timingStatus === 'pending') {
            st.timingStatus = Object.keys(st.answers).length > 0 ? 'on_time' : 'timed_out';
          }
        }
        await finalizeAndMarkAttempt(attempt, 'timed_out_submitted', attemptGraceEnd, caller);
        return true;
      }
      return false;
    }

    // Case 3: Forward-only spot stations expire deterministically one after another
    while (attempt.status === 'in_progress' && attempt.currentIndex < attempt.stations.length) {
      const st = attempt.stations[attempt.currentIndex]!;
      if (st.servedAtMs === null) {
        break;
      }
      if (st.graceDeadlineAtMs !== null && nowMs > st.graceDeadlineAtMs) {
        const expiryMs = st.graceDeadlineAtMs;
        if (st.timingStatus === 'pending') {
          st.timingStatus = 'timed_out';
          st.submittedAtMs = st.submittedAtMs ?? st.deadlineAtMs;
        }
        attempt.currentIndex += 1;
        attempt.updatedAtMs = nowMs;
        changed = true;

        if (attempt.currentIndex >= attempt.stations.length) {
          await finalizeAndMarkAttempt(attempt, 'timed_out_submitted', expiryMs, caller);
          break;
        } else {
          // Advance next station on exact bell-ringer schedule
          ensureStationServed(attempt, attempt.currentIndex, expiryMs);
        }
      } else {
        break;
      }
    }

    return changed;
  }

  async function buildServePayload(
    attempt: StoredAttemptInternal,
    nowMs: number,
    idToken?: string
  ): Promise<AttemptServePayload> {
    let stationPayload: AttemptServeStation | null = null;
    if (attempt.status === 'in_progress' && attempt.currentIndex < attempt.stations.length) {
      const st = attempt.stations[attempt.currentIndex]!;
      const ver = await loadQuestionVersion(st.questionId, st.version, idToken);
      if (!ver) {
        throw new ExamError(404, `Question snapshot ${st.questionId} v${st.version} unavailable.`);
      }
      const signedUrls: Record<string, { thumb: string; display: string; zoom: string }> = {};
      for (const imgId of ver.imageIds ?? []) {
        await ensureImageAvailable(imgId, idToken);
        signedUrls[imgId] = {
          thumb: signImage(imgId, 'thumb', attempt.uid),
          display: signImage(imgId, 'display', attempt.uid),
          zoom: signImage(imgId, 'zoom', attempt.uid),
        };
      }
      stationPayload = {
        index: st.index,
        questionId: st.questionId,
        version: st.version,
        stem: ver.stem,
        imageIds: ver.imageIds ?? [],
        signedUrls,
        annotations: ver.annotations ?? [],
        parts: ver.parts ?? [],
        servedAtMs: st.servedAtMs,
        deadlineAtMs: st.deadlineAtMs,
        graceDeadlineAtMs: st.graceDeadlineAtMs,
        submittedAtMs: st.submittedAtMs,
        timingStatus: st.timingStatus,
        answers: st.answers,
      };
    }

    const completedIndices = attempt.stations
      .filter((s) => s.timingStatus !== 'pending')
      .map((s) => s.index);

    const visitedStations = attempt.stations
      .filter((s) => s.servedAtMs !== null)
      .map((s) => ({
        index: s.index,
        timingStatus: s.timingStatus,
        answers: s.answers,
      }));

    return {
      attemptId: attempt.id,
      assessmentId: attempt.assessmentId,
      courseId: attempt.courseId,
      assessmentTitle: attempt.assessmentTitle,
      attemptNumber: attempt.attemptNumber,
      status: attempt.status,
      serverNowMs: nowMs,
      totalStations: attempt.stations.length,
      currentIndex: attempt.currentIndex,
      secondsPerQuestion: attempt.secondsPerQuestion,
      graceMs: attempt.graceMs,
      allowBackNavigation: attempt.allowBackNavigation,
      startedAtMs: attempt.startedAtMs,
      finishedAtMs: attempt.finishedAtMs ?? null,
      station: stationPayload,
      completedIndices,
      visitedStations,
    };
  }

  async function listVaultAttemptsForUser(uid: string): Promise<StoredAttemptInternal[]> {
    const dir = path.join(vaultDir, 'attempts');
    let files: string[];
    try {
      files = await fs.readdir(dir);
    } catch {
      return [];
    }
    const items: StoredAttemptInternal[] = [];
    for (const f of files) {
      if (!f.endsWith('.json')) continue;
      const rec = await readJsonOrNull<StoredAttemptInternal>(path.join(dir, f));
      if (rec && rec.uid === uid) {
        items.push(rec);
      }
    }
    items.sort((a, b) => b.startedAtMs - a.startedAtMs);
    return items;
  }

  async function listUserAttempts(caller: ExamCaller, courseIdFilter?: string): Promise<AttemptRecord[]> {
    const currentMs = now();
    const list = await listVaultAttemptsForUser(caller.uid);
    const out: AttemptRecord[] = [];
    for (const rawAttempt of list) {
      if (courseIdFilter && rawAttempt.courseId !== courseIdFilter) continue;
      const refreshed = await withAttemptLock(rawAttempt.id, async () => {
        const latest = (await readAttemptRecord(rawAttempt.id)) ?? rawAttempt;
        const changed = await sweepAttemptRecord(latest, currentMs, caller);
        if (changed) {
          await saveAttemptRecord(latest);
          await mirrorAttemptToFirestore(caller.idToken, latest, false);
        }
        return latest;
      });
      // Strip internal idempotency cache & detailed keys when listing
      const summaryRecord: AttemptRecord = {
        id: refreshed.id,
        uid: refreshed.uid,
        courseId: refreshed.courseId,
        assessmentId: refreshed.assessmentId,
        assessmentTitle: refreshed.assessmentTitle,
        cohortId: refreshed.cohortId,
        attemptNumber: refreshed.attemptNumber,
        status: refreshed.status,
        stationOrder: refreshed.stationOrder,
        currentIndex: refreshed.currentIndex,
        secondsPerQuestion: refreshed.secondsPerQuestion,
        graceMs: refreshed.graceMs,
        allowBackNavigation: refreshed.allowBackNavigation,
        showExplanationAfterClose: refreshed.showExplanationAfterClose,
        assessmentCloseAtMs: refreshed.assessmentCloseAtMs,
        startedAtMs: refreshed.startedAtMs,
        hardCloseAtMs: refreshed.hardCloseAtMs,
        finishedAtMs: refreshed.finishedAtMs,
        stations: refreshed.stations,
        resultSummary: refreshed.resultSummary,
        createdAtMs: refreshed.createdAtMs,
        updatedAtMs: refreshed.updatedAtMs,
      };
      out.push(summaryRecord);
    }
    return out;
  }

  async function createOrResumeAttempt(
    caller: ExamCaller,
    assessmentId: string
  ): Promise<AttemptServePayload> {
    if (!safeId(assessmentId)) {
      throw new ExamError(400, 'Invalid assessmentId.');
    }

    const currentMs = now();
    const assessment = (await firestore.getDoc(
      caller.idToken,
      `assessments/${assessmentId}`
    )) as unknown as Assessment | null;
    if (!assessment) {
      throw new ExamError(404, 'Assessment not found or access denied.');
    }

    if (assessment.status !== 'published') {
      throw new ExamError(403, 'This assessment is not currently published.');
    }

    if (assessment.openAt) {
      const openMs = Date.parse(assessment.openAt);
      if (Number.isFinite(openMs) && currentMs < openMs) {
        throw new ExamError(403, 'This assessment window has not opened yet.');
      }
    }

    const closeAtMs = assessment.closeAt ? Date.parse(assessment.closeAt) : null;
    if (closeAtMs !== null && Number.isFinite(closeAtMs) && currentMs > closeAtMs) {
      throw new ExamError(403, 'This assessment window has closed.');
    }

    const isStaff = isStaffRole(caller.role);
    const enrollment = (await firestore.getDoc(
      caller.idToken,
      `enrollments/${assessment.courseId}_${caller.uid}`
    )) as unknown as Enrollment | null;

    if (!isStaff) {
      if (!enrollment || enrollment.status !== 'active') {
        throw new ExamError(403, 'Active course enrolment is required to start this assessment.');
      }
      if (assessment.cohortIds?.length > 0) {
        if (!enrollment.cohortId || !assessment.cohortIds.includes(enrollment.cohortId)) {
          throw new ExamError(403, 'This assessment is restricted to assigned cohorts.');
        }
      }
    }

    // Ensure course metadata (incl. confusableTerms) is cached in vault
    await loadCourseMeta(assessment.courseId, caller.idToken);

    // Check existing attempts for this assessment & user (after sweeping expired ones)
    const userAttempts = await listVaultAttemptsForUser(caller.uid);
    const sameAssessmentAttempts: StoredAttemptInternal[] = [];
    for (const att of userAttempts) {
      if (att.assessmentId !== assessmentId) continue;
      const latest = await withAttemptLock(att.id, async () => {
        const rec = (await readAttemptRecord(att.id)) ?? att;
        const changed = await sweepAttemptRecord(rec, currentMs, caller);
        if (changed) {
          await saveAttemptRecord(rec);
          await mirrorAttemptToFirestore(caller.idToken, rec, false);
        }
        return rec;
      });
      sameAssessmentAttempts.push(latest);
    }

    const existingActive = sameAssessmentAttempts.find((a) => a.status === 'in_progress');
    if (existingActive) {
      return serveAttemptState(existingActive.id, caller);
    }

    const maxAttempts = assessment.config?.maxAttempts ?? 1;
    if (sameAssessmentAttempts.length >= maxAttempts) {
      throw new ExamError(
        409,
        `Maximum attempts (${maxAttempts}) reached for this assessment.`
      );
    }

    // Resolve candidate published questions & versions
    let candidateQuestions: Question[];
    if (assessment.selectionMode === 'fixed' && assessment.questionIds?.length > 0) {
      const fetched = await Promise.all(
        assessment.questionIds.map((qId) => firestore.getDoc(caller.idToken, `questions/${qId}`))
      );
      candidateQuestions = fetched.filter(
        (q): q is Record<string, unknown> => Boolean(q && q.status === 'published')
      ) as unknown as Question[];
    } else {
      const allPublished = (await firestore.runQuery(caller.idToken, {
        collectionId: 'questions',
        whereField: 'courseId',
        whereOp: 'EQUAL',
        whereValue: assessment.courseId,
        limitCount: 250,
      })) as unknown as Question[];
      const publishedOnly = allPublished.filter((q) => q.status === 'published');
      candidateQuestions = matchQuestionsForRulePool(publishedOnly, assessment.rulePool);
    }

    if (candidateQuestions.length === 0) {
      throw new ExamError(409, 'No published questions are available for this assessment.');
    }

    let orderedQuestions = [...candidateQuestions];
    if (assessment.config?.shuffleQuestions) {
      orderedQuestions = fisherYatesShuffle(orderedQuestions, randomInt);
    }
    orderedQuestions = orderedQuestions.slice(0, assessment.config.questionCount);

    const stationOrder: AttemptStationOrderEntry[] = [];
    for (const q of orderedQuestions) {
      const verNum = Number(q.publishedVersion ?? q.currentVersion ?? 1);
      // Pre-warm question version snapshot and confirm vault answerKey exists before starting!
      const [verDoc, keyDoc] = await Promise.all([
        loadQuestionVersion(q.id, verNum, caller.idToken),
        loadAnswerKey(q.id, verNum, caller),
      ]);
      if (!verDoc) {
        throw new ExamError(409, `Question ${q.id} v${verNum} snapshot is missing.`);
      }
      if (!keyDoc) {
        throw new ExamError(
          409,
          'Exam answer keys have not been synchronised to the marking vault yet. Please ask an administrator to open Assessment Manager or republish the test.'
        );
      }
      stationOrder.push({ questionId: q.id, version: verNum });
    }

    const attemptId = `att_${crypto.randomUUID().replace(/-/g, '').slice(0, 20)}`;
    const stations: AttemptStationState[] = stationOrder.map((entry, index) => ({
      index,
      questionId: entry.questionId,
      version: entry.version,
      servedAtMs: null,
      deadlineAtMs: null,
      graceDeadlineAtMs: null,
      submittedAtMs: null,
      timingStatus: 'pending',
      answers: {},
      idempotencyKeys: [],
    }));

    const attempt: StoredAttemptInternal = {
      id: attemptId,
      uid: caller.uid,
      courseId: assessment.courseId,
      assessmentId,
      assessmentTitle: assessment.title,
      cohortId: enrollment?.cohortId ?? null,
      attemptNumber: sameAssessmentAttempts.length + 1,
      status: 'in_progress',
      stationOrder,
      currentIndex: 0,
      secondsPerQuestion: assessment.config.secondsPerQuestion,
      graceMs: assessment.config.graceMs,
      allowBackNavigation: Boolean(assessment.config.allowBackNavigation),
      showExplanationAfterClose: Boolean(assessment.config.showExplanationAfterClose),
      assessmentCloseAtMs: closeAtMs && Number.isFinite(closeAtMs) ? closeAtMs : null,
      startedAtMs: currentMs,
      hardCloseAtMs: closeAtMs && Number.isFinite(closeAtMs) ? closeAtMs : null,
      finishedAtMs: null,
      stations,
      resultSummary: null,
      questionResults: null,
      createdAtMs: currentMs,
      updatedAtMs: currentMs,
      idempotencyResults: {},
    };

    ensureStationServed(attempt, 0, currentMs);
    await saveAttemptRecord(attempt);
    await mirrorAttemptToFirestore(caller.idToken, attempt, true);

    return buildServePayload(attempt, currentMs, caller.idToken);
  }

  async function serveAttemptState(attemptId: string, caller: ExamCaller): Promise<AttemptServePayload> {
    if (!safeId(attemptId)) throw new ExamError(400, 'Invalid attemptId.');

    return withAttemptLock(attemptId, async () => {
      const attempt = await readAttemptRecord(attemptId);
      if (!attempt) {
        throw new ExamError(404, 'Attempt not found.');
      }
      if (attempt.uid !== caller.uid && !isStaffRole(caller.role)) {
        throw new ExamError(403, 'You do not have access to this attempt.');
      }

      const currentMs = now();
      const swept = await sweepAttemptRecord(attempt, currentMs, caller);
      let servedNew = false;
      if (attempt.status === 'in_progress' && attempt.currentIndex < attempt.stations.length) {
        servedNew = ensureStationServed(attempt, attempt.currentIndex, currentMs);
      }

      if (swept || servedNew) {
        attempt.updatedAtMs = currentMs;
        await saveAttemptRecord(attempt);
        await mirrorAttemptToFirestore(caller.idToken, attempt, false);
      }

      return buildServePayload(attempt, currentMs, caller.idToken);
    });
  }

  async function submitAttemptAnswer(
    attemptId: string,
    caller: ExamCaller,
    req: SubmitAnswerRequest
  ): Promise<SubmitAnswerResult> {
    if (!safeId(attemptId)) throw new ExamError(400, 'Invalid attemptId.');

    return withAttemptLock(attemptId, async () => {
      const attempt = await readAttemptRecord(attemptId);
      if (!attempt) {
        throw new ExamError(404, 'Attempt not found.');
      }
      if (attempt.uid !== caller.uid) {
        throw new ExamError(403, 'Only the attempt owner can submit answers.');
      }

      const currentMs = now();

      // 1. Idempotency check BEFORE any clock sweep or station transition!
      //    Note: save_draft reuses/rotates keys; only cache terminal submissions & navigations cleanly
      const cachedIdem = attempt.idempotencyResults[req.idempotencyKey];
      if (cachedIdem && req.action !== 'save_draft') {
        const state = await buildServePayload(attempt, currentMs, caller.idToken);
        return {
          accepted: cachedIdem.accepted,
          timingStatus: cachedIdem.timingStatus,
          idempotentReplay: true,
          serverNowMs: currentMs,
          finished: cachedIdem.finished,
          state,
          ...(cachedIdem.message ? { message: cachedIdem.message } : {}),
        };
      }

      // 2. Run authoritative sweeper before accepting submission
      const swept = await sweepAttemptRecord(attempt, currentMs, caller);
      if (swept) {
        await saveAttemptRecord(attempt);
        await mirrorAttemptToFirestore(caller.idToken, attempt, false);
      }

      // 3. Reject if attempt already ended
      if (attempt.status !== 'in_progress') {
        const state = await buildServePayload(attempt, currentMs, caller.idToken);
        const msg = 'Attempt has already closed.';
        attempt.idempotencyResults[req.idempotencyKey] = {
          accepted: false,
          timingStatus: 'late_rejected',
          finished: true,
          message: msg,
        };
        await saveAttemptRecord(attempt);
        return {
          accepted: false,
          timingStatus: 'late_rejected',
          idempotentReplay: false,
          serverNowMs: currentMs,
          finished: true,
          state,
          message: msg,
        };
      }

      // 4. Validate active station index & back-navigation rules
      const st = attempt.stations[req.stationIndex];
      if (!st) {
        throw new ExamError(400, 'Invalid station index.');
      }
      if (!attempt.allowBackNavigation && req.stationIndex !== attempt.currentIndex) {
        const state = await buildServePayload(attempt, currentMs, caller.idToken);
        const msg = `Station ${req.stationIndex + 1} is no longer active.`;
        attempt.idempotencyResults[req.idempotencyKey] = {
          accepted: false,
          timingStatus: 'late_rejected',
          finished: false,
          message: msg,
        };
        await saveAttemptRecord(attempt);
        return {
          accepted: false,
          timingStatus: 'late_rejected',
          idempotentReplay: false,
          serverNowMs: currentMs,
          finished: false,
          state,
          message: msg,
        };
      }

      // Ensure station has authoritative timestamps
      ensureStationServed(attempt, req.stationIndex, currentMs);
      const deadlineAtMs = st.deadlineAtMs!;
      const graceDeadlineAtMs = st.graceDeadlineAtMs!;

      // 5. Server deadline & grace check (clientTimestampMs is explicitly ignored!)
      if (currentMs > graceDeadlineAtMs) {
        // Past server deadline + grace -> reject and advance/finalize as timed_out
        if (st.timingStatus === 'pending') {
          st.timingStatus = 'timed_out';
          st.submittedAtMs = deadlineAtMs;
        }
        attempt.currentIndex = Math.min(attempt.stations.length, req.stationIndex + 1);
        let finished = false;
        if (attempt.currentIndex >= attempt.stations.length) {
          await finalizeAndMarkAttempt(attempt, 'timed_out_submitted', currentMs, caller);
          finished = true;
        } else {
          ensureStationServed(attempt, attempt.currentIndex, currentMs);
        }
        const msg = 'Submission arrived after server deadline and grace period.';
        attempt.idempotencyResults[req.idempotencyKey] = {
          accepted: false,
          timingStatus: 'late_rejected',
          finished,
          message: msg,
        };
        attempt.updatedAtMs = currentMs;
        await saveAttemptRecord(attempt);
        await mirrorAttemptToFirestore(caller.idToken, attempt, false);
        const state = await buildServePayload(attempt, currentMs, caller.idToken);
        return {
          accepted: false,
          timingStatus: 'late_rejected',
          idempotentReplay: false,
          serverNowMs: currentMs,
          finished,
          state,
          message: msg,
        };
      }

      const timingStatus: TimingStatus = currentMs <= deadlineAtMs ? 'on_time' : 'grace';
      const sanitizedAnswers: Record<string, string> = {};
      for (const [k, v] of Object.entries(req.answers)) {
        sanitizedAnswers[k] = String(v ?? '').slice(0, 1000);
      }

      if (req.action === 'save_draft') {
        st.answers = sanitizedAnswers;
        st.lastIdempotencyKey = req.idempotencyKey;
        attempt.updatedAtMs = currentMs;
        await saveAttemptRecord(attempt);
        const state = await buildServePayload(attempt, currentMs, caller.idToken);
        return {
          accepted: true,
          timingStatus,
          idempotentReplay: false,
          serverNowMs: currentMs,
          finished: false,
          state,
        };
      }

      if (req.action === 'navigate') {
        if (!attempt.allowBackNavigation) {
          throw new ExamError(403, 'Back navigation is disabled for this spot test.');
        }
        const target = req.targetIndex ?? req.stationIndex;
        if (target < 0 || target >= attempt.stations.length) {
          throw new ExamError(400, 'Target station index out of range.');
        }
        st.answers = sanitizedAnswers;
        st.timingStatus = timingStatus;
        st.submittedAtMs = currentMs;
        attempt.currentIndex = target;
        ensureStationServed(attempt, target, currentMs);
        attempt.updatedAtMs = currentMs;
        await saveAttemptRecord(attempt);
        await mirrorAttemptToFirestore(caller.idToken, attempt, false);
        const state = await buildServePayload(attempt, currentMs, caller.idToken);
        return {
          accepted: true,
          timingStatus,
          idempotentReplay: false,
          serverNowMs: currentMs,
          finished: false,
          state,
        };
      }

      // action === 'submit_next'
      st.answers = sanitizedAnswers;
      st.timingStatus = timingStatus;
      st.submittedAtMs = currentMs;
      if (!st.idempotencyKeys.includes(req.idempotencyKey)) {
        st.idempotencyKeys.push(req.idempotencyKey);
      }
      st.lastIdempotencyKey = req.idempotencyKey;

      let finished = false;
      if (!attempt.allowBackNavigation) {
        attempt.currentIndex = req.stationIndex + 1;
        if (attempt.currentIndex >= attempt.stations.length) {
          await finalizeAndMarkAttempt(attempt, 'submitted', currentMs, caller);
          finished = true;
        } else {
          ensureStationServed(attempt, attempt.currentIndex, currentMs);
        }
      } else {
        if (req.stationIndex + 1 < attempt.stations.length) {
          attempt.currentIndex = req.stationIndex + 1;
          ensureStationServed(attempt, attempt.currentIndex, currentMs);
        } else {
          await finalizeAndMarkAttempt(attempt, 'submitted', currentMs, caller);
          finished = true;
        }
      }

      attempt.idempotencyResults[req.idempotencyKey] = {
        accepted: true,
        timingStatus,
        finished,
      };
      attempt.updatedAtMs = currentMs;
      await saveAttemptRecord(attempt);
      await mirrorAttemptToFirestore(caller.idToken, attempt, false);

      const state = await buildServePayload(attempt, currentMs, caller.idToken);
      return {
        accepted: true,
        timingStatus,
        idempotentReplay: false,
        serverNowMs: currentMs,
        finished,
        state,
      };
    });
  }

  async function finishAttempt(attemptId: string, caller: ExamCaller): Promise<AttemptResultsPayload> {
    if (!safeId(attemptId)) throw new ExamError(400, 'Invalid attemptId.');

    await withAttemptLock(attemptId, async () => {
      const attempt = await readAttemptRecord(attemptId);
      if (!attempt) {
        throw new ExamError(404, 'Attempt not found.');
      }
      if (attempt.uid !== caller.uid) {
        throw new ExamError(403, 'Only the attempt owner can finish this attempt.');
      }

      const currentMs = now();
      if (attempt.status === 'in_progress') {
        await sweepAttemptRecord(attempt, currentMs, caller);
      }
      if (attempt.status === 'in_progress') {
        // Any remaining pending stations on early finish count as submitted (if answered) or timed_out?
        // In back-nav mode answered stations are graded; unanswered pending stations score 0 cleanly.
        for (const st of attempt.stations) {
          if (st.timingStatus === 'pending') {
            st.timingStatus = Object.values(st.answers).some((v) => v.trim().length > 0)
              ? 'on_time'
              : 'timed_out';
            st.submittedAtMs = currentMs;
          }
        }
        await finalizeAndMarkAttempt(attempt, 'submitted', currentMs, caller);
        await saveAttemptRecord(attempt);
        await mirrorAttemptToFirestore(caller.idToken, attempt, false);
      }
    });

    return getAttemptResults(attemptId, caller);
  }

  async function getAttemptResults(
    attemptId: string,
    caller: ExamCaller
  ): Promise<AttemptResultsPayload> {
    if (!safeId(attemptId)) throw new ExamError(400, 'Invalid attemptId.');

    const attempt = await withAttemptLock(attemptId, async () => {
      const rec = await readAttemptRecord(attemptId);
      if (!rec) throw new ExamError(404, 'Attempt not found.');
      if (rec.uid !== caller.uid && !isStaffRole(caller.role)) {
        throw new ExamError(403, 'Access denied to this attempt result.');
      }
      const currentMs = now();
      if (rec.status === 'in_progress') {
        const changed = await sweepAttemptRecord(rec, currentMs, caller);
        if (changed) {
          await saveAttemptRecord(rec);
          await mirrorAttemptToFirestore(caller.idToken, rec, false);
        }
      }
      return rec;
    });

    if (attempt.status === 'in_progress' || !attempt.resultSummary || !attempt.questionResults) {
      throw new ExamError(409, 'Attempt is still in progress and has not been marked yet.');
    }

    const currentMs = now();
    const isStaff = isStaffRole(caller.role);

    // Check latest assessment closeAt/showExplanationAfterClose if accessible
    let showExplanation = attempt.showExplanationAfterClose;
    let closeMs = attempt.assessmentCloseAtMs ?? null;
    try {
      const liveAssessment = (await firestore.getDoc(
        caller.idToken,
        `assessments/${attempt.assessmentId}`
      )) as unknown as Assessment | null;
      if (liveAssessment) {
        showExplanation = Boolean(liveAssessment.config?.showExplanationAfterClose ?? showExplanation);
        const parsedClose = liveAssessment.closeAt ? Date.parse(liveAssessment.closeAt) : null;
        if (parsedClose !== null && Number.isFinite(parsedClose)) {
          closeMs = parsedClose;
        }
      }
    } catch {
      // Fall back to snapshot settings stored at attempt creation
    }

    const windowStillOpen = closeMs !== null && Number.isFinite(closeMs) && currentMs < closeMs;
    const explanationVisible = isStaff || (showExplanation && !windowStillOpen);
    const explanationHiddenReason = !explanationVisible
      ? !showExplanation
        ? 'Explanations are disabled for this assessment.'
        : `Accepted answers and explanations unlock after the assessment window closes (${new Date(closeMs!).toLocaleString()}).`
      : undefined;

    const signedImageUrls: Record<string, { thumb: string; display: string; zoom: string }> = {};
    for (const qr of attempt.questionResults) {
      for (const imgId of qr.imageIds ?? []) {
        if (!signedImageUrls[imgId]) {
          await ensureImageAvailable(imgId, caller.idToken);
          signedImageUrls[imgId] = {
            thumb: signImage(imgId, 'thumb', caller.uid),
            display: signImage(imgId, 'display', caller.uid),
            zoom: signImage(imgId, 'zoom', caller.uid),
          };
        }
      }
    }

    const filteredResults: AttemptQuestionResult[] = attempt.questionResults.map((qr) => ({
      ...qr,
      explanation: explanationVisible ? qr.explanation : undefined,
      partMarks: qr.partMarks.map((pm) => ({
        ...pm,
        acceptedTerms: explanationVisible ? pm.acceptedTerms : [],
      })),
    }));

    return {
      attemptId: attempt.id,
      assessmentId: attempt.assessmentId,
      courseId: attempt.courseId,
      assessmentTitle: attempt.assessmentTitle,
      attemptNumber: attempt.attemptNumber,
      status: attempt.status,
      startedAtMs: attempt.startedAtMs,
      finishedAtMs: attempt.finishedAtMs ?? attempt.updatedAtMs,
      explanationVisible,
      ...(explanationHiddenReason ? { explanationHiddenReason } : {}),
      summary: attempt.resultSummary,
      questionResults: filteredResults,
      signedImageUrls,
    };
  }

  async function sweepAllActiveAttempts(): Promise<number> {
    const dir = path.join(vaultDir, 'attempts');
    let files: string[];
    try {
      files = await fs.readdir(dir);
    } catch {
      return 0;
    }

    let sweptCount = 0;
    const currentMs = now();
    for (const f of files) {
      if (!f.endsWith('.json')) continue;
      const attemptId = f.replace(/\.json$/, '');
      if (!safeId(attemptId)) continue;
      try {
        const changed = await withAttemptLock(attemptId, async () => {
          const rec = await readAttemptRecord(attemptId);
          if (!rec || rec.status !== 'in_progress') return false;
          const didSweep = await sweepAttemptRecord(rec, currentMs);
          if (didSweep) {
            await saveAttemptRecord(rec);
          }
          return didSweep;
        });
        if (changed) sweptCount += 1;
      } catch (err) {
        console.warn(`Sweeper skipped attempt ${attemptId}:`, err instanceof Error ? err.message : err);
      }
    }
    return sweptCount;
  }

  async function listCourseAttemptsVault(courseId: string): Promise<StoredAttemptInternal[]> {
    if (!safeId(courseId)) return [];
    const dir = path.join(vaultDir, 'attempts');
    let files: string[];
    try {
      files = await fs.readdir(dir);
    } catch {
      return [];
    }

    const out: StoredAttemptInternal[] = [];
    for (const f of files) {
      if (!f.endsWith('.json')) continue;
      const attemptId = f.replace(/\.json$/, '');
      if (!safeId(attemptId)) continue;
      const rec = await readAttemptRecord(attemptId);
      if (rec && rec.courseId === courseId) {
        out.push(rec);
      }
    }
    out.sort((a, b) => b.startedAtMs - a.startedAtMs);
    return out;
  }

  async function saveSeededAttempt(
    attempt: StoredAttemptInternal,
    idToken?: string
  ): Promise<void> {
    await saveAttemptRecord(attempt);
    if (idToken && idToken !== 'test-token') {
      const existing = await firestore.getDoc(idToken, `attempts/${attempt.id}`);
      await mirrorAttemptToFirestore(idToken, attempt, !existing);
    }
  }

  async function mirrorRescoredSummaryToFirestore(
    staffIdToken: string,
    attempt: StoredAttemptInternal
  ): Promise<void> {
    if (!staffIdToken || staffIdToken === 'test-token' || !attempt.resultSummary) return;
    try {
      const existing = await firestore.getDoc(staffIdToken, `attempts/${attempt.id}`);
      if (!existing) return;
      await firestore.commitWrite(staffIdToken, {
        mode: 'update',
        docPath: `attempts/${attempt.id}`,
        data: {
          status: attempt.status,
          resultSummary: attempt.resultSummary,
        },
        serverTimestampFields: ['updatedAt'],
      });
    } catch (err) {
      console.warn(`Rescore Firestore sync warning for ${attempt.id}:`, err);
    }
  }

  async function rescoreQuestionAttempts(params: {
    caller: ExamCaller;
    courseId: string;
    questionId: string;
    version: number;
    partKey?: string;
    addAcceptedTerm?: string;
    typoTolerance?: 0 | 1 | 2;
  }): Promise<{
    affectedAttempts: number;
    changedAttempts: number;
    addedAcceptedTerm?: string;
    partKey?: string;
    affectedUids: string[];
  }> {
    const { caller, courseId, questionId, version, partKey, addAcceptedTerm, typoTolerance = 1 } = params;
    if (!isStaffRole(caller.role)) {
      throw new ExamError(403, 'Only faculty or reviewers can rescore attempts.');
    }
    if (!safeId(courseId) || !safeId(questionId)) {
      throw new ExamError(400, 'Invalid courseId or questionId.');
    }

    let addedTermClean: string | undefined;
    let resolvedPartKey = partKey;

    if (addAcceptedTerm && addAcceptedTerm.trim().length > 0) {
      addedTermClean = addAcceptedTerm.trim();
      const key = await loadAnswerKey(questionId, version, caller);
      if (!key) {
        throw new ExamError(404, `Answer key for ${questionId} v${version} not found.`);
      }

      const partKeys = Object.keys(key.parts ?? {});
      if (!resolvedPartKey || !key.parts[resolvedPartKey]) {
        resolvedPartKey = partKeys[0];
      }
      if (!resolvedPartKey || !key.parts[resolvedPartKey]) {
        throw new ExamError(400, 'Target answer key part not found for rescoring.');
      }

      const targetPart = key.parts[resolvedPartKey]!;
      const norm = normaliseAnswerText(addedTermClean);
      const alreadyExists = targetPart.accepted.some((a) => a.normalised === norm);
      const nowIso = new Date(now()).toISOString();

      if (!alreadyExists && norm.length > 0) {
        const entry: AcceptedAnswer = {
          text: addedTermClean,
          normalised: norm,
          typoTolerance,
          origin: 'admin',
          approvedBy: caller.uid,
          approvedAt: nowIso,
        };
        targetPart.accepted = [...targetPart.accepted, entry];
      }

      const nextKey: AnswerKey = {
        ...key,
        markingVersion: (key.markingVersion ?? 1) + 1,
        updatedAt: nowIso,
      };
      await saveAnswerKeyToVault(nextKey);

      if (caller.idToken && caller.idToken !== 'test-token') {
        await firestore.commitWrite(caller.idToken, {
          mode: 'update',
          docPath: `answerKeys/${questionId}_${version}`,
          data: {
            parts: nextKey.parts,
            markingVersion: nextKey.markingVersion,
          },
          serverTimestampFields: ['updatedAt'],
        });
      }
    }

    const attempts = await listCourseAttemptsVault(courseId);
    const matching = attempts.filter(
      (a) =>
        (a.status === 'submitted' || a.status === 'timed_out_submitted') &&
        a.stations.some((s) => s.questionId === questionId)
    );

    let changedAttempts = 0;
    const affectedUids = new Set<string>();

    for (const rawAttempt of matching) {
      await withAttemptLock(rawAttempt.id, async () => {
        const attempt = await readAttemptRecord(rawAttempt.id);
        if (!attempt) return;
        const prevScore = attempt.resultSummary?.score ?? 0;
        const targetStatus =
          attempt.status === 'timed_out_submitted' ? 'timed_out_submitted' : 'submitted';
        await finalizeAndMarkAttempt(attempt, targetStatus, attempt.finishedAtMs ?? now(), caller);
        await saveAttemptRecord(attempt);
        await mirrorRescoredSummaryToFirestore(caller.idToken, attempt);
        affectedUids.add(attempt.uid);
        if ((attempt.resultSummary?.score ?? 0) !== prevScore) {
          changedAttempts += 1;
        }
      });
    }

    return {
      affectedAttempts: matching.length,
      changedAttempts,
      ...(addedTermClean ? { addedAcceptedTerm: addedTermClean } : {}),
      ...(resolvedPartKey ? { partKey: resolvedPartKey } : {}),
      affectedUids: Array.from(affectedUids),
    };
  }

  async function verifyCourseAccess(caller: ExamCaller, courseId: string): Promise<void> {
    if (isStaffRole(caller.role)) return;
    const enrollment = (await firestore.getDoc(
      caller.idToken,
      `enrollments/${courseId}_${caller.uid}`
    )) as unknown as Enrollment | null;
    if (!enrollment || enrollment.status !== 'active') {
      throw new ExamError(403, 'Active course enrolment is required for revision mode.');
    }
  }

  async function serveRevisionSession(params: {
    caller: ExamCaller;
    courseId: string;
    questionIds: string[];
  }): Promise<RevisionSessionStation[]> {
    const { caller, courseId, questionIds } = params;
    if (!safeId(courseId)) throw new ExamError(400, 'Invalid courseId.');
    await verifyCourseAccess(caller, courseId);

    const uniqueIds = Array.from(new Set(questionIds.filter(safeId))).slice(0, 60);
    const stations: RevisionSessionStation[] = [];

    for (const qId of uniqueIds) {
      const qDoc = (await firestore.getDoc(caller.idToken, `questions/${qId}`)) as unknown as Question | null;
      if (!qDoc || qDoc.courseId !== courseId || qDoc.status !== 'published' || !qDoc.publishedVersion) {
        continue;
      }
      const ver = await loadQuestionVersion(qId, qDoc.publishedVersion, caller.idToken);
      if (!ver) continue;

      const signedUrls: Record<string, { thumb: string; display: string; zoom: string }> = {};
      for (const imgId of ver.imageIds ?? []) {
        await ensureImageAvailable(imgId, caller.idToken);
        signedUrls[imgId] = {
          thumb: signImage(imgId, 'thumb', caller.uid),
          display: signImage(imgId, 'display', caller.uid),
          zoom: signImage(imgId, 'zoom', caller.uid),
        };
      }

      stations.push({
        questionId: qId,
        version: qDoc.publishedVersion,
        nodeIds: qDoc.nodeIds ?? [],
        difficulty: qDoc.difficulty,
        stem: ver.stem,
        imageIds: ver.imageIds ?? [],
        signedUrls,
        annotations: ver.annotations ?? [],
        parts: ver.parts ?? [],
      });
    }

    return stations;
  }

  async function checkRevisionAnswer(params: {
    caller: ExamCaller;
    courseId: string;
    questionId: string;
    version?: number;
    answers: Record<string, string>;
  }): Promise<RevisionCheckResult> {
    const { caller, courseId, questionId, answers } = params;
    if (!safeId(courseId) || !safeId(questionId)) {
      throw new ExamError(400, 'Invalid courseId or questionId.');
    }
    await verifyCourseAccess(caller, courseId);

    const qDoc = (await firestore.getDoc(caller.idToken, `questions/${questionId}`)) as unknown as Question | null;
    if (!qDoc || qDoc.courseId !== courseId || qDoc.status !== 'published' || !qDoc.publishedVersion) {
      throw new ExamError(404, 'Published question not found for revision.');
    }

    const verNum = params.version ?? qDoc.publishedVersion;
    const [ver, key, courseMeta] = await Promise.all([
      loadQuestionVersion(questionId, verNum, caller.idToken),
      loadAnswerKey(questionId, verNum, caller),
      loadCourseMeta(courseId, caller.idToken),
    ]);

    if (!ver) {
      throw new ExamError(404, 'Question version snapshot unavailable.');
    }
    if (!key) {
      throw new ExamError(
        409,
        'Marking key is not synced yet. Ask a course administrator to open Assessments or sync keys.'
      );
    }

    const marked = markAttemptStations({
      confusableTerms: courseMeta?.confusableTerms ?? [],
      markedAtMs: now(),
      stations: [
        {
          index: 0,
          questionId,
          version: ver,
          answerKey: key,
          studentAnswers: answers,
          timingStatus: 'on_time',
        },
      ],
    });

    const result = marked.questionResults[0]!;
    return {
      questionId,
      version: verNum,
      marksAwarded: result.marksAwarded,
      maxMarks: result.maxMarks,
      partMarks: result.partMarks,
      explanation: ver.explanation ?? '',
    };
  }

  return {
    syncCourseVaultWithStaffToken,
    saveCourseMetaToVault,
    saveQuestionVersionToVault,
    saveAnswerKeyToVault,
    saveSeededAttempt,
    listCourseAttemptsVault,
    rescoreQuestionAttempts,
    serveRevisionSession,
    checkRevisionAnswer,
    createOrResumeAttempt,
    serveAttemptState,
    submitAttemptAnswer,
    finishAttempt,
    getAttemptResults,
    listUserAttempts,
    sweepAllActiveAttempts,
  };
}

export const examEngine = createExamEngine();

let sweeperHandle: NodeJS.Timeout | null = null;

export function startAttemptSweeper(intervalMs = 5000): void {
  if (sweeperHandle) return;
  sweeperHandle = setInterval(() => {
    void examEngine.sweepAllActiveAttempts();
  }, intervalMs);
  sweeperHandle.unref();
}
