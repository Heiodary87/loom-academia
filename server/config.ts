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

export const serverConfig = {
  port: Number(process.env.PORT || 3000),
  host: '0.0.0.0',
  nodeEnv: process.env.NODE_ENV || 'development',
  superadminEmail: (process.env.SUPERADMIN_EMAIL || 'obadohenry87@gmail.com').trim().toLowerCase(),
  corsAllowedOrigins: (process.env.CORS_ALLOWED_ORIGINS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
  imageTokenSecret: process.env.IMAGE_TOKEN_SECRET || crypto.randomBytes(32).toString('hex'),
  taskSharedSecret: process.env.TASK_SHARED_SECRET || crypto.randomBytes(32).toString('hex'),
  cloudTasksAudience: process.env.CLOUD_TASKS_OIDC_AUDIENCE || '',
  uploadBaseDir: path.resolve(process.cwd(), 'data', 'uploads', 'images'),
  importUploadBaseDir: path.resolve(process.cwd(), 'data', 'uploads', 'imports'),
  maxImageBytes: 20 * 1024 * 1024,
  maxImportBytes: 50 * 1024 * 1024,
  geminiApiKey: process.env.GEMINI_API_KEY || '',
  geminiModel: resolveActiveGeminiModel(),
};

