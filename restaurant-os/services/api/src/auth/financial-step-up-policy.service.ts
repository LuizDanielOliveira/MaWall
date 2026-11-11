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
  | 'cash-register.reopen'
  /*
   * TROCAR A CONTA QUE RECEBE E A OPERACAO MAIS SENSIVEL DO SISTEMA.
   *
   * As outras acoes desta lista movem uma conta, um caixa, uma cobranca. Esta
   * move TODAS as vendas futuras da filial, e nao produz nenhum lancamento para
   * alguem estranhar: a partir do vinculo, todo QR emitido credita a conta nova
   * e a operacao segue exatamente igual. Uma sessao sequestrada por dez minutos
   * bastaria — e o dono descobriria no extrato, semanas depois.
   *
   * Ela cabe aqui e nao numa permissao propria porque o segundo fator e a
   * defesa certa: quem opera a filial legitimamente ja tem `settings.manage`, e
   * o que se quer provar nao e o papel, e sim que quem esta no teclado agora e a
   * pessoa.
   */
  | 'payment.account.link'
  /*
   * OS AJUSTES DO GERENTE (11/11/2026). Na conta real a equipe inteira opera
   * com o login do dono: ter a permissao nao prova que e ele no teclado. Trocar
   * a taxa de entrega e mudar o servico para outro % pela propria permissao
   * pedem o mesmo step-up recente do desconto alto.
   */
  | 'order.delivery_fee.override'
  | 'bill.service.adjust';

@Injectable()
export class FinancialStepUpPolicy {
  constructor(
    private readonly config: ConfigService,
    private readonly mfa: MfaService,
  ) {}

  /** A partir deste valor o desconto e do gerente (anunciado ao painel). */
  discountApprovalThresholdCents(): number {
    return this.config.get<number>('FINANCIAL_STEP_UP_DISCOUNT_CENTS', 5_000);
  }

  isHighDiscount(discountCents: number): boolean {
    const threshold = this.discountApprovalThresholdCents();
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
