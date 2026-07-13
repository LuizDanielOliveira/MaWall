import { TableStatus } from '@prisma/client';
import { IsEnum, IsOptional, IsString } from 'class-validator';

export class UpdateTableStatusDto {
  @IsEnum(TableStatus)
  status!: TableStatus;

  @IsOptional()
  @IsString()
  reason?: string;
}
