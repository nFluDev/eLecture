import { Body, Controller, Get, HttpCode, Param, Post, UseGuards } from '@nestjs/common';
import type { QueryDef } from '@akademiq/shared';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import {
  Roles,
  UniContext,
  UniversityContextGuard,
  type UniversityContext,
} from '../tenancy/university-context.guard';
import { QueryService } from './query.service';

// MEMBER dahil: üyeler yayınlanan kartların canlı verisini görüntüleyebilir.
@UseGuards(JwtAuthGuard, UniversityContextGuard)
@Roles('ADMIN', 'EDITOR', 'MEMBER')
@Controller('data')
export class DataController {
  constructor(private readonly queries: QueryService) {}

  @Post('query')
  @HttpCode(200)
  run(@UniContext() ctx: UniversityContext, @Body() body: { def: QueryDef }) {
    return this.queries.run(ctx.universityId, body.def);
  }

  @Get('distinct/:table/:column')
  distinct(
    @UniContext() ctx: UniversityContext,
    @Param('table') table: string,
    @Param('column') column: string,
  ) {
    return this.queries.distinct(ctx.universityId, table, column);
  }
}
