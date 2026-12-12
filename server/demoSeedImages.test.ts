import fs from 'node:fs/promises';
import { afterAll, describe, expect, it } from 'vitest';
import {
  DEMO_ATLAS_PLATES,
  restoreDemoAtlasImageIfMissing,
} from './demoSeedImages';
import {
  deleteStoredImageFiles,
  getVariantFilePath,
  signImageUrl,
  verifyImageSignature,
} from './imageService';

describe('demoSeedImages recovery & signing', () => {
  const createdIds: string[] = [];

  afterAll(async () => {
    for (const id of createdIds) {
      await deleteStoredImageFiles(id);
    }
  });

  it('regenerates missing thumb, display, and zoom WebP files for all 10 demo plates', async () => {
    for (const [idx, spec] of DEMO_ATLAS_PLATES.entries()) {
      const testId = `img_test_restore_${idx}_${Date.now()}`;
      createdIds.push(testId);

      expect(await getVariantFilePath(testId, 'display')).toBeNull();

      const restored = await restoreDemoAtlasImageIfMissing(testId, {
        rights: { ownerOrSource: spec.ownerOrSource },
      });
      expect(restored).toBe(true);

      const thumbPath = await getVariantFilePath(testId, 'thumb');
      const displayPath = await getVariantFilePath(testId, 'display');
      const zoomPath = await getVariantFilePath(testId, 'zoom');

      expect(thumbPath).not.toBeNull();
      expect(displayPath).not.toBeNull();
      expect(zoomPath).not.toBeNull();

      const stat = await fs.stat(displayPath!);
      expect(stat.size).toBeGreaterThan(1000);
    }
  }, 15_000);

  it('ignores non-demo custom upload docs without throwing', async () => {
    const restored = await restoreDemoAtlasImageIfMissing('img_custom_upload_123', {
      rights: { ownerOrSource: 'Department Cadaver Photo 2025' },
    });
    expect(restored).toBe(false);
  });

  it('produces valid verifiable signed variant URLs', () => {
    const url = signImageUrl('img_abc123', 'display', 'user_1');
    const parsed = new URL(url, 'http://localhost');
    const uid = parsed.searchParams.get('uid') ?? '';
    const exp = Number(parsed.searchParams.get('exp') ?? 0);
    const sig = parsed.searchParams.get('sig') ?? '';

    expect(verifyImageSignature('img_abc123', 'display', uid, exp, sig)).toBe(true);
    expect(verifyImageSignature('img_abc123', 'zoom', uid, exp, sig)).toBe(false);
  });
});
