import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { IsNotEmpty, IsString, MaxLength, MinLength } from 'class-validator';
import { NAME_MAX_LENGTH, PASSWORD_MIN_LENGTH } from '@akademiq/shared';
import { AuthUser, JwtAuthGuard } from '../auth/jwt-auth.guard';
import type { AccessTokenPayload } from '../auth/auth.service';
import { AuthService } from '../auth/auth.service';
import { ProfileService } from './profile.service';

class UpdateProfileDto {
  @IsString()
  @IsNotEmpty({ message: 'Ad boş olamaz.' })
  @MaxLength(NAME_MAX_LENGTH)
  firstName!: string;

  @IsString()
  @IsNotEmpty({ message: 'Soyad boş olamaz.' })
  @MaxLength(NAME_MAX_LENGTH)
  lastName!: string;
}

class ChangePasswordDto {
  @IsString()
  @IsNotEmpty()
  currentPassword!: string;

  @IsString()
  @MinLength(PASSWORD_MIN_LENGTH, {
    message: `Şifre en az ${PASSWORD_MIN_LENGTH} karakter olmalıdır.`,
  })
  @MaxLength(128)
  password!: string;

  @IsString()
  passwordConfirm!: string;
}

const IMAGE_MIME = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/avif', 'image/gif']);

@UseGuards(JwtAuthGuard)
@Controller('profile')
export class ProfileController {
  constructor(
    private readonly profile: ProfileService,
    private readonly auth: AuthService,
  ) {}

  @Patch()
  async update(@AuthUser() user: AccessTokenPayload, @Body() dto: UpdateProfileDto) {
    await this.profile.updateNames(user.sub, dto.firstName, dto.lastName);
    return this.auth.buildCurrentUser(user.sub);
  }

  @Post('password')
  @HttpCode(200)
  async changePassword(@AuthUser() user: AccessTokenPayload, @Body() dto: ChangePasswordDto) {
    await this.profile.changePassword(
      user.sub,
      dto.currentPassword,
      dto.password,
      dto.passwordConfirm,
    );
    return { message: 'Şifreniz güncellendi. Diğer oturumlarınız sonlandırıldı.' };
  }

  @Get('photos')
  listPhotos(@AuthUser() user: AccessTokenPayload) {
    return this.profile.listPhotos(user.sub);
  }

  @Post('photo')
  @UseInterceptors(
    FileInterceptor('photo', { limits: { fileSize: 15 * 1024 * 1024 } }),
  )
  uploadPhoto(
    @AuthUser() user: AccessTokenPayload,
    @UploadedFile() file: Express.Multer.File | undefined,
  ) {
    if (!file) throw new BadRequestException('Fotoğraf dosyası eksik.');
    if (!IMAGE_MIME.has(file.mimetype)) {
      throw new BadRequestException('Yalnızca görsel dosyaları yüklenebilir.');
    }
    return this.profile.uploadPhoto(user.sub, file.buffer);
  }

  @Post('photos/:id/activate')
  @HttpCode(200)
  async activate(@AuthUser() user: AccessTokenPayload, @Param('id') id: string) {
    await this.profile.activatePhoto(user.sub, id);
    return { message: 'Profil fotoğrafı güncellendi.' };
  }

  @Delete('photos/:id')
  @HttpCode(200)
  async remove(@AuthUser() user: AccessTokenPayload, @Param('id') id: string) {
    await this.profile.deletePhoto(user.sub, id);
    return { message: 'Fotoğraf silindi.' };
  }
}
