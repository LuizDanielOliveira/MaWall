/**
 * O PROTOCOLO DA MAQUININHA: QUEM LE A COBRANCA e QUAL PAREDE ELA ATRAVESSA.
 *
 * Duas pecas, as duas decididas pelo protocolo e nada mais:
 *
 *  1. A PORTA DE LEITURA DA CONVERGENCIA (`TerminalProtocolReader`, secao 5.5
 *     da v2). A convergencia unica (`CardTerminalOrdersService.converge`) nao
 *     fala com o Mercado Pago: ela pede o retrato ao leitor do protocolo da
 *     linha (`terminalProtocol`) e aplica a maquina pura sobre ele. Hoje ha um
 *     leitor, `orders` (`GET /v1/orders/{id}`); o SmartApp entra como o
 *     segundo, `sdk`, devolvendo o MESMO retrato normalizado, sem tocar na
 *     convergencia, nos CAS nem na maquina.
 *
 *  2. A PAREDE DA ROTA (`lerProtocoloDoAlvo` + `exigirTrilhoDoProtocolo`),
 *     lida no banco e sem rede, pela `PaymentTerminal.apiVersion` do aparelho
 *     alvo.
 *
 * Duas portas convivem no mesmo botao "Cobrar na maquininha": o legado
 * (`payment-intents`, `PaymentTerminal.apiVersion = 'LEGACY'`) e a API de
 * Orders (`'ORDERS'`, Point Smart/Pro). O SmartApp (`'SMARTAPP'`, fase 2) e a
 * terceira palavra, ja reservada no banco e sem porta nenhuma aqui: ninguem
 * manda POST de order para um aparelho que cobra pelo proprio app.
 *
 * Cada protocolo tem a SUA parede (secao 6.13): `LEGACY` exige
 * `TERMINAL_PAYMENTS`, que continua trancada; `ORDERS` exige `TERMINAL_ORDERS`
 * (e, em producao, o grant da filial, PK-20). Ler o protocolo e por isso a
 * primeira coisa da precondicao da rota: com a parede errada, ligar a chave
 * nova destrancaria o legado, ou a chave velha (sempre falsa) barraria toda
 * cobranca Orders.
 *
 * Este arquivo tambem le a PRONTIDAO de cada aparelho (`readiness`), porque e a
 * mesma leitura: a linha do `PaymentTerminal` e a cobranca viva nele.
 *
 * Comentario sem acento de proposito (catraca de i18n).
 */

import { ConflictException, NotFoundException } from '@nestjs/common';
import { PaymentChargeRail, type Prisma } from '@prisma/client';
import type { PaymentCharge } from '@prisma/client';
import type { ReleaseCapabilities } from '../config/release-capabilities';
import type {
  PointOrderSnapshot,
  PointOrdersProvider,
  PointOrdersRegistry,
} from './point-orders.port';
import { PointTerminalUnavailableError } from './point-terminal.port';
import type { TerminalReadiness } from './terminal-device-resolution';

// ---------------------------------------------------------------------------
// 1. A porta de leitura da convergencia.
// ---------------------------------------------------------------------------

/** Os valores de `PaymentCharge.terminalProtocol` (CHECK do PK-04). */
export type TerminalProtocol = 'orders' | 'sdk';

/** O que um leitor precisa da linha: escopo, de quem e o dinheiro e o id do provedor. */
export type TerminalReadableCharge = Pick<
  PaymentCharge,
  'id' | 'tenantId' | 'branchId' | 'accountRef' | 'environment'
> & { terminalIntentId: string };

/**
 * O QUE O LEITOR DEVOLVE. Nunca lanca: quem decide o que a tela ve e a
 * convergencia, e para isso ela precisa saber POR QUE nao houve retrato.
 *
 *  - `SNAPSHOT`: o retrato normalizado, o que a maquina pura le;
 *  - `ACCOUNT_CHANGED`: a conta da filial nao e mais a que recebeu a cobranca
 *    (S62). Nao ha consulta honesta: a credencial nova nao enxerga a order;
 *  - `UNAVAILABLE`: sem credencial (`REVOKED`) ou sem provedor (`NOT_READY`);
 *  - `FAILED`: o provedor nao respondeu (S33); a linha segue como esta.
 */
export type TerminalProtocolReading =
  | { kind: 'SNAPSHOT'; snapshot: PointOrderSnapshot }
  | { kind: 'ACCOUNT_CHANGED' }
  | { kind: 'UNAVAILABLE'; reason: 'REVOKED' | 'NOT_READY' }
  | { kind: 'FAILED'; error: unknown };

/** A porta. Um leitor por protocolo; a convergencia escolhe pela linha. */
export interface TerminalProtocolReader {
  readonly protocol: TerminalProtocol;
  read(charge: TerminalReadableCharge): Promise<TerminalProtocolReading>;
}

/** O provedor Orders da filial, conferido contra a conta e o ambiente da linha. */
export type ProvedorDaLinha =
  | { ok: true; cliente: PointOrdersProvider }
  | { ok: false; motivo: 'REVOKED' | 'NOT_READY' | 'ACCOUNT_CHANGED' };

/**
 * A CREDENCIAL QUE PODE FALAR DESTA LINHA. Tres desfechos que a tela trata de
 * jeitos diferentes, e confundir os dois primeiros foi o defeito do S62:
 *  - a registry nao abre (`PointTerminalUnavailableError`): credencial
 *    revogada, o gerente reconecta e a MESMA linha volta a convergir;
 *  - a registry abre OUTRA conta (ou outro ambiente): o vinculo foi refeito.
 *    Reconectar nao traz a conta antiga de volta, e a linha precisa de saida;
 *  - qualquer outra falha: provedor fora, tenta de novo.
 */
export async function provedorDaLinha(
  registry: PointOrdersRegistry | undefined,
  linha: Pick<
    PaymentCharge,
    'tenantId' | 'branchId' | 'accountRef' | 'environment'
  >,
): Promise<ProvedorDaLinha> {
  if (!registry) return { ok: false, motivo: 'NOT_READY' };
  let cliente: PointOrdersProvider;
  try {
    cliente = await registry.for({
      tenantId: linha.tenantId,
      branchId: linha.branchId,
    });
  } catch (error) {
    if (error instanceof PointTerminalUnavailableError) {
      return { ok: false, motivo: 'REVOKED' };
    }
    return { ok: false, motivo: 'NOT_READY' };
  }
  // A linha diz de quem e o dinheiro, e ela nao vai para outra conta (nem
  // outro ambiente).
  if (
    cliente.accountRef !== linha.accountRef ||
    cliente.environment !== linha.environment
  ) {
    return { ok: false, motivo: 'ACCOUNT_CHANGED' };
  }
  return { ok: true, cliente };
}

/** O leitor `orders`: `GET /v1/orders/{id}` com a credencial da conta da linha. */
export class OrdersProtocolReader implements TerminalProtocolReader {
  readonly protocol = 'orders' as const;

  constructor(private readonly registry: PointOrdersRegistry | undefined) {}

  async read(charge: TerminalReadableCharge): Promise<TerminalProtocolReading> {
    const provedor = await provedorDaLinha(this.registry, charge);
    if (!provedor.ok) {
      return provedor.motivo === 'ACCOUNT_CHANGED'
        ? { kind: 'ACCOUNT_CHANGED' }
        : { kind: 'UNAVAILABLE', reason: provedor.motivo };
    }
    try {
      return {
        kind: 'SNAPSHOT',
        snapshot: await provedor.cliente.getOrder(charge.terminalIntentId),
      };
    } catch (error) {
      return { kind: 'FAILED', error };
    }
  }
}

// ---------------------------------------------------------------------------
// 2. A parede da rota (`PaymentTerminal.apiVersion`).
// ---------------------------------------------------------------------------

export type TerminalApiVersion = 'LEGACY' | 'ORDERS' | 'SMARTAPP';

/** O que a precondicao precisa saber do aparelho alvo. */
export type TerminalProtocolTarget = {
  apiVersion: TerminalApiVersion;
  /** O aparelho escolhido explicitamente, quando houve escolha. */
  terminalPublicId: string | null;
};

type LeitorDePrisma = Pick<Prisma.TransactionClient, 'paymentTerminal'>;

export function apiVersionOf(
  valor: string | null | undefined,
): TerminalApiVersion {
  if (valor === 'ORDERS' || valor === 'SMARTAPP') return valor;
  // Toda linha pareada antes da coluna existir e LEGACY, e valor fora do
  // vocabulario (o CHECK do banco ja recusa) nunca vira protocolo novo.
  return 'LEGACY';
}

/**
 * QUAL PORTA ESTA COBRANCA USA, antes do journal.
 *
 *  - com `terminalPublicId`: o protocolo DELE (aparelho de outra filial e 404,
 *    sem dizer que existe);
 *  - sem escolha: `ORDERS` quando a filial tem alguma Smart/Pro PAREADA pelo
 *    trilho novo, em servico ou nao; senao o legado, como sempre foi.
 *
 * "Pareada", e nao "em servico", e o que decide (v1 secao 6.13: o protocolo e
 * o do aparelho que a escolha resolveria, e a escolha so resolve entre as
 * Orders). Contar so as em servico mandava a cobranca seguinte a um S14 (a
 * Smart saiu de servico por OTHER_OWNER) ou a um "Tirar de servico" para a
 * parede do LEGADO: 409 sem `code` com a chave velha desligada, ou, com ela
 * ligada e um aparelho LEGACY na filial, a cobranca indo em silencio para o
 * trilho velho. A prontidao (reinicio pendente, fora do PDV, fora de servico)
 * e da regra de escolha, que recusa com 503 `TERMINAL_NOT_READY` e o motivo
 * (S12), dentro da parede certa.
 */
export async function lerProtocoloDoAlvo(
  prisma: LeitorDePrisma,
  scope: { tenantId: string; branchId: string },
  escolha: { terminalPublicId?: string | null },
): Promise<TerminalProtocolTarget> {
  if (escolha.terminalPublicId) {
    const aparelho = await prisma.paymentTerminal.findFirst({
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        publicId: escolha.terminalPublicId,
      },
      select: { apiVersion: true, publicId: true },
    });
    if (!aparelho) {
      throw new NotFoundException({
        code: 'TERMINAL_NOT_FOUND',
        message: 'Maquininha nao encontrada nesta filial.',
      });
    }
    return {
      apiVersion: apiVersionOf(aparelho.apiVersion),
      terminalPublicId: aparelho.publicId,
    };
  }
  const pareadas = await prisma.paymentTerminal.count({
    where: {
      tenantId: scope.tenantId,
      branchId: scope.branchId,
      apiVersion: 'ORDERS',
    },
  });
  return {
    apiVersion: pareadas > 0 ? 'ORDERS' : 'LEGACY',
    terminalPublicId: null,
  };
}

/**
 * A PAREDE DO PROTOCOLO. Lanca antes do journal; um recibo ja concluido nunca
 * passa por aqui (o kernel pula a precondicao no replay), entao desligar a
 * chave no meio do turno nao deixa cobranca criada sem convergir.
 *
 * A mensagem do legado e a de sempre, palavra por palavra: e ela que o
 * `terminal-charge-lifecycle` prova em producao com a chave nos dois valores.
 */
export function exigirTrilhoDoProtocolo(
  release: Pick<ReleaseCapabilities, 'TERMINAL_PAYMENTS' | 'TERMINAL_ORDERS'>,
  alvo: TerminalProtocolTarget,
): void {
  switch (alvo.apiVersion) {
    case 'LEGACY':
      if (!release.TERMINAL_PAYMENTS) {
        throw new ConflictException(
          'Cartao na maquininha indisponivel neste momento',
        );
      }
      return;
    case 'ORDERS':
      if (!release.TERMINAL_ORDERS) {
        throw new ConflictException({
          code: 'TERMINAL_ORDERS_DISABLED',
          reason: 'BRANCH_NOT_RELEASED',
          message: 'Cartao na maquininha indisponivel neste momento',
        });
      }
      return;
    case 'SMARTAPP':
      throw new ConflictException({
        code: 'TERMINAL_APP_ONLY',
        reason: 'NOT_READY',
        message: 'Esta maquininha cobra pelo app do MaWall nela.',
      });
  }
}

/** A linha do aparelho, so com o que decide se ele esta pronto. */
export type TerminalReadinessRow = {
  inService: boolean;
  operatingMode: string | null;
  modeRequestedAt: Date | null;
  modeCheckedAt: Date | null;
};

/**
 * PRONTO PARA RECEBER AGORA? Retrato do banco, e nao autoridade: a recusa que
 * vier do provedor continua valendo. Serve para a reserva recusar antes da
 * rede (503 `TERMINAL_NOT_READY`, S12) e para a regra de escolha.
 *
 * A ordem importa: reinicio pendente explica melhor que "fora do PDV" (o modo
 * ja foi pedido, falta o aparelho obedecer).
 */
export function readinessOf(
  terminal: TerminalReadinessRow,
  busy: boolean,
): TerminalReadiness {
  if (
    terminal.modeRequestedAt &&
    (!terminal.modeCheckedAt ||
      terminal.modeRequestedAt.getTime() > terminal.modeCheckedAt.getTime())
  ) {
    return 'NEEDS_RESTART';
  }
  if (terminal.operatingMode !== 'PDV' || !terminal.inService) return 'NOT_PDV';
  return busy ? 'BUSY' : 'READY';
}

/** Os aparelhos da filial no trilho Orders que tem cobranca viva acendendo a tela. */
export async function aparelhosOcupados(
  prisma: Pick<Prisma.TransactionClient, 'paymentCharge'>,
  scope: { tenantId: string; branchId: string },
): Promise<
  Map<
    string,
    {
      chargeId: string;
      billId: string | null;
      createdAt: Date;
      amountCents: number;
    }
  >
> {
  const vivas = await prisma.paymentCharge.findMany({
    where: {
      tenantId: scope.tenantId,
      branchId: scope.branchId,
      rail: PaymentChargeRail.TERMINAL,
      terminalProtocol: 'orders',
      status: 'PENDING',
      terminalDeviceId: { not: null },
      OR: [
        { terminalOrderStatus: null },
        { terminalOrderStatus: { in: ['created', 'at_terminal'] } },
      ],
    },
    select: {
      id: true,
      billId: true,
      createdAt: true,
      amountCents: true,
      terminalDeviceId: true,
    },
  });
  const porAparelho = new Map<
    string,
    {
      chargeId: string;
      billId: string | null;
      createdAt: Date;
      amountCents: number;
    }
  >();
  for (const viva of vivas) {
    if (!viva.terminalDeviceId) continue;
    porAparelho.set(viva.terminalDeviceId, {
      chargeId: viva.id,
      billId: viva.billId,
      createdAt: viva.createdAt,
      amountCents: viva.amountCents,
    });
  }
  return porAparelho;
}
