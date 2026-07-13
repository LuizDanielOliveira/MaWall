import {
  IsEnum,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';

export enum MfaFactorType {
  TOTP = 'totp',
  RECOVERY = 'recovery',
}

export class StartMfaEnrollmentDto {
  @IsString()
  @MinLength(6)
  @MaxLength(128)
  currentPassword!: string;
}

export class ConfirmMfaEnrollmentDto {
  @IsString()
  @Matches(/^\d{6}$/)
  code!: string;
}

export class VerifyMfaFactorDto {
  @IsEnum(MfaFactorType)
  type!: MfaFactorType;

  @IsString()
  @MinLength(6)
  @MaxLength(32)
  @Matches(/^[A-Za-z0-9-]+$/)
  code!: string;
}

export class CompleteMfaLoginDto extends VerifyMfaFactorDto {
  @IsString()
  @MinLength(32)
  @MaxLength(128)
  @Matches(/^[A-Za-z0-9_-]+$/)
  challengeToken!: string;
}
