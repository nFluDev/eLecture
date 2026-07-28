import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type {
  CardLayout,
  CardType,
  DashboardCardItem,
  DashboardCategoryItem,
  DashboardTemplateItem,
  QueryDef,
} from '@akademiq/shared';
import { CARD_TYPES } from '@akademiq/shared';
import { PrismaService } from '../prisma/prisma.service';
import { QueryService } from '../data/query.service';

const DEFAULT_LAYOUT: CardLayout = { x: 0, y: 0, w: 12, h: 8 };

@Injectable()
export class TemplatesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly queries: QueryService,
  ) {}

  // ----- Templates -----

  async list(universityId: string) {
    const templates = await this.prisma.dashboardTemplate.findMany({
      where: { universityId },
      // Varsayılan şablon her zaman listenin başında görünür.
      orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
      select: {
        id: true,
        name: true,
        isDefault: true,
        isPublished: true,
        publishedVersion: true,
        updatedAt: true,
      },
    });
    return templates.map((t) => ({ ...t, updatedAt: t.updatedAt.toISOString() }));
  }

  /** Every template ships with the locked Home + Compare categories (§11). */
  async create(universityId: string, createdById: string, name: string) {
    const template = await this.prisma.dashboardTemplate.create({
      data: {
        universityId,
        name: name.trim() || 'Yeni Şablon',
        createdById,
        categories: {
          create: [
            { name: 'Ana Sayfa', kind: 'HOME', order: 0 },
            { name: 'Karşılaştır', kind: 'COMPARE', order: 1 },
          ],
        },
      },
    });
    return this.get(universityId, template.id);
  }

  async get(universityId: string, id: string): Promise<DashboardTemplateItem> {
    const template = await this.prisma.dashboardTemplate.findFirst({
      where: { id, universityId },
      include: {
        categories: {
          orderBy: { order: 'asc' },
          include: { cards: { orderBy: { order: 'asc' } } },
        },
      },
    });
    if (!template) throw new NotFoundException('Şablon bulunamadı.');
    return this.toItem(template);
  }

  async getPublished(universityId: string): Promise<DashboardTemplateItem | null> {
    const template = await this.prisma.dashboardTemplate.findFirst({
      where: { universityId, isPublished: true },
      include: {
        categories: {
          orderBy: { order: 'asc' },
          include: { cards: { orderBy: { order: 'asc' } } },
        },
      },
    });
    return template ? this.toItem(template) : null;
  }

  async rename(universityId: string, id: string, name: string) {
    const template = await this.assertTemplate(universityId, id);
    if (template.isDefault) {
      throw new ForbiddenException('Varsayılan şablonun adı değiştirilemez.');
    }
    await this.prisma.dashboardTemplate.update({
      where: { id },
      data: { name: name.trim() },
    });
  }

  async remove(universityId: string, id: string) {
    const template = await this.assertTemplate(universityId, id);
    if (template.isDefault) {
      throw new ForbiddenException('Varsayılan şablon silinemez.');
    }
    if (template.isPublished) {
      throw new BadRequestException('Yayındaki şablon silinemez. Önce başka bir şablon yayınlayın.');
    }
    await this.prisma.dashboardTemplate.delete({ where: { id } });
  }

  /** Single published template per university (§11): unpublish the rest. */
  async publish(universityId: string, id: string, actorId: string) {
    await this.assertTemplate(universityId, id);
    await this.prisma.$transaction([
      this.prisma.dashboardTemplate.updateMany({
        where: { universityId, isPublished: true, NOT: { id } },
        data: { isPublished: false },
      }),
      this.prisma.dashboardTemplate.update({
        where: { id },
        data: { isPublished: true, publishedVersion: { increment: 1 } },
      }),
      this.prisma.auditLog.create({
        data: {
          universityId,
          userId: actorId,
          action: 'TEMPLATE_PUBLISHED',
          details: { templateId: id },
        },
      }),
    ]);
  }

  // ----- Categories -----

  async addCategory(universityId: string, templateId: string, name: string) {
    const template = await this.assertTemplate(universityId, templateId);
    this.assertNotDefault(template);
    const max = await this.prisma.dashboardCategory.aggregate({
      where: { templateId },
      _max: { order: true },
    });
    return this.prisma.dashboardCategory.create({
      data: {
        templateId,
        name: name.trim() || 'Yeni Kategori',
        kind: 'CUSTOM',
        order: (max._max.order ?? 0) + 1,
      },
    });
  }

  async renameCategory(universityId: string, categoryId: string, name: string) {
    const category = await this.assertCategory(universityId, categoryId);
    this.assertNotDefault(category.template);
    // Locked categories keep their names but may be reordered (§11).
    if (category.kind !== 'CUSTOM') {
      throw new ForbiddenException('Kilitli kategorilerin adı değiştirilemez.');
    }
    await this.prisma.dashboardCategory.update({
      where: { id: categoryId },
      data: { name: name.trim() },
    });
  }

  async reorderCategories(universityId: string, templateId: string, orderedIds: string[]) {
    const template = await this.assertTemplate(universityId, templateId);
    this.assertNotDefault(template);
    const categories = await this.prisma.dashboardCategory.findMany({
      where: { templateId },
      select: { id: true },
    });
    const valid = new Set(categories.map((c) => c.id));
    const updates = orderedIds
      .filter((id) => valid.has(id))
      .map((id, index) =>
        this.prisma.dashboardCategory.update({ where: { id }, data: { order: index } }),
      );
    await this.prisma.$transaction(updates);
  }

  async removeCategory(universityId: string, categoryId: string) {
    const category = await this.assertCategory(universityId, categoryId);
    this.assertNotDefault(category.template);
    if (category.kind !== 'CUSTOM') {
      throw new ForbiddenException('Kilitli kategoriler silinemez.');
    }
    await this.prisma.dashboardCategory.delete({ where: { id: categoryId } });
  }

  // ----- Cards -----

  async addCard(
    universityId: string,
    categoryId: string,
    input: {
      type: CardType;
      title?: string;
      queryDef?: QueryDef | null;
      layout?: CardLayout;
      options?: Record<string, unknown> | null;
    },
  ) {
    const category = await this.assertCategory(universityId, categoryId);
    this.assertNotDefault(category.template);
    if (!CARD_TYPES.includes(input.type)) {
      throw new BadRequestException('Geçersiz kart türü.');
    }
    if (input.queryDef) this.queries.validateShape(input.queryDef);
    const max = await this.prisma.dashboardCard.aggregate({
      where: { categoryId },
      _max: { order: true },
    });
    return this.prisma.dashboardCard.create({
      data: {
        categoryId,
        type: input.type,
        title: input.title?.trim() ?? '',
        queryDef: (input.queryDef ?? undefined) as never,
        layout: (input.layout ?? DEFAULT_LAYOUT) as never,
        options: (input.options ?? undefined) as never,
        order: (max._max.order ?? 0) + 1,
      },
    });
  }

  async updateCard(
    universityId: string,
    cardId: string,
    input: {
      title?: string;
      queryDef?: QueryDef | null;
      layout?: CardLayout;
      options?: Record<string, unknown> | null;
    },
  ) {
    const card = await this.assertCard(universityId, cardId);
    this.assertNotDefault(card.category.template);
    if (input.queryDef) this.queries.validateShape(input.queryDef);
    await this.prisma.dashboardCard.update({
      where: { id: cardId },
      data: {
        title: input.title?.trim(),
        queryDef: input.queryDef === undefined ? undefined : ((input.queryDef ?? null) as never),
        layout: input.layout === undefined ? undefined : (input.layout as never),
        options: input.options === undefined ? undefined : ((input.options ?? null) as never),
      },
    });
  }

  async removeCard(universityId: string, cardId: string) {
    const card = await this.assertCard(universityId, cardId);
    this.assertNotDefault(card.category.template);
    await this.prisma.dashboardCard.delete({ where: { id: cardId } });
  }

  // ----- Ownership checks (tenant isolation, §3.3) -----

  /** Varsayılan şablon sistem malıdır: içeriği yalnızca senkronla değişir. */
  private assertNotDefault(template: { isDefault: boolean }) {
    if (template.isDefault) {
      throw new ForbiddenException(
        'Varsayılan şablon düzenlenemez. Kopya olarak yeni bir şablon oluşturabilirsiniz.',
      );
    }
  }

  private async assertTemplate(universityId: string, id: string) {
    const template = await this.prisma.dashboardTemplate.findFirst({
      where: { id, universityId },
    });
    if (!template) throw new NotFoundException('Şablon bulunamadı.');
    return template;
  }

  private async assertCategory(universityId: string, id: string) {
    const category = await this.prisma.dashboardCategory.findFirst({
      where: { id, template: { universityId } },
      include: { template: { select: { isDefault: true } } },
    });
    if (!category) throw new NotFoundException('Kategori bulunamadı.');
    return category;
  }

  private async assertCard(universityId: string, id: string) {
    const card = await this.prisma.dashboardCard.findFirst({
      where: { id, category: { template: { universityId } } },
      include: { category: { select: { template: { select: { isDefault: true } } } } },
    });
    if (!card) throw new NotFoundException('Kart bulunamadı.');
    return card;
  }

  private toItem(template: {
    id: string;
    name: string;
    isDefault: boolean;
    isPublished: boolean;
    publishedVersion: number;
    updatedAt: Date;
    categories: Array<{
      id: string;
      name: string;
      kind: string;
      order: number;
      cards: Array<{
        id: string;
        type: string;
        title: string;
        queryDef: unknown;
        layout: unknown;
        options: unknown;
        order: number;
      }>;
    }>;
  }): DashboardTemplateItem {
    return {
      id: template.id,
      name: template.name,
      isDefault: template.isDefault,
      isPublished: template.isPublished,
      publishedVersion: template.publishedVersion,
      updatedAt: template.updatedAt.toISOString(),
      categories: template.categories.map(
        (c): DashboardCategoryItem => ({
          id: c.id,
          name: c.name,
          kind: c.kind as DashboardCategoryItem['kind'],
          order: c.order,
          cards: c.cards.map(
            (card): DashboardCardItem => ({
              id: card.id,
              type: card.type as CardType,
              title: card.title,
              queryDef: (card.queryDef as QueryDef | null) ?? null,
              layout: (card.layout as CardLayout | null) ?? DEFAULT_LAYOUT,
              options: (card.options as Record<string, unknown> | null) ?? null,
              order: card.order,
            }),
          ),
        }),
      ),
    };
  }
}
