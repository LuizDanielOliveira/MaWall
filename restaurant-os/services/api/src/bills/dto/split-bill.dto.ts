import { Type } from 'class-transformer';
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
  ValidateNested,
} from 'class-validator';

export enum BillSplitInputMode {
  EQUAL = 'EQUAL',
  BY_SEAT = 'BY_SEAT',
  BY_ITEM = 'BY_ITEM',
}

export class BillSplitItemInputDto {
  @IsUUID()
  billItemId!: string;

  @IsInt()
  @Min(1)
  quantity!: number;
}

export class BillSplitGroupInputDto {
  @IsOptional()
  @IsString()
  @MaxLength(80)
  name?: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => BillSplitItemInputDto)
  items!: BillSplitItemInputDto[];
}

export class SplitBillDto {
  @IsEnum(BillSplitInputMode)
  mode!: BillSplitInputMode;

  /** EQUAL: quantidade de partes; BY_SEAT: quantidade de assentos. */
  @IsOptional()
  @IsInt()
  @Min(2)
  @Max(20)
  count?: number;

  /** Nomes opcionais das partes/assentos, na ordem. */
  @IsOptional()
  @IsArray()
  @ArrayMinSize(2)
  @ArrayMaxSize(20)
  @IsString({ each: true })
  names?: string[];

  /** BY_ITEM: toda a quantidade de todos os itens deve ser alocada uma vez. */
  @IsOptional()
  @IsArray()
  @ArrayMinSize(2)
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => BillSplitGroupInputDto)
  groups?: BillSplitGroupInputDto[];
}
