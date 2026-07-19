import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PDFParse } from 'pdf-parse';
import type { KidrSection } from '@akademiq/shared';
import { PrismaService } from '../prisma/prisma.service';

const YOKAK_URL = 'https://mis.yokak.gov.tr/Report/KidrRapor';
const SECTION_HEAD_RE = /^([A-D])((?:\.\d+)*)\.?\s+(.{3,120})$/;

/**
 * KIDR report pipeline (project.md §7.3): a scheduled job scans the YÖKAK
 * report page, downloads each university's LATEST report, parses the PDF into
 * sections and upserts kidr_reports (one row per university). A manual PDF
 * upload path exists as the reliable fallback.
 */
export interface ScrapeProgress {
  running: boolean;
  phase: 'idle' | 'listing' | 'downloading' | 'done' | 'failed';
  current: number;
  total: number;
  imported: number;
  lastError: string | null;
  finishedAt: string | null;
}

@Injectable()
export class KidrReportsService {
  private readonly logger = new Logger(KidrReportsService.name);
  private scraping = false;
  /** UI'daki ilerleme çubuğu (7/221 gibi) bu durumu poll'lar. */
  progress: ScrapeProgress = {
    running: false,
    phase: 'idle',
    current: 0,
    total: 0,
    imported: 0,
    lastError: null,
    finishedAt: null,
  };

  constructor(private readonly prisma: PrismaService) {}

  // ----- Parsing -----

  async parsePdf(buffer: Buffer): Promise<{ sections: KidrSection[]; rawText: string }> {
    const parser = new PDFParse({ data: new Uint8Array(buffer) });
    let text = '';
    try {
      const result = await parser.getText();
      text = result.text ?? '';
    } finally {
      await parser.destroy().catch(() => undefined);
    }
    return { sections: this.splitSections(text), rawText: text };
  }

  /**
   * Sections are detected by heading numbering patterns (A., B.1., ...).
   * Parsing need not be perfect: when nothing is detected the whole report is
   * kept as a single RAW section so the panel never shows empty (§20).
   */
  splitSections(text: string): KidrSection[] {
    const lines = text.split(/\r?\n/);
    const sections: KidrSection[] = [];
    let current: KidrSection | null = null;

    for (const line of lines) {
      const trimmed = line.trim();
      const match = SECTION_HEAD_RE.exec(trimmed);
      if (match && trimmed.length < 130) {
        if (current) sections.push(current);
        current = {
          code: `${match[1]}${match[2] ?? ''}`,
          title: match[3].trim(),
          text: '',
        };
      } else if (/^SONUÇ\s+VE\s+DEĞERLENDİRME/i.test(trimmed)) {
        if (current) sections.push(current);
        current = { code: 'SONUC', title: 'SONUÇ VE DEĞERLENDİRME', text: '' };
      } else if (current) {
        current.text += `${line}\n`;
      }
    }
    if (current) sections.push(current);

    const meaningful = sections.filter((s) => s.text.trim().length > 40);
    if (meaningful.length === 0) {
      return [{ code: 'RAW', title: 'Rapor Metni', text: text.slice(0, 200000) }];
    }
    return meaningful.map((s) => ({ ...s, text: s.text.trim().slice(0, 50000) }));
  }

  // ----- Storage (one report per university; newer year wins, §7.3) -----

  async upsertReport(
    universityName: string,
    year: number,
    sections: KidrSection[],
  ): Promise<void> {
    const name = universityName.trim().toLocaleUpperCase('tr');
    if (!name) throw new BadRequestException('Üniversite adı boş.');
    const existing = await this.prisma.kidrReport.findUnique({
      where: { universityName: name },
    });
    if (existing && existing.year >= year) return; // keep the newer one
    const university = await this.prisma.university.findFirst({
      where: { name: { equals: name, mode: 'insensitive' } },
    });
    await this.prisma.kidrReport.upsert({
      where: { universityName: name },
      update: { year, sections: sections as never, fetchedAt: new Date() },
      create: {
        universityName: name,
        universityId: university?.id,
        year,
        sections: sections as never,
      },
    });
  }

  async list() {
    const reports = await this.prisma.kidrReport.findMany({
      orderBy: { universityName: 'asc' },
      select: { id: true, universityName: true, year: true, sections: true },
    });
    return reports.map((r) => ({
      id: r.id,
      universityName: r.universityName,
      year: r.year,
      sectionCount: Array.isArray(r.sections) ? (r.sections as unknown[]).length : 0,
    }));
  }

  async get(id: string) {
    const report = await this.prisma.kidrReport.findUnique({ where: { id } });
    if (!report) return null;
    return {
      id: report.id,
      universityName: report.universityName,
      year: report.year,
      sections: report.sections as unknown as KidrSection[],
      fetchedAt: report.fetchedAt.toISOString(),
    };
  }

  // ----- Scheduled scraper (respectful: delays + retries, §7.3) -----

  @Cron(process.env.YOKAK_SCRAPE_CRON ?? '0 3 * * *')
  async scheduledScrape(): Promise<void> {
    await this.scrape().catch((e) => this.logger.error(`YÖKAK taraması başarısız: ${e}`));
  }

  async scrape(): Promise<{ found: number; imported: number }> {
    if (this.scraping) return { found: 0, imported: 0 };
    this.scraping = true;
    this.progress = {
      running: true,
      phase: 'listing',
      current: 0,
      total: 0,
      imported: 0,
      lastError: null,
      finishedAt: null,
    };
    const delayMs = Number(process.env.YOKAK_SCRAPE_DELAY_MS ?? 3000);
    let found = 0;
    let imported = 0;
    try {
      const res = await fetch(YOKAK_URL, {
        headers: { 'User-Agent': 'AkademiQ-KidrBot/1.0 (kalite yönetim platformu)' },
      });
      if (!res.ok) throw new Error(`YÖKAK sayfası ${res.status} döndü`);
      const html = await res.text();

      // Anchor'ları yakala: href + link metni (üniversite adı adayı).
      const linkRe = /<a[^>]+href="([^"]*kidr[^"]*\.pdf)"[^>]*>([\s\S]*?)<\/a>/gi;
      const candidates = new Map<string, { url: string; year: number }>();
      let match: RegExpExecArray | null;
      while ((match = linkRe.exec(html)) !== null) {
        const url = new URL(match[1], YOKAK_URL).toString();
        const label = match[2].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
        const yearMatch = `${url} ${label}`.match(/(20\d{2})/g);
        const year = yearMatch ? Number(yearMatch[yearMatch.length - 1]) : 0;
        const name = label.toLocaleUpperCase('tr');
        if (!name || year === 0) continue;
        const existing = candidates.get(name);
        if (!existing || existing.year < year) candidates.set(name, { url, year });
      }

      found = candidates.size;
      this.logger.log(`YÖKAK taraması: ${found} aday rapor bulundu.`);
      this.progress.phase = 'downloading';
      this.progress.total = found;

      for (const [name, { url, year }] of candidates) {
        this.progress.current += 1;
        try {
          const existing = await this.prisma.kidrReport.findUnique({
            where: { universityName: name },
          });
          if (existing && existing.year >= year) continue;

          await new Promise((r) => setTimeout(r, delayMs));
          let pdfRes = await fetch(url);
          if (!pdfRes.ok) {
            // tek tekrar deneme
            await new Promise((r) => setTimeout(r, delayMs * 2));
            pdfRes = await fetch(url);
            if (!pdfRes.ok) continue;
          }
          const buffer = Buffer.from(await pdfRes.arrayBuffer());
          const { sections } = await this.parsePdf(buffer);
          await this.upsertReport(name, year, sections);
          imported += 1;
          this.progress.imported = imported;
          this.logger.log(`Rapor içe aktarıldı: ${name} (${year})`);
        } catch (e) {
          this.logger.warn(`Rapor atlandı (${name}): ${e}`);
        }
      }
      this.progress.phase = 'done';
      return { found, imported };
    } catch (e) {
      this.progress.phase = 'failed';
      this.progress.lastError = e instanceof Error ? e.message : String(e);
      throw e;
    } finally {
      this.scraping = false;
      this.progress.running = false;
      this.progress.finishedAt = new Date().toISOString();
    }
  }
}
