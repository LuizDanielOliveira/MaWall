import { IsOptional, IsString } from 'class-validator';

export class TransferTableSessionDto {
  @IsString()
  toTableId!: string;

  @IsOptional()
  @IsString()
  reason?: string;
}
