import { describe, expect, it } from 'vitest';
import {
  canApproveImportItem,
  estimateImportCost,
  hammingDistanceHex64,
  jaccardTokenSimilarity,
  matchImportRulesAndTaxonomy,
  validateExtractedImportItem,
} from './importValidation';
import type { ImportRule, TaxonomyNode } from './types';

describe('importValidation', () => {
  it('estimates import cost proportionally to units and source bytes', () => {
    const est = estimateImportCost({ sourceType: 'pdf', bytes: 240_000, unitCount: 6 });
    expect(est.unitCount).toBe(6);
    expect(est.estimatedInputTokens).toBeGreaterThan(5000);
    expect(est.estimatedOutputTokens).toBe(3300);
    expect(est.estimatedUsd).toBeGreaterThan(0);
  });

  it('computes 64-bit hex dHash Hamming distance and text Jaccard similarity', () => {
    expect(hammingDistanceHex64('ffffffffffffffff', 'ffffffffffffffff')).toBe(0);
    expect(hammingDistanceHex64('ffffffffffffffff', 'fffffffffffffffe')).toBe(1);
    const sim = jaccardTokenSimilarity(
      'Identify the structure indicated by pin A on the brachial plexus.',
      'Identify structure indicated by pin A on brachial plexus'
    );
    expect(sim).toBeGreaterThan(0.8);
  });

  it('flags unconfirmed AI-proposed answers and blocks approval until confirmed', () => {
    const draft = {
      stem: 'Identify the indicated cranial nerve.',
      imageIds: ['img_1'],
      parts: [
        {
          key: 'a',
          label: 'Part A',
          prompt: 'Name the nerve marked A.',
          marks: 1,
          mode: 'single' as const,
          answers: [{ text: 'Vagus nerve', origin: 'ai_proposed' as const, typoTolerance: 0 as const }],
        },
      ],
      associationConfidence: 'high' as const,
      needsClarification: false,
      uncertainReasons: [],
    };

    const validation = validateExtractedImportItem(draft);
    expect(validation.hasUnconfirmedAiAnswers).toBe(true);
    expect(validation.validationFlags).toContain('part_a_ai_proposed_unconfirmed');

    const checkBefore = canApproveImportItem(draft);
    expect(checkBefore.allowed).toBe(false);

    const confirmedDraft = {
      ...draft,
      parts: [
        {
          ...draft.parts[0]!,
          answers: [
            {
              text: 'Vagus nerve',
              origin: 'ai_proposed_approved' as const,
              typoTolerance: 0 as const,
              confirmedBy: 'uid_admin',
              confirmedAt: '2026-12-10T00:00:00Z',
            },
          ],
        },
      ],
    };

    const checkAfter = canApproveImportItem(confirmedDraft);
    expect(checkAfter.allowed).toBe(true);
  });

  it('applies importRules memory and falls back to taxonomy node names', () => {
    const nodes: TaxonomyNode[] = [
      {
        id: 'node_thorax',
        name: 'Thorax',
        parentId: null,
        path: [],
        depth: 0,
        order: 0,
        status: 'active',
        questionCount: 0,
        createdAt: null,
        updatedAt: null,
      },
      {
        id: 'node_heart',
        name: 'Heart & Pericardium',
        parentId: 'node_thorax',
        path: ['node_thorax'],
        depth: 1,
        order: 0,
        status: 'active',
        questionCount: 0,
        createdAt: null,
        updatedAt: null,
      },
    ];
    const rules: ImportRule[] = [
      {
        id: 'rule_1',
        courseId: 'crs_1',
        name: 'Cardiac Spots',
        keywordPattern: 'coronary, pericardium, heart',
        targetNodeIds: ['node_heart'],
        defaultDifficulty: 'medium',
        defaultTags: ['cardiovascular'],
        createdBy: 'uid_1',
        createdAt: null,
        updatedAt: null,
      },
    ];

    const matched = matchImportRulesAndTaxonomy({
      stem: 'Identify the vessel running in the anterior interventricular sulcus of the heart.',
      sourceSection: 'Thorax',
      taxonomyPathSuggestion: ['Thorax'],
      rules,
      nodes,
    });

    expect(matched.nodeIds).toContain('node_heart');
    expect(matched.tags).toContain('cardiovascular');
    expect(matched.difficulty).toBe('medium');
  });
});
