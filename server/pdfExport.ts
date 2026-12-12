import type { CourseAnalyticsSnapshot } from '../shared/types';

function sanitizePdfText(raw: string): string {
  // Replace non-ASCII punctuation cleanly for Helvetica WinAnsiEncoding and escape PDF parens/backslashes
  return raw
    .replace(/[\u2013\u2014\u2212]/g, '-')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\u00B7/g, '|')
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
}

function wrapText(raw: string, maxChars: number): string[] {
  const words = raw.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [''];
  const lines: string[] = [];
  let current = '';
  for (const w of words) {
    if (current.length + w.length + 1 <= maxChars) {
      current = current ? `${current} ${w}` : w;
    } else {
      if (current) lines.push(current);
      current = w.length > maxChars ? `${w.slice(0, maxChars - 3)}...` : w;
    }
  }
  if (current) lines.push(current);
  return lines;
}

interface PdfLine {
  text: string;
  size?: number;
  bold?: boolean;
  gapAfter?: number;
}

export function generateCourseAnalyticsPdf(params: {
  courseName: string;
  courseCode?: string;
  snapshot: CourseAnalyticsSnapshot;
}): Buffer {
  const { courseName, courseCode, snapshot } = params;
  const lines: PdfLine[] = [];

  lines.push({
    text: `Loom Academia Analytics Report${courseCode ? ` - ${courseCode}` : ''}`,
    size: 16,
    bold: true,
    gapAfter: 6,
  });
  lines.push({
    text: `Course: ${courseName}`,
    size: 12,
    bold: true,
    gapAfter: 4,
  });
  lines.push({
    text: `Generated: ${new Date(snapshot.computedAtMs).toISOString()}`,
    size: 9,
    gapAfter: 12,
  });

  lines.push({ text: 'COHORT & ASSESSMENT SUMMARY', size: 11, bold: true, gapAfter: 6 });
  lines.push({
    text: `Total Attempts: ${snapshot.totalAttempts}   Completed: ${snapshot.completedAttempts}   In Progress: ${snapshot.inProgressAttempts}   Distinct Students: ${snapshot.distinctStudents}`,
    size: 10,
    gapAfter: 4,
  });
  lines.push({
    text: `Mean Score: ${snapshot.meanScorePct}%   Median Score: ${snapshot.medianScorePct}%   Pass Rate (>=50%): ${snapshot.passRatePct}%`,
    size: 10,
    gapAfter: 4,
  });
  lines.push({
    text: `On-Time Response Rate: ${snapshot.onTimeRatePct}%   Mean Duration: ${snapshot.meanDurationSeconds}s   Open Disputes: ${snapshot.openDisputesCount}`,
    size: 10,
    gapAfter: 14,
  });

  lines.push({ text: 'TOPIC ACCURACY BREAKDOWN', size: 11, bold: true, gapAfter: 6 });
  if (snapshot.topicStats.length === 0) {
    lines.push({ text: 'No topic responses recorded yet.', size: 9, gapAfter: 8 });
  } else {
    for (const t of snapshot.topicStats) {
      lines.push({
        text: `- ${t.nodeName}: ${t.accuracyPct}% accuracy (${t.responsesCount} responses across ${t.questionCount} questions)`,
        size: 9,
        gapAfter: 4,
      });
    }
  }
  lines.push({ text: '', size: 8, gapAfter: 8 });

  lines.push({ text: 'ITEM ANALYSIS (FACILITY p & DISCRIMINATION D)', size: 11, bold: true, gapAfter: 6 });
  if (snapshot.itemAnalysis.length === 0) {
    lines.push({ text: 'No completed station responses available yet.', size: 9, gapAfter: 6 });
  } else {
    for (const [idx, item] of snapshot.itemAnalysis.entries()) {
      const discText =
        item.discriminationIndex === null ? 'n/a' : item.discriminationIndex.toFixed(2);
      const flagsText = item.flags.length > 0 ? ` [${item.flags.join(', ')}]` : '';
      const header = `${idx + 1}. QID ${item.questionId} | Att: ${item.attemptsCount} | p=${item.facilityIndex.toFixed(2)} | D=${discText} | Timeouts: ${item.timeoutCount} | Confusable: ${item.confusableRejectCount}${flagsText}`;
      for (const wrapped of wrapText(header, 95)) {
        lines.push({ text: wrapped, size: 9, bold: true, gapAfter: 2 });
      }
      for (const wrappedStem of wrapText(item.stemPreview || '', 95).slice(0, 2)) {
        lines.push({ text: `   ${wrappedStem}`, size: 8, gapAfter: 2 });
      }
      if (item.topWrongAnswers.length > 0) {
        const wrongSummary = item.topWrongAnswers
          .map((w) => `"${w.answer}" (${w.count})`)
          .join(', ');
        lines.push({ text: `   Top distractors: ${wrongSummary}`, size: 8, gapAfter: 5 });
      } else {
        lines.push({ text: '', size: 4, gapAfter: 3 });
      }
    }
  }

  // Paginate lines across Letter pages (612 x 792 pt)
  const topMargin = 745;
  const bottomMargin = 55;
  const pages: string[] = [];
  let currentOps: string[] = [];
  let y = topMargin;

  const pushPage = () => {
    if (currentOps.length > 0) {
      pages.push(currentOps.join('\n'));
      currentOps = [];
    }
    y = topMargin;
  };

  for (const line of lines) {
    const size = line.size ?? 10;
    const step = size + (line.gapAfter ?? 4);
    if (y - step < bottomMargin) {
      pushPage();
    }
    if (line.text.length > 0) {
      const fontKey = line.bold ? 'F2' : 'F1';
      currentOps.push(
        `BT /${fontKey} ${size} Tf 48 ${y} Td (${sanitizePdfText(line.text)}) Tj ET`
      );
    }
    y -= step;
  }
  pushPage();

  if (pages.length === 0) {
    pages.push('BT /F1 11 Tf 48 740 Td (No analytics data) Tj ET');
  }

  // Build PDF object table:
  // 1: Catalog, 2: Pages, 3: Helvetica (/F1), 4: Helvetica-Bold (/F2), then per page: content + page objects
  const objects: string[] = [];
  const pageObjNums: number[] = [];

  objects.push('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
  objects.push(''); // placeholder for obj 2 (/Pages)
  objects.push('3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n');
  objects.push('4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>\nendobj\n');

  let nextObjId = 5;
  for (const contentStream of pages) {
    const contentId = nextObjId++;
    const pageId = nextObjId++;
    pageObjNums.push(pageId);

    const streamBytes = Buffer.byteLength(contentStream, 'utf8');
    objects.push(
      `${contentId} 0 obj\n<< /Length ${streamBytes} >>\nstream\n${contentStream}\nendstream\nendobj\n`
    );
    objects.push(
      `${pageId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentId} 0 R >>\nendobj\n`
    );
  }

  objects[1] = `2 0 obj\n<< /Type /Pages /Kids [${pageObjNums.map((n) => `${n} 0 R`).join(' ')}] /Count ${pageObjNums.length} >>\nendobj\n`;

  const chunks: Buffer[] = [Buffer.from('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n', 'binary')];
  const offsets: number[] = [0];
  let byteCursor = chunks[0]!.length;

  for (const objText of objects) {
    offsets.push(byteCursor);
    const buf = Buffer.from(objText, 'utf8');
    chunks.push(buf);
    byteCursor += buf.length;
  }

  const xrefOffset = byteCursor;
  const xrefLines = [
    `xref\n0 ${objects.length + 1}\n`,
    '0000000000 65535 f \n',
    ...offsets.slice(1).map((off) => `${String(off).padStart(10, '0')} 00000 n \n`),
    `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`,
  ];
  chunks.push(Buffer.from(xrefLines.join(''), 'utf8'));

  return Buffer.concat(chunks);
}
