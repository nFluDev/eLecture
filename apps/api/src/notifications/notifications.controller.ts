import { Controller, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import type { NotificationItem } from '@akademiq/shared';
import { AuthUser, JwtAuthGuard } from '../auth/jwt-auth.guard';
import type { AccessTokenPayload } from '../auth/auth.service';
import { PrismaService } from '../prisma/prisma.service';

@UseGuards(JwtAuthGuard)
@Controller('notifications')
export class NotificationsController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  async list(
    @AuthUser() user: AccessTokenPayload,
    @Query('page') pageRaw?: string,
  ): Promise<{ items: NotificationItem[]; total: number; unread: number }> {
    const page = Math.max(1, Number(pageRaw) || 1);
    const pageSize = 20;
    const [items, total, unread] = await this.prisma.$transaction([
      this.prisma.notification.findMany({
        where: { userId: user.sub },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.notification.count({ where: { userId: user.sub } }),
      this.prisma.notification.count({ where: { userId: user.sub, readAt: null } }),
    ]);
    return {
      items: items.map((n) => ({
        id: n.id,
        type: n.type,
        title: n.title,
        body: n.body,
        data: (n.data as Record<string, unknown> | null) ?? null,
        readAt: n.readAt?.toISOString() ?? null,
        createdAt: n.createdAt.toISOString(),
      })),
      total,
      unread,
    };
  }

  @Get('unread-count')
  async unreadCount(@AuthUser() user: AccessTokenPayload): Promise<{ unread: number }> {
    const unread = await this.prisma.notification.count({
      where: { userId: user.sub, readAt: null },
    });
    return { unread };
  }

  @Post(':id/read')
  async markRead(@AuthUser() user: AccessTokenPayload, @Param('id') id: string) {
    await this.prisma.notification.updateMany({
      where: { id, userId: user.sub, readAt: null },
      data: { readAt: new Date() },
    });
    return { ok: true };
  }

  @Post('read-all')
  async markAllRead(@AuthUser() user: AccessTokenPayload) {
    await this.prisma.notification.updateMany({
      where: { userId: user.sub, readAt: null },
      data: { readAt: new Date() },
    });
    return { ok: true };
  }
}
