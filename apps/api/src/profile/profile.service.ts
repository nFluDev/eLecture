import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import * as bcrypt from 'bcryptjs';
import { createHash } from 'crypto';
import { mkdir, unlink, writeFile } from 'fs/promises';
import { join } from 'path';
import sharp from 'sharp';
import type { PhotoItem } from '@akademiq/shared';
import { config } from '../config/config';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class ProfileService {
  constructor(private readonly prisma: PrismaService) {}

  async updateNames(userId: string, firstName: string, lastName: string): Promise<void> {
    await this.prisma.user.update({
      where: { id: userId },
      data: { firstName: firstName.trim(), lastName: lastName.trim() },
    });
  }

  async changePassword(
    userId: string,
    currentPassword: string,
    password: string,
    passwordConfirm: string,
  ): Promise<void> {
    if (password !== passwordConfirm) {
      throw new BadRequestException('Yeni şifreler eşleşmiyor.');
    }
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    if (!(await bcrypt.compare(currentPassword, user.passwordHash))) {
      throw new ForbiddenException('Mevcut şifre hatalı.');
    }
    const passwordHash = await bcrypt.hash(password, config.bcryptRounds);
    await this.prisma.$transaction([
      this.prisma.user.update({ where: { id: userId }, data: { passwordHash } }),
      // All other sessions are invalidated after a password change.
      this.prisma.refreshToken.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: new Date() },
      }),
    ]);
  }

  async listPhotos(userId: string): Promise<PhotoItem[]> {
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      include: { photos: { orderBy: { createdAt: 'desc' } } },
    });
    return user.photos.map((p) => ({
      id: p.id,
      url: `/uploads/${p.path}`,
      active: p.id === user.activePhotoId,
      createdAt: p.createdAt.toISOString(),
    }));
  }

  /**
   * Resize + compress (sharp → WebP) and dedup by SHA-256: re-uploading the
   * same photo re-activates the existing record instead of creating a new one
   * (project.md §13).
   */
  async uploadPhoto(userId: string, buffer: Buffer): Promise<PhotoItem> {
    let processed: Buffer;
    try {
      processed = await sharp(buffer)
        .rotate() // respect EXIF orientation
        .resize(config.avatarMaxSize, config.avatarMaxSize, {
          fit: 'cover',
          withoutEnlargement: true,
        })
        .webp({ quality: 82 })
        .toBuffer();
    } catch {
      throw new BadRequestException('Geçersiz görsel dosyası.');
    }

    const sha256 = createHash('sha256').update(processed).digest('hex');
    const existing = await this.prisma.userPhoto.findUnique({
      where: { userId_sha256: { userId, sha256 } },
    });
    if (existing) {
      await this.prisma.user.update({
        where: { id: userId },
        data: { activePhotoId: existing.id },
      });
      return {
        id: existing.id,
        url: `/uploads/${existing.path}`,
        active: true,
        createdAt: existing.createdAt.toISOString(),
      };
    }

    const count = await this.prisma.userPhoto.count({ where: { userId } });
    if (count >= config.maxImagesPerUser) {
      throw new BadRequestException(
        `En fazla ${config.maxImagesPerUser} fotoğraf yükleyebilirsiniz. Önce bir fotoğraf silin.`,
      );
    }

    const relPath = join('avatars', `${userId}-${sha256.slice(0, 16)}.webp`);
    const absDir = join(config.uploadsDir, 'avatars');
    await mkdir(absDir, { recursive: true });
    await writeFile(join(config.uploadsDir, relPath), processed);

    const photo = await this.prisma.userPhoto.create({
      data: { userId, path: relPath.split('\\').join('/'), sha256 },
    });
    await this.prisma.user.update({
      where: { id: userId },
      data: { activePhotoId: photo.id },
    });
    return {
      id: photo.id,
      url: `/uploads/${photo.path}`,
      active: true,
      createdAt: photo.createdAt.toISOString(),
    };
  }

  async activatePhoto(userId: string, photoId: string): Promise<void> {
    const photo = await this.prisma.userPhoto.findFirst({ where: { id: photoId, userId } });
    if (!photo) throw new NotFoundException('Fotoğraf bulunamadı.');
    await this.prisma.user.update({
      where: { id: userId },
      data: { activePhotoId: photo.id },
    });
  }

  async deletePhoto(userId: string, photoId: string): Promise<void> {
    const photo = await this.prisma.userPhoto.findFirst({ where: { id: photoId, userId } });
    if (!photo) throw new NotFoundException('Fotoğraf bulunamadı.');
    await this.prisma.userPhoto.delete({ where: { id: photo.id } });
    try {
      await unlink(join(config.uploadsDir, photo.path));
    } catch {
      // The DB record is the source of truth; a missing file is not fatal.
    }
  }
}
