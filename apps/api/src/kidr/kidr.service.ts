import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { KidrSection } from '@akademiq/shared';
import { KIDR_TEMPLATE } from '@akademiq/shared';
import { PrismaService } from '../prisma/prisma.service';
import { UniDbService, quoteIdent } from '../uni-db/uni-db.service';
import type { TenantRequest } from '../tenancy/university-context.guard';

/** KIDR is a separately sold module — per-university feature flag (§7.1). */
@Injectable()
export class KidrEntitlementGuard implements CanActivate {
  constructor(private readonly prisma: PrismaService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<TenantRequest>();
    const university = await this.prisma.university.findUnique({
      where: { id: request.universityContext.universityId },
      select: { kidrEnabled: true },
    });
    if (!university?.kidrEnabled) {
      throw new ForbiddenException('KİDR Editörü bu üniversite için etkin değil.');
    }
    return true;
  }
}

const MAX_CONTEXT = Number(process.env.AI_MAX_CONTEXT_CHARS ?? 12000);

@Injectable()
export class KidrService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly uniDb: UniDbService,
  ) {}

  // ----- Documents -----

  async listDocuments(universityId: string) {
    const documents = await this.prisma.kidrDocument.findMany({
      where: { universityId },
      orderBy: { updatedAt: 'desc' },
      select: {
        id: true,
        title: true,
        createdAt: true,
        updatedAt: true,
        owner: { select: { firstName: true, lastName: true } },
      },
    });
    return documents.map((d) => ({
      id: d.id,
      title: d.title,
      ownerName: `${d.owner.firstName} ${d.owner.lastName}`,
      createdAt: d.createdAt.toISOString(),
      updatedAt: d.updatedAt.toISOString(),
    }));
  }

  async createDocument(universityId: string, ownerId: string, title: string) {
    const document = await this.prisma.kidrDocument.create({
      data: { universityId, ownerId, title: title.trim() || 'Yeni KİDR Raporu' },
    });
    return { id: document.id, title: document.title };
  }

  async assertDocument(universityId: string, id: string) {
    const document = await this.prisma.kidrDocument.findFirst({
      where: { id, universityId },
    });
    if (!document) throw new NotFoundException('Doküman bulunamadı.');
    return document;
  }

  async deleteDocument(
    universityId: string,
    id: string,
    actor: { userId: string; role: string },
  ) {
    const document = await this.assertDocument(universityId, id);
    // Üye yalnızca kendi dokümanını silebilir; editör+ hepsini yönetir.
    if (actor.role === 'MEMBER' && document.ownerId !== actor.userId) {
      throw new ForbiddenException('Yalnızca kendi dokümanınızı silebilirsiniz.');
    }
    await this.prisma.kidrDocument.delete({ where: { id } });
  }

  // ----- AI context assembly (economical, project.md §6) -----

  sectionInfo(code: string) {
    return KIDR_TEMPLATE.find((s) => s.code === code) ?? null;
  }

  /** Compact summary of the university's own data for AI grounding. */
  async universityDataContext(universityId: string): Promise<string> {
    try {
      const tables = await this.uniDb.listTables(universityId);
      const pool = await this.uniDb.getPool(universityId);
      const parts: string[] = [];
      let used = 0;
      for (const table of tables.slice(0, 20)) {
        const sample = await pool.query(
          `SELECT * FROM ${quoteIdent(table.name)} LIMIT 3`,
        );
        const chunk = `Tablo ${table.name} (${table.rowCount} satır): ${JSON.stringify(sample.rows).slice(0, 600)}`;
        if (used + chunk.length > MAX_CONTEXT / 2) break;
        used += chunk.length;
        parts.push(chunk);
      }
      return parts.join('\n');
    } catch {
      return 'Üniversite veritabanı bağlantısı mevcut değil; genel kurumsal üslupla yaz.';
    }
  }

  /** The SAME section from other universities' latest reports (§7.2). */
  async otherReportsSection(code: string, excludeName?: string): Promise<string> {
    const reports = await this.prisma.kidrReport.findMany({
      orderBy: { year: 'desc' },
      take: 10,
    });
    const parts: string[] = [];
    let used = 0;
    for (const report of reports) {
      if (excludeName && report.universityName === excludeName) continue;
      const sections = (report.sections as unknown as KidrSection[]) ?? [];
      // Tam/alt eşleşme yoksa ana harf bölümüne (A.1 → A) geri düş.
      const section =
        sections.find((s) => s.code === code || s.code.startsWith(`${code}.`)) ??
        sections.find((s) => s.code === code[0]);
      if (!section) continue;
      const chunk = `--- ${report.universityName} (${report.year}) ${section.code}:\n${section.text.slice(0, 1500)}`;
      if (used + chunk.length > MAX_CONTEXT / 2) break;
      used += chunk.length;
      parts.push(chunk);
    }
    return parts.join('\n');
  }
}
