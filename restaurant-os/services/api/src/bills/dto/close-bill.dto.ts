import { IsBoolean, IsOptional, IsString } from 'class-validator';

export class CloseBillDto {
  @IsOptional()
  @IsString()
  note?: string;

  @IsOptional()
  @IsBoolean()
  force?: boolean;
}
