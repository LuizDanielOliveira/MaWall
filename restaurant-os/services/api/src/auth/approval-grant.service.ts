import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { PrismaService } from '../database/prisma.service';
import { UsersService } from '../users/users.service';
import type { JwtPayload } from './auth.types';
import {
  effectiveActorId,
  requireDirectAccountSession,
} from './effective-actor';
import { FinancialStepUpPolicy } from './financial-step-up-policy.service';
import { MfaService, codigoJaUsado } from './mfa.service';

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

/**
 * A TRAVA DAS APROVACOES (revisao do #527, 11/11/2026). O codigo errado digitado
 * na tela do caixa NAO toca a trava de LOGIN do gerente: antes, qualquer sessao
 * trancava o login do dono com dez codigos errados. Aqui a trava e so das
 * APROVACOES, contada pela trilha `auth.approval_failed`:
 * - 5 erros do MESMO caixa para o mesmo gerente em 15 min travam esse par;
 * - 10 erros para o mesmo gerente (de quem for) travam as aprovacoes dele.
 */
export const APPROVAL_FAIL_WINDOW_MS = 15 * 60_000;
export const APPROVAL_FAILS_PER_PAIR = 5;
export const APPROVAL_FAILS_PER_APPROVER = 10;
/**
 * O TETO DIARIO (revisao do #527, 11/11/2026): 20 erros nas ultimas 24 h por
 * gerente. So a PRESENCA do proprio gerente na conta dele zera a contagem:
 * login com codigo (`auth.login` com `mfa`) ou step-up proprio
 * (`auth.mfa_step_up`). A aprovacao CONCEDIDA na tela do caixa NAO zera - se
 * zerasse, o caixa errava 19, pedia um desconto legitimo e recomecava.
 */
export const APPROVAL_DAILY_WINDOW_MS = 24 * 60 * 60_000;
export const APPROVAL_FAILS_PER_DAY = 20;

/**
 * QUEM PODE PEDIR A APROVACAO, num lugar so (a decisao N2 do dono pode trocar
 * por "a permissao da tela de origem de cada acao"; os dois decoradores de
 * `auth.controller.ts` leem esta constante).
 */
export const APPROVAL_REQUESTER_PERMISSION = 'bill.discount.apply';

export type ApprovalLock = 'PAIR' | 'APPROVER' | 'DAILY';

function approvalRefusal(code: string, message: string) {
  return new ForbiddenException({ statusCode: 403, code, message });
}

function lockedRefusal(lock: {
  lock: ApprovalLock;
  retryAfterSeconds: number;
}) {
  return new HttpException(
    {
      statusCode: HttpStatus.TOO_MANY_REQUESTS,
      code: 'APPROVALS_TEMPORARILY_LOCKED',
      lock: lock.lock,
      message:
        lock.lock === 'DAILY'
          ? 'Aprovações deste gerente travadas por segurança. Ele destrava entrando na conta dele.'
          : 'Muitos códigos errados para este gerente. Espere um pouco antes de tentar de novo.',
      retryAfterSeconds: lock.retryAfterSeconds,
    },
    HttpStatus.TOO_MANY_REQUESTS,
  );
}

/**
 * Outra aprovacao deste gerente esta sendo conferida agora. O codigo digitado
 * NAO foi avaliado nem gasto: a tela reenvia o mesmo.
 */
function approvalInProgress() {
  return new ConflictException({
    statusCode: 409,
    code: 'APPROVAL_IN_PROGRESS',
    message: 'Outra aprovação deste gerente está em andamento. Tente de novo.',
    retryAfterSeconds: 1,
  });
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
    // A trilha de cada tentativa diz quem pediu, quem aprovaria, a acao e o
    // valor - no acerto e no erro.
    const trail = {
      action,
      amountCents: input.amountCents,
      approverUserId: approver.id,
      requestedByUserId,
      selfApproved: approver.id === requestedByUserId,
    };
    const audit = (tx: Prisma.TransactionClient, act: string, extra = {}) =>
      tx.auditLog.create({
        data: {
          tenantId: requester.tenantId,
          branchId,
          // Quem DIGITOU (o pedido saiu da sessao dele); o gerente e a
          // entidade. E por este par que a trava conta.
          userId: requestedByUserId,
          action: act,
          entity: 'User',
          entityId: approver.id,
          metadata: { ...trail, ...extra },
        },
      });

    /*
     * UMA APROVACAO POR GERENTE DE CADA VEZ (revisao do #527, N1 e T1).
     * Contar, verificar e gravar a falha acontecem sob a trava consultiva
     * `approval:<tenant>:<gerente>`, entao uma rajada paralela nunca ve a
     * contagem velha. A trava e TENTADA (`pg_try_advisory_xact_lock`), nunca
     * esperada: quem nao a pega sai NA HORA com 409 `APPROVAL_IN_PROGRESS`,
     * sem verificar codigo e sem contar falha. Esperar no Postgres prenderia
     * uma conexao do pool por pedido, e uma rajada contra UM gerente deixaria
     * a API inteira (todas as contas) sem conexao.
     * A transacao NUNCA desfaz a contagem: as recusas sao DEVOLVIDAS e o erro
     * sai depois do COMMIT, com a linha da trilha gravada.
     */
    const outcome = await this.prisma.$transaction(
      async (tx) => {
        // A mesma forma de `identity-action.service.ts` (o guarda de tenant
        // aceita o SELECT da trava, que nao le tabela de ninguem).
        const [held] = await tx.$queryRaw<Array<{ locked: boolean }>>(
          Prisma.sql`SELECT pg_try_advisory_xact_lock(hashtextextended(${`approval:${requester.tenantId}:${approver.id}`}, 0)) AS "locked"`,
        );
        if (!held?.locked) return { kind: 'busy' as const };
        const lock = await this.approvalsLock(
          tx,
          requester.tenantId,
          approver.id,
          requestedByUserId,
        );
        // Ja travado: recusa sem gravar nada (a trilha da trava nasce so na
        // TRANSICAO, abaixo - repetir contra a trava nao enche a trilha).
        if (lock) return { kind: 'locked' as const, lock };
        const verified = await this.mfa.verifyApproverCodeWithin(
          tx,
          { id: approver.id, tenantId: approver.tenantId, branchId },
          input.code,
        );
        if (verified.kind === 'invalid') {
          await audit(tx, 'auth.approval_failed');
          // A falha que COMPLETA um limite grava a trava uma vez (por
          // episodio e por tipo); as recusas seguintes nao gravam nada.
          const reached = await this.approvalsLock(
            tx,
            requester.tenantId,
            approver.id,
            requestedByUserId,
          );
          if (reached) {
            await audit(tx, 'auth.approvals_locked', { lock: reached.lock });
          }
          return { kind: 'invalid' as const, error: verified.error };
        }
        if (verified.kind === 'reused') {
          // Codigo VALIDO repetido: trilha propria, FORA das contagens.
          await audit(tx, 'auth.approval_code_reused');
          return { kind: 'reused' as const };
        }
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
            metadata: trail,
          },
        });
        return { kind: 'ok' as const };
      },
      { maxWait: 5_000, timeout: 10_000 },
    );

    if (outcome.kind === 'busy') throw approvalInProgress();
    if (outcome.kind === 'locked') throw lockedRefusal(outcome.lock);
    if (outcome.kind === 'invalid') throw outcome.error;
    if (outcome.kind === 'reused') throw codigoJaUsado();

    return {
      approvalToken: token,
      action,
      maxAmountCents: input.amountCents,
      expiresAt: expiresAt.toISOString(),
      approver: { id: approver.id, name: approver.name },
    };
  }

  /**
   * AS TRES TRAVAS, contadas pela trilha `auth.approval_failed` (a repeticao de
   * codigo ja usado e o acerto nao contam), DENTRO da transacao serializada:
   * - DAILY: 20 em 24 h, zerado so por presenca do gerente (login com codigo
   *   ou step-up proprio); aprovacao concedida nao zera;
   * - APPROVER: 10 em 15 min para o gerente, de quem for;
   * - PAIR: 5 em 15 min deste caixa para este gerente.
   * Devolve a trava (com `retryAfterSeconds`) ou nulo.
   */
  private async approvalsLock(
    tx: Prisma.TransactionClient,
    tenantId: string,
    approverId: string,
    requesterId: string,
  ): Promise<{ lock: ApprovalLock; retryAfterSeconds: number } | null> {
    const now = Date.now();
    const retryAfter = (oldest: Date, windowMs: number) =>
      Math.max(1, Math.ceil((oldest.getTime() + windowMs - now) / 1_000));

    // A ultima PRESENCA do gerente na conta dele: login com codigo ou step-up
    // proprio. A aprovacao concedida na tela do caixa nao conta.
    const presence = await tx.auditLog.findFirst({
      where: {
        tenantId,
        userId: approverId,
        OR: [
          { action: 'auth.mfa_step_up' },
          { action: 'auth.login', metadata: { path: ['mfa'], equals: true } },
        ],
      },
      orderBy: { createdAt: 'desc' },
      select: { createdAt: true },
    });
    const dailySince = Math.max(
      now - APPROVAL_DAILY_WINDOW_MS,
      presence?.createdAt.getTime() ?? 0,
    );
    const daily = await tx.auditLog.findMany({
      where: {
        tenantId,
        action: 'auth.approval_failed',
        entity: 'User',
        entityId: approverId,
        createdAt: { gt: new Date(dailySince) },
      },
      select: { createdAt: true },
      orderBy: { createdAt: 'desc' },
      take: APPROVAL_FAILS_PER_DAY,
    });
    if (daily.length >= APPROVAL_FAILS_PER_DAY) {
      return {
        lock: 'DAILY',
        retryAfterSeconds: retryAfter(
          daily[APPROVAL_FAILS_PER_DAY - 1].createdAt,
          APPROVAL_DAILY_WINDOW_MS,
        ),
      };
    }

    const recent = await tx.auditLog.findMany({
      where: {
        tenantId,
        action: 'auth.approval_failed',
        entity: 'User',
        entityId: approverId,
        createdAt: { gte: new Date(now - APPROVAL_FAIL_WINDOW_MS) },
      },
      select: { userId: true, createdAt: true },
      orderBy: { createdAt: 'desc' },
      take: APPROVAL_FAILS_PER_APPROVER,
    });
    if (recent.length >= APPROVAL_FAILS_PER_APPROVER) {
      return {
        lock: 'APPROVER',
        retryAfterSeconds: retryAfter(
          recent[APPROVAL_FAILS_PER_APPROVER - 1].createdAt,
          APPROVAL_FAIL_WINDOW_MS,
        ),
      };
    }
    // Com menos de 10 no total, `recent` tem TODAS as falhas da janela.
    const pair = recent.filter((row) => row.userId === requesterId);
    if (pair.length >= APPROVAL_FAILS_PER_PAIR) {
      return {
        lock: 'PAIR',
        retryAfterSeconds: retryAfter(
          pair[APPROVAL_FAILS_PER_PAIR - 1].createdAt,
          APPROVAL_FAIL_WINDOW_MS,
        ),
      };
    }
    return null;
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
      /*
       * A PROPRIA PERMISSAO PEDE O SEGUNDO FATOR RECENTE, nas tres acoes
       * (revisao do #527, N11). Na conta real todos operam com o login do
       * dono: so o codigo prova que e ele. Sem step-up recente:
       * 403 `MFA_STEP_UP_REQUIRED` (o mesmo corpo do desconto alto).
       */
      await this.financialStepUp.require(requester, input.action);
      const self = await tx.user.findFirst({
        where: {
          tenantId: requester.tenantId,
          id: effectiveActorId(requester),
        },
        select: { id: true, name: true },
      });
      if (self) {
        // Sem comprovante tambem fica na trilha (revisao do #527): quem
        // autorizou com a propria permissao, o que, quanto e onde.
        await tx.auditLog.create({
          data: {
            tenantId: requester.tenantId,
            branchId: requester.branchId ?? null,
            userId: self.id,
            action: 'auth.approval_self',
            entity: 'User',
            entityId: self.id,
            metadata: {
              action: input.action,
              amountCents: input.amountCents,
              ref: input.ref,
            },
          },
        });
        return self;
      }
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
