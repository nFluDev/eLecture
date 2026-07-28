import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import type { CardLayout, CardType, QueryDef } from '@akademiq/shared';
import { AuthUser, JwtAuthGuard } from '../auth/jwt-auth.guard';
import type { AccessTokenPayload } from '../auth/auth.service';
import {
  Roles,
  UniContext,
  UniversityContextGuard,
  type UniversityContext,
} from '../tenancy/university-context.guard';
import { TemplatesService } from './templates.service';
import { TemplateSeederService } from './template-seeder.service';

@UseGuards(JwtAuthGuard, UniversityContextGuard)
@Roles('ADMIN', 'EDITOR')
@Controller('templates')
export class TemplatesController {
  constructor(
    private readonly templates: TemplatesService,
    private readonly seeder: TemplateSeederService,
  ) {}

  @Get()
  list(@UniContext() ctx: UniversityContext) {
    return this.templates.list(ctx.universityId);
  }

  /**
   * The active published template. Viewers refetch when publishedVersion
   * changes (F5 / navigation — project.md §20). Members may view.
   */
  @Roles('ADMIN', 'EDITOR', 'MEMBER')
  @Get('published')
  published(@UniContext() ctx: UniversityContext) {
    return this.templates.getPublished(ctx.universityId);
  }

  @Post()
  create(
    @UniContext() ctx: UniversityContext,
    @AuthUser() user: AccessTokenPayload,
    @Body() body: { name?: string },
  ) {
    return this.templates.create(ctx.universityId, user.sub, body.name ?? 'Yeni Şablon');
  }

  /**
   * Varsayılan şablonu güncel veritabanı şemasından yeniden üretir (yoksa
   * oluşturur). İçerik elle düzenlenemediği için tek güncelleme yolu budur.
   */
  @Post('default/sync')
  @HttpCode(200)
  async syncDefault(@UniContext() ctx: UniversityContext) {
    await this.seeder.syncDefaultTemplate(ctx.universityId);
    return { message: 'Varsayılan şablon veritabanından yeniden oluşturuldu.' };
  }

  @Get(':id')
  get(@UniContext() ctx: UniversityContext, @Param('id') id: string) {
    return this.templates.get(ctx.universityId, id);
  }

  @Patch(':id')
  async rename(
    @UniContext() ctx: UniversityContext,
    @Param('id') id: string,
    @Body() body: { name: string },
  ) {
    await this.templates.rename(ctx.universityId, id, body.name);
    return { message: 'Şablon adı güncellendi.' };
  }

  @Delete(':id')
  @HttpCode(200)
  async remove(@UniContext() ctx: UniversityContext, @Param('id') id: string) {
    await this.templates.remove(ctx.universityId, id);
    return { message: 'Şablon silindi.' };
  }

  @Post(':id/publish')
  @HttpCode(200)
  async publish(
    @UniContext() ctx: UniversityContext,
    @AuthUser() user: AccessTokenPayload,
    @Param('id') id: string,
  ) {
    await this.templates.publish(ctx.universityId, id, user.sub);
    return { message: 'Şablon yayınlandı.' };
  }

  @Post(':id/categories')
  addCategory(
    @UniContext() ctx: UniversityContext,
    @Param('id') id: string,
    @Body() body: { name: string },
  ) {
    return this.templates.addCategory(ctx.universityId, id, body.name);
  }

  @Post(':id/categories/reorder')
  @HttpCode(200)
  async reorder(
    @UniContext() ctx: UniversityContext,
    @Param('id') id: string,
    @Body() body: { orderedIds: string[] },
  ) {
    await this.templates.reorderCategories(ctx.universityId, id, body.orderedIds ?? []);
    return { message: 'Sıralama kaydedildi.' };
  }

  @Patch('categories/:categoryId')
  async renameCategory(
    @UniContext() ctx: UniversityContext,
    @Param('categoryId') categoryId: string,
    @Body() body: { name: string },
  ) {
    await this.templates.renameCategory(ctx.universityId, categoryId, body.name);
    return { message: 'Kategori adı güncellendi.' };
  }

  @Delete('categories/:categoryId')
  @HttpCode(200)
  async removeCategory(
    @UniContext() ctx: UniversityContext,
    @Param('categoryId') categoryId: string,
  ) {
    await this.templates.removeCategory(ctx.universityId, categoryId);
    return { message: 'Kategori silindi.' };
  }

  @Post('categories/:categoryId/cards')
  addCard(
    @UniContext() ctx: UniversityContext,
    @Param('categoryId') categoryId: string,
    @Body()
    body: {
      type: CardType;
      title?: string;
      queryDef?: QueryDef | null;
      layout?: CardLayout;
      options?: Record<string, unknown> | null;
    },
  ) {
    return this.templates.addCard(ctx.universityId, categoryId, body);
  }

  @Patch('cards/:cardId')
  async updateCard(
    @UniContext() ctx: UniversityContext,
    @Param('cardId') cardId: string,
    @Body()
    body: {
      title?: string;
      queryDef?: QueryDef | null;
      layout?: CardLayout;
      options?: Record<string, unknown> | null;
    },
  ) {
    await this.templates.updateCard(ctx.universityId, cardId, body);
    return { message: 'Kart güncellendi.' };
  }

  @Delete('cards/:cardId')
  @HttpCode(200)
  async removeCard(@UniContext() ctx: UniversityContext, @Param('cardId') cardId: string) {
    await this.templates.removeCard(ctx.universityId, cardId);
    return { message: 'Kart silindi.' };
  }
}
