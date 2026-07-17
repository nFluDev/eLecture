import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import AdmZip from 'adm-zip';
import { excelToJson } from 'excel-to-json-converter';
import { createExtractorFromData } from 'node-unrar-js';
import type { ImportBatchItem, ImportFileResult } from '@akademiq/shared';
import { config } from '../config/config';
import { PrismaService } from '../prisma/prisma.service';
import { IDENT_RE, UniDbService, quoteIdent } from '../uni-db/uni-db.service';

const TR_MAP: Record<string, string> = {
  ç: 'c', Ç: 'c', ğ: 'g', Ğ: 'g', ı: 'i', I: 'i', İ: 'i',
  ö: 'o', Ö: 'o', ş: 's', Ş: 's', ü: 'u', Ü: 'u',
};

/** Derives a safe SQL identifier from an arbitrary Turkish label. */
export function toIdent(raw: string, fallback: string): string {
  let ident = raw
    .split('')
    .map((ch) => TR_MAP[ch] ?? ch)
    .join('')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 60);
  if (!ident) ident = fallback;
  if (/^[0-9]/.test(ident)) ident = `t_${ident}`;
  if (!IDENT_RE.test(ident)) ident = fallback;
  return ident;
}

interface ExtractedFile {
  /** Path inside the archive (used for year detection). */
  path: string;
  buffer: Buffer;
}

const EXCEL_RE = /\.(xlsx|xls)$/i;
const MAX_ARCHIVE_DEPTH = 3;
const INSERT_CHUNK = 400;

@Injectable()
export class ImportService {
  private readonly logger = new Logger(ImportService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly uniDb: UniDbService,
  ) {}

  async startImport(
    universityId: string,
    userId: string,
    fileName: string,
    buffer: Buffer,
  ): Promise<{ batchId: string }> {
    const lower = fileName.toLowerCase();
    if (!/\.(zip|rar|xlsx|xls)$/.test(lower)) {
      throw new BadRequestException('Yalnızca ZIP, RAR veya Excel dosyaları yüklenebilir.');
    }
    // Fail fast when no university DB is configured.
    await this.uniDb.getPool(universityId);

    const batch = await this.prisma.importBatch.create({
      data: { universityId, userId, sourceName: fileName, status: 'PENDING' },
    });
    // Fire-and-forget: progress is tracked on the batch record and polled by
    // the UI (project.md §5).
    void this.process(batch.id, universityId, fileName, buffer).catch(async (e) => {
      this.logger.error(`Import ${batch.id} beklenmeyen hata: ${e}`);
      await this.prisma.importBatch.update({
        where: { id: batch.id },
        data: {
          status: 'FAILED',
          error: e instanceof Error ? e.message : 'Bilinmeyen hata',
          finishedAt: new Date(),
        },
      });
    });
    return { batchId: batch.id };
  }

  private async process(
    batchId: string,
    universityId: string,
    fileName: string,
    buffer: Buffer,
  ): Promise<void> {
    await this.prisma.importBatch.update({
      where: { id: batchId },
      data: { status: 'EXTRACTING' },
    });

    // Collect Excel files from any folder depth; everything else is ignored
    // (project.md §5).
    const excels = await this.collectExcels(fileName, buffer, 0);
    if (excels.length === 0) {
      await this.prisma.importBatch.update({
        where: { id: batchId },
        data: {
          status: 'FAILED',
          error: 'Arşivde Excel dosyası bulunamadı.',
          finishedAt: new Date(),
        },
      });
      return;
    }
    if (excels.length > Number(process.env.IMPORT_MAX_FILES ?? 500)) {
      await this.prisma.importBatch.update({
        where: { id: batchId },
        data: {
          status: 'FAILED',
          error: 'Arşivdeki Excel sayısı limiti aşıyor.',
          finishedAt: new Date(),
        },
      });
      return;
    }

    const files: ImportFileResult[] = excels.map((f) => ({
      name: f.path,
      table: null,
      rows: 0,
      status: 'PENDING',
    }));
    await this.updateBatch(batchId, 'CONVERTING', files, 0);

    const usedTables = new Set<string>();
    let totalRows = 0;

    for (let i = 0; i < excels.length; i++) {
      const file = excels[i];
      try {
        const rows = excelToJson(file.buffer, { dedupe: true });
        if (rows.length === 0) {
          files[i] = { ...files[i], status: 'SKIPPED', error: 'Veri satırı yok.' };
          await this.updateBatch(batchId, 'WRITING', files, totalRows);
          continue;
        }
        const written = await this.writeToUniversityDb(
          universityId,
          file,
          rows,
          usedTables,
          files,
          i,
        );
        totalRows += written;
      } catch (e) {
        files[i] = {
          ...files[i],
          status: 'FAILED',
          error: e instanceof Error ? e.message : 'Dönüştürme hatası',
        };
      }
      await this.updateBatch(batchId, 'WRITING', files, totalRows);
    }

    const anyDone = files.some((f) => f.status === 'DONE');
    await this.prisma.importBatch.update({
      where: { id: batchId },
      data: {
        status: anyDone ? 'COMPLETED' : 'FAILED',
        error: anyDone ? null : 'Hiçbir dosya aktarılamadı.',
        files: files as never,
        totalRows,
        finishedAt: new Date(),
      },
    });
  }

  private async updateBatch(
    batchId: string,
    status: 'CONVERTING' | 'WRITING',
    files: ImportFileResult[],
    totalRows: number,
  ): Promise<void> {
    await this.prisma.importBatch.update({
      where: { id: batchId },
      data: { status, files: files as never, totalRows },
    });
  }

  // ----- Extraction -----

  private async collectExcels(
    name: string,
    buffer: Buffer,
    depth: number,
  ): Promise<ExtractedFile[]> {
    const lower = name.toLowerCase();
    if (EXCEL_RE.test(lower)) {
      return [{ path: name, buffer }];
    }
    if (depth >= MAX_ARCHIVE_DEPTH) return [];
    if (lower.endsWith('.zip')) return this.collectFromZip(buffer, depth);
    if (lower.endsWith('.rar')) return this.collectFromRar(buffer, depth);
    return [];
  }

  /** Rejects entries attempting path traversal (zip-slip, project.md §5). */
  private isSafeEntryPath(entryPath: string): boolean {
    const normalized = entryPath.split('\\').join('/');
    return (
      !normalized.startsWith('/') &&
      !/^[a-zA-Z]:/.test(normalized) &&
      !normalized.split('/').includes('..')
    );
  }

  private async collectFromZip(buffer: Buffer, depth: number): Promise<ExtractedFile[]> {
    const zip = new AdmZip(buffer);
    const out: ExtractedFile[] = [];
    for (const entry of zip.getEntries()) {
      if (entry.isDirectory) continue;
      if (!this.isSafeEntryPath(entry.entryName)) continue;
      const lower = entry.entryName.toLowerCase();
      if (EXCEL_RE.test(lower)) {
        out.push({ path: entry.entryName, buffer: entry.getData() });
      } else if (lower.endsWith('.zip') || lower.endsWith('.rar')) {
        // Nested archives are opened recursively too.
        out.push(...(await this.collectExcels(entry.entryName, entry.getData(), depth + 1)));
      }
    }
    return out;
  }

  private async collectFromRar(buffer: Buffer, depth: number): Promise<ExtractedFile[]> {
    const data = buffer.buffer.slice(
      buffer.byteOffset,
      buffer.byteOffset + buffer.byteLength,
    ) as ArrayBuffer;
    const extractor = await createExtractorFromData({ data });
    const extracted = extractor.extract();
    const out: ExtractedFile[] = [];
    for (const file of extracted.files) {
      const header = file.fileHeader;
      if (header.flags.directory) continue;
      if (!this.isSafeEntryPath(header.name)) continue;
      if (!file.extraction) continue;
      const entryBuffer = Buffer.from(file.extraction);
      const lower = header.name.toLowerCase();
      if (EXCEL_RE.test(lower)) {
        out.push({ path: header.name, buffer: entryBuffer });
      } else if (lower.endsWith('.zip') || lower.endsWith('.rar')) {
        out.push(...(await this.collectExcels(header.name, entryBuffer, depth + 1)));
      }
    }
    return out;
  }

  // ----- Writing -----

  /** Extracts a year (1900-2099) from the file/folder path, if present. */
  private extractYear(path: string): string | null {
    const matches = path.match(/(19|20)\d{2}/g);
    return matches ? matches[matches.length - 1] : null;
  }

  private async writeToUniversityDb(
    universityId: string,
    file: ExtractedFile,
    rows: Array<Record<string, unknown>>,
    usedTables: Set<string>,
    files: ImportFileResult[],
    index: number,
  ): Promise<number> {
    if (rows.length > Number(process.env.IMPORT_MAX_ROWS ?? 200000)) {
      files[index] = { ...files[index], status: 'FAILED', error: 'Satır limiti aşıldı.' };
      return 0;
    }

    const baseName = file.path.split('/').pop()!.replace(EXCEL_RE, '');
    let table = toIdent(baseName, `import_${index + 1}`);
    // Same table name from two different files in one batch → suffix.
    while (usedTables.has(table)) table = `${table}_x`.slice(0, 63);
    usedTables.add(table);

    // Columns from JSON keys; every column is TEXT (project.md §20).
    const sourceKeys = Object.keys(rows[0]);
    const columnMap = new Map<string, string>(); // source key → safe ident
    const seen = new Set<string>();
    sourceKeys.forEach((key, i) => {
      let ident = toIdent(key, `col_${i + 1}`);
      while (seen.has(ident)) ident = `${ident}_x`.slice(0, 63);
      seen.add(ident);
      columnMap.set(key, ident);
    });

    const year = this.extractYear(file.path);
    const hasYearColumn = [...columnMap.values()].includes('year');
    if (year && !hasYearColumn) {
      columnMap.set('__year__', 'year');
    }

    const pool = await this.uniDb.getPool(universityId);
    const columnIdents = [...columnMap.values()];
    const columnsDdl = columnIdents.map((c) => `${quoteIdent(c)} TEXT`).join(', ');
    await pool.query(`CREATE TABLE IF NOT EXISTS ${quoteIdent(table)} (${columnsDdl})`);
    // Re-import with new columns → align schema additively.
    for (const c of columnIdents) {
      await pool.query(
        `ALTER TABLE ${quoteIdent(table)} ADD COLUMN IF NOT EXISTS ${quoteIdent(c)} TEXT`,
      );
    }

    const colList = columnIdents.map(quoteIdent).join(', ');
    for (let start = 0; start < rows.length; start += INSERT_CHUNK) {
      const chunk = rows.slice(start, start + INSERT_CHUNK);
      const values: string[] = [];
      const params: string[] = [];
      chunk.forEach((row, r) => {
        const placeholders = [...columnMap.keys()].map((key, c) => {
          const value = key === '__year__' ? year : row[key];
          params.push(value === null || value === undefined ? '' : String(value));
          return `$${r * columnMap.size + c + 1}`;
        });
        values.push(`(${placeholders.join(', ')})`);
      });
      await pool.query(
        `INSERT INTO ${quoteIdent(table)} (${colList}) VALUES ${values.join(', ')}`,
        params,
      );
    }

    files[index] = { name: file.path, table, rows: rows.length, status: 'DONE' };
    return rows.length;
  }

  // ----- Queries -----

  async listBatches(universityId: string): Promise<ImportBatchItem[]> {
    const batches = await this.prisma.importBatch.findMany({
      where: { universityId },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
    return batches.map((b) => this.toItem(b));
  }

  async getBatch(universityId: string, id: string): Promise<ImportBatchItem | null> {
    const batch = await this.prisma.importBatch.findFirst({
      where: { id, universityId },
    });
    return batch ? this.toItem(batch) : null;
  }

  private toItem(b: {
    id: string;
    sourceName: string;
    status: string;
    totalRows: number;
    files: unknown;
    error: string | null;
    createdAt: Date;
    finishedAt: Date | null;
  }): ImportBatchItem {
    return {
      id: b.id,
      sourceName: b.sourceName,
      status: b.status as ImportBatchItem['status'],
      totalRows: b.totalRows,
      files: (b.files as ImportFileResult[] | null) ?? [],
      error: b.error,
      createdAt: b.createdAt.toISOString(),
      finishedAt: b.finishedAt?.toISOString() ?? null,
    };
  }
}
