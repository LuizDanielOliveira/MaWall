import {
  IsBoolean,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  MinLength,
  ValidateIf,
} from 'class-validator';

/**
 * Os corpos das rotas da conta do cliente (plano §3.2, D8).
 *
 * Tudo com teto de tamanho: a rota e anonima e o corpo entra no journal de
 * idempotencia. O telefone NAO tem regex aqui de proposito — ele e
 * normalizado no servico (`normalizeBrazilianMobile`) e o que nao vira celular
 * brasileiro recebe o MESMO 202 sem envio; recusar no DTO com 400 ensinaria ao
 * robo qual forma passa.
 */
export class OtpRequestDto {
  @IsString()
  @MinLength(8)
  @MaxLength(32)
  phone!: string;

  /**
   * Token do captcha do checkout, OBRIGATORIO nesta rota (S-02, item 5). O
   * `CaptchaService` impoe o proprio teto de tamanho e trata ausente como
   * `failed`; aqui so se garante que e string curta.
   */
  @IsOptional()
  @IsString()
  @MaxLength(4_096)
  captchaToken?: string;
}

export class OtpVerifyDto {
  /** O `challengeId` que o `request` devolveu — sem ele o codigo nao vale nada. */
  @IsUUID()
  challengeId!: string;

  @IsString()
  @Matches(/^\d{6}$/, { message: 'code invalido' })
  code!: string;

  /**
   * Mesmo formato do aceite do pedido (`CreatePublicOrderDto.privacyNoticeVersion`):
   * `AAAA-MM-DD` mais sufixo curto opcional. Obrigatorio para conta NOVA e para
   * conta reativada apos 180 dias (S-08/S-11); o servico decide.
   */
  @IsOptional()
  @IsString()
  @MaxLength(40)
  @Matches(/^\d{4}-\d{2}-\d{2}(?:[.-][A-Za-z0-9]{1,12})?$/, {
    message: 'privacyNoticeVersion invalido',
  })
  privacyNoticeVersion?: string;
}

export class UpdateMeDto {
  /** Separate, reversible consent. null and string booleans are never consent. */
  @ValidateIf((_object, value: unknown) => value !== undefined)
  @IsBoolean()
  marketingOptIn?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(60)
  name?: string | null;

  /**
   * Slug PUBLICO da filial preferida (o que a URL da loja usa), nunca o id:
   * o id da filial nao circula na superficie anonima. `null` limpa.
   */
  @IsOptional()
  @IsString()
  @MaxLength(64)
  @Matches(/^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/, {
    message: 'preferredBranchSlug invalido',
  })
  preferredBranchSlug?: string | null;
}

export class AddAddressDto {
  @IsString()
  @MinLength(1)
  @MaxLength(24)
  label!: string;

  /**
   * O endereco inteiro vem DAQUI (S-17): o servidor verifica o HMAC e copia
   * rua, numero, coordenada e precisao do payload assinado. Nenhuma coordenada
   * do cliente e aceita e nenhum geocoder e chamado ao salvar.
   */
  @IsString()
  @MaxLength(4_096)
  quoteToken!: string;
}

/**
 * "EXCLUIR MINHA CONTA" (onda R1): a confirmacao DIGITADA. O servico compara
 * com "EXCLUIR" (maiusculas, sem espaco nas pontas); aqui so o formato. No
 * CORPO, e nunca na URL, pelo mesmo motivo da eliminacao do encarregado.
 */
export class EraseOwnAccountDto {
  @IsString()
  @MinLength(1)
  @MaxLength(32)
  confirmation!: string;

  /**
   * A senha atual, para a conta que tem senha (m1, revisao de seguranca da
   * R1+R2). Opcional no formato: a conta do codigo nao tem. O servico exige
   * quando a conta tem. Mesmo teto de tamanho do login.
   */
  @IsOptional()
  @IsString()
  @MaxLength(128 * 4)
  password?: string;
}
