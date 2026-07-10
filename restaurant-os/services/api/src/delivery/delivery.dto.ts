import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { CourierStatus } from '@prisma/client';

export class DeliveryAddressDto {
  @IsString()
  @MinLength(4)
  @MaxLength(300)
  address!: string;
}

export class DeliveryItemDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  productId!: string;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  qty!: number;
}

export class CreateDeliveryDto {
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  customerName!: string;

  @IsOptional()
  @IsString()
  @MaxLength(30)
  phone?: string;

  @IsString()
  @MinLength(4)
  @MaxLength(300)
  address!: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => DeliveryItemDto)
  items!: DeliveryItemDto[];
}

export class AssignDeliveryDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  courierId!: string;
}

export class DeliveryZoneDto {
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 1 })
  @Min(0.1)
  @Max(100)
  maxKm!: number;

  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(10_000_000)
  feeCents!: number;
}

export class DeliveryConfigDto {
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 1 })
  @Min(0.1)
  @Max(100)
  maxKm!: number;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(10)
  @ValidateNested({ each: true })
  @Type(() => DeliveryZoneDto)
  zones!: DeliveryZoneDto[];
}

const COURIER_VEHICLES = ['MOTO', 'BIKE', 'CAR'] as const;

export class CreateCourierDto {
  @IsString()
  @MinLength(2)
  @MaxLength(100)
  name!: string;

  @IsOptional()
  @IsString()
  @MaxLength(30)
  phone?: string;

  @IsOptional()
  @IsIn(COURIER_VEHICLES)
  vehicle?: (typeof COURIER_VEHICLES)[number];

  @IsOptional()
  @IsString()
  @MaxLength(12)
  plate?: string;

  @IsOptional()
  @IsString()
  @MaxLength(30)
  document?: string;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  notes?: string;
}

export class UpdateCourierDto {
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(100)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(30)
  phone?: string;

  @IsOptional()
  @IsIn(COURIER_VEHICLES)
  vehicle?: (typeof COURIER_VEHICLES)[number];

  @IsOptional()
  @IsString()
  @MaxLength(12)
  plate?: string;

  @IsOptional()
  @IsString()
  @MaxLength(30)
  document?: string;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  notes?: string;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class UpdateCourierStatusDto {
  @IsIn(Object.values(CourierStatus))
  status!: CourierStatus;
}

export class CourierSummaryQueryDto {
  @IsOptional()
  @IsDateString()
  from?: string;

  @IsOptional()
  @IsDateString()
  to?: string;

  @IsOptional()
  @IsString()
  cashRegisterId?: string;
}
