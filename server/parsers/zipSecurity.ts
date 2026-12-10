import path from 'node:path';
import yauzl from 'yauzl';

export interface ZipSafetyOptions {
  maxEntries?: number;
  maxTotalUncompressedBytes?: number;
  maxEntryBytes?: number;
  maxCompressionRatio?: number;
}

export interface SafeZipEntry {
  fileName: string;
  buffer: Buffer;
}

const DEFAULT_OPTIONS: Required<ZipSafetyOptions> = {
  maxEntries: 2500,
  maxTotalUncompressedBytes: 150 * 1024 * 1024,
  maxEntryBytes: 30 * 1024 * 1024,
  maxCompressionRatio: 120,
};

function isSafeArchivePath(entryName: string): boolean {
  if (!entryName || entryName.includes('\0')) return false;
  if (entryName.startsWith('/') || entryName.startsWith('\\')) return false;
  const normalized = path.posix.normalize(entryName.replace(/\\/g, '/'));
  if (normalized.startsWith('..') || normalized.includes('/../')) return false;
  return true;
}

export function assertSafeXmlBuffer(xmlBuffer: Buffer, label: string): string {
  const xml = xmlBuffer.toString('utf8');
  if (/<!DOCTYPE\b|<!ENTITY\b/i.test(xml)) {
    throw new Error(`Rejected potentially unsafe XML entity/DOCTYPE declaration in ${label}.`);
  }
  return xml;
}

export async function readSafeZipEntries(
  zipPath: string,
  options?: ZipSafetyOptions,
  filterFn?: (fileName: string) => boolean
): Promise<Map<string, Buffer>> {
  const opts = { ...DEFAULT_OPTIONS, ...options };

  return new Promise((resolve, reject) => {
    yauzl.open(zipPath, { lazyEntries: true }, (openErr, zipfile) => {
      if (openErr || !zipfile) {
        reject(openErr ?? new Error('Unable to open ZIP archive.'));
        return;
      }

      const entries = new Map<string, Buffer>();
      let entryCount = 0;
      let totalUncompressed = 0;
      let settled = false;

      const fail = (err: Error) => {
        if (settled) return;
        settled = true;
        try {
          zipfile.close();
        } catch {
          // ignore close errors
        }
        reject(err);
      };

      zipfile.on('error', (err) => fail(err));

      zipfile.on('end', () => {
        if (!settled) {
          settled = true;
          resolve(entries);
        }
      });

      zipfile.on('entry', (entry: yauzl.Entry) => {
        entryCount++;
        if (entryCount > opts.maxEntries) {
          fail(new Error(`Archive exceeds maximum allowed entry count (${opts.maxEntries}).`));
          return;
        }

        if (!isSafeArchivePath(entry.fileName)) {
          fail(new Error(`Archive contains unsafe file path: ${entry.fileName}`));
          return;
        }

        // Skip directory entries
        if (entry.fileName.endsWith('/')) {
          zipfile.readEntry();
          return;
        }

        // Reject symbolic links (externalFileAttributes UNIX S_IFLNK = 0120000)
        const unixMode = (entry.externalFileAttributes >>> 16) & 0o170000;
        if (unixMode === 0o120000) {
          fail(new Error(`Archive contains prohibited symbolic link: ${entry.fileName}`));
          return;
        }

        if (entry.uncompressedSize > opts.maxEntryBytes) {
          fail(new Error(`Archive entry '${entry.fileName}' exceeds ${opts.maxEntryBytes} byte limit.`));
          return;
        }

        const ratio =
          entry.compressedSize > 0
            ? entry.uncompressedSize / entry.compressedSize
            : entry.uncompressedSize > 0
            ? opts.maxCompressionRatio + 1
            : 1;
        if (ratio > opts.maxCompressionRatio && entry.uncompressedSize > 512 * 1024) {
          fail(new Error(`Archive entry '${entry.fileName}' triggers zip-bomb compression ratio guard.`));
          return;
        }

        if (filterFn && !filterFn(entry.fileName)) {
          zipfile.readEntry();
          return;
        }

        zipfile.openReadStream(entry, (streamErr, readStream) => {
          if (streamErr || !readStream) {
            fail(streamErr ?? new Error(`Failed reading archive entry: ${entry.fileName}`));
            return;
          }

          const chunks: Buffer[] = [];
          let actualEntrySize = 0;

          readStream.on('data', (chunk: Buffer) => {
            actualEntrySize += chunk.length;
            totalUncompressed += chunk.length;
            if (actualEntrySize > opts.maxEntryBytes || totalUncompressed > opts.maxTotalUncompressedBytes) {
              readStream.destroy();
              fail(new Error('Archive exceeds uncompressed size safety guard (possible zip bomb).'));
              return;
            }
            chunks.push(chunk);
          });

          readStream.on('error', (err) => fail(err));

          readStream.on('end', () => {
            if (settled) return;
            entries.set(entry.fileName, Buffer.concat(chunks));
            zipfile.readEntry();
          });
        });
      });

      zipfile.readEntry();
    });
  });
}
