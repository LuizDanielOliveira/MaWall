import { ArrayNotEmpty, IsArray, IsUUID } from 'class-validator';

export class LinkPaymentsDto {
  @IsArray()
  @ArrayNotEmpty()
  @IsUUID('all', { each: true })
  paymentIds!: string[];
}
