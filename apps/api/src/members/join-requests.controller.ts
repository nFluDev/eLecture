import {
  Controller,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import type { JoinRequestItem } from '@akademiq/shared';
import { AuthUser, JwtAuthGuard } from '../auth/jwt-auth.guard';
import type { AccessTokenPayload } from '../auth/auth.service';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  Roles,
  UniContext,
  UniversityContextGuard,
  type UniversityContext,
} from '../tenancy/university-context.guard';

@UseGuards(JwtAuthGuard, UniversityContextGuard)
@Roles('ADMIN', 'EDITOR')
@Controller('join-requests')
export class JoinRequestsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  @Get()
  async list(@UniContext() ctx: UniversityContext): Promise<JoinRequestItem[]> {
    const requests = await this.prisma.joinRequest.findMany({
      where: { universityId: ctx.universityId, status: 'PENDING' },
      include: { user: true },
      orderBy: { createdAt: 'asc' },
    });
    return requests.map((r) => ({
      id: r.id,
      status: r.status,
      createdAt: r.createdAt.toISOString(),
      user: {
        id: r.user.id,
        email: r.user.email,
        firstName: r.user.firstName,
        lastName: r.user.lastName,
      },
    }));
  }

  private async decide(
    ctx: UniversityContext,
    actorId: string,
    requestId: string,
    approve: boolean,
  ) {
    const request = await this.prisma.joinRequest.findFirst({
      where: { id: requestId, universityId: ctx.universityId, status: 'PENDING' },
      include: { university: true },
    });
    if (!request) throw new NotFoundException('Bekleyen katılım isteği bulunamadı.');

    if (approve) {
      await this.prisma.$transaction([
        this.prisma.joinRequest.update({
          where: { id: request.id },
          data: { status: 'APPROVED', decidedById: actorId, decidedAt: new Date() },
        }),
        this.prisma.membership.upsert({
          where: {
            userId_universityId: {
              userId: request.userId,
              universityId: ctx.universityId,
            },
          },
          update: {},
          create: {
            userId: request.userId,
            universityId: ctx.universityId,
            role: 'PARTICIPANT',
          },
        }),
      ]);
      await this.notifications.notify(
        request.userId,
        'MEMBERSHIP_APPROVED',
        `${request.university.name} katılım isteğiniz onaylandı`,
        'Artık üniversite çalışma alanına erişebilirsiniz.',
        { universityId: ctx.universityId },
      );
    } else {
      await this.prisma.joinRequest.update({
        where: { id: request.id },
        data: { status: 'REJECTED', decidedById: actorId, decidedAt: new Date() },
      });
      await this.notifications.notify(
        request.userId,
        'MEMBERSHIP_REJECTED',
        `${request.university.name} katılım isteğiniz reddedildi`,
        '',
        { universityId: ctx.universityId },
      );
    }
  }

  @Post(':id/approve')
  @HttpCode(200)
  async approve(
    @UniContext() ctx: UniversityContext,
    @AuthUser() user: AccessTokenPayload,
    @Param('id') id: string,
  ) {
    await this.decide(ctx, user.sub, id, true);
    return { message: 'Katılım isteği onaylandı.' };
  }

  @Post(':id/reject')
  @HttpCode(200)
  async reject(
    @UniContext() ctx: UniversityContext,
    @AuthUser() user: AccessTokenPayload,
    @Param('id') id: string,
  ) {
    await this.decide(ctx, user.sub, id, false);
    return { message: 'Katılım isteği reddedildi.' };
  }
}
