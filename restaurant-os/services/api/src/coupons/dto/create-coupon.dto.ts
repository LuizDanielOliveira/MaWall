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
import {
  COUPON_DESCRIPTION_MAX,
  COUPON_HEADLINE_MAX,
} from '../coupon-admin-rules';

/**
 * O cadastro de uma promocao.
 *
 * AS FAIXAS MORAM AQUI; A COERENCIA MORA EM `coupon-admin-rules.ts`. E a mesma
 * divisao de `update-storefront.dto.ts`: o DTO recusa o que esta fora do
 * intervalo antes de o corpo chegar ao servico, e a pergunta "este cupom pode
 * existir?" (tipo casando com valor, janela na ordem, alguma modalidade) e
 * respondida por uma funcao pura, porque criar e editar precisam da MESMA
 * resposta.
 *
 * `@ValidateIf` em vez de `@IsOptional()` nos booleanos, pelo motivo ja escrito
 * no DTO da loja: o segundo pula a validacao para `undefined` E para `null`, e
 * `null` nao significa nada aqui — nao existe "sem modalidade", so ligado e
 * desligado. Ausente cai no default da coluna.
 */
export class CreateCouponDto {
  /** A loja que aceita este cupom; nulo vale em toda a filial. */
  @IsOptional()
  @ValidateIf((_object, value) => value !== null)
  @IsString()
  brandId?: string | null;

  /**
   * O codigo como o dono digitou. A normalizacao (maiusculas, sem acento, sem
   * espaco) e do servico, pela mesma funcao que o cliente atravessa no
   * storefront — duas normalizacoes diferentes fariam a chave unica
   * `(tenant, filial, code)` significar duas promocoes.
   *
   * `MaxLength(64)` e nao 32: o limite real e do codigo NORMALIZADO, e um
   * "BEM VINDO 10" cabe em 32 depois de perder os espacos. Cortar antes
   * recusaria o que a normalizacao aceitaria.
   */
  @IsString()
  @MaxLength(64)
  code!: string;

  @IsEnum(CouponType)
  type!: CouponType;

  /** So em `PERCENT`. Ver `Coupon_value_matches_type`. */
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100)
  percentOff?: number;

  /** So em `FIXED`, em centavos. */
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(MAX_PUBLIC_ORDER_CENTS)
  amountOffCents?: number;

  /** Piso de subtotal para o cupom valer. `0` = sem piso. */
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(MAX_PUBLIC_ORDER_CENTS)
  minSubtotalCents?: number;

  /** `null` = sem data de inicio (vale desde ja). */
  @IsOptional()
  @ValidateIf((_object, value) => value !== null)
  @IsISO8601()
  startsAt?: string | null;

  /** `null` = sem data de fim. Exclusivo: um cupom ate as 15h nao vale as 15h. */
  @IsOptional()
  @ValidateIf((_object, value) => value !== null)
  @IsISO8601()
  endsAt?: string | null;

  /**
   * Teto global. `0` = sem teto.
   *
   * O maximo de um milhao nao e limite do banco: e o ponto em que um teto
   * deixa de ser politica e vira erro de digitacao. Um teto que nunca dispara e
   * indistinguivel de teto nenhum, e ninguem descobre o zero a mais ate a
   * promocao ter custado o mes.
   */
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(1_000_000)
  maxRedemptions?: number;

  /**
   * Teto por telefone. `0` = sem teto por pessoa; o default da coluna e `1`.
   *
   * Quem cadastrar promocao PERMANENTE precisa mandar `0` aqui — com o default
   * ela vale uma vez por telefone, que e "primeira compra com desconto".
   * Legitimo, e diferente do que a maioria espera; ver `automaticFreeShipping`.
   */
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

  /*
   * OS CINCO DA LOJA APP v5 (§2.7). A coerencia entre eles (publico exige
   * titulo, teto, fim e cota; boas-vindas exige publico e primeiro pedido)
   * mora em `coupon-admin-rules.ts`, porque criar e editar precisam da MESMA
   * resposta sobre o estado FINAL. Aqui, so tipo e tamanho.
   */
  @ValidateIf((_object, value) => value !== undefined)
  @IsBoolean()
  isPublic?: boolean;

  @ValidateIf((_object, value) => value !== undefined)
  @IsBoolean()
  isWelcome?: boolean;

  /**
   * SO NO PRIMEIRO PEDIDO. Texto de ajuda que a tela precisa mostrar: "sem
   * login do cliente, 'primeiro pedido' vale por telefone digitado e pode ser
   * contornado" (S-05). A regra barra o laco barato, nao o adversario.
   */
  @ValidateIf((_object, value) => value !== undefined)
  @IsBoolean()
  firstOrderOnly?: boolean;

  /** O titulo da lista publica; `null` limpa. Obrigatorio quando publico. */
  @IsOptional()
  @ValidateIf((_object, value) => value !== null)
  @IsString()
  @MaxLength(COUPON_HEADLINE_MAX)
  headline?: string | null;

  /** A frase abaixo do titulo ("sextas apos as 18h" e texto, D18). */
  @IsOptional()
  @ValidateIf((_object, value) => value !== null)
  @IsString()
  @MaxLength(COUPON_DESCRIPTION_MAX)
  description?: string | null;
}
