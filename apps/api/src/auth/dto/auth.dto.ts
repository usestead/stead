import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsEmail,
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';

export class RegisterDto {
  @ApiProperty({ format: 'email' })
  @IsEmail()
  email!: string;

  // PasswordPolicyService owns the length rules; this bound only rejects oversized bodies.
  @ApiProperty({
    minLength: 15,
    maxLength: 1024,
    description: 'At least 15 characters and at most 72 UTF-8 bytes.',
  })
  @IsString()
  @MaxLength(1024)
  password!: string;

  @ApiPropertyOptional({ maxLength: 200, nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  name?: string;
}

export class LoginDto {
  @ApiProperty({ format: 'email' })
  @IsEmail()
  email!: string;

  @ApiProperty({ minLength: 1, maxLength: 256 })
  @IsString()
  @MinLength(1)
  @MaxLength(256)
  password!: string;
}

export class ChangePasswordDto {
  @ApiProperty({ minLength: 1, maxLength: 256, writeOnly: true })
  @IsString()
  @MinLength(1)
  @MaxLength(256)
  currentPassword!: string;

  @ApiProperty({
    minLength: 15,
    maxLength: 1024,
    writeOnly: true,
    description: 'At least 15 characters and at most 72 UTF-8 bytes.',
  })
  @IsString()
  @MaxLength(1024)
  newPassword!: string;
}

export class RevokeSessionsQueryDto {
  @ApiPropertyOptional({ enum: ['others', 'all'], default: 'others' })
  @IsOptional()
  @IsIn(['others', 'all'])
  scope?: 'others' | 'all';
}
