import { BadRequestException, Injectable } from '@nestjs/common';
import type { QueryDef, QueryResult } from '@akademiq/shared';
import { IDENT_RE, UniDbService, quoteIdent } from '../uni-db/uni-db.service';

const AGGS = new Set(['sum', 'avg', 'min', 'max', 'count']);
const OPS = new Set(['eq', 'neq', 'in', 'like', 'gte', 'lte']);
const MAX_LIMIT = 5000;

/**
 * Compiles a stored card query definition into a parameterized SQL statement.
 * Every identifier is checked against the live schema (allow-list) and every
 * value travels as a bind parameter — raw SQL never comes from the client
 * (project.md §11, §15).
 */
@Injectable()
export class QueryService {
  constructor(private readonly uniDb: UniDbService) {}

  /**
   * All imported columns are TEXT (project.md §20); numeric views apply a safe
   * cast at query time. Non-numeric texts become NULL instead of erroring.
   */
  private castExpr(column: string, castNumeric?: boolean): string {
    const ident = quoteIdent(column);
    if (!castNumeric) return ident;
    return `(CASE WHEN ${ident} ~ '^-?[0-9]+([.,][0-9]+)?$' THEN replace(${ident}, ',', '.')::numeric ELSE NULL END)`;
  }

  async run(universityId: string, def: QueryDef): Promise<QueryResult> {
    this.validateShape(def);
    const liveColumns = new Set(await this.uniDb.listColumns(universityId, def.table));
    const assertColumn = (column: string) => {
      if (!liveColumns.has(column)) {
        // Rebind state for removed tables/columns (project.md §11).
        throw new BadRequestException(`Veri kaynağı bulunamadı: ${def.table}.${column}`);
      }
    };

    const params: unknown[] = [];
    const outputColumns: string[] = [];
    const selectParts = def.select.map((s, i) => {
      assertColumn(s.column);
      const expr = this.castExpr(s.column, s.castNumeric || Boolean(s.agg && s.agg !== 'count'));
      const aggExpr = s.agg
        ? AGGS.has(s.agg)
          ? `${s.agg.toUpperCase()}(${s.agg === 'count' ? quoteIdent(s.column) : expr})`
          : (() => {
              throw new BadRequestException('Geçersiz agregasyon.');
            })()
        : expr;
      let alias = s.alias && IDENT_RE.test(s.alias) ? s.alias : s.agg ? `${s.column}_${s.agg}` : s.column;
      if (!IDENT_RE.test(alias)) alias = `c_${i}`;
      outputColumns.push(alias);
      return `${aggExpr} AS ${quoteIdent(alias)}`;
    });

    const whereParts: string[] = [];
    for (const f of def.filters ?? []) {
      assertColumn(f.column);
      if (!OPS.has(f.op)) throw new BadRequestException('Geçersiz filtre operatörü.');
      const expr = this.castExpr(f.column, f.castNumeric);
      switch (f.op) {
        case 'in': {
          const values = Array.isArray(f.value) ? f.value : [f.value];
          params.push(values.map(String));
          whereParts.push(`${quoteIdent(f.column)} = ANY($${params.length}::text[])`);
          break;
        }
        case 'like': {
          params.push(`%${String(f.value)}%`);
          whereParts.push(`${quoteIdent(f.column)} ILIKE $${params.length}`);
          break;
        }
        default: {
          const op = { eq: '=', neq: '<>', gte: '>=', lte: '<=' }[f.op];
          params.push(String(f.value));
          const rhs = f.castNumeric
            ? `(CASE WHEN $${params.length} ~ '^-?[0-9]+([.,][0-9]+)?$' THEN replace($${params.length}, ',', '.')::numeric ELSE NULL END)`
            : `$${params.length}`;
          whereParts.push(`${expr} ${op} ${rhs}`);
        }
      }
    }

    const groupParts = (def.groupBy ?? []).map((column) => {
      assertColumn(column);
      return quoteIdent(column);
    });

    const orderParts = (def.orderBy ?? []).map((o) => {
      assertColumn(o.column);
      const dir = o.dir === 'desc' ? 'DESC' : 'ASC';
      return `${this.castExpr(o.column, o.castNumeric)} ${dir} NULLS LAST`;
    });

    const limit = Math.min(Math.max(1, def.limit ?? 1000), MAX_LIMIT);

    const sql = [
      `SELECT ${selectParts.join(', ')}`,
      `FROM ${quoteIdent(def.table)}`,
      whereParts.length > 0 ? `WHERE ${whereParts.join(' AND ')}` : '',
      groupParts.length > 0 ? `GROUP BY ${groupParts.join(', ')}` : '',
      orderParts.length > 0 ? `ORDER BY ${orderParts.join(', ')}` : '',
      `LIMIT ${limit}`,
    ]
      .filter(Boolean)
      .join(' ');

    const pool = await this.uniDb.getPool(universityId);
    const result = await pool.query(sql, params);
    return { columns: outputColumns, rows: result.rows as Record<string, unknown>[] };
  }

  /**
   * Live option lists (project.md §11): e.g. year checkboxes come from
   * DISTINCT values of the bound column, never hand-typed.
   */
  async distinct(universityId: string, table: string, column: string): Promise<string[]> {
    const liveColumns = await this.uniDb.listColumns(universityId, table);
    if (!liveColumns.includes(column)) {
      throw new BadRequestException(`Veri kaynağı bulunamadı: ${table}.${column}`);
    }
    const pool = await this.uniDb.getPool(universityId);
    const result = await pool.query<{ v: string | null }>(
      `SELECT DISTINCT ${quoteIdent(column)}::text AS v FROM ${quoteIdent(table)}
       WHERE ${quoteIdent(column)} IS NOT NULL AND ${quoteIdent(column)}::text <> ''
       ORDER BY v LIMIT 500`,
    );
    return result.rows.map((r) => r.v ?? '');
  }

  validateShape(def: QueryDef): void {
    if (!def || typeof def !== 'object') throw new BadRequestException('Sorgu tanımı eksik.');
    if (typeof def.table !== 'string' || !IDENT_RE.test(def.table)) {
      throw new BadRequestException('Geçersiz tablo adı.');
    }
    if (!Array.isArray(def.select) || def.select.length === 0 || def.select.length > 30) {
      throw new BadRequestException('Sorgu en az bir kolon seçmelidir.');
    }
    for (const s of def.select) {
      if (typeof s.column !== 'string' || !IDENT_RE.test(s.column)) {
        throw new BadRequestException('Geçersiz kolon adı.');
      }
      if (s.agg !== undefined && !AGGS.has(s.agg)) {
        throw new BadRequestException('Geçersiz agregasyon.');
      }
    }
    if ((def.filters ?? []).length > 20 || (def.groupBy ?? []).length > 10) {
      throw new BadRequestException('Sorgu tanımı çok karmaşık.');
    }
  }
}
