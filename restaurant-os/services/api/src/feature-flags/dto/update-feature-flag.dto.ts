import { IsBoolean, IsString, Length } from 'class-validator';

export class UpdateFeatureFlagDto {
  @IsBoolean()
  enabled!: boolean;

  @IsString()
  @Length(3, 500)
  reason!: string;
}
