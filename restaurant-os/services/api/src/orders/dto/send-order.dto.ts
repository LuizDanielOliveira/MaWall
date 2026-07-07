import { IsOptional, IsString } from 'class-validator';

export class SendOrderDto {
  @IsOptional()
  @IsString()
  note?: string;
}
