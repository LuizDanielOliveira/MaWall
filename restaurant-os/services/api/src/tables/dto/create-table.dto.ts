import { IsInt, IsOptional, IsString, Min, MinLength } from 'class-validator';

export class CreateTableDto {
  @IsString()
  @MinLength(1)
  code!: string;

  @IsOptional()
  @IsString()
  name?: string;

  @IsInt()
  @Min(1)
  capacity!: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  minCapacity?: number;

  @IsOptional()
  @IsString()
  floorAreaId?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  sortOrder?: number;
}
