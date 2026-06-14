import { IsIn, IsOptional, IsString } from 'class-validator';
import type { PrintLogAction } from '../documents.types';

const ACTIONS: PrintLogAction[] = [
  'document.previewed',
  'document.printed',
  'document.reprinted',
];

export class PrintLogDto {
  @IsIn(ACTIONS)
  action!: PrintLogAction;

  @IsString()
  documentType!: string;

  @IsString()
  referenceType!: string;

  @IsString()
  referenceId!: string;

  @IsOptional()
  @IsString()
  layout?: string;
}
