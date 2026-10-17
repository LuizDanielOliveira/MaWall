import { UnprocessableEntityException } from '@nestjs/common';
import { recipientTaxId } from '../fiscal/emission/nfce-payload';

/** Validate before reserving a ticket or touching any payment provider. */
export function publicOrderFiscalRecipient(value: unknown): string | null {
  if (value === undefined || value === null || value === '') return null;
  const parsed =
    typeof value === 'string' && value.length <= 18
      ? recipientTaxId(value)
      : null;
  if (!parsed) {
    throw new UnprocessableEntityException({
      code: 'FISCAL_RECIPIENT_INVALID',
      message: 'Confira o CPF ou CNPJ da nota fiscal.',
    });
  }
  return parsed.value;
}
