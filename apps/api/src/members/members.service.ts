import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { createHash, randomBytes } from 'crypto';
import type { InvitationItem, MemberItem, MembershipRole } from '@akademiq/shared';
import { config } from '../config/config';
import { MailDeliveryError, MailService, escapeHtml } from '../mail/mail.service';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import type { UniversityContext } from '../tenancy/university-context.guard';

const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

@Injectable()
export class MembersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly mail: MailService,
    private readonly notifications: NotificationsService,
  ) {}

  async list(ctx: UniversityContext): Promise<MemberItem[]> {
    const memberships = await this.prisma.membership.findMany({
      where: { universityId: ctx.universityId },
      include: { user: { include: { activePhoto: true } } },
      orderBy: { createdAt: 'asc' },
    });
    return memberships.map((m) => ({
      userId: m.userId,
      email: m.user.email,
      firstName: m.user.firstName,
      lastName: m.user.lastName,
      role: m.role as MembershipRole,
      photoUrl: m.user.activePhoto ? `/uploads/${m.user.activePhoto.path}` : null,
      createdAt: m.createdAt.toISOString(),
    }));
  }

  async invite(
    ctx: UniversityContext,
    inviterId: string,
    email: string,
    role: 'EDITOR' | 'MEMBER' | 'PARTICIPANT' = 'PARTICIPANT',
  ): Promise<{ message: string }> {
    // Only admins may grant the editor role (project.md §4).
    if (role === 'EDITOR' && ctx.role !== 'ADMIN') {
      throw new ForbiddenException('Editör rolü yalnızca admin tarafından verilebilir.');
    }
    const normalized = email.trim().toLowerCase();
    const university = await this.prisma.university.findUniqueOrThrow({
      where: { id: ctx.universityId },
    });

    const existingUser = await this.prisma.user.findUnique({ where: { email: normalized } });
    if (existingUser) {
      const existingMembership = await this.prisma.membership.findUnique({
        where: {
          userId_universityId: { userId: existingUser.id, universityId: ctx.universityId },
        },
      });
      if (existingMembership) {
        throw new ConflictException('Bu kullanıcı zaten üniversitenin üyesi.');
      }
      // Registered account → bind directly + notify (project.md §4).
      await this.prisma.membership.create({
        data: { userId: existingUser.id, universityId: ctx.universityId, role },
      });
      await this.notifications.notify(
        existingUser.id,
        'MEMBERSHIP_ADDED',
        `${university.name} üniversitesine eklendiniz`,
        'Hesabınız bir editör tarafından üniversiteye bağlandı.',
        { universityId: ctx.universityId },
      );
      // Bildirime ek olarak e-posta ile de giriş bağlantısı gider.
      await this.mail
        .send({
          to: existingUser.email,
          subject: `${config.appName} — ${university.name} üniversitesine eklendiniz`,
          html: `<p>Hesabınız <b>${escapeHtml(university.name)}</b> çalışma alanına bağlandı.</p><p><a href="${config.appUrl}/giris">Giriş yapmak için tıklayın</a></p>`,
          text: `Hesabınız ${university.name} çalışma alanına bağlandı. Giriş: ${config.appUrl}/giris`,
        })
        .catch(() => undefined);
      return { message: 'Kullanıcı üniversiteye bağlandı ve bilgilendirildi.' };
    }

    // Unregistered → invitation link.
    const pending = await this.prisma.invitation.findFirst({
      where: { email: normalized, universityId: ctx.universityId, status: 'PENDING' },
    });
    if (pending) {
      throw new ConflictException('Bu e-posta için bekleyen bir davet zaten var.');
    }
    const token = randomBytes(32).toString('hex');
    const invitation = await this.prisma.invitation.create({
      data: {
        email: normalized,
        universityId: ctx.universityId,
        role,
        tokenHash: createHash('sha256').update(token).digest('hex'),
        invitedById: inviterId,
        expiresAt: new Date(Date.now() + INVITE_TTL_MS),
      },
    });
    const url = `${config.appUrl}/kayit?davet=${token}`;
    try {
      await this.mail.send({
        to: normalized,
        subject: `${config.appName} — ${university.name} daveti`,
        html: `<p>${escapeHtml(university.name)} sizi ${config.appName} platformuna davet ediyor.</p><p><a href="${url}">Kayıt olmak için tıklayın</a></p>`,
        text: `${university.name} sizi ${config.appName} platformuna davet ediyor. Kayıt: ${url}`,
      });
    } catch (e) {
      // Maili gitmeyen davet asılı kalmasın.
      await this.prisma.invitation.delete({ where: { id: invitation.id } }).catch(() => undefined);
      if (e instanceof MailDeliveryError) throw new BadRequestException(e.reason);
      throw e;
    }
    return { message: 'Davet e-postası gönderildi.' };
  }

  async listInvitations(ctx: UniversityContext): Promise<InvitationItem[]> {
    const invitations = await this.prisma.invitation.findMany({
      where: { universityId: ctx.universityId },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    return invitations.map((i) => ({
      id: i.id,
      email: i.email,
      role: i.role as MembershipRole,
      status: i.status,
      expiresAt: i.expiresAt.toISOString(),
      createdAt: i.createdAt.toISOString(),
    }));
  }

  async cancelInvitation(ctx: UniversityContext, invitationId: string): Promise<void> {
    const invitation = await this.prisma.invitation.findFirst({
      where: { id: invitationId, universityId: ctx.universityId },
    });
    if (!invitation) throw new NotFoundException('Davet bulunamadı.');
    if (invitation.status !== 'PENDING') {
      throw new BadRequestException('Yalnızca bekleyen davetler iptal edilebilir.');
    }
    await this.prisma.invitation.update({
      where: { id: invitation.id },
      data: { status: 'CANCELLED' },
    });
  }

  async removeMember(ctx: UniversityContext, actorId: string, userId: string): Promise<void> {
    if (userId === actorId) {
      throw new BadRequestException('Kendinizi üyelikten çıkaramazsınız.');
    }
    const membership = await this.prisma.membership.findUnique({
      where: { userId_universityId: { userId, universityId: ctx.universityId } },
    });
    if (!membership) throw new NotFoundException('Üyelik bulunamadı.');
    // Admin memberships are managed exclusively from the CLI (project.md §4).
    if (membership.role === 'ADMIN') {
      throw new ForbiddenException('Admin üyeliği web arayüzünden kaldırılamaz.');
    }
    if (membership.role === 'EDITOR' && ctx.role !== 'ADMIN') {
      throw new ForbiddenException('Editör üyeliğini yalnızca admin kaldırabilir.');
    }
    await this.prisma.$transaction([
      this.prisma.membership.delete({ where: { id: membership.id } }),
      this.prisma.auditLog.create({
        data: {
          universityId: ctx.universityId,
          userId: actorId,
          action: 'MEMBER_REMOVED',
          details: { removedUserId: userId },
        },
      }),
    ]);
  }

  async changeRole(
    ctx: UniversityContext,
    actorId: string,
    userId: string,
    role: 'EDITOR' | 'MEMBER' | 'PARTICIPANT',
  ): Promise<void> {
    const membership = await this.prisma.membership.findUnique({
      where: { userId_universityId: { userId, universityId: ctx.universityId } },
    });
    if (!membership) throw new NotFoundException('Üyelik bulunamadı.');
    if (membership.role === 'ADMIN') {
      throw new ForbiddenException('Admin rolü yalnızca sunucu terminalinden yönetilir.');
    }
    if (membership.role === role) return;
    await this.prisma.$transaction([
      this.prisma.membership.update({ where: { id: membership.id }, data: { role } }),
      this.prisma.auditLog.create({
        data: {
          universityId: ctx.universityId,
          userId: actorId,
          action: 'ROLE_CHANGED',
          details: { targetUserId: userId, from: membership.role, to: role },
        },
      }),
    ]);
    const university = await this.prisma.university.findUniqueOrThrow({
      where: { id: ctx.universityId },
    });
    const roleLabel = { EDITOR: 'Editör', MEMBER: 'Üye', PARTICIPANT: 'Katılımcı' }[role];
    await this.notifications.notify(
      userId,
      'ROLE_CHANGED',
      `${university.name} üniversitesindeki rolünüz güncellendi`,
      `Yeni rolünüz: ${roleLabel}.`,
      { universityId: ctx.universityId, role },
    );
  }

  async changeEmail(
    ctx: UniversityContext,
    actorId: string,
    userId: string,
    newEmail: string,
  ): Promise<void> {
    const normalized = newEmail.trim().toLowerCase();
    const membership = await this.prisma.membership.findUnique({
      where: { userId_universityId: { userId, universityId: ctx.universityId } },
    });
    if (!membership) throw new NotFoundException('Üyelik bulunamadı.');
    const target = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      include: { memberships: true },
    });
    // Cross-tenant takeover guard: an admin may change the login email only
    // for accounts whose sole membership is in THIS university. Accounts tied
    // to other universities must change their own e-mail themselves.
    const foreignMembership = target.memberships.some(
      (m) => m.universityId !== ctx.universityId,
    );
    if (foreignMembership) {
      throw new ForbiddenException(
        'Bu kullanıcının başka üniversitelerde de üyeliği var; e-posta değişikliğini yalnızca kullanıcının kendisi yapabilir.',
      );
    }
    const emailTaken = await this.prisma.user.findUnique({ where: { email: normalized } });
    if (emailTaken && emailTaken.id !== userId) {
      throw new ConflictException('Bu e-posta başka bir hesapta kullanılıyor.');
    }
    await this.prisma.$transaction([
      this.prisma.user.update({ where: { id: userId }, data: { email: normalized } }),
      // All sessions are revoked so a stale session can't outlive the change.
      this.prisma.refreshToken.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: new Date() },
      }),
      this.prisma.auditLog.create({
        data: {
          universityId: ctx.universityId,
          userId: actorId,
          action: 'MEMBER_EMAIL_CHANGED',
          details: { targetUserId: userId, newEmail: normalized },
        },
      }),
    ]);
    // Inform the OLD address so the account owner notices a hostile change.
    // Eski adres ölü olsa bile değişiklik tamamlanmıştır; hatayı yutuyoruz.
    await this.mail.send({
      to: target.email,
      subject: `${config.appName} — Hesap e-postanız değiştirildi`,
      html: `<p>Hesabınızın e-posta adresi bir üniversite yöneticisi tarafından <b>${escapeHtml(normalized)}</b> olarak güncellendi. Bu işlemi siz talep etmediyseniz kurumunuzla iletişime geçin.</p>`,
      text: `Hesabınızın e-posta adresi ${normalized} olarak güncellendi. Bu işlemi siz talep etmediyseniz kurumunuzla iletişime geçin.`,
    }).catch(() => undefined);
  }
}
