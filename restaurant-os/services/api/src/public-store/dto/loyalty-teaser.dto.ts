import {
  IsBoolean,
  IsIn,
  IsString,
  Matches,
  MaxLength,
  MinLength,
  ValidateIf,
} from 'class-validator';
import type { LoyaltyTeaser } from '../storefront-loyalty-teaser';

/** Full object replacement keeps presets predictable; null on the parent resets it. */
export class LoyaltyTeaserDto implements LoyaltyTeaser {
  @IsBoolean()
  enabled!: boolean;

  @IsString()
  @MinLength(1)
  @MaxLength(24)
  eyebrow!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(48)
  title!: string;

  @ValidateIf((_object, value) => value !== null)
  @IsString()
  @MaxLength(96)
  description!: string | null;

  @ValidateIf((_object, value) => value !== null)
  @IsString()
  @MaxLength(500)
  imageUrl!: string | null;

  @Matches(/^#[0-9a-f]{6}$/i)
  backgroundFrom!: string;

  @Matches(/^#[0-9a-f]{6}$/i)
  backgroundTo!: string;

  @Matches(/^#[0-9a-f]{6}$/i)
  textColor!: string;

  @Matches(/^#[0-9a-f]{6}$/i)
  accentColor!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(32)
  buttonLabel!: string;

  @IsIn(['ACCOUNT', 'COUPONS'])
  destination!: 'ACCOUNT' | 'COUPONS';

  @IsBoolean()
  showPoints!: boolean;

  @IsBoolean()
  showRate!: boolean;
}
