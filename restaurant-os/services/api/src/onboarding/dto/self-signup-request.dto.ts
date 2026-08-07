import {
  Allow,
  IsEmail,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';

/**
 * ONB-SELF-001 — corpo do funil publico de signup.
 *
 * Minimo deliberado: nome do restaurante, nome do titular e e-mail. Plano,
 * cargos, filial e trial NAO vem daqui — quem decide tudo isso e o
 * provisionamento assistido no servidor, exatamente como no fluxo do
 * super-admin. Um funil publico que aceitasse esses campos viraria vetor de
 * escalada (trial de 10 anos, cargo de owner arbitrario).
 */
export class SelfSignupRequestDto {
  /**
   * Idempotencia do duplo-toque, gerada pelo cliente (mesmo padrao do
   * storefront publico). Replay com a mesma chave devolve o MESMO desfecho e
   * converge para UM tenant; a colisao bate numa `@@unique` do banco, nao em
   * memoria de processo.
   */
  @IsString()
  @MinLength(8)
  @MaxLength(64)
  clientRequestId!: string;

  @IsString()
  @MinLength(2)
  @MaxLength(80)
  restaurantName!: string;

  @IsString()
  @MinLength(2)
  @MaxLength(80)
  ownerName!: string;

  @IsEmail()
  @MaxLength(254)
  email!: string;

  /**
   * Isca. Campo invisivel no formulario: gente nao preenche, robo preenche
   * tudo. Preenchido, a resposta e indistinguivel de sucesso e nada e gravado —
   * responder com erro ensinaria o autor do robo a contornar.
   *
   * `@Allow()` e deliberado e NAO pode virar validacao: qualquer validator
   * aqui (um `@MaxLength`, um `@IsString`) faria o ValidationPipe global
   * responder 400 NOMEANDO o campo-isca — resposta distinguivel de sucesso que
   * ensina o robo a omiti-lo, exatamente o que a isca quer evitar. `@Allow()`
   * apenas registra o campo na whitelist (sem ele, `forbidNonWhitelisted`
   * tambem viraria 400) e deixa QUALQUER valor atravessar ate o service, que
   * devolve o recibo 202 identico ao de sucesso sem persistir nada. O tipo e
   * `unknown` porque o valor chega cru do JSON (string, numero, objeto...) e o
   * unico uso legitimo dele e o teste de verdade (truthiness) do service.
   */
  @Allow()
  website?: unknown;
}
