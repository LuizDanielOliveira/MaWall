import {
  ArrayNotEmpty,
  IsArray,
  IsString,
  IsUUID,
  MinLength,
} from 'class-validator';

export class IgnorePaymentsDto {
  @IsArray()
  @ArrayNotEmpty()
  @IsUUID('all', { each: true })
  paymentIds!: string[];

  @IsString()
  @MinLength(3)
  note!: string;
}
