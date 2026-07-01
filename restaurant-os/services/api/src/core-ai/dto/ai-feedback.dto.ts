import { AiFeedbackVerdict } from '@prisma/client';
import { IsEnum, IsOptional, IsString, MaxLength } from 'class-validator';

export class AiFeedbackDto {
  @IsString()
  decisionLogId!: string;

  @IsEnum(AiFeedbackVerdict)
  verdict!: AiFeedbackVerdict;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}
