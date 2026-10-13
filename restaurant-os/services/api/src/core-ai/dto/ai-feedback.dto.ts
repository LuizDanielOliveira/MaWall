import { AiFeedbackVerdict } from '@prisma/client';
import { IsEnum, IsIn, IsOptional, IsString, MaxLength } from 'class-validator';

export const AI_FEEDBACK_REASONS = [
  'INCORRECT',
  'INCOMPLETE',
  'IRRELEVANT',
  'SLOW',
  'UNCLEAR',
  'OTHER',
] as const;
export type AiFeedbackReason = (typeof AI_FEEDBACK_REASONS)[number];

export class AiFeedbackDto {
  @IsString()
  decisionLogId!: string;

  @IsEnum(AiFeedbackVerdict)
  verdict!: AiFeedbackVerdict;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;

  /** Ref da recomendação avaliada (ex.: "table:<id>") — feedback granular (D1). */
  @IsOptional()
  @IsString()
  @MaxLength(120)
  statementRef?: string;

  @IsOptional()
  @IsIn(AI_FEEDBACK_REASONS)
  reasonCode?: AiFeedbackReason;
}
