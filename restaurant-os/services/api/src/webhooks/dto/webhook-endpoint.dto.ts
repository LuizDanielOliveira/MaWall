import { Transform, type TransformFnParams, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsOptional,
  IsString,
  IsUrl,
  IsUUID,
  IsIn,
  IsInt,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

const WEBHOOK_ENDPOINT_STATUSES = ['ACTIVE', 'PAUSED', 'DISABLED'] as const;
const WEBHOOK_DELIVERY_STATUSES = [
  'PENDING',
  'PROCESSING',
  'DELIVERED',
  'FAILED',
  'DEAD_LETTER',
] as const;

export class CreateWebhookEndpointDto {
  @IsUUID()
  applicationId!: string;

  @IsUrl({ protocols: ['https'], require_protocol: true })
  @MaxLength(2_048)
  url!: string;

  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(300)
  description?: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @IsString({ each: true })
  @MinLength(3, { each: true })
  @MaxLength(120, { each: true })
  @Matches(/^[a-z][a-z0-9._-]+$/, { each: true })
  eventTypes!: string[];
}

export class EnqueueWebhookEventDto {
  tenantId!: string;
  branchId?: string | null;
  eventId!: string;
  eventType!: string;
  eventVersion!: number;
  payload!: unknown;
}

export class UpdateWebhookEndpointDto {
  @IsOptional()
  @IsIn(WEBHOOK_ENDPOINT_STATUSES)
  status?: (typeof WEBHOOK_ENDPOINT_STATUSES)[number];

  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(300)
  description?: string;
}

export class ListWebhookDeliveriesQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit = 50;

  @IsOptional()
  @IsIn(WEBHOOK_DELIVERY_STATUSES)
  status?: (typeof WEBHOOK_DELIVERY_STATUSES)[number];
}

function trimString({ value }: TransformFnParams): unknown {
  const input = value as unknown;
  return typeof input === 'string' ? input.trim() : input;
}
