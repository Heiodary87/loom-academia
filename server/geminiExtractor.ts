import { GoogleGenAI, Type, type Schema } from '@google/genai';
import { z } from 'zod';
import { resolveActiveGeminiModel, serverConfig } from './config';

export const ACADEMIC_EXTRACTION_SYSTEM_INSTRUCTION = `You are a meticulous medical, anatomy, pathology, and life-sciences academic spot-test extraction engine for Loom Academia.

Your task is to inspect a single source document page, slide, or section (both its extracted text and any rendered page/slide or embedded figure images) and produce structured candidate spot-test questions for human faculty review.

CRITICAL RULES — FOLLOW WITHOUT EXCEPTION:
1. VERBATIM SOURCE EXTRACTION FIRST:
   - Extract question stems, clinical vignettes, original question numbers, and lettered/numbered sub-parts (Part A, Part B, etc.) faithfully from the source material.
   - If the source text/slide/notes explicitly provide an answer or marking point, extract it with answerOrigin: "document".
   - NEVER fabricate a claim that an answer came from the document if it is not visibly written in the text, slide, speaker notes, or image labels.

2. AI-PROPOSED ANSWERS:
   - If a question has NO explicit answer in the document, you MAY propose an academically accurate candidate answer ONLY if you mark answerOrigin strictly as "ai_proposed".
   - If you cannot reliably determine an answer, leave proposedAnswers empty and set needsClarification: true.

3. FIGURE & IMAGE ASSOCIATION (UNCERTAINTY REPORTING):
   - For PDF pages: return boundingBoxes (normalized 0.0 to 1.0 coordinates: x, y, w, h) for each distinct anatomical/clinical figure, radiograph, slide, or diagram relevant to a question.
   - For DOCX/PPTX units: return mediaIndices (0-based indices into the provided embedded media images) matching each question.
   - Whenever an image-to-question association is ambiguous (e.g., multiple figures on one page, figure on adjacent margin, low-resolution/handwritten scan, unclear label arrow, or missing answer), set:
     - associationConfidence: "medium" or "low"
     - needsClarification: true
     - uncertainReasons: concrete short explanations of what is uncertain
     - clarificationQuestion: a specific question for the faculty reviewer to resolve.

4. TAXONOMY & CLASSIFICATION:
   - Suggest a concise taxonomyPathSuggestion array (from broad system/region to specific subtopic, matching the provided course taxonomy where possible), appropriate difficulty ("easy", "medium", or "hard"), and relevant academic tags.

5. NON-QUESTION PAGES:
   - If a page/slide is solely a title slide, syllabus cover, administrative notice, or bibliography with no inspectable spot-test or factual assessment content, return items: [] and note it cleanly.`;

const ExtractionResponseSchema: Schema = {
  type: Type.OBJECT,
  properties: {
    pageSummary: { type: Type.STRING },
    isTitleOrNonQuestionPage: { type: Type.BOOLEAN },
    uncertainNotes: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
    },
    items: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          originalNumber: { type: Type.STRING },
          sourceSection: { type: Type.STRING },
          stem: { type: Type.STRING },
          parts: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                key: { type: Type.STRING },
                label: { type: Type.STRING },
                prompt: { type: Type.STRING },
                marks: { type: Type.INTEGER },
                mode: { type: Type.STRING },
                proposedAnswers: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      text: { type: Type.STRING },
                      answerOrigin: { type: Type.STRING },
                      typoTolerance: { type: Type.INTEGER },
                    },
                    required: ['text', 'answerOrigin'],
                  },
                },
              },
              required: ['key', 'label', 'prompt', 'proposedAnswers'],
            },
          },
          explanation: { type: Type.STRING },
          difficulty: { type: Type.STRING },
          tags: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
          },
          taxonomyPathSuggestion: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
          },
          boundingBoxes: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                x: { type: Type.NUMBER },
                y: { type: Type.NUMBER },
                w: { type: Type.NUMBER },
                h: { type: Type.NUMBER },
                caption: { type: Type.STRING },
              },
              required: ['x', 'y', 'w', 'h'],
            },
          },
          mediaIndices: {
            type: Type.ARRAY,
            items: { type: Type.INTEGER },
          },
          associationConfidence: { type: Type.STRING },
          needsClarification: { type: Type.BOOLEAN },
          clarificationQuestion: { type: Type.STRING },
          uncertainReasons: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
          },
        },
        required: [
          'stem',
          'parts',
          'associationConfidence',
          'needsClarification',
          'uncertainReasons',
        ],
      },
    },
  },
  required: ['items'],
};

const ExtractedItemZod = z.object({
  originalNumber: z.string().optional(),
  sourceSection: z.string().optional(),
  stem: z.string().default(''),
  parts: z
    .array(
      z.object({
        key: z.string().default('A'),
        label: z.string().default('Part A'),
        prompt: z.string().default('Identify the indicated structure.'),
        marks: z.number().int().min(1).max(20).optional().default(1),
        mode: z.enum(['single', 'any_of', 'all_of']).optional().default('single'),
        proposedAnswers: z
          .array(
            z.object({
              text: z.string(),
              answerOrigin: z.enum(['document', 'ai_proposed']).catch('ai_proposed'),
              typoTolerance: z.number().int().min(0).max(2).optional().default(0),
            })
          )
          .default([]),
      })
    )
    .default([]),
  explanation: z.string().optional().default(''),
  difficulty: z.enum(['easy', 'medium', 'hard']).optional().default('medium'),
  tags: z.array(z.string()).optional().default([]),
  taxonomyPathSuggestion: z.array(z.string()).optional().default([]),
  boundingBoxes: z
    .array(
      z.object({
        x: z.number().min(0).max(1),
        y: z.number().min(0).max(1),
        w: z.number().min(0.02).max(1),
        h: z.number().min(0.02).max(1),
        caption: z.string().optional(),
      })
    )
    .optional()
    .default([]),
  mediaIndices: z.array(z.number().int().min(0)).optional().default([]),
  associationConfidence: z.enum(['high', 'medium', 'low']).catch('medium'),
  needsClarification: z.boolean().default(false),
  clarificationQuestion: z.string().optional(),
  uncertainReasons: z.array(z.string()).default([]),
});

const ExtractionPayloadZod = z.object({
  pageSummary: z.string().optional().default(''),
  isTitleOrNonQuestionPage: z.boolean().optional().default(false),
  uncertainNotes: z.array(z.string()).optional().default([]),
  items: z.array(ExtractedItemZod).default([]),
});

export type GeminiExtractedUnit = z.infer<typeof ExtractionPayloadZod>;
export type GeminiExtractedItem = z.infer<typeof ExtractedItemZod>;

export function isGeminiConfigured(): boolean {
  return Boolean((process.env.GEMINI_API_KEY || serverConfig.geminiApiKey || '').trim());
}

export async function extractDocumentUnitWithGemini(params: {
  courseName: string;
  taxonomyLabels: string[];
  confusableTerms: string[];
  unitLabel: string;
  unitNumber: number;
  sourceType: 'pdf' | 'docx' | 'pptx';
  text: string;
  notes?: string;
  isScanned?: boolean;
  pageImage?: { buffer: Buffer; mimeType: string };
  mediaImages?: Array<{ index: number; name: string; buffer: Buffer; mimeType: string }>;
}): Promise<{
  extraction: GeminiExtractedUnit;
  inputTokens: number;
  outputTokens: number;
  model: string;
}> {
  const apiKey = (process.env.GEMINI_API_KEY || serverConfig.geminiApiKey || '').trim();
  if (!apiKey) {
    throw new Error(
      'GEMINI_API_KEY is not configured in server environment secrets. Add GEMINI_API_KEY in Settings > Secrets to run AI document extraction.'
    );
  }

  const primaryModel = resolveActiveGeminiModel(serverConfig.geminiModel);
  const candidateModels = Array.from(new Set([primaryModel, 'gemini-3.5-flash-lite']));
  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });

  const promptLines = [
    `Course: ${params.courseName}`,
    `Source Type: ${params.sourceType.toUpperCase()} (${params.unitLabel})`,
    params.isScanned
      ? 'Scan Status: SCANNED / IMAGE-ONLY PAGE (rely carefully on the attached page image; flag low-confidence OCR or unclear labels).'
      : 'Scan Status: Digital text + visuals available.',
    params.taxonomyLabels.length > 0
      ? `Existing Course Taxonomy Topics: ${params.taxonomyLabels.slice(0, 60).join(' | ')}`
      : 'Existing Course Taxonomy Topics: (none defined yet)',
    params.confusableTerms.length > 0
      ? `Course Confusable / Watchlist Terms: ${params.confusableTerms.slice(0, 40).join(', ')}`
      : '',
    '',
    '--- EXTRACTED SOURCE TEXT ---',
    params.text.trim() ? params.text.slice(0, 12000) : '(No extractable text layer on this unit)',
    params.notes?.trim() ? `\n--- SPEAKER NOTES / ANSWER HINTS ---\n${params.notes.slice(0, 4000)}` : '',
    params.mediaImages && params.mediaImages.length > 0
      ? `\n--- EMBEDDED MEDIA INDICES ---\n${params.mediaImages
          .map((m) => `mediaIndex ${m.index}: ${m.name}`)
          .join('\n')}`
      : '',
    '',
    'Extract all inspectable spot-test questions on this unit strictly per the JSON schema.',
  ]
    .filter(Boolean)
    .join('\n');

  const parts: Array<{ text: string } | { inlineData: { data: string; mimeType: string } }> = [
    { text: promptLines },
  ];

  if (params.pageImage) {
    parts.push({
      inlineData: {
        data: params.pageImage.buffer.toString('base64'),
        mimeType: params.pageImage.mimeType,
      },
    });
  }

  if (params.mediaImages && params.mediaImages.length > 0) {
    for (const media of params.mediaImages.slice(0, 6)) {
      parts.push({
        inlineData: {
          data: media.buffer.toString('base64'),
          mimeType: media.mimeType,
        },
      });
    }
  }

  let response: Awaited<ReturnType<typeof ai.models.generateContent>> | null = null;
  let activeModelUsed = primaryModel;
  let lastError: unknown = null;

  for (const candidateModel of candidateModels) {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        response = await ai.models.generateContent({
          model: candidateModel,
          contents: [{ role: 'user', parts }],
          config: {
            systemInstruction: ACADEMIC_EXTRACTION_SYSTEM_INSTRUCTION,
            responseMimeType: 'application/json',
            responseSchema: ExtractionResponseSchema,
          },
        });
        activeModelUsed = candidateModel;
        break;
      } catch (err) {
        lastError = err;
        const msg = err instanceof Error ? err.message : String(err);
        const isTransient =
          msg.includes('503') ||
          msg.includes('UNAVAILABLE') ||
          msg.includes('429') ||
          msg.includes('RESOURCE_EXHAUSTED');
        const isModelNotFound = msg.includes('404') || msg.includes('NOT_FOUND');
        if (isModelNotFound) {
          break;
        }
        if (isTransient && attempt < 2) {
          const delayMs = attempt === 0 ? 1500 : 3500;
          await new Promise((resolve) => setTimeout(resolve, delayMs));
          continue;
        }
        if (!isTransient) {
          throw err;
        }
      }
    }
    if (response) break;
  }

  if (!response) {
    throw lastError instanceof Error
      ? lastError
      : new Error(`Gemini extraction failed for ${params.unitLabel}.`);
  }

  const rawText = response.text?.trim() ?? '';
  if (!rawText) {
    throw new Error(`Gemini returned an empty response for ${params.unitLabel}.`);
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawText);
  } catch (err) {
    throw new Error(
      `Gemini returned non-JSON output for ${params.unitLabel}: ${
        err instanceof Error ? err.message : 'parse error'
      }`,
      { cause: err }
    );
  }

  const extraction = ExtractionPayloadZod.parse(parsedJson);
  const inputTokens = response.usageMetadata?.promptTokenCount ?? 0;
  const outputTokens = response.usageMetadata?.candidatesTokenCount ?? 0;

  return {
    extraction,
    inputTokens,
    outputTokens,
    model: activeModelUsed,
  };
}
