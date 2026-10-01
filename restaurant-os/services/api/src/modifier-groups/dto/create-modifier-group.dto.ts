import {
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Min,
  MinLength,
  ValidateIf,
} from 'class-validator';
import {
  MODIFIER_PRICING_MODES,
  type ModifierPricingMode,
} from '../../orders/modifier-selection';
import { BUILDER_ROLES, type BuilderRole } from '../../orders/builder-pricing';

export class CreateModifierGroupDto {
  @ValidateIf((_object, value) => value !== undefined)
  @IsIn(BUILDER_ROLES)
  builderRole?: BuilderRole;

  @IsString()
  @MinLength(2)
  name!: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsInt()
  @Min(0)
  minSelected!: number;

  @IsInt()
  @Min(1)
  maxSelected!: number;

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

  /**
   * COMO O GRUPO COBRA (Loja App v5, D6). `MAX_OF_SELECTED` cobra so a escolha
   * mais cara e por isso exige `maxSelected >= 2` — com uma escolha so, "a
   * mais cara" e a unica, e o modo nao diz nada. A regra cruzada mora no
   * servico, que enxerga o estado final. Ver `MODIFIER_PRICING_MODES`.
   */
  @IsOptional()
  @IsIn(MODIFIER_PRICING_MODES)
  pricingMode?: ModifierPricingMode;
}
