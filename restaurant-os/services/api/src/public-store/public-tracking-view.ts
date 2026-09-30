import { BadRequestException } from '@nestjs/common';

/** Parser capability only; the store guard and opaque ticket token remain authority. */
export function readPublicTrackingView(value: unknown): 'v5' | undefined {
  if (value === undefined) return undefined;
  if (value === 'v5') return value;
  throw new BadRequestException('Formato de acompanhamento inválido');
}
