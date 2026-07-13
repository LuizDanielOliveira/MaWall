import { IsOptional, IsString } from 'class-validator';

export class RequestPaymentDto {
  @IsOptional()
  @IsString()
  note?: string;
}
