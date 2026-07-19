import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
} from '@nestjs/common';
import { Client, Pool } from 'pg';
import type { DbTableInfo, DbTablePage, UniversityDbStatus } from '@akademiq/shared';
import { config } from '../config/config';
import { CryptoService } from '../crypto/crypto.service';
import { PrismaService } from '../prisma/prisma.service';

/** Strict identifier allow-list — the only gate for dynamic SQL identifiers. */
export const IDENT_RE = /^[a-z_][a-z0-9_]{0,62}$/;

export function quoteIdent(name: string): string {
  if (!IDENT_RE.test(name)) {
    throw new BadRequestException(`Geçersiz tanımlayıcı: ${name}`);
  }
  return `"${name}"`;
}

interface PoolEntry {
  pool: Pool;
  lastUsedAt: number;
}

/**
 * Dynamic connection registry for each university's own Postgres server
 * (project.md §3.2): one pool per university, closed after idle timeout.
 */
@Injectable()
export class UniDbService implements OnModuleDestroy {
  private readonly logger = new Logger(UniDbService.name);
  private readonly pools = new Map<string, PoolEntry>();
  private readonly sweeper: NodeJS.Timeout;

  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: CryptoService,
  ) {
    this.sweeper = setInterval(() => this.sweepIdlePools(), 30_000);
    this.sweeper.unref();
  }

  async onModuleDestroy() {
    clearInterval(this.sweeper);
    for (const [, entry] of this.pools) {
      await entry.pool.end().catch(() => undefined);
    }
    this.pools.clear();
  }

  private sweepIdlePools(): void {
    const now = Date.now();
    for (const [universityId, entry] of this.pools) {
      if (now - entry.lastUsedAt > config.uniPool.idleTimeoutMs) {
        this.pools.delete(universityId);
        entry.pool.end().catch(() => undefined);
        this.logger.log(`Boşta kalan üniversite pool'u kapatıldı: ${universityId}`);
      }
    }
  }

  /** SSRF guard: only postgres schemes are accepted (project.md §15). */
  assertPostgresUrl(url: string): void {
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      throw new BadRequestException('Bağlantı URL biçimi geçersiz.');
    }
    if (parsed.protocol !== 'postgres:' && parsed.protocol !== 'postgresql:') {
      throw new BadRequestException('Yalnızca postgres:// bağlantıları kabul edilir.');
    }
  }

  redactUrl(url: string): string {
    try {
      const parsed = new URL(url);
      if (parsed.password) parsed.password = '***';
      return parsed.toString();
    } catch {
      return 'postgres://***';
    }
  }

  async setConfig(universityId: string, actorId: string, url: string): Promise<void> {
    this.assertPostgresUrl(url);
    const encryptedUrl = this.crypto.encrypt(url);
    await this.prisma.$transaction([
      this.prisma.universityDbConfig.upsert({
        where: { universityId },
        update: { encryptedUrl, lastTestedAt: null, lastTestOk: null },
        create: { universityId, encryptedUrl },
      }),
      this.prisma.auditLog.create({
        data: {
          universityId,
          userId: actorId,
          action: 'UNI_DB_CONFIG_CHANGED',
          // The URL itself is never written to logs (project.md §15).
          details: { redacted: this.redactUrl(url) },
        },
      }),
    ]);
    // Drop any cached pool built on the previous URL.
    const entry = this.pools.get(universityId);
    if (entry) {
      this.pools.delete(universityId);
      await entry.pool.end().catch(() => undefined);
    }
  }

  async getStatus(universityId: string): Promise<UniversityDbStatus> {
    const cfg = await this.prisma.universityDbConfig.findUnique({ where: { universityId } });
    if (!cfg) {
      return { configured: false, lastTestedAt: null, lastTestOk: null, displayUrl: null };
    }
    return {
      configured: true,
      lastTestedAt: cfg.lastTestedAt?.toISOString() ?? null,
      lastTestOk: cfg.lastTestOk,
      displayUrl: this.redactUrl(this.crypto.decrypt(cfg.encryptedUrl)),
    };
  }

  async testConnection(universityId: string): Promise<{ ok: boolean; message: string }> {
    const cfg = await this.prisma.universityDbConfig.findUnique({ where: { universityId } });
    if (!cfg) throw new NotFoundException('Önce bir veritabanı bağlantısı tanımlayın.');
    const url = this.crypto.decrypt(cfg.encryptedUrl);
    let ok = false;
    let message = 'Bağlantı başarılı.';
    const client = new Client({
      connectionString: url,
      connectionTimeoutMillis: config.uniPool.connectTimeoutMs,
    });
    try {
      await client.connect();
      await client.query('SELECT 1');
      ok = true;
    } catch (e) {
      message = e instanceof Error ? e.message : 'Bağlantı kurulamadı.';
    } finally {
      await client.end().catch(() => undefined);
    }
    await this.prisma.universityDbConfig.update({
      where: { universityId },
      data: { lastTestedAt: new Date(), lastTestOk: ok },
    });
    return { ok, message: ok ? message : `Bağlantı başarısız: ${message}` };
  }

  async getPool(universityId: string): Promise<Pool> {
    const cached = this.pools.get(universityId);
    if (cached) {
      cached.lastUsedAt = Date.now();
      return cached.pool;
    }
    const cfg = await this.prisma.universityDbConfig.findUnique({ where: { universityId } });
    if (!cfg) {
      throw new BadRequestException(
        'Bu üniversite için veritabanı bağlantısı tanımlanmamış. Yönetim panelinden ekleyin.',
      );
    }
    const url = this.crypto.decrypt(cfg.encryptedUrl);
    const pool = new Pool({
      connectionString: url,
      max: config.uniPool.max,
      idleTimeoutMillis: config.uniPool.idleTimeoutMs,
      connectionTimeoutMillis: config.uniPool.connectTimeoutMs,
    });
    pool.on('error', (err) => {
      this.logger.error(`Üniversite pool hatası (${universityId}): ${err.message}`);
    });
    this.pools.set(universityId, { pool, lastUsedAt: Date.now() });
    return pool;
  }

  // ----- Browsing (admin/editor panel, project.md §3.2) -----

  async listTables(universityId: string): Promise<DbTableInfo[]> {
    const pool = await this.getPool(universityId);
    const result = await pool.query<{ table_name: string }>(
      `SELECT table_name FROM information_schema.tables
       WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
       ORDER BY table_name`,
    );
    const tables: DbTableInfo[] = [];
    for (const row of result.rows) {
      if (!IDENT_RE.test(row.table_name)) continue; // skip non-conforming names
      const count = await pool.query<{ c: string }>(
        `SELECT count(*)::text AS c FROM ${quoteIdent(row.table_name)}`,
      );
      tables.push({ name: row.table_name, rowCount: Number(count.rows[0]?.c ?? 0) });
    }
    return tables;
  }

  /** Validates a table name against the live schema (allow-list). */
  async assertTableExists(universityId: string, table: string): Promise<void> {
    if (!IDENT_RE.test(table)) throw new BadRequestException('Geçersiz tablo adı.');
    const pool = await this.getPool(universityId);
    const result = await pool.query(
      `SELECT 1 FROM information_schema.tables
       WHERE table_schema = 'public' AND table_name = $1`,
      [table],
    );
    if (result.rowCount === 0) throw new NotFoundException('Tablo bulunamadı.');
  }

  async listColumns(universityId: string, table: string): Promise<string[]> {
    await this.assertTableExists(universityId, table);
    const pool = await this.getPool(universityId);
    const result = await pool.query<{ column_name: string }>(
      `SELECT column_name FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = $1
       ORDER BY ordinal_position`,
      [table],
    );
    return result.rows.map((r) => r.column_name).filter((c) => IDENT_RE.test(c));
  }

  /** Test/temizlik: tek tabloyu düşürür (yalnızca admin, audit'li). */
  async dropTable(universityId: string, actorId: string, table: string): Promise<void> {
    await this.assertTableExists(universityId, table);
    const pool = await this.getPool(universityId);
    await pool.query(`DROP TABLE IF EXISTS ${quoteIdent(table)} CASCADE`);
    await this.prisma.auditLog.create({
      data: {
        universityId,
        userId: actorId,
        action: 'UNI_DB_TABLE_DROPPED',
        details: { table },
      },
    });
  }

  /** Test/temizlik: public şemadaki TÜM tabloları düşürür (yalnızca admin). */
  async wipeAllTables(universityId: string, actorId: string): Promise<number> {
    const tables = await this.listTables(universityId);
    const pool = await this.getPool(universityId);
    for (const table of tables) {
      await pool.query(`DROP TABLE IF EXISTS ${quoteIdent(table.name)} CASCADE`);
    }
    await this.prisma.auditLog.create({
      data: {
        universityId,
        userId: actorId,
        action: 'UNI_DB_WIPED',
        details: { droppedTables: tables.map((t) => t.name) },
      },
    });
    return tables.length;
  }

  async getTablePage(
    universityId: string,
    table: string,
    page: number,
    pageSize = 50,
  ): Promise<DbTablePage> {
    await this.assertTableExists(universityId, table);
    const columns = await this.listColumns(universityId, table);
    const pool = await this.getPool(universityId);
    const safePage = Math.max(1, page);
    const [rows, total] = await Promise.all([
      pool.query(
        `SELECT ${columns.map(quoteIdent).join(', ')} FROM ${quoteIdent(table)}
         LIMIT $1 OFFSET $2`,
        [pageSize, (safePage - 1) * pageSize],
      ),
      pool.query<{ c: string }>(`SELECT count(*)::text AS c FROM ${quoteIdent(table)}`),
    ]);
    return {
      columns,
      rows: rows.rows as Record<string, unknown>[],
      total: Number(total.rows[0]?.c ?? 0),
      page: safePage,
      pageSize,
    };
  }
}
