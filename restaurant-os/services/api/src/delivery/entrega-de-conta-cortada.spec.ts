import { ForbiddenException } from '@nestjs/common';
import { TenantLifecycleStatus } from '@prisma/client';
import { REQUIRED_PERMISSIONS_KEY } from '../auth/decorators/require-permissions.decorator';
import type { JwtPayload } from '../auth/auth.types';
import { POS_CORE_BLOCKED_CODE } from '../commercial/pos-core.gate';
import type { PosCoreGate } from '../commercial/pos-core.gate';
import type { PrismaService } from '../database/prisma.service';
import type { IdempotencyService } from '../domain-events/idempotency.service';
import { requiredPermissions } from '../testing/controller-metadata';
import {
  DELIVERY_ACCOUNT_BLOCKED_CODE,
  DELIVERY_ACCOUNT_BLOCKED_MESSAGE,
  DeliveryAccountBlockedException,
  DeliveryAccountGate,
} from './delivery-account-gate';
import type { CourierLinkService } from './courier-link.service';
import type { DeliveryRunReceiptCorrectionService } from './delivery-run-receipt-correction.service';
import type { DeliveryRunReceiptService } from './delivery-run-receipt.service';
import type { DeliveryRunReplanService } from './delivery-run-replan.service';
import type { DeliveryRunService } from './delivery-run.service';
import type { DeliveryIncidentService } from './delivery-incident.service';
import { DeliveryController } from './delivery.controller';
import type { DeliveryService } from './delivery.service';

/**
 * A ENTREGA PROPRIA DE UM CLIENTE CORTADO NAO NASCE — E TODA ENTREGA QUE JA
 * EXISTE CONTINUA PODENDO TERMINAR.
 *
 * O DEFEITO QUE ESTES TESTES REPROVAM estava confessado por escrito em
 * `orders.controller.ts`: "FICA UM BURACO CONHECIDO (...) link publico, delivery
 * e canais (iFood) continuam abrindo pedido com a assinatura bloqueada". Os
 * caminhos do link publico e dos canais ja tinham fechado
 * (`public-store/store-account-gate.ts`, `integrations/channel-account-gate.ts`);
 * este e o terceiro. Antes dele, uma conta que nao conseguia abrir uma venda de
 * balcao abria a MESMA venda pela Central de entregas, depois de gastar
 * geocoder e roteador pagos por chamada.
 *
 * COMO ESTES TESTES FORAM PROVADOS — tres defeitos REINTRODUZIDOS, um de cada
 * vez, e a contagem de vermelhos de cada um (o verde inteiro e 16/16):
 *
 *   1. Sem as tres chamadas de `assertCanStartDelivery` no controller .. 5 falham
 *      (as tres rotas, a que confere a operacao nomeada e a da fronteira)
 *   2. Sem o eixo administrativo no portao (`storeAccountBlock`
 *      neutralizado para sempre devolver `null`) ...................... 5 falham
 *   3. Sem a chamada ao `PosCoreGate` (o eixo comercial) .............. 3 falham
 *
 * O QUE NAO FICA VERMELHO EM NENHUM DOS TRES E O PONTO DA SUITE. As QUARENTA
 * E UMA rotas que TERMINAM entrega — atribuir, reatribuir, tirar entregador,
 * despachar, dar baixa, cancelar, liberar sem o codigo da porta, confirmar
 * retorno, otimizar rota, o link do entregador, a corrida (ler, recolher, o
 * recibo, o historico — pela operacao e pelo caixa), reaplicar os efeitos
 * fisicos de uma entrega ja entregue (V3) e toda leitura e configuracao —
 * seguem verdes sob as tres mutacoes,
 * e e isso que prova que a recusa nao alcanca quem ela nao deve alcancar. Se
 * caissem junto, seriam eco da mesma linha em vez de prova.
 *
 * O NUMERO ESCRITO AQUI ERA "VINTE" e a tabela ja tinha vinte e seis: ele
 * envelheceu calado em cada frente que somou uma rota (o link do entregador, a
 * liberacao do codigo). Agora ele e uma ASSERCAO no controle negativo la
 * embaixo — prosa que conta coisa precisa some do lugar onde ela muda. Em
 * 26/09/2026 a corrida somou tres (vinte e nove), e a assercao foi o que
 * mandou corrigir esta frase. Em 27/09/2026 a V3 somou a recuperacao dos
 * efeitos fisicos (trinta) e, no 6.2, o historico e o recibo pelo caixa
 * (trinta e tres). No 4.5, as cinco das ocorrencias (trinta e oito); no 6.5,
 * a correcao da contagem do recibo (trinta e nove); no 5.5, a previa e a
 * aplicacao do replanejamento (quarenta e uma); no 4.6, a correcao do
 * destino (quarenta e duas).
 *
 * O risco nao e teorico e esta escrito no repositorio:
 * `TenantLifecycleService.liveWorkWarnings` avisa a quem vai cortar uma conta
 * que "existe entrega ja PAGA que ainda nao chegou na porta (...) aqui NAO ha
 * rede automatica: nenhum processo conclui, cancela ou estorna entrega
 * sozinho". Fechar aquelas quarenta e duas rotas congelaria dinheiro de consumidor para
 * sempre — e a conta em `BILLING_BLOCKED`, ao contrario da suspensa, mantem
 * toda sessao viva justamente para que alguem ainda possa termina-las.
 */

const USER: JwtPayload = {
  sub: 'user-1',
  tenantId: 'tenant-1',
  branchId: 'branch-1',
  email: 'operador@loja.com.br',
};

/** O corpo de uma recusa, sem `any` e sem confiar no formato. */
function corpoDe(error: unknown): Record<string, unknown> {
  if (!(error instanceof ForbiddenException)) {
    throw new TypeError('Esperava uma recusa 403.');
  }
  const body: string | object = error.getResponse();
  if (typeof body !== 'object') {
    throw new TypeError('Esperava corpo estruturado na recusa.');
  }
  return body as Record<string, unknown>;
}

/**
 * O duble do portao comercial devolve o MOCK AO LADO do portao.
 *
 * Asseverar sobre `gate.assertCanStart` leria o metodo desgarrado do `this`, e
 * `unbound-method` e teto DELIBERADO em ZERO na catraca de lint desta casa.
 */
type PortaoComercialFalso = { gate: PosCoreGate; assertCanStart: jest.Mock };

function portaoComercialFalso(assertCanStart: jest.Mock): PortaoComercialFalso {
  return { gate: { assertCanStart } as unknown as PosCoreGate, assertCanStart };
}

/** A excecao REAL do `PosCoreGate`, com a prosa que ele escreve ao operador. */
const RECUSA_COMERCIAL = new ForbiddenException({
  code: POS_CORE_BLOCKED_CODE,
  message:
    'Nao da para abrir um pedido novo: a assinatura desta conta esta ' +
    'bloqueada. O atendimento em andamento continua normal — da para lancar ' +
    'itens, enviar para a cozinha, cobrar, fechar a conta, fechar o caixa e ' +
    'consultar relatorios. Regularize a assinatura para voltar a abrir.',
  capability: 'pos.core',
  operation: 'ORDER_OPEN',
});

function portaoComercialQueBloqueia(): PortaoComercialFalso {
  return portaoComercialFalso(jest.fn().mockRejectedValue(RECUSA_COMERCIAL));
}

function portaoComercialAberto(): PortaoComercialFalso {
  return portaoComercialFalso(jest.fn().mockResolvedValue(undefined));
}

function gateDe(
  lifecycleStatus: TenantLifecycleStatus | null,
  comercial: PortaoComercialFalso = portaoComercialAberto(),
) {
  const findUnique = jest
    .fn()
    .mockResolvedValue(lifecycleStatus === null ? null : { lifecycleStatus });
  const prisma = { tenant: { findUnique } };
  return {
    findUnique,
    comercial,
    gate: new DeliveryAccountGate(
      prisma as unknown as PrismaService,
      comercial.gate,
    ),
  };
}

// ===========================================================================
// O PORTAO EM SI
// ===========================================================================

describe('DeliveryAccountGate — os dois eixos, derivados e nunca copiados', () => {
  it('conta ACTIVE com assinatura em dia deixa abrir entrega', async () => {
    const { gate, comercial } = gateDe(TenantLifecycleStatus.ACTIVE);
    await expect(
      gate.assertCanStartDelivery(USER.tenantId, 'ORDER'),
    ).resolves.toBeUndefined();
    expect(comercial.assertCanStart).toHaveBeenCalledWith(
      USER.tenantId,
      'ORDER_OPEN',
      expect.any(Date),
    );
  });

  it.each([
    [TenantLifecycleStatus.SUSPENDED, 'SUSPENDED'],
    [TenantLifecycleStatus.INACTIVE, 'INACTIVE'],
    [TenantLifecycleStatus.ANONYMIZED, 'ANONYMIZED'],
  ])(
    'degrau %s recusa a entrega e nomeia o estado %s',
    async (status, esperado) => {
      const { gate } = gateDe(status);
      const erro: unknown = await gate
        .assertCanStartDelivery(USER.tenantId, 'ORDER')
        .catch((e: unknown) => e);

      expect(erro).toBeInstanceOf(DeliveryAccountBlockedException);
      expect((erro as DeliveryAccountBlockedException).accountState).toBe(
        esperado,
      );
      expect(corpoDe(erro)).toEqual({
        code: DELIVERY_ACCOUNT_BLOCKED_CODE,
        message: DELIVERY_ACCOUNT_BLOCKED_MESSAGE,
      });
    },
  );

  /**
   * A PRECEDENCIA, e ela nao e detalhe: `tenant-account-state.ts` declara que o
   * degrau administrativo VENCE. Se o eixo comercial fosse consultado antes, a
   * conta suspensa de um cliente EM DIA passaria.
   */
  it('o degrau administrativo decide sozinho, sem consultar o eixo comercial', async () => {
    const comercial = portaoComercialAberto();
    const { gate } = gateDe(TenantLifecycleStatus.SUSPENDED, comercial);
    await expect(
      gate.assertCanStartDelivery(USER.tenantId, 'ORDER'),
    ).rejects.toBeInstanceOf(DeliveryAccountBlockedException);
    expect(comercial.assertCanStart).not.toHaveBeenCalled();
  });

  it('sem linha de Tenant a entrega falha FECHADA, e nao aberta', async () => {
    const { gate } = gateDe(null);
    const erro: unknown = await gate
      .assertCanStartDelivery(USER.tenantId, 'ORDER')
      .catch((e: unknown) => e);
    expect(erro).toBeInstanceOf(DeliveryAccountBlockedException);
    expect((erro as DeliveryAccountBlockedException).accountState).toBeNull();
  });

  /**
   * A LEITURA E UMA COLUNA POR CHAVE PRIMARIA, e isso importa: esta rota roda a
   * cada tecla digitada na busca de endereco.
   */
  it('le UMA coluna escalar do Tenant, por chave primaria', async () => {
    const { gate, findUnique } = gateDe(TenantLifecycleStatus.ACTIVE);
    await gate.assertCanStartDelivery(USER.tenantId, 'ADDRESS_SEARCH');
    expect(findUnique).toHaveBeenCalledWith({
      where: { id: USER.tenantId },
      select: { lifecycleStatus: true },
    });
  });

  /**
   * A DIFERENCA DESTE PORTAO PARA OS DOIS IRMAOS, em um teste.
   *
   * O storefront TRADUZ a recusa do `PosCoreGate` (o consumidor final nao pode
   * ler sobre a assinatura do restaurante) e o canal a converte em VALOR (o
   * marketplace nao pode receber excecao). Aqui quem le e o operador logado,
   * para quem aquela frase foi escrita — entao ela sobe INTACTA. Um dia em que
   * alguem embrulhar esta chamada, este teste fica vermelho.
   */
  it('a recusa comercial atravessa INTACTA — mesmo codigo, mesma prosa do balcao', async () => {
    const comercial = portaoComercialQueBloqueia();
    const { gate } = gateDe(TenantLifecycleStatus.ACTIVE, comercial);
    const erro: unknown = await gate
      .assertCanStartDelivery(USER.tenantId, 'ORDER')
      .catch((e: unknown) => e);

    expect(erro).toBe(RECUSA_COMERCIAL);
    expect(erro).not.toBeInstanceOf(DeliveryAccountBlockedException);
    expect(corpoDe(erro).code).toBe(POS_CORE_BLOCKED_CODE);
    expect(String(corpoDe(erro).message)).toContain(
      'Regularize a assinatura para voltar a abrir.',
    );
  });

  /**
   * Engolir uma falha de banco como "conta bloqueada" pararia de vender numa
   * conta saudavel, e o sintoma chegaria como "sumiram as entregas" — longe da
   * causa.
   */
  it('falha que nao e bloqueio de contrato sobe intacta', async () => {
    const explosao = new Error('banco indisponivel');
    const comercial = portaoComercialFalso(
      jest.fn().mockRejectedValue(explosao),
    );
    const { gate } = gateDe(TenantLifecycleStatus.ACTIVE, comercial);
    await expect(
      gate.assertCanStartDelivery(USER.tenantId, 'ORDER'),
    ).rejects.toBe(explosao);
  });
});

// ===========================================================================
// A FIACAO NO CONTROLLER — quem e alcancado, e sobretudo quem NAO e
// ===========================================================================

/** Toda superficie do controller, com um argumento valido para cada uma. */
type Invocacao = {
  metodo: keyof DeliveryController;
  chamar: (controller: DeliveryController) => Promise<unknown>;
};

const ID = 'delivery-1';

const INVOCACOES: Invocacao[] = [
  { metodo: 'overview', chamar: (c) => Promise.resolve(c.overview(USER)) },
  {
    metodo: 'mapSnapshot',
    chamar: (c) => Promise.resolve(c.mapSnapshot(USER, {})),
  },
  {
    metodo: 'mapGeometry',
    chamar: (c) =>
      c.mapGeometry(USER, { refs: 'a'.repeat(16) }, { setHeader: () => c }),
  },
  { metodo: 'summary', chamar: (c) => Promise.resolve(c.summary(USER)) },
  { metodo: 'location', chamar: (c) => Promise.resolve(c.location(USER)) },
  { metodo: 'isochrone', chamar: (c) => Promise.resolve(c.isochrone(USER)) },
  { metodo: 'getConfig', chamar: (c) => Promise.resolve(c.getConfig(USER)) },
  { metodo: 'couriers', chamar: (c) => Promise.resolve(c.couriers(USER)) },
  {
    metodo: 'courierSummary',
    chamar: (c) => Promise.resolve(c.courierSummary(USER, {})),
  },
  {
    metodo: 'setLocation',
    chamar: (c) =>
      Promise.resolve(c.setLocation(USER, { address: 'Rua A, 1' })),
  },
  {
    metodo: 'setConfig',
    chamar: (c) => Promise.resolve(c.setConfig(USER, {})),
  },
  {
    metodo: 'createCourier',
    chamar: (c) => Promise.resolve(c.createCourier(USER, { name: 'Ana' })),
  },
  {
    metodo: 'updateCourier',
    chamar: (c) => Promise.resolve(c.updateCourier(USER, ID, {})),
  },
  {
    metodo: 'updateCourierStatus',
    chamar: (c) =>
      Promise.resolve(
        c.updateCourierStatus(USER, ID, {
          status: 'AVAILABLE',
        }),
      ),
  },
  {
    metodo: 'searchAddress',
    chamar: (c) => Promise.resolve(c.searchAddress(USER, { query: 'Rua A' })),
  },
  {
    metodo: 'quote',
    chamar: (c) =>
      Promise.resolve(
        c.quote(USER, {
          address: 'Rua A, 1',
          lat: -23.5,
          lng: -46.6,
        }),
      ),
  },
  {
    metodo: 'create',
    chamar: (c) =>
      Promise.resolve(
        c.create(USER, {
          customerName: 'Cliente',
          address: 'Rua A, 1',
          items: [{ productId: 'p1', qty: 1 }],
        }),
      ),
  },
  {
    metodo: 'routeOptions',
    chamar: (c) => Promise.resolve(c.routeOptions(USER, ID)),
  },
  {
    metodo: 'assign',
    chamar: (c) =>
      Promise.resolve(c.assign(USER, ID, { courierId: 'c1' }, '"3"')),
  },
  {
    metodo: 'reassign',
    chamar: (c) =>
      Promise.resolve(
        c.reassign(
          USER,
          ID,
          { courierId: 'c2', reason: 'moto quebrou' },
          '"3"',
        ),
      ),
  },
  { metodo: 'unassign', chamar: (c) => Promise.resolve(c.unassign(USER, ID)) },
  {
    metodo: 'cancel',
    chamar: (c) =>
      Promise.resolve(
        c.cancel(USER, ID, {
          reason: 'CUSTOMER',
        }),
      ),
  },
  // 19/09/2026 — liberar a entrega sem o codigo da porta TERMINA trabalho que
  // ja esta na rua. Fica FORA do portao pelo mesmo motivo das vizinhas: conta
  // cortada nao pode deixar a entrega presa na porta do cliente.
  {
    metodo: 'waiveCode',
    chamar: (c) =>
      Promise.resolve(
        c.waiveCode(USER, ID, { reason: 'Cliente sem bateria no celular' }),
      ),
  },
  {
    metodo: 'dispatch',
    chamar: (c) => Promise.resolve(c.dispatch(USER, ID, {})),
  },
  {
    metodo: 'deliver',
    chamar: (c) => Promise.resolve(c.deliver(USER, ID, {}, 'k-1')),
  },
  {
    metodo: 'confirmReturn',
    chamar: (c) => Promise.resolve(c.confirmReturn(USER, ID, {})),
  },
  {
    metodo: 'optimize',
    chamar: (c) => Promise.resolve(c.optimize(USER, 'c1')),
  },
  // O link do entregador (18/09/2026): tres rotas que TERMINAM trabalho
  // (mandar, ver e revogar a credencial do motoboy) e por isso nao passam
  // pelo portao — conta cortada nao pode deixar o motoboy sem o link da
  // rota que ja esta na rua.
  {
    metodo: 'issueCourierLink',
    chamar: (c) => Promise.resolve(c.issueCourierLink(USER, 'c1', {})),
  },
  {
    metodo: 'courierLinkStatus',
    chamar: (c) => Promise.resolve(c.courierLinkStatus(USER, 'c1')),
  },
  {
    metodo: 'revokeCourierLink',
    chamar: (c) => Promise.resolve(c.revokeCourierLink(USER, 'c1')),
  },
  // A corrida (26/09/2026): ler a ficha, RECOLHER o entregador com o dinheiro
  // dele e ler o recibo TERMINAM trabalho que ja esta na rua. Ficam FORA do
  // portao pelo mesmo motivo de todas as vizinhas: conta cortada nao pode
  // deixar o motoboy de volta na loja sem ninguem poder receber o que ele traz.
  {
    metodo: 'readRun',
    chamar: (c) => Promise.resolve(c.readRun(USER, 'run-1')),
  },
  {
    metodo: 'runReceipt',
    chamar: (c) => Promise.resolve(c.runReceipt(USER, 'run-1')),
  },
  // O historico e o recibo pelo caixa (Entregas V3 6.2): leitura do que ja
  // aconteceu, pela operacao e pelo caixa. Fora do portao, como o recibo.
  {
    metodo: 'listRuns',
    chamar: (c) => Promise.resolve(c.listRuns(USER, {})),
  },
  {
    metodo: 'listFinanceRuns',
    chamar: (c) => Promise.resolve(c.listFinanceRuns(USER, {})),
  },
  {
    metodo: 'financeRunReceipt',
    chamar: (c) => Promise.resolve(c.financeRunReceipt(USER, 'run-1')),
  },
  {
    metodo: 'collectRun',
    chamar: (c) =>
      Promise.resolve(
        c.collectRun(
          USER,
          'run-1',
          { summaryVersion: 'a'.repeat(64), expectedCashCents: 0 },
          'chave-recolhimento-1',
          '"0"',
        ),
      ),
  },
  // Entregas V3 6.5: corrigir a contagem de uma corrida JA recolhida termina
  // trabalho — e o registro do dinheiro que ja voltou. Fora do portao.
  {
    metodo: 'correctRunCount',
    chamar: (c) =>
      Promise.resolve(
        c.correctRunCount(
          USER,
          'run-1',
          {
            countedCashCents: 9_500,
            reason: 'Recontado',
            baseReceiptId: '8a3c9a4e-7d1b-4f0e-9c2a-1b2c3d4e5f60',
          },
          'chave-correcao-1',
          '"1"',
        ),
      ),
  },
  // V3 (27/09/2026): reaplicar os efeitos fisicos de uma entrega que JA
  // aconteceu termina trabalho — comida entregue, estoque a baixar. Fora do
  // portao, como as vizinhas.
  {
    metodo: 'applyPhysicalEffects',
    chamar: (c) => c.applyPhysicalEffects(USER, ID, 'chave-reaplicar-1'),
  },
  // As OCORRENCIAS (Entregas V3 4.5): ler, dar ciencia, instruir e resolver
  // uma entrega que ja esta na rua e terminar trabalho, nunca comecar — fora
  // do portao, como as vizinhas.
  {
    metodo: 'listIncidents',
    chamar: (c) => Promise.resolve(c.listIncidents(USER, {})),
  },
  {
    metodo: 'incident',
    chamar: (c) => Promise.resolve(c.incident(USER, 'ocorrencia-1')),
  },
  {
    metodo: 'incidentSeen',
    chamar: (c) => Promise.resolve(c.incidentSeen(USER, 'ocorrencia-1')),
  },
  {
    metodo: 'incidentInstruction',
    chamar: (c) =>
      Promise.resolve(
        c.incidentInstruction(USER, 'ocorrencia-1', {
          text: 'Aguarde na portaria',
          expectedVersion: 0,
        }),
      ),
  },
  {
    metodo: 'resolveIncident',
    chamar: (c) =>
      Promise.resolve(
        c.resolveIncident(USER, 'ocorrencia-1', {
          action: 'NO_ACTION',
          expectedVersion: 0,
        }),
      ),
  },
  // A CORRECAO DO DESTINO (Entregas V3 4.6): muda para onde vai uma entrega
  // que ja esta na rua e resolve a ocorrencia dela — termina trabalho, nunca
  // comeca. Fora do portao, como as vizinhas.
  {
    metodo: 'correctDestination',
    chamar: (c) =>
      c.correctDestination(
        USER,
        ID,
        {
          address: 'Rua Corrigida, 99',
          lat: -23.5,
          lng: -46.6,
          incidentId: 'ocorrencia-1',
        },
        '"1"',
      ),
  },
  // O replanejamento (Entregas V3 5.5) reorganiza uma corrida que JA esta na
  // rua: termina trabalho, como cancelar e recolher. Fora do portao.
  {
    metodo: 'replanPreview',
    chamar: (c) =>
      Promise.resolve(
        c.replanPreview(
          USER,
          'run-1',
          { baseRevision: 1, reason: 'STOP_CANCELLED' },
          'chave-previa-1',
        ),
      ),
  },
  {
    metodo: 'replanApply',
    chamar: (c) =>
      Promise.resolve(
        c.replanApply(
          USER,
          'run-1',
          { previewId: 'previa-1', basisHash: 'a'.repeat(64) },
          'chave-aplicacao-1',
          '"1"',
        ),
      ),
  },
];

/**
 * Um `DeliveryService` inteiro de mentira: toda chamada e contada e devolve um
 * sentinela. O que interessa nao e o valor — e SE o servico foi alcancado.
 */
function servicoFalso() {
  const chamadas: string[] = [];
  const metodo = (nome: string) =>
    jest.fn().mockImplementation(() => {
      chamadas.push(nome);
      return Promise.resolve({ ok: nome });
    });
  const service = {
    overview: metodo('overview'),
    mapSnapshot: metodo('mapSnapshot'),
    mapGeometry: metodo('mapGeometry'),
    summary: metodo('summary'),
    location: metodo('location'),
    setLocation: metodo('setLocation'),
    isochrone: metodo('isochrone'),
    getConfig: metodo('getConfig'),
    setConfig: metodo('setConfig'),
    listCouriers: metodo('listCouriers'),
    courierSummary: metodo('courierSummary'),
    createCourier: metodo('createCourier'),
    updateCourier: metodo('updateCourier'),
    updateCourierStatus: metodo('updateCourierStatus'),
    searchAddress: metodo('searchAddress'),
    quote: metodo('quote'),
    create: metodo('create'),
    routeOptions: metodo('routeOptions'),
    assign: metodo('assign'),
    reassign: metodo('reassign'),
    unassign: metodo('unassign'),
    cancelDelivery: metodo('cancelDelivery'),
    waiveDeliveryCode: metodo('waiveDeliveryCode'),
    dispatch: metodo('dispatch'),
    completeDelivery: metodo('completeDelivery'),
    confirmReturn: metodo('confirmReturn'),
    optimizeCourierRoute: metodo('optimizeCourierRoute'),
    applyPhysicalEffects: metodo('applyPhysicalEffects'),
  };
  // O servico do link, na mesma lente: contado, nunca julgado pelo valor.
  const links = {
    issue: metodo('issueCourierLink'),
    status: metodo('courierLinkStatus'),
    revoke: metodo('revokeCourierLink'),
  };
  // E o da corrida (26/09/2026), pela mesma lente.
  const runs = {
    readRun: metodo('readRun'),
    collect: metodo('collectRun'),
  };
  // E a leitura do recibo e do historico (Entregas V3 6.2), a mesma lente.
  const receipts = {
    receipt: metodo('receipt'),
    list: metodo('list'),
  };
  // E o das ocorrencias (Entregas V3 4.5), a mesma lente.
  const incidents = {
    list: metodo('listIncidents'),
    detail: metodo('incident'),
    seen: metodo('incidentSeen'),
    instruction: metodo('incidentInstruction'),
    resolve: metodo('resolveIncident'),
    correctDestination: metodo('correctDestination'),
  };
  // E a correcao da contagem (Entregas V3 6.5), a mesma lente.
  const corrections = { correct: metodo('correctRunCount') };
  // E o replanejamento da corrida (Entregas V3 5.5).
  const replans = {
    preview: metodo('replanPreview'),
    apply: metodo('replanApply'),
  };
  // O kernel de comandos criticos (a rota de reaplicar os efeitos fisicos o
  // exige): so roda o handler — o que se mede aqui e SE o servico e alcancado.
  const kernel = {
    runTransactional: (options: { handler: (c: { id: string }) => unknown }) =>
      Promise.resolve(options.handler({ id: 'comando-1' })),
  };
  return {
    service: service as unknown as DeliveryService,
    links: links as unknown as CourierLinkService,
    runs: runs as unknown as DeliveryRunService,
    kernel: kernel as unknown as IdempotencyService,
    receipts: receipts as unknown as DeliveryRunReceiptService,
    incidents: incidents as unknown as DeliveryIncidentService,
    corrections: corrections as unknown as DeliveryRunReceiptCorrectionService,
    replans: replans as unknown as DeliveryRunReplanService,
    chamadas,
  };
}

/** Um portao que recusa TUDO — a lente que revela quem ele alcanca. */
function portaoQueRecusaTudo(): DeliveryAccountGate {
  return {
    assertCanStartDelivery: () =>
      Promise.reject(new DeliveryAccountBlockedException('SUSPENDED', 'ORDER')),
  } as unknown as DeliveryAccountGate;
}

function portaoQueAceitaTudo(): {
  gate: DeliveryAccountGate;
  assertCanStartDelivery: jest.Mock;
} {
  const assertCanStartDelivery = jest.fn().mockResolvedValue(undefined);
  return {
    gate: { assertCanStartDelivery } as unknown as DeliveryAccountGate,
    assertCanStartDelivery,
  };
}

describe('DeliveryController — o portao alcanca so quem COMECA trabalho', () => {
  it.each(['create', 'quote', 'searchAddress'] as const)(
    '%s recusa ANTES de tocar o DeliveryService',
    async (metodo) => {
      const {
        service,
        links,
        runs,
        kernel,
        receipts,
        incidents,
        corrections,
        replans,
        chamadas,
      } = servicoFalso();
      const controller = new DeliveryController(
        service,
        portaoQueRecusaTudo(),
        links,
        runs,
        kernel,
        receipts,
        incidents,
        corrections,
        replans,
      );
      const invocacao = INVOCACOES.find((i) => i.metodo === metodo);

      await expect(invocacao?.chamar(controller)).rejects.toBeInstanceOf(
        DeliveryAccountBlockedException,
      );
      expect(chamadas).toEqual([]);
    },
  );

  it('as tres rotas nomeiam a operacao que estavam comecando', async () => {
    const {
      service,
      links,
      runs,
      kernel,
      receipts,
      incidents,
      corrections,
      replans,
    } = servicoFalso();
    const { gate, assertCanStartDelivery } = portaoQueAceitaTudo();
    const controller = new DeliveryController(
      service,
      gate,
      links,
      runs,
      kernel,
      receipts,
      incidents,
      corrections,
      replans,
    );

    for (const metodo of ['create', 'quote', 'searchAddress'] as const) {
      await INVOCACOES.find((i) => i.metodo === metodo)?.chamar(controller);
    }

    expect(assertCanStartDelivery.mock.calls).toEqual([
      [USER.tenantId, 'ORDER'],
      [USER.tenantId, 'QUOTE'],
      [USER.tenantId, 'ADDRESS_SEARCH'],
    ]);
  });

  /**
   * O CONTROLE NEGATIVO, e ele e o coracao desta suite.
   *
   * Com um portao que recusa TUDO, as vinte e seis rotas que TERMINAM entrega
   * continuam chegando ao servico. Elas nao dependem da assinatura porque
   * terminar nunca dependeu — e porque, sem elas, uma entrega ja paga ficaria
   * congelada sem ninguem para conclui-la, cancela-la ou estorna-la.
   */
  it('nenhuma outra rota e alcancada pela recusa, nem mesmo com o portao fechado', async () => {
    const comPortao = new Set(['create', 'quote', 'searchAddress']);
    const {
      service,
      links,
      runs,
      kernel,
      receipts,
      incidents,
      corrections,
      replans,
      chamadas,
    } = servicoFalso();
    const controller = new DeliveryController(
      service,
      portaoQueRecusaTudo(),
      links,
      runs,
      kernel,
      receipts,
      incidents,
      corrections,
      replans,
    );

    for (const invocacao of INVOCACOES) {
      if (comPortao.has(invocacao.metodo)) continue;
      await expect(invocacao.chamar(controller)).resolves.toBeDefined();
    }

    // O NUMERO QUE O CABECALHO PROMETE, preso aqui. Sem esta linha a contagem
    // so vivia na prosa, e prosa nao quebra quando alguem soma uma rota: o
    // cabecalho dizia "vinte" com a tabela ja em vinte e seis. Quem somar a
    // proxima vai ver esta assercao vermelha e subir para corrigir a frase.
    // 33 -> 38 (Entregas V3 4.5): as cinco rotas das ocorrencias; -> 39
    // (Entregas V3 6.5): a correcao da contagem do recibo; -> 41 (Entregas V3
    // 5.5, juntado depois): a previa e a aplicacao do replanejamento; -> 42
    // (Entregas V3 4.6): a correcao do destino; -> 43 (V2-P23): a leitura das
    // pernas por referencia do mapa.
    expect(INVOCACOES.length - comPortao.size).toBe(43);
    expect(chamadas).toHaveLength(INVOCACOES.length - comPortao.size);
  });

  /**
   * A FRONTEIRA, MEDIDA E NAO DECLARADA A MAO.
   *
   * O portao cobre EXATAMENTE as rotas que carregam `delivery.create` — as tres
   * que compoem o fluxo de abrir uma entrega, e que o inventario de autoridade
   * ja lista juntas. Uma quarta rota de `delivery.create` que nascer sem portao
   * fica vermelha aqui; uma rota de TERMINAR que ganhar portao por engano,
   * tambem.
   */
  it('o portao cobre exatamente as rotas de `delivery.create`, nem mais nem menos', async () => {
    const {
      service,
      links,
      runs,
      kernel,
      receipts,
      incidents,
      corrections,
      replans,
    } = servicoFalso();
    const controller = new DeliveryController(
      service,
      portaoQueRecusaTudo(),
      links,
      runs,
      kernel,
      receipts,
      incidents,
      corrections,
      replans,
    );

    const recusadas: string[] = [];
    for (const invocacao of INVOCACOES) {
      const erro: unknown = await invocacao
        .chamar(controller)
        .catch((e: unknown) => e);
      if (erro instanceof DeliveryAccountBlockedException) {
        recusadas.push(String(invocacao.metodo));
      }
    }

    const declaradas = INVOCACOES.filter(
      (invocacao) =>
        requiredPermissions(
          REQUIRED_PERMISSIONS_KEY,
          DeliveryController.prototype,
          invocacao.metodo,
        )?.includes('delivery.create') ?? false,
    ).map((invocacao) => String(invocacao.metodo));

    expect(declaradas).toEqual(['searchAddress', 'quote', 'create']);
    expect(recusadas.slice().sort()).toEqual(declaradas.slice().sort());
  });

  /**
   * A tabela acima e a base de TODOS os controles negativos: se ela deixar de
   * cobrir uma rota, os testes ficariam verdes sem medir aquela rota.
   */
  it('a tabela de invocacoes cobre toda rota do controller', () => {
    const cobertas = new Set(INVOCACOES.map((i) => String(i.metodo)));
    const rotas = Object.getOwnPropertyNames(
      DeliveryController.prototype,
    ).filter(
      (nome) =>
        nome !== 'constructor' &&
        nome !== 'branch' &&
        nome !== 'deliveryVersion' &&
        // Ajudantes privados do link do entregador, da corrida, do recibo,
        // das ocorrencias e do replanejamento, nao rotas.
        nome !== 'courierLinks' &&
        nome !== 'deliveryRuns' &&
        nome !== 'runReceipts' &&
        nome !== 'scope' &&
        nome !== 'deliveryIncidents' &&
        nome !== 'runReceiptCorrections' &&
        nome !== 'runReplans',
    );
    expect(rotas.filter((nome) => !cobertas.has(nome))).toEqual([]);
  });
});
