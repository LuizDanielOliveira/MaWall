import { IsBoolean, IsOptional, IsString } from 'class-validator';

export class CloseTableSessionDto {
  @IsOptional()
  @IsString()
  note?: string;

  @IsOptional()
  @IsBoolean()
  force?: boolean;
}
