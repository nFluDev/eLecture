import {
  Body,
  Controller,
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
  constructor(private readonly uniDb: UniDbService) {}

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
  test(@UniContext() ctx: UniversityContext) {
    return this.uniDb.testConnection(ctx.universityId);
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
}
