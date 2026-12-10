import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileTypeFromBuffer } from 'file-type';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { resolveActiveGeminiModel, serverConfig } from './config';
import {
  commitFirestoreWriteWithUserToken,
  getFirestoreDocWithUserToken,
  runFirestoreQueryWithUserToken,
} from './firestoreRest';
import { processAndStoreImage } from './imageService';
import { extractDocumentUnitWithGemini } from './geminiExtractor';
import { parseDocxFile, parsePptxFile } from './parsers/officeParser';
import { cropFigureFromRenderedPage, inspectAndRenderPdf } from './parsers/pdfParser';
import { parseCsvAndZipPackage } from './parsers/csvZipParser';
import { readSafeZipEntries } from './parsers/zipSecurity';
import {
  calculateActualCostUsd,
  estimateImportCost,
  hammingDistanceHex64,
  jaccardTokenSimilarity,
  matchImportRulesAndTaxonomy,
  validateExtractedImportItem,
} from '../shared/importValidation';
import type {
  ImportBatch,
  ImportCostEstimate,
  ImportDuplicateMatch,
  ImportItem,
  ImportPartDraft,
  ImportPerPageResult,
  ImportRule,
  ImportSourceType,
  TaxonomyNode,
} from '../shared/types';

const SAFE_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;

const ALLOWED_EXT_MAP: Record<string, ImportSourceType> = {
  '.pdf': 'pdf',
  '.docx': 'docx',
  '.pptx': 'pptx',
  '.csv': 'csv_zip',
  '.zip': 'csv_zip',
};

const activeImportJobs = new Set<string>();

function resolveConfinedImportPath(importId: string, ...segments: string[]): string {
  if (!SAFE_ID_RE.test(importId)) {
    throw new Error('Invalid import ID.');
  }
  const base = path.resolve(serverConfig.importUploadBaseDir);
  const resolved = path.resolve(base, importId, ...segments);
  if (!resolved.startsWith(base + path.sep)) {
    throw new Error('Invalid import storage path.');
  }
  return resolved;
}

export interface SignedUploadMetadata {
  importId: string;
  courseId: string;
  uid: string;
  filename: string;
  sourceType: ImportSourceType;
  maxBytes: number;
  exp: number;
  kind: 'primary' | 'companion';
}

export function signImportUploadToken(meta: Omit<SignedUploadMetadata, 'exp'>, ttlSeconds = 900): {
  exp: number;
  sig: string;
  uploadUrl: string;
} {
  const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
  const payload = [
    meta.importId,
    meta.courseId,
    meta.uid,
    meta.filename,
    meta.sourceType,
    String(meta.maxBytes),
    meta.kind,
    String(exp),
  ].join(':');
  const sig = crypto.createHmac('sha256', serverConfig.taskSharedSecret).update(payload).digest('hex');
  const qs = new URLSearchParams({
    importId: meta.importId,
    courseId: meta.courseId,
    filename: meta.filename,
    sourceType: meta.sourceType,
    maxBytes: String(meta.maxBytes),
    kind: meta.kind,
    exp: String(exp),
    sig,
  });
  return {
    exp,
    sig,
    uploadUrl: `/api/imports/upload-file?${qs.toString()}`,
  };
}

export function verifyImportUploadSignature(
  meta: SignedUploadMetadata,
  sig: string
): boolean {
  if (!sig || !Number.isFinite(meta.exp) || Math.floor(Date.now() / 1000) > meta.exp) {
    return false;
  }
  const payload = [
    meta.importId,
    meta.courseId,
    meta.uid,
    meta.filename,
    meta.sourceType,
    String(meta.maxBytes),
    meta.kind,
    String(meta.exp),
  ].join(':');
  const expected = crypto.createHmac('sha256', serverConfig.taskSharedSecret).update(payload).digest('hex');
  const a = Buffer.from(sig, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function inferSourceTypeFromFilename(filename: string): ImportSourceType | null {
  const ext = path.extname(filename).toLowerCase();
  return ALLOWED_EXT_MAP[ext] ?? null;
}

export async function validateAndPersistUploadedImportFile(params: {
  importId: string;
  courseId: string;
  uid: string;
  filename: string;
  kind: 'primary' | 'companion';
  buffer: Buffer;
}): Promise<{
  storedPath: string;
  bytes: number;
  sha256: string;
  sourceType: ImportSourceType;
  detectedMime: string;
  estimatedUnits: number;
  costEstimate: ImportCostEstimate;
}> {
  const { buffer, filename, importId, kind } = params;
  if (!buffer || buffer.length === 0) {
    throw new Error('Uploaded document is empty.');
  }
  if (buffer.length > serverConfig.maxImportBytes) {
    throw new Error(`Document exceeds ${Math.round(serverConfig.maxImportBytes / (1024 * 1024))} MB limit.`);
  }

  const ext = path.extname(filename).toLowerCase();
  if (kind === 'companion' && ext !== '.zip') {
    throw new Error('Companion archive must be a .zip file.');
  }
  const sourceType = inferSourceTypeFromFilename(filename);
  if (!sourceType) {
    throw new Error('Unsupported document extension. Allowed: .pdf, .docx, .pptx, .csv, .zip.');
  }

  const detected = await fileTypeFromBuffer(buffer);
  let detectedMime = detected?.mime ?? 'text/plain';

  // Magic-byte & archive-safety checks
  if (ext === '.pdf') {
    const header = buffer.subarray(0, 1024).toString('latin1');
    if (detected?.mime !== 'application/pdf' || !header.includes('%PDF-')) {
      throw new Error('File magic-byte mismatch: expected a valid PDF document (%PDF- signature).');
    }
    detectedMime = 'application/pdf';
  } else if (ext === '.docx' || ext === '.pptx' || ext === '.zip') {
    const isZipSig =
      buffer.length >= 4 && buffer[0] === 0x50 && buffer[1] === 0x4b && (buffer[2] === 0x03 || buffer[2] === 0x05);
    if (!isZipSig) {
      throw new Error(`File magic-byte mismatch: ${ext} must be a valid ZIP-based container.`);
    }
    detectedMime = detected?.mime ?? 'application/zip';
  } else if (ext === '.csv') {
    if (detected && !detected.mime.startsWith('text/')) {
      throw new Error(`File magic-byte mismatch: .csv appears to be binary (${detected.mime}).`);
    }
    if (buffer.subarray(0, 4096).includes(0x00)) {
      throw new Error('Rejected CSV containing NUL binary bytes.');
    }
    detectedMime = 'text/csv';
  }

  const importDir = resolveConfinedImportPath(importId);
  await fs.promises.mkdir(importDir, { recursive: true });
  const safeBaseName = path.basename(filename).replace(/[^a-zA-Z0-9._-]/g, '_') || `document${ext}`;
  const storedName = kind === 'companion' ? `companion_${safeBaseName}` : `primary${ext}`;
  const storedPath = resolveConfinedImportPath(importId, storedName);
  await fs.promises.writeFile(storedPath, buffer);

  // Structural & unit count preflight
  let estimatedUnits = 1;
  if (ext === '.pdf') {
    const loadingTask = getDocument({ data: new Uint8Array(buffer), verbosity: 0 });
    const pdfDoc = await loadingTask.promise;
    estimatedUnits = Math.max(1, pdfDoc.numPages);
    await pdfDoc.cleanup();
    if (estimatedUnits > 80) {
      throw new Error(`PDF has ${estimatedUnits} pages, exceeding the 80-page safety cap.`);
    }
  } else if (ext === '.docx' || ext === '.pptx' || ext === '.zip') {
    const entries = await readSafeZipEntries(storedPath);
    if (ext === '.docx') {
      const docXml = entries.get('word/document.xml');
      if (!docXml) {
        throw new Error('Invalid DOCX file: word/document.xml not found.');
      }
      estimatedUnits = Math.max(1, Math.ceil(docXml.length / 2500));
    } else if (ext === '.pptx') {
      const slideCount = Array.from(entries.keys()).filter((k) => /^ppt\/slides\/slide\d+\.xml$/.test(k)).length;
      if (slideCount === 0) {
        throw new Error('Invalid PPTX file: no slides found.');
      }
      estimatedUnits = slideCount;
    } else {
      let csvCount = 0;
      for (const [k, v] of entries.entries()) {
        if (k.toLowerCase().endsWith('.csv')) {
          csvCount = Math.max(1, v.toString('utf8').split(/\r?\n/).filter((l) => l.trim()).length - 1);
          break;
        }
      }
      if (csvCount === 0 && kind === 'primary') {
        throw new Error('ZIP package must include at least one CSV file.');
      }
      estimatedUnits = Math.max(1, csvCount);
    }
  } else if (ext === '.csv') {
    const lineCount = buffer.toString('utf8').split(/\r?\n/).filter((l) => l.trim()).length;
    estimatedUnits = Math.max(1, lineCount - 1);
  }

  const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
  const costEstimate = estimateImportCost({
    sourceType,
    bytes: buffer.length,
    unitCount: estimatedUnits,
    model: serverConfig.geminiModel,
  });

  // Save lightweight local upload manifest
  const manifestPath = resolveConfinedImportPath(importId, 'manifest.json');
  let manifest: Record<string, unknown> = {};
  if (fs.existsSync(manifestPath)) {
    try {
      manifest = JSON.parse(await fs.promises.readFile(manifestPath, 'utf8')) as Record<string, unknown>;
    } catch {
      manifest = {};
    }
  }
  if (kind === 'primary') {
    manifest = {
      ...manifest,
      importId,
      courseId: params.courseId,
      createdBy: params.uid,
      filename: safeBaseName,
      sourceType,
      primaryPath: storedPath,
      primaryExt: ext,
      bytes: buffer.length,
      sha256,
      estimatedUnits,
      costEstimate,
    };
  } else {
    manifest = {
      ...manifest,
      companionFilename: safeBaseName,
      companionZipPath: storedPath,
    };
  }
  await fs.promises.writeFile(manifestPath, JSON.stringify(manifest, null, 2));

  return {
    storedPath,
    bytes: buffer.length,
    sha256,
    sourceType,
    detectedMime,
    estimatedUnits,
    costEstimate,
  };
}

export async function readImportManifest(importId: string): Promise<{
  importId: string;
  courseId: string;
  createdBy: string;
  filename: string;
  companionFilename?: string;
  sourceType: ImportSourceType;
  primaryPath: string;
  primaryExt: string;
  companionZipPath?: string;
  bytes: number;
  sha256: string;
  estimatedUnits: number;
  costEstimate: ImportCostEstimate;
} | null> {
  const manifestPath = resolveConfinedImportPath(importId, 'manifest.json');
  if (!fs.existsSync(manifestPath)) return null;
  const manifest = JSON.parse(await fs.promises.readFile(manifestPath, 'utf8'));
  if (manifest?.costEstimate) {
    manifest.costEstimate.model = resolveActiveGeminiModel(manifest.costEstimate.model);
  }
  return manifest;
}

async function persistCheckpoint(
  importId: string,
  idToken: string,
  batchFields: Omit<ImportBatch, 'id' | 'createdAt' | 'updatedAt'>,
  isCreate: boolean
): Promise<void> {
  const statePath = resolveConfinedImportPath(importId, 'state.json');
  await fs.promises.writeFile(
    statePath,
    JSON.stringify({ id: importId, ...batchFields, updatedAtIso: new Date().toISOString() }, null, 2)
  );

  const firestorePayload: Record<string, unknown> = {
    courseId: batchFields.courseId,
    filename: batchFields.filename,
    sourceType: batchFields.sourceType,
    bytes: batchFields.bytes,
    sha256: batchFields.sha256,
    status: batchFields.status,
    currentStep: batchFields.currentStep,
    totalUnits: batchFields.totalUnits,
    processedUnits: batchFields.processedUnits,
    extractedCount: batchFields.extractedCount,
    clarificationCount: batchFields.clarificationCount,
    approvedCount: batchFields.approvedCount,
    rejectedCount: batchFields.rejectedCount,
    costEstimate: batchFields.costEstimate,
    perPageResults: batchFields.perPageResults,
    pageImageIds: batchFields.pageImageIds,
    extractedImageIds: batchFields.extractedImageIds,
    createdBy: batchFields.createdBy,
  };
  if (batchFields.companionFilename) firestorePayload.companionFilename = batchFields.companionFilename;
  if (batchFields.errorMessage) {
    firestorePayload.errorMessage = batchFields.errorMessage.slice(0, 1000);
  } else if (!isCreate) {
    firestorePayload.errorMessage = '';
  }

  await commitFirestoreWriteWithUserToken(idToken, {
    mode: isCreate ? 'create' : 'update',
    docPath: `imports/${importId}`,
    data: firestorePayload,
    serverTimestampFields: isCreate ? ['createdAt', 'updatedAt'] : ['updatedAt'],
  });
}

async function storeExtractedImageDoc(params: {
  idToken: string;
  courseId: string;
  uid: string;
  importId: string;
  page: number;
  filename: string;
  buffer: Buffer;
}): Promise<{
  imageId: string;
  sha256: string;
  phash: string;
}> {
  const processed = await processAndStoreImage(params.buffer);
  const payload: Record<string, unknown> = {
    courseId: params.courseId,
    originalPath: processed.originalPath,
    variants: processed.variants,
    width: processed.width,
    height: processed.height,
    bytes: processed.bytes,
    mime: processed.mime,
    sha256: processed.sha256,
    phash: processed.phash,
    source: {
      type: 'import',
      importId: params.importId,
      page: params.page,
    },
    rights: {
      ownerOrSource: params.filename.slice(0, 300),
      licence: 'Pending verification',
      permissionStatus: 'unknown',
    },
    refCount: 0,
    status: 'active',
    createdBy: params.uid,
  };

  await commitFirestoreWriteWithUserToken(params.idToken, {
    mode: 'create',
    docPath: `images/${processed.imageId}`,
    data: payload,
    serverTimestampFields: ['createdAt', 'updatedAt'],
  });

  return {
    imageId: processed.imageId,
    sha256: processed.sha256,
    phash: processed.phash,
  };
}

function buildDuplicateMatches(params: {
  stem: string;
  associatedImageHashes: Array<{ imageId: string; sha256: string; phash: string }>;
  existingImages: Array<{ id: string; sha256?: string; phash?: string; rights?: { ownerOrSource?: string } }>;
  existingQuestions: Array<{ id: string; stemPreview?: string }>;
}): ImportDuplicateMatch[] {
  const matches: ImportDuplicateMatch[] = [];

  for (const candidate of params.associatedImageHashes) {
    for (const img of params.existingImages) {
      if (img.sha256 && img.sha256 === candidate.sha256) {
        matches.push({
          kind: 'image_exact',
          targetId: img.id,
          score: 1,
          label: `Exact image SHA-256 match (${img.id})`,
        });
      } else if (img.phash && candidate.phash) {
        const dist = hammingDistanceHex64(candidate.phash, img.phash);
        if (dist <= 6) {
          matches.push({
            kind: 'image_perceptual',
            targetId: img.id,
            score: Number(((64 - dist) / 64).toFixed(2)),
            label: `Perceptually similar image (${img.id}, distance ${dist}/64)`,
          });
        }
      }
    }
  }

  for (const q of params.existingQuestions) {
    if (!q.stemPreview) continue;
    const sim = jaccardTokenSimilarity(params.stem, q.stemPreview);
    if (sim >= 0.72) {
      matches.push({
        kind: 'question_text',
        targetId: q.id,
        score: sim,
        label: `Similar question stem (${Math.round(sim * 100)}% overlap, ${q.id})`,
      });
    }
  }

  return matches.slice(0, 10);
}

function sanitizeImportItemForFirestore(
  item: Omit<ImportItem, 'id' | 'createdAt' | 'updatedAt'>
): Record<string, unknown> {
  const doc: Record<string, unknown> = {
    importId: item.importId,
    courseId: item.courseId,
    page: item.page,
    stem: item.stem.slice(0, 4000),
    parts: item.parts.slice(0, 10).map((part) => ({
      key: part.key.slice(0, 8),
      label: part.label.slice(0, 60),
      prompt: part.prompt.slice(0, 1000),
      marks: part.marks,
      mode: part.mode,
      ...(part.requiredCount ? { requiredCount: part.requiredCount } : {}),
      answers: part.answers.slice(0, 20).map((ans) => ({
        text: ans.text.slice(0, 300),
        origin: ans.origin,
        typoTolerance: ans.typoTolerance,
      })),
    })),
    explanation: item.explanation.slice(0, 6000),
    tags: item.tags.slice(0, 30),
    taxonomyPathSuggestion: item.taxonomyPathSuggestion.slice(0, 15),
    suggestedNodeIds: item.suggestedNodeIds.slice(0, 20),
    imageIds: item.imageIds.slice(0, 10),
    candidateImageIds: item.candidateImageIds.slice(0, 30),
    annotations: item.annotations.slice(0, 100),
    associationConfidence: item.associationConfidence,
    needsClarification: item.needsClarification,
    uncertainReasons: item.uncertainReasons.slice(0, 20),
    validationFlags: item.validationFlags.slice(0, 30),
    duplicateMatches: item.duplicateMatches.slice(0, 20),
    hasUnconfirmedAiAnswers: item.hasUnconfirmedAiAnswers,
    status: item.status,
  };
  if (item.originalNumber?.trim()) doc.originalNumber = item.originalNumber.trim().slice(0, 64);
  if (item.sourceSection?.trim()) doc.sourceSection = item.sourceSection.trim().slice(0, 200);
  if (item.difficulty) doc.difficulty = item.difficulty;
  if (item.pageImageId) doc.pageImageId = item.pageImageId.slice(0, 128);
  if (item.clarificationQuestion?.trim()) doc.clarificationQuestion = item.clarificationQuestion.trim().slice(0, 500);
  return doc;
}

export async function initializeImportBatchRecord(params: {
  importId: string;
  idToken: string;
  uid: string;
}): Promise<ImportBatch> {
  const manifest = await readImportManifest(params.importId);
  if (!manifest) {
    throw new Error('Import upload manifest not found. Please re-upload the document.');
  }

  const [existing, prevLocal] = await Promise.all([
    getFirestoreDocWithUserToken(params.idToken, `imports/${params.importId}`),
    readLocalImportState(params.importId),
  ]);
  const prevBatch =
    prevLocal && prevLocal.sha256 === manifest.sha256
      ? (prevLocal as unknown as Partial<ImportBatch>)
      : null;
  const completedPages = Array.isArray(prevBatch?.perPageResults)
    ? prevBatch.perPageResults.filter((p) => p.status !== 'failed')
    : [];

  const batchData: Omit<ImportBatch, 'id' | 'createdAt' | 'updatedAt'> = {
    courseId: manifest.courseId,
    filename: manifest.filename,
    ...(manifest.companionFilename ? { companionFilename: manifest.companionFilename } : {}),
    sourceType: manifest.sourceType,
    bytes: manifest.bytes,
    sha256: manifest.sha256,
    status: 'uploaded',
    currentStep:
      completedPages.length > 0
        ? `Resuming from ${completedPages.length} completed page(s)`
        : 'Queued for background validation & extraction',
    totalUnits: Number(prevBatch?.totalUnits || manifest.estimatedUnits),
    processedUnits: completedPages.length,
    extractedCount: Number(prevBatch?.extractedCount ?? 0),
    clarificationCount: Number(prevBatch?.clarificationCount ?? 0),
    approvedCount: Number(existing?.approvedCount ?? 0),
    rejectedCount: Number(existing?.rejectedCount ?? 0),
    costEstimate: prevBatch?.costEstimate ?? manifest.costEstimate,
    perPageResults: completedPages,
    pageImageIds: Array.isArray(prevBatch?.pageImageIds) ? prevBatch.pageImageIds : [],
    extractedImageIds: Array.isArray(prevBatch?.extractedImageIds) ? prevBatch.extractedImageIds : [],
    createdBy: manifest.createdBy || params.uid,
  };

  await persistCheckpoint(params.importId, params.idToken, batchData, !existing);
  return { id: params.importId, ...batchData, createdAt: null, updatedAt: null };
}

function isFatalExtractionError(message: string): boolean {
  return (
    message.includes('GEMINI_API_KEY is not configured') ||
    message.includes('API_KEY_INVALID') ||
    message.includes('PERMISSION_DENIED') ||
    message.includes('Target course not found')
  );
}

export async function processImportJob(params: {
  importId: string;
  idToken: string;
  uid: string;
}): Promise<{ ok: boolean; extractedCount: number; status: ImportBatch['status'] }> {
  if (activeImportJobs.has(params.importId)) {
    return { ok: true, extractedCount: 0, status: 'extracting' };
  }
  activeImportJobs.add(params.importId);

  const manifest = await readImportManifest(params.importId);
  if (!manifest) {
    activeImportJobs.delete(params.importId);
    throw new Error(`Upload manifest missing for ${params.importId}.`);
  }

  const prevLocal = await readLocalImportState(params.importId);
  const prevBatch =
    prevLocal && prevLocal.sha256 === manifest.sha256
      ? (prevLocal as unknown as Partial<ImportBatch>)
      : null;
  const prevSucceededPages = new Map<number, ImportPerPageResult>();
  if (Array.isArray(prevBatch?.perPageResults)) {
    for (const pr of prevBatch.perPageResults) {
      if (pr.status !== 'failed') {
        prevSucceededPages.set(pr.page, pr);
      }
    }
  }
  const hasResumeData = manifest.sourceType !== 'csv_zip' && prevSucceededPages.size > 0;

  const batchState: Omit<ImportBatch, 'id' | 'createdAt' | 'updatedAt'> = {
    courseId: manifest.courseId,
    filename: manifest.filename,
    ...(manifest.companionFilename ? { companionFilename: manifest.companionFilename } : {}),
    sourceType: manifest.sourceType,
    bytes: manifest.bytes,
    sha256: manifest.sha256,
    status: 'validating',
    currentStep: hasResumeData
      ? `Resuming extraction (${prevSucceededPages.size} page(s) already checkpointed)`
      : 'Loading course context & validating document',
    totalUnits: hasResumeData ? Number(prevBatch?.totalUnits || manifest.estimatedUnits) : manifest.estimatedUnits,
    processedUnits: hasResumeData ? prevSucceededPages.size : 0,
    extractedCount: hasResumeData ? Number(prevBatch?.extractedCount ?? 0) : 0,
    clarificationCount: hasResumeData ? Number(prevBatch?.clarificationCount ?? 0) : 0,
    approvedCount: Number(prevBatch?.approvedCount ?? 0),
    rejectedCount: Number(prevBatch?.rejectedCount ?? 0),
    costEstimate: hasResumeData && prevBatch?.costEstimate
      ? {
          ...manifest.costEstimate,
          actualInputTokens: Number(prevBatch.costEstimate.actualInputTokens ?? 0),
          actualOutputTokens: Number(prevBatch.costEstimate.actualOutputTokens ?? 0),
          actualUsd: Number(prevBatch.costEstimate.actualUsd ?? 0),
        }
      : { ...manifest.costEstimate, actualInputTokens: 0, actualOutputTokens: 0, actualUsd: 0 },
    perPageResults: [],
    pageImageIds: hasResumeData && Array.isArray(prevBatch?.pageImageIds) ? [...prevBatch.pageImageIds] : [],
    extractedImageIds:
      hasResumeData && Array.isArray(prevBatch?.extractedImageIds) ? [...prevBatch.extractedImageIds] : [],
    createdBy: manifest.createdBy || params.uid,
  };

  try {
    await persistCheckpoint(params.importId, params.idToken, batchState, false);

    // Load course, taxonomy, importRules, existing images & existing questions
    const courseDoc = await getFirestoreDocWithUserToken(params.idToken, `courses/${manifest.courseId}`);
    if (!courseDoc) {
      throw new Error('Target course not found or access denied.');
    }

    const [nodeDocs, ruleDocs, imageDocs, questionDocs] = await Promise.all([
      runFirestoreQueryWithUserToken(params.idToken, {
        collectionId: 'nodes',
        parentPath: `courses/${manifest.courseId}`,
        limitCount: 400,
      }),
      runFirestoreQueryWithUserToken(params.idToken, {
        collectionId: 'importRules',
        parentPath: `courses/${manifest.courseId}`,
        limitCount: 200,
      }),
      runFirestoreQueryWithUserToken(params.idToken, {
        collectionId: 'images',
        whereField: 'courseId',
        whereValue: manifest.courseId,
        limitCount: 300,
      }),
      runFirestoreQueryWithUserToken(params.idToken, {
        collectionId: 'questions',
        whereField: 'courseId',
        whereValue: manifest.courseId,
        limitCount: 300,
      }),
    ]);

    const nodes = nodeDocs as unknown as TaxonomyNode[];
    const rules = ruleDocs as unknown as ImportRule[];
    const existingImages = imageDocs as Array<{ id: string; sha256?: string; phash?: string }>;
    const existingQuestions = questionDocs as Array<{ id: string; stemPreview?: string }>;
    const courseName = String(courseDoc.name ?? 'Course');
    const confusableTerms = Array.isArray(courseDoc.confusableTerms)
      ? (courseDoc.confusableTerms as string[])
      : [];
    const taxonomyLabels = nodes.filter((n) => n.status === 'active').map((n) => n.name);

    batchState.status = 'parsing';
    batchState.currentStep = `Parsing ${manifest.sourceType.toUpperCase()} structure`;
    await persistCheckpoint(params.importId, params.idToken, batchState, false);

    let totalInputTokens = Number(batchState.costEstimate.actualInputTokens ?? 0);
    let totalOutputTokens = Number(batchState.costEstimate.actualOutputTokens ?? 0);
    let itemSeq = batchState.extractedCount;

    const persistItem = async (draft: Omit<ImportItem, 'id' | 'createdAt' | 'updatedAt'>) => {
      itemSeq++;
      const itemId = `item_${String(itemSeq).padStart(4, '0')}_${crypto.randomBytes(3).toString('hex')}`;
      await commitFirestoreWriteWithUserToken(params.idToken, {
        mode: 'create',
        docPath: `imports/${params.importId}/items/${itemId}`,
        data: sanitizeImportItemForFirestore(draft),
        serverTimestampFields: ['createdAt', 'updatedAt'],
      });
      batchState.extractedCount++;
      if (draft.needsClarification) {
        batchState.clarificationCount++;
      }
    };

    if (manifest.sourceType === 'csv_zip') {
      const rows = await parseCsvAndZipPackage({
        primaryPath: manifest.primaryPath,
        primaryExt: manifest.primaryExt === '.csv' ? '.csv' : '.zip',
        companionZipPath: manifest.companionZipPath,
      });

      batchState.status = 'extracting';
      batchState.totalUnits = rows.length;
      batchState.currentStep = `Validating ${rows.length} structured CSV row(s)`;
      await persistCheckpoint(params.importId, params.idToken, batchState, false);

      let pageExtracted = 0;
      let pageUncertain = 0;
      const pageReasons: string[] = [];
      const pageImageIds: string[] = [];

      for (const row of rows) {
        let matchedImage: { imageId: string; sha256: string; phash: string } | null = null;
        if (row.imageBuffer) {
          matchedImage = await storeExtractedImageDoc({
            idToken: params.idToken,
            courseId: manifest.courseId,
            uid: params.uid,
            importId: params.importId,
            page: row.rowNumber,
            filename: `${manifest.filename} (${row.imageFilename ?? `row-${row.rowNumber}`})`,
            buffer: row.imageBuffer,
          });
          batchState.extractedImageIds.push(matchedImage.imageId);
          pageImageIds.push(matchedImage.imageId);
        }

        const parts: ImportPartDraft[] = [
          {
            key: 'A',
            label: 'Part A',
            prompt: row.partAPrompt,
            marks: 1,
            mode: 'single',
            answers: row.partAAnswer
              ? [{ text: row.partAAnswer, origin: 'document', typoTolerance: 0 }]
              : [],
          },
        ];
        if (row.partBPrompt || row.partBAnswer) {
          parts.push({
            key: 'B',
            label: 'Part B',
            prompt: row.partBPrompt || 'State a relevant clinical or anatomical significance.',
            marks: 1,
            mode: 'single',
            answers: row.partBAnswer
              ? [{ text: row.partBAnswer, origin: 'document', typoTolerance: 0 }]
              : [],
          });
        }

        const uncertainReasons: string[] = [];
        if (row.imageFilename && !matchedImage) {
          uncertainReasons.push(`Referenced image "${row.imageFilename}" was not found in companion ZIP.`);
        } else if (!matchedImage) {
          uncertainReasons.push('No figure attached to CSV row.');
        }

        const confidence = matchedImage ? 'high' : 'low';
        const val = validateExtractedImportItem({
          stem: row.stem,
          parts,
          imageIds: matchedImage ? [matchedImage.imageId] : [],
          associationConfidence: confidence,
          needsClarification: uncertainReasons.length > 0,
          uncertainReasons,
        });

        const ruleMatch = matchImportRulesAndTaxonomy({
          stem: row.stem,
          sourceSection: row.topic,
          taxonomyPathSuggestion: row.topic ? [row.topic] : [],
          rules,
          nodes,
        });

        const dupes = buildDuplicateMatches({
          stem: row.stem,
          associatedImageHashes: matchedImage ? [matchedImage] : [],
          existingImages,
          existingQuestions,
        });

        const difficulty =
          row.difficulty === 'easy' || row.difficulty === 'medium' || row.difficulty === 'hard'
            ? row.difficulty
            : ruleMatch.difficulty ?? 'medium';

        await persistItem({
          importId: params.importId,
          courseId: manifest.courseId,
          page: row.rowNumber,
          originalNumber: String(row.rowNumber),
          sourceSection: row.topic,
          stem: row.stem,
          parts,
          explanation: row.explanation,
          difficulty,
          tags: Array.from(new Set([...row.tags, ...ruleMatch.tags])),
          taxonomyPathSuggestion: row.topic ? [row.topic] : [],
          suggestedNodeIds: ruleMatch.nodeIds,
          imageIds: matchedImage ? [matchedImage.imageId] : [],
          candidateImageIds: matchedImage ? [matchedImage.imageId] : [],
          annotations: [],
          associationConfidence: confidence,
          needsClarification: val.needsClarification,
          clarificationQuestion: uncertainReasons[0],
          uncertainReasons,
          validationFlags: val.validationFlags,
          duplicateMatches: dupes,
          hasUnconfirmedAiAnswers: val.hasUnconfirmedAiAnswers,
          status: val.needsClarification ? 'needs_clarification' : 'pending_review',
        });

        pageExtracted++;
        if (val.needsClarification) {
          pageUncertain++;
          pageReasons.push(...uncertainReasons);
        }
        batchState.processedUnits++;
      }

      batchState.perPageResults.push({
        page: 1,
        label: `CSV Rows (1–${rows.length})`,
        isScanned: false,
        textLength: manifest.bytes,
        extractedImageIds: pageImageIds,
        extractedItemCount: pageExtracted,
        uncertainCount: pageUncertain,
        uncertainReasons: Array.from(new Set(pageReasons)).slice(0, 10),
        status: pageUncertain > 0 ? 'warning' : 'ok',
      });
    } else if (manifest.sourceType === 'pdf') {
      const renderDir = resolveConfinedImportPath(params.importId, 'rendered_pages');
      const { pageCount, pages } = await inspectAndRenderPdf(manifest.primaryPath, renderDir);

      batchState.status = 'extracting';
      batchState.totalUnits = pageCount;
      batchState.processedUnits = 0;
      batchState.currentStep = `Extracting questions across ${pageCount} PDF page(s)`;
      await persistCheckpoint(params.importId, params.idToken, batchState, false);

      for (const page of pages) {
        const alreadyDone = prevSucceededPages.get(page.page);
        if (alreadyDone) {
          batchState.perPageResults.push(alreadyDone);
          batchState.processedUnits++;
          continue;
        }

        batchState.currentStep = `Processing page ${page.page} of ${pageCount}`;
        const pagePngBuffer = await fs.promises.readFile(page.renderedPngPath);
        const pageImageStored = await storeExtractedImageDoc({
          idToken: params.idToken,
          courseId: manifest.courseId,
          uid: params.uid,
          importId: params.importId,
          page: page.page,
          filename: `${manifest.filename} (Page ${page.page})`,
          buffer: pagePngBuffer,
        });
        batchState.pageImageIds.push(pageImageStored.imageId);

        const perPageResult: ImportPerPageResult = {
          page: page.page,
          label: `Page ${page.page}`,
          isScanned: page.isScanned,
          textLength: page.text.length,
          extractedImageIds: [],
          pageImageId: pageImageStored.imageId,
          extractedItemCount: 0,
          uncertainCount: 0,
          uncertainReasons: [],
          status: 'ok',
        };

        try {
          const geminiRes = await extractDocumentUnitWithGemini({
            courseName,
            taxonomyLabels,
            confusableTerms,
            unitLabel: `Page ${page.page}`,
            unitNumber: page.page,
            sourceType: 'pdf',
            text: page.text,
            isScanned: page.isScanned,
            pageImage: { buffer: pagePngBuffer, mimeType: 'image/png' },
          });

          totalInputTokens += geminiRes.inputTokens;
          totalOutputTokens += geminiRes.outputTokens;
          batchState.costEstimate.model = geminiRes.model;

          for (const extracted of geminiRes.extraction.items) {
            const associatedHashes: Array<{ imageId: string; sha256: string; phash: string }> = [];
            const candidateIds: string[] = [pageImageStored.imageId];

            for (const bbox of extracted.boundingBoxes.slice(0, 4)) {
              try {
                const croppedBuf = await cropFigureFromRenderedPage(page.renderedPngPath, bbox);
                const figStored = await storeExtractedImageDoc({
                  idToken: params.idToken,
                  courseId: manifest.courseId,
                  uid: params.uid,
                  importId: params.importId,
                  page: page.page,
                  filename: `${manifest.filename} (Page ${page.page} figure)`,
                  buffer: croppedBuf,
                });
                associatedHashes.push(figStored);
                candidateIds.push(figStored.imageId);
                batchState.extractedImageIds.push(figStored.imageId);
                perPageResult.extractedImageIds.push(figStored.imageId);
              } catch {
                // ignore malformed crop and rely on page image fallback
              }
            }

            // Fallback to full page render if bounding boxes were not produced or crop failed
            const selectedImageIds =
              associatedHashes.length > 0 ? associatedHashes.map((h) => h.imageId) : [pageImageStored.imageId];
            if (associatedHashes.length === 0) {
              associatedHashes.push(pageImageStored);
            }

            const parts: ImportPartDraft[] =
              extracted.parts.length > 0
                ? extracted.parts.map((p, idx) => ({
                    key: p.key || String.fromCharCode(65 + idx),
                    label: p.label || `Part ${String.fromCharCode(65 + idx)}`,
                    prompt: p.prompt,
                    marks: p.marks ?? 1,
                    mode: p.mode ?? 'single',
                    answers: p.proposedAnswers.map((a) => ({
                      text: a.text,
                      origin: a.answerOrigin,
                      typoTolerance: (a.typoTolerance === 1 || a.typoTolerance === 2 ? a.typoTolerance : 0) as 0 | 1 | 2,
                    })),
                  }))
                : [
                    {
                      key: 'A',
                      label: 'Part A',
                      prompt: 'Identify the indicated structure.',
                      marks: 1,
                      mode: 'single',
                      answers: [],
                    },
                  ];

            const uncertainReasons = [...extracted.uncertainReasons];
            if (extracted.boundingBoxes.length === 0) {
              uncertainReasons.push('No tight figure crop bounding box detected; attached full page render for verification.');
            }
            if (page.isScanned) {
              uncertainReasons.push('Scanned/image-only PDF page — inspect OCR text and labels carefully.');
            }

            const val = validateExtractedImportItem({
              stem: extracted.stem,
              parts,
              imageIds: selectedImageIds,
              associationConfidence: extracted.associationConfidence,
              needsClarification: extracted.needsClarification,
              uncertainReasons,
            });

            const ruleMatch = matchImportRulesAndTaxonomy({
              stem: extracted.stem,
              sourceSection: extracted.sourceSection,
              taxonomyPathSuggestion: extracted.taxonomyPathSuggestion,
              rules,
              nodes,
            });

            const dupes = buildDuplicateMatches({
              stem: extracted.stem,
              associatedImageHashes: associatedHashes,
              existingImages,
              existingQuestions,
            });

            await persistItem({
              importId: params.importId,
              courseId: manifest.courseId,
              page: page.page,
              originalNumber: extracted.originalNumber,
              sourceSection: extracted.sourceSection,
              stem: extracted.stem,
              parts,
              explanation: extracted.explanation,
              difficulty: ruleMatch.difficulty ?? extracted.difficulty,
              tags: Array.from(new Set([...extracted.tags, ...ruleMatch.tags])),
              taxonomyPathSuggestion: extracted.taxonomyPathSuggestion,
              suggestedNodeIds: ruleMatch.nodeIds,
              imageIds: selectedImageIds,
              candidateImageIds: Array.from(new Set(candidateIds)),
              pageImageId: pageImageStored.imageId,
              annotations: [],
              associationConfidence: extracted.associationConfidence,
              needsClarification: val.needsClarification,
              clarificationQuestion: extracted.clarificationQuestion ?? uncertainReasons[0],
              uncertainReasons: Array.from(new Set(uncertainReasons)),
              validationFlags: val.validationFlags,
              duplicateMatches: dupes,
              hasUnconfirmedAiAnswers: val.hasUnconfirmedAiAnswers,
              status: val.needsClarification ? 'needs_clarification' : 'pending_review',
            });

            perPageResult.extractedItemCount++;
            if (val.needsClarification) {
              perPageResult.uncertainCount++;
              perPageResult.uncertainReasons.push(...uncertainReasons);
            }
          }

          perPageResult.uncertainReasons = Array.from(new Set(perPageResult.uncertainReasons)).slice(0, 8);
          if (perPageResult.uncertainCount > 0 || perPageResult.extractedItemCount === 0) {
            perPageResult.status = perPageResult.uncertainCount > 0 ? 'warning' : 'ok';
          }
        } catch (pageErr) {
          const msg = pageErr instanceof Error ? pageErr.message : 'Page extraction failed';
          perPageResult.status = 'failed';
          perPageResult.error = msg;
          batchState.perPageResults.push(perPageResult);
          batchState.processedUnits++;
          await persistCheckpoint(params.importId, params.idToken, batchState, false);
          if (isFatalExtractionError(msg)) {
            throw pageErr;
          }
          continue;
        }

        batchState.perPageResults.push(perPageResult);
        batchState.processedUnits++;
        batchState.costEstimate.actualInputTokens = totalInputTokens;
        batchState.costEstimate.actualOutputTokens = totalOutputTokens;
        batchState.costEstimate.actualUsd = calculateActualCostUsd(totalInputTokens, totalOutputTokens);
        await persistCheckpoint(params.importId, params.idToken, batchState, false);
      }
    } else {
      // DOCX / PPTX structural parsing + Gemini extraction
      const units =
        manifest.sourceType === 'docx'
          ? await parseDocxFile(manifest.primaryPath)
          : await parsePptxFile(manifest.primaryPath);

      batchState.status = 'extracting';
      batchState.totalUnits = units.length;
      batchState.processedUnits = 0;
      batchState.currentStep = `Extracting questions across ${units.length} ${manifest.sourceType.toUpperCase()} unit(s)`;
      await persistCheckpoint(params.importId, params.idToken, batchState, false);

      for (const unit of units) {
        const alreadyDone = prevSucceededPages.get(unit.unitNumber);
        if (alreadyDone) {
          batchState.perPageResults.push(alreadyDone);
          batchState.processedUnits++;
          continue;
        }

        batchState.currentStep = `Processing ${unit.label} (${unit.unitNumber}/${units.length})`;
        const storedUnitMedia: Array<{
          index: number;
          name: string;
          buffer: Buffer;
          mimeType: string;
          stored: { imageId: string; sha256: string; phash: string };
        }> = [];

        for (let mIdx = 0; mIdx < unit.media.length; mIdx++) {
          const mediaAsset = unit.media[mIdx]!;
          const ft = await fileTypeFromBuffer(mediaAsset.buffer);
          if (!ft || !['image/png', 'image/jpeg', 'image/webp'].includes(ft.mime)) {
            continue;
          }
          const stored = await storeExtractedImageDoc({
            idToken: params.idToken,
            courseId: manifest.courseId,
            uid: params.uid,
            importId: params.importId,
            page: unit.unitNumber,
            filename: `${manifest.filename} (${unit.label} - ${path.posix.basename(mediaAsset.archivePath)})`,
            buffer: mediaAsset.buffer,
          });
          batchState.extractedImageIds.push(stored.imageId);
          storedUnitMedia.push({
            index: storedUnitMedia.length,
            name: path.posix.basename(mediaAsset.archivePath),
            buffer: mediaAsset.buffer,
            mimeType: ft.mime,
            stored,
          });
        }

        const perPageResult: ImportPerPageResult = {
          page: unit.unitNumber,
          label: unit.label,
          isScanned: false,
          textLength: unit.text.length + (unit.notes?.length ?? 0),
          extractedImageIds: storedUnitMedia.map((m) => m.stored.imageId),
          extractedItemCount: 0,
          uncertainCount: 0,
          uncertainReasons: [],
          status: 'ok',
        };

        try {
          const geminiRes = await extractDocumentUnitWithGemini({
            courseName,
            taxonomyLabels,
            confusableTerms,
            unitLabel: unit.label,
            unitNumber: unit.unitNumber,
            sourceType: manifest.sourceType,
            text: unit.text,
            notes: unit.notes,
            mediaImages: storedUnitMedia.map((m) => ({
              index: m.index,
              name: m.name,
              buffer: m.buffer,
              mimeType: m.mimeType,
            })),
          });

          totalInputTokens += geminiRes.inputTokens;
          totalOutputTokens += geminiRes.outputTokens;
          batchState.costEstimate.model = geminiRes.model;

          const allUnitImageIds = storedUnitMedia.map((m) => m.stored.imageId);

          for (const extracted of geminiRes.extraction.items) {
            const matchedMedia = extracted.mediaIndices
              .map((idx) => storedUnitMedia.find((m) => m.index === idx))
              .filter((m): m is NonNullable<typeof m> => Boolean(m));

            const selectedHashes =
              matchedMedia.length > 0
                ? matchedMedia.map((m) => m.stored)
                : storedUnitMedia.slice(0, 1).map((m) => m.stored);

            const selectedImageIds = selectedHashes.map((h) => h.imageId);
            const uncertainReasons = [...extracted.uncertainReasons];
            if (matchedMedia.length === 0 && storedUnitMedia.length > 1) {
              uncertainReasons.push(
                `${storedUnitMedia.length} figures found on ${unit.label}; verify which figure belongs to this question.`
              );
            } else if (storedUnitMedia.length === 0) {
              uncertainReasons.push(`No embedded raster figure found in ${unit.label}.`);
            }

            const parts: ImportPartDraft[] =
              extracted.parts.length > 0
                ? extracted.parts.map((p, idx) => ({
                    key: p.key || String.fromCharCode(65 + idx),
                    label: p.label || `Part ${String.fromCharCode(65 + idx)}`,
                    prompt: p.prompt,
                    marks: p.marks ?? 1,
                    mode: p.mode ?? 'single',
                    answers: p.proposedAnswers.map((a) => ({
                      text: a.text,
                      origin: a.answerOrigin,
                      typoTolerance: (a.typoTolerance === 1 || a.typoTolerance === 2 ? a.typoTolerance : 0) as 0 | 1 | 2,
                    })),
                  }))
                : [
                    {
                      key: 'A',
                      label: 'Part A',
                      prompt: 'Identify the indicated structure.',
                      marks: 1,
                      mode: 'single',
                      answers: [],
                    },
                  ];

            const val = validateExtractedImportItem({
              stem: extracted.stem,
              parts,
              imageIds: selectedImageIds,
              associationConfidence: extracted.associationConfidence,
              needsClarification: extracted.needsClarification,
              uncertainReasons,
            });

            const ruleMatch = matchImportRulesAndTaxonomy({
              stem: extracted.stem,
              sourceSection: extracted.sourceSection ?? unit.label,
              taxonomyPathSuggestion: extracted.taxonomyPathSuggestion,
              rules,
              nodes,
            });

            const dupes = buildDuplicateMatches({
              stem: extracted.stem,
              associatedImageHashes: selectedHashes,
              existingImages,
              existingQuestions,
            });

            await persistItem({
              importId: params.importId,
              courseId: manifest.courseId,
              page: unit.unitNumber,
              originalNumber: extracted.originalNumber,
              sourceSection: extracted.sourceSection ?? unit.label,
              stem: extracted.stem,
              parts,
              explanation: extracted.explanation,
              difficulty: ruleMatch.difficulty ?? extracted.difficulty,
              tags: Array.from(new Set([...extracted.tags, ...ruleMatch.tags])),
              taxonomyPathSuggestion: extracted.taxonomyPathSuggestion,
              suggestedNodeIds: ruleMatch.nodeIds,
              imageIds: selectedImageIds,
              candidateImageIds: allUnitImageIds,
              annotations: [],
              associationConfidence: extracted.associationConfidence,
              needsClarification: val.needsClarification,
              clarificationQuestion: extracted.clarificationQuestion ?? uncertainReasons[0],
              uncertainReasons: Array.from(new Set(uncertainReasons)),
              validationFlags: val.validationFlags,
              duplicateMatches: dupes,
              hasUnconfirmedAiAnswers: val.hasUnconfirmedAiAnswers,
              status: val.needsClarification ? 'needs_clarification' : 'pending_review',
            });

            perPageResult.extractedItemCount++;
            if (val.needsClarification) {
              perPageResult.uncertainCount++;
              perPageResult.uncertainReasons.push(...uncertainReasons);
            }
          }

          perPageResult.uncertainReasons = Array.from(new Set(perPageResult.uncertainReasons)).slice(0, 8);
          if (perPageResult.uncertainCount > 0) {
            perPageResult.status = 'warning';
          }
        } catch (unitErr) {
          const msg = unitErr instanceof Error ? unitErr.message : 'Unit extraction failed';
          perPageResult.status = 'failed';
          perPageResult.error = msg;
          batchState.perPageResults.push(perPageResult);
          batchState.processedUnits++;
          await persistCheckpoint(params.importId, params.idToken, batchState, false);
          if (isFatalExtractionError(msg)) {
            throw unitErr;
          }
          continue;
        }

        batchState.perPageResults.push(perPageResult);
        batchState.processedUnits++;
        batchState.costEstimate.actualInputTokens = totalInputTokens;
        batchState.costEstimate.actualOutputTokens = totalOutputTokens;
        batchState.costEstimate.actualUsd = calculateActualCostUsd(totalInputTokens, totalOutputTokens);
        await persistCheckpoint(params.importId, params.idToken, batchState, false);
      }
    }

    const failedPages = batchState.perPageResults.filter((p) => p.status === 'failed').length;
    if (failedPages > 0 && batchState.extractedCount === 0) {
      batchState.status = 'failed';
      batchState.errorMessage =
        batchState.perPageResults.find((p) => p.error)?.error ||
        `All ${failedPages} page(s) failed during AI extraction.`;
      batchState.currentStep = 'Failed — inspect per-page errors and retry';
    } else {
      batchState.status = 'ready_for_review';
      batchState.currentStep =
        failedPages > 0
          ? `Ready for review (${batchState.extractedCount} extracted, ${failedPages} page(s) hit temporary AI limits — Retry resumes skipped pages)`
          : `Ready for human verification (${batchState.extractedCount} extracted, ${batchState.clarificationCount} needing clarification)`;
    }
    await persistCheckpoint(params.importId, params.idToken, batchState, false);

    return {
      ok: batchState.status !== 'failed',
      extractedCount: batchState.extractedCount,
      status: batchState.status,
    };
  } catch (err) {
    batchState.status = 'failed';
    batchState.errorMessage = err instanceof Error ? err.message : 'Document ingestion failed.';
    batchState.currentStep = 'Failed — inspect error message and retry';
    try {
      await persistCheckpoint(params.importId, params.idToken, batchState, false);
    } catch {
      // ignore secondary persistence errors on failure path
    }
    throw err;
  } finally {
    activeImportJobs.delete(params.importId);
  }
}

export async function readLocalImportState(importId: string): Promise<Record<string, unknown> | null> {
  try {
    const statePath = resolveConfinedImportPath(importId, 'state.json');
    if (!fs.existsSync(statePath)) return null;
    return JSON.parse(await fs.promises.readFile(statePath, 'utf8')) as Record<string, unknown>;
  } catch {
    return null;
  }
}

export function verifyTaskSecretHeader(providedSecret: string | undefined): boolean {
  if (!providedSecret) return false;
  const a = Buffer.from(providedSecret, 'utf8');
  const b = Buffer.from(serverConfig.taskSharedSecret, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}
