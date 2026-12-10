import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import sharp from 'sharp';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';

const execFileAsync = promisify(execFile);

export interface PdfPageInfo {
  page: number;
  text: string;
  isScanned: boolean;
  renderedPngPath: string;
}

export async function inspectAndRenderPdf(
  pdfPath: string,
  renderDir: string,
  maxPages = 80
): Promise<{ pageCount: number; pages: PdfPageInfo[] }> {
  const bytes = await fs.promises.readFile(pdfPath);
  const loadingTask = getDocument({ data: new Uint8Array(bytes), verbosity: 0 });
  const pdfDoc = await loadingTask.promise;

  const pageCount = pdfDoc.numPages;
  if (pageCount < 1) {
    throw new Error('PDF contains zero pages.');
  }
  if (pageCount > maxPages) {
    throw new Error(`PDF has ${pageCount} pages, exceeding the ${maxPages}-page import limit.`);
  }

  const pageTexts: string[] = [];
  for (let p = 1; p <= pageCount; p++) {
    const page = await pdfDoc.getPage(p);
    const content = await page.getTextContent();
    const strings = content.items
      .map((item) => ('str' in item ? String(item.str) : ''))
      .filter(Boolean);
    pageTexts.push(strings.join(' ').replace(/\s+/g, ' ').trim());
  }
  await pdfDoc.cleanup();

  await fs.promises.mkdir(renderDir, { recursive: true });
  const outPattern = path.join(renderDir, 'page-%04d.png');

  await execFileAsync(
    'gs',
    [
      '-dSAFER',
      '-dBATCH',
      '-dNOPAUSE',
      '-sDEVICE=png16m',
      '-r150',
      `-sOutputFile=${outPattern}`,
      pdfPath,
    ],
    { timeout: 120_000 }
  );

  const pages: PdfPageInfo[] = [];
  for (let p = 1; p <= pageCount; p++) {
    const fileName = `page-${String(p).padStart(4, '0')}.png`;
    const renderedPngPath = path.join(renderDir, fileName);
    if (!fs.existsSync(renderedPngPath)) {
      throw new Error(`Failed to render PDF page ${p}.`);
    }
    const text = pageTexts[p - 1] ?? '';
    pages.push({
      page: p,
      text,
      isScanned: text.length < 40,
      renderedPngPath,
    });
  }

  return { pageCount, pages };
}

export async function cropFigureFromRenderedPage(
  renderedPngPath: string,
  bbox: { x: number; y: number; w: number; h: number }
): Promise<Buffer> {
  const meta = await sharp(renderedPngPath).metadata();
  const imgW = meta.width ?? 0;
  const imgH = meta.height ?? 0;
  if (imgW < 20 || imgH < 20) {
    throw new Error('Rendered PDF page dimensions are invalid.');
  }

  const pad = 0.015;
  const nx = Math.max(0, Math.min(0.95, bbox.x - pad));
  const ny = Math.max(0, Math.min(0.95, bbox.y - pad));
  const nw = Math.max(0.05, Math.min(1 - nx, bbox.w + pad * 2));
  const nh = Math.max(0.05, Math.min(1 - ny, bbox.h + pad * 2));

  const left = Math.max(0, Math.floor(nx * imgW));
  const top = Math.max(0, Math.floor(ny * imgH));
  const width = Math.max(16, Math.min(imgW - left, Math.floor(nw * imgW)));
  const height = Math.max(16, Math.min(imgH - top, Math.floor(nh * imgH)));

  return sharp(renderedPngPath).extract({ left, top, width, height }).png().toBuffer();
}
