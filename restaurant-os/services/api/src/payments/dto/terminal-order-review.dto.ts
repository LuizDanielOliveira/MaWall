import {
  IsIn,
  IsString,
  IsOptional,
  IsUUID,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import type { TerminalReviewVerdict } from '../terminal-order-review.service';

export class TerminalOrderReviewDto {
  @IsIn(['approved_on_device', 'not_approved_on_device'])
  verdict!: TerminalReviewVerdict;
}

export class TerminalOrderReferenceDto {
  @IsOptional()
  @IsString()
  @Matches(/^[A-Za-z0-9_-]{1,64}$/)
  orderId?: string;
}

export class TerminalLateRefundDto extends TerminalOrderReferenceDto {
  @IsString()
  @MinLength(3)
  @MaxLength(280)
  reason!: string;
}

export class TerminalChargesLiveQueryDto {
  @IsOptional()
  @IsUUID()
  billId?: string;
}
