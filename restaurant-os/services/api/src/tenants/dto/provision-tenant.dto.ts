import {
  IsBoolean,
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
   * SENHA INICIAL DO DONO — opcional, e a ausencia dela e o fluxo de sempre.
   *
   * Sem ela, a conta nasce com a senha sentinela aleatoria e o convite de uso
   * unico (que agora tambem sai por e-mail) e o unico caminho. Com ela, o
   * operador entrega a credencial de viva-voz na mesma conversa em que abriu a
   * conta — que era exatamente o passo que custava uma janela anonima por
   * cliente.
   *
   * Ela NAO entra no fingerprint de idempotencia do run: o fingerprint existe
   * para detectar "mesma chave, payload diferente", e um segredo ali viraria
   * material sensivel comparado em uma coluna durável. A consequencia esta
   * escrita no servico: um REPLAY (mesma `onboardingRunId`) devolve o tenant
   * original e ignora esta senha — para trocar a senha depois existe
   * `POST /platform/users/:id/password`.
   */
  @IsOptional()
  @IsString()
  @MinLength(8)
  @MaxLength(128)
  ownerPassword?: string;

  /**
   * "Exigir troca no primeiro acesso" para a senha acima. Ausente = LIGADO.
   * Ver `SetPlatformPasswordDto.requireChange`: mesma semantica, mesmo default.
   */
  @IsOptional()
  @IsBoolean()
  ownerPasswordRequireChange?: boolean;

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
