import {
  normaliseAnswerText,
  type ImportCostEstimate,
  type ImportItem,
  type ImportPartDraft,
  type ImportRule,
  type ImportSourceType,
  type TaxonomyNode,
} from './types';

// Transparent pricing estimate baseline for gemini-4-hydrogen (USD per 1M tokens)
const INPUT_USD_PER_M = 0.15;
const OUTPUT_USD_PER_M = 0.6;

export function estimateImportCost(params: {
  sourceType: ImportSourceType;
  bytes: number;
  unitCount: number;
  model?: string;
}): ImportCostEstimate {
  const units = Math.max(1, params.unitCount);
  const imageTokensPerUnit = params.sourceType === 'csv_zip' ? 200 : 520;
  const textTokensPerUnit = Math.min(2500, Math.max(300, Math.round(params.bytes / units / 4)));
  const estimatedInputTokens = units * (imageTokensPerUnit + textTokensPerUnit + 450);
  const estimatedOutputTokens = units * 550;
  const estimatedUsd = Number(
    (
      (estimatedInputTokens / 1_000_000) * INPUT_USD_PER_M +
      (estimatedOutputTokens / 1_000_000) * OUTPUT_USD_PER_M
    ).toFixed(5)
  );

  return {
    model: params.model || 'gemini-4-hydrogen',
    unitCount: units,
    estimatedInputTokens,
    estimatedOutputTokens,
    estimatedUsd,
  };
}

export function calculateActualCostUsd(inputTokens: number, outputTokens: number): number {
  return Number(
    (
      (inputTokens / 1_000_000) * INPUT_USD_PER_M +
      (outputTokens / 1_000_000) * OUTPUT_USD_PER_M
    ).toFixed(5)
  );
}

export function hammingDistanceHex64(a?: string, b?: string): number {
  if (!a || !b || a.length !== 16 || b.length !== 16) return 64;
  let dist = 0;
  for (let i = 0; i < 16; i++) {
    const x = parseInt(a[i]!, 16) ^ parseInt(b[i]!, 16);
    if (Number.isNaN(x)) return 64;
    let v = x;
    while (v > 0) {
      dist += v & 1;
      v >>= 1;
    }
  }
  return dist;
}

export function jaccardTokenSimilarity(a: string, b: string): number {
  const tokensA = new Set(
    normaliseAnswerText(a)
      .split(' ')
      .filter((t) => t.length >= 2)
  );
  const tokensB = new Set(
    normaliseAnswerText(b)
      .split(' ')
      .filter((t) => t.length >= 2)
  );
  if (tokensA.size === 0 || tokensB.size === 0) return 0;

  let intersection = 0;
  for (const t of tokensA) {
    if (tokensB.has(t)) intersection++;
  }
  const union = tokensA.size + tokensB.size - intersection;
  return union === 0 ? 0 : Number((intersection / union).toFixed(3));
}

export function hasUnconfirmedAiProposedAnswers(parts: ImportPartDraft[]): boolean {
  return parts.some((p) => p.answers.some((a) => a.origin === 'ai_proposed'));
}

export function validateExtractedImportItem(input: {
  stem: string;
  parts: ImportPartDraft[];
  imageIds: string[];
  associationConfidence: 'high' | 'medium' | 'low';
  needsClarification: boolean;
  uncertainReasons: string[];
}): {
  validationFlags: string[];
  needsClarification: boolean;
  hasUnconfirmedAiAnswers: boolean;
} {
  const flags: string[] = [];

  if (input.stem.trim().length < 5) {
    flags.push('short_or_missing_stem');
  }
  if (input.parts.length === 0) {
    flags.push('missing_question_parts');
  }
  for (const part of input.parts) {
    if (!part.prompt.trim()) {
      flags.push(`part_${part.key}_missing_prompt`);
    }
    if (part.answers.length === 0) {
      flags.push(`part_${part.key}_missing_answer`);
    }
    if (part.answers.some((a) => a.origin === 'ai_proposed')) {
      flags.push(`part_${part.key}_ai_proposed_unconfirmed`);
    }
  }
  if (input.imageIds.length === 0) {
    flags.push('missing_associated_image');
  }
  if (input.associationConfidence !== 'high') {
    flags.push(`image_association_${input.associationConfidence}_confidence`);
  }

  const hasUnconfirmed = hasUnconfirmedAiProposedAnswers(input.parts);
  const needsClarification =
    input.needsClarification ||
    input.uncertainReasons.length > 0 ||
    input.imageIds.length === 0 ||
    input.associationConfidence !== 'high' ||
    input.parts.some((p) => p.answers.length === 0);

  return {
    validationFlags: Array.from(new Set(flags)),
    needsClarification,
    hasUnconfirmedAiAnswers: hasUnconfirmed,
  };
}

export function canApproveImportItem(item: Pick<ImportItem, 'stem' | 'parts' | 'imageIds'>): {
  allowed: boolean;
  reason?: string;
} {
  if (!item.stem.trim()) {
    return { allowed: false, reason: 'Question stem is required.' };
  }
  if (item.imageIds.length === 0) {
    return { allowed: false, reason: 'Associate at least one image before approving.' };
  }
  if (item.parts.length === 0) {
    return { allowed: false, reason: 'At least one question part is required.' };
  }
  for (const part of item.parts) {
    if (!part.prompt.trim()) {
      return { allowed: false, reason: `Part ${part.label} requires a prompt.` };
    }
    if (part.answers.length === 0) {
      return { allowed: false, reason: `Part ${part.label} requires at least one accepted answer.` };
    }
    if (part.answers.some((a) => a.origin === 'ai_proposed')) {
      return {
        allowed: false,
        reason: `Part ${part.label} contains an unconfirmed AI-proposed answer. Confirm or replace it before approving.`,
      };
    }
  }
  return { allowed: true };
}

export function matchImportRulesAndTaxonomy(params: {
  stem: string;
  sourceSection?: string;
  taxonomyPathSuggestion: string[];
  rules: ImportRule[];
  nodes: TaxonomyNode[];
}): { nodeIds: string[]; tags: string[]; difficulty?: 'easy' | 'medium' | 'hard' } {
  const haystack = `${params.sourceSection ?? ''} ${params.stem} ${params.taxonomyPathSuggestion.join(' ')}`.toLowerCase();
  const nodeIds = new Set<string>();
  const tags = new Set<string>();
  let difficulty: 'easy' | 'medium' | 'hard' | undefined;

  for (const rule of params.rules) {
    const pattern = rule.keywordPattern.trim().toLowerCase();
    if (!pattern) continue;
    const terms = pattern
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean);
    if (terms.some((term) => haystack.includes(term))) {
      rule.targetNodeIds.forEach((id) => nodeIds.add(id));
      rule.defaultTags.forEach((tag) => tags.add(tag));
      if (!difficulty && rule.defaultDifficulty) {
        difficulty = rule.defaultDifficulty;
      }
    }
  }

  if (nodeIds.size === 0 && params.taxonomyPathSuggestion.length > 0) {
    for (const suggestion of params.taxonomyPathSuggestion) {
      const clean = suggestion.trim().toLowerCase();
      if (!clean) continue;
      const match = params.nodes.find(
        (n) =>
          n.status === 'active' &&
          (n.name.toLowerCase() === clean || n.name.toLowerCase().includes(clean) || clean.includes(n.name.toLowerCase()))
      );
      if (match) {
        nodeIds.add(match.id);
      }
    }
  }

  return {
    nodeIds: Array.from(nodeIds),
    tags: Array.from(tags),
    difficulty,
  };
}
