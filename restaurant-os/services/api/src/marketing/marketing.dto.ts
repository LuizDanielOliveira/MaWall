import { Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsISO8601,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import {
  MARKETING_CHANNELS,
  MARKETING_OBJECTIVES,
  MARKETING_TONES,
} from './marketing.types';

export class CreateMarketingCampaignDto {
  @ValidateIf((_, value) => value !== undefined)
  @IsString()
  @MaxLength(100)
  title?: string;

  @IsIn(MARKETING_OBJECTIVES)
  objective!: (typeof MARKETING_OBJECTIVES)[number];

  @IsUUID()
  productId!: string;

  @ValidateIf((_, value) => value !== undefined && value !== null)
  @IsUUID()
  couponId?: string | null;

  @IsIn(MARKETING_CHANNELS)
  channel!: (typeof MARKETING_CHANNELS)[number];

  @ValidateIf((_, value) => value !== undefined)
  @IsIn(MARKETING_TONES)
  tone?: (typeof MARKETING_TONES)[number];

  @ValidateIf((_, value) => value !== undefined && value !== null)
  @IsISO8601({ strict: true })
  startsAt?: string | null;

  @ValidateIf((_, value) => value !== undefined && value !== null)
  @IsISO8601({ strict: true })
  endsAt?: string | null;

  @ValidateIf((_, value) => value !== undefined && value !== null)
  @IsInt()
  @Min(1)
  @Max(10_000)
  quantityLimit?: number | null;

  @ValidateIf((_, value) => value !== undefined)
  @IsString()
  @MaxLength(500)
  brief?: string;
}

export class MarketingVersionDto {
  @IsInt()
  @Min(1)
  @Max(2_000_000_000)
  version!: number;
}

export class UpdateMarketingCampaignDto extends MarketingVersionDto {
  @ValidateIf((_, value) => value !== undefined)
  @IsString()
  @MaxLength(100)
  title?: string;

  @ValidateIf((_, value) => value !== undefined)
  @IsIn(MARKETING_OBJECTIVES)
  objective?: (typeof MARKETING_OBJECTIVES)[number];

  @ValidateIf((_, value) => value !== undefined)
  @IsUUID()
  productId?: string;

  @ValidateIf((_, value) => value !== undefined && value !== null)
  @IsUUID()
  couponId?: string | null;

  @ValidateIf((_, value) => value !== undefined)
  @IsIn(MARKETING_CHANNELS)
  channel?: (typeof MARKETING_CHANNELS)[number];

  @ValidateIf((_, value) => value !== undefined)
  @IsIn(MARKETING_TONES)
  tone?: (typeof MARKETING_TONES)[number];

  @ValidateIf((_, value) => value !== undefined && value !== null)
  @IsISO8601({ strict: true })
  startsAt?: string | null;

  @ValidateIf((_, value) => value !== undefined && value !== null)
  @IsISO8601({ strict: true })
  endsAt?: string | null;

  @ValidateIf((_, value) => value !== undefined && value !== null)
  @IsInt()
  @Min(1)
  @Max(10_000)
  quantityLimit?: number | null;

  @ValidateIf((_, value) => value !== undefined)
  @IsString()
  @MaxLength(500)
  brief?: string;
}

export class MarketingCampaignQueryDto {
  @ValidateIf((_, value) => value !== undefined)
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit?: number;

  @ValidateIf((_, value) => value !== undefined)
  @IsUUID()
  cursor?: string;
}
