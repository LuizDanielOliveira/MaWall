import {
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';

export class UpdateStorefrontDto {
  @IsOptional()
  @IsBoolean()
  enabled?: boolean;

  /**
   * Pedido do link entra direto na cozinha, ou espera alguém aceitar?
   * O padrão do sistema é aceite humano; ligar isto é uma escolha do dono que
   * só faz sentido com alguém olhando a tela.
   */
  @IsOptional()
  @IsBoolean()
  autoAccept?: boolean;

  /**
   * As duas modalidades da loja. Existiam no banco desde o começo e nunca
   * tiveram caminho de escrita: a entrega nasce desligada, então o link público
   * inteiro — cotação, endereço, taxa, corrida — era código inalcançável, e a
   * retirada nasce ligada sem que o dono conseguisse desligá-la.
   */
  @IsOptional()
  @IsBoolean()
  acceptsDelivery?: boolean;

  @IsOptional()
  @IsBoolean()
  acceptsPickup?: boolean;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100_000)
  minOrderCents?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(240)
  prepMinutesMin?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(240)
  prepMinutesMax?: number;

  /** `null` limpa o aviso; ausente mantém o que está lá. */
  @IsOptional()
  @ValidateIf((_object, value) => value !== null)
  @IsString()
  @MaxLength(200)
  notice?: string | null;

  @IsOptional()
  @ValidateIf((_object, value) => value !== null)
  @IsString()
  @MaxLength(500)
  logoUrl?: string | null;
}
