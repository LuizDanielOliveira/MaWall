import { Transform } from 'class-transformer';
import { IsBoolean, IsEnum, IsOptional, IsString } from 'class-validator';
import { KitchenTicketStatus } from '@prisma/client';

export class TicketQueryDto {
  @IsOptional()
  @IsEnum(KitchenTicketStatus)
  status?: KitchenTicketStatus;

  @IsOptional()
  @IsString()
  stationId?: string;

  @IsOptional()
  @IsString()
  tableId?: string;

  @IsOptional()
  @IsString()
  orderId?: string;

  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  includeFinished?: boolean;
}
