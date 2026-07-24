import {
  IsBoolean,
  IsIn,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  Length,
  Max,
  Min,
} from 'class-validator';

/**
 * Lista canônica de tipos de objeto da planta. Precisa cobrir TUDO que a
 * biblioteca do editor web oferece — o front normaliza aliases legados
 * (waiting→waiting_area, decor→decoration, …) antes de salvar, então aqui só
 * entram formas canônicas. Mantida em ordem alfabética e espelhada em
 * apps/web/src/components/floor-map/floor-object-types.ts (há teste de
 * contrato comparando as duas listas por leitura de fonte).
 */
export const FLOOR_OBJECT_TYPES = [
  'area',
  'bar',
  'bathroom',
  'cashier',
  'decoration',
  'divider',
  'door',
  'entrance',
  'kitchen',
  'pass',
  'pillar',
  'plant',
  'reception',
  'sofa',
  'table',
  'text',
  'waiting_area',
  'wall',
  'window',
] as const;

export class FloorObjectDto {
  @IsOptional()
  @IsString()
  @Length(1, 120)
  id?: string;

  @IsString()
  @IsIn(FLOOR_OBJECT_TYPES)
  type!: string;

  @IsOptional()
  @IsString()
  @Length(0, 80)
  label?: string | null;

  @IsOptional()
  @IsString()
  @Length(1, 120)
  tableId?: string | null;

  @IsNumber({ allowInfinity: false, allowNaN: false })
  @Min(-20_000)
  @Max(20_000)
  x!: number;

  @IsNumber({ allowInfinity: false, allowNaN: false })
  @Min(-20_000)
  @Max(20_000)
  y!: number;

  @IsNumber({ allowInfinity: false, allowNaN: false })
  @Min(1)
  @Max(5_000)
  width!: number;

  @IsNumber({ allowInfinity: false, allowNaN: false })
  @Min(1)
  @Max(5_000)
  height!: number;

  @IsOptional()
  @IsNumber({ allowInfinity: false, allowNaN: false })
  @Min(-360)
  @Max(360)
  rotation?: number;

  @IsOptional()
  @IsNumber({ allowInfinity: false, allowNaN: false })
  @Min(-1_000)
  @Max(10_000)
  zIndex?: number;

  @IsOptional()
  @IsBoolean()
  locked?: boolean;

  @IsOptional()
  @IsObject()
  metadata?: Record<string, unknown>;
}
