import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export interface FirebaseAppletConfig {
  projectId: string;
  appId: string;
  apiKey: string;
  authDomain: string;
  firestoreDatabaseId: string;
  storageBucket: string;
  messagingSenderId: string;
  recaptchaSiteKey?: string;
}

function loadFirebaseConfig(): FirebaseAppletConfig {
  const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
  if (!fs.existsSync(configPath)) {
    throw new Error('firebase-applet-config.json not found in workspace root.');
  }
  const raw = JSON.parse(fs.readFileSync(configPath, 'utf8')) as FirebaseAppletConfig;
  if (!raw.projectId || raw.projectId === 'remixed-project-id') {
    throw new Error('Firebase is not configured with a valid projectId.');
  }
  return raw;
}

export const firebaseConfig = loadFirebaseConfig();

const PROHIBITED_MODELS = new Set([
  'gemini-1.5-flash',
  'gemini-1.5-pro',
  'gemini-pro',
  'gemini-2.0-flash',
  'gemini-2.0-pro',
  'gemini-2.0-flash-thinking',
]);

export function resolveActiveGeminiModel(raw?: string): string {
  const candidate = (raw ?? process.env.GEMINI_MODEL ?? '').trim();
  if (candidate && candidate.startsWith('gemini-') && !PROHIBITED_MODELS.has(candidate)) {
    return candidate;
  }
  return 'gemini-4-hydrogen';
}

function loadOrCreateRuntimeSecrets(): { imageTokenSecret: string; taskSharedSecret: string } {
  const envImage = process.env.IMAGE_TOKEN_SECRET?.trim();
  const envTask = process.env.TASK_SHARED_SECRET?.trim();
  if (envImage && envTask) {
    return { imageTokenSecret: envImage, taskSharedSecret: envTask };
  }

  const secretFile = path.resolve(process.cwd(), 'data', '.runtime-secrets.json');
  try {
    if (fs.existsSync(secretFile)) {
      const parsed = JSON.parse(fs.readFileSync(secretFile, 'utf8')) as {
        imageTokenSecret?: string;
        taskSharedSecret?: string;
      };
      if (parsed.imageTokenSecret && parsed.taskSharedSecret) {
        return {
          imageTokenSecret: envImage || parsed.imageTokenSecret,
          taskSharedSecret: envTask || parsed.taskSharedSecret,
        };
      }
    }
  } catch {
    // Regenerate cleanly if unreadable
  }

  const generated = {
    imageTokenSecret: envImage || crypto.randomBytes(32).toString('hex'),
    taskSharedSecret: envTask || crypto.randomBytes(32).toString('hex'),
  };
  try {
    fs.mkdirSync(path.dirname(secretFile), { recursive: true });
    fs.writeFileSync(secretFile, JSON.stringify(generated, null, 2), { mode: 0o600 });
  } catch {
    // Non-fatal in read-only test environments
  }
  return generated;
}

const runtimeSecrets = loadOrCreateRuntimeSecrets();

export const serverConfig = {
  port: Number(process.env.PORT || 3000),
  host: '0.0.0.0',
  nodeEnv: process.env.NODE_ENV || 'development',
  superadminEmail: (process.env.SUPERADMIN_EMAIL || 'obadohenry87@gmail.com').trim().toLowerCase(),
  corsAllowedOrigins: (process.env.CORS_ALLOWED_ORIGINS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
  imageTokenSecret: runtimeSecrets.imageTokenSecret,
  taskSharedSecret: runtimeSecrets.taskSharedSecret,
  cloudTasksAudience: process.env.CLOUD_TASKS_OIDC_AUDIENCE || '',
  uploadBaseDir: path.resolve(process.cwd(), 'data', 'uploads', 'images'),
  importUploadBaseDir: path.resolve(process.cwd(), 'data', 'uploads', 'imports'),
  examVaultBaseDir: path.resolve(process.cwd(), 'data', 'exam-vault'),
  maxImageBytes: 20 * 1024 * 1024,
  maxImportBytes: 50 * 1024 * 1024,
  geminiApiKey: process.env.GEMINI_API_KEY || '',
  geminiModel: resolveActiveGeminiModel(),
  recaptchaSiteKey: (
    process.env.VITE_RECAPTCHA_SITE_KEY ||
    process.env.RECAPTCHA_SITE_KEY ||
    firebaseConfig.recaptchaSiteKey ||
    ''
  ).trim(),
  enforceAppCheck: process.env.APP_CHECK_ENFORCE === 'true',
};



