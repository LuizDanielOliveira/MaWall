import { IsOptional, IsString } from 'class-validator';

export class MergeTableSessionDto {
  @IsString()
  targetSessionId!: string;

  @IsOptional()
  @IsString()
  reason?: string;
}
