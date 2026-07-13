import { IsString, Length, Matches } from 'class-validator';

export class RedriveDeadLetterDto {
  @IsString()
  @Length(18, 220)
  @Matches(/^REDRIVE:dlq-[A-Za-z0-9_-]+$/)
  confirmation!: string;

  @IsString()
  @Length(8, 200)
  reason!: string;
}
