import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import {
  ADJUSTMENT_NOTE_MAX,
  ADJUSTMENT_REASONS,
  SURCHARGE_MAX_CENTS,
  SURCHARGE_NAME_MAX,
} from '../order-adjustments';

/** Um acrescimo ("Embalagem"): nome curto e ate R$ 50,00. */
export class OrderSurchargeDto {
  @IsString()
  @MinLength(1)
  @MaxLength(SURCHARGE_NAME_MAX)
  name!: string;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(SURCHARGE_MAX_CENTS)
  amountCents!: number;
}

/**
 * OS AJUSTES NA CRIACAO DO PEDIDO (balcao, retirada e entrega). Os limites
 * finos (desconto <= itens, percentual que bate, motivo e nota) sao
 * conferidos no servico contra o preco do banco (`order-adjustments.ts`); aqui
 * so a forma.
 */
export class PanelOrderAdjustmentsDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(10_000_000)
  discountCents?: number;

  /** Decimos de % (100 = 10%). O servidor refaz a conta sobre os itens. */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(1000)
  discountPercentTenths?: number;

  @IsOptional()
  @IsIn(ADJUSTMENT_REASONS)
  discountReason?: string;

  @IsOptional()
  @IsString()
  @MaxLength(ADJUSTMENT_NOTE_MAX)
  discountNote?: string;

  /** Comprovante do gerente (`POST /auth/step-up/approve`). */
  @IsOptional()
  @IsString()
  @MaxLength(200)
  approvalToken?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(1)
  @ValidateNested({ each: true })
  @Type(() => OrderSurchargeDto)
  surcharges?: OrderSurchargeDto[];
}
