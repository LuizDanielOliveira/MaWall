import { IsOptional, IsString } from 'class-validator';

export class CancelTableSessionDto {
  @IsOptional()
  @IsString()
  reason?: string;
}
