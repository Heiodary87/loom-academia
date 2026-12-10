import fs from 'node:fs';
import path from 'node:path';
import { parse } from 'csv-parse/sync';
import { readSafeZipEntries } from './zipSecurity';

export interface ParsedCsvRow {
  rowNumber: number;
  stem: string;
  partAPrompt: string;
  partAAnswer: string;
  partBPrompt?: string;
  partBAnswer?: string;
  topic?: string;
  difficulty?: string;
  tags: string[];
  explanation: string;
  imageFilename?: string;
  imageBuffer?: Buffer;
}

export async function parseCsvAndZipPackage(params: {
  primaryPath: string;
  primaryExt: '.csv' | '.zip';
  companionZipPath?: string;
}): Promise<ParsedCsvRow[]> {
  let csvText = '';
  const imageBuffers = new Map<string, Buffer>();

  const loadZipImagesAndMaybeCsv = async (zipPath: string, acceptCsv: boolean) => {
    const entries = await readSafeZipEntries(zipPath);
    for (const [entryPath, buf] of entries.entries()) {
      const lower = entryPath.toLowerCase();
      if (acceptCsv && lower.endsWith('.csv') && !csvText) {
        csvText = buf.toString('utf8');
        continue;
      }
      if (/\.(png|jpe?g|webp)$/i.test(lower)) {
        const baseName = path.posix.basename(lower);
        imageBuffers.set(lower, buf);
        imageBuffers.set(baseName, buf);
      }
    }
  };

  if (params.primaryExt === '.csv') {
    csvText = await fs.promises.readFile(params.primaryPath, 'utf8');
    if (params.companionZipPath) {
      await loadZipImagesAndMaybeCsv(params.companionZipPath, false);
    }
  } else {
    await loadZipImagesAndMaybeCsv(params.primaryPath, true);
  }

  if (!csvText.trim()) {
    throw new Error('No CSV data found in the uploaded CSV/ZIP package.');
  }

  const records = parse(csvText, {
    columns: true,
    skip_empty_lines: true,
    trim: true,
    bom: true,
  }) as Record<string, string>[];

  if (records.length === 0) {
    throw new Error('CSV contains no question rows.');
  }

  return records.slice(0, 500).map((row, idx) => {
    const norm: Record<string, string> = {};
    for (const [k, v] of Object.entries(row)) {
      norm[k.trim().toLowerCase().replace(/\s+/g, '_')] = String(v ?? '').trim();
    }

    const imageFilename = norm.image_filename || norm.image || norm.figure || '';
    const lookupKey = imageFilename.toLowerCase();
    const matchedBuffer =
      (lookupKey ? imageBuffers.get(lookupKey) ?? imageBuffers.get(path.posix.basename(lookupKey)) : undefined);

    return {
      rowNumber: idx + 1,
      stem: norm.stem || norm.question || norm.prompt || '',
      partAPrompt: norm.part_a_prompt || norm.part_a || norm.question_a || 'Identify the marked structure.',
      partAAnswer: norm.part_a_answer || norm.answer_a || norm.answer || '',
      partBPrompt: norm.part_b_prompt || norm.part_b || undefined,
      partBAnswer: norm.part_b_answer || norm.answer_b || undefined,
      topic: norm.topic || norm.taxonomy || undefined,
      difficulty: norm.difficulty || undefined,
      tags: (norm.tags || '')
        .split(/[;,]/)
        .map((s) => s.trim())
        .filter(Boolean),
      explanation: norm.explanation || norm.rationale || '',
      imageFilename: imageFilename || undefined,
      imageBuffer: matchedBuffer,
    };
  });
}
