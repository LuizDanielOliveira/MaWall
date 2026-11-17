import { AlertSeverity, AlertStatus, type Prisma } from '@prisma/client';
import {
  overdueOffsetMinutes,
  type ReadyOverdueAlert,
} from '../kitchen/ready-clock';

/**
 * PASSOU DO PRAZO SEM CONFIRMAR O PRONTO (pronto pelo tempo, 15/11/2026).
 *
 * O aviso da Central para o pedido cujo prazo da loja (`readyDeadlineAt`,
 * congelado na comanda) passou sem ninguem confirmar o pronto. Quem ABRE o
 * aviso e o vigia (`kitchen/ready-overdue-watch.service.ts`); quem o FECHA na
 * hora e o nucleo do pronto (`KitchenService.readyTicketsWithin`, o
 * `readyItem` e o confirmar da Tela de Tudo), na mesma transacao do toque.
 *
 * Funcoes PURAS: nada de Prisma em execucao, nada de relogio da maquina. Quem
 * chama passa o instante e os numeros da filial.
 *
 * A TRAVA QUE NAO SE NEGOCIA: o aviso so avisa. Nada aqui (nem no vigia) muda
 * o status do pedido, da comanda ou do item.
 */
export const ORDER_READY_OVERDUE = 'ORDER_READY_OVERDUE';

/** O aviso e um por pedido: `entity` e `entityId` = o id do pedido. */
export const READY_OVERDUE_ENTITY = 'Order';

export const READY_OVERDUE_TITLE = 'Passou do prazo sem confirmar o pronto';

/** Os estados em que o aviso ainda esta na Central. */
export const READY_OVERDUE_ACTIVE_STATUSES: readonly AlertStatus[] = [
  AlertStatus.OPEN,
  AlertStatus.ACKNOWLEDGED,
];

/** Por que o aviso fechou quando o pronto foi dado. */
export const READY_OVERDUE_RESOLVED_REASON = 'O pedido ficou pronto.';

/**
 * O que o nucleo grava ao fechar o aviso. `autoResolved` de proposito: quem
 * fechou foi a condicao (o pedido ficou pronto), nao uma pessoa tocando no
 * aviso. Por isso tambem nao ha `resolvedBy`.
 */
export function readyOverdueResolvedData(
  now: Date,
): Prisma.OperationalAlertUpdateManyMutationInput {
  return {
    status: AlertStatus.RESOLVED,
    resolvedAt: now,
    autoResolved: true,
    resolvedReason: READY_OVERDUE_RESOLVED_REASON,
  };
}

const MINUTE_MS = 60_000;

/**
 * Quando o aviso nasce: o prazo mais a folga escolhida em Configuracoes
 * ("No fim do prazo", "5 min depois", "10 min depois"). `null` = "Nao avisar".
 */
export function readyOverdueOpensAt(
  deadlineAt: Date,
  alert: ReadyOverdueAlert,
): Date | null {
  const offset = overdueOffsetMinutes(alert);
  if (offset === null) return null;
  return new Date(deadlineAt.getTime() + offset * MINUTE_MS);
}

/**
 * A gravidade do aviso agora. `null` = ainda nao e hora de avisar (ou a
 * filial escolheu "Nao avisar"). Nasce WARNING e sobe a CRITICAL depois do
 * mesmo intervalo que separa "Pedido atrasado apos" de "prioridade critica"
 * (20 e 35 de fabrica: 15 min). Intervalo negativo conta como zero.
 */
export function readyOverdueSeverity(input: {
  deadlineAt: Date;
  alert: ReadyOverdueAlert;
  lateAfterMinutes: number;
  criticalAfterMinutes: number;
  now: Date;
}): AlertSeverity | null {
  const opensAt = readyOverdueOpensAt(input.deadlineAt, input.alert);
  if (!opensAt || input.now.getTime() < opensAt.getTime()) return null;
  const escalationMinutes = Math.max(
    0,
    input.criticalAfterMinutes - input.lateAfterMinutes,
  );
  return input.now.getTime() >=
    opensAt.getTime() + escalationMinutes * MINUTE_MS
    ? AlertSeverity.CRITICAL
    : AlertSeverity.WARNING;
}

/**
 * Ate onde a Tela de Tudo enxerga: ela pede os pedidos das ultimas 24 h pela
 * data de criacao. Pedido mais antigo nao aparece la, entao o aviso aponta
 * para a cozinha.
 */
export const READY_OVERDUE_TUDO_WINDOW_MS = 24 * 60 * MINUTE_MS;

export type ReadyOverdueTarget =
  | { section: 'tudo'; entity: 'order'; entityId: string; label: string }
  | {
      section: 'kitchen' | 'bar';
      entity: 'KitchenTicket';
      /** Nulo no aviso gravado antes de o vigia anotar a comanda. */
      entityId: string | null;
      label: string;
    };

/**
 * A comanda viva que governa o prazo, como o vigia a anotou no aviso
 * (`metadata.kitchenTicketId` e `metadata.stationType`).
 */
export type ReadyOverdueTicket = { id: string; stationType: string | null };

/**
 * Para onde o aviso leva quem toca nele na Central.
 *
 * Fora da Tela de Tudo o alvo e a COMANDA, como nos outros avisos da cozinha
 * (`entity 'KitchenTicket'`): o KDS foca pelo id da comanda
 * (`data-kds-ticket-id`), e o id do pedido nao focava nada (R2-3). Comanda do
 * bar vai ao bar, que e onde ela aparece. Sem a comanda anotada, abre a cozinha
 * sem foco: melhor que selecionar um id que o KDS nao tem.
 */
export function readyOverdueTarget(input: {
  orderId: string;
  orderCreatedAt: Date;
  now: Date;
  ticket?: ReadyOverdueTicket | null;
}): ReadyOverdueTarget {
  const insideTudo =
    input.orderCreatedAt.getTime() >=
    input.now.getTime() - READY_OVERDUE_TUDO_WINDOW_MS;
  if (insideTudo) {
    return {
      section: 'tudo',
      entity: 'order',
      entityId: input.orderId,
      label: 'Confirmar o pronto na Tela de Tudo',
    };
  }
  if (input.ticket?.stationType === 'BAR') {
    return {
      section: 'bar',
      entity: 'KitchenTicket',
      entityId: input.ticket.id,
      label: 'Confirmar o pronto no bar',
    };
  }
  return {
    section: 'kitchen',
    entity: 'KitchenTicket',
    entityId: input.ticket?.id ?? null,
    label: 'Confirmar o pronto na cozinha',
  };
}

const ORIGIN_LABELS: Readonly<Record<string, string>> = {
  IFOOD: 'iFood',
  NINETYNINE_FOOD: '99Food',
  PUBLIC_LINK: 'Loja online',
};

const CHANNEL_LABELS: Readonly<Record<string, string>> = {
  TAKEAWAY: 'Retirada',
  DELIVERY: 'Entrega',
  COUNTER: 'Balcão',
};

/**
 * A mensagem do aviso, ESTAVEL entre dois tiques do vigia (o mesmo pedido da
 * sempre o mesmo texto, para a Central nao reabrir o push a cada 30 s): o
 * nome, a origem (iFood, 99Food, Loja online ou Painel) com a forma
 * (Retirada, Entrega ou Balcao) e "prazo era HH:MM", separados por ponto
 * medio. `deadlineClock` ja vem formatado no fuso da filial por quem chama.
 */
export function readyOverdueMessage(input: {
  name: string | null | undefined;
  origin: string | null | undefined;
  channel: string | null | undefined;
  deadlineClock: string;
}): string {
  const name = input.name?.trim() || 'Pedido';
  const origin = ORIGIN_LABELS[input.origin ?? ''] ?? 'Painel';
  const channel = CHANNEL_LABELS[input.channel ?? ''];
  const where = channel ? `${origin} ${channel}` : origin;
  return `${name} · ${where} · prazo era ${input.deadlineClock}`;
}
