import { IsInt, IsOptional, IsString, Min } from 'class-validator';

export class CloseCashRegisterDto {
  @IsInt()
  @Min(0)
  countedCashCents!: number;

  @IsOptional()
  @IsString()
  note?: string;
}
