import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsOptional,
  IsString,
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
