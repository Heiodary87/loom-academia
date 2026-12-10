import path from 'node:path';
import crypto from 'node:crypto';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { serverConfig } from './config';
import { requireAuth, requireRole, requireVerified, verifyBearerToken } from './auth';
import { getFirestoreDocWithUserToken } from './firestoreRest';
import {
  deleteStoredImageFiles,
  getVariantFilePath,
  processAndStoreImage,
  signImageUrl,
  verifyImageSignature,
  type ImageVariantName,
} from './imageService';
import { isGeminiConfigured } from './geminiExtractor';
import { generateAndStoreDemoAtlasImages } from './demoSeedImages';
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
import { POLICY_VERSION, type ImportSourceType, type Role } from '../shared/types';

const app = express();

app.set('trust proxy', 1);

app.use(
  helmet({
    frameguard: false,
    contentSecurityPolicy: false,
    crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' },
    crossOriginResourcePolicy: { policy: 'cross-origin' },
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
  max: 180,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests, please try again shortly.' },
});

const uploadLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Upload rate limit exceeded, please wait a moment.' },
});

app.use('/api', apiLimiter);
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
  });
});

// Auth verification check (uses verifyIdToken + user's own Bearer token on Firestore REST)
app.get('/api/auth/me', requireAuth, (req, res) => {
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
  express.raw({ type: ['image/png', 'image/jpeg', 'image/webp', 'application/octet-stream'], limit: '25mb' }),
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
  imageIds: z.array(z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/)).min(1).max(30),
});

app.post('/api/images/sign', requireAuth, requireVerified, async (req, res) => {
  const parsed = SignSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid imageIds list.' });
    return;
  }

  const urls: Record<string, Record<ImageVariantName, string>> = {};
  for (const imageId of parsed.data.imageIds) {
    const imgDoc = await getFirestoreDocWithUserToken(req.caller!.idToken, `images/${imageId}`);
    if (!imgDoc) {
      continue;
    }
    urls[imageId] = {
      thumb: signImageUrl(imageId, 'thumb', req.caller!.uid),
      display: signImageUrl(imageId, 'display', req.caller!.uid),
      zoom: signImageUrl(imageId, 'zoom', req.caller!.uid),
    };
  }
  res.json({ urls });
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
    const sig = typeof req.query.sig === 'string' ? req.query.sig : '';
    const uid = typeof req.query.uid === 'string' ? req.query.uid : '';
    const exp = typeof req.query.exp === 'string' ? Number(req.query.exp) : 0;

    if (sig && uid && exp) {
      authorized = verifyImageSignature(imageId, variant, uid, exp, sig);
    } else if (req.headers.authorization?.startsWith('Bearer ')) {
      const token = req.headers.authorization.slice('Bearer '.length).trim();
      await verifyBearerToken(token);
      const imgDoc = await getFirestoreDocWithUserToken(token, `images/${imageId}`);
      authorized = Boolean(imgDoc);
    }

    if (!authorized) {
      res.status(403).json({ error: 'Unauthorized image access.' });
      return;
    }

    const filePath = await getVariantFilePath(imageId, variant);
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

    const roughUnits = sourceType === 'csv_zip' ? Math.max(1, Math.round(bytes / 200)) : Math.max(1, Math.ceil(bytes / 85_000));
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

// API 404 handler
app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'API route not found.' });
});

async function startServer() {
  if (serverConfig.nodeEnv !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      configFile: path.resolve(process.cwd(), 'vite.config.ts'),
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const webDist = path.resolve(process.cwd(), 'dist', 'web');
    app.use(express.static(webDist));
    app.use((_req, res) => {
      res.sendFile(path.join(webDist, 'index.html'));
    });
  }

  app.listen(serverConfig.port, serverConfig.host, () => {
    console.log(`Loom Academia listening on http://${serverConfig.host}:${serverConfig.port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start Loom Academia server:', err);
  process.exit(1);
});
