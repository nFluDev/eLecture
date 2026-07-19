import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcryptjs';
import { createHash, randomBytes } from 'crypto';
import type { AuthTokensResponse, CurrentUser, MembershipRole } from '@akademiq/shared';
import { config } from '../config/config';
import { MailDeliveryError, MailService } from '../mail/mail.service';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  ForgotPasswordDto,
  LoginDto,
  RegisterDto,
  ResetPasswordDto,
} from './dto';

const VERIFY_TTL_MS = 24 * 60 * 60 * 1000; // 24h
const RESET_TTL_MS = 60 * 60 * 1000; // 1h

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function parseTtlMs(ttl: string): number {
  const match = /^(\d+)([smhd])$/.exec(ttl.trim());
  if (!match) return 7 * 24 * 60 * 60 * 1000;
  const n = Number(match[1]);
  const unit = { s: 1000, m: 60000, h: 3600000, d: 86400000 }[match[2] as 's' | 'm' | 'h' | 'd'];
  return n * unit;
}

export interface AccessTokenPayload {
  sub: string;
  email: string;
}

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly mail: MailService,
    private readonly notifications: NotificationsService,
  ) {}

  // ----- Register + e-mail verification -----

  async register(dto: RegisterDto): Promise<{ message: string }> {
    if (dto.password !== dto.passwordConfirm) {
      throw new BadRequestException('Şifreler eşleşmiyor.');
    }
    if (!dto.termsAccepted) {
      throw new BadRequestException('Hizmet şartlarını kabul etmelisiniz.');
    }

    const email = dto.email.trim().toLowerCase();
    const existing = await this.prisma.user.findUnique({ where: { email } });
    if (existing) {
      throw new ConflictException('Bu e-posta adresiyle kayıtlı bir hesap zaten var.');
    }

    if (dto.universityId) {
      const uni = await this.prisma.university.findUnique({ where: { id: dto.universityId } });
      if (!uni) throw new BadRequestException('Seçilen üniversite bulunamadı.');
    }

    const passwordHash = await bcrypt.hash(dto.password, config.bcryptRounds);
    const user = await this.prisma.user.create({
      data: {
        email,
        passwordHash,
        firstName: dto.firstName.trim(),
        lastName: dto.lastName.trim(),
      },
    });

    // Invitation flow: registering through an invite link binds the account
    // to the inviting university automatically (project.md §4).
    if (dto.inviteToken) {
      await this.acceptInvitation(user.id, email, dto.inviteToken);
    } else if (dto.universityId) {
      // Self-signup flow: request lands in the university's approval queue.
      await this.prisma.joinRequest.create({
        data: { userId: user.id, universityId: dto.universityId },
      });
      const staffIds = await this.notifications.universityStaffIds(dto.universityId);
      await this.notifications.notifyMany(
        staffIds,
        'JOIN_REQUEST_RECEIVED',
        'Yeni katılım isteği',
        `${dto.firstName.trim()} ${dto.lastName.trim()} (${email}) üniversiteye bağlanmak istiyor.`,
        { universityId: dto.universityId },
      );
    }

    try {
      await this.issueEmailToken(user.id, email, 'VERIFY_EMAIL');
    } catch (e) {
      if (e instanceof MailDeliveryError) {
        // Doğrulama maili gitmeyen hesap yarım kalmasın: kaydı geri al ki
        // kullanıcı doğru adresle yeniden kayıt olabilsin.
        await this.prisma.user.delete({ where: { id: user.id } }).catch(() => undefined);
        throw new BadRequestException(
          `Kayıt tamamlanamadı: ${e.reason} Adresinizi kontrol edip yeniden deneyin.`,
        );
      }
      throw e;
    }
    return {
      message: 'Kayıt alındı. E-posta adresinize gönderilen doğrulama bağlantısına tıklayın.',
    };
  }

  private async acceptInvitation(userId: string, email: string, token: string): Promise<void> {
    const invitation = await this.prisma.invitation.findUnique({
      where: { tokenHash: sha256(token) },
    });
    if (
      !invitation ||
      invitation.status !== 'PENDING' ||
      invitation.expiresAt < new Date() ||
      invitation.email.toLowerCase() !== email
    ) {
      throw new BadRequestException('Davet bağlantısı geçersiz veya süresi dolmuş.');
    }
    await this.prisma.$transaction([
      this.prisma.membership.create({
        data: {
          userId,
          universityId: invitation.universityId,
          role: invitation.role,
        },
      }),
      this.prisma.invitation.update({
        where: { id: invitation.id },
        data: { status: 'ACCEPTED' },
      }),
    ]);
  }

  private async issueEmailToken(
    userId: string,
    email: string,
    kind: 'VERIFY_EMAIL' | 'RESET_PASSWORD',
  ): Promise<void> {
    const token = randomBytes(32).toString('hex');
    await this.prisma.emailToken.create({
      data: {
        userId,
        kind,
        tokenHash: sha256(token),
        expiresAt: new Date(Date.now() + (kind === 'VERIFY_EMAIL' ? VERIFY_TTL_MS : RESET_TTL_MS)),
      },
    });
    if (kind === 'VERIFY_EMAIL') {
      await this.mail.sendVerificationMail(email, token);
    } else {
      await this.mail.sendPasswordResetMail(email, token);
    }
  }

  /** Verifies the address and signs the user straight in (auto-login). */
  async verifyEmail(
    token: string,
    meta: { userAgent?: string; ip?: string },
  ): Promise<AuthTokensResponse & { refreshToken: string; message: string }> {
    const record = await this.prisma.emailToken.findUnique({
      where: { tokenHash: sha256(token) },
      include: { user: true },
    });
    if (!record || record.kind !== 'VERIFY_EMAIL' || record.usedAt || record.expiresAt < new Date()) {
      throw new BadRequestException('Doğrulama bağlantısı geçersiz veya süresi dolmuş.');
    }
    await this.prisma.$transaction([
      this.prisma.emailToken.update({
        where: { id: record.id },
        data: { usedAt: new Date() },
      }),
      this.prisma.user.update({
        where: { id: record.userId },
        data: { emailVerifiedAt: new Date() },
      }),
    ]);
    const accessToken = await this.signAccessToken(record.user.id, record.user.email);
    const refreshToken = await this.issueRefreshToken(record.user.id, meta);
    return {
      message: 'E-posta adresiniz doğrulandı. Oturumunuz açıldı.',
      accessToken,
      refreshToken,
      user: await this.buildCurrentUser(record.user.id),
    };
  }

  async resendVerification(email: string): Promise<{ message: string }> {
    const user = await this.prisma.user.findUnique({
      where: { email: email.trim().toLowerCase() },
    });
    // Do not leak account existence.
    if (user && !user.emailVerifiedAt) {
      try {
        await this.issueEmailToken(user.id, user.email, 'VERIFY_EMAIL');
      } catch (e) {
        if (e instanceof MailDeliveryError) throw new BadRequestException(e.reason);
        throw e;
      }
    }
    return { message: 'Hesap mevcutsa doğrulama e-postası yeniden gönderildi.' };
  }

  // ----- Login / refresh / logout -----

  async login(
    dto: LoginDto,
    meta: { userAgent?: string; ip?: string },
  ): Promise<AuthTokensResponse & { refreshToken: string }> {
    const email = dto.email.trim().toLowerCase();
    const user = await this.prisma.user.findUnique({ where: { email } });
    if (!user || !(await bcrypt.compare(dto.password, user.passwordHash))) {
      throw new UnauthorizedException('E-posta veya şifre hatalı.');
    }
    if (!user.emailVerifiedAt) {
      throw new UnauthorizedException(
        'E-posta adresiniz doğrulanmamış. Gelen kutunuzu kontrol edin.',
      );
    }

    const accessToken = await this.signAccessToken(user.id, user.email);
    const refreshToken = await this.issueRefreshToken(user.id, meta);
    return {
      accessToken,
      refreshToken,
      user: await this.buildCurrentUser(user.id),
    };
  }

  private async signAccessToken(userId: string, email: string): Promise<string> {
    const payload: AccessTokenPayload = { sub: userId, email };
    return this.jwt.signAsync(payload, {
      secret: config.jwtSecret,
      expiresIn: Math.floor(parseTtlMs(config.jwtAccessTtl) / 1000),
    });
  }

  private async issueRefreshToken(
    userId: string,
    meta: { userAgent?: string; ip?: string },
  ): Promise<string> {
    const token = randomBytes(48).toString('hex');
    await this.prisma.refreshToken.create({
      data: {
        userId,
        tokenHash: sha256(token),
        userAgent: meta.userAgent?.slice(0, 300),
        ip: meta.ip,
        expiresAt: new Date(Date.now() + parseTtlMs(config.jwtRefreshTtl)),
      },
    });
    return token;
  }

  async refresh(
    refreshToken: string | undefined,
    meta: { userAgent?: string; ip?: string },
  ): Promise<AuthTokensResponse & { refreshToken: string }> {
    if (!refreshToken) throw new UnauthorizedException('Oturum bulunamadı.');
    const record = await this.prisma.refreshToken.findUnique({
      where: { tokenHash: sha256(refreshToken) },
      include: { user: true },
    });
    if (!record || record.revokedAt || record.expiresAt < new Date()) {
      throw new UnauthorizedException('Oturum süresi dolmuş. Yeniden giriş yapın.');
    }

    // Rotate: revoke old token, issue a new one.
    await this.prisma.refreshToken.update({
      where: { id: record.id },
      data: { revokedAt: new Date() },
    });
    const accessToken = await this.signAccessToken(record.user.id, record.user.email);
    const newRefresh = await this.issueRefreshToken(record.user.id, meta);
    return {
      accessToken,
      refreshToken: newRefresh,
      user: await this.buildCurrentUser(record.user.id),
    };
  }

  async logout(refreshToken: string | undefined): Promise<void> {
    if (!refreshToken) return;
    await this.prisma.refreshToken.updateMany({
      where: { tokenHash: sha256(refreshToken), revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  // ----- Password reset -----

  async forgotPassword(dto: ForgotPasswordDto): Promise<{ message: string }> {
    const user = await this.prisma.user.findUnique({
      where: { email: dto.email.trim().toLowerCase() },
    });
    if (user) {
      try {
        await this.issueEmailToken(user.id, user.email, 'RESET_PASSWORD');
      } catch (e) {
        // Hesap varlığını sızdırmamak için sessiz geç; log MailService'te.
        if (!(e instanceof MailDeliveryError)) throw e;
      }
    }
    return { message: 'Hesap mevcutsa şifre sıfırlama e-postası gönderildi.' };
  }

  async resetPassword(dto: ResetPasswordDto): Promise<{ message: string }> {
    if (dto.password !== dto.passwordConfirm) {
      throw new BadRequestException('Şifreler eşleşmiyor.');
    }
    const record = await this.prisma.emailToken.findUnique({
      where: { tokenHash: sha256(dto.token) },
    });
    if (!record || record.kind !== 'RESET_PASSWORD' || record.usedAt || record.expiresAt < new Date()) {
      throw new BadRequestException('Şifre sıfırlama bağlantısı geçersiz veya süresi dolmuş.');
    }
    const passwordHash = await bcrypt.hash(dto.password, config.bcryptRounds);
    await this.prisma.$transaction([
      this.prisma.emailToken.update({
        where: { id: record.id },
        data: { usedAt: new Date() },
      }),
      this.prisma.user.update({
        where: { id: record.userId },
        data: { passwordHash },
      }),
      // Revoke all sessions after a password reset.
      this.prisma.refreshToken.updateMany({
        where: { userId: record.userId, revokedAt: null },
        data: { revokedAt: new Date() },
      }),
    ]);
    return { message: 'Şifreniz güncellendi. Yeni şifrenizle giriş yapabilirsiniz.' };
  }

  // ----- Current user -----

  async buildCurrentUser(userId: string): Promise<CurrentUser> {
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      include: {
        activePhoto: true,
        memberships: { include: { university: true } },
      },
    });
    return {
      id: user.id,
      email: user.email,
      firstName: user.firstName,
      lastName: user.lastName,
      emailVerifiedAt: user.emailVerifiedAt?.toISOString() ?? null,
      photoUrl: user.activePhoto ? `/uploads/${user.activePhoto.path}` : null,
      memberships: user.memberships.map((m) => ({
        universityId: m.universityId,
        universityName: m.university.name,
        role: m.role as MembershipRole,
        kidrEnabled: m.university.kidrEnabled,
      })),
    };
  }
}
