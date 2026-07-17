import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  Post,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { createReadStream } from 'fs';
import { appendFile, mkdir, stat, unlink, writeFile } from 'fs/promises';
import { join } from 'path';
import type { RecordingItem } from '@akademiq/shared';
import { AuthUser, JwtAuthGuard } from '../auth/jwt-auth.guard';
import type { AccessTokenPayload } from '../auth/auth.service';
import { config } from '../config/config';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';

const MAX_RECORDING_BYTES = Number(process.env.MAX_RECORDING_MB ?? 2048) * 1024 * 1024;

/**
 * Session recordings (project.md §9): recorded CLIENT-side (MediaRecorder)
 * and uploaded in chunks; the server only stores files under RECORDINGS_DIR
 * and metadata in the app DB.
 */
@UseGuards(JwtAuthGuard)
@Controller('recordings')
export class RecordingsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  private filePath(recordingId: string): string {
    // ID'ler cuid üretimidir; yol birleşimi kullanıcı girdisi içermez (§15).
    return join(config.recordingsDir, `${recordingId}.webm`);
  }

  @Post()
  async create(@AuthUser() user: AccessTokenPayload, @Body() body: { title?: string }) {
    await mkdir(config.recordingsDir, { recursive: true });
    const recording = await this.prisma.recording.create({
      data: {
        ownerId: user.sub,
        title: body.title?.trim() || `Kayıt ${new Date().toLocaleString('tr-TR')}`,
        path: '',
      },
    });
    await this.prisma.recording.update({
      where: { id: recording.id },
      data: { path: `${recording.id}.webm` },
    });
    await writeFile(this.filePath(recording.id), Buffer.alloc(0));
    return { id: recording.id };
  }

  @Post(':id/chunk')
  @HttpCode(200)
  @UseInterceptors(FileInterceptor('chunk', { limits: { fileSize: 64 * 1024 * 1024 } }))
  async appendChunk(
    @AuthUser() user: AccessTokenPayload,
    @Param('id') id: string,
    @UploadedFile() file: Express.Multer.File | undefined,
  ) {
    if (!file) throw new BadRequestException('Parça eksik.');
    const recording = await this.prisma.recording.findFirst({
      where: { id, ownerId: user.sub },
    });
    if (!recording) throw new NotFoundException('Kayıt bulunamadı.');
    const newSize = Number(recording.sizeBytes) + file.buffer.length;
    if (newSize > MAX_RECORDING_BYTES) {
      throw new BadRequestException('Kayıt boyut limiti aşıldı.');
    }
    await appendFile(this.filePath(id), file.buffer);
    await this.prisma.recording.update({
      where: { id },
      data: { sizeBytes: BigInt(newSize) },
    });
    return { ok: true };
  }

  @Post(':id/finalize')
  @HttpCode(200)
  async finalize(
    @AuthUser() user: AccessTokenPayload,
    @Param('id') id: string,
    @Body() body: { duration?: number },
  ) {
    const recording = await this.prisma.recording.findFirst({
      where: { id, ownerId: user.sub },
    });
    if (!recording) throw new NotFoundException('Kayıt bulunamadı.');
    const info = await stat(this.filePath(id)).catch(() => null);
    await this.prisma.recording.update({
      where: { id },
      data: {
        duration: Number.isFinite(body.duration) ? Math.round(body.duration!) : null,
        sizeBytes: BigInt(info?.size ?? Number(recording.sizeBytes)),
      },
    });
    await this.notifications.notify(
      user.sub,
      'RECORDING_READY',
      'Oturum kaydınız hazır',
      'Kayıtlar sayfasından izleyebilir ve paylaşabilirsiniz.',
      { recordingId: id },
    );
    return { message: 'Kayıt tamamlandı.' };
  }

  @Get()
  async list(@AuthUser() user: AccessTokenPayload): Promise<RecordingItem[]> {
    const recordings = await this.prisma.recording.findMany({
      where: {
        OR: [{ ownerId: user.sub }, { shares: { some: { userId: user.sub } } }],
      },
      include: { owner: { select: { firstName: true, lastName: true } } },
      orderBy: { createdAt: 'desc' },
    });
    return recordings.map((r) => ({
      id: r.id,
      title: r.title,
      sizeBytes: Number(r.sizeBytes),
      duration: r.duration,
      createdAt: r.createdAt.toISOString(),
      ownerId: r.ownerId,
      ownerName: `${r.owner.firstName} ${r.owner.lastName}`,
      shared: r.ownerId !== user.sub,
    }));
  }

  private async assertAccess(userId: string, recordingId: string) {
    const recording = await this.prisma.recording.findFirst({
      where: {
        id: recordingId,
        OR: [{ ownerId: userId }, { shares: { some: { userId } } }],
      },
    });
    if (!recording) throw new NotFoundException('Kayıt bulunamadı.');
    return recording;
  }

  @Get(':id/download')
  async download(
    @AuthUser() user: AccessTokenPayload,
    @Param('id') id: string,
    @Res() res: Response,
  ) {
    const recording = await this.assertAccess(user.sub, id);
    const path = this.filePath(recording.id);
    const info = await stat(path).catch(() => null);
    if (!info) throw new NotFoundException('Kayıt dosyası bulunamadı.');
    res.setHeader('Content-Type', 'video/webm');
    res.setHeader('Content-Length', info.size);
    res.setHeader(
      'Content-Disposition',
      `inline; filename="${recording.title.replace(/[^\w.-]+/g, '_')}.webm"`,
    );
    createReadStream(path).pipe(res);
  }

  /** "Katılımcılarla paylaş" (§9): recording lands on chosen users' pages. */
  @Post(':id/share')
  @HttpCode(200)
  async share(
    @AuthUser() user: AccessTokenPayload,
    @Param('id') id: string,
    @Body() body: { userIds: string[] },
  ) {
    const recording = await this.prisma.recording.findFirst({
      where: { id, ownerId: user.sub },
    });
    if (!recording) throw new ForbiddenException('Yalnızca kayıt sahibi paylaşabilir.');
    const userIds = (body.userIds ?? []).filter((u) => u !== user.sub);
    if (userIds.length === 0) throw new BadRequestException('Paylaşılacak kişi seçilmedi.');
    await this.prisma.recordingShare.createMany({
      data: userIds.map((userId) => ({ recordingId: id, userId })),
      skipDuplicates: true,
    });
    await this.notifications.notifyMany(
      userIds,
      'RECORDING_SHARED',
      'Sizinle bir oturum kaydı paylaşıldı',
      `"${recording.title}" kaydı Kayıtlar sayfanıza eklendi.`,
      { recordingId: id },
    );
    return { message: `${userIds.length} kişiyle paylaşıldı.` };
  }

  @Delete(':id')
  @HttpCode(200)
  async remove(@AuthUser() user: AccessTokenPayload, @Param('id') id: string) {
    const recording = await this.prisma.recording.findFirst({
      where: { id, ownerId: user.sub },
    });
    if (!recording) throw new NotFoundException('Kayıt bulunamadı.');
    await this.prisma.recording.delete({ where: { id } });
    await unlink(this.filePath(id)).catch(() => undefined);
    return { message: 'Kayıt silindi.' };
  }
}
