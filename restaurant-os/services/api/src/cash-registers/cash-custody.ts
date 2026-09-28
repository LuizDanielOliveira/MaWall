import { CashMovementType, Prisma } from '@prisma/client';
import type { DomainEventsService } from '../domain-events/domain-events.service';

/**
 * A CUSTODIA NA GAVETA — dinheiro que entrou e NAO e receita (Entregas V3 4.4,
 * D3).
 *
 * O caso que a cria: o motoboy recebeu R$ 70 em dinheiro na porta e o Pix
 * online do mesmo pedido liquidou depois. A conta ja estava paga; os R$ 70
 * existem, estao na mao dele e vao para a gaveta — mas nao sao venda. Ate o
 * financeiro decidir (estornar o Pix ou devolver o dinheiro ao cliente), eles
 * ficam em custodia: um `CashMovement` IN, que conta no esperado da gaveta
 * (`calculateSummary` soma entradas manuais) e NUNCA no faturamento, que le
 * `ExternalPaymentRecord`.
 *
 * O QUE ESTA FUNCAO NAO E. Nao e o movimento manual de `createMovement`
 * (`cash-registers.service.ts`): aquele trava o caixa FOR UPDATE, e aqui a
 * trava e do CHAMADOR. O recolhimento da corrida ja segura o caixa FOR SHARE
 * (`lockOpenCashRegisterForPayment`) — isso basta para o caixa continuar
 * aberto ate o COMMIT, porque fechar pede FOR UPDATE e espera. Subir de SHARE
 * para UPDATE no meio do recolhimento abriria um deadlock contra um segundo
 * recolhimento que segura SHARE e espera os insumos que o primeiro travou
 * (§1.6, §6: o caixa nunca sobe de SHARE para UPDATE).
 *
 * PRE-CONDICAO: `cashRegisterId` e o caixa ABERTO travado FOR SHARE pelo
 * chamador nesta mesma transacao. O evento de dominio e o MESMO do movimento
 * manual (`cash_register.movement_created`), com a origem na metadata: quem
 * projeta o caixa le um tipo de fato so. O payload leva ids, tipo, valor e o
 * motivo codificado — nunca texto livre.
 */

/** O motivo gravado no movimento. Codigo, nao frase: e a chave de relatorio. */
export const DELIVERY_CUSTODY_REASON =
  'DELIVERY_DOUBLE_PAYMENT_CUSTODY' as const;

export type CustodyInInput = {
  tenantId: string;
  branchId: string;
  cashRegisterId: string;
  amountCents: number;
  /** A ocorrencia `PAYMENT_CONFLICT` que explica a custodia (so o id). */
  incidentId: string;
  /** A entrega e o recibo do recolhimento, para a trilha (so ids). */
  deliveryId: string;
  collectionReceiptId: string | null;
  createdBy: string;
};

export async function recordCustodyInWithin(
  tx: Prisma.TransactionClient,
  domainEvents: Pick<DomainEventsService, 'appendWithin'>,
  input: CustodyInInput,
): Promise<{ id: string }> {
  if (!Number.isSafeInteger(input.amountCents) || input.amountCents <= 0) {
    // O plano so chama com sobra positiva; zero ou fracao aqui e defeito de
    // quem chamou, e um movimento de valor zero seria recusado pela CHECK.
    throw new TypeError('cash_custody_amount_invalid');
  }
  const created = await tx.cashMovement.create({
    data: {
      tenantId: input.tenantId,
      branchId: input.branchId,
      cashRegisterId: input.cashRegisterId,
      type: CashMovementType.IN,
      amountCents: input.amountCents,
      reason: DELIVERY_CUSTODY_REASON,
      // O id da ocorrencia e o elo que o financeiro segue. Nada de nome,
      // endereco ou texto do motoboy.
      note: input.incidentId,
      createdBy: input.createdBy,
    },
    select: { id: true },
  });
  await domainEvents.appendWithin(tx, {
    tenantId: input.tenantId,
    branchId: input.branchId,
    aggregateType: 'CashMovement',
    aggregateId: created.id,
    eventType: 'cash_register.movement_created',
    payload: {
      cashRegisterId: input.cashRegisterId,
      movementId: created.id,
      type: CashMovementType.IN,
      amountCents: input.amountCents,
      reason: DELIVERY_CUSTODY_REASON,
    },
    metadata: {
      source: 'recordCustodyInWithin',
      incidentId: input.incidentId,
      deliveryId: input.deliveryId,
      collectionReceiptId: input.collectionReceiptId,
    },
    createdBy: input.createdBy,
  });
  return created;
}
