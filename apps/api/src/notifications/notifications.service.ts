import { Injectable } from '@nestjs/common';
import type { NotificationType } from '@akademiq/shared';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class NotificationsService {
  constructor(private readonly prisma: PrismaService) {}

  async notify(
    userId: string,
    type: NotificationType,
    title: string,
    body = '',
    data?: Record<string, unknown>,
  ): Promise<void> {
    await this.prisma.notification.create({
      data: { userId, type, title, body, data: data as never },
    });
  }

  async notifyMany(
    userIds: string[],
    type: NotificationType,
    title: string,
    body = '',
    data?: Record<string, unknown>,
  ): Promise<void> {
    if (userIds.length === 0) return;
    await this.prisma.notification.createMany({
      data: userIds.map((userId) => ({
        userId,
        type,
        title,
        body,
        data: data as never,
      })),
    });
  }

  /** All editors + admins of a university (approval queue watchers). */
  async universityStaffIds(universityId: string): Promise<string[]> {
    const staff = await this.prisma.membership.findMany({
      where: { universityId, role: { in: ['ADMIN', 'EDITOR'] } },
      select: { userId: true },
    });
    return staff.map((m) => m.userId);
  }
}
