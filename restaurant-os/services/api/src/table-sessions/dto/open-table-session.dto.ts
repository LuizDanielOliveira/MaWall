import { IsInt, IsOptional, IsString, Min } from 'class-validator';

export class OpenTableSessionDto {
  @IsString()
  tableId!: string;

  @IsOptional()
  @IsString()
  customerId?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  partySize?: number;

  @IsOptional()
  @IsString()
  waiterId?: string;

  @IsOptional()
  @IsString()
  note?: string;
}
