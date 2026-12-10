import path from 'node:path';
import { XMLParser } from 'fast-xml-parser';
import { assertSafeXmlBuffer, readSafeZipEntries } from './zipSecurity';

export interface ParsedMediaAsset {
  archivePath: string;
  buffer: Buffer;
}

export interface ParsedDocumentUnit {
  unitNumber: number;
  label: string;
  text: string;
  notes?: string;
  media: ParsedMediaAsset[];
}

const xmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  preserveOrder: true,
  processEntities: false,
});

function collectRels(xmlBuffer: Buffer | undefined, baseDir: string, label: string): Map<string, string> {
  const rels = new Map<string, string>();
  if (!xmlBuffer) return rels;

  const xml = assertSafeXmlBuffer(xmlBuffer, label);
  const parsed = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: '@_',
    processEntities: false,
  }).parse(xml) as {
    Relationships?: {
      Relationship?:
        | Array<{ '@_Id'?: string; '@_Target'?: string; '@_Type'?: string }>
        | { '@_Id'?: string; '@_Target'?: string; '@_Type'?: string };
    };
  };

  const rawList = parsed?.Relationships?.Relationship;
  const list = Array.isArray(rawList) ? rawList : rawList ? [rawList] : [];
  for (const rel of list) {
    const id = rel['@_Id'];
    const target = rel['@_Target'];
    if (!id || !target) continue;
    if (target.startsWith('http://') || target.startsWith('https://')) continue;
    const normalized = path.posix.normalize(path.posix.join(baseDir, target));
    rels.set(id, normalized);
  }
  return rels;
}

function walkOrderedXml(
  nodes: unknown[],
  visitor: (tagName: string, attrs: Record<string, string>, children: unknown[], textVal?: string) => void
) {
  for (const node of nodes) {
    if (!node || typeof node !== 'object') continue;
    const record = node as Record<string, unknown>;
    for (const key of Object.keys(record)) {
      if (key === ':@' || key === '#text') continue;
      const children = Array.isArray(record[key]) ? (record[key] as unknown[]) : [];
      const attrs = (record[':@'] as Record<string, string> | undefined) ?? {};
      let textVal: string | undefined;
      for (const ch of children) {
        if (ch && typeof ch === 'object' && '#text' in (ch as Record<string, unknown>)) {
          textVal = String((ch as Record<string, unknown>)['#text'] ?? '');
        }
      }
      visitor(key, attrs, children, textVal);
      walkOrderedXml(children, visitor);
    }
  }
}

export async function parseDocxFile(docxPath: string): Promise<ParsedDocumentUnit[]> {
  const entries = await readSafeZipEntries(
    docxPath,
    undefined,
    (name) =>
      name === 'word/document.xml' ||
      name === 'word/_rels/document.xml.rels' ||
      name.startsWith('word/media/')
  );

  const docBuf = entries.get('word/document.xml');
  if (!docBuf) {
    throw new Error('Invalid DOCX archive: missing word/document.xml.');
  }

  const rels = collectRels(entries.get('word/_rels/document.xml.rels'), 'word', 'word/_rels/document.xml.rels');
  const docXml = assertSafeXmlBuffer(docBuf, 'word/document.xml');
  const ordered = xmlParser.parse(docXml) as unknown[];

  interface Block {
    text: string;
    rIds: string[];
    pageBreakBefore: boolean;
  }

  const blocks: Block[] = [];
  let currentParagraphText = '';
  let currentRIds: string[] = [];
  let pageBreakPending = false;
  let inParagraph = false;

  const flushParagraph = () => {
    if (currentParagraphText.trim() || currentRIds.length > 0) {
      blocks.push({
        text: currentParagraphText.trim(),
        rIds: [...currentRIds],
        pageBreakBefore: pageBreakPending,
      });
      pageBreakPending = false;
    }
    currentParagraphText = '';
    currentRIds = [];
  };

  walkOrderedXml(ordered, (tag, attrs, children, textVal) => {
    if (tag === 'w:p') {
      if (inParagraph) flushParagraph();
      inParagraph = true;
    } else if (tag === 'w:t' && textVal !== undefined) {
      currentParagraphText += textVal;
    } else if (tag === 'w:tab') {
      currentParagraphText += ' ';
    } else if (tag === 'w:br') {
      if (attrs['@_w:type'] === 'page') {
        pageBreakPending = true;
      } else {
        currentParagraphText += '\n';
      }
    } else if (tag === 'w:lastRenderedPageBreak') {
      pageBreakPending = true;
    } else if (tag === 'a:blip') {
      const embed = attrs['@_r:embed'];
      if (embed) currentRIds.push(embed);
    } else if (tag === 'v:imagedata') {
      const rId = attrs['@_r:id'];
      if (rId) currentRIds.push(rId);
    }
    void children;
  });
  flushParagraph();

  // Group blocks into logical units/pages
  const units: ParsedDocumentUnit[] = [];
  let currentLines: string[] = [];
  let currentMediaPaths = new Set<string>();

  const pushUnit = () => {
    const text = currentLines.join('\n').trim();
    if (!text && currentMediaPaths.size === 0) return;
    const media: ParsedMediaAsset[] = [];
    for (const mediaPath of currentMediaPaths) {
      const buf = entries.get(mediaPath);
      if (buf) media.push({ archivePath: mediaPath, buffer: buf });
    }
    const idx = units.length + 1;
    units.push({
      unitNumber: idx,
      label: `Section ${idx}`,
      text,
      media,
    });
    currentLines = [];
    currentMediaPaths = new Set<string>();
  };

  for (const blk of blocks) {
    if (blk.pageBreakBefore && (currentLines.length > 0 || currentMediaPaths.size > 0)) {
      pushUnit();
    }
    if (blk.text) currentLines.push(blk.text);
    for (const rId of blk.rIds) {
      const target = rels.get(rId);
      if (target) {
        currentMediaPaths.add(target);
        currentLines.push(`[Embedded Figure: ${path.posix.basename(target)}]`);
      }
    }
    if (currentLines.length >= 18) {
      pushUnit();
    }
  }
  pushUnit();

  if (units.length === 0) {
    throw new Error('No readable text or images found in DOCX document.');
  }
  return units;
}

export async function parsePptxFile(pptxPath: string): Promise<ParsedDocumentUnit[]> {
  const entries = await readSafeZipEntries(
    pptxPath,
    undefined,
    (name) =>
      /^ppt\/slides\/slide\d+\.xml$/.test(name) ||
      /^ppt\/slides\/_rels\/slide\d+\.xml\.rels$/.test(name) ||
      /^ppt\/notesSlides\/notesSlide\d+\.xml$/.test(name) ||
      name.startsWith('ppt/media/')
  );

  const slideNames = Array.from(entries.keys())
    .filter((name) => /^ppt\/slides\/slide(\d+)\.xml$/.test(name))
    .sort((a, b) => {
      const na = Number(a.match(/slide(\d+)\.xml$/)?.[1] ?? 0);
      const nb = Number(b.match(/slide(\d+)\.xml$/)?.[1] ?? 0);
      return na - nb;
    });

  if (slideNames.length === 0) {
    throw new Error('Invalid PPTX archive: no slides found.');
  }

  const units: ParsedDocumentUnit[] = [];

  for (const slideName of slideNames) {
    const slideNum = Number(slideName.match(/slide(\d+)\.xml$/)?.[1] ?? 0);
    const slideBuf = entries.get(slideName);
    if (!slideBuf) continue;

    const slideXml = assertSafeXmlBuffer(slideBuf, slideName);
    const ordered = xmlParser.parse(slideXml) as unknown[];

    const lines: string[] = [];
    let currentLine = '';
    const rIds: string[] = [];

    walkOrderedXml(ordered, (tag, attrs, _children, textVal) => {
      if (tag === 'a:p') {
        if (currentLine.trim()) lines.push(currentLine.trim());
        currentLine = '';
      } else if (tag === 'a:t' && textVal !== undefined) {
        currentLine += textVal;
      } else if (tag === 'a:blip') {
        const embed = attrs['@_r:embed'];
        if (embed) rIds.push(embed);
      }
    });
    if (currentLine.trim()) lines.push(currentLine.trim());

    const relsName = `ppt/slides/_rels/slide${slideNum}.xml.rels`;
    const rels = collectRels(entries.get(relsName), 'ppt/slides', relsName);

    const media: ParsedMediaAsset[] = [];
    const seenPaths = new Set<string>();
    let notesText = '';

    for (const rId of rIds) {
      const target = rels.get(rId);
      if (target && !seenPaths.has(target)) {
        const buf = entries.get(target);
        if (buf) {
          seenPaths.add(target);
          media.push({ archivePath: target, buffer: buf });
        }
      }
    }

    // Check slide rels for speaker notes target
    for (const target of rels.values()) {
      if (target.startsWith('ppt/notesSlides/') && entries.has(target)) {
        const notesXml = assertSafeXmlBuffer(entries.get(target)!, target);
        const notesOrdered = xmlParser.parse(notesXml) as unknown[];
        const noteLines: string[] = [];
        let nl = '';
        walkOrderedXml(notesOrdered, (tag, _attrs, _children, textVal) => {
          if (tag === 'a:p') {
            if (nl.trim()) noteLines.push(nl.trim());
            nl = '';
          } else if (tag === 'a:t' && textVal !== undefined) {
            nl += textVal;
          }
        });
        if (nl.trim()) noteLines.push(nl.trim());
        notesText = noteLines.join('\n').trim();
      }
    }

    units.push({
      unitNumber: slideNum,
      label: `Slide ${slideNum}`,
      text: lines.join('\n').trim(),
      notes: notesText || undefined,
      media,
    });
  }

  return units;
}
