import {
  IsIn,
  IsISO8601,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
} from 'class-validator';

export const RESTAURANT_MEMORY_SCOPES = ['BRANCH', 'TENANT'] as const;
export const RESTAURANT_MEMORY_KINDS = [
  'META',
  'REGRA',
  'PREFERENCIA',
  'FATO',
] as const;
export type RestaurantMemoryScope = (typeof RESTAURANT_MEMORY_SCOPES)[number];
export type RestaurantMemoryKind = (typeof RESTAURANT_MEMORY_KINDS)[number];

export class CreateRestaurantMemoryDto {
  @IsString()
  @Matches(/\S/u)
  @MaxLength(280)
  texto!: string;

  @IsOptional()
  @IsIn(RESTAURANT_MEMORY_SCOPES)
  scope?: RestaurantMemoryScope;

  @IsOptional()
  @IsIn(RESTAURANT_MEMORY_KINDS)
  kind?: RestaurantMemoryKind;

  @IsOptional()
  @IsUUID('4')
  sourceConversationId?: string;

  @IsOptional()
  @IsISO8601({ strict: true })
  validUntil?: string;
}
