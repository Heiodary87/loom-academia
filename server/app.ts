import crypto from 'node:crypto';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { serverConfig } from './config';
import {
  createVerifyAppCheckMiddleware,
  requireAuth,
  requireRole,
  requireVerified,
  verifyBearerToken,
} from './auth';
import { commitFirestoreWriteWithUserToken, getFirestoreDocWithUserToken } from './firestoreRest';
import {
  deleteStoredImageFiles,
  getVariantFilePath,
  processAndStoreImage,
  signImageUrl,
  verifyImageSignature,
  type ImageVariantName,
} from './imageService';
import { isGeminiConfigured } from './geminiExtractor';
import {
  generateAndStoreDemoAtlasImages,
  restoreDemoAtlasImageIfMissing,
} from './demoSeedImages';
import {
  inferSourceTypeFromFilename,
  initializeImportBatchRecord,
  processImportJob,
  readLocalImportState,
  signImportUploadToken,
  validateAndPersistUploadedImportFile,
  verifyImportUploadSignature,
  verifyTaskSecretHeader,
} from './importRunner';
import { estimateImportCost } from '../shared/importValidation';
import { examEngine, ExamError } from './examEngine';
import {
  buildAnalyticsCsv,
  computeAndPersistStudentProgress,
  getCourseAnalyticsWithParity,
  recomputeAndPersistCourseAnalytics,
  resolveDisputeOnServer,
  seedAnalyticsAndDisputesDemo,
} from './analyticsEngine';
import { generateCourseAnalyticsPdf } from './pdfExport';
import {
  CreateDisputeSchema,
  POLICY_VERSION,
  ResolveDisputeSchema,
  SubmitAnswerRequestSchema,
  type ImportSourceType,
  type Role,
} from '../shared/types';

export interface CreateAppOptions {
  nodeEnv?: string;
  enforceAppCheck?: boolean;
  appCheckVerifier?: (token: string) => Promise<unknown>;
  rateLimits?: {
    apiMax?: number;
    authMax?: number;
    uploadMax?: number;
    examMax?: number;
    exportMax?: number;
    disputeMax?: number;
  };
}

export function createApp(options: CreateAppOptions = {}): express.Express {
  const app = express();
  const nodeEnv = options.nodeEnv ?? serverConfig.nodeEnv;
  const isProduction = nodeEnv === 'production';

  app.set('trust proxy', 1);

  app.use(
    helmet({
      frameguard: false,
      referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
      crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' },
      crossOriginResourcePolicy: { policy: 'cross-origin' },
      contentSecurityPolicy: {
        useDefaults: false,
        directives: {
          defaultSrc: ["'self'"],
          baseUri: ["'self'"],
          objectSrc: ["'none'"],
          formAction: ["'self'"],
          frameAncestors: [
            "'self'",
            'https://aistudio.google.com',
            'https://*.google.com',
            'https://*.googleusercontent.com',
            'https://*.run.app',
          ],
          scriptSrc: isProduction
            ? ["'self'", 'https://apis.google.com', 'https://www.google.com', 'https://www.gstatic.com']
            : [
                "'self'",
                "'unsafe-inline'",
                "'unsafe-eval'",
                'https://apis.google.com',
                'https://www.google.com',
                'https://www.gstatic.com',
              ],
          styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
          fontSrc: ["'self'", 'https://fonts.gstatic.com', 'data:'],
          imgSrc: ["'self'", 'data:', 'blob:', 'https://lh3.googleusercontent.com'],
          workerSrc: ["'self'", 'blob:'],
          manifestSrc: ["'self'"],
          frameSrc: ["'self'", 'https://*.firebaseapp.com', 'https://*.google.com'],
          connectSrc: [
            "'self'",
            'https://fonts.googleapis.com',
            'https://fonts.gstatic.com',
            'https://*.googleapis.com',
            'https://*.firebaseio.com',
            'https://*.firebaseapp.com',
            'https://identitytoolkit.googleapis.com',
            'https://securetoken.googleapis.com',
            'https://firebaseinstallations.googleapis.com',
            'https://firebaseappcheck.googleapis.com',
            'https://content-firebaseappcheck.googleapis.com',
            'https://www.google.com',
            'https://www.gstatic.com',
            'wss://*.firebaseio.com',
          ],
        },
      },
    })
  );

  app.use(
    cors((req, callback) => {
      const origin = req.headers.origin;
      if (!origin || serverConfig.corsAllowedOrigins.length === 0) {
        callback(null, { origin: true, credentials: true });
        return;
      }

      const isSameHost = (() => {
        try {
          const parsed = new URL(origin);
          const reqHost = req.get('host');
          return Boolean(reqHost && parsed.host === reqHost);
        } catch {
          return false;
        }
      })();

      const appUrl = process.env.APP_URL?.trim();
      const allowed =
        isSameHost ||
        (appUrl ? origin === appUrl : false) ||
        serverConfig.corsAllowedOrigins.includes(origin);

      callback(null, { origin: allowed, credentials: allowed });
    })
  );

  const apiLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: options.rateLimits?.apiMax ?? 180,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many requests, please try again shortly.' },
  });

  const authSensitiveLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: options.rateLimits?.authMax ?? 40,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many authentication checks, please wait a moment.' },
  });

  const uploadLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: options.rateLimits?.uploadMax ?? 30,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Upload rate limit exceeded, please wait a moment.' },
  });

  const examActionLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: options.rateLimits?.examMax ?? 60,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Exam submission rate limit reached. Slow down and retry.' },
  });

  const exportLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: options.rateLimits?.exportMax ?? 20,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Analytics export rate limit reached. Please try again in a minute.' },
  });

  const disputeLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: options.rateLimits?.disputeMax ?? 15,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Dispute submission rate limit reached. Please wait a minute.' },
  });

  app.use('/api', apiLimiter);
  app.use(
    '/api',
    createVerifyAppCheckMiddleware({
      enforce: options.enforceAppCheck,
      verifier: options.appCheckVerifier,
    })
  );
  app.use('/api', express.json({ limit: '2mb' }));

  // Health & Public Config
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, mode: 'starter-tier', timestamp: new Date().toISOString() });
  });

  app.get('/api/public/config', (_req, res) => {
    res.json({
      policyVersion: POLICY_VERSION,
      googleSignInEnabled: true,
      starterTierMode: true,
      geminiConfigured: isGeminiConfigured(),
      appCheckEnabled: Boolean(serverConfig.recaptchaSiteKey),
      appCheckEnforced: options.enforceAppCheck ?? serverConfig.enforceAppCheck,
    });
  });

  // Auth verification check (uses verifyIdToken + user's own Bearer token on Firestore REST)
  app.get('/api/auth/me', authSensitiveLimiter, requireAuth, (req, res) => {
    res.json({
      uid: req.caller!.uid,
      email: req.caller!.email,
      emailVerified: req.caller!.emailVerified,
      role: req.caller!.role,
      status: req.caller!.status,
    });
  });

  // Admin role probe (returns 403 for student tokens)
  app.get(
    '/api/admin/status',
    authSensitiveLimiter,
    requireAuth,
    requireVerified,
    requireRole('superadmin', 'admin', 'reviewer'),
    (req, res) => {
      res.json({
        authorized: true,
        role: req.caller!.role,
        uid: req.caller!.uid,
      });
    }
  );

  const SeedDemoImagesSchema = z.object({
    courseId: z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/),
  });

  app.post(
    '/api/admin/seed-demo-images',
    uploadLimiter,
    requireAuth,
    requireVerified,
    requireRole('superadmin', 'admin'),
    async (req, res) => {
      try {
        const parsed = SeedDemoImagesSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: 'Valid courseId is required.' });
          return;
        }
        const course = await getFirestoreDocWithUserToken(
          req.caller!.idToken,
          `courses/${parsed.data.courseId}`
        );
        if (!course) {
          res.status(404).json({ error: 'Course not found or access denied.' });
          return;
        }

        const images = await generateAndStoreDemoAtlasImages();
        res.status(201).json({ images });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to generate demo atlas images.';
        res.status(500).json({ error: msg });
      }
    }
  );

  // Image upload & variant processing (admin / superadmin only)
  app.post(
    '/api/images/upload',
    uploadLimiter,
    requireAuth,
    requireVerified,
    requireRole('superadmin', 'admin'),
    express.raw({
      type: ['image/png', 'image/jpeg', 'image/webp', 'application/octet-stream'],
      limit: '25mb',
    }),
    async (req, res) => {
      try {
        const courseId = String(req.headers['x-course-id'] ?? '').trim();
        if (!/^[a-zA-Z0-9_-]{1,128}$/.test(courseId)) {
          res.status(400).json({ error: 'Valid x-course-id header is required.' });
          return;
        }

        const course = await getFirestoreDocWithUserToken(req.caller!.idToken, `courses/${courseId}`);
        if (!course) {
          res.status(404).json({ error: 'Course not found or access denied.' });
          return;
        }

        const bodyBuffer = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
        const processed = await processAndStoreImage(bodyBuffer);
        res.status(201).json(processed);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Image processing failed.';
        res.status(400).json({ error: msg });
      }
    }
  );

  // Sign short-lived image URLs for authorized viewers
  const SignSchema = z.object({
    imageIds: z.array(z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/)).min(1).max(200),
  });

  app.post('/api/images/sign', requireAuth, requireVerified, async (req, res) => {
    const parsed = SignSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid imageIds list.' });
      return;
    }

    const uniqueIds = Array.from(new Set(parsed.data.imageIds));
    const urls: Record<string, Record<ImageVariantName, string>> = {};
    const missingIds: string[] = [];

    for (const imageId of uniqueIds) {
      const imgDoc = await getFirestoreDocWithUserToken(req.caller!.idToken, `images/${imageId}`);
      if (!imgDoc) {
        continue;
      }

      let exists = Boolean(await getVariantFilePath(imageId, 'display'));
      if (!exists) {
        exists = await restoreDemoAtlasImageIfMissing(imageId, imgDoc);
      }
      if (!exists) {
        missingIds.push(imageId);
      }

      urls[imageId] = {
        thumb: signImageUrl(imageId, 'thumb', req.caller!.uid),
        display: signImageUrl(imageId, 'display', req.caller!.uid),
        zoom: signImageUrl(imageId, 'zoom', req.caller!.uid),
      };
    }
    res.json({ urls, missingIds });
  });

  // Protected variant delivery (accepts short-lived HMAC signature OR Bearer token checked against Firestore rules)
  app.get('/api/images/:imageId/:variant', async (req, res) => {
    try {
      const imageId = String(req.params.imageId ?? '');
      const variant = String(req.params.variant ?? '') as ImageVariantName;
      if (!/^[a-zA-Z0-9_-]{1,128}$/.test(imageId) || !['thumb', 'display', 'zoom'].includes(variant)) {
        res.status(400).json({ error: 'Invalid image request.' });
        return;
      }

      let authorized = false;
      let bearerImgDoc: Record<string, unknown> | null = null;
      const sig = typeof req.query.sig === 'string' ? req.query.sig : '';
      const uid = typeof req.query.uid === 'string' ? req.query.uid : '';
      const exp = typeof req.query.exp === 'string' ? Number(req.query.exp) : 0;

      if (sig && uid && exp) {
        authorized = verifyImageSignature(imageId, variant, uid, exp, sig);
      } else if (req.headers.authorization?.startsWith('Bearer ')) {
        const token = req.headers.authorization.slice('Bearer '.length).trim();
        await verifyBearerToken(token);
        bearerImgDoc = await getFirestoreDocWithUserToken(token, `images/${imageId}`);
        authorized = Boolean(bearerImgDoc);
      }

      if (!authorized) {
        res.status(403).json({ error: 'Unauthorized image access.' });
        return;
      }

      let filePath = await getVariantFilePath(imageId, variant);
      if (!filePath && bearerImgDoc) {
        const restored = await restoreDemoAtlasImageIfMissing(imageId, bearerImgDoc);
        if (restored) {
          filePath = await getVariantFilePath(imageId, variant);
        }
      }
      if (!filePath) {
        res.status(404).json({ error: 'Image variant not found.' });
        return;
      }

      res.setHeader('Content-Type', 'image/webp');
      res.setHeader('Cache-Control', 'private, max-age=300');
      res.sendFile(filePath);
    } catch {
      res.status(403).json({ error: 'Unauthorized image access.' });
    }
  });

  // Safe image file cleanup (only when Firestore doc is deleted / refCount == 0)
  app.delete(
    '/api/images/:imageId/files',
    requireAuth,
    requireVerified,
    requireRole('superadmin', 'admin'),
    async (req, res) => {
      try {
        const imageId = String(req.params.imageId ?? '');
        if (!/^[a-zA-Z0-9_-]{1,128}$/.test(imageId)) {
          res.status(400).json({ error: 'Invalid image ID.' });
          return;
        }
        const existing = await getFirestoreDocWithUserToken(req.caller!.idToken, `images/${imageId}`);
        if (existing && Number(existing.refCount ?? 0) > 0) {
          res.status(409).json({ error: 'Cannot delete files for an image still referenced by questions.' });
          return;
        }
        await deleteStoredImageFiles(imageId);
        res.json({ deleted: true });
      } catch {
        res.status(500).json({ error: 'Failed to clean up image files.' });
      }
    }
  );

  // --- Phase 3: Document Ingestion & Cloud Tasks Job Runner ---

  const SignImportUploadSchema = z.object({
    courseId: z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/),
    filename: z.string().trim().min(1).max(255),
    bytes: z.number().int().min(1).max(serverConfig.maxImportBytes),
    companionFilename: z.string().trim().min(1).max(255).optional(),
    companionBytes: z.number().int().min(1).max(serverConfig.maxImportBytes).optional(),
  });

  app.post(
    '/api/imports/sign-upload',
    uploadLimiter,
    requireAuth,
    requireVerified,
    requireRole('superadmin', 'admin'),
    async (req, res) => {
      const parsed = SignImportUploadSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid upload sign request.' });
        return;
      }

      const { courseId, filename, bytes, companionFilename } = parsed.data;
      const sourceType = inferSourceTypeFromFilename(filename);
      if (!sourceType) {
        res.status(400).json({
          error: 'Unsupported document type. Allowed formats: PDF, DOCX, PPTX, CSV, or ZIP package.',
        });
        return;
      }

      if (companionFilename && !companionFilename.toLowerCase().endsWith('.zip')) {
        res.status(400).json({ error: 'Companion figure archive must be a .zip file.' });
        return;
      }

      const course = await getFirestoreDocWithUserToken(req.caller!.idToken, `courses/${courseId}`);
      if (!course) {
        res.status(404).json({ error: 'Course not found or access denied.' });
        return;
      }

      const importId = `imp_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
      const primarySigned = signImportUploadToken({
        importId,
        courseId,
        uid: req.caller!.uid,
        filename,
        sourceType,
        maxBytes: serverConfig.maxImportBytes,
        kind: 'primary',
      });

      const companionSigned = companionFilename
        ? signImportUploadToken({
            importId,
            courseId,
            uid: req.caller!.uid,
            filename: companionFilename,
            sourceType: 'csv_zip',
            maxBytes: serverConfig.maxImportBytes,
            kind: 'companion',
          })
        : null;

      const roughUnits =
        sourceType === 'csv_zip'
          ? Math.max(1, Math.round(bytes / 200))
          : Math.max(1, Math.ceil(bytes / 85_000));
      const initialCostEstimate = estimateImportCost({
        sourceType,
        bytes,
        unitCount: Math.min(80, roughUnits),
        model: serverConfig.geminiModel,
      });

      res.status(201).json({
        importId,
        sourceType,
        uploadUrl: primarySigned.uploadUrl,
        companionUploadUrl: companionSigned?.uploadUrl ?? null,
        maxBytes: serverConfig.maxImportBytes,
        geminiConfigured: isGeminiConfigured(),
        initialCostEstimate,
      });
    }
  );

  app.post(
    '/api/imports/upload-file',
    uploadLimiter,
    requireAuth,
    requireVerified,
    requireRole('superadmin', 'admin'),
    express.raw({ type: '*/*', limit: '52mb' }),
    async (req, res) => {
      try {
        const importId = String(req.query.importId ?? '');
        const courseId = String(req.query.courseId ?? '');
        const filename = String(req.query.filename ?? '');
        const sourceType = String(req.query.sourceType ?? '') as ImportSourceType;
        const maxBytes = Number(req.query.maxBytes ?? 0);
        const kind = String(req.query.kind ?? 'primary') as 'primary' | 'companion';
        const exp = Number(req.query.exp ?? 0);
        const sig = String(req.query.sig ?? '');

        if (
          !/^[a-zA-Z0-9_-]{1,128}$/.test(importId) ||
          !/^[a-zA-Z0-9_-]{1,128}$/.test(courseId) ||
          !['primary', 'companion'].includes(kind)
        ) {
          res.status(400).json({ error: 'Invalid signed upload parameters.' });
          return;
        }

        const validSig = verifyImportUploadSignature(
          {
            importId,
            courseId,
            uid: req.caller!.uid,
            filename,
            sourceType,
            maxBytes,
            kind,
            exp,
          },
          sig
        );
        if (!validSig) {
          res.status(403).json({ error: 'Signed upload URL is invalid or expired.' });
          return;
        }

        const course = await getFirestoreDocWithUserToken(req.caller!.idToken, `courses/${courseId}`);
        if (!course) {
          res.status(404).json({ error: 'Course not found or access denied.' });
          return;
        }

        const buffer = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
        const persisted = await validateAndPersistUploadedImportFile({
          importId,
          courseId,
          uid: req.caller!.uid,
          filename,
          kind,
          buffer,
        });

        res.status(201).json({
          importId,
          kind,
          bytes: persisted.bytes,
          sha256: persisted.sha256,
          sourceType: persisted.sourceType,
          detectedMime: persisted.detectedMime,
          estimatedUnits: persisted.estimatedUnits,
          costEstimate: persisted.costEstimate,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Document validation failed.';
        res.status(400).json({ error: msg });
      }
    }
  );

  function dispatchImportWorkerTask(payload: { importId: string; uid: string; idToken: string }): void {
    const targetUrl =
      process.env.CLOUD_TASKS_TARGET_URL?.trim() ||
      `http://127.0.0.1:${serverConfig.port}/api/tasks/process-import`;

    const taskName = `task_${payload.importId}_${Date.now()}`;
    void fetch(targetUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-CloudTasks-TaskName': taskName,
        'X-Task-Secret': serverConfig.taskSharedSecret,
      },
      body: JSON.stringify(payload),
    }).catch((err) => {
      console.error('Failed dispatching Cloud Task import worker:', err);
    });
  }

  app.post(
    '/api/imports/:importId/start',
    uploadLimiter,
    requireAuth,
    requireVerified,
    requireRole('superadmin', 'admin'),
    async (req, res) => {
      try {
        const importId = String(req.params.importId ?? '');
        if (!/^[a-zA-Z0-9_-]{1,128}$/.test(importId)) {
          res.status(400).json({ error: 'Invalid importId.' });
          return;
        }

        const batch = await initializeImportBatchRecord({
          importId,
          idToken: req.caller!.idToken,
          uid: req.caller!.uid,
        });

        dispatchImportWorkerTask({
          importId,
          uid: req.caller!.uid,
          idToken: req.caller!.idToken,
        });

        res.status(202).json({ batch });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to start import job.';
        res.status(400).json({ error: msg });
      }
    }
  );

  app.post(
    '/api/imports/:importId/retry',
    uploadLimiter,
    requireAuth,
    requireVerified,
    requireRole('superadmin', 'admin'),
    async (req, res) => {
      try {
        const importId = String(req.params.importId ?? '');
        if (!/^[a-zA-Z0-9_-]{1,128}$/.test(importId)) {
          res.status(400).json({ error: 'Invalid importId.' });
          return;
        }

        const batch = await initializeImportBatchRecord({
          importId,
          idToken: req.caller!.idToken,
          uid: req.caller!.uid,
        });

        dispatchImportWorkerTask({
          importId,
          uid: req.caller!.uid,
          idToken: req.caller!.idToken,
        });

        res.status(202).json({ batch });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to retry import job.';
        res.status(400).json({ error: msg });
      }
    }
  );

  app.get(
    '/api/imports/:importId/state',
    requireAuth,
    requireVerified,
    requireRole('superadmin', 'admin', 'reviewer'),
    async (req, res) => {
      const importId = String(req.params.importId ?? '');
      if (!/^[a-zA-Z0-9_-]{1,128}$/.test(importId)) {
        res.status(400).json({ error: 'Invalid importId.' });
        return;
      }
      const [remote, local] = await Promise.all([
        getFirestoreDocWithUserToken(req.caller!.idToken, `imports/${importId}`),
        readLocalImportState(importId),
      ]);
      if (!remote && !local) {
        res.status(404).json({ error: 'Import state not found.' });
        return;
      }
      res.json({ batch: remote ?? local, checkpoint: local });
    }
  );

  const TaskProcessSchema = z.object({
    importId: z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/),
    uid: z.string().min(1).max(128).optional(),
    idToken: z.string().min(10).optional(),
  });

  app.post('/api/tasks/process-import', async (req, res) => {
    try {
      const parsed = TaskProcessSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid task payload.' });
        return;
      }

      const taskSecretHeader = req.get('X-Task-Secret');
      const authHeader = req.headers.authorization;
      const isTaskAuthorized = verifyTaskSecretHeader(taskSecretHeader);

      let callerIdToken = parsed.data.idToken ?? '';
      let callerUid = parsed.data.uid ?? '';

      if (authHeader?.startsWith('Bearer ')) {
        callerIdToken = authHeader.slice('Bearer '.length).trim();
      }

      if (!callerIdToken) {
        res.status(401).json({ error: 'Missing execution authorization token.' });
        return;
      }

      const decoded = await verifyBearerToken(callerIdToken);
      if (!decoded.email_verified) {
        res.status(403).json({ error: 'Email verification is required.' });
        return;
      }

      if (!isTaskAuthorized) {
        const email = (decoded.email ?? '').trim().toLowerCase();
        const profile = await getFirestoreDocWithUserToken(callerIdToken, `users/${decoded.uid}`);
        const role: Role =
          email === serverConfig.superadminEmail
            ? 'superadmin'
            : ((profile?.role as Role | undefined) ?? 'student');
        if (role !== 'superadmin' && role !== 'admin') {
          res.status(403).json({ error: 'Insufficient permissions to invoke task worker.' });
          return;
        }
      }

      callerUid = decoded.uid;
      const result = await processImportJob({
        importId: parsed.data.importId,
        idToken: callerIdToken,
        uid: callerUid,
      });

      res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Task execution failed.';
      res.status(500).json({ error: msg });
    }
  });

  // --- Phase 5: Exam Engine, Server Timing, Key Vault Sync & Marking ---

  const SyncAnswerKeysSchema = z.object({
    courseId: z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/),
    questionIds: z.array(z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/)).max(200).optional(),
  });

  app.post(
    '/api/admin/sync-answer-keys',
    requireAuth,
    requireVerified,
    requireRole('superadmin', 'admin', 'reviewer'),
    async (req, res) => {
      try {
        const parsed = SyncAnswerKeysSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: 'Valid courseId is required.' });
          return;
        }
        const result = await examEngine.syncCourseVaultWithStaffToken({
          staffIdToken: req.caller!.idToken,
          courseId: parsed.data.courseId,
          questionIds: parsed.data.questionIds,
        });
        res.json(result);
      } catch (err) {
        if (err instanceof ExamError) {
          res.status(err.statusCode).json({ error: err.message });
          return;
        }
        res.status(500).json({ error: err instanceof Error ? err.message : 'Key sync failed.' });
      }
    }
  );

  app.get('/api/student/attempts', requireAuth, requireVerified, async (req, res) => {
    try {
      const courseId = typeof req.query.courseId === 'string' ? req.query.courseId.trim() : undefined;
      const attempts = await examEngine.listUserAttempts(req.caller!, courseId || undefined);
      res.json({ attempts });
    } catch (err) {
      if (err instanceof ExamError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to list attempts.' });
    }
  });

  const CreateAttemptSchema = z.object({
    assessmentId: z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/),
  });

  app.post('/api/attempts', examActionLimiter, requireAuth, requireVerified, async (req, res) => {
    try {
      const parsed = CreateAttemptSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Valid assessmentId is required.' });
        return;
      }
      const state = await examEngine.createOrResumeAttempt(req.caller!, parsed.data.assessmentId);
      res.status(201).json({ state });
    } catch (err) {
      if (err instanceof ExamError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to start attempt.' });
    }
  });

  app.get('/api/attempts/:attemptId/state', requireAuth, requireVerified, async (req, res) => {
    try {
      const attemptId = String(req.params.attemptId ?? '');
      const state = await examEngine.serveAttemptState(attemptId, req.caller!);
      res.json({ state });
    } catch (err) {
      if (err instanceof ExamError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load attempt state.' });
    }
  });

  app.post(
    '/api/attempts/:attemptId/answer',
    examActionLimiter,
    requireAuth,
    requireVerified,
    async (req, res) => {
      try {
        const attemptId = String(req.params.attemptId ?? '');
        const parsed = SubmitAnswerRequestSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid answer payload.' });
          return;
        }
        const result = await examEngine.submitAttemptAnswer(attemptId, req.caller!, parsed.data);
        res.status(result.accepted ? 200 : 409).json(result);
      } catch (err) {
        if (err instanceof ExamError) {
          res.status(err.statusCode).json({ error: err.message });
          return;
        }
        res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to record answer.' });
      }
    }
  );

  app.post(
    '/api/attempts/:attemptId/finish',
    examActionLimiter,
    requireAuth,
    requireVerified,
    async (req, res) => {
      try {
        const attemptId = String(req.params.attemptId ?? '');
        const results = await examEngine.finishAttempt(attemptId, req.caller!);
        res.json({ results });
      } catch (err) {
        if (err instanceof ExamError) {
          res.status(err.statusCode).json({ error: err.message });
          return;
        }
        res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to finish attempt.' });
      }
    }
  );

  app.get('/api/attempts/:attemptId/results', requireAuth, requireVerified, async (req, res) => {
    try {
      const attemptId = String(req.params.attemptId ?? '');
      const results = await examEngine.getAttemptResults(attemptId, req.caller!);
      res.json({ results });
    } catch (err) {
      if (err instanceof ExamError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load results.' });
    }
  });

  // --- Phase 6: Revision, Progress, Disputes, Rescoring & Analytics ---

  const RevisionSessionSchema = z.object({
    courseId: z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/),
    questionIds: z.array(z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/)).min(1).max(60),
  });

  app.post('/api/student/revision/session', requireAuth, requireVerified, async (req, res) => {
    try {
      const parsed = RevisionSessionSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Valid courseId and questionIds are required.' });
        return;
      }
      const stations = await examEngine.serveRevisionSession({
        caller: req.caller!,
        courseId: parsed.data.courseId,
        questionIds: parsed.data.questionIds,
      });
      res.json({ stations });
    } catch (err) {
      if (err instanceof ExamError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load revision set.' });
    }
  });

  const RevisionCheckSchema = z.object({
    courseId: z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/),
    questionId: z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/),
    version: z.number().int().min(1).optional(),
    answers: z.record(z.string().max(16), z.string().max(1000)).default({}),
  });

  app.post('/api/student/revision/check', requireAuth, requireVerified, async (req, res) => {
    try {
      const parsed = RevisionCheckSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Valid revision answer payload is required.' });
        return;
      }
      const result = await examEngine.checkRevisionAnswer({
        caller: req.caller!,
        courseId: parsed.data.courseId,
        questionId: parsed.data.questionId,
        version: parsed.data.version,
        answers: parsed.data.answers,
      });
      res.json({ result });
    } catch (err) {
      if (err instanceof ExamError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      res.status(500).json({ error: err instanceof Error ? err.message : 'Revision check failed.' });
    }
  });

  app.get('/api/student/progress/:courseId', requireAuth, requireVerified, async (req, res) => {
    try {
      const courseId = String(req.params.courseId ?? '');
      if (!/^[a-zA-Z0-9_-]{1,128}$/.test(courseId)) {
        res.status(400).json({ error: 'Valid courseId is required.' });
        return;
      }
      const progress = await computeAndPersistStudentProgress({
        caller: req.caller!,
        courseId,
      });
      res.json({ progress });
    } catch (err) {
      if (err instanceof ExamError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to compute progress.' });
    }
  });

  app.post('/api/student/disputes', disputeLimiter, requireAuth, requireVerified, async (req, res) => {
    try {
      const parsed = CreateDisputeSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid dispute payload.' });
        return;
      }
      const data = parsed.data;
      const disputeId = `disp_${crypto.randomUUID().replace(/-/g, '')}`;
      await commitFirestoreWriteWithUserToken(req.caller!.idToken, {
        mode: 'create',
        docPath: `disputes/${disputeId}`,
        data: {
          courseId: data.courseId,
          questionId: data.questionId,
          version: data.version,
          ...(data.attemptId ? { attemptId: data.attemptId } : {}),
          ...(data.stationIndex !== undefined ? { stationIndex: data.stationIndex } : {}),
          ...(data.partKey ? { partKey: data.partKey } : {}),
          kind: data.kind,
          reason: data.reason,
          studentUid: req.caller!.uid,
          studentEmail: req.caller!.email,
          ...(data.studentAnswer ? { studentAnswer: data.studentAnswer } : {}),
          ...(data.proposedTerm ? { proposedTerm: data.proposedTerm } : {}),
          explanation: data.explanation,
          status: 'open',
        },
        serverTimestampFields: ['createdAt', 'updatedAt'],
      });
      res.status(201).json({ disputeId, status: 'open' });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to submit dispute.' });
    }
  });

  app.get(
    '/api/admin/analytics/:courseId',
    requireAuth,
    requireVerified,
    requireRole('superadmin', 'admin', 'reviewer'),
    async (req, res) => {
      try {
        const courseId = String(req.params.courseId ?? '');
        if (!/^[a-zA-Z0-9_-]{1,128}$/.test(courseId)) {
          res.status(400).json({ error: 'Valid courseId is required.' });
          return;
        }
        const result = await getCourseAnalyticsWithParity({ caller: req.caller!, courseId });
        res.json({
          snapshot: result.snapshot,
          cachedAtMs: result.cachedSnapshot?.computedAtMs ?? null,
          parity: result.parity,
          attempts: result.attempts,
        });
      } catch (err) {
        if (err instanceof ExamError) {
          res.status(err.statusCode).json({ error: err.message });
          return;
        }
        res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load analytics.' });
      }
    }
  );

  app.post(
    '/api/admin/analytics/:courseId/recompute',
    exportLimiter,
    requireAuth,
    requireVerified,
    requireRole('superadmin', 'admin', 'reviewer'),
    async (req, res) => {
      try {
        const courseId = String(req.params.courseId ?? '');
        if (!/^[a-zA-Z0-9_-]{1,128}$/.test(courseId)) {
          res.status(400).json({ error: 'Valid courseId is required.' });
          return;
        }
        const result = await recomputeAndPersistCourseAnalytics({ caller: req.caller!, courseId });
        res.json({
          snapshot: result.snapshot,
          parity: result.parity,
        });
      } catch (err) {
        if (err instanceof ExamError) {
          res.status(err.statusCode).json({ error: err.message });
          return;
        }
        res.status(500).json({ error: err instanceof Error ? err.message : 'Recompute failed.' });
      }
    }
  );

  app.post(
    '/api/admin/analytics/:courseId/seed-demo',
    exportLimiter,
    requireAuth,
    requireVerified,
    requireRole('superadmin', 'admin'),
    async (req, res) => {
      try {
        const courseId = String(req.params.courseId ?? '');
        if (!/^[a-zA-Z0-9_-]{1,128}$/.test(courseId)) {
          res.status(400).json({ error: 'Valid courseId is required.' });
          return;
        }
        const result = await seedAnalyticsAndDisputesDemo({ caller: req.caller!, courseId });
        res.status(201).json(result);
      } catch (err) {
        if (err instanceof ExamError) {
          res.status(err.statusCode).json({ error: err.message });
          return;
        }
        res.status(500).json({ error: err instanceof Error ? err.message : 'Analytics demo seed failed.' });
      }
    }
  );

  app.get(
    '/api/admin/analytics/:courseId/export.csv',
    exportLimiter,
    requireAuth,
    requireVerified,
    requireRole('superadmin', 'admin', 'reviewer'),
    async (req, res) => {
      try {
        const courseId = String(req.params.courseId ?? '');
        if (!/^[a-zA-Z0-9_-]{1,128}$/.test(courseId)) {
          res.status(400).json({ error: 'Valid courseId is required.' });
          return;
        }
        const type = req.query.type === 'items' ? 'items' : 'attempts';
        const result = await getCourseAnalyticsWithParity({ caller: req.caller!, courseId });
        const csv = buildAnalyticsCsv({
          type,
          attempts: result.attempts,
          snapshot: result.snapshot,
        });
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader(
          'Content-Disposition',
          `attachment; filename="loom-${courseId}-${type}-${Date.now()}.csv"`
        );
        res.send(csv);
      } catch (err) {
        res.status(500).json({ error: err instanceof Error ? err.message : 'CSV export failed.' });
      }
    }
  );

  app.get(
    '/api/admin/analytics/:courseId/export.pdf',
    exportLimiter,
    requireAuth,
    requireVerified,
    requireRole('superadmin', 'admin', 'reviewer'),
    async (req, res) => {
      try {
        const courseId = String(req.params.courseId ?? '');
        if (!/^[a-zA-Z0-9_-]{1,128}$/.test(courseId)) {
          res.status(400).json({ error: 'Valid courseId is required.' });
          return;
        }
        const [courseDoc, result] = await Promise.all([
          getFirestoreDocWithUserToken(req.caller!.idToken, `courses/${courseId}`),
          getCourseAnalyticsWithParity({ caller: req.caller!, courseId }),
        ]);
        const pdfBuffer = generateCourseAnalyticsPdf({
          courseName: String(courseDoc?.name ?? courseId),
          courseCode: typeof courseDoc?.code === 'string' ? courseDoc.code : undefined,
          snapshot: result.snapshot,
        });
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader(
          'Content-Disposition',
          `attachment; filename="loom-${courseId}-analytics-${Date.now()}.pdf"`
        );
        res.send(pdfBuffer);
      } catch (err) {
        res.status(500).json({ error: err instanceof Error ? err.message : 'PDF export failed.' });
      }
    }
  );

  app.post(
    '/api/admin/disputes/:disputeId/resolve',
    requireAuth,
    requireVerified,
    requireRole('superadmin', 'admin', 'reviewer'),
    async (req, res) => {
      try {
        const disputeId = String(req.params.disputeId ?? '');
        const parsed = ResolveDisputeSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid resolution payload.' });
          return;
        }
        const outcome = await resolveDisputeOnServer({
          caller: req.caller!,
          disputeId,
          input: parsed.data,
        });
        res.json(outcome);
      } catch (err) {
        if (err instanceof ExamError) {
          res.status(err.statusCode).json({ error: err.message });
          return;
        }
        res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to resolve dispute.' });
      }
    }
  );

  // API 404 handler
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API route not found.' });
  });

  return app;
}
