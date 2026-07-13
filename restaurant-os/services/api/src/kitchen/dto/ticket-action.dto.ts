import { IsOptional, IsString } from 'class-validator';

export class TicketActionDto {
  @IsOptional()
  @IsString()
  note?: string;
}
