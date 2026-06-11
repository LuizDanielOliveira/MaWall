import { IsBoolean, IsOptional, IsString } from 'class-validator';

export class OpenShiftDto {
  @IsOptional()
  @IsString()
  name?: string;

  @IsOptional()
  @IsString()
  note?: string;
}

export class CloseShiftDto {
  @IsOptional()
  @IsString()
  note?: string;

  @IsOptional()
  @IsBoolean()
  force?: boolean;
}
