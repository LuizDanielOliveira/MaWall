import {
  IsInt,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

export class FiscalNumberVoidDto {
  @IsInt() @Min(1) @Max(999) series!: number;
  @IsInt() @Min(1) @Max(999_999_999) firstNumber!: number;
  @IsInt() @Min(1) @Max(999_999_999) lastNumber!: number;
  @IsString() @MinLength(15) @MaxLength(255) reason!: string;
}
