import {
  BadRequestException,
  Body,
  Controller,
  Get,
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
import { config } from '../config/config';
import {
  Roles,
  UniContext,
  UniversityContextGuard,
  type UniversityContext,
} from '../tenancy/university-context.guard';
import { ImportService } from './import.service';

@UseGuards(JwtAuthGuard, UniversityContextGuard)
@Roles('ADMIN', 'EDITOR')
@Controller('imports')
export class ImportController {
  constructor(private readonly imports: ImportService) {}

  @Post()
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: config.maxUploadMb * 1024 * 1024 },
    }),
  )
  upload(
    @UniContext() ctx: UniversityContext,
    @AuthUser() user: AccessTokenPayload,
    @UploadedFile() file: Express.Multer.File | undefined,
    @Body() body: { year?: string },
  ) {
    if (!file) throw new BadRequestException('Dosya eksik.');
    return this.imports.startImport(
      ctx.universityId,
      user.sub,
      file.originalname,
      file.buffer,
      body?.year,
    );
  }

  @Get()
  list(@UniContext() ctx: UniversityContext) {
    return this.imports.listBatches(ctx.universityId);
  }

  @Get(':id')
  async get(@UniContext() ctx: UniversityContext, @Param('id') id: string) {
    const batch = await this.imports.getBatch(ctx.universityId, id);
    if (!batch) throw new NotFoundException('Import kaydı bulunamadı.');
    return batch;
  }
}
