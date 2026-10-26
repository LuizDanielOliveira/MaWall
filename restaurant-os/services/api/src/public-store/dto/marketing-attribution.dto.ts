import { IsString, Matches } from 'class-validator';

/** Public campaign reference plus proof of possession of an existing receipt. */
export class MarketingAttributionDto {
  @IsString()
  @Matches(/^[a-f0-9]{48}$/)
  campaignToken!: string;

  @IsString()
  @Matches(/^[A-Za-z0-9_-]{32,128}$/)
  trackingToken!: string;
}
