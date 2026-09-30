import {
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Min,
  MinLength,
} from 'class-validator';
import {
  MODIFIER_PRICING_MODES,
  type ModifierPricingMode,
} from '../../orders/modifier-selection';

export class UpdateModifierGroupDto {
  @IsOptional()
  @IsString()
  @MinLength(2)
  name?: string;

  @IsOptional()
  @IsString()
  description?: string | null;

  @IsOptional()
  @IsInt()
  @Min(0)
  minSelected?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  maxSelected?: number;

  @IsOptional()
  @IsBoolean()
  isRequired?: boolean;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @IsInt()
  @Min(0)
  sortOrder?: number;

  /** Ver `CreateModifierGroupDto.pricingMode`. */
  @IsOptional()
  @IsIn(MODIFIER_PRICING_MODES)
  pricingMode?: ModifierPricingMode;
}
