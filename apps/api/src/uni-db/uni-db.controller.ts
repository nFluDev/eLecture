import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { AuthUser, JwtAuthGuard } from '../auth/jwt-auth.guard';
import type { AccessTokenPayload } from '../auth/auth.service';
import {
  Roles,
  UniContext,
  UniversityContextGuard,
  type UniversityContext,
} from '../tenancy/university-context.guard';
import { TemplateSeederService } from '../templates/template-seeder.service';
import { UniDbService } from './uni-db.service';

class SetDbConfigDto {
  @IsString()
  @IsNotEmpty({ message: 'Bağlantı URL boş olamaz.' })
  @MaxLength(500)
  url!: string;
}

@UseGuards(JwtAuthGuard, UniversityContextGuard)
@Roles('ADMIN', 'EDITOR')
@Controller('university-db')
export class UniDbController {
  constructor(
    private readonly uniDb: UniDbService,
    private readonly templateSeeder: TemplateSeederService,
  ) {}

  @Get()
  status(@UniContext() ctx: UniversityContext) {
    return this.uniDb.getStatus(ctx.universityId);
  }

  @Put()
  async setConfig(
    @UniContext() ctx: UniversityContext,
    @AuthUser() user: AccessTokenPayload,
    @Body() dto: SetDbConfigDto,
  ) {
    await this.uniDb.setConfig(ctx.universityId, user.sub, dto.url);
    return { message: 'Bağlantı kaydedildi. Test etmeyi unutmayın.' };
  }

  @Post('test')
  @HttpCode(200)
  async test(@UniContext() ctx: UniversityContext) {
    const result = await this.uniDb.testConnection(ctx.universityId);
    if (result.ok) {
      // Bağlantı doğrulanır doğrulanmaz varsayılan şablon hazırlanır (arka planda).
      void this.templateSeeder.syncDefaultTemplate(ctx.universityId).catch(() => undefined);
    }
    return result;
  }

  @Get('tables')
  tables(@UniContext() ctx: UniversityContext) {
    return this.uniDb.listTables(ctx.universityId);
  }

  @Get('tables/:name')
  tablePage(
    @UniContext() ctx: UniversityContext,
    @Param('name') name: string,
    @Query('page') page?: string,
  ) {
    return this.uniDb.getTablePage(ctx.universityId, name, Math.max(1, Number(page) || 1));
  }

  @Get('tables/:name/columns')
  columns(@UniContext() ctx: UniversityContext, @Param('name') name: string) {
    return this.uniDb.listColumns(ctx.universityId, name);
  }

  /** Test amaçlı temizlik uçları — yalnızca admin (project.md ek istek). */
  @Roles('ADMIN')
  @Delete('tables/:name')
  @HttpCode(200)
  async dropTable(
    @UniContext() ctx: UniversityContext,
    @AuthUser() user: AccessTokenPayload,
    @Param('name') name: string,
  ) {
    await this.uniDb.dropTable(ctx.universityId, user.sub, name);
    return { message: `"${name}" tablosu silindi.` };
  }

  @Roles('ADMIN')
  @Post('wipe')
  @HttpCode(200)
  async wipe(@UniContext() ctx: UniversityContext, @AuthUser() user: AccessTokenPayload) {
    const dropped = await this.uniDb.wipeAllTables(ctx.universityId, user.sub);
    return { message: `${dropped} tablo silindi. Veritabanı temiz.` };
  }
}
