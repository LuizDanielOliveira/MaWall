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

export const FLOOR_OBJECT_TYPES = [
  'area',
  'bar',
  'bathroom',
  'cashier',
  'divider',
  'door',
  'entrance',
  'kitchen',
  'plant',
  'sofa',
  'table',
  'text',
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
