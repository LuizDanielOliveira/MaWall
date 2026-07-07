import { IsObject, IsOptional, IsString } from 'class-validator';

export class CreateTableSessionEventDto {
  @IsString()
  type!: string;

  @IsOptional()
  @IsString()
  message?: string;

  @IsOptional()
  @IsObject()
  metadata?: Record<string, unknown>;
}
