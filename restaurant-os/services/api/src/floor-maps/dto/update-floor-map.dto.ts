import { IsBoolean, IsOptional, IsString, MinLength } from 'class-validator';

export class UpdateFloorMapDto {
  @IsOptional()
  @IsString()
  @MinLength(2)
  name?: string;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}
