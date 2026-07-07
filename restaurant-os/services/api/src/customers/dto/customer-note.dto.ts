import {
  IsBoolean,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';

export class CreateCustomerNoteDto {
  @IsString()
  @MinLength(1)
  @MaxLength(600)
  note!: string;

  @IsOptional()
  @IsBoolean()
  isImportant?: boolean;
}

export class UpdateCustomerNoteDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(600)
  note?: string;

  @IsOptional()
  @IsBoolean()
  isImportant?: boolean;
}
