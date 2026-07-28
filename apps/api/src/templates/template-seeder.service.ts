import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import type { CardLayout, CardType, ChartMode, QueryDef } from '@akademiq/shared';
import { GRID_COLUMNS } from '@akademiq/shared';
import { PrismaService } from '../prisma/prisma.service';
import { UniDbService } from '../uni-db/uni-db.service';

export const DEFAULT_TEMPLATE_NAME = 'Varsayılan Şablon';

/**
 * Bilinen KİDR/kalite veri alanları için insan dilinde Türkçe etiketler.
 * Import edilen tablo adları diakritiksiz üretildiği için (ör. "oduller")
 * burada gerçek başlıklara geri çevrilir; eşleşme yoksa humanize edilir.
 */
const TABLE_LABELS: Array<{ match: RegExp; label: string }> = [
  { match: /odul/, label: 'Ödüller' },
  { match: /proje/, label: 'Projeler' },
  { match: /patent/, label: 'Patentler' },
  { match: /hareketlilik|erasmus|mevlana|farabi/, label: 'Hareketlilik' },
  { match: /burs/, label: 'Burslar' },
  { match: /finans|butce|gelir|gider/, label: 'Finans' },
  { match: /firma|sirket|company/, label: 'Firma İş Birlikleri' },
  { match: /ogrenci_?topluluk|topluluk|kulup/, label: 'Öğrenci Toplulukları' },
  { match: /danisma_?kurul/, label: 'Danışma Kurulları' },
  { match: /paydas/, label: 'Paydaş Katılımı' },
  { match: /etkinlik|toplanti/, label: 'Etkinlikler' },
  { match: /egiticilerin_?egitimi|egitici/, label: 'Eğiticilerin Eğitimi' },
  { match: /mezun/, label: 'Mezun Takip Sistemi' },
  { match: /hastane/, label: 'Hastaneler' },
  { match: /enerji/, label: 'Enerji Tüketimi' },
  { match: /atik/, label: 'Atık Yönetimi' },
  { match: /alan|yerleske|bina/, label: 'Yerleşke ve Alanlar' },
  { match: /ozdegerlendirme|oz_?degerlendirme/, label: 'Öz Değerlendirme' },
  { match: /^sem$|sem_|surekli_?egitim/, label: 'Sürekli Eğitim Merkezi' },
  { match: /anket|memnuniyet/, label: 'Anketler' },
  { match: /ders|mufredat/, label: 'Dersler' },
  { match: /hedef/, label: 'Hedefler' },
];

/** Sık geçen kolon adı kalıpları için okunur metrik etiketleri. */
const COLUMN_LABELS: Array<{ match: RegExp; label: string }> = [
  { match: /katilimci/, label: 'Katılımcı Sayısı' },
  { match: /uye_?sayisi|toplam_?uye/, label: 'Üye Sayısı' },
  { match: /ogrenci_?sayisi/, label: 'Öğrenci Sayısı' },
  { match: /personel_?sayisi/, label: 'Personel Sayısı' },
  { match: /etkinlik_?sayisi/, label: 'Etkinlik Sayısı' },
  { match: /yatak/, label: 'Yatak Kapasitesi' },
  { match: /miktar|tutar/, label: 'Toplam Tutar' },
  { match: /butce|budget/, label: 'Toplam Bütçe' },
  { match: /odeme/, label: 'Ödeme Sayısı' },
  { match: /elektrik/, label: 'Elektrik Tüketimi' },
  { match: /su(_|$)/, label: 'Su Tüketimi' },
  { match: /dogalgaz|gaz/, label: 'Doğalgaz Tüketimi' },
  { match: /geri_?donusum/, label: 'Geri Dönüşüm Miktarı' },
  { match: /alan/, label: 'Toplam Alan (m²)' },
  { match: /memnuniyet/, label: 'Memnuniyet' },
  { match: /puan|skor/, label: 'Puan' },
  { match: /oran/, label: 'Oran (%)' },
];

function humanize(ident: string): string {
  return ident
    .replace(/^t_\d+_/, '')
    .split('_')
    .filter(Boolean)
    .map((w) => w[0].toUpperCase() + w.slice(1))
    .join(' ');
}

function tableLabel(table: string): string {
  const normalized = table.toLowerCase();
  for (const { match, label } of TABLE_LABELS) {
    if (match.test(normalized)) return label;
  }
  return humanize(table);
}

function columnLabel(column: string): string {
  const normalized = column.toLowerCase();
  for (const { match, label } of COLUMN_LABELS) {
    if (match.test(normalized)) return label;
  }
  return humanize(column);
}

function isNumericSample(values: unknown[]): boolean {
  const filled = values.filter((v) => v !== null && v !== undefined && String(v).trim() !== '');
  if (filled.length === 0) return false;
  return filled.every((v) => Number.isFinite(Number(String(v).replace(',', '.'))));
}

const YEAR_RE = /^year$|(^|_)(yil|year)i?(_|$)/;

/**
 * ALAKA FİLTRESİ — asla toplanmaması/ortalanmaması gereken kolonlar:
 * kimlik-benzeri değerler (TC, sicil, telefon, numara, kod, tarih, yıl...).
 * Sayısal görünseler bile bunların toplamı anlamsızdır (ör. TC toplamı).
 */
const IDENTIFIER_RE =
  /tc(_|$)|kimlik|sicil|numar|(^|_)no($|_)|telefon|(^|_)tel($|_)|gsm|faks|fax|iban|hesap_?no|barkod|(^|_)id($|_)|(^|_)kod|kodu($|_)|posta_?kodu|url|link|eposta|e_posta|mail|tarih|date|dogum|(^|_)(yil|year)i?($|_)|donem|semester|(^|_)sira|vergi/;

/**
 * TOPLANABİLİR metrik kalıpları (whitelist): yalnızca bu adlara benzeyen
 * sayısal kolonlar SUM alır. Whitelist dışındaki sayısal kolonlar ham veri
 * sayılır ve yalnızca tabloda gösterilir.
 */
const SUM_METRIC_RE =
  /sayis|adet|adedi|toplam|miktar|tutar|butce|budget|katilimci|(^|_)uye|kontenjan|kapasite|yatak|alan(_|$)|m2|metrekare|gelir|gider|odenek|maliyet|ucret|fiyat|destek|odeme|tuketim|kwh|ton(_|$)|kg(_|$)|kisi/;

/** ORTALAMA alınacak metrikler: oran/puan/yüzde benzeri değerler. */
const AVG_METRIC_RE = /oran|yuzde|puan|skor|ortalama|memnuniyet|rate|percent|basari/;

/** İyi bir kırılım (etiket) kolonu: tür/birim/kategori benzeri adlar. */
const LABEL_PREF_RE =
  /birim|fakulte|bolum|program|tur(u)?($|_)|tip|kategori|sektor|ulke|sehir|yerleske|kampus|seviye|kapsam|kurul|merkez|yon(u)?($|_)|profil|model|durum|statu/;

/** Kişi adı / serbest metin gibi kırılıma uygunsuz kolonlar. */
const LABEL_AVOID_RE = /ad(i)?($|_)|isim|aciklama|not(u)?($|_)|detay|link|url|mail|adres/;

interface MetricColumn {
  column: string;
  agg: 'sum' | 'avg';
  label: string;
}

interface TableProfile {
  table: string;
  label: string;
  rowCount: number;
  columns: string[];
  yearColumn: string | null;
  /** Kırılım kolonu + örneklemdeki distinct değer sayısı (grafik türü seçimi). */
  labelColumn: string | null;
  labelCardinality: number;
  /** Whitelist'ten geçen, gerçekten toplanabilir/ortalanabilir metrikler. */
  metrics: MetricColumn[];
}

interface CardSeed {
  type: CardType;
  title: string;
  queryDef: QueryDef | null;
  layout: CardLayout;
  options?: Record<string, unknown>;
}

interface CategorySeed {
  name: string;
  kind: 'HOME' | 'COMPARE' | 'CUSTOM';
  cards: CardSeed[];
}

/**
 * "Veritabanı çözücü" (akademiq'teki elle yazılmış pano sorgularının dinamik
 * karşılığı): üniversitenin kendi Postgres şeması taranır, her tablo
 * profillenir ve bunlardan projeye GERÇEKTEN bağlı bir varsayılan şablon
 * üretilir. Alaka kuralları:
 *  - Kimlik-benzeri kolonlar (TC, sicil, no, kod, tarih...) asla toplanmaz.
 *  - Yalnızca whitelist'e uyan sayısal kolonlar SUM/AVG alır; gerisi ham veri
 *    olarak tabloda gösterilir.
 *  - Grafik türü duruma göre seçilir: az kategorili kırılım → pasta, çok
 *    kategorili → çubuk, kırılıma uygun kolon yoksa grafik yerine tablo.
 * Varsayılan şablon silinemez/düzenlenemez; her import sonrası senkronlanır.
 */
@Injectable()
export class TemplateSeederService implements OnApplicationBootstrap {
  private readonly logger = new Logger(TemplateSeederService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly uniDb: UniDbService,
  ) {}

  /** Açılışta: DB bağlantısı tanımlı her üniversite için varsayılanı garanti et. */
  onApplicationBootstrap(): void {
    void this.syncAllUniversities();
  }

  async syncAllUniversities(): Promise<void> {
    const configs = await this.prisma.universityDbConfig
      .findMany({ select: { universityId: true } })
      .catch(() => []);
    for (const cfg of configs) {
      try {
        await this.syncDefaultTemplate(cfg.universityId);
      } catch (e) {
        this.logger.warn(
          `Varsayılan şablon senkronu atlandı (${cfg.universityId}): ${
            e instanceof Error ? e.message : e
          }`,
        );
      }
    }
  }

  /**
   * Varsayılan şablonu oluşturur ya da mevcut veritabanı şemasına göre yeniden
   * üretir. Üniversitede hiç yayınlanmış şablon yoksa varsayılan yayınlanır —
   * böylece sistem ilk açılışta bile boş ekran göstermez.
   */
  async syncDefaultTemplate(universityId: string): Promise<void> {
    const profiles = await this.profileTables(universityId);
    const categories = this.buildCategories(profiles);

    const existing = await this.prisma.dashboardTemplate.findFirst({
      where: { universityId, isDefault: true },
    });

    if (existing) {
      // İçerik şemadan türediği için en temiz senkron: kategorileri yeniden kur.
      await this.prisma.$transaction([
        this.prisma.dashboardCategory.deleteMany({ where: { templateId: existing.id } }),
        this.prisma.dashboardTemplate.update({
          where: { id: existing.id },
          data: {
            name: DEFAULT_TEMPLATE_NAME,
            categories: { create: this.toNestedCreate(categories) },
          },
        }),
      ]);
      this.logger.log(`Varsayılan şablon güncellendi (${universityId}).`);
      return;
    }

    const anyPublished = await this.prisma.dashboardTemplate.findFirst({
      where: { universityId, isPublished: true },
      select: { id: true },
    });
    await this.prisma.dashboardTemplate.create({
      data: {
        universityId,
        name: DEFAULT_TEMPLATE_NAME,
        isDefault: true,
        isPublished: !anyPublished,
        publishedVersion: anyPublished ? 0 : 1,
        categories: { create: this.toNestedCreate(categories) },
      },
    });
    this.logger.log(
      `Varsayılan şablon oluşturuldu (${universityId})${anyPublished ? '' : ' ve yayınlandı'}.`,
    );
  }

  private toNestedCreate(categories: CategorySeed[]) {
    return categories.map((category, order) => ({
      name: category.name,
      kind: category.kind,
      order,
      cards: {
        create: category.cards.map((card, cardOrder) => ({
          type: card.type,
          title: card.title,
          queryDef: (card.queryDef ?? undefined) as never,
          layout: card.layout as never,
          options: (card.options ?? undefined) as never,
          order: cardOrder,
        })),
      },
    }));
  }

  // ----- Şema profilleme -----

  private async profileTables(universityId: string): Promise<TableProfile[]> {
    const tables = await this.uniDb.listTables(universityId);
    const profiles: TableProfile[] = [];
    for (const t of tables.slice(0, 24)) {
      try {
        const columns = await this.uniDb.listColumns(universityId, t.name);
        if (columns.length === 0) continue;
        const page = await this.uniDb.getTablePage(universityId, t.name, 1, 40);
        const rows = page.rows;

        const yearColumn =
          columns.find((c) => c === 'year') ?? columns.find((c) => YEAR_RE.test(c)) ?? null;

        // Metrikler: sayısal + whitelist'te + kimlik-benzeri DEĞİL.
        const metrics: MetricColumn[] = [];
        for (const c of columns) {
          if (c === yearColumn) continue;
          if (IDENTIFIER_RE.test(c)) continue;
          if (!isNumericSample(rows.map((r) => r[c]))) continue;
          if (AVG_METRIC_RE.test(c)) {
            metrics.push({ column: c, agg: 'avg', label: `Ortalama ${columnLabel(c)}` });
          } else if (SUM_METRIC_RE.test(c)) {
            metrics.push({ column: c, agg: 'sum', label: columnLabel(c) });
          }
          // whitelist dışı sayısal kolon → ham veri; yalnızca tabloda görünür.
        }

        // Kırılım kolonu: metin, kimlik/serbest-metin değil, örneklemde
        // tekrar eden değerler (her satırda benzersizse gruplamaya uygun değildir).
        const textColumns = columns.filter(
          (c) =>
            c !== yearColumn &&
            !metrics.some((m) => m.column === c) &&
            !IDENTIFIER_RE.test(c) &&
            !isNumericSample(rows.map((r) => r[c])),
        );
        const cardinalityOf = (c: string) =>
          new Set(rows.map((r) => String(r[c] ?? '').trim()).filter((v) => v !== '')).size;
        const filledRows = (c: string) =>
          rows.filter((r) => String(r[c] ?? '').trim() !== '').length;
        const isGroupable = (c: string) => {
          const filled = filledRows(c);
          if (filled < 3) return false;
          const distinct = cardinalityOf(c);
          // Neredeyse her satırda farklı değer → isim/açıklama gibidir.
          return distinct > 1 && distinct <= Math.max(2, Math.ceil(filled * 0.7));
        };
        const preferred = textColumns.filter(
          (c) => LABEL_PREF_RE.test(c) && !LABEL_AVOID_RE.test(c) && isGroupable(c),
        );
        const fallback = textColumns.filter((c) => !LABEL_AVOID_RE.test(c) && isGroupable(c));
        const labelColumn = preferred[0] ?? fallback[0] ?? null;

        profiles.push({
          table: t.name,
          label: tableLabel(t.name),
          rowCount: t.rowCount,
          columns,
          yearColumn,
          labelColumn,
          labelCardinality: labelColumn ? cardinalityOf(labelColumn) : 0,
          metrics,
        });
      } catch (e) {
        this.logger.warn(
          `Tablo profillenemedi (${t.name}): ${e instanceof Error ? e.message : e}`,
        );
      }
    }
    // En dolu tablolar en önde: pano önceliği veri yoğunluğuna göre.
    return profiles.sort((a, b) => b.rowCount - a.rowCount);
  }

  // ----- Sorgu üretimi -----

  private countDef(p: TableProfile): QueryDef {
    return {
      table: p.table,
      select: [{ column: p.columns[0], agg: 'count', alias: 'value' }],
    };
  }

  private metricKpiDef(p: TableProfile, m: MetricColumn): QueryDef {
    return {
      table: p.table,
      select: [{ column: m.column, agg: m.agg, castNumeric: true, alias: 'value' }],
    };
  }

  /** Kırılım grafiği: etiket kolonuna göre metrik toplamı ya da kayıt sayısı. */
  private breakdownDef(p: TableProfile): QueryDef | null {
    if (!p.labelColumn) return null;
    const metric = p.metrics[0];
    return {
      table: p.table,
      select: [
        { column: p.labelColumn },
        metric
          ? { column: metric.column, agg: metric.agg, castNumeric: true, alias: 'value' }
          : { column: p.labelColumn, agg: 'count', alias: 'value' },
      ],
      groupBy: [p.labelColumn],
      orderBy: [{ column: p.labelColumn, dir: 'asc' }],
      limit: 30,
    };
  }

  /** Duruma en uygun grafik türü: az kategori → pasta, çok kategori → çubuk. */
  private breakdownMode(p: TableProfile): ChartMode {
    return p.labelCardinality > 0 && p.labelCardinality <= 6 ? 'pie' : 'bar';
  }

  /** Yıla göre seri: karşılaştırma kartlarının standart biçimi. */
  private yearSeriesDef(p: TableProfile, metric?: MetricColumn): QueryDef | null {
    if (!p.yearColumn) return null;
    return {
      table: p.table,
      select: [
        { column: p.yearColumn, alias: 'year' },
        metric
          ? { column: metric.column, agg: metric.agg, castNumeric: true, alias: 'value' }
          : { column: p.yearColumn, agg: 'count', alias: 'value' },
      ],
      groupBy: [p.yearColumn],
      orderBy: [{ column: p.yearColumn, dir: 'asc' }],
    };
  }

  /** Yıl-yıl fark tablosu: satırlar kırılım kolonu, değer metrik ya da adet. */
  private yearDeltaDef(p: TableProfile): QueryDef | null {
    if (!p.yearColumn || !p.labelColumn) return null;
    const metric = p.metrics[0];
    return {
      table: p.table,
      select: [
        { column: p.yearColumn, alias: 'year' },
        { column: p.labelColumn, alias: 'category' },
        metric
          ? { column: metric.column, agg: metric.agg, castNumeric: true, alias: 'value' }
          : { column: p.labelColumn, agg: 'count', alias: 'value' },
      ],
      groupBy: [p.yearColumn, p.labelColumn],
      orderBy: [{ column: p.yearColumn, dir: 'asc' }],
    };
  }

  /**
   * Ham veri tablosu: kimlik/serbest kolonlar dahil mevcut olduğu gibi.
   * Kırılım ve yıl kolonları başa alınır — grafikten tıklanan kategori bu
   * tabloda görünür olmalı ki filtreleme uygulanabilsin.
   */
  private rawTableDef(p: TableProfile): QueryDef {
    const leading = [p.labelColumn, p.yearColumn].filter((c): c is string => Boolean(c));
    const columns = [...leading, ...p.columns.filter((c) => !leading.includes(c))].slice(0, 10);
    return {
      table: p.table,
      select: columns.map((c) => ({ column: c })),
      limit: 200,
    };
  }

  private primaryMetricLabel(p: TableProfile): string {
    return p.metrics[0] ? p.metrics[0].label : 'Kayıt Sayısı';
  }

  // ----- Kategori kurulumu -----

  private buildCategories(profiles: TableProfile[]): CategorySeed[] {
    const home = this.buildHome(profiles);
    const compare = this.buildCompare(profiles);
    const customs = profiles.slice(0, 10).map((p) => this.buildTableCategory(p));
    return [home, compare, ...customs];
  }

  private buildHome(profiles: TableProfile[]): CategorySeed {
    const cards: CardSeed[] = [];
    let y = 0;

    cards.push({
      type: 'HOME_WELCOME',
      title: 'Üniversite Kalite Panosu',
      queryDef: null,
      layout: { x: 0, y, w: GRID_COLUMNS, h: 6 },
      options: {
        text:
          profiles.length > 0
            ? 'Bu pano, üniversitenizin veritabanındaki güncel verilerden otomatik oluşturulur. Soldaki veri sayfalarından alan bazlı detaylara, Karşılaştırma sayfasından yıllar arası analize ulaşabilirsiniz.'
            : 'Henüz veri aktarılmamış. Yönetim → Veri İçe Aktarma bölümünden Excel arşivinizi yükleyin; bu pano verilerinizle otomatik dolacaktır.',
      },
    });
    y += 6;

    // Özet KPI şeridi: her veri alanının toplam kayıt sayısı (akademiq /stats deseni).
    const kpis = profiles.slice(0, 8);
    kpis.forEach((p, i) => {
      const col = i % 4;
      if (i > 0 && col === 0) y += 6;
      cards.push({
        type: 'HOME_HIGHLIGHT',
        title: p.label,
        queryDef: this.countDef(p),
        layout: { x: col * 12, y, w: 12, h: 6 },
        options: { subtitle: 'toplam kayıt' },
      });
    });
    if (kpis.length > 0) y += 6;

    // Öne çıkan kırılım grafikleri: kırılıma gerçekten uygun tablolardan.
    const chartables = profiles.filter((p) => p.labelColumn !== null).slice(0, 2);
    chartables.forEach((p, i) => {
      cards.push({
        type: 'CHART',
        title: `${p.label} — ${humanize(p.labelColumn!)} dağılımı`,
        queryDef: this.breakdownDef(p),
        layout: { x: i * 24, y, w: 24, h: 11 },
        options: { mode: this.breakdownMode(p) },
      });
    });
    if (chartables.length > 0) y += 11;

    return { name: 'Ana Sayfa', kind: 'HOME', cards };
  }

  /**
   * Karşılaştır: tablo bazlı, net karşılaştırmalar. Her yıllı veri alanı için
   * bir satır — yıl seçimli sayı kartı + yıl trendi; kırılım kolonu olanlara
   * ek olarak yıl-yıl fark TABLOSU. Metrik yoksa her zaman anlamlı olan
   * "Kayıt Sayısı" kullanılır; TC/kod gibi kolonlar asla toplanmaz.
   */
  private buildCompare(profiles: TableProfile[]): CategorySeed {
    const cards: CardSeed[] = [];
    const yearly = profiles.filter((p) => p.yearColumn !== null).slice(0, 8);
    let y = 0;

    for (const p of yearly) {
      const metric = p.metrics[0];
      const metricLabel = this.primaryMetricLabel(p);

      // Satır: yıl seçimli KPI (sayı) + trend (metrik ya da kayıt sayısı).
      cards.push({
        type: 'COMPARE_KPI',
        title: `Kayıt Sayısı — ${p.label}`,
        queryDef: this.yearSeriesDef(p),
        layout: { x: 0, y, w: 16, h: 10 },
      });
      cards.push({
        type: 'COMPARE_TREND',
        title: `${metricLabel} — ${p.label} (yıllara göre)`,
        queryDef: this.yearSeriesDef(p, metric),
        layout: { x: 16, y, w: 32, h: 10 },
      });
      y += 10;

      // Tablo bazlı net karşılaştırma: kırılım varsa yıl-yıl fark tablosu.
      const deltaDef = this.yearDeltaDef(p);
      if (deltaDef) {
        cards.push({
          type: 'COMPARE_DELTA',
          title: `${p.label} — ${humanize(p.labelColumn!)} bazında ${metricLabel.toLocaleLowerCase(
            'tr',
          )} farkı`,
          queryDef: deltaDef,
          layout: { x: 0, y, w: GRID_COLUMNS, h: 12 },
        });
        y += 12;
      }
    }

    return { name: 'Karşılaştır', kind: 'COMPARE', cards };
  }

  /**
   * Her veri alanı için akademiq'teki tematik sayfaların karşılığı. Doluluk
   * hedefi yüksek: sayaç + (varsa) gerçek metrik KPI'ları + duruma uygun
   * grafik(ler) + her zaman ham veri tablosu.
   */
  private buildTableCategory(p: TableProfile): CategorySeed {
    const cards: CardSeed[] = [];
    let y = 0;

    cards.push({
      type: 'KPI',
      title: 'Toplam Kayıt',
      queryDef: this.countDef(p),
      layout: { x: 0, y, w: 12, h: 6 },
      options: { subtitle: p.label },
    });
    p.metrics.slice(0, 3).forEach((m, i) => {
      cards.push({
        type: 'KPI',
        title: m.label,
        queryDef: this.metricKpiDef(p, m),
        layout: { x: (i + 1) * 12, y, w: 12, h: 6 },
        options: { subtitle: m.agg === 'avg' ? 'ortalama' : 'toplam' },
      });
    });
    y += 6;

    const breakdown = this.breakdownDef(p);
    const yearTrend = this.yearSeriesDef(p, p.metrics[0]);
    if (breakdown) {
      cards.push({
        type: 'CHART',
        title: `${humanize(p.labelColumn!)} dağılımı`,
        queryDef: breakdown,
        layout: { x: 0, y, w: yearTrend ? 24 : GRID_COLUMNS, h: 11 },
        options: { mode: this.breakdownMode(p) },
      });
    }
    if (yearTrend) {
      cards.push({
        type: 'CHART',
        title: `${this.primaryMetricLabel(p)} — yıllara göre`,
        queryDef: yearTrend,
        layout: { x: breakdown ? 24 : 0, y, w: breakdown ? 24 : GRID_COLUMNS, h: 11 },
        options: { mode: 'line' },
      });
    }
    if (breakdown || yearTrend) y += 11;

    // Ham veri: toplanmaya uygun olmayan her şey burada olduğu gibi görünür.
    cards.push({
      type: 'TABLE',
      title: `${p.label} — kayıt listesi`,
      queryDef: this.rawTableDef(p),
      layout: { x: 0, y, w: GRID_COLUMNS, h: 13 },
    });

    return { name: p.label, kind: 'CUSTOM', cards };
  }
}
