import { readFileSync } from 'node:fs';
import {
  initializeTestEnvironment,
  assertFails,
  assertSucceeds,
  RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { doc, getDoc, setDoc, updateDoc, deleteDoc, collection, getDocs, serverTimestamp } from 'firebase/firestore';
import { describe, beforeAll, afterAll, beforeEach, it } from 'vitest';

const PROJECT_ID = 'loom-academia-rules-test';
const EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST;

const describeIfEmulator = EMULATOR_HOST ? describe : describe.skip;

describeIfEmulator('Firestore Security Rules — Dirty Dozen & Positive Matrix', () => {
  let testEnv: RulesTestEnvironment | undefined;

  beforeAll(async () => {
    const raw = (EMULATOR_HOST || '127.0.0.1:8080').trim();
    const lastColon = raw.lastIndexOf(':');
    const rawHost = lastColon > 0 ? raw.slice(0, lastColon) : raw;
    const portStr = lastColon > 0 ? raw.slice(lastColon + 1) : '8080';
    const host = rawHost === 'localhost' || rawHost === '::1' || rawHost === '[::1]' ? '127.0.0.1' : rawHost.replace(/^\[|\]$/g, '');
    testEnv = await initializeTestEnvironment({
      projectId: PROJECT_ID,
      firestore: {
        host,
        port: Number(portStr) || 8080,
        rules: readFileSync('firestore.rules', 'utf8'),
      },
    });
  }, 60_000);

  afterAll(async () => {
    if (testEnv) {
      await testEnv.cleanup();
    }
  });

  beforeEach(async () => {
    await testEnv!.clearFirestore();
    await testEnv!.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      const now = new Date();
      await setDoc(doc(db, 'users', 'admin1'), {
        uid: 'admin1',
        email: 'admin@example.com',
        displayName: 'Admin One',
        role: 'admin',
        status: 'active',
        consent: { policyVersion: '2026-01', acceptedAt: now },
        createdAt: now,
        updatedAt: now,
      });
      await setDoc(doc(db, 'users', 'rev1'), {
        uid: 'rev1',
        email: 'reviewer@example.com',
        displayName: 'Reviewer One',
        role: 'reviewer',
        status: 'active',
        consent: { policyVersion: '2026-01', acceptedAt: now },
        createdAt: now,
        updatedAt: now,
      });
      await setDoc(doc(db, 'users', 'student1'), {
        uid: 'student1',
        email: 'student1@example.com',
        displayName: 'Student One',
        role: 'student',
        status: 'active',
        consent: { policyVersion: '2026-01', acceptedAt: now },
        createdAt: now,
        updatedAt: now,
      });
      await setDoc(doc(db, 'users', 'student2'), {
        uid: 'student2',
        email: 'student2@example.com',
        displayName: 'Student Two',
        role: 'student',
        status: 'active',
        consent: { policyVersion: '2026-01', acceptedAt: now },
        createdAt: now,
        updatedAt: now,
      });
      await setDoc(doc(db, 'courses', 'anat101'), {
        name: 'Human Anatomy',
        description: 'Course 1',
        status: 'active',
        enrolmentMode: 'open',
        rightsConfirmed: true,
        formatDefaults: { questionCount: 30, secondsPerQuestion: 45 },
        confusableTerms: ['ileum', 'ilium'],
        createdBy: 'admin1',
        createdAt: now,
        updatedAt: now,
      });
      await setDoc(doc(db, 'enrollments', 'anat101_student1'), {
        courseId: 'anat101',
        uid: 'student1',
        status: 'active',
        grantedBy: 'admin1',
        createdAt: now,
      });
      await setDoc(doc(db, 'images', 'img1'), {
        courseId: 'anat101',
        originalPath: 'data/uploads/img1.png',
        variants: { thumb: '/api/images/img1/thumb', display: '/api/images/img1/display', zoom: '/api/images/img1/zoom' },
        width: 800,
        height: 600,
        bytes: 12000,
        mime: 'image/png',
        sha256: 'a'.repeat(64),
        rights: { ownerOrSource: 'Dept', licence: 'Internal', permissionStatus: 'granted' },
        refCount: 2,
        status: 'active',
        createdBy: 'admin1',
        createdAt: now,
        updatedAt: now,
      });
      await setDoc(doc(db, 'questions', 'qDraft'), {
        courseId: 'anat101',
        nodeIds: [],
        format: 'spot',
        currentVersion: 1,
        publishedVersion: null,
        status: 'draft',
        tags: [],
        createdBy: 'admin1',
        createdAt: now,
        updatedAt: now,
      });
      await setDoc(doc(db, 'questions', 'qPub'), {
        courseId: 'anat101',
        nodeIds: [],
        format: 'spot',
        currentVersion: 2,
        publishedVersion: 1,
        status: 'published',
        tags: [],
        createdBy: 'admin1',
        createdAt: now,
        updatedAt: now,
      });
      await setDoc(doc(db, 'questions', 'qPub', 'versions', '1'), {
        version: 1,
        imageIds: ['img1'],
        annotations: [],
        parts: [{ key: 'A', label: 'Part A', prompt: 'Identify X', marks: 1 }],
        explanation: 'Published explanation',
        changeNote: 'Initial',
        createdBy: 'admin1',
        createdAt: now,
      });
      await setDoc(doc(db, 'questions', 'qPub', 'versions', '2'), {
        version: 2,
        imageIds: ['img1'],
        annotations: [],
        parts: [{ key: 'A', label: 'Part A', prompt: 'Identify Y', marks: 1 }],
        explanation: 'Unpublished v2',
        changeNote: 'Draft v2',
        createdBy: 'admin1',
        createdAt: now,
      });
      await setDoc(doc(db, 'answerKeys', 'qPub_1'), {
        questionId: 'qPub',
        version: 1,
        courseId: 'anat101',
        parts: { A: { mode: 'single', accepted: [{ text: 'Humerus', normalised: 'humerus', typoTolerance: 0 }] } },
        markingVersion: 1,
        updatedAt: now,
      });
      await setDoc(doc(db, 'auditLogs', 'log1'), {
        actorUid: 'admin1',
        actorRole: 'admin',
        action: 'course.create',
        targetType: 'course',
        targetId: 'anat101',
        at: now,
      });
      await setDoc(doc(db, 'cohorts', 'cohort1'), {
        courseId: 'anat101',
        name: '2026 Cohort A',
        academicYear: '2026',
        status: 'active',
        createdBy: 'admin1',
        createdAt: now,
        updatedAt: now,
      });
      await setDoc(doc(db, 'assessments', 'assessDraft'), {
        courseId: 'anat101',
        title: 'Draft Spot Test',
        description: '',
        templateId: 'standard_anatomy_spot',
        status: 'draft',
        selectionMode: 'fixed',
        questionIds: ['qPub'],
        questionCount: 30,
        totalMarks: 60,
        cohortIds: [],
        config: { questionCount: 30, secondsPerQuestion: 45, partsPerQuestion: 2, marksPerPart: 1, graceMs: 1500, allowBackNavigation: false },
        createdBy: 'admin1',
        createdAt: now,
        updatedAt: now,
      });
      await setDoc(doc(db, 'assessments', 'assessPub'), {
        courseId: 'anat101',
        title: 'Published Spot Test',
        description: '',
        templateId: 'standard_anatomy_spot',
        status: 'published',
        selectionMode: 'fixed',
        questionIds: ['qPub'],
        questionCount: 1,
        totalMarks: 2,
        cohortIds: [],
        config: { questionCount: 1, secondsPerQuestion: 45, partsPerQuestion: 2, marksPerPart: 1, graceMs: 1500, allowBackNavigation: false },
        createdBy: 'admin1',
        createdAt: now,
        updatedAt: now,
      });
    });
  }, 30_000);

  it('1. Rejects self-admin signup by regular user', async () => {
    const db = testEnv.authenticatedContext('rogue1', { email: 'rogue@example.com', email_verified: true }).firestore();
    await assertFails(setDoc(doc(db, 'users', 'rogue1'), {
      uid: 'rogue1',
      email: 'rogue@example.com',
      displayName: 'Rogue',
      role: 'superadmin',
      status: 'active',
      consent: { policyVersion: '2026-01', acceptedAt: serverTimestamp() },
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    }));
  });

  it('2. Rejects student escalating own role to admin', async () => {
    const db = testEnv.authenticatedContext('student1', { email: 'student1@example.com', email_verified: true }).firestore();
    await assertFails(updateDoc(doc(db, 'users', 'student1'), {
      role: 'admin',
      updatedAt: serverTimestamp(),
    }));
  });

  it('3. Rejects unverified superadmin email spoof', async () => {
    const db = testEnv.authenticatedContext('spoof1', { email: 'obadohenry87@gmail.com', email_verified: false }).firestore();
    await assertFails(setDoc(doc(db, 'users', 'spoof1'), {
      uid: 'spoof1',
      email: 'obadohenry87@gmail.com',
      displayName: 'Spoof',
      role: 'superadmin',
      status: 'active',
      consent: { policyVersion: '2026-01', acceptedAt: serverTimestamp() },
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    }));
  });

  it('4. Rejects cross-student PII read and user list query', async () => {
    const db = testEnv.authenticatedContext('student1', { email: 'student1@example.com', email_verified: true }).firestore();
    await assertFails(getDoc(doc(db, 'users', 'student2')));
    await assertFails(getDocs(collection(db, 'users')));
  });

  it('5. Rejects ghost field injection on user profile update', async () => {
    const db = testEnv.authenticatedContext('student1', { email: 'student1@example.com', email_verified: true }).firestore();
    await assertFails(updateDoc(doc(db, 'users', 'student1'), {
      displayName: 'Student One Updated',
      isBypass: true,
      updatedAt: serverTimestamp(),
    }));
  });

  it('6. Rejects enrolled student reading draft question', async () => {
    const db = testEnv.authenticatedContext('student1', { email: 'student1@example.com', email_verified: true }).firestore();
    await assertFails(getDoc(doc(db, 'questions', 'qDraft')));
  });

  it('7. Rejects enrolled student reading answer key', async () => {
    const db = testEnv.authenticatedContext('student1', { email: 'student1@example.com', email_verified: true }).firestore();
    await assertFails(getDoc(doc(db, 'answerKeys', 'qPub_1')));
  });

  it('8. Rejects enrolled student reading unpublished version while allowing published version', async () => {
    const db = testEnv.authenticatedContext('student1', { email: 'student1@example.com', email_verified: true }).firestore();
    await assertSucceeds(getDoc(doc(db, 'questions', 'qPub')));
    await assertSucceeds(getDoc(doc(db, 'questions', 'qPub', 'versions', '1')));
    await assertFails(getDoc(doc(db, 'questions', 'qPub', 'versions', '2')));
  });

  it('9. Rejects reviewer publishing a question', async () => {
    const db = testEnv.authenticatedContext('rev1', { email: 'reviewer@example.com', email_verified: true }).firestore();
    await assertFails(updateDoc(doc(db, 'questions', 'qDraft'), {
      status: 'published',
      publishedVersion: 1,
      updatedAt: serverTimestamp(),
    }));
  });

  it('10. Rejects mutating or deleting immutable question version', async () => {
    const db = testEnv.authenticatedContext('admin1', { email: 'admin@example.com', email_verified: true }).firestore();
    await assertFails(updateDoc(doc(db, 'questions', 'qPub', 'versions', '1'), {
      explanation: 'Tampered',
    }));
    await assertFails(deleteDoc(doc(db, 'questions', 'qPub', 'versions', '1')));
  });

  it('11. Rejects deleting image with refCount > 0', async () => {
    const db = testEnv.authenticatedContext('admin1', { email: 'admin@example.com', email_verified: true }).firestore();
    await assertFails(deleteDoc(doc(db, 'images', 'img1')));
  });

  it('12. Rejects updating or deleting audit logs', async () => {
    const db = testEnv.authenticatedContext('admin1', { email: 'admin@example.com', email_verified: true }).firestore();
    await assertFails(updateDoc(doc(db, 'auditLogs', 'log1'), { action: 'tampered' }));
    await assertFails(deleteDoc(doc(db, 'auditLogs', 'log1')));
  });

  it('13. Rejects student reading or writing imports and importRules', async () => {
    const db = testEnv.authenticatedContext('student1', { email: 'student1@example.com', email_verified: true }).firestore();
    await assertFails(getDocs(collection(db, 'imports')));
    await assertFails(getDocs(collection(db, 'courses', 'anat101', 'importRules')));
  });

  it('14. Rejects creating a question directly in published status', async () => {
    const db = testEnv.authenticatedContext('admin1', { email: 'admin@example.com', email_verified: true }).firestore();
    await assertFails(setDoc(doc(db, 'questions', 'qAutoPub'), {
      courseId: 'anat101',
      nodeIds: [],
      format: 'spot',
      currentVersion: 1,
      publishedVersion: 1,
      status: 'published',
      tags: [],
      createdBy: 'admin1',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    }));
  });

  it('15. Enforces draft vs published isolation for assessments and admin-only cohort writes', async () => {
    const studentDb = testEnv.authenticatedContext('student1', { email: 'student1@example.com', email_verified: true }).firestore();
    await assertFails(getDoc(doc(studentDb, 'assessments', 'assessDraft')));
    await assertSucceeds(getDoc(doc(studentDb, 'assessments', 'assessPub')));
    await assertFails(deleteDoc(doc(studentDb, 'cohorts', 'cohort1')));

    const revDb = testEnv.authenticatedContext('rev1', { email: 'reviewer@example.com', email_verified: true }).firestore();
    await assertFails(updateDoc(doc(revDb, 'assessments', 'assessDraft'), {
      status: 'published',
      updatedAt: serverTimestamp(),
    }));
  });

  it('16. Isolates attempts per student owner, enforces immutability, and blocks un-enrolled access', async () => {
    const s1Db = testEnv.authenticatedContext('student1', { email: 'student1@example.com', email_verified: true }).firestore();
    const s2Db = testEnv.authenticatedContext('student2', { email: 'student2@example.com', email_verified: true }).firestore();

    await assertSucceeds(setDoc(doc(s1Db, 'attempts', 'att_s1_1'), {
      uid: 'student1',
      courseId: 'anat101',
      assessmentId: 'assessPub',
      assessmentTitle: 'Published Spot Test',
      attemptNumber: 1,
      status: 'in_progress',
      stationOrder: [{ questionId: 'qPub', version: 1 }],
      currentIndex: 0,
      secondsPerQuestion: 45,
      graceMs: 1500,
      allowBackNavigation: false,
      startedAtMs: 1700000000000,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    }));

    // Student 2 cannot read or spoof Student 1's attempt
    await assertFails(getDoc(doc(s2Db, 'attempts', 'att_s1_1')));
    await assertFails(setDoc(doc(s2Db, 'attempts', 'att_spoof'), {
      uid: 'student1',
      courseId: 'anat101',
      assessmentId: 'assessPub',
      assessmentTitle: 'Spoofed',
      attemptNumber: 1,
      status: 'in_progress',
      stationOrder: [{ questionId: 'qPub', version: 1 }],
      currentIndex: 0,
      secondsPerQuestion: 45,
      graceMs: 1500,
      allowBackNavigation: false,
      startedAtMs: 1700000000000,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    }));

    // Student 1 cannot tamper with startedAtMs or delete attempt
    await assertFails(updateDoc(doc(s1Db, 'attempts', 'att_s1_1'), {
      startedAtMs: 1800000000000,
      updatedAt: serverTimestamp(),
    }));
    await assertFails(deleteDoc(doc(s1Db, 'attempts', 'att_s1_1')));
  });

  it('17. Enforces bookmark & studyNote owner isolation and blocks cross-student reads', async () => {
    const s1Db = testEnv.authenticatedContext('student1', { email: 'student1@example.com', email_verified: true }).firestore();
    const s2Db = testEnv.authenticatedContext('student2', { email: 'student2@example.com', email_verified: true }).firestore();

    await assertSucceeds(setDoc(doc(s1Db, 'bookmarks', 'student1_qPub'), {
      uid: 'student1',
      courseId: 'anat101',
      questionId: 'qPub',
      stemPreview: 'Brachial plexus spot',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    }));
    await assertFails(getDoc(doc(s2Db, 'bookmarks', 'student1_qPub')));

    await assertSucceeds(setDoc(doc(s1Db, 'studyNotes', 'student1_qPub'), {
      uid: 'student1',
      courseId: 'anat101',
      questionId: 'qPub',
      text: 'Remember C5-T1 lateral and medial cords.',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    }));
    await assertFails(getDoc(doc(s2Db, 'studyNotes', 'student1_qPub')));
  });

  it('18. Allows enrolled student to file a dispute, blocks student resolution, and allows staff rescore update', async () => {
    const s1Db = testEnv.authenticatedContext('student1', { email: 'student1@example.com', email_verified: true }).firestore();
    const revDb = testEnv.authenticatedContext('rev1', { email: 'reviewer@example.com', email_verified: true }).firestore();

    await assertSucceeds(setDoc(doc(s1Db, 'disputes', 'disp_1'), {
      courseId: 'anat101',
      questionId: 'qPub',
      version: 1,
      kind: 'answer_dispute',
      reason: 'alternative_term',
      studentUid: 'student1',
      explanation: 'Median nerve synonym should be accepted here.',
      status: 'open',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    }));

    // Student cannot self-accept a dispute
    await assertFails(updateDoc(doc(s1Db, 'disputes', 'disp_1'), {
      status: 'accepted_rescore',
      updatedAt: serverTimestamp(),
    }));

    // Reviewer can resolve it
    await assertSucceeds(updateDoc(doc(revDb, 'disputes', 'disp_1'), {
      status: 'accepted_rescore',
      reviewerNote: 'Added synonym and rescored attempts.',
      resolvedBy: 'rev1',
      resolvedAtMs: 1700000010000,
      updatedAt: serverTimestamp(),
    }));

    // Student cannot read staff-only courseAnalytics
    await assertFails(getDoc(doc(s1Db, 'courseAnalytics', 'anat101')));
  });
});

