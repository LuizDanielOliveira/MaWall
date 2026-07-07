import {
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  Max,
  Min,
} from 'class-validator';

const CATEGORIES = ['surge', 'memory', 'drift', 'risk'] as const;

/**
 * Governança "não incomodar" da iniciativa (Fase 9 · Salto 3). Todos os campos
 * são opcionais — o serviço faz merge com o que já existe e sanitiza.
 */
export class InitiativeConfigDto {
  @IsOptional()
  @IsBoolean()
  enabled?: boolean;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100)
  minPriority?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(20)
  maxPerHour?: number;

  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsInt({ each: true })
  @Min(0, { each: true })
  @Max(23, { each: true })
  quietHours?: number[];

  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsIn(CATEGORIES, { each: true })
  mutedCategories?: Array<(typeof CATEGORIES)[number]>;
}
