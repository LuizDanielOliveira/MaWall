import {
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { CashMovementType } from '@prisma/client';
import type { JwtPayload } from './auth.types';
import { requireDirectAccountSession } from './effective-actor';
import { MfaService } from './mfa.service';
import { hasRecentStepUpProof } from './step-up-proof';

export type FinancialRiskAction =
  | 'bill.discount.high'
  // Cortesia perdoa ate 100% da conta sem que nada entre no caixa. Cobrar o
  // MESMO limite do desconto alto e a unica leitura coerente: nao faz sentido
  // exigir segundo fator para abater R$ 50 e liberar o perdao de R$ 500.
  | 'bill.courtesy.high'
  | 'bill.payment.reverse'
  | 'payment.charge.refund'
  | 'cash.wallet.withdraw'
  | 'cash.movement.withdraw'
  | 'cash-register.reopen';

@Injectable()
export class FinancialStepUpPolicy {
  constructor(
    private readonly config: ConfigService,
    private readonly mfa: MfaService,
  ) {}

  isHighDiscount(discountCents: number): boolean {
    const threshold = this.config.get<number>(
      'FINANCIAL_STEP_UP_DISCOUNT_CENTS',
      5_000,
    );
    return Number.isInteger(discountCents) && discountCents >= threshold;
  }

  requiresCashMovement(type: CashMovementType): boolean {
    return type === 'OUT' || type === 'WITHDRAWAL';
  }

  async require(user: JwtPayload, action: FinancialRiskAction): Promise<void> {
    if (!user?.sub) throw new UnauthorizedException('Usuario nao autenticado.');
    requireDirectAccountSession(user);
    const ttl = this.config.get<number>('MFA_STEP_UP_TTL_SECONDS', 300);
    if (hasRecentStepUpProof(user, ttl)) return;

    if (!(await this.mfa.isEnabled(user.sub))) {
      throw new ForbiddenException({
        statusCode: 403,
        code: 'MFA_ENROLLMENT_REQUIRED',
        action,
        message: 'Esta acao financeira exige segundo fator cadastrado.',
      });
    }
    throw new ForbiddenException({
      statusCode: 403,
      code: 'MFA_STEP_UP_REQUIRED',
      action,
      message: 'Confirme o segundo fator para realizar esta acao financeira.',
    });
  }
}
