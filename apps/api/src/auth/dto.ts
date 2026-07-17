import {
  IsBoolean,
  IsEmail,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';
import {
  EMAIL_MAX_LENGTH,
  NAME_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
} from '@akademiq/shared';

export class RegisterDto {
  @IsEmail({}, { message: 'Geçerli bir e-posta adresi girin.' })
  @MaxLength(EMAIL_MAX_LENGTH)
  email!: string;

  @IsString()
  @MinLength(PASSWORD_MIN_LENGTH, {
    message: `Şifre en az ${PASSWORD_MIN_LENGTH} karakter olmalıdır.`,
  })
  @MaxLength(128)
  password!: string;

  @IsString()
  passwordConfirm!: string;

  @IsString()
  @IsNotEmpty({ message: 'Ad boş olamaz.' })
  @MaxLength(NAME_MAX_LENGTH)
  firstName!: string;

  @IsString()
  @IsNotEmpty({ message: 'Soyad boş olamaz.' })
  @MaxLength(NAME_MAX_LENGTH)
  lastName!: string;

  @IsOptional()
  @IsString()
  universityId?: string;

  @IsOptional()
  @IsString()
  inviteToken?: string;

  @IsBoolean({ message: 'Hizmet şartlarını kabul etmelisiniz.' })
  termsAccepted!: boolean;
}

export class LoginDto {
  @IsEmail({}, { message: 'Geçerli bir e-posta adresi girin.' })
  email!: string;

  @IsString()
  @IsNotEmpty({ message: 'Şifre boş olamaz.' })
  password!: string;
}

export class VerifyEmailDto {
  @IsString()
  @IsNotEmpty()
  token!: string;
}

export class ForgotPasswordDto {
  @IsEmail({}, { message: 'Geçerli bir e-posta adresi girin.' })
  email!: string;
}

export class ResetPasswordDto {
  @IsString()
  @IsNotEmpty()
  token!: string;

  @IsString()
  @MinLength(PASSWORD_MIN_LENGTH, {
    message: `Şifre en az ${PASSWORD_MIN_LENGTH} karakter olmalıdır.`,
  })
  @MaxLength(128)
  password!: string;

  @IsString()
  passwordConfirm!: string;
}
