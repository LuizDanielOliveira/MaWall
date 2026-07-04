import { IsBoolean, IsString, MaxLength } from 'class-validator';

export class AutopilotToggleDto {
  @IsString()
  @MaxLength(60)
  actionKey!: string;

  @IsBoolean()
  enabled!: boolean;
}
