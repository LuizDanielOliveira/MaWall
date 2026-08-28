import { CouponType } from '@prisma/client';
import { MAX_PUBLIC_ORDER_CENTS } from '@restaurant-os/money-core';
import {
  IsBoolean,
  IsEnum,
  IsISO8601,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';

/**
 * A edicao da promocao. Ausente e "nao mexe", como em toda a familia de
 * configuracao da filial.
 *
 * `active` NAO ESTA AQUI, e a ausencia e a decisao. Pausar e reativar tem rota
 * propria (`PUT :id/active`) porque e o gesto que o dono faz sozinho, com um
 * toque, quando a promocao esta custando caro — e porque dois caminhos para o
 * mesmo interruptor sao dois lugares onde ele pode divergir do que a tela
 * mostra.
 *
 * `type` PODE MUDAR, e mudar o tipo LIMPA o valor do tipo antigo. Nao e
 * correcao silenciosa: `Coupon_value_matches_type` proibe um FREE_SHIPPING
 * carregando `percentOff`, entao nao existe outra leitura possivel para
 * "agora este cupom e frete gratis". Ver `CouponsAdminService.update`.
 */
export class UpdateCouponDto {
  /**
   * O codigo so pode mudar ENQUANTO NINGUEM USOU — a recusa e do servico, que e
   * quem enxerga `redeemedCount`. Depois do primeiro resgate o codigo e a
   * identidade da promocao no relatorio, e renomea-lo reescreve o passado.
   */
  @IsOptional()
  @IsString()
  @MaxLength(64)
  code?: string;

  @IsOptional()
  @IsEnum(CouponType)
  type?: CouponType;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100)
  percentOff?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(MAX_PUBLIC_ORDER_CENTS)
  amountOffCents?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(MAX_PUBLIC_ORDER_CENTS)
  minSubtotalCents?: number;

  /** `null` limpa a data; ausente mantem a que esta la. */
  @IsOptional()
  @ValidateIf((_object, value) => value !== null)
  @IsISO8601()
  startsAt?: string | null;

  @IsOptional()
  @ValidateIf((_object, value) => value !== null)
  @IsISO8601()
  endsAt?: string | null;

  /**
   * Baixar o teto ABAIXO do que ja foi resgatado e permitido de proposito: e
   * exatamente o gesto de "esta promocao acabou agora" sem apagar o historico.
   * O `redeemedCount` nao volta, e o CAS de `redeemOnAccept` para de casar no
   * proximo aceite.
   */
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(1_000_000)
  maxRedemptions?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(1_000)
  maxRedemptionsPerPhone?: number;

  @ValidateIf((_object, value) => value !== undefined)
  @IsBoolean()
  appliesToPickup?: boolean;

  @ValidateIf((_object, value) => value !== undefined)
  @IsBoolean()
  appliesToDelivery?: boolean;
}
