import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { IsEmail, IsIn, IsOptional } from 'class-validator';
import { AuthUser, JwtAuthGuard } from '../auth/jwt-auth.guard';
import type { AccessTokenPayload } from '../auth/auth.service';
import {
  Roles,
  UniContext,
  UniversityContextGuard,
  type UniversityContext,
} from '../tenancy/university-context.guard';
import { MembersService } from './members.service';

class InviteDto {
  @IsEmail({}, { message: 'Geçerli bir e-posta adresi girin.' })
  email!: string;

  @IsOptional()
  @IsIn(['EDITOR', 'MEMBER', 'PARTICIPANT'])
  role?: 'EDITOR' | 'MEMBER' | 'PARTICIPANT';
}

class RoleDto {
  @IsIn(['EDITOR', 'MEMBER', 'PARTICIPANT'], {
    message: 'Rol EDITOR, MEMBER veya PARTICIPANT olmalı.',
  })
  role!: 'EDITOR' | 'MEMBER' | 'PARTICIPANT';
}

class EmailDto {
  @IsEmail({}, { message: 'Geçerli bir e-posta adresi girin.' })
  email!: string;
}

@UseGuards(JwtAuthGuard, UniversityContextGuard)
@Roles('ADMIN', 'EDITOR')
@Controller('members')
export class MembersController {
  constructor(private readonly members: MembersService) {}

  @Get()
  list(@UniContext() ctx: UniversityContext) {
    return this.members.list(ctx);
  }

  @Post('invite')
  invite(
    @UniContext() ctx: UniversityContext,
    @AuthUser() user: AccessTokenPayload,
    @Body() dto: InviteDto,
  ) {
    return this.members.invite(ctx, user.sub, dto.email, dto.role ?? 'PARTICIPANT');
  }

  @Get('invitations')
  listInvitations(@UniContext() ctx: UniversityContext) {
    return this.members.listInvitations(ctx);
  }

  @Delete('invitations/:id')
  @HttpCode(200)
  async cancelInvitation(@UniContext() ctx: UniversityContext, @Param('id') id: string) {
    await this.members.cancelInvitation(ctx, id);
    return { message: 'Davet iptal edildi.' };
  }

  @Delete(':userId')
  @HttpCode(200)
  async remove(
    @UniContext() ctx: UniversityContext,
    @AuthUser() user: AccessTokenPayload,
    @Param('userId') userId: string,
  ) {
    await this.members.removeMember(ctx, user.sub, userId);
    return { message: 'Üye çıkarıldı.' };
  }

  @Roles('ADMIN')
  @Patch(':userId/role')
  async changeRole(
    @UniContext() ctx: UniversityContext,
    @AuthUser() user: AccessTokenPayload,
    @Param('userId') userId: string,
    @Body() dto: RoleDto,
  ) {
    await this.members.changeRole(ctx, user.sub, userId, dto.role);
    return { message: 'Rol güncellendi.' };
  }

  @Roles('ADMIN')
  @Patch(':userId/email')
  async changeEmail(
    @UniContext() ctx: UniversityContext,
    @AuthUser() user: AccessTokenPayload,
    @Param('userId') userId: string,
    @Body() dto: EmailDto,
  ) {
    await this.members.changeEmail(ctx, user.sub, userId, dto.email);
    return { message: 'E-posta güncellendi.' };
  }
}
