import type { Request, Response, NextFunction } from 'express';
import { getApps, getApp, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { firebaseConfig, serverConfig } from './config';
import { getFirestoreDocWithUserToken } from './firestoreRest';
import type { Role, UserStatus } from '../shared/types';

const adminApp = getApps().length
  ? getApp()
  : initializeApp({
      projectId: firebaseConfig.projectId,
    });

export interface AuthenticatedCaller {
  uid: string;
  email: string;
  emailVerified: boolean;
  role: Role;
  status: UserStatus;
  idToken: string;
}

declare module 'express-serve-static-core' {
  interface Request {
    caller?: AuthenticatedCaller;
  }
}

export async function verifyBearerToken(idToken: string) {
  return getAuth(adminApp).verifyIdToken(idToken);
}

export async function requireAuth(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const idToken = authHeader.slice('Bearer '.length).trim();
    if (!idToken) {
      res.status(401).json({ error: 'Invalid authentication token.' });
      return;
    }

    const decoded = await verifyBearerToken(idToken);
    const email = (decoded.email ?? '').trim().toLowerCase();
    const emailVerified = Boolean(decoded.email_verified);

    const profile = await getFirestoreDocWithUserToken(idToken, `users/${decoded.uid}`);
    const status = (profile?.status as UserStatus | undefined) ?? 'active';
    if (status === 'suspended') {
      res.status(403).json({ error: 'Account is suspended.' });
      return;
    }

    let role: Role = (profile?.role as Role | undefined) ?? 'student';
    if (emailVerified && email === serverConfig.superadminEmail) {
      role = 'superadmin';
    }

    req.caller = {
      uid: decoded.uid,
      email,
      emailVerified,
      role,
      status,
      idToken,
    };
    next();
  } catch {
    res.status(401).json({ error: 'Invalid or expired authentication token.' });
  }
}

export function requireVerified(req: Request, res: Response, next: NextFunction): void {
  if (!req.caller) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  if (!req.caller.emailVerified) {
    res.status(403).json({ error: 'Email verification is required.' });
    return;
  }
  next();
}

export function requireRole(...allowed: Role[]) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.caller) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    if (!allowed.includes(req.caller.role)) {
      res.status(403).json({ error: 'Insufficient permissions for this resource.' });
      return;
    }
    next();
  };
}
