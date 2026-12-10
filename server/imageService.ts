import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import sharp from 'sharp';
import { fileTypeFromBuffer } from 'file-type';
import { serverConfig } from './config';

const ALLOWED_IMAGE_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp']);
const SAFE_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;

export type ImageVariantName = 'thumb' | 'display' | 'zoom';

export interface ProcessedImageResult {
  imageId: string;
  originalPath: string;
  variants: Record<ImageVariantName, string>;
  width: number;
  height: number;
  bytes: number;
  mime: string;
  sha256: string;
  phash: string;
}

function resolveConfinedPath(baseDir: string, ...segments: string[]): string {
  const base = path.resolve(baseDir);
  const resolved = path.resolve(base, ...segments);
  if (!resolved.startsWith(base + path.sep)) {
    throw new Error('Invalid storage path');
  }
  return resolved;
}

async function computeDifferenceHash(buffer: Buffer): Promise<string> {
  const { data } = await sharp(buffer)
    .grayscale()
    .resize(9, 8, { fit: 'fill' })
    .raw()
    .toBuffer({ resolveWithObject: true });

  let bits = '';
  for (let row = 0; row < 8; row++) {
    for (let col = 0; col < 8; col++) {
      const left = data[row * 9 + col] ?? 0;
      const right = data[row * 9 + col + 1] ?? 0;
      bits += left > right ? '1' : '0';
    }
  }
  return BigInt('0b' + bits).toString(16).padStart(16, '0');
}

export async function processAndStoreImage(
  buffer: Buffer,
  providedId?: string
): Promise<ProcessedImageResult> {
  if (!buffer || buffer.length === 0) {
    throw new Error('Image payload is empty.');
  }
  if (buffer.length > serverConfig.maxImageBytes) {
    throw new Error(`Image exceeds ${Math.round(serverConfig.maxImageBytes / (1024 * 1024))} MB limit.`);
  }

  const detected = await fileTypeFromBuffer(buffer);
  if (!detected || !ALLOWED_IMAGE_MIMES.has(detected.mime)) {
    throw new Error('Unsupported file signature. Only valid PNG, JPEG, and WebP images are permitted.');
  }

  const imageId =
    providedId && SAFE_ID_RE.test(providedId) ? providedId : `img_${crypto.randomUUID().replace(/-/g, '')}`;
  const imageDir = resolveConfinedPath(serverConfig.uploadBaseDir, imageId);
  await fs.promises.mkdir(imageDir, { recursive: true });

  const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
  const metadata = await sharp(buffer).metadata();
  const width = metadata.width ?? 0;
  const height = metadata.height ?? 0;
  if (width <= 0 || height <= 0) {
    throw new Error('Invalid image dimensions.');
  }

  const phash = await computeDifferenceHash(buffer);

  const originalFileName = `original.${detected.ext}`;
  const originalAbsPath = resolveConfinedPath(imageDir, originalFileName);
  await fs.promises.writeFile(originalAbsPath, buffer);

  // Auto-orient and strip EXIF/GPS by default (no keepMetadata) on derived WebP variants.
  await sharp(buffer)
    .rotate()
    .resize({ width: 320, withoutEnlargement: true })
    .webp({ quality: 78 })
    .toFile(resolveConfinedPath(imageDir, 'thumb.webp'));

  await sharp(buffer)
    .rotate()
    .resize({ width: 1280, withoutEnlargement: true })
    .webp({ quality: 82 })
    .toFile(resolveConfinedPath(imageDir, 'display.webp'));

  await sharp(buffer)
    .rotate()
    .resize({ width: 2400, withoutEnlargement: true })
    .webp({ quality: 86 })
    .toFile(resolveConfinedPath(imageDir, 'zoom.webp'));

  return {
    imageId,
    originalPath: `data/uploads/images/${imageId}/${originalFileName}`,
    variants: {
      thumb: `/api/images/${imageId}/thumb`,
      display: `/api/images/${imageId}/display`,
      zoom: `/api/images/${imageId}/zoom`,
    },
    width,
    height,
    bytes: buffer.length,
    mime: detected.mime,
    sha256,
    phash,
  };
}

export async function getVariantFilePath(imageId: string, variant: ImageVariantName): Promise<string | null> {
  if (!SAFE_ID_RE.test(imageId)) return null;
  const target = resolveConfinedPath(serverConfig.uploadBaseDir, imageId, `${variant}.webp`);
  try {
    await fs.promises.access(target, fs.constants.R_OK);
    return target;
  } catch {
    return null;
  }
}

export async function deleteStoredImageFiles(imageId: string): Promise<void> {
  if (!SAFE_ID_RE.test(imageId)) {
    throw new Error('Invalid image ID');
  }
  const imageDir = resolveConfinedPath(serverConfig.uploadBaseDir, imageId);
  await fs.promises.rm(imageDir, { recursive: true, force: true });
}

export function signImageUrl(imageId: string, variant: ImageVariantName, uid: string, ttlSeconds = 600): string {
  const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
  const payload = `${imageId}:${variant}:${uid}:${exp}`;
  const sig = crypto.createHmac('sha256', serverConfig.imageTokenSecret).update(payload).digest('hex');
  return `/api/images/${encodeURIComponent(imageId)}/${variant}?uid=${encodeURIComponent(uid)}&exp=${exp}&sig=${sig}`;
}

export function verifyImageSignature(
  imageId: string,
  variant: ImageVariantName,
  uid: string,
  exp: number,
  sig: string
): boolean {
  if (!uid || !sig || !Number.isFinite(exp)) return false;
  if (Math.floor(Date.now() / 1000) > exp) return false;
  const payload = `${imageId}:${variant}:${uid}:${exp}`;
  const expected = crypto.createHmac('sha256', serverConfig.imageTokenSecret).update(payload).digest('hex');
  const sigBuf = Buffer.from(sig, 'utf8');
  const expBuf = Buffer.from(expected, 'utf8');
  if (sigBuf.length !== expBuf.length) return false;
  return crypto.timingSafeEqual(sigBuf, expBuf);
}
