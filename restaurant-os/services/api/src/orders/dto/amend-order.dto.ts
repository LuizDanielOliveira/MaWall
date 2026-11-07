import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { DirectOrderItemDto } from './create-direct-order.dto';

/** A sacola NOVA do pedido inteiro: o servidor calcula a diferenca. */
export class AmendOrderDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => DirectOrderItemDto)
  items!: DirectOrderItemDto[];

  @IsOptional()
  @IsString()
  @MaxLength(200)
  reason?: string;

  /**
   * Os itens ativos do pedido quando a tela abriu a edicao. O servidor recusa
   * (`ORDER_EDIT_STALE`) se o pedido travado tiver outros: outro operador
   * mexeu nele e a sacola desta tela esta velha.
   */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  @IsUUID('all', { each: true })
  baseItemIds?: string[];
}

export class VoidOrderDto {
  @IsString()
  @MinLength(3)
  @MaxLength(200)
  reason!: string;
}

export class OrderCustomerSuggestionQueryDto {
  @IsOptional()
  @IsString()
  @MaxLength(80)
  search?: string;
}
