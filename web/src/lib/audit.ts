import { doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { db } from './firestoreDb';
import { handleFirestoreError, OperationType } from './firestoreErrors';
import type { Role } from '@shared/types';

function makeLogId(): string {
  return `log_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

export async function writeAuditLog(params: {
  actorUid: string;
  actorEmail?: string;
  actorRole: Role;
  action: string;
  targetType: string;
  targetId: string;
  before?: Record<string, unknown>;
  after?: Record<string, unknown>;
}): Promise<void> {
  const id = makeLogId();
  const path = `auditLogs/${id}`;
  try {
    await setDoc(doc(db, 'auditLogs', id), {
      actorUid: params.actorUid,
      ...(params.actorEmail ? { actorEmail: params.actorEmail } : {}),
      actorRole: params.actorRole,
      action: params.action,
      targetType: params.targetType,
      targetId: params.targetId,
      ...(params.before ? { before: params.before } : {}),
      ...(params.after ? { after: params.after } : {}),
      at: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}
