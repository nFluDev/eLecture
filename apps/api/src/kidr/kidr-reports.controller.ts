import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  Post,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { AuthUser, JwtAuthGuard } from '../auth/jwt-auth.guard';
import type { AccessTokenPayload } from '../auth/auth.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  Roles,
  UniContext,
  UniversityContextGuard,
  type UniversityContext,
} from '../tenancy/university-context.guard';
import { KidrEntitlementGuard } from './kidr.service';
import { KidrReportsService } from './kidr-reports.service';

// ÜYE dahil: rapor paneli (listeleme/okuma) rapor yazan herkese açık.
// Tarama tetikleme/durum ve manuel upload metot seviyesinde daha sıkı.
@UseGuards(JwtAuthGuard, UniversityContextGuard, KidrEntitlementGuard)
@Roles('ADMIN', 'EDITOR', 'MEMBER')
@Controller('kidr/reports')
export class KidrReportsController {
  constructor(
    private readonly reports: KidrReportsService,
    private readonly prisma: PrismaService,
  ) {}

  @Get()
  list() {
    return this.reports.list();
  }

  @Get(':id')
  async get(@Param('id') id: string) {
    const report = await this.reports.get(id);
    if (!report) throw new NotFoundException('Rapor bulunamadı.');
    return report;
  }

  /**
   * Manual PDF upload — the fallback path of the scraper (§7.3).
   * kidr_reports is a GLOBAL shared table; to prevent cross-tenant data
   * poisoning this is limited to admins (grantable only from the CLI, §4).
   */
  @Roles('ADMIN')
  @Post('upload')
  @UseInterceptors(FileInterceptor('pdf', { limits: { fileSize: 50 * 1024 * 1024 } }))
  async upload(
    @UniContext() ctx: UniversityContext,
    @AuthUser() user: AccessTokenPayload,
    @UploadedFile() file: Express.Multer.File | undefined,
    @Body() body: { universityName: string; year: string },
  ) {
    if (!file) throw new BadRequestException('PDF dosyası eksik.');
    const year = Number(body.year);
    if (!body.universityName?.trim() || !Number.isInteger(year) || year < 2000 || year > 2100) {
      throw new BadRequestException('Üniversite adı ve geçerli bir yıl gerekli.');
    }
    const { sections } = await this.reports.parsePdf(file.buffer);
    await this.reports.upsertReport(body.universityName, year, sections);
    await this.prisma.auditLog.create({
      data: {
        universityId: ctx.universityId,
        userId: user.sub,
        action: 'KIDR_REPORT_UPLOADED',
        details: { universityName: body.universityName, year },
      },
    });
    return { message: 'Rapor içe aktarıldı.', sectionCount: sections.length };
  }

  /**
   * Manual scrape trigger (cron nightly anyway). Fire-and-forget: progress is
   * polled via scrape-status so the UI can show a 7/221 style bar.
   * Bilinçli karar: editör+ tetikleyebilir (rapor paneli editörün aracıdır);
   * YÖKAK'a saygı için tek-uçuş kilidine ek olarak manuel tetikler arasında
   * cooldown uygulanır.
   */
  @Roles('ADMIN', 'EDITOR')
  @Post('scrape')
  @HttpCode(200)
  scrape() {
    if (this.reports.progress.running) {
      return { message: 'Tarama zaten sürüyor.' };
    }
    const finishedAt = this.reports.progress.finishedAt;
    if (finishedAt && Date.now() - new Date(finishedAt).getTime() < 10 * 60 * 1000) {
      return { message: 'Tarama az önce çalıştı; 10 dakika sonra yeniden deneyebilirsiniz.' };
    }
    void this.reports.scrape().catch(() => undefined);
    return { message: 'Tarama başlatıldı.' };
  }

  /**
   * Not: sınıf seviyesindeki @Roles('ADMIN','EDITOR') + entitlement guard bu
   * uçları da kapsar — üye/katılımcı erişemez. lastError, upstream gövdesini
   * sızdırmamak için kısaltılıp düz metne indirgenir.
   */
  @Roles('ADMIN', 'EDITOR')
  @Get('scrape/status')
  scrapeStatus() {
    const p = this.reports.progress;
    return {
      ...p,
      lastError: p.lastError
        ? p.lastError.replace(/<[^>]*>/g, '').slice(0, 200)
        : null,
    };
  }
}
