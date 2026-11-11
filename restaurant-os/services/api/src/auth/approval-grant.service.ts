import {
  BadRequestException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { PrismaService } from '../database/prisma.service';
import { UsersService } from '../users/users.service';
import type { JwtPayload } from './auth.types';
import {
  effectiveActorId,
  requireDirectAccountSession,
} from './effective-actor';
import { FinancialStepUpPolicy } from './financial-step-up-policy.service';
import { MfaService } from './mfa.service';

/**
 * APROVACAO DO GERENTE NA TELA DO CAIXA (10/11/2026).
 *
 * Regra do dono: o caixa da desconto ate R$ 49,99; dali para cima o gerente
 * aprova NA TELA DO CAIXA, com o codigo do app autenticador dele. O mesmo vale
 * para trocar a taxa de entrega e mudar o servico da mesa para outro %.
 *
 * O codigo vira um COMPROVANTE de uso unico: 300 s, uma acao, um valor, uma
 * filial e uma pessoa (quem pediu). So o hash fica no banco; o comprovante cru
 * vive na resposta e no corpo do pedido que o usa. A acao e a permissao que o
 * aprovador precisa ter tem o mesmo nome.
 */
export const APPROVAL_ACTIONS = [
  'bill.discount.high',
  'order.delivery_fee.override',
  'bill.service.adjust',
] as const;
export type ApprovalAction = (typeof APPROVAL_ACTIONS)[number];

export const APPROVAL_TTL_SECONDS = 300;
/** Teto do valor aprovavel: o mesmo de qualquer entrada de dinheiro. */
const MAX_APPROVAL_CENTS = 10_000_000;
const MAX_SERVICE_PERCENT = 20;

export type Approver = { id: string; name: string };

function approvalRefusal(code: string, message: string) {
  return new ForbiddenException({ statusCode: 403, code, message });
}

function hashToken(token: string) {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

/** Desconto: o aprovado e TETO. Taxa e servico: o aprovado e o valor exato. */
export function approvalCovers(
  action: ApprovalAction,
  approvedCents: number,
  usedCents: number,
) {
  return action === 'bill.discount.high'
    ? usedCents <= approvedCents
    : usedCents === approvedCents;
}

@Injectable()
export class ApprovalGrantService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly users: UsersService,
    private readonly mfa: MfaService,
    private readonly financialStepUp: FinancialStepUpPolicy,
  ) {}

  async approve(
    requester: JwtPayload,
    input: {
      approverUserId: string;
      code: string;
      action: string;
      amountCents: number;
    },
  ) {
    requireDirectAccountSession(requester);
    const branchId = requester.branchId;
    if (!branchId) {
      throw new BadRequestException({
        statusCode: 400,
        code: 'ACTIVE_BRANCH_REQUIRED',
        message: 'Usuário sem filial ativa.',
      });
    }
    const action = input.action as ApprovalAction;
    if (!APPROVAL_ACTIONS.includes(action)) {
      throw new BadRequestException({
        statusCode: 400,
        code: 'APPROVAL_ACTION_UNKNOWN',
        message: 'Ação de aprovação desconhecida.',
      });
    }
    const ceiling =
      action === 'bill.service.adjust'
        ? MAX_SERVICE_PERCENT
        : MAX_APPROVAL_CENTS;
    if (
      !Number.isInteger(input.amountCents) ||
      input.amountCents < 0 ||
      input.amountCents > ceiling
    ) {
      throw new BadRequestException({
        statusCode: 400,
        code: 'APPROVAL_AMOUNT_INVALID',
        message: 'Valor da aprovação inválido.',
      });
    }

    const approver = await this.users.findAuthUserById(input.approverUserId);
    // Mesma conta E mesma filial: o gerente de outra loja nao aprova aqui.
    if (
      !approver ||
      approver.tenantId !== requester.tenantId ||
      approver.branchId !== branchId
    ) {
      throw approvalRefusal(
        'APPROVER_NOT_FOUND',
        'Gerente não encontrado nesta loja.',
      );
    }
    if (!approver.permissions.includes(action)) {
      throw approvalRefusal(
        'APPROVER_LACKS_PERMISSION',
        'Esta pessoa não pode aprovar este ajuste.',
      );
    }
    if (!(await this.mfa.isEnabled(approver.id))) {
      throw approvalRefusal(
        'APPROVER_MFA_REQUIRED',
        'O gerente precisa cadastrar o app de código antes de aprovar.',
      );
    }

    const token = randomBytes(32).toString('base64url');
    const grantId = randomUUID();
    const expiresAt = new Date(Date.now() + APPROVAL_TTL_SECONDS * 1_000);
    const requestedByUserId = effectiveActorId(requester);
    await this.mfa.verifyApproverCode(
      { id: approver.id, tenantId: approver.tenantId, branchId },
      input.code,
      async (tx) => {
        await tx.approvalGrant.create({
          data: {
            id: grantId,
            tenantId: requester.tenantId,
            branchId,
            action,
            maxAmountCents: input.amountCents,
            tokenHash: hashToken(token),
            approverUserId: approver.id,
            approverName: approver.name,
            requestedByUserId,
            expiresAt,
          },
        });
        await tx.auditLog.create({
          data: {
            tenantId: requester.tenantId,
            branchId,
            userId: approver.id,
            action: 'auth.approval_granted',
            entity: 'ApprovalGrant',
            entityId: grantId,
            metadata: {
              action,
              amountCents: input.amountCents,
              requestedByUserId,
            },
          },
        });
      },
    );

    return {
      approvalToken: token,
      action,
      maxAmountCents: input.amountCents,
      expiresAt: expiresAt.toISOString(),
      approver: { id: approver.id, name: approver.name },
    };
  }

  /**
   * QUEM PODE APROVAR AQUI, para o caixa escolher antes do codigo: ativos, da
   * mesma conta e da mesma filial, com a permissao da acao (pela mesma leitura
   * de autoridade do login, que ja aplica a fronteira financeira do garcom) e
   * com o app de codigo cadastrado. So id, nome e o cargo.
   */
  async listApprovers(requester: JwtPayload, action: string) {
    const branchId = requester.branchId;
    if (!branchId) {
      throw new BadRequestException({
        statusCode: 400,
        code: 'ACTIVE_BRANCH_REQUIRED',
        message: 'Usuário sem filial ativa.',
      });
    }
    if (!APPROVAL_ACTIONS.includes(action as ApprovalAction)) {
      throw new BadRequestException({
        statusCode: 400,
        code: 'APPROVAL_ACTION_UNKNOWN',
        message: 'Ação de aprovação desconhecida.',
      });
    }
    const candidates = await this.prisma.user.findMany({
      where: {
        tenantId: requester.tenantId,
        branchId,
        status: 'ACTIVE',
        mfaCredential: { isNot: null },
        roles: {
          some: {
            role: {
              permissions: { some: { permission: { key: action } } },
            },
          },
        },
      },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      take: 20,
      select: {
        id: true,
        name: true,
        roles: { select: { role: { select: { name: true } } }, take: 1 },
      },
    });
    const confirmed = await Promise.all(
      candidates.map(async (candidate) => {
        const auth = await this.users.findAuthUserById(candidate.id);
        return auth &&
          auth.tenantId === requester.tenantId &&
          auth.branchId === branchId &&
          auth.permissions.includes(action)
          ? {
              id: candidate.id,
              name: candidate.name,
              role: candidate.roles[0]?.role.name ?? null,
            }
          : null;
      }),
    );
    return confirmed.filter(
      (row): row is NonNullable<(typeof confirmed)[number]> => row !== null,
    );
  }

  /**
   * Gasta o comprovante DENTRO da transacao de quem o usa: se o pedido nao
   * nascer, o comprovante volta a valer (rollback), e dois pedidos com o mesmo
   * comprovante nunca passam os dois (`updateMany` com `consumedAt: null`).
   */
  async consumeWithin(
    tx: Prisma.TransactionClient,
    requester: JwtPayload,
    input: {
      token: string;
      action: ApprovalAction;
      amountCents: number;
      ref: string;
    },
  ): Promise<Approver> {
    const branchId = requester.branchId;
    const invalid = () =>
      approvalRefusal(
        'APPROVAL_INVALID',
        'A aprovação do gerente venceu ou não vale para este valor. Peça de novo.',
      );
    if (!branchId || typeof input.token !== 'string' || !input.token) {
      throw invalid();
    }
    const now = new Date();
    const grant = await tx.approvalGrant.findFirst({
      where: {
        tenantId: requester.tenantId,
        branchId,
        tokenHash: hashToken(input.token),
      },
      select: {
        id: true,
        action: true,
        maxAmountCents: true,
        approverUserId: true,
        approverName: true,
        requestedByUserId: true,
        expiresAt: true,
        consumedAt: true,
      },
    });
    if (
      !grant ||
      grant.consumedAt ||
      grant.expiresAt.getTime() <= now.getTime() ||
      grant.action !== input.action ||
      grant.requestedByUserId !== effectiveActorId(requester) ||
      !approvalCovers(input.action, grant.maxAmountCents, input.amountCents)
    ) {
      throw invalid();
    }
    const consumed = await tx.approvalGrant.updateMany({
      where: {
        id: grant.id,
        tenantId: requester.tenantId,
        branchId,
        consumedAt: null,
      },
      data: { consumedAt: now, consumedRef: input.ref },
    });
    if (consumed.count !== 1) throw invalid();
    await tx.auditLog.create({
      data: {
        tenantId: requester.tenantId,
        branchId,
        userId: effectiveActorId(requester),
        action: 'auth.approval_used',
        entity: 'ApprovalGrant',
        entityId: grant.id,
        metadata: {
          action: input.action,
          amountCents: input.amountCents,
          approverUserId: grant.approverUserId,
          ref: input.ref,
        },
      },
    });
    return { id: grant.approverUserId, name: grant.approverName };
  }

  /**
   * QUEM AUTORIZA ESTE AJUSTE: o comprovante, quando veio; senao quem esta no
   * teclado, se tem a permissao (o desconto alto ainda pede o step-up recente
   * dele, como o `PATCH /bills/:id/discount` sempre pediu). Sem nenhum dos
   * dois, `APPROVAL_REQUIRED`.
   */
  async authorizeWithin(
    tx: Prisma.TransactionClient,
    requester: JwtPayload,
    permissions: readonly string[],
    input: {
      action: ApprovalAction;
      amountCents: number;
      token?: string | null;
      ref: string;
      /** A recusa quando nao ha autoridade (o desconto diz o porque). */
      refusal?: () => Error;
    },
  ): Promise<Approver> {
    if (input.token) {
      return this.consumeWithin(tx, requester, {
        token: input.token,
        action: input.action,
        amountCents: input.amountCents,
        ref: input.ref,
      });
    }
    if (permissions.includes(input.action)) {
      if (input.action === 'bill.discount.high') {
        await this.financialStepUp.require(requester, 'bill.discount.high');
      }
      const self = await tx.user.findFirst({
        where: {
          tenantId: requester.tenantId,
          id: effectiveActorId(requester),
        },
        select: { id: true, name: true },
      });
      if (self) return self;
    }
    throw (
      input.refusal?.() ??
      approvalRefusal(
        'APPROVAL_REQUIRED',
        'Este ajuste precisa da aprovação do gerente.',
      )
    );
  }
}
