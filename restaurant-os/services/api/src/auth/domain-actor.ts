import { BadRequestException } from '@nestjs/common';
import type { JwtPayload } from './auth.types';

/**
 * QUEM PRATICOU UM FATO DE DOMINIO — e nada alem disso (V3, 27/09/2026).
 *
 * O "Entreguei" do motoboy passou a concluir pedido, itens e comanda e a baixar
 * o estoque `ON_ITEM_DELIVERED` na MESMA transacao do fato. As regras de
 * estoque ja existiam, mas pediam um `JwtPayload` inteiro — e o motoboy nao
 * tem conta no sistema. O atalho obvio seria fabricar um token de operador
 * para ele; o roteiro V3 proibe isso por escrito, e com razao: um JWT carrega
 * permissao, e-mail, fator e sessao, e qualquer caminho que o aceitasse
 * passaria a aceitar tambem o motoboy.
 *
 * Este tipo e o contrario: so a identidade que a trilha precisa (`sub`) e o
 * escopo que toda consulta exige (`tenantId`/`branchId` sempre presentes). O
 * `StockService` foi estreitado para `Pick<JwtPayload, 'sub'|'tenantId'|
 * 'branchId'>` apenas nas rotinas de baixa, entao o compilador continua
 * barrando este ator em qualquer caminho que exija o token inteiro — fechar
 * conta (`closeBillWithin`), por exemplo.
 *
 * `sub` e prefixado por tipo (`courier:<id>`, `system:<job>`), para que a
 * trilha (`StockMovement.createdBy`, `EventStoreEntry.createdBy`,
 * `AuditLog.userId`, todos `String?` sem chave estrangeira) diga QUEM fez sem
 * confundir o id de um entregador com o de um usuario.
 */
export type DomainActorKind = 'USER' | 'COURIER' | 'SYSTEM';

export type DomainActor = Readonly<{
  kind: DomainActorKind;
  sub: string;
  tenantId: string;
  branchId: string;
}>;

const SYSTEM_JOB_NAME = /^[a-z][a-z0-9-]{2,63}$/;

/** O motoboy da corrida resolvida pelo `CourierLinkGuard`. */
export function courierDomainActor(run: {
  tenantId: string;
  branchId: string;
  courierId: string;
}): DomainActor {
  return Object.freeze({
    kind: 'COURIER' as const,
    sub: `courier:${requireText(run.courierId, 'courierId')}`,
    tenantId: requireText(run.tenantId, 'tenantId'),
    branchId: requireText(run.branchId, 'branchId'),
  });
}

/**
 * O operador autenticado. Sem filial ativa nao ha escopo para baixar estoque,
 * e a recusa e a mesma de `runCriticalBranchCommand` (`ACTIVE_BRANCH_REQUIRED`).
 */
export function userDomainActor(
  user: Pick<JwtPayload, 'sub' | 'tenantId' | 'branchId'>,
): DomainActor {
  if (!user.branchId) {
    throw new BadRequestException({
      code: 'ACTIVE_BRANCH_REQUIRED',
      message: 'Usuario sem filial ativa.',
    });
  }
  return Object.freeze({
    kind: 'USER' as const,
    sub: requireText(user.sub, 'sub'),
    tenantId: requireText(user.tenantId, 'tenantId'),
    branchId: user.branchId,
  });
}

/** Um processo sem humano (reparo de legado, varredura), sempre nomeado. */
export function systemDomainActor(
  tenantId: string,
  branchId: string,
  name: string,
): DomainActor {
  if (!SYSTEM_JOB_NAME.test(name)) {
    throw new TypeError(
      'Nome de processo do ator de sistema deve ser minusculo, estavel e ter 3 a 64 caracteres.',
    );
  }
  return Object.freeze({
    kind: 'SYSTEM' as const,
    sub: `system:${name}`,
    tenantId: requireText(tenantId, 'tenantId'),
    branchId: requireText(branchId, 'branchId'),
  });
}

function requireText(value: string, field: string): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new TypeError(`Ator de dominio sem ${field}.`);
  }
  return value;
}
