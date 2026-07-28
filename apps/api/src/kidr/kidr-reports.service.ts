import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PDFParse } from 'pdf-parse';
import type { KidrSection } from '@akademiq/shared';
import { KIDR_TEMPLATE } from '@akademiq/shared';
import { PrismaService } from '../prisma/prisma.service';

const YOKAK_URL = 'https://mis.yokak.gov.tr/Report/KidrRapor';
const SECTION_HEAD_RE = /^([A-D])((?:\.\d+)*)\.?\s+(.{3,120})$/;

/** Sayfadaki hex/desimal HTML entity'lerini çözer (&#xDC; → Ü). */
function decodeEntities(value: string): string {
  return value
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number(dec)))
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;|&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

function fetchErrorMessage(e: unknown): string {
  if (!(e instanceof Error)) return String(e);
  const cause = (e as { cause?: { code?: string; message?: string } }).cause;
  return cause ? `${e.message} (${cause.code ?? cause.message ?? 'bilinmeyen neden'})` : e.message;
}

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
   * Sections are detected by heading numbering patterns. İki nesil biçim
   * desteklenir (gerçek PDF'lerde doğrulandı):
   *  - Eski: "A.1. Başlık" bileşik kodlu satırlar.
   *  - Yeni (2025): ana bölüm "A. BAŞLIK", altlar yalnızca "1. Başlık".
   *    Çıplak numaralı satırlar iç listelerle karışabildiğinden yalnızca
   *    YÖKAK şablon başlığıyla eşleşenler alt bölüm sayılır.
   * Parsing need not be perfect: when nothing is detected the whole report is
   * kept as a single RAW section so the panel never shows empty (§20).
   */
  splitSections(text: string): KidrSection[] {
    const normalize = (s: string) =>
      s.toLocaleLowerCase('tr').replace(/[^a-zçğıöşü0-9 ]/g, '').replace(/\s+/g, ' ').trim();
    const templateByCode = new Map(
      KIDR_TEMPLATE.map((t) => [t.code, normalize(t.title)]),
    );

    const lines = text.split(/\r?\n/);
    const sections: KidrSection[] = [];
    let current: KidrSection | null = null;
    let currentLetter: string | null = null;

    const push = () => {
      if (current) sections.push(current);
    };

    for (const line of lines) {
      const trimmed = line.trim();
      const compound = SECTION_HEAD_RE.exec(trimmed);
      const bare = /^(\d{1,2})\.?\s+(.{3,90})$/.exec(trimmed);

      if (compound && trimmed.length < 130) {
        push();
        currentLetter = compound[1];
        current = {
          code: `${compound[1]}${compound[2] ?? ''}`,
          title: compound[3].trim(),
          text: '',
        };
      } else if (bare && currentLetter && trimmed.length < 100) {
        // "1. Liderlik ve Kalite" → şablonda A.1 başlığıyla örtüşüyorsa bölümdür.
        const candidateCode = `${currentLetter}.${bare[1]}`;
        const templateTitle = templateByCode.get(candidateCode);
        const lineTitle = normalize(bare[2]);
        const matches =
          templateTitle &&
          (lineTitle.includes(templateTitle) ||
            templateTitle.includes(lineTitle) ||
            lineTitle.slice(0, 25) === templateTitle.slice(0, 25));
        if (matches) {
          push();
          current = { code: candidateCode, title: bare[2].trim(), text: '' };
        } else if (current) {
          current.text += `${line}\n`;
        }
      } else if (/^SONUÇ\s+VE\s+DEĞERLENDİRME/i.test(trimmed)) {
        push();
        currentLetter = null;
        current = { code: 'SONUC', title: 'SONUÇ VE DEĞERLENDİRME', text: '' };
      } else if (current) {
        current.text += `${line}\n`;
      }
    }
    push();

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

  /**
   * PDF indirir; yönlendirilen "bulunamadı" HTML sayfalarını elemek için
   * içerik türü + %PDF imzası doğrulanır. Geçici hatada bir kez tekrar dener.
   */
  private async downloadPdf(url: string): Promise<Buffer | null> {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const res = await fetch(url);
        if (res.ok) {
          const buffer = Buffer.from(await res.arrayBuffer());
          if (buffer.subarray(0, 5).toString('latin1').startsWith('%PDF')) return buffer;
          return null; // 200 döndü ama PDF değil (404 sayfasına redirect)
        }
        if (res.status >= 500) {
          await new Promise((r) => setTimeout(r, 4000));
          continue;
        }
        return null;
      } catch {
        await new Promise((r) => setTimeout(r, 4000));
      }
    }
    return null;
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
      // Not: UA yalnızca ASCII olmalı — Türkçe karakterli başlık YÖKAK WAF'ında
      // 400 döndürüyor (canlı doğrulandı).
      const res = await fetch(YOKAK_URL, {
        headers: { 'User-Agent': 'Mozilla/5.0 (compatible; AkademiQ-KidrBot/1.0)' },
      });
      if (!res.ok) throw new Error(`YÖKAK sayfası ${res.status} döndü`);
      const html = await res.text();

      // Gerçek sayfa yapısı (doğrulandı): her üniversite bir <div class="card">
      // bloğu; ad <div class="card-header"> içinde HTML-entity kodlu, yıl
      // linkleri gövdede TIRNAKSIZ href'lerle (href=../images/report/kidr-ID-YIL.pdf)
      // ve link metni yalnızca yıldır. Sayfada henüz yayınlanmamış (302→404)
      // gelecek yıllar da listelendiğinden TÜM yıllar tutulur; indirme büyükten
      // küçüğe dener, ilk gerçek PDF kazanır.
      const candidates = new Map<string, Array<{ url: string; year: number }>>();
      const cards = html.split(/<div class="card-header">/i).slice(1);
      for (const card of cards) {
        const headerEnd = card.indexOf('</div>');
        if (headerEnd === -1) continue;
        const name = decodeEntities(card.slice(0, headerEnd)).toLocaleUpperCase('tr');
        if (!name || name.length < 3) continue;
        const body = card.slice(headerEnd);
        const linkRe = /href\s*=\s*["']?([^"'\s>]*kidr-\d+-(\d{4})\.pdf)/gi;
        let match: RegExpExecArray | null;
        const years: Array<{ url: string; year: number }> = [];
        while ((match = linkRe.exec(body)) !== null) {
          years.push({ url: new URL(match[1], YOKAK_URL).toString(), year: Number(match[2]) });
        }
        if (years.length === 0) continue;
        years.sort((a, b) => b.year - a.year);
        candidates.set(name, years);
      }

      found = candidates.size;
      this.logger.log(`YÖKAK taraması: ${found} aday rapor bulundu.`);
      this.progress.phase = 'downloading';
      this.progress.total = found;

      for (const [name, years] of candidates) {
        this.progress.current += 1;
        try {
          const existing = await this.prisma.kidrReport.findUnique({
            where: { universityName: name },
          });
          for (const { url, year } of years) {
            // Elimizdeki kadar yenisi varsa bu üniversite tamam.
            if (existing && existing.year >= year) break;

            await new Promise((r) => setTimeout(r, delayMs));
            const buffer = await this.downloadPdf(url);
            if (!buffer) continue; // yayınlanmamış yıl → bir alt yılı dene

            const { sections } = await this.parsePdf(buffer);
            await this.upsertReport(name, year, sections);
            imported += 1;
            this.progress.imported = imported;
            this.logger.log(`Rapor içe aktarıldı: ${name} (${year})`);
            break;
          }
        } catch (e) {
          this.logger.warn(`Rapor atlandı (${name}): ${fetchErrorMessage(e)}`);
        }
      }
      this.progress.phase = 'done';
      return { found, imported };
    } catch (e) {
      this.progress.phase = 'failed';
      this.progress.lastError = fetchErrorMessage(e);
      throw e;
    } finally {
      this.scraping = false;
      this.progress.running = false;
      this.progress.finishedAt = new Date().toISOString();
    }
  }
}
