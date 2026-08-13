import { Equals, IsString, Length, Matches } from 'class-validator';

export class StartSupportSessionDto {
  @IsString()
  @Length(1, 128)
  userId!: string;

  @IsString()
  @Length(12, 500)
  reason!: string;

  @IsString()
  @Matches(/^[A-Za-z0-9][A-Za-z0-9._/-]{2,79}$/)
  ticketId!: string;

  @Equals(true)
  consentGranted!: true;

  @IsString()
  @Length(4, 160)
  consentReference!: string;
}
