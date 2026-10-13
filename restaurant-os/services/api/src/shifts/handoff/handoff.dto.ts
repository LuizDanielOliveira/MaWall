import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { HANDOFF_DOMAINS, type HandoffDomainKey } from './handoff.types';

export class HandoffNoteDto {
  @IsIn(HANDOFF_DOMAINS)
  domain!: HandoffDomainKey;

  @IsString()
  @MinLength(1)
  @MaxLength(500)
  text!: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  sourceRef?: string;
}
export class CreateHandoffDto {
  @Matches(/^[a-f0-9]{64}$/)
  snapshotVersion!: string;

  @IsArray()
  @ArrayMaxSize(6)
  @ValidateNested({ each: true })
  @Type(() => HandoffNoteDto)
  notes!: HandoffNoteDto[];
}
