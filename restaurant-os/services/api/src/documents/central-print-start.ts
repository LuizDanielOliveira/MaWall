import { BadRequestException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { JwtPayload } from '../auth/auth.types';
import type { PrismaService } from '../database/prisma.service';

/** The branch owns the start boundary, so a new computer can recover its queue. */
export async function centralPrintStart(
  reader: PrismaService | Prisma.TransactionClient,
  user: JwtPayload,
): Promise<Date> {
  if (!user.branchId) throw new BadRequestException('Usuário sem filial ativa');
  const settings = await reader.branchSettings.findFirst({
    where: { tenantId: user.tenantId, branchId: user.branchId },
    select: { centralPrintStartedAt: true },
  });
  if (!settings?.centralPrintStartedAt) {
    throw new BadRequestException({
      code: 'CENTRAL_PRINT_NOT_ACTIVATED',
      message:
        'Ative a central de impressão desta filial antes de consumir a fila.',
    });
  }
  return settings.centralPrintStartedAt;
}
