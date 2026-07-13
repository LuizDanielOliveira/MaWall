import { IsString, IsUUID, Length, Matches } from 'class-validator';

export class RedriveOutboxDeadLetterDto {
  @IsUUID()
  tenantId!: string;

  @IsString()
  @Length(80, 220)
  @Matches(
    /^REDRIVE:OUTBOX:[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}:[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
  )
  confirmation!: string;

  @IsString()
  @Length(8, 200)
  reason!: string;
}
