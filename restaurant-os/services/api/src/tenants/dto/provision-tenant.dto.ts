import {
  IsEmail,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';

export class ProvisionTenantDto {
  @IsString()
  @MinLength(2)
  @MaxLength(80)
  name!: string;

  @IsString()
  @MinLength(2)
  @MaxLength(80)
  ownerName!: string;

  @IsEmail()
  @MaxLength(254)
  ownerEmail!: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  branchName?: string;

  /**
   * Chave de operacao do run de onboarding (idempotencia): repetir a chamada
   * com a mesma chave devolve o tenant original em vez de duplicar a conta.
   */
  @IsOptional()
  @IsString()
  @MinLength(8)
  @MaxLength(120)
  @Matches(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/)
  onboardingRunId?: string;
}

export class RollbackProvisionDto {
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}
