import { OrderChannel } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { ITEM_NOTE_MAX_LENGTH, trimmedOrAbsent } from './optional-text';
import { PanelPaymentIntentDto } from './panel-payment-intent.dto';
import { PanelOrderAdjustmentsDto } from './order-adjustments.dto';

/**
 * UMA ESCOLHA DE COMPLEMENTO.
 *
 * Só id e quantidade: o PREÇO sai das linhas do banco em `resolveModifiers`,
 * nunca do corpo da requisição. `quantity` é opcional porque "escolhi o ponto
 * mal passado" é uma unidade — quem manda `2x bacon` diz o número.
 */
export class DirectOrderModifierDto {
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  modifierId!: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  // Mesmo teto de `MAX_PER_OPTION` em modifier-selection.ts: "2x bacon" é real,
  // "40x bacon" é engano ou abuso. Recusar aqui devolve erro de campo em vez de
  // uma frase solta do serviço.
  @Max(10)
  quantity?: number;
}

export class DirectOrderItemDto {
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  productId!: string;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  quantity!: number;

  /**
   * COMPLEMENTOS DA LINHA — a razão de esta lista existir no DTO.
   *
   * `DirectOrderService` sempre soube resolvê-los (é como o link público vende
   * hambúrguer com ponto da carne), mas o DTO não os declarava: com
   * `forbidNonWhitelisted`, qualquer tela que os enviasse levava 400, e qualquer
   * tela que os omitisse levava 400 do próprio `resolveModifiers` ("Ponto da
   * carne: escolha 1 opção."). Balcão e retirada simplesmente não vendiam esses
   * produtos por este caminho.
   */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(30)
  @ValidateNested({ each: true })
  @Type(() => DirectOrderModifierDto)
  modifiers?: DirectOrderModifierDto[];

  /**
   * OBSERVACAO DO ITEM ("sem cebola", "bem passado") — 08/11/2026.
   *
   * A mesa sempre teve (`AddOrderItemDto.notes`); balcao, retirada e entrega
   * nao tinham, e o operador escrevia no recado do pedido inteiro, longe do
   * item. Vai para `OrderItem.notes`, a coluna que a comanda imprime embaixo
   * do item e que o KDS mostra no cartao. Aparada; vazia vira ausente
   * (`trimmedOrAbsent`).
   */
  @IsOptional()
  @Transform(trimmedOrAbsent)
  @IsString()
  @MaxLength(ITEM_NOTE_MAX_LENGTH)
  notes?: string;
}

/** Os ajustes (desconto, acrescimo) vem de `PanelOrderAdjustmentsDto`. */
export class CreateDirectOrderDto extends PanelOrderAdjustmentsDto {
  @IsEnum(OrderChannel)
  channel!: OrderChannel;

  @IsOptional()
  @IsUUID()
  brandId?: string;

  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  customerName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(30)
  customerPhone?: string;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  fulfillmentNote?: string;

  /** Como o cliente vai pagar. Opcional no balcao e na retirada. */
  @IsOptional()
  @ValidateNested()
  @Type(() => PanelPaymentIntentDto)
  payment?: PanelPaymentIntentDto;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => DirectOrderItemDto)
  items!: DirectOrderItemDto[];
}
