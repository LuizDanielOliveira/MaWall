import { BadRequestException, Injectable } from '@nestjs/common';
import { EmailSuppressionReason } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';

/** Normaliza para a unica grafia aceita pela tabela (CHECK no banco). */
export function normalizeEmailAddress(email: string): string {
  return email.trim().toLowerCase();
}

/**
 * MAIL-001 — lista de supressao GLOBAL.
 *
 * As consultas aqui sao deliberadamente sem tenantId: o invariante da
 * capability exige que bounce/complaint suprima o destinatario para TODOS os
 * remetentes e tenants (o modelo esta na classe `global` do contrato de
 * isolamento, que PROIBE colunas de escopo). A origem forense de cada envio
 * bloqueado vive no journal EmailDeliveryAttempt, que e tenant-scoped; aqui,
 * quem precisar de contexto usa `source`/`notes`.
 *
 * O dedupe e estrutural: uma linha por endereco normalizado (unique + CHECK de
 * normalizacao no banco). Suprimir de novo atualiza motivo/origem na MESMA
 * linha em vez de criar outra.
 */
@Injectable()
export class MailSuppressionService {
  constructor(private readonly prisma: PrismaService) {}

  async suppress(input: {
    email: string;
    reason: EmailSuppressionReason;
    /** Origem legivel: webhook do provedor, e-mail do operador, runbook... */
    source: string;
    notes?: string | null;
  }) {
    const email = normalizeEmailAddress(input.email);
    if (!email.includes('@')) {
      throw new BadRequestException('Endereco de e-mail invalido.');
    }
    const source = input.source.trim();
    if (!source) {
      throw new BadRequestException(
        'A origem (source) da supressao e obrigatoria.',
      );
    }
    try {
      return await this.upsert(email, input, source);
    } catch (error) {
      // Corrida entre dois upserts do mesmo endereco: a perdedora rele o
      // vencedor e converge para a mesma linha (dedupe e do banco, nao daqui).
      if (!isUniqueViolation(error)) throw error;
      return this.upsert(email, input, source);
    }
  }

  async isSuppressed(email: string): Promise<boolean> {
    const found = await this.prisma.emailSuppression.findUnique({
      where: { email: normalizeEmailAddress(email) },
      select: { id: true },
    });
    return found !== null;
  }

  private upsert(
    email: string,
    input: {
      reason: EmailSuppressionReason;
      notes?: string | null;
    },
    source: string,
  ) {
    return this.prisma.emailSuppression.upsert({
      where: { email },
      create: {
        email,
        reason: input.reason,
        source,
        notes: input.notes ?? null,
      },
      update: {
        reason: input.reason,
        source,
        notes: input.notes ?? null,
      },
    });
  }
}

function isUniqueViolation(error: unknown): boolean {
  return (error as { code?: unknown } | null)?.code === 'P2002';
}
