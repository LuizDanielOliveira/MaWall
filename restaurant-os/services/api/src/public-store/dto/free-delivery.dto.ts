import { MAX_PUBLIC_ORDER_CENTS } from '@restaurant-os/money-core';
import { IsInt, Max, Min, ValidateIf } from 'class-validator';

/**
 * "FRETE GRATIS ACIMA DE X" (Loja App v5, D11): `minSubtotalCents` liga (ou
 * ajusta) a promocao automatica; `null` desliga. Um numero, e nao um cupom
 * inteiro para o dono preencher — o servico monta o `Coupon FREE_SHIPPING`
 * com os campos que a promocao da casa precisa ter e que ninguem lembraria
 * (`maxRedemptionsPerPhone 0`, `isPublic false`, so entrega).
 */
export class FreeDeliveryDto {
  @ValidateIf((_object, value) => value !== null)
  @IsInt()
  @Min(0)
  @Max(MAX_PUBLIC_ORDER_CENTS)
  minSubtotalCents!: number | null;
}
