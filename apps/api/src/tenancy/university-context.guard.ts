import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  SetMetadata,
  createParamDecorator,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { MembershipRole } from '@akademiq/shared';
import { UNIVERSITY_HEADER } from '@akademiq/shared';
import { PrismaService } from '../prisma/prisma.service';
import type { AuthenticatedRequest } from '../auth/jwt-auth.guard';

export const ROLES_KEY = 'akademiq:roles';

/** Restricts a handler to the given roles within the active university. */
export const Roles = (...roles: MembershipRole[]) => SetMetadata(ROLES_KEY, roles);

export interface UniversityContext {
  universityId: string;
  role: MembershipRole;
  membershipId: string;
}

export interface TenantRequest extends AuthenticatedRequest {
  universityContext: UniversityContext;
}

/**
 * Tenant isolation core (project.md §3.3): every request carries an active
 * university via the X-University-Id header. Membership and role are verified
 * against the database ON EVERY REQUEST — never trusted from the client.
 * Must run after JwtAuthGuard.
 */
@Injectable()
export class UniversityContextGuard implements CanActivate {
  constructor(
    private readonly prisma: PrismaService,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<TenantRequest>();
    const universityId = request.headers[UNIVERSITY_HEADER];
    if (typeof universityId !== 'string' || universityId.length === 0) {
      throw new ForbiddenException('Aktif üniversite bağlamı eksik.');
    }

    const membership = await this.prisma.membership.findUnique({
      where: {
        userId_universityId: {
          userId: request.authUser.sub,
          universityId,
        },
      },
    });
    if (!membership) {
      throw new ForbiddenException('Bu üniversitede üyeliğiniz bulunmuyor.');
    }

    const required = this.reflector.getAllAndOverride<MembershipRole[] | undefined>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (required && required.length > 0 && !required.includes(membership.role)) {
      throw new ForbiddenException('Bu işlem için yetkiniz yok.');
    }

    request.universityContext = {
      universityId,
      role: membership.role,
      membershipId: membership.id,
    };
    return true;
  }
}

export const UniContext = createParamDecorator(
  (_data: unknown, context: ExecutionContext): UniversityContext => {
    const request = context.switchToHttp().getRequest<TenantRequest>();
    return request.universityContext;
  },
);
