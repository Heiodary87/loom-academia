import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  increment,
  limit,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { apiFetch, auth } from './firebase';
import { db } from './firestoreDb';
import { handleFirestoreError, OperationType } from './firestoreErrors';
import { writeAuditLog } from './audit';
import {
  normaliseAnswerText,
  POLICY_VERSION,
  type AcceptedAnswer,
  type AnswerKey,
  type AnswerKeyPart,
  type Assessment,
  type AssessmentConfig,
  type AssessmentRulePool,
  type AssessmentSelectionMode,
  type AssessmentStatus,
  type AssessmentTemplateId,
  type AttemptRecord,
  type AttemptResultsPayload,
  type AttemptServePayload,
  type AuditLog,
  type Bookmark,
  type Cohort,
  type CohortStatus,
  type Course,
  type CourseAnalyticsSnapshot,
  type CreateDisputeInput,
  type Difficulty,
  type Dispute,
  type Enrollment,
  type EnrolmentMode,
  type FormatDefaults,
  type ImageAnnotation,
  type ImageAsset,
  type ImageRights,
  type ImportBatch,
  type ImportCostEstimate,
  type ImportItem,
  type ImportPartDraft,
  type ImportRule,
  type ImportSourceType,
  type PermissionStatus,
  type Question,
  type QuestionPart,
  type QuestionStatus,
  type QuestionVersion,
  type ResolveDisputeInput,
  type RevisionCheckResult,
  type RevisionSessionStation,
  type Role,
  type StudentProgressSummary,
  type StudyNote,
  type SubmitAnswerRequest,
  type SubmitAnswerResult,
  type TaxonomyNode,
  type UserProfile,
  type UserStatus,
} from '@shared/types';
import {
  canTransitionAssessmentStatus,
  validateAssessmentPublishReadiness,
} from '@shared/assessmentTemplates';
import { canApproveImportItem, validateExtractedImportItem } from '@shared/importValidation';
import { canTransitionQuestionStatus } from '@shared/stateMachine';

const SUPERADMIN_EMAIL = 'obadohenry87@gmail.com';

function newId(prefix: string): string {
  const rand = typeof crypto !== 'undefined' && crypto.randomUUID
    ? crypto.randomUUID().replace(/-/g, '').slice(0, 16)
    : `${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${rand}`;
}

async function getIdToken(): Promise<string> {
  const user = auth.currentUser;
  if (!user) throw new Error('Not authenticated');
  return user.getIdToken();
}

// --- Auth & User Profile ---

const bootstrapInFlight = new Map<string, Promise<UserProfile>>();

export async function bootstrapUserProfile(params: {
  uid: string;
  email: string;
  displayName: string;
  emailVerified: boolean;
  regNumber?: string;
  yearOfStudy?: string;
}): Promise<UserProfile> {
  const existingPromise = bootstrapInFlight.get(params.uid);
  if (existingPromise) {
    return existingPromise;
  }

  const run = (async (): Promise<UserProfile> => {
    const path = `users/${params.uid}`;
    const ref = doc(db, 'users', params.uid);
    const cleanEmail = params.email.trim().toLowerCase();
    const isBootstrapAdmin = params.emailVerified && cleanEmail === SUPERADMIN_EMAIL;

    try {
      const outcome = await runTransaction(db, async (tx) => {
        const snap = await tx.get(ref);
        if (!snap.exists()) {
          const role: Role = isBootstrapAdmin ? 'superadmin' : 'student';
          const payload: Record<string, unknown> = {
            uid: params.uid,
            email: cleanEmail,
            displayName: (params.displayName || cleanEmail.split('@')[0] || 'Scholar').slice(0, 120),
            role,
            status: 'active',
            consent: {
              policyVersion: POLICY_VERSION,
              acceptedAt: Timestamp.now(),
            },
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
            lastLoginAt: serverTimestamp(),
          };
          if (params.regNumber?.trim()) payload.regNumber = params.regNumber.trim().slice(0, 64);
          if (params.yearOfStudy?.trim()) payload.yearOfStudy = params.yearOfStudy.trim().slice(0, 32);

          tx.set(ref, payload);
          return null;
        }

        const existing = snap.data() as UserProfile;
        const updates: Record<string, unknown> = {
          lastLoginAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
        if (isBootstrapAdmin && existing.role !== 'superadmin') {
          updates.role = 'superadmin';
        }
        if (params.regNumber?.trim() && !existing.regNumber) {
          updates.regNumber = params.regNumber.trim().slice(0, 64);
        }
        if (params.yearOfStudy?.trim() && !existing.yearOfStudy) {
          updates.yearOfStudy = params.yearOfStudy.trim().slice(0, 32);
        }
        tx.update(ref, updates);
        return {
          ...existing,
          role: (updates.role as Role | undefined) ?? existing.role,
          regNumber: (updates.regNumber as string | undefined) ?? existing.regNumber,
          yearOfStudy: (updates.yearOfStudy as string | undefined) ?? existing.yearOfStudy,
        };
      });

      if (outcome) {
        return outcome;
      }
      const fresh = await getDoc(ref);
      return fresh.data() as UserProfile;
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, path);
    }
  })();

  bootstrapInFlight.set(params.uid, run);
  try {
    return await run;
  } finally {
    bootstrapInFlight.delete(params.uid);
  }
}

export async function updateOwnProfile(
  uid: string,
  updates: { displayName: string; regNumber?: string; yearOfStudy?: string }
): Promise<void> {
  const path = `users/${uid}`;
  try {
    const ref = doc(db, 'users', uid);
    const payload: Record<string, unknown> = {
      displayName: updates.displayName.trim().slice(0, 120),
      updatedAt: serverTimestamp(),
    };
    if (updates.regNumber?.trim()) payload.regNumber = updates.regNumber.trim().slice(0, 64);
    if (updates.yearOfStudy?.trim()) payload.yearOfStudy = updates.yearOfStudy.trim().slice(0, 32);
    await updateDoc(ref, payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function listUsers(max = 100): Promise<UserProfile[]> {
  try {
    const q = query(collection(db, 'users'), limit(max));
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as UserProfile);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'users');
  }
}

export async function updateUserRoleAndStatus(
  targetUid: string,
  updates: { role: Role; status: UserStatus },
  actor: UserProfile
): Promise<void> {
  const path = `users/${targetUid}`;
  try {
    const ref = doc(db, 'users', targetUid);
    const snap = await getDoc(ref);
    if (!snap.exists()) throw new Error('User not found');
    const prev = snap.data() as UserProfile;
    await updateDoc(ref, {
      role: updates.role,
      status: updates.status,
      updatedAt: serverTimestamp(),
    });
    await writeAuditLog({
      actorUid: actor.uid,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: 'user.update_role_status',
      targetType: 'user',
      targetId: targetUid,
      before: { role: prev.role, status: prev.status },
      after: { role: updates.role, status: updates.status },
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

// --- Courses & Enrollments ---

export async function listCourses(onlyActive = false): Promise<Course[]> {
  try {
    const q = onlyActive
      ? query(collection(db, 'courses'), where('status', '==', 'active'), limit(100))
      : query(collection(db, 'courses'), limit(100));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Course, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'courses');
  }
}

export async function createCourse(
  input: {
    name: string;
    code?: string;
    description: string;
    enrolmentMode: EnrolmentMode;
    enrolmentCode?: string;
    rightsConfirmed: boolean;
    confusableTerms: string[];
    formatDefaults: FormatDefaults;
  },
  actor: UserProfile
): Promise<string> {
  const courseId = newId('crs');
  const path = `courses/${courseId}`;
  try {
    const payload: Record<string, unknown> = {
      name: input.name.trim(),
      description: input.description.trim(),
      status: 'active',
      enrolmentMode: input.enrolmentMode,
      rightsConfirmed: input.rightsConfirmed,
      formatDefaults: input.formatDefaults,
      confusableTerms: input.confusableTerms,
      createdBy: actor.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (input.code?.trim()) payload.code = input.code.trim();

    await setDoc(doc(db, 'courses', courseId), payload);

    if (input.enrolmentMode === 'code' && input.enrolmentCode?.trim()) {
      await setDoc(doc(db, 'courseSecrets', courseId), {
        courseId,
        enrolmentCode: input.enrolmentCode.trim(),
        updatedAt: serverTimestamp(),
      });
    }

    await writeAuditLog({
      actorUid: actor.uid,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: 'course.create',
      targetType: 'course',
      targetId: courseId,
      after: { name: input.name, enrolmentMode: input.enrolmentMode },
    });

    return courseId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateCourse(
  courseId: string,
  updates: {
    name?: string;
    code?: string;
    description?: string;
    status?: 'active' | 'archived';
    enrolmentMode?: EnrolmentMode;
    enrolmentCode?: string;
    rightsConfirmed?: boolean;
    confusableTerms?: string[];
  },
  actor: UserProfile
): Promise<void> {
  const path = `courses/${courseId}`;
  try {
    const ref = doc(db, 'courses', courseId);
    const snap = await getDoc(ref);
    if (!snap.exists()) throw new Error('Course not found');
    const prev = snap.data() as Omit<Course, 'id'>;

    const nextDoc: Record<string, unknown> = {
      name: updates.name !== undefined ? updates.name.trim() : prev.name,
      description: updates.description !== undefined ? updates.description.trim() : prev.description,
      status: updates.status ?? prev.status,
      enrolmentMode: updates.enrolmentMode ?? prev.enrolmentMode,
      rightsConfirmed: updates.rightsConfirmed ?? prev.rightsConfirmed,
      formatDefaults: prev.formatDefaults,
      confusableTerms: updates.confusableTerms ?? prev.confusableTerms,
      createdBy: prev.createdBy,
      createdAt: prev.createdAt,
      updatedAt: serverTimestamp(),
    };
    const nextCode = updates.code !== undefined ? updates.code.trim() : prev.code;
    if (nextCode) nextDoc.code = nextCode;

    await updateDoc(ref, nextDoc);

    if ((updates.enrolmentMode ?? prev.enrolmentMode) === 'code' && updates.enrolmentCode?.trim()) {
      await setDoc(doc(db, 'courseSecrets', courseId), {
        courseId,
        enrolmentCode: updates.enrolmentCode.trim(),
        updatedAt: serverTimestamp(),
      });
    }

    await writeAuditLog({
      actorUid: actor.uid,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: 'course.update',
      targetType: 'course',
      targetId: courseId,
      before: { name: prev.name, status: prev.status, rightsConfirmed: prev.rightsConfirmed },
      after: {
        name: nextDoc.name,
        status: nextDoc.status,
        rightsConfirmed: nextDoc.rightsConfirmed,
      },
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function listMyEnrollments(uid: string): Promise<Enrollment[]> {
  try {
    const q = query(collection(db, 'enrollments'), where('uid', '==', uid), limit(100));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Enrollment, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'enrollments');
  }
}

export async function listAllEnrollments(): Promise<Enrollment[]> {
  try {
    const q = query(collection(db, 'enrollments'), limit(200));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Enrollment, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'enrollments');
  }
}

export async function adminEnrolUser(
  courseId: string,
  targetUid: string,
  status: 'active' | 'revoked',
  actor: UserProfile
): Promise<void> {
  const id = `${courseId}_${targetUid}`;
  try {
    const ref = doc(db, 'enrollments', id);
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        courseId,
        uid: targetUid,
        status,
        grantedBy: actor.uid,
        createdAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, { status, grantedBy: actor.uid });
    }
    await writeAuditLog({
      actorUid: actor.uid,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: status === 'active' ? 'enrollment.grant' : 'enrollment.revoke',
      targetType: 'enrollment',
      targetId: id,
      after: { courseId, uid: targetUid, status },
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `enrollments/${id}`);
  }
}

export async function selfEnrolInCourse(
  courseId: string,
  uid: string,
  providedCode?: string
): Promise<void> {
  const id = `${courseId}_${uid}`;
  try {
    const payload: Record<string, unknown> = {
      courseId,
      uid,
      status: 'active',
      grantedBy: uid,
      createdAt: serverTimestamp(),
    };
    if (providedCode?.trim()) {
      payload.providedCode = providedCode.trim();
    }
    await setDoc(doc(db, 'enrollments', id), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `enrollments/${id}`);
  }
}

// --- Materialized-Path Taxonomy Tree ---

export async function listTaxonomyNodes(courseId: string, onlyActive = false): Promise<TaxonomyNode[]> {
  const path = `courses/${courseId}/nodes`;
  try {
    const q = onlyActive
      ? query(collection(db, 'courses', courseId, 'nodes'), where('status', '==', 'active'), orderBy('order', 'asc'), limit(500))
      : query(collection(db, 'courses', courseId, 'nodes'), orderBy('order', 'asc'), limit(500));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<TaxonomyNode, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function createTaxonomyNode(
  courseId: string,
  input: { name: string; parentId: string | null; label?: string },
  allNodes: TaxonomyNode[],
  actor: UserProfile
): Promise<string> {
  const nodeId = newId('node');
  const pathStr = `courses/${courseId}/nodes/${nodeId}`;
  try {
    const parent = input.parentId ? allNodes.find((n) => n.id === input.parentId) : null;
    const depth = parent ? parent.depth + 1 : 0;
    const matPath = parent ? [...parent.path, parent.id] : [];
    const siblings = allNodes.filter((n) => n.parentId === input.parentId);
    const maxOrder = siblings.reduce((m, s) => Math.max(m, s.order), -1);

    const payload: Record<string, unknown> = {
      name: input.name.trim(),
      parentId: input.parentId,
      path: matPath,
      depth,
      order: maxOrder + 1,
      status: 'active',
      questionCount: 0,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (input.label?.trim()) payload.label = input.label.trim();

    await setDoc(doc(db, 'courses', courseId, 'nodes', nodeId), payload);
    await writeAuditLog({
      actorUid: actor.uid,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: 'taxonomy.create_node',
      targetType: 'node',
      targetId: `${courseId}/${nodeId}`,
      after: { name: input.name, parentId: input.parentId, depth },
    });
    return nodeId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, pathStr);
  }
}

export async function updateTaxonomyNode(
  courseId: string,
  nodeId: string,
  updates: { name?: string; label?: string; status?: 'active' | 'archived' },
  actor: UserProfile
): Promise<void> {
  const pathStr = `courses/${courseId}/nodes/${nodeId}`;
  try {
    const ref = doc(db, 'courses', courseId, 'nodes', nodeId);
    const snap = await getDoc(ref);
    if (!snap.exists()) throw new Error('Node not found');
    const prev = snap.data() as Omit<TaxonomyNode, 'id'>;
    const nextDoc: Record<string, unknown> = {
      ...prev,
      name: updates.name !== undefined ? updates.name.trim() : prev.name,
      status: updates.status ?? prev.status,
      updatedAt: serverTimestamp(),
    };
    if (updates.label !== undefined) {
      if (updates.label.trim()) nextDoc.label = updates.label.trim();
      else delete nextDoc.label;
    }
    await updateDoc(ref, nextDoc);
    await writeAuditLog({
      actorUid: actor.uid,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: 'taxonomy.update_node',
      targetType: 'node',
      targetId: `${courseId}/${nodeId}`,
      before: { name: prev.name, status: prev.status },
      after: { name: nextDoc.name, status: nextDoc.status },
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, pathStr);
  }
}

export async function reorderTaxonomySiblings(
  courseId: string,
  orderedSiblingIds: string[],
  actor: UserProfile
): Promise<void> {
  try {
    const batch = writeBatch(db);
    orderedSiblingIds.forEach((id, idx) => {
      batch.update(doc(db, 'courses', courseId, 'nodes', id), {
        order: idx,
        updatedAt: serverTimestamp(),
      });
    });
    await batch.commit();
    await writeAuditLog({
      actorUid: actor.uid,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: 'taxonomy.reorder',
      targetType: 'course',
      targetId: courseId,
      after: { orderedSiblingIds },
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `courses/${courseId}/nodes`);
  }
}

export async function moveTaxonomyNode(
  courseId: string,
  nodeId: string,
  newParentId: string | null,
  allNodes: TaxonomyNode[],
  actor: UserProfile
): Promise<void> {
  const target = allNodes.find((n) => n.id === nodeId);
  if (!target) throw new Error('Node not found');
  if (newParentId === nodeId) throw new Error('Cannot move a topic under itself.');

  const newParent = newParentId ? allNodes.find((n) => n.id === newParentId) : null;
  if (newParent && newParent.path.includes(nodeId)) {
    throw new Error('Cannot move a topic into one of its descendants.');
  }

  const newPath = newParent ? [...newParent.path, newParent.id] : [];
  const newDepth = newPath.length;
  const siblings = allNodes.filter((n) => n.parentId === newParentId && n.id !== nodeId);
  const newOrder = siblings.reduce((m, s) => Math.max(m, s.order), -1) + 1;

  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'courses', courseId, 'nodes', nodeId), {
      parentId: newParentId,
      path: newPath,
      depth: newDepth,
      order: newOrder,
      updatedAt: serverTimestamp(),
    });

    // Update all descendants' materialized paths and depths
    const descendants = allNodes.filter((n) => n.path.includes(nodeId));
    for (const desc of descendants) {
      const idx = desc.path.indexOf(nodeId);
      const tail = desc.path.slice(idx);
      const updatedPath = [...newPath, ...tail];
      batch.update(doc(db, 'courses', courseId, 'nodes', desc.id), {
        path: updatedPath,
        depth: updatedPath.length,
        updatedAt: serverTimestamp(),
      });
    }

    await batch.commit();
    await writeAuditLog({
      actorUid: actor.uid,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: 'taxonomy.move_node',
      targetType: 'node',
      targetId: `${courseId}/${nodeId}`,
      before: { parentId: target.parentId, depth: target.depth },
      after: { parentId: newParentId, depth: newDepth },
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `courses/${courseId}/nodes/${nodeId}`);
  }
}

export async function deleteEmptyTaxonomyNode(
  courseId: string,
  nodeId: string,
  allNodes: TaxonomyNode[],
  actor: UserProfile
): Promise<void> {
  const hasChildren = allNodes.some((n) => n.parentId === nodeId);
  if (hasChildren) throw new Error('Remove or move child topics before deleting this topic.');
  const node = allNodes.find((n) => n.id === nodeId);
  if (!node) throw new Error('Topic not found.');
  if (node.questionCount > 0) throw new Error('Cannot delete a topic that still has questions.');

  try {
    await deleteDoc(doc(db, 'courses', courseId, 'nodes', nodeId));
    await writeAuditLog({
      actorUid: actor.uid,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: 'taxonomy.delete_node',
      targetType: 'node',
      targetId: `${courseId}/${nodeId}`,
      before: { name: node.name },
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `courses/${courseId}/nodes/${nodeId}`);
  }
}

// --- Image Repository ---

export async function uploadCourseImage(params: {
  courseId: string;
  file: File;
  rights: ImageRights;
  actor: UserProfile;
}): Promise<ImageAsset> {
  const token = await getIdToken();
  const buffer = await params.file.arrayBuffer();

  const res = await apiFetch('/api/images/upload', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': params.file.type || 'application/octet-stream',
      'x-course-id': params.courseId,
    },
    body: buffer,
  });

  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error || `Upload failed (${res.status})`);
  }

  const processed = (await res.json()) as {
    imageId: string;
    originalPath: string;
    variants: { thumb: string; display: string; zoom: string };
    width: number;
    height: number;
    bytes: number;
    mime: string;
    sha256: string;
    phash: string;
  };

  const pathStr = `images/${processed.imageId}`;
  try {
    const docPayload = {
      courseId: params.courseId,
      originalPath: processed.originalPath,
      variants: processed.variants,
      width: processed.width,
      height: processed.height,
      bytes: processed.bytes,
      mime: processed.mime,
      sha256: processed.sha256,
      phash: processed.phash,
      source: { type: 'manual' as const },
      rights: {
        ownerOrSource: params.rights.ownerOrSource.trim(),
        licence: params.rights.licence.trim(),
        permissionStatus: params.rights.permissionStatus,
        ...(params.rights.attribution?.trim() ? { attribution: params.rights.attribution.trim() } : {}),
        ...(params.rights.notes?.trim() ? { notes: params.rights.notes.trim() } : {}),
      },
      refCount: 0,
      status: 'active' as const,
      createdBy: params.actor.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    await setDoc(doc(db, 'images', processed.imageId), docPayload);
    await writeAuditLog({
      actorUid: params.actor.uid,
      actorEmail: params.actor.email,
      actorRole: params.actor.role,
      action: 'image.upload',
      targetType: 'image',
      targetId: processed.imageId,
      after: { courseId: params.courseId, sha256: processed.sha256, width: processed.width, height: processed.height },
    });

    const snap = await getDoc(doc(db, 'images', processed.imageId));
    return { id: snap.id, ...(snap.data() as Omit<ImageAsset, 'id'>) };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, pathStr);
  }
}

export async function listCourseImages(courseId: string): Promise<ImageAsset[]> {
  try {
    const q = query(
      collection(db, 'images'),
      where('courseId', '==', courseId),
      where('status', '==', 'active'),
      orderBy('createdAt', 'desc'),
      limit(200)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ImageAsset, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'images');
  }
}

export async function signImageUrls(
  imageIds: string[]
): Promise<Record<string, { thumb: string; display: string; zoom: string }>> {
  const unique = Array.from(new Set(imageIds.filter(Boolean)));
  if (unique.length === 0) return {};
  const token = await getIdToken();
  const merged: Record<string, { thumb: string; display: string; zoom: string }> = {};

  for (let i = 0; i < unique.length; i += 30) {
    const chunk = unique.slice(i, i + 30);
    try {
      const res = await apiFetch('/api/images/sign', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ imageIds: chunk }),
      });
      if (!res.ok) continue;
      const data = (await res.json()) as {
        urls?: Record<string, { thumb: string; display: string; zoom: string }>;
      };
      if (data.urls) {
        Object.assign(merged, data.urls);
      }
    } catch {
      // Keep URLs from other batches even if a single chunk fails
    }
  }

  return merged;
}

export async function updateImageRights(
  imageId: string,
  rights: ImageRights,
  actor: UserProfile
): Promise<void> {
  const pathStr = `images/${imageId}`;
  try {
    const ref = doc(db, 'images', imageId);
    const snap = await getDoc(ref);
    if (!snap.exists()) throw new Error('Image not found');
    const prev = snap.data() as Omit<ImageAsset, 'id'>;
    const cleanRights: Record<string, unknown> = {
      ownerOrSource: rights.ownerOrSource.trim(),
      licence: rights.licence.trim(),
      permissionStatus: rights.permissionStatus,
    };
    if (rights.attribution?.trim()) cleanRights.attribution = rights.attribution.trim();
    if (rights.notes?.trim()) cleanRights.notes = rights.notes.trim();

    await updateDoc(ref, {
      rights: cleanRights,
      updatedAt: serverTimestamp(),
    });
    await writeAuditLog({
      actorUid: actor.uid,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: 'image.update_rights',
      targetType: 'image',
      targetId: imageId,
      before: { permissionStatus: prev.rights.permissionStatus },
      after: { permissionStatus: rights.permissionStatus },
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, pathStr);
  }
}

export async function deleteImageSafely(imageId: string, actor: UserProfile): Promise<void> {
  const pathStr = `images/${imageId}`;
  try {
    const ref = doc(db, 'images', imageId);
    const snap = await getDoc(ref);
    if (!snap.exists()) throw new Error('Image not found');
    const img = snap.data() as Omit<ImageAsset, 'id'>;
    if (img.refCount > 0) {
      throw new Error(`Image is referenced by ${img.refCount} question(s) and cannot be deleted.`);
    }

    await deleteDoc(ref);
    const token = await getIdToken();
    await apiFetch(`/api/images/${encodeURIComponent(imageId)}/files`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    });

    await writeAuditLog({
      actorUid: actor.uid,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: 'image.delete',
      targetType: 'image',
      targetId: imageId,
      before: { sha256: img.sha256, courseId: img.courseId },
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, pathStr);
  }
}

// --- Question Bank & Immutable Versioning ---

export async function listCourseQuestions(courseId: string): Promise<Question[]> {
  try {
    const q = query(
      collection(db, 'questions'),
      where('courseId', '==', courseId),
      orderBy('updatedAt', 'desc'),
      limit(200)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Question, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'questions');
  }
}

export async function listPublishedQuestionsForCourse(courseId: string): Promise<Question[]> {
  try {
    const q = query(
      collection(db, 'questions'),
      where('courseId', '==', courseId),
      where('status', '==', 'published'),
      limit(200)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Question, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'questions');
  }
}

export async function getQuestionDetailsForStaff(questionId: string): Promise<{
  question: Question;
  versions: QuestionVersion[];
  answerKeys: Record<number, AnswerKey>;
}> {
  try {
    const qSnap = await getDoc(doc(db, 'questions', questionId));
    if (!qSnap.exists()) throw new Error('Question not found');
    const question: Question = { id: qSnap.id, ...(qSnap.data() as Omit<Question, 'id'>) };

    const vSnap = await getDocs(
      query(collection(db, 'questions', questionId, 'versions'), orderBy('version', 'desc'), limit(50))
    );
    const versions = vSnap.docs.map((d) => d.data() as QuestionVersion);

    const answerKeys: Record<number, AnswerKey> = {};
    for (const v of versions) {
      const kSnap = await getDoc(doc(db, 'answerKeys', `${questionId}_${v.version}`));
      if (kSnap.exists()) {
        answerKeys[v.version] = kSnap.data() as AnswerKey;
      }
    }

    return { question, versions, answerKeys };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `questions/${questionId}`);
  }
}

export async function getPublishedVersionForStudent(
  questionId: string,
  publishedVersion: number
): Promise<QuestionVersion | null> {
  const pathStr = `questions/${questionId}/versions/${publishedVersion}`;
  try {
    const snap = await getDoc(doc(db, 'questions', questionId, 'versions', String(publishedVersion)));
    return snap.exists() ? (snap.data() as QuestionVersion) : null;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, pathStr);
  }
}

export interface QuestionDraftPayload {
  courseId: string;
  nodeIds: string[];
  difficulty?: Difficulty;
  tags: string[];
  stem: string;
  imageIds: string[];
  annotations: ImageAnnotation[];
  parts: QuestionPart[];
  answersByPart: Record<
    string,
    {
      mode: 'single' | 'any_of' | 'all_of';
      requiredCount?: number;
      acceptedTexts: { text: string; typoTolerance: 0 | 1 | 2 }[];
    }
  >;
  explanation: string;
  changeNote: string;
}

function buildAnswerKeyParts(
  answersByPart: QuestionDraftPayload['answersByPart'],
  actorUid: string
): Record<string, AnswerKeyPart> {
  const nowIso = new Date().toISOString();
  const out: Record<string, AnswerKeyPart> = {};
  for (const [partKey, cfg] of Object.entries(answersByPart)) {
    const accepted: AcceptedAnswer[] = cfg.acceptedTexts
      .filter((a) => a.text.trim().length > 0)
      .map((a) => ({
        text: a.text.trim(),
        normalised: normaliseAnswerText(a.text),
        typoTolerance: a.typoTolerance,
        origin: 'admin',
        approvedBy: actorUid,
        approvedAt: nowIso,
      }));
    if (accepted.length === 0) {
      throw new Error(`Part ${partKey} requires at least one accepted answer.`);
    }
    out[partKey] = {
      mode: cfg.mode,
      ...(cfg.mode === 'all_of' && cfg.requiredCount ? { requiredCount: cfg.requiredCount } : {}),
      accepted,
    };
  }
  return out;
}

export async function createManualQuestion(
  input: QuestionDraftPayload,
  actor: UserProfile
): Promise<string> {
  const questionId = newId('q');
  const keyParts = buildAnswerKeyParts(input.answersByPart, actor.uid);

  try {
    const batch = writeBatch(db);
    const questionDoc: Record<string, unknown> = {
      courseId: input.courseId,
      nodeIds: input.nodeIds,
      format: 'spot',
      currentVersion: 1,
      publishedVersion: null,
      status: 'draft' as QuestionStatus,
      tags: input.tags,
      stemPreview: input.stem.trim().slice(0, 280),
      createdBy: actor.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (input.difficulty) questionDoc.difficulty = input.difficulty;

    batch.set(doc(db, 'questions', questionId), questionDoc);

    batch.set(doc(db, 'questions', questionId, 'versions', '1'), {
      version: 1,
      stem: input.stem.trim(),
      imageIds: input.imageIds,
      annotations: input.annotations,
      parts: input.parts,
      explanation: input.explanation.trim(),
      changeNote: input.changeNote.trim() || 'Initial manual creation',
      createdBy: actor.uid,
      createdAt: serverTimestamp(),
    });

    batch.set(doc(db, 'answerKeys', `${questionId}_1`), {
      questionId,
      version: 1,
      courseId: input.courseId,
      parts: keyParts,
      markingVersion: 1,
      updatedAt: serverTimestamp(),
    });

    for (const imgId of input.imageIds) {
      batch.update(doc(db, 'images', imgId), {
        refCount: increment(1),
        updatedAt: serverTimestamp(),
      });
    }

    for (const nId of input.nodeIds) {
      batch.update(doc(db, 'courses', input.courseId, 'nodes', nId), {
        questionCount: increment(1),
        updatedAt: serverTimestamp(),
      });
    }

    await batch.commit();
    await writeAuditLog({
      actorUid: actor.uid,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: 'question.create',
      targetType: 'question',
      targetId: questionId,
      after: { courseId: input.courseId, version: 1, status: 'draft' },
    });
    void syncAnswerKeysToServer(input.courseId, [questionId]).catch(() => undefined);
    return questionId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `questions/${questionId}`);
  }
}

export async function createNewQuestionVersion(
  questionId: string,
  input: QuestionDraftPayload,
  actor: UserProfile
): Promise<number> {
  const pathStr = `questions/${questionId}`;
  try {
    const qSnap = await getDoc(doc(db, 'questions', questionId));
    if (!qSnap.exists()) throw new Error('Question not found');
    const prevQ = qSnap.data() as Omit<Question, 'id'>;
    const prevVerSnap = await getDoc(
      doc(db, 'questions', questionId, 'versions', String(prevQ.currentVersion))
    );
    const prevImageIds = prevVerSnap.exists()
      ? ((prevVerSnap.data() as QuestionVersion).imageIds ?? [])
      : [];

    const nextVersion = prevQ.currentVersion + 1;
    const keyParts = buildAnswerKeyParts(input.answersByPart, actor.uid);

    const batch = writeBatch(db);
    batch.set(doc(db, 'questions', questionId, 'versions', String(nextVersion)), {
      version: nextVersion,
      stem: input.stem.trim(),
      imageIds: input.imageIds,
      annotations: input.annotations,
      parts: input.parts,
      explanation: input.explanation.trim(),
      changeNote: input.changeNote.trim() || `Version ${nextVersion} update`,
      createdBy: actor.uid,
      createdAt: serverTimestamp(),
    });

    batch.set(doc(db, 'answerKeys', `${questionId}_${nextVersion}`), {
      questionId,
      version: nextVersion,
      courseId: prevQ.courseId,
      parts: keyParts,
      markingVersion: nextVersion,
      updatedAt: serverTimestamp(),
    });

    const nextQUpdate: Record<string, unknown> = {
      currentVersion: nextVersion,
      nodeIds: input.nodeIds,
      tags: input.tags,
      stemPreview: input.stem.trim().slice(0, 280),
      updatedAt: serverTimestamp(),
    };
    if (input.difficulty) nextQUpdate.difficulty = input.difficulty;
    batch.update(doc(db, 'questions', questionId), nextQUpdate);

    // Update image refCount deltas
    const addedImages = input.imageIds.filter((id) => !prevImageIds.includes(id));
    const removedImages = prevImageIds.filter((id) => !input.imageIds.includes(id));
    for (const imgId of addedImages) {
      batch.update(doc(db, 'images', imgId), {
        refCount: increment(1),
        updatedAt: serverTimestamp(),
      });
    }
    for (const imgId of removedImages) {
      batch.update(doc(db, 'images', imgId), {
        refCount: increment(-1),
        updatedAt: serverTimestamp(),
      });
    }

    await batch.commit();
    await writeAuditLog({
      actorUid: actor.uid,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: 'question.create_version',
      targetType: 'question',
      targetId: questionId,
      before: { currentVersion: prevQ.currentVersion },
      after: { currentVersion: nextVersion, changeNote: input.changeNote },
    });
    void syncAnswerKeysToServer(prevQ.courseId, [questionId]).catch(() => undefined);
    return nextVersion;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, pathStr);
  }
}

export async function transitionQuestionStatus(
  questionId: string,
  nextStatus: QuestionStatus,
  actor: UserProfile,
  courseRightsConfirmed: boolean
): Promise<void> {
  const pathStr = `questions/${questionId}`;
  try {
    const ref = doc(db, 'questions', questionId);
    const snap = await getDoc(ref);
    if (!snap.exists()) throw new Error('Question not found');
    const q = snap.data() as Omit<Question, 'id'>;

    const verSnap = await getDoc(doc(db, 'questions', questionId, 'versions', String(q.currentVersion)));
    const verData = verSnap.exists() ? (verSnap.data() as QuestionVersion) : null;

    const check = canTransitionQuestionStatus(q.status, nextStatus, actor.role, {
      courseRightsConfirmed,
      hasImages: (verData?.imageIds?.length ?? 0) > 0,
    });

    if (!check.allowed) {
      throw new Error(check.reason ?? 'Transition not allowed.');
    }

    const publishedVersion = nextStatus === 'published' ? q.currentVersion : q.publishedVersion;
    await updateDoc(ref, {
      status: nextStatus,
      publishedVersion,
      updatedAt: serverTimestamp(),
    });

    await writeAuditLog({
      actorUid: actor.uid,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: 'question.transition',
      targetType: 'question',
      targetId: questionId,
      before: { status: q.status, publishedVersion: q.publishedVersion },
      after: { status: nextStatus, publishedVersion },
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, pathStr);
  }
}

export async function listAuditLogs(max = 100): Promise<AuditLog[]> {
  try {
    const q = query(collection(db, 'auditLogs'), orderBy('at', 'desc'), limit(max));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<AuditLog, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'auditLogs');
  }
}

// --- Phase 3: Document Ingestion, Verification Workspace & Import Rules ---

export interface SignedImportUploadInfo {
  importId: string;
  sourceType: ImportSourceType;
  uploadUrl: string;
  companionUploadUrl: string | null;
  maxBytes: number;
  geminiConfigured: boolean;
  initialCostEstimate: ImportCostEstimate;
}

export async function signImportUpload(params: {
  courseId: string;
  filename: string;
  bytes: number;
  companionFilename?: string;
  companionBytes?: number;
}): Promise<SignedImportUploadInfo> {
  const token = await getIdToken();
  const res = await apiFetch('/api/imports/sign-upload', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(params),
  });
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error || `Failed to obtain signed upload URL (${res.status})`);
  }
  return (await res.json()) as SignedImportUploadInfo;
}

export async function uploadImportFileToSignedUrl(
  uploadUrl: string,
  file: File
): Promise<{
  importId: string;
  kind: 'primary' | 'companion';
  bytes: number;
  sha256: string;
  sourceType: ImportSourceType;
  detectedMime: string;
  estimatedUnits: number;
  costEstimate: ImportCostEstimate;
}> {
  const token = await getIdToken();
  const buffer = await file.arrayBuffer();
  const res = await apiFetch(uploadUrl, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': file.type || 'application/octet-stream',
    },
    body: buffer,
  });
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error || `Document upload failed (${res.status})`);
  }
  return (await res.json()) as {
    importId: string;
    kind: 'primary' | 'companion';
    bytes: number;
    sha256: string;
    sourceType: ImportSourceType;
    detectedMime: string;
    estimatedUnits: number;
    costEstimate: ImportCostEstimate;
  };
}

export async function startImportJob(importId: string): Promise<ImportBatch> {
  const token = await getIdToken();
  const res = await apiFetch(`/api/imports/${encodeURIComponent(importId)}/start`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error || `Failed to start ingestion job (${res.status})`);
  }
  const data = (await res.json()) as { batch: ImportBatch };
  return data.batch;
}

export async function retryImportJob(importId: string): Promise<ImportBatch> {
  const token = await getIdToken();
  const res = await apiFetch(`/api/imports/${encodeURIComponent(importId)}/retry`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error || `Failed to retry ingestion job (${res.status})`);
  }
  const data = (await res.json()) as { batch: ImportBatch };
  return data.batch;
}

export async function fetchImportState(importId: string): Promise<{ batch: ImportBatch | null }> {
  const token = await getIdToken();
  const res = await apiFetch(`/api/imports/${encodeURIComponent(importId)}/state`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) return { batch: null };
  return (await res.json()) as { batch: ImportBatch | null };
}

function toTimestampMs(val: unknown): number {
  if (!val) return 0;
  if (typeof val === 'string') return Date.parse(val) || 0;
  if (typeof val === 'object' && 'toMillis' in val && typeof (val as { toMillis: () => number }).toMillis === 'function') {
    return (val as { toMillis: () => number }).toMillis();
  }
  if (typeof val === 'object' && 'seconds' in val) {
    return Number((val as { seconds: number }).seconds) * 1000;
  }
  return 0;
}

export async function listCourseImports(courseId: string): Promise<ImportBatch[]> {
  try {
    const q = query(collection(db, 'imports'), where('courseId', '==', courseId), limit(100));
    const snap = await getDocs(q);
    const items = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ImportBatch, 'id'>) }));
    return items.sort((a, b) => toTimestampMs(b.createdAt) - toTimestampMs(a.createdAt));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'imports');
  }
}

export async function getImportBatch(importId: string): Promise<ImportBatch | null> {
  try {
    const snap = await getDoc(doc(db, 'imports', importId));
    return snap.exists() ? { id: snap.id, ...(snap.data() as Omit<ImportBatch, 'id'>) } : null;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `imports/${importId}`);
  }
}

export async function listImportItems(importId: string): Promise<ImportItem[]> {
  const pathStr = `imports/${importId}/items`;
  try {
    const snap = await getDocs(query(collection(db, 'imports', importId, 'items'), limit(500)));
    const items = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ImportItem, 'id'>) }));
    return items.sort((a, b) => {
      if (a.page !== b.page) return a.page - b.page;
      return (a.originalNumber ?? a.id).localeCompare(b.originalNumber ?? b.id, undefined, { numeric: true });
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, pathStr);
  }
}

export async function updateImportItemDraft(
  importId: string,
  itemId: string,
  updates: {
    stem: string;
    parts: ImportPartDraft[];
    explanation: string;
    difficulty: Difficulty;
    tags: string[];
    suggestedNodeIds: string[];
    imageIds: string[];
    annotations: ImageAnnotation[];
    associationConfidence: 'high' | 'medium' | 'low';
    needsClarification: boolean;
    uncertainReasons: string[];
  }
): Promise<void> {
  const pathStr = `imports/${importId}/items/${itemId}`;
  try {
    const val = validateExtractedImportItem({
      stem: updates.stem,
      parts: updates.parts,
      imageIds: updates.imageIds,
      associationConfidence: updates.associationConfidence,
      needsClarification: updates.needsClarification,
      uncertainReasons: updates.uncertainReasons,
    });

    await updateDoc(doc(db, 'imports', importId, 'items', itemId), {
      stem: updates.stem.trim().slice(0, 4000),
      parts: updates.parts,
      explanation: updates.explanation.trim().slice(0, 6000),
      difficulty: updates.difficulty,
      tags: updates.tags.slice(0, 30),
      suggestedNodeIds: updates.suggestedNodeIds.slice(0, 20),
      imageIds: updates.imageIds.slice(0, 10),
      annotations: updates.annotations.slice(0, 100),
      associationConfidence: updates.associationConfidence,
      needsClarification: val.needsClarification,
      uncertainReasons: updates.uncertainReasons.slice(0, 20),
      validationFlags: val.validationFlags,
      hasUnconfirmedAiAnswers: val.hasUnconfirmedAiAnswers,
      status: val.needsClarification ? 'needs_clarification' : 'pending_review',
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, pathStr);
  }
}

export async function rejectImportItem(
  importId: string,
  itemId: string,
  actor: UserProfile
): Promise<void> {
  const pathStr = `imports/${importId}/items/${itemId}`;
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'imports', importId, 'items', itemId), {
      status: 'rejected',
      reviewedBy: actor.uid,
      reviewedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch.update(doc(db, 'imports', importId), {
      rejectedCount: increment(1),
      updatedAt: serverTimestamp(),
    });
    await batch.commit();

    await writeAuditLog({
      actorUid: actor.uid,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: 'import_item.reject',
      targetType: 'importItem',
      targetId: `${importId}/${itemId}`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, pathStr);
  }
}

export async function approveImportItemToQuestion(params: {
  item: ImportItem;
  batchFilename?: string;
  draft: {
    stem: string;
    nodeIds: string[];
    difficulty: Difficulty;
    tags: string[];
    imageIds: string[];
    annotations: ImageAnnotation[];
    parts: ImportPartDraft[];
    explanation: string;
  };
  actor: UserProfile;
}): Promise<string> {
  const { item, draft, actor } = params;
  const check = canApproveImportItem({
    stem: draft.stem,
    parts: draft.parts,
    imageIds: draft.imageIds,
  });
  if (!check.allowed) {
    throw new Error(check.reason || 'Item is not ready to approve.');
  }

  const questionId = newId('q');
  const nowIso = new Date().toISOString();

  const questionParts: QuestionPart[] = draft.parts.map((p) => ({
    key: p.key,
    label: p.label,
    prompt: p.prompt.trim(),
    marks: p.marks || 1,
  }));

  const answerKeyParts: Record<string, AnswerKeyPart> = {};
  for (const p of draft.parts) {
    const accepted: AcceptedAnswer[] = p.answers
      .filter((a) => a.text.trim().length > 0)
      .map((a) => {
        if (a.origin === 'ai_proposed') {
          throw new Error(`Part ${p.label} has an unconfirmed AI-proposed answer.`);
        }
        return {
          text: a.text.trim(),
          normalised: normaliseAnswerText(a.text),
          typoTolerance: a.typoTolerance,
          origin: a.origin,
          approvedBy: a.confirmedBy || actor.uid,
          approvedAt: a.confirmedAt || nowIso,
        };
      });
    answerKeyParts[p.key] = {
      mode: p.mode,
      ...(p.mode === 'all_of' && p.requiredCount ? { requiredCount: p.requiredCount } : {}),
      accepted,
    };
  }

  try {
    const batch = writeBatch(db);
    // CRITICAL: Approved imported questions enter Question Bank with publishedVersion: null (NEVER auto-published)
    batch.set(doc(db, 'questions', questionId), {
      courseId: item.courseId,
      nodeIds: draft.nodeIds,
      format: 'spot',
      currentVersion: 1,
      publishedVersion: null,
      status: 'approved' as QuestionStatus,
      difficulty: draft.difficulty,
      tags: draft.tags,
      stemPreview: draft.stem.trim().slice(0, 280),
      source: {
        importId: item.importId,
        itemId: item.id,
        ...(params.batchFilename ? { docName: params.batchFilename.slice(0, 120) } : {}),
        page: item.page,
        ...(item.originalNumber ? { originalNumber: item.originalNumber } : {}),
      },
      createdBy: actor.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch.set(doc(db, 'questions', questionId, 'versions', '1'), {
      version: 1,
      stem: draft.stem.trim(),
      imageIds: draft.imageIds,
      annotations: draft.annotations,
      parts: questionParts,
      explanation: draft.explanation.trim(),
      changeNote: `Approved from document import ${item.importId} (page ${item.page})`,
      createdBy: actor.uid,
      createdAt: serverTimestamp(),
    });

    batch.set(doc(db, 'answerKeys', `${questionId}_1`), {
      questionId,
      version: 1,
      courseId: item.courseId,
      parts: answerKeyParts,
      markingVersion: 1,
      updatedAt: serverTimestamp(),
    });

    for (const imgId of draft.imageIds) {
      batch.update(doc(db, 'images', imgId), {
        refCount: increment(1),
        updatedAt: serverTimestamp(),
      });
    }

    for (const nId of draft.nodeIds) {
      batch.update(doc(db, 'courses', item.courseId, 'nodes', nId), {
        questionCount: increment(1),
        updatedAt: serverTimestamp(),
      });
    }

    batch.update(doc(db, 'imports', item.importId, 'items', item.id), {
      stem: draft.stem.trim().slice(0, 4000),
      parts: draft.parts,
      explanation: draft.explanation.trim().slice(0, 6000),
      difficulty: draft.difficulty,
      tags: draft.tags,
      suggestedNodeIds: draft.nodeIds,
      imageIds: draft.imageIds,
      annotations: draft.annotations,
      hasUnconfirmedAiAnswers: false,
      needsClarification: false,
      status: 'approved',
      createdQuestionId: questionId,
      reviewedBy: actor.uid,
      reviewedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch.update(doc(db, 'imports', item.importId), {
      approvedCount: increment(1),
      updatedAt: serverTimestamp(),
    });

    await batch.commit();

    await writeAuditLog({
      actorUid: actor.uid,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: 'import_item.approve',
      targetType: 'question',
      targetId: questionId,
      after: {
        importId: item.importId,
        itemId: item.id,
        status: 'approved',
        publishedVersion: null,
      },
    });
    void syncAnswerKeysToServer(item.courseId, [questionId]).catch(() => undefined);

    return questionId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `questions/${questionId}`);
  }
}

export async function listCourseImportRules(courseId: string): Promise<ImportRule[]> {
  const pathStr = `courses/${courseId}/importRules`;
  try {
    const snap = await getDocs(query(collection(db, 'courses', courseId, 'importRules'), limit(200)));
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ImportRule, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, pathStr);
  }
}

export async function saveCourseImportRule(
  courseId: string,
  input: {
    id?: string;
    name: string;
    keywordPattern: string;
    targetNodeIds: string[];
    defaultDifficulty?: Difficulty;
    defaultTags: string[];
  },
  actor: UserProfile
): Promise<string> {
  const ruleId = input.id || newId('rule');
  const pathStr = `courses/${courseId}/importRules/${ruleId}`;
  try {
    const payload: Record<string, unknown> = {
      courseId,
      name: input.name.trim().slice(0, 120),
      keywordPattern: input.keywordPattern.trim().slice(0, 300),
      targetNodeIds: input.targetNodeIds.slice(0, 20),
      defaultTags: input.defaultTags.slice(0, 20),
      createdBy: actor.uid,
      updatedAt: serverTimestamp(),
      ...(!input.id ? { createdAt: serverTimestamp() } : {}),
    };
    if (input.defaultDifficulty) {
      payload.defaultDifficulty = input.defaultDifficulty;
    }

    if (input.id) {
      await updateDoc(doc(db, 'courses', courseId, 'importRules', ruleId), payload);
    } else {
      await setDoc(doc(db, 'courses', courseId, 'importRules', ruleId), payload);
    }

    await writeAuditLog({
      actorUid: actor.uid,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: input.id ? 'import_rule.update' : 'import_rule.create',
      targetType: 'importRule',
      targetId: `${courseId}/${ruleId}`,
      after: { name: input.name, keywordPattern: input.keywordPattern },
    });

    return ruleId;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, pathStr);
  }
}

export async function deleteCourseImportRule(
  courseId: string,
  ruleId: string,
  actor: UserProfile
): Promise<void> {
  const pathStr = `courses/${courseId}/importRules/${ruleId}`;
  try {
    await deleteDoc(doc(db, 'courses', courseId, 'importRules', ruleId));
    await writeAuditLog({
      actorUid: actor.uid,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: 'import_rule.delete',
      targetType: 'importRule',
      targetId: `${courseId}/${ruleId}`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, pathStr);
  }
}

// --- Phase 4: Question Bank Bulk Tools & Version Restore ---

export async function restoreQuestionVersion(
  questionId: string,
  targetVersion: number,
  actor: UserProfile
): Promise<number> {
  const pathStr = `questions/${questionId}`;
  try {
    const qSnap = await getDoc(doc(db, 'questions', questionId));
    if (!qSnap.exists()) throw new Error('Question not found');
    const prevQ = qSnap.data() as Omit<Question, 'id'>;

    const [currVerSnap, targetVerSnap, targetKeySnap] = await Promise.all([
      getDoc(doc(db, 'questions', questionId, 'versions', String(prevQ.currentVersion))),
      getDoc(doc(db, 'questions', questionId, 'versions', String(targetVersion))),
      getDoc(doc(db, 'answerKeys', `${questionId}_${targetVersion}`)),
    ]);

    if (!targetVerSnap.exists()) {
      throw new Error(`Version ${targetVersion} snapshot not found.`);
    }
    if (!targetKeySnap.exists()) {
      throw new Error(`Answer key for Version ${targetVersion} not found.`);
    }

    const currVer = currVerSnap.exists() ? (currVerSnap.data() as QuestionVersion) : null;
    const targetVer = targetVerSnap.data() as QuestionVersion;
    const targetKey = targetKeySnap.data() as AnswerKey;
    const nextVersion = prevQ.currentVersion + 1;

    const batch = writeBatch(db);
    batch.set(doc(db, 'questions', questionId, 'versions', String(nextVersion)), {
      version: nextVersion,
      stem: targetVer.stem ?? '',
      imageIds: targetVer.imageIds ?? [],
      annotations: targetVer.annotations ?? [],
      parts: targetVer.parts ?? [],
      explanation: targetVer.explanation ?? '',
      changeNote: `Restored from Version ${targetVersion}`,
      createdBy: actor.uid,
      createdAt: serverTimestamp(),
    });

    batch.set(doc(db, 'answerKeys', `${questionId}_${nextVersion}`), {
      questionId,
      version: nextVersion,
      courseId: prevQ.courseId,
      parts: targetKey.parts,
      markingVersion: nextVersion,
      updatedAt: serverTimestamp(),
    });

    batch.update(doc(db, 'questions', questionId), {
      currentVersion: nextVersion,
      stemPreview: (targetVer.stem ?? prevQ.stemPreview ?? '').trim().slice(0, 280),
      updatedAt: serverTimestamp(),
    });

    const prevImageIds = currVer?.imageIds ?? [];
    const nextImageIds = targetVer.imageIds ?? [];
    const addedImages = nextImageIds.filter((id) => !prevImageIds.includes(id));
    const removedImages = prevImageIds.filter((id) => !nextImageIds.includes(id));
    for (const imgId of addedImages) {
      batch.update(doc(db, 'images', imgId), {
        refCount: increment(1),
        updatedAt: serverTimestamp(),
      });
    }
    for (const imgId of removedImages) {
      batch.update(doc(db, 'images', imgId), {
        refCount: increment(-1),
        updatedAt: serverTimestamp(),
      });
    }

    await batch.commit();
    await writeAuditLog({
      actorUid: actor.uid,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: 'question.restore_version',
      targetType: 'question',
      targetId: questionId,
      before: { currentVersion: prevQ.currentVersion },
      after: { currentVersion: nextVersion, restoredFromVersion: targetVersion },
    });
    void syncAnswerKeysToServer(prevQ.courseId, [questionId]).catch(() => undefined);

    return nextVersion;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, pathStr);
  }
}

export async function bulkTransitionQuestions(
  questions: Question[],
  nextStatus: QuestionStatus,
  actor: UserProfile,
  courseRightsConfirmed: boolean
): Promise<{ succeeded: number; skipped: Array<{ id: string; reason: string }> }> {
  const skipped: Array<{ id: string; reason: string }> = [];
  const eligible: Question[] = [];

  for (const q of questions) {
    const verSnap = await getDoc(doc(db, 'questions', q.id, 'versions', String(q.currentVersion)));
    const verData = verSnap.exists() ? (verSnap.data() as QuestionVersion) : null;
    const check = canTransitionQuestionStatus(q.status, nextStatus, actor.role, {
      courseRightsConfirmed,
      hasImages: (verData?.imageIds?.length ?? 0) > 0,
    });
    if (!check.allowed) {
      skipped.push({ id: q.id, reason: check.reason ?? 'Transition not allowed.' });
    } else {
      eligible.push(q);
    }
  }

  if (eligible.length > 0) {
    try {
      const batch = writeBatch(db);
      for (const q of eligible) {
        const publishedVersion = nextStatus === 'published' ? q.currentVersion : q.publishedVersion;
        batch.update(doc(db, 'questions', q.id), {
          status: nextStatus,
          publishedVersion,
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();

      await writeAuditLog({
        actorUid: actor.uid,
        actorEmail: actor.email,
        actorRole: actor.role,
        action: 'question.bulk_transition',
        targetType: 'question',
        targetId: eligible.map((q) => q.id).join(',').slice(0, 240),
        after: { nextStatus, count: eligible.length },
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, 'questions');
    }
  }

  return { succeeded: eligible.length, skipped };
}

export async function bulkAssignQuestionMetadata(
  courseId: string,
  questions: Question[],
  updates: {
    nodeId?: string;
    addTags?: string[];
  },
  actor: UserProfile
): Promise<number> {
  if (questions.length === 0) return 0;
  try {
    const batch = writeBatch(db);
    const nodeDelta = new Map<string, number>();

    for (const q of questions) {
      const nextNodeIds = updates.nodeId ? [updates.nodeId] : q.nodeIds;
      const mergedTags = updates.addTags?.length
        ? Array.from(new Set([...q.tags, ...updates.addTags])).slice(0, 30)
        : q.tags;

      if (updates.nodeId) {
        for (const oldId of q.nodeIds) {
          if (oldId !== updates.nodeId) {
            nodeDelta.set(oldId, (nodeDelta.get(oldId) ?? 0) - 1);
          }
        }
        if (!q.nodeIds.includes(updates.nodeId)) {
          nodeDelta.set(updates.nodeId, (nodeDelta.get(updates.nodeId) ?? 0) + 1);
        }
      }

      batch.update(doc(db, 'questions', q.id), {
        nodeIds: nextNodeIds,
        tags: mergedTags,
        updatedAt: serverTimestamp(),
      });
    }

    for (const [nId, delta] of nodeDelta.entries()) {
      if (delta !== 0) {
        batch.update(doc(db, 'courses', courseId, 'nodes', nId), {
          questionCount: increment(delta),
          updatedAt: serverTimestamp(),
        });
      }
    }

    await batch.commit();
    await writeAuditLog({
      actorUid: actor.uid,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: 'question.bulk_metadata',
      targetType: 'course',
      targetId: courseId,
      after: { count: questions.length, nodeId: updates.nodeId ?? null, addTags: updates.addTags ?? [] },
    });
    return questions.length;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, 'questions');
  }
}

// --- Phase 4: Image Bulk Rights Verification ---

export async function bulkUpdateImageRights(
  images: ImageAsset[],
  permissionStatus: PermissionStatus,
  actor: UserProfile
): Promise<number> {
  if (images.length === 0) return 0;
  try {
    const batch = writeBatch(db);
    for (const img of images) {
      batch.update(doc(db, 'images', img.id), {
        rights: {
          ...img.rights,
          permissionStatus,
        },
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
    await writeAuditLog({
      actorUid: actor.uid,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: 'image.bulk_rights',
      targetType: 'image',
      targetId: images.map((i) => i.id).join(',').slice(0, 240),
      after: { permissionStatus, count: images.length },
    });
    return images.length;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, 'images');
  }
}

// --- Phase 4: Cohorts & Bulk Enrolment ---

export async function listCourseCohorts(courseId: string): Promise<Cohort[]> {
  try {
    const q = query(collection(db, 'cohorts'), where('courseId', '==', courseId), limit(100));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<Cohort, 'id'>) }))
      .sort((a, b) => a.name.localeCompare(b.name));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'cohorts');
  }
}

export async function listAllCohorts(): Promise<Cohort[]> {
  try {
    const snap = await getDocs(query(collection(db, 'cohorts'), limit(200)));
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<Cohort, 'id'>) }))
      .sort((a, b) => a.name.localeCompare(b.name));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'cohorts');
  }
}

export async function createCohort(
  input: { courseId: string; name: string; academicYear?: string },
  actor: UserProfile
): Promise<string> {
  const cohortId = newId('coh');
  const pathStr = `cohorts/${cohortId}`;
  try {
    const payload: Record<string, unknown> = {
      courseId: input.courseId,
      name: input.name.trim().slice(0, 120),
      status: 'active' as CohortStatus,
      createdBy: actor.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (input.academicYear?.trim()) {
      payload.academicYear = input.academicYear.trim().slice(0, 32);
    }

    await setDoc(doc(db, 'cohorts', cohortId), payload);
    await writeAuditLog({
      actorUid: actor.uid,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: 'cohort.create',
      targetType: 'cohort',
      targetId: cohortId,
      after: { courseId: input.courseId, name: payload.name },
    });
    return cohortId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, pathStr);
  }
}

export async function updateCohort(
  cohortId: string,
  updates: { name?: string; academicYear?: string; status?: CohortStatus },
  actor: UserProfile
): Promise<void> {
  const pathStr = `cohorts/${cohortId}`;
  try {
    const ref = doc(db, 'cohorts', cohortId);
    const snap = await getDoc(ref);
    if (!snap.exists()) throw new Error('Cohort not found');
    const prev = snap.data() as Omit<Cohort, 'id'>;
    const payload: Record<string, unknown> = {
      name: updates.name !== undefined ? updates.name.trim().slice(0, 120) : prev.name,
      status: updates.status ?? prev.status,
      updatedAt: serverTimestamp(),
    };
    const nextYear = updates.academicYear !== undefined ? updates.academicYear.trim() : prev.academicYear;
    if (nextYear) payload.academicYear = nextYear.slice(0, 32);

    await updateDoc(ref, payload);
    await writeAuditLog({
      actorUid: actor.uid,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: 'cohort.update',
      targetType: 'cohort',
      targetId: cohortId,
      before: { name: prev.name, status: prev.status },
      after: { name: payload.name, status: payload.status },
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, pathStr);
  }
}

export async function deleteCohort(cohortId: string, actor: UserProfile): Promise<void> {
  const pathStr = `cohorts/${cohortId}`;
  try {
    await deleteDoc(doc(db, 'cohorts', cohortId));
    await writeAuditLog({
      actorUid: actor.uid,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: 'cohort.delete',
      targetType: 'cohort',
      targetId: cohortId,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, pathStr);
  }
}

export async function adminEnrolWithCohort(
  courseId: string,
  targetUid: string,
  status: 'active' | 'revoked',
  cohortId: string | null,
  actor: UserProfile
): Promise<void> {
  const id = `${courseId}_${targetUid}`;
  try {
    const ref = doc(db, 'enrollments', id);
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        courseId,
        uid: targetUid,
        ...(cohortId ? { cohortId } : {}),
        status,
        grantedBy: actor.uid,
        createdAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        status,
        cohortId: cohortId ?? null,
        grantedBy: actor.uid,
      });
    }
    await writeAuditLog({
      actorUid: actor.uid,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: status === 'active' ? 'enrollment.grant' : 'enrollment.revoke',
      targetType: 'enrollment',
      targetId: id,
      after: { courseId, uid: targetUid, cohortId, status },
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `enrollments/${id}`);
  }
}

export async function bulkEnrolStudentsByEmail(params: {
  courseId: string;
  cohortId: string | null;
  emails: string[];
  users: UserProfile[];
  actor: UserProfile;
}): Promise<{ enrolledCount: number; unmatchedEmails: string[] }> {
  const userByEmail = new Map(
    params.users.map((u) => [u.email.trim().toLowerCase(), u])
  );
  const uniqueEmails = Array.from(
    new Set(params.emails.map((e) => e.trim().toLowerCase()).filter(Boolean))
  );

  const matchedUsers: UserProfile[] = [];
  const unmatchedEmails: string[] = [];

  for (const email of uniqueEmails) {
    const user = userByEmail.get(email);
    if (user) matchedUsers.push(user);
    else unmatchedEmails.push(email);
  }

  if (matchedUsers.length > 0) {
    try {
      for (const user of matchedUsers) {
        const id = `${params.courseId}_${user.uid}`;
        const ref = doc(db, 'enrollments', id);
        const snap = await getDoc(ref);
        if (!snap.exists()) {
          await setDoc(ref, {
            courseId: params.courseId,
            uid: user.uid,
            ...(params.cohortId ? { cohortId: params.cohortId } : {}),
            status: 'active',
            grantedBy: params.actor.uid,
            createdAt: serverTimestamp(),
          });
        } else {
          await updateDoc(ref, {
            status: 'active',
            cohortId: params.cohortId ?? null,
            grantedBy: params.actor.uid,
          });
        }
      }

      await writeAuditLog({
        actorUid: params.actor.uid,
        actorEmail: params.actor.email,
        actorRole: params.actor.role,
        action: 'enrollment.bulk_grant',
        targetType: 'course',
        targetId: params.courseId,
        after: {
          enrolledCount: matchedUsers.length,
          cohortId: params.cohortId,
          unmatchedCount: unmatchedEmails.length,
        },
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, 'enrollments');
    }
  }

  return { enrolledCount: matchedUsers.length, unmatchedEmails };
}

// --- Phase 4: Assessments & Preview-as-Student ---

export async function listCourseAssessments(courseId: string): Promise<Assessment[]> {
  try {
    const q = query(collection(db, 'assessments'), where('courseId', '==', courseId), limit(100));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<Assessment, 'id'>) }))
      .sort((a, b) => toTimestampMs(b.updatedAt) - toTimestampMs(a.updatedAt));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'assessments');
  }
}

export async function listAllAssessments(): Promise<Assessment[]> {
  try {
    const snap = await getDocs(query(collection(db, 'assessments'), limit(200)));
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<Assessment, 'id'>) }))
      .sort((a, b) => toTimestampMs(b.updatedAt) - toTimestampMs(a.updatedAt));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'assessments');
  }
}

export async function createAssessment(
  input: {
    courseId: string;
    title: string;
    description: string;
    templateId: AssessmentTemplateId;
    selectionMode: AssessmentSelectionMode;
    questionIds: string[];
    rulePool?: AssessmentRulePool;
    cohortIds: string[];
    openAt?: string | null;
    closeAt?: string | null;
    config: AssessmentConfig;
  },
  actor: UserProfile
): Promise<string> {
  const assessmentId = newId('asm');
  const pathStr = `assessments/${assessmentId}`;
  const effectiveCount =
    input.selectionMode === 'fixed' && input.questionIds.length > 0
      ? input.questionIds.length
      : input.config.questionCount;
  const totalMarks = effectiveCount * input.config.partsPerQuestion * input.config.marksPerPart;

  try {
    const payload: Record<string, unknown> = {
      courseId: input.courseId,
      title: input.title.trim().slice(0, 160),
      description: input.description.trim().slice(0, 2000),
      templateId: input.templateId,
      status: 'draft' as AssessmentStatus,
      selectionMode: input.selectionMode,
      questionIds: input.questionIds.slice(0, 200),
      questionCount: effectiveCount,
      totalMarks,
      cohortIds: input.cohortIds.slice(0, 50),
      openAt: input.openAt?.trim() ? input.openAt.trim() : null,
      closeAt: input.closeAt?.trim() ? input.closeAt.trim() : null,
      config: input.config,
      createdBy: actor.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (input.rulePool) {
      payload.rulePool = input.rulePool;
    }

    await setDoc(doc(db, 'assessments', assessmentId), payload);
    await writeAuditLog({
      actorUid: actor.uid,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: 'assessment.create',
      targetType: 'assessment',
      targetId: assessmentId,
      after: { courseId: input.courseId, title: payload.title, templateId: input.templateId },
    });
    return assessmentId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, pathStr);
  }
}

export async function updateAssessment(
  assessmentId: string,
  updates: {
    title: string;
    description: string;
    templateId: AssessmentTemplateId;
    selectionMode: AssessmentSelectionMode;
    questionIds: string[];
    rulePool?: AssessmentRulePool;
    cohortIds: string[];
    openAt?: string | null;
    closeAt?: string | null;
    config: AssessmentConfig;
  },
  actor: UserProfile
): Promise<void> {
  const pathStr = `assessments/${assessmentId}`;
  try {
    const ref = doc(db, 'assessments', assessmentId);
    const snap = await getDoc(ref);
    if (!snap.exists()) throw new Error('Assessment not found');
    const prev = snap.data() as Omit<Assessment, 'id'>;

    const effectiveCount =
      updates.selectionMode === 'fixed' && updates.questionIds.length > 0
        ? updates.questionIds.length
        : updates.config.questionCount;
    const totalMarks = effectiveCount * updates.config.partsPerQuestion * updates.config.marksPerPart;

    const payload: Record<string, unknown> = {
      title: updates.title.trim().slice(0, 160),
      description: updates.description.trim().slice(0, 2000),
      templateId: updates.templateId,
      selectionMode: updates.selectionMode,
      questionIds: updates.questionIds.slice(0, 200),
      questionCount: effectiveCount,
      totalMarks,
      cohortIds: updates.cohortIds.slice(0, 50),
      openAt: updates.openAt?.trim() ? updates.openAt.trim() : null,
      closeAt: updates.closeAt?.trim() ? updates.closeAt.trim() : null,
      config: updates.config,
      updatedAt: serverTimestamp(),
    };
    if (updates.rulePool) {
      payload.rulePool = updates.rulePool;
    }

    await updateDoc(ref, payload);
    await writeAuditLog({
      actorUid: actor.uid,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: 'assessment.update',
      targetType: 'assessment',
      targetId: assessmentId,
      before: { title: prev.title, questionCount: prev.questionCount },
      after: { title: payload.title, questionCount: effectiveCount },
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, pathStr);
  }
}

export async function transitionAssessmentStatus(
  assessmentId: string,
  nextStatus: AssessmentStatus,
  actor: UserProfile
): Promise<{ promotedQuestionCount: number }> {
  const pathStr = `assessments/${assessmentId}`;
  try {
    const ref = doc(db, 'assessments', assessmentId);
    const snap = await getDoc(ref);
    if (!snap.exists()) throw new Error('Assessment not found');
    const assessment = { id: snap.id, ...(snap.data() as Omit<Assessment, 'id'>) };

    const trans = canTransitionAssessmentStatus(assessment.status, nextStatus);
    if (!trans.allowed) {
      throw new Error(trans.reason ?? 'Assessment transition is not allowed.');
    }

    let promotedQuestionCount = 0;

    if (nextStatus === 'published') {
      const [courseSnap, courseQuestions] = await Promise.all([
        getDoc(doc(db, 'courses', assessment.courseId)),
        listCourseQuestions(assessment.courseId),
      ]);
      if (!courseSnap.exists()) throw new Error('Course not found');
      const course = courseSnap.data() as Omit<Course, 'id'>;

      const readiness = validateAssessmentPublishReadiness({
        templateId: assessment.templateId,
        selectionMode: assessment.selectionMode,
        questionIds: assessment.questionIds,
        rulePool: assessment.rulePool,
        config: assessment.config,
        openAt: assessment.openAt,
        closeAt: assessment.closeAt,
        courseRightsConfirmed: course.rightsConfirmed,
        courseQuestions,
      });

      if (!readiness.ready) {
        throw new Error(readiness.reasons.join(' '));
      }

      const questionMap = new Map(courseQuestions.map((q) => [q.id, q]));
      const batch = writeBatch(db);

      for (const qId of readiness.approvedToPromoteIds) {
        const q = questionMap.get(qId);
        if (q && q.status === 'approved') {
          batch.update(doc(db, 'questions', qId), {
            status: 'published',
            publishedVersion: q.currentVersion,
            updatedAt: serverTimestamp(),
          });
          promotedQuestionCount += 1;
        }
      }

      const totalMarks =
        readiness.resolvedQuestionIds.length *
        assessment.config.partsPerQuestion *
        assessment.config.marksPerPart;

      batch.update(ref, {
        status: 'published',
        questionIds: readiness.resolvedQuestionIds,
        questionCount: readiness.resolvedQuestionIds.length,
        totalMarks,
        publishedAt: serverTimestamp(),
        publishedBy: actor.uid,
        updatedAt: serverTimestamp(),
      });

      await batch.commit();
      await syncAnswerKeysToServer(assessment.courseId, readiness.resolvedQuestionIds).catch(() => undefined);
    } else {
      await updateDoc(ref, {
        status: nextStatus,
        updatedAt: serverTimestamp(),
      });
    }

    await writeAuditLog({
      actorUid: actor.uid,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: `assessment.${nextStatus === 'published' ? 'publish' : nextStatus === 'closed' ? 'deactivate' : nextStatus}`,
      targetType: 'assessment',
      targetId: assessmentId,
      before: { status: assessment.status },
      after: { status: nextStatus, promotedQuestionCount },
    });

    return { promotedQuestionCount };
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, pathStr);
  }
}

export async function deleteDraftAssessment(
  assessmentId: string,
  actor: UserProfile
): Promise<void> {
  const pathStr = `assessments/${assessmentId}`;
  try {
    await deleteDoc(doc(db, 'assessments', assessmentId));
    await writeAuditLog({
      actorUid: actor.uid,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: 'assessment.delete',
      targetType: 'assessment',
      targetId: assessmentId,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, pathStr);
  }
}

export interface PreviewQuestionItem {
  question: Question;
  version: QuestionVersion;
  displayUrls: Record<string, string>;
}

/**
 * Fetches student-safe preview payload for an assessment.
 * Strictly NEVER reads or exposes answerKeys.
 */
export async function getAssessmentPreviewPayload(
  questionIds: string[]
): Promise<PreviewQuestionItem[]> {
  const limited = questionIds.slice(0, 60);
  if (limited.length === 0) return [];

  const qSnaps = await Promise.all(limited.map((id) => getDoc(doc(db, 'questions', id))));
  const questions: Question[] = [];
  for (const snap of qSnaps) {
    if (snap.exists()) {
      questions.push({ id: snap.id, ...(snap.data() as Omit<Question, 'id'>) });
    }
  }

  const verSnaps = await Promise.all(
    questions.map((q) =>
      getDoc(
        doc(
          db,
          'questions',
          q.id,
          'versions',
          String(q.publishedVersion ?? q.currentVersion)
        )
      )
    )
  );

  const allImageIds = new Set<string>();
  const items: PreviewQuestionItem[] = [];
  questions.forEach((q, idx) => {
    const vSnap = verSnaps[idx];
    if (vSnap?.exists()) {
      const ver = vSnap.data() as QuestionVersion;
      for (const imgId of ver.imageIds ?? []) {
        allImageIds.add(imgId);
      }
      items.push({ question: q, version: ver, displayUrls: {} });
    }
  });

  // Sign URLs in chunks of 30 (API limit)
  const idList = Array.from(allImageIds);
  const urlMap: Record<string, string> = {};
  for (let i = 0; i < idList.length; i += 30) {
    const chunk = idList.slice(i, i + 30);
    const signed = await signImageUrls(chunk);
    for (const [imgId, variants] of Object.entries(signed)) {
      urlMap[imgId] = variants.display || variants.zoom || variants.thumb;
    }
  }

  for (const item of items) {
    for (const imgId of item.version.imageIds ?? []) {
      if (urlMap[imgId]) {
        item.displayUrls[imgId] = urlMap[imgId]!;
      }
    }
  }

  return items;
}

// --- Phase 4: Admin Dashboard Overview Metrics ---

export interface AdminDashboardSummary {
  courses: Course[];
  questions: Question[];
  images: ImageAsset[];
  imports: ImportBatch[];
  assessments: Assessment[];
  cohorts: Cohort[];
  recentLogs: AuditLog[];
}

export async function getAdminDashboardSummary(): Promise<AdminDashboardSummary> {
  try {
    const [
      coursesSnap,
      questionsSnap,
      imagesSnap,
      importsSnap,
      assessmentsSnap,
      cohortsSnap,
      logsSnap,
    ] = await Promise.all([
      getDocs(query(collection(db, 'courses'), limit(100))),
      getDocs(query(collection(db, 'questions'), limit(300))),
      getDocs(query(collection(db, 'images'), limit(300))),
      getDocs(query(collection(db, 'imports'), limit(100))),
      getDocs(query(collection(db, 'assessments'), limit(100))),
      getDocs(query(collection(db, 'cohorts'), limit(100))),
      getDocs(query(collection(db, 'auditLogs'), orderBy('at', 'desc'), limit(12))),
    ]);

    return {
      courses: coursesSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Course, 'id'>) })),
      questions: questionsSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Question, 'id'>) })),
      images: imagesSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ImageAsset, 'id'>) })),
      imports: importsSnap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<ImportBatch, 'id'>) }))
        .sort((a, b) => toTimestampMs(b.createdAt) - toTimestampMs(a.createdAt)),
      assessments: assessmentsSnap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<Assessment, 'id'>) }))
        .sort((a, b) => toTimestampMs(b.updatedAt) - toTimestampMs(a.updatedAt)),
      cohorts: cohortsSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Cohort, 'id'>) })),
      recentLogs: logsSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<AuditLog, 'id'>) })),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'dashboard');
  }
}

// --- Phase 5: Exam Vault Key Sync & Student Assessment Engine Client ---

export async function syncAnswerKeysToServer(
  courseId: string,
  questionIds?: string[]
): Promise<{ syncedQuestions: number; courseId: string }> {
  const token = await getIdToken();
  const res = await apiFetch('/api/admin/sync-answer-keys', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      courseId,
      ...(questionIds?.length ? { questionIds: questionIds.slice(0, 200) } : {}),
    }),
  });
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error || `Failed to sync exam marking vault (${res.status})`);
  }
  return (await res.json()) as { syncedQuestions: number; courseId: string };
}

export async function listPublishedCourseAssessments(courseId: string): Promise<Assessment[]> {
  try {
    const q = query(
      collection(db, 'assessments'),
      where('courseId', '==', courseId),
      where('status', '==', 'published'),
      limit(100)
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<Assessment, 'id'>) }))
      .sort((a, b) => toTimestampMs(b.updatedAt) - toTimestampMs(a.updatedAt));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'assessments');
  }
}

export async function listMyServerAttempts(courseId?: string): Promise<AttemptRecord[]> {
  const token = await getIdToken();
  const qs = courseId ? `?courseId=${encodeURIComponent(courseId)}` : '';
  const res = await apiFetch(`/api/student/attempts${qs}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error || `Failed to load attempts (${res.status})`);
  }
  const data = (await res.json()) as { attempts: AttemptRecord[] };
  return data.attempts ?? [];
}

export async function startOrResumeAttempt(assessmentId: string): Promise<AttemptServePayload> {
  const token = await getIdToken();
  const res = await apiFetch('/api/attempts', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ assessmentId }),
  });
  const body = (await res.json().catch(() => ({}))) as { state?: AttemptServePayload; error?: string };
  if (!res.ok || !body.state) {
    throw new Error(body.error || `Unable to start assessment (${res.status})`);
  }
  return body.state;
}

export async function fetchAttemptState(attemptId: string): Promise<AttemptServePayload> {
  const token = await getIdToken();
  const res = await apiFetch(`/api/attempts/${encodeURIComponent(attemptId)}/state`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const body = (await res.json().catch(() => ({}))) as { state?: AttemptServePayload; error?: string };
  if (!res.ok || !body.state) {
    throw new Error(body.error || `Unable to load attempt state (${res.status})`);
  }
  return body.state;
}

export async function submitAttemptAnswerApi(
  attemptId: string,
  payload: SubmitAnswerRequest
): Promise<SubmitAnswerResult> {
  const token = await getIdToken();
  const res = await apiFetch(`/api/attempts/${encodeURIComponent(attemptId)}/answer`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });
  const body = (await res.json().catch(() => ({}))) as Partial<SubmitAnswerResult> & { error?: string };
  // HTTP 409 returns structured late_rejected result with updated state
  if ((res.status === 200 || res.status === 409) && body.state) {
    return body as SubmitAnswerResult;
  }
  throw new Error(body.error || `Failed to submit answer (${res.status})`);
}

export async function finishAttemptApi(attemptId: string): Promise<AttemptResultsPayload> {
  const token = await getIdToken();
  const res = await apiFetch(`/api/attempts/${encodeURIComponent(attemptId)}/finish`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
  });
  const body = (await res.json().catch(() => ({}))) as { results?: AttemptResultsPayload; error?: string };
  if (!res.ok || !body.results) {
    throw new Error(body.error || `Failed to finalize attempt (${res.status})`);
  }
  return body.results;
}

export async function fetchAttemptResults(attemptId: string): Promise<AttemptResultsPayload> {
  const token = await getIdToken();
  const res = await apiFetch(`/api/attempts/${encodeURIComponent(attemptId)}/results`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const body = (await res.json().catch(() => ({}))) as { results?: AttemptResultsPayload; error?: string };
  if (!res.ok || !body.results) {
    throw new Error(body.error || `Failed to load attempt results (${res.status})`);
  }
  return body.results;
}

// --- Phase 6: Bookmarks, Study Notes, Revision Mode, Progress, Disputes & Analytics ---

export async function listMyBookmarks(uid: string, courseId?: string): Promise<Bookmark[]> {
  try {
    const q = courseId
      ? query(collection(db, 'bookmarks'), where('uid', '==', uid), where('courseId', '==', courseId), limit(200))
      : query(collection(db, 'bookmarks'), where('uid', '==', uid), limit(200));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<Bookmark, 'id'>) }))
      .sort((a, b) => toTimestampMs(b.updatedAt) - toTimestampMs(a.updatedAt));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'bookmarks');
  }
}

export async function toggleBookmark(input: {
  uid: string;
  courseId: string;
  questionId: string;
  stemPreview?: string;
  currentlyBookmarked: boolean;
}): Promise<boolean> {
  const bookmarkId = `${input.uid}_${input.questionId}`;
  const ref = doc(db, 'bookmarks', bookmarkId);
  try {
    if (input.currentlyBookmarked) {
      await deleteDoc(ref);
      return false;
    }
    const existing = await getDoc(ref);
    const trimmedPreview = input.stemPreview?.trim().slice(0, 300);
    if (existing.exists()) {
      await updateDoc(ref, {
        ...(trimmedPreview ? { stemPreview: trimmedPreview } : {}),
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        uid: input.uid,
        courseId: input.courseId,
        questionId: input.questionId,
        ...(trimmedPreview ? { stemPreview: trimmedPreview } : {}),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    return true;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `bookmarks/${bookmarkId}`);
  }
}

export async function listMyStudyNotes(uid: string, courseId?: string): Promise<StudyNote[]> {
  try {
    const q = courseId
      ? query(collection(db, 'studyNotes'), where('uid', '==', uid), where('courseId', '==', courseId), limit(200))
      : query(collection(db, 'studyNotes'), where('uid', '==', uid), limit(200));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<StudyNote, 'id'>) }))
      .sort((a, b) => toTimestampMs(b.updatedAt) - toTimestampMs(a.updatedAt));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'studyNotes');
  }
}

export async function upsertStudyNote(input: {
  uid: string;
  courseId: string;
  questionId: string;
  text: string;
}): Promise<void> {
  const noteId = `${input.uid}_${input.questionId}`;
  const ref = doc(db, 'studyNotes', noteId);
  const text = input.text.trim().slice(0, 2000);
  if (!text) {
    throw new Error('Study note cannot be empty.');
  }
  try {
    const existing = await getDoc(ref);
    if (existing.exists()) {
      await updateDoc(ref, {
        text,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        uid: input.uid,
        courseId: input.courseId,
        questionId: input.questionId,
        text,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `studyNotes/${noteId}`);
  }
}

export async function deleteStudyNote(uid: string, questionId: string): Promise<void> {
  const noteId = `${uid}_${questionId}`;
  try {
    await deleteDoc(doc(db, 'studyNotes', noteId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `studyNotes/${noteId}`);
  }
}

export async function startRevisionSession(
  courseId: string,
  questionIds: string[]
): Promise<RevisionSessionStation[]> {
  const token = await getIdToken();
  const res = await apiFetch('/api/student/revision/session', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ courseId, questionIds: questionIds.slice(0, 60) }),
  });
  const body = (await res.json().catch(() => ({}))) as {
    stations?: RevisionSessionStation[];
    error?: string;
  };
  if (!res.ok || !body.stations) {
    throw new Error(body.error || `Unable to start revision session (${res.status})`);
  }
  return body.stations;
}

export async function checkRevisionQuestion(input: {
  courseId: string;
  questionId: string;
  version?: number;
  answers: Record<string, string>;
}): Promise<RevisionCheckResult> {
  const token = await getIdToken();
  const res = await apiFetch('/api/student/revision/check', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(input),
  });
  const body = (await res.json().catch(() => ({}))) as {
    result?: RevisionCheckResult;
    error?: string;
  };
  if (!res.ok || !body.result) {
    throw new Error(body.error || `Unable to check answer (${res.status})`);
  }
  return body.result;
}

export async function fetchMyCourseProgress(courseId: string): Promise<StudentProgressSummary> {
  const token = await getIdToken();
  const res = await apiFetch(`/api/student/progress/${encodeURIComponent(courseId)}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const body = (await res.json().catch(() => ({}))) as {
    progress?: StudentProgressSummary;
    error?: string;
  };
  if (!res.ok || !body.progress) {
    throw new Error(body.error || `Failed to load course progress (${res.status})`);
  }
  return body.progress;
}

export async function listAllMyStoredProgress(uid: string): Promise<StudentProgressSummary[]> {
  try {
    const snap = await getDocs(
      query(collection(db, 'studentProgress'), where('uid', '==', uid), limit(50))
    );
    return snap.docs
      .map((d) => d.data() as StudentProgressSummary)
      .sort((a, b) => (b.lastActivityMs ?? 0) - (a.lastActivityMs ?? 0));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'studentProgress');
  }
}

export async function submitStudentDispute(
  input: CreateDisputeInput
): Promise<{ disputeId: string; status: string }> {
  const token = await getIdToken();
  const res = await apiFetch('/api/student/disputes', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(input),
  });
  const body = (await res.json().catch(() => ({}))) as {
    disputeId?: string;
    status?: string;
    error?: string;
  };
  if (!res.ok || !body.disputeId) {
    throw new Error(body.error || `Failed to submit dispute (${res.status})`);
  }
  return { disputeId: body.disputeId, status: body.status || 'open' };
}

export async function listMyDisputes(uid: string): Promise<Dispute[]> {
  try {
    const snap = await getDocs(
      query(collection(db, 'disputes'), where('studentUid', '==', uid), limit(100))
    );
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<Dispute, 'id'>) }))
      .sort((a, b) => toTimestampMs(b.createdAt) - toTimestampMs(a.createdAt));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'disputes');
  }
}

export async function listStaffDisputes(courseId?: string): Promise<Dispute[]> {
  try {
    const q = courseId
      ? query(collection(db, 'disputes'), where('courseId', '==', courseId), limit(200))
      : query(collection(db, 'disputes'), limit(200));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<Dispute, 'id'>) }))
      .sort((a, b) => toTimestampMs(b.createdAt) - toTimestampMs(a.createdAt));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'disputes');
  }
}

export async function resolveDisputeApi(
  disputeId: string,
  payload: ResolveDisputeInput
): Promise<{
  status: string;
  disputeId: string;
  rescoreSummary?: {
    affectedAttempts: number;
    changedAttempts: number;
    addedAcceptedTerm?: string;
    partKey?: string;
  };
}> {
  const token = await getIdToken();
  const res = await apiFetch(`/api/admin/disputes/${encodeURIComponent(disputeId)}/resolve`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });
  const body = (await res.json().catch(() => ({}))) as {
    status?: string;
    disputeId?: string;
    rescoreSummary?: {
      affectedAttempts: number;
      changedAttempts: number;
      addedAcceptedTerm?: string;
      partKey?: string;
    };
    error?: string;
  };
  if (!res.ok || !body.status) {
    throw new Error(body.error || `Failed to resolve dispute (${res.status})`);
  }
  return {
    status: body.status,
    disputeId: body.disputeId || disputeId,
    rescoreSummary: body.rescoreSummary,
  };
}

export interface AnalyticsParityReport {
  exactMatch: boolean;
  diffs: string[];
  hasCachedSnapshot: boolean;
}

export interface AdminCourseAnalyticsPayload {
  snapshot: CourseAnalyticsSnapshot;
  cachedAtMs: number | null;
  parity: AnalyticsParityReport;
  attempts: AttemptRecord[];
}

export async function fetchAdminCourseAnalytics(
  courseId: string
): Promise<AdminCourseAnalyticsPayload> {
  const token = await getIdToken();
  const res = await apiFetch(`/api/admin/analytics/${encodeURIComponent(courseId)}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const body = (await res.json().catch(() => ({}))) as Partial<AdminCourseAnalyticsPayload> & {
    error?: string;
  };
  if (!res.ok || !body.snapshot || !body.parity) {
    throw new Error(body.error || `Failed to load course analytics (${res.status})`);
  }
  return {
    snapshot: body.snapshot,
    cachedAtMs: body.cachedAtMs ?? null,
    parity: body.parity,
    attempts: body.attempts ?? [],
  };
}

export async function recomputeCourseAnalyticsApi(
  courseId: string
): Promise<{ snapshot: CourseAnalyticsSnapshot; parity: AnalyticsParityReport }> {
  const token = await getIdToken();
  const res = await apiFetch(`/api/admin/analytics/${encodeURIComponent(courseId)}/recompute`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
  });
  const body = (await res.json().catch(() => ({}))) as {
    snapshot?: CourseAnalyticsSnapshot;
    parity?: AnalyticsParityReport;
    error?: string;
  };
  if (!res.ok || !body.snapshot || !body.parity) {
    throw new Error(body.error || `Failed to recompute analytics (${res.status})`);
  }
  return { snapshot: body.snapshot, parity: body.parity };
}

export async function seedAnalyticsDemoApi(courseId: string): Promise<{
  seededAttempts: number;
  seededDisputes: number;
  snapshot: CourseAnalyticsSnapshot;
  parity: AnalyticsParityReport;
}> {
  const token = await getIdToken();
  const res = await apiFetch(`/api/admin/analytics/${encodeURIComponent(courseId)}/seed-demo`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
  });
  const body = (await res.json().catch(() => ({}))) as {
    seededAttempts?: number;
    seededDisputes?: number;
    snapshot?: CourseAnalyticsSnapshot;
    parity?: AnalyticsParityReport;
    error?: string;
  };
  if (!res.ok || !body.snapshot || !body.parity) {
    throw new Error(body.error || `Failed to seed analytics demo (${res.status})`);
  }
  return {
    seededAttempts: body.seededAttempts ?? 0,
    seededDisputes: body.seededDisputes ?? 0,
    snapshot: body.snapshot,
    parity: body.parity,
  };
}

async function triggerAuthenticatedBlobDownload(url: string, fallbackFilename: string): Promise<void> {
  const token = await getIdToken();
  const res = await apiFetch(url, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error || `Download failed (${res.status})`);
  }
  const blob = await res.blob();
  const disposition = res.headers.get('content-disposition') ?? '';
  const match = disposition.match(/filename="([^"]+)"/);
  const filename = match?.[1] || fallbackFilename;
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
}

export async function downloadAnalyticsCsv(
  courseId: string,
  type: 'attempts' | 'items'
): Promise<void> {
  await triggerAuthenticatedBlobDownload(
    `/api/admin/analytics/${encodeURIComponent(courseId)}/export.csv?type=${type}`,
    `loom-${courseId}-${type}.csv`
  );
}

export async function downloadAnalyticsPdf(courseId: string): Promise<void> {
  await triggerAuthenticatedBlobDownload(
    `/api/admin/analytics/${encodeURIComponent(courseId)}/export.pdf`,
    `loom-${courseId}-analytics.pdf`
  );
}
