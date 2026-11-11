import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { CourierPayModel, PaymentMethod, Prisma } from '@prisma/client';
import { resolveBranchDateRange } from '@restaurant-os/money-core';
import { AuditLogService } from '../audit/audit.service';
import type { JwtPayload } from '../auth/auth.types';
import { courierDomainActor } from '../auth/domain-actor';
import { PrismaService } from '../database/prisma.service';
import {
  lockBillForUpdate,
  lockDeliveryForUpdate,
} from '../database/transaction-locks';
import { internalError, safeErrorDescriptor } from '../observability/safe-log';
import { publicStoreTokenKeyring } from '../public-store/public-store-token-keyring';
import { RealtimeService } from '../realtime/realtime.service';
import type { CourierRunContext } from './courier-link.guard';
import {
  courierPayForDelivery,
  courierPayTotal,
  type CourierPayResult,
  type CourierPayTotal,
} from './courier-pay';
import {
  buildCourierRunView,
  returnMayCarryGoods,
  COURIER_LINK_TTL_MS,
  COURIER_POSITION_FRESH_MS,
  courierLinkMessage,
  courierLinkPath,
  courierPortalOrigin,
  derivedCourierLinkToken,
  hashRunToken,
  readItemLines,
  readReturnState,
  returnDueFrom,
  type CourierDeclaredPaymentMethod,
  type CourierReturnState,
  type DeliveryRow,
  usableCourierPositionSample,
} from './courier-run';
import {
  stopPayment,
  type CourierStopPayment,
  type CourierStopPaymentMethod,
} from './courier-stop-payment';
import {
  doorMethodRefusal,
  doorPaymentView,
  DOOR_DECLARATION_MAX_REVISIONS,
  type DoorPaymentInput,
  type DoorPaymentSettings,
  type DoorPaymentView,
} from './door-payment';
import {
  assertDoorCommandWithin,
  declarationNotCorrectable,
  doorRefusalException,
  LOCKED_DOOR_STOP_SELECT,
  lockedDoorContextWithin,
  recordDoorDeclarationWithin,
  type DoorCommand,
  type LockedDoorContext,
} from './door-declaration-write';
import {
  declarationOfAttempt,
  DOOR_POLICY_BRANCH_SELECT,
  doorPaymentRelease,
  needsTicketCharges,
  policyForStop,
  readDoorPaymentFacts,
} from './door-payment-read';
import {
  codigoConfere,
  codigoPendente,
  MAX_TENTATIVAS,
  normalizarCodigoDigitado,
} from './delivery-door-code';
import { DeliveryService } from './delivery.service';
import { DeliveryIncidentService } from './delivery-incident.service';
import {
  autoResolveStopIncidentsWithin,
  bumpIncidentWithin,
  incidentNotice,
  lockIncidentsWithin,
  lockRunIncidentsWithin,
  openIncidentWithin,
  setIncidentCustodyWithin,
  type IncidentNotice,
  type OpenIncidentOutcome,
} from './delivery-incident-write';
import {
  ACTIVE_INCIDENT_STATUSES,
  incidentReasonAllowed,
  isCourierIncidentKind,
  isRunLevelIncidentKind,
  PAYMENT_INCIDENT_KINDS,
  type CourierIncidentKind,
} from './delivery-incident';
import { routeToBillsWithin } from './door-payment-conflicts';
import {
  attemptEndedAtOf,
  COURIER_PORTAL_GOODS_SELECT,
  COURIER_PORTAL_INCIDENT_SELECT,
  COURIER_PORTAL_SETTLEMENT_RUN_SELECT,
  courierIncidentView,
  goodsToReturnView,
  hasOpenGoodsIncident,
  readPortalIncidentsWithin,
  settlementView,
  stampInstructionFetched,
  type CourierPortalGoodsToReturn,
  type CourierPortalIncident,
  type CourierPortalSettlement,
} from './courier-portal-incidents';
import { computeRunProgress } from './run-progress';
import { readRunProgress } from './run-progress-reader';
import type { DeliveryConfig } from './delivery-zones';
import type { PhysicalEffectsOutcome } from './physical-completion';
import { CourierJourneyService } from './courier-journey.service';
import { lockCourierJourney } from './courier-journey-lock';
import {
  splitPortalStops,
  type PortalDeparture,
} from './courier-portal-departure';
import { activeRunOf } from './delivery-run-state';
import { readCourierRunStates } from './delivery-run-state-reader';
import {
  journeyCoordinate,
  type CourierTrackingView,
  type JourneyCoordinate,
} from './courier-journey';

/*
 * `stopPayment` e os dois tipos dela moram em `courier-stop-payment.ts` desde
 * 19/09/2026, porque o despacho tambem passou a precisar da conta. Ficam
 * reexportados aqui para nao quebrar quem ja lia deste arquivo.
 */
export { stopPayment };
export type { CourierStopPayment, CourierStopPaymentMethod };

/** Por onde o link foi enviado. `CLOUD_API` e a fase 2 (Meta), ainda sem escritor. */
export type CourierLinkVia = 'WA_ME' | 'CLOUD_API';

/**
 * O QUE O MOTOBOY DECLARA JUNTO DO "ENTREGUEI" (26/09/2026).
 *
 * Os dois campos sao opcionais porque a declaracao e opcional: o toque sem
 * corpo continua sendo a entrega. `tenderedCents` e a nota que o cliente
 * estendeu e so faz sentido em dinheiro — a regra e cobrada em
 * `reportDelivered`, nao aqui, para que o spec de unidade a prove.
 */
export type CourierDeliveredDeclaration = {
  paymentMethod?: CourierDeclaredPaymentMethod;
  tenderedCents?: number;
};

/** A declaracao depois de conferida: forma sempre presente, nota so em dinheiro. */
type CourierDeclarationWrite = {
  paymentMethod: CourierDeclaredPaymentMethod;
  tenderedCents: number | null;
};

/** Quantas entregas encerradas o portal lista. Agregados usam a janela inteira. */
const HISTORY_ROWS = 50;
/** Teto de linhas lidas para os agregados de 30 dias. */
const PERIOD_ROWS = 1_000;
/** As canceladas na rua mais recentes que a vista le (Entregas V3 5.3). */
const REMOVED_STOP_ROWS = 20;
const DAY_MS = 24 * 60 * 60 * 1_000;
/**
 * Por quanto tempo a vista ainda conta que a loja confirmou o retorno.
 *
 * Sem esta janela `run.returnedAt` era codigo morto: a consulta de paradas so
 * traz `DELIVERED` com `returnedAt` nulo, entao o campo nascia nulo e morria
 * nulo — o motoboy nunca lia que a loja fechou a volta dele. Duas horas
 * cobrem o fim do turno sem transformar a tela num historico de retornos.
 */
const RETURN_CONFIRMED_WINDOW_MS = 2 * 60 * 60 * 1_000;

/**
 * Origem do app publico em desenvolvimento, quando `PUBLIC_STORE_ORIGIN` esta
 * vazia: a mesma porta que o painel assume para a loja (`StorefrontPanel`).
 * Em producao nao ha fallback — origem ausente e erro dito em voz alta.
 */
const DEV_PORTAL_ORIGIN = 'http://localhost:5176';

/**
 * O QUE O MOTOBOY GANHOU NA JANELA — com o modelo, e discriminado.
 *
 * O tipo era `{ cents: number, ... }` sempre, e o portal leu `cents` de um
 * turno em que NADA tinha valor calculado: "SEU PAGAMENTO R$ 0,00" em fonte
 * gigante para uma pessoa que trabalhou tres entregas. Agora o total vem de
 * `CourierPayTotal`, que so tem `cents` quando nada ficou pendente — o portal
 * nao consegue mais imprimir um numero que o servidor nunca disse.
 *
 * O motivo viaja como objeto (`codigo` + frase pt-BR): o portal nao tem
 * catalogo de traducao e mostra `motivo` direto, enquanto o painel da loja
 * monta a frase pelo `codigo`.
 */
export type CourierPortalPay = { model: CourierPayModel } & CourierPayTotal;

export type CourierPortalPeriod = {
  /**
   * Entregas FEITAS na janela: `DELIVERED` com `deliveredAt` nela — o fato
   * fisico, pelo toque dele ou pela baixa (Entregas V3 6.7, FIN07). E a mesma
   * coorte do pagamento na Central (`courierSummary`). Ate o 6.7 so contava a
   * entrega ja ACERTADA, e o ganho dele ficava refem do caixa.
   */
  delivered: number;
  /**
   * Das feitas, as que ele relatou e a loja ainda nao acertou — "relatada e
   * nao acertada". Desde o 6.7 ja contam em `delivered` e no pagamento: o
   * acerto e dinheiro da loja, nao o ganho dele.
   */
  reported: number;
  /**
   * Das entregas com valor, quantas ainda sem a volta registrada: o valor
   * delas e ESTIMADO (a volta pode mudar o km). Com a volta, CALCULADO —
   * com ou sem acerto. Nunca "pago": nao ha livro de repasse.
   */
  estimated: number;
  /** Km rodados nas baixadas (ida+volta quando medida; so ida quando nao). */
  km: number;
  pay: CourierPortalPay;
};

export type CourierPortalStop = {
  deliveryId: string;
  code: string;
  sequence: number | null;
  status: string;
  customerName: string;
  address: string;
  neighborhood: string | null;
  phone: string | null;
  lat: number | null;
  lng: number | null;
  note: string | null;
  dispatchedAt: string | null;
  items: Array<{ name: string; quantity: number }>;
  /**
   * Como o cliente paga nesta porta — e, desde 26/09/2026, o que o motoboy ja
   * DECLAROU sobre isso (`declared`) e se a tela deve perguntar junto do
   * "Entreguei" (`needsDeclaration`). Nenhum total de faturamento a mais do
   * que a linha "quanto receber" que sempre desceu.
   *
   * Desde Entregas V3 4.2 e a vista inteira da porta (`doorPaymentView`): os
   * cinco campos de sempre mais o estado (`PAID` so com prova — PAY05), a
   * base que o toque devolve, as formas que a porta aceita e a declaracao da
   * tentativa atual. O portal antigo le so os cinco.
   */
  payment: DoorPaymentView;
  arrivedAt: string | null;
  courierReportedDeliveredAt: string | null;
  deliveredAt: string | null;
  /**
   * O RESTAURANTE JA CONFERIU ESTA PARADA? — a unica fonte disso e `settledAt`.
   *
   * Ate 19/09/2026 o portal deduzia isso de `deliveredAt`/`status`, e estava
   * certo: so a baixa do operador produzia os dois. Com o toque do motoboy
   * marcando a entrega, essa deducao passaria a dizer "confirmada pelo
   * restaurante" no segundo em que o PROPRIO MOTOBOY tocou, com o dinheiro
   * ainda no bolso dele, na rua — e, junto, colapsaria o cartao, escondendo o
   * endereco de uma entrega que pode estar na mochila por causa de um toque
   * errado. O booleano vem do servidor porque so ele tem o campo.
   */
  settled: boolean;
  /**
   * ESTA PARADA AINDA PRECISA DO CODIGO DA PORTA?
   *
   * UM BOOLEANO, E NUNCA O CODIGO. Este objeto desce inteiro como JSON para o
   * celular do entregador: um `deliveryCode` aqui seria lido por ele antes de
   * tocar qualquer campainha, e o codigo deixaria de provar presenca — que e a
   * unica coisa que ele existe para provar. A comparacao mora no servidor,
   * em `verifyDeliveryCode`, e a guarda do toque em `reportDelivered`.
   *
   * Vira `false` sozinho quando o motoboy acerta ou quando a loja libera:
   * a tela troca o campo pelo botao sem precisar saber por que.
   */
  requiresCode: boolean;
  canArrive: boolean;
  canDeliver: boolean;
  /**
   * A TENTATIVA desta parada (Entregas V3): a corrida em que ela saiu e quantas
   * vezes a entrega ja saiu da loja. `no: 0` e LEGADO (despachada antes da
   * coluna existir) ou ainda nao despachada; `runId` nulo e parada que ainda
   * nao saiu, ou linha legada sem corrida.
   */
  attempt: CourierPortalStopAttempt;
  /**
   * AS OCORRENCIAS DESTA TENTATIVA (Entregas V3 4.5, INC01/INC04): o
   * acompanhamento — enviada, avisada, em analise, instrucao, resolvida —, nao
   * um toast. O portal antigo ignora a chave.
   */
  incidents: CourierPortalIncident[];
  /**
   * A MERCADORIA VOLTA (4.5, §2.3): a loja encerrou a tentativa. A parada
   * segue DISPATCHED, fora de `remaining`, e "Entreguei" continua valendo (D9).
   */
  returningGoods: boolean;
  attemptEndedAt: string | null;
};

export type CourierPortalStopAttempt = { runId: string | null; no: number };

/**
 * A REVISAO QUE ORDENA A VISTA (Entregas V3). `revision` vem da linha de
 * `CourierPortalRevision`, lida no MESMO retrato (RepeatableRead) que o resto
 * da vista: o numero e exatamente o do conteudo. Zero = nenhuma mudanca desde
 * a migracao. `channel` anuncia o canal de mudancas (`GET :token/changes`,
 * 3.6): `changes-v1` desde que a rota existe. A tela so liga o canal que a
 * API anunciou — contra uma API sem a rota, nunca confunde o 404 de rota
 * inexistente com link revogado.
 */
export type CourierPortalSync = {
  revision: number;
  channel: 'changes-v1' | null;
};

/** O canal que esta API serve (`GET /public/v1/run/:token/changes`). */
export const COURIER_PORTAL_CHANNEL_VERSION = 'changes-v1' as const;

/**
 * A IDENTIDADE DA CORRIDA na vista — identidade, nao ordem (quem ordena e
 * `sync.revision`).
 *
 * Desde o 3.4 a vista mostra UMA saida fisica (`splitPortalStops`): a corrida
 * ativa, ou a que relatou a volta e a loja ainda nao conferiu. `id` e a
 * `DeliveryRun` dela e `dispatchedAt` a hora de saida. `legacy: true` e a
 * saida sem `DeliveryRun` (paradas anteriores a ela, agrupadas pelo adaptador
 * legado `courierId + dispatchedAt`), com a hora do grupo e sem id. Nenhuma
 * saida na tela: nada a identificar, nada de legado.
 */
export type CourierPortalRunIdentity = {
  id: string | null;
  dispatchedAt: string | null;
  legacy: boolean;
};

/**
 * PARA ONDE A CORRIDA VAI AGORA, pelo portal (Entregas V3 5.3). A MESMA
 * referencia do painel (`run-progress.ts`), sobre as colunas que a revisao do
 * portal observa. Opcionais: o portal antigo nao os le.
 *
 *   - `next`: a proxima parada ABERTA na ordem do plano, ou a volta; nulo
 *     quando a presenca ja foi registrada ou nao ha corrida.
 *   - `returnInfo`: de qual casa a volta sai e a hora prevista. A hora so
 *     existe quando veio de roteirizador (`basis: ROUTER`); sem ela a volta
 *     e "pendente", ou de origem desconhecida (tudo cancelado na rua).
 *   - `removedStops`: as paradas que a loja tirou da corrida na rua — so
 *     codigo e bairro; `goodsOnBoard` quando a sacola ainda esta com ele.
 */
export type CourierPortalRunProgress = {
  next?: { kind: 'STOP'; deliveryId: string } | { kind: 'RETURN' } | null;
  returnInfo?: {
    fromDeliveryId: string | null;
    fromCode: string | null;
    fromNeighborhood: string | null;
    dueAt: string | null;
    basis: 'ROUTER' | 'PENDING' | 'UNKNOWN_ORIGIN';
  } | null;
  removedStops?: Array<{
    deliveryId: string;
    code: string;
    neighborhood: string | null;
    status: 'CANCELLED';
    removedByStore: true;
    visited: boolean;
    goodsOnBoard: boolean;
  }>;
};

/**
 * A RESERVA DA PROXIMA SAIDA (Entregas V3 3.4): as paradas que a loja ja
 * atribuiu a quem esta com outra saida na tela. NUNCA fazem parte da corrida
 * ativa — o portal as mostra a parte, "Próxima saída — retirar na loja".
 *
 * So o que ele precisa para separar a sacola: codigo, bairro e itens. Sem
 * nome, telefone nem endereco do cliente: isso desce quando a parada sair.
 */
export type CourierPortalReservationStop = {
  deliveryId: string;
  code: string;
  neighborhood: string | null;
  items: Array<{ name: string; quantity: number }>;
};

export type CourierPortalReservation = {
  stops: CourierPortalReservationStop[];
};

/**
 * A ROTA ATUALIZADA PELA LOJA (Entregas V3 5.7): a revisao do plano publicada
 * DEPOIS da saida (2 em diante) na corrida da tela. A tela mostra o aviso, o
 * recebido sobe sozinho quando a vista com esta revisao e aplicada, e a
 * ciencia e um toque ("Entendi") que nunca bloqueia nada.
 *
 * `ackRequired` quando ha sacola de parada tirada a bordo: e ai que "nao va
 * ate la, traga de volta" precisa de confirmacao (D3). Nada de cliente viaja
 * aqui: a proxima parada e as tiradas ja estao em `run`.
 */
export type CourierPortalPlanUpdate = {
  runId: string;
  revision: number;
  appliedAt: string;
  reason: string;
  ackRequired: boolean;
  receivedAt: string | null;
  acknowledgedAt: string | null;
};

/**
 * O DESFECHO DE UM COMANDO DO PORTAL, como o servico o decide.
 *
 *   applied ........... o efeito nasceu agora.
 *   already-applied ... o comando rodou e nao havia o que aplicar: o efeito ja
 *                       estava la (outro toque, outro aparelho, a loja) ou nao
 *                       cabe naquele estado da parada.
 *
 * `replayed` nao nasce aqui: e o controller que o diz, quando o kernel devolve
 * um recibo sem executar o handler.
 */
export type CourierCommandOutcome = 'applied' | 'already-applied';
export type CourierCommandReport = {
  outcome: CourierCommandOutcome;
  /**
   * A OCORRENCIA que o relato abriu ou reconheceu (Entregas V3 4.5). Vai no
   * recibo (so o id, nunca a nota) para a retentativa confirmar a mesma.
   */
  incidentId?: string;
};

/**
 * O RELATO DE UMA OCORRENCIA pelo portal (Entregas V3 4.5, "Tive um
 * problema"). `kind` e dos tipos do motoboy; o motivo e opcional e do tipo;
 * a nota tem teto de 140; `requestedAction` e PEDIDO, nunca efeito.
 */
export type CourierIncidentInput = {
  intentId: string;
  kind: CourierIncidentKind;
  reasonCode?: string | null;
  note?: string | null;
  requestedAction?: string | null;
};

/**
 * A TENTATIVA QUE O TOQUE QUIS ATINGIR (Entregas V3 3.3): a corrida e o numero
 * da tentativa que a tela mostrava no gesto. Ausentes = portal antigo, que nao
 * distingue tentativa (ver `assertCurrentAttempt`).
 */
export type CourierCommandIdentity = {
  runId?: string | null;
  attempt?: number | null;
};

/**
 * A TENTATIVA DO TOQUE CONTRA A DA ENTREGA — a guarda de V3-RUN03.
 *
 * A chave de idempotencia e do GESTO, e o token e da PESSOA: nenhum dos dois
 * sabe que a entrega voltou para a loja e saiu de novo. Quem sabe e a linha
 * (`runId` muda a cada despacho, `attemptNo` soma um). Entao:
 *
 *   - o toque disse a tentativa e ela nao e a atual (outro numero OU outra
 *     corrida): 409 `COURIER_STOP_ATTEMPT_STALE`, com a tentativa atual para a
 *     tela se reconciliar — mesmo com o token valido. A intencao antiga nao
 *     atinge a tentativa nova, e a nova intencao legitima (com o numero novo)
 *     passa normalmente;
 *   - o toque NAO disse a tentativa (portal anterior a 3.3) e a entrega ja
 *     esta numa saida seguinte (`attemptNo > 1`): 409
 *     `COURIER_CLIENT_OUTDATED`. `0` e a linha legada (despachada antes da
 *     coluna) e `1` a primeira saida — as duas continuam valendo sem o campo,
 *     que e a convivencia de versoes do roteiro (secao 22).
 *
 * `runId` ausente com `attempt` presente vale como "sem corrida" (a parada
 * legada, ou ainda nao despachada, desce com `attempt.runId` nulo).
 */
export function assertCurrentAttempt(
  delivery: { runId: string | null; attemptNo: number },
  command: CourierCommandIdentity,
): void {
  const attempt = command.attempt ?? null;
  const runId = command.runId ?? null;
  if (attempt === null && runId === null) {
    if (delivery.attemptNo > 1) throw clientOutdated();
    return;
  }
  if (
    runId !== delivery.runId ||
    (attempt !== null && attempt !== delivery.attemptNo)
  ) {
    throw new ConflictException({
      code: 'COURIER_STOP_ATTEMPT_STALE',
      message:
        'Esta entrega mudou (outra tentativa ou corrida). Atualize a tela.',
      current: { runId: delivery.runId, attempt: delivery.attemptNo },
    });
  }
  if (attempt === null && delivery.attemptNo > 1) throw clientOutdated();
}

/**
 * A RECUSA DO PORTAL ANTIGO numa saida seguinte: recuperavel (recarregar a
 * pagina traz o portal que conhece a tentativa), sempre com o mesmo corpo.
 */
function clientOutdated(): ConflictException {
  return new ConflictException({
    code: 'COURIER_CLIENT_OUTDATED',
    message:
      'Esta tela está desatualizada para esta entrega. Recarregue a página.',
  });
}

/**
 * O BLOCO `command` DAS RESPOSTAS DE POST. `target` nomeia o alvo do toque —
 * a entrega (nula no "Voltei", que e da corrida) e, desde o envelope v2
 * (3.3), a corrida e a tentativa QUE O TOQUE DISSE. Um toque do portal antigo
 * nao as diz, e elas descem nulas: o servidor nao inventa a tentativa que o
 * toque quis atingir.
 */
export type CourierPortalCommand = {
  outcome: CourierCommandOutcome | 'replayed';
  target: {
    deliveryId: string | null;
    runId: string | null;
    attempt: number | null;
  };
  /** A ocorrencia do relato ou do "Entendi" (4.5); ausente nos outros. */
  incidentId?: string;
};

export type CourierPortalHistoryItem = {
  deliveryId: string;
  code: string;
  neighborhood: string | null;
  dispatchedAt: string | null;
  deliveredAt: string | null;
  km: number;
  kmIncludesReturn: boolean;
  payCents: number | null;
  payReason: string | null;
  /**
   * O estado do valor desta entrega (6.7, FIN07): `ESTIMATED` ate a volta
   * registrada (`returnedAt`), `CALCULATED` depois — independe do acerto do
   * dinheiro —, `UNAVAILABLE` sem valor (o motivo em `payReason`). Nenhum
   * estado quer dizer "pago".
   */
  payState: CourierPortalPayState;
};

export type CourierPortalPayState = 'ESTIMATED' | 'CALCULATED' | 'UNAVAILABLE';

/**
 * O QUE O PORTAL MOSTRA. Chaves fixas, em qualquer estado — a tela do celular
 * nao pode ler `undefined` onde esperava um horario.
 */
export type CourierPortalView = {
  serverNow: string;
  positionFreshMinutes: number;
  /**
   * O QUE ESTA API SABE FAZER (Entregas V3 4.3). O portal novo so monta o
   * bloco de pagamento v2 (partes, base congelada, correcao) quando a API o
   * anuncia; contra uma API antiga ele cai no "Entreguei" legado.
   */
  capabilities: CourierPortalCapabilities;
  courier: { name: string; status: string };
  /**
   * `timezone` e o fuso IANA da FILIAL, e nao uma decoracao: o total de "Hoje"
   * e somado pelo dia civil dela (`resolveBranchDateRange`), e sem mandar o
   * fuso junto a tela filtra a lista pelo relogio do APARELHO — um pedido
   * despachado 23:52 e entregue 00:07 vira "1 entrega · R$ 8,00" logo acima de
   * "Nenhuma entrega hoje", na tela em que o motoboy confere o que ganhou.
   */
  branch: {
    name: string;
    phone: string | null;
    timezone: string;
    address: string | null;
    lat: number | null;
    lng: number | null;
  };
  tracking: CourierTrackingView;
  run: {
    stops: CourierPortalStop[];
    remaining: number;
    /** As ocorrencias de nivel corrida (`COURIER_UNABLE`) desta saida (4.5). */
    incidents: CourierPortalIncident[];
    /** A comida que ele leva de volta: volta autorizada ou parada cancelada. */
    goodsToReturn: CourierPortalGoodsToReturn[];
    /** A corrida recolhida com acerto pendente (INC07), ou nula. */
    settlement: CourierPortalSettlement | null;
  } & CourierReturnState &
    CourierPortalRunIdentity &
    CourierPortalRunProgress;
  /** A proxima saida ja atribuida, quando ha saida na tela (3.4). */
  reservation: CourierPortalReservation | null;
  /** O plano que a loja publicou depois da saida (5.7), ou nada. */
  planUpdate: CourierPortalPlanUpdate | null;
  today: CourierPortalPeriod;
  period: { days7: CourierPortalPeriod; days30: CourierPortalPeriod };
  history: CourierPortalHistoryItem[];
  sync: CourierPortalSync;
};

export type CourierPortalCapabilities = {
  doorPaymentV2: boolean;
  /**
   * "Tive um problema" (Entregas V3 4.5): relatar, acompanhar e "Entendi". O
   * portal novo so mostra o fluxo quando a API o anuncia.
   */
  incidents: boolean;
};

/** A vista das respostas de POST: a mesma, lida DEPOIS do commit, e o desfecho. */
export type CourierPortalCommandView = CourierPortalView & {
  command: CourierPortalCommand;
};

/**
 * O RECIBO DA BATIDA DE POSICAO — de proposito, nao a vista.
 *
 * `serverNow` vai junto porque o relogio que decide "atrasado" e o do
 * servidor: a tela acerta o dela sem precisar remontar a corrida inteira.
 */
export type CourierPositionReceipt = {
  ok: true;
  serverNow: string;
  /** Present when a valid but older/repeated fix did not update the live pin. */
  accepted?: boolean;
};

/*
 * ===== O QUE A VISTA DO PORTAL LE (Entregas V3 3.1) =====
 *
 * Cada `select` de `readRun` mora numa constante exportada, e nao inline, por
 * um motivo so: a revisao do portal (`CourierPortalRevision`) e mantida por
 * gatilhos de banco sobre uma LISTA de colunas, e o contrato de inventario da
 * integracao (`courier-portal-revision.integration.spec.ts`) compara o que
 * estas constantes leem com o que os gatilhos observam. Uma coluna nova na
 * vista sem a coluna no gatilho seria uma leitura que muda sem a revisao
 * subir — a tela descartaria a mudanca como "mais velha", em silencio.
 */

/** O entregador: nome, estado e o modelo de pagamento dos totais da vista. */
export const COURIER_PORTAL_COURIER_SELECT = {
  name: true,
  status: true,
  isActive: true,
  payModel: true,
  payFixedCents: true,
  payPerKmCents: true,
  payPercentBps: true,
  payZoneCents: true,
} satisfies Prisma.CourierSelect;

/**
 * A filial. Fica FORA da revisao de proposito (ver
 * `COURIER_PORTAL_UNREVISIONED`): cadastro da loja, e nao estado da corrida.
 */
export const COURIER_PORTAL_BRANCH_SELECT = {
  name: true,
  publicStoreContactPhone: true,
  addressLabel: true,
  latitude: true,
  longitude: true,
  deliveryConfig: true,
  timezone: true,
  currency: true,
  locale: true,
  // As chaves das formas de porta do link publico (Entregas V3 4.2, PAY09).
  ...DOOR_POLICY_BRANCH_SELECT,
} satisfies Prisma.BranchSelect;

/** As paradas em aberto: o minimo do cliente, a porta, o codigo e a tentativa. */
export const COURIER_PORTAL_STOP_SELECT = {
  id: true,
  orderId: true,
  code: true,
  routeSeq: true,
  customerName: true,
  phone: true,
  addressLine: true,
  neighborhood: true,
  latitude: true,
  longitude: true,
  status: true,
  items: true,
  totalCents: true,
  paymentStatus: true,
  paymentMethod: true,
  // O QUE ELE DECLAROU NA PORTA (26/09/2026): entra em `payment.declared`, e
  // e o que faz `needsDeclaration` cair depois do toque em vez de a tela
  // perguntar de novo.
  courierDeclaredPaymentMethod: true,
  courierDeclaredTenderedCents: true,
  courierDeclaredAt: true,
  arrivedAt: true,
  courierReportedDeliveredAt: true,
  courierReportedReturnAt: true,
  returnDueAt: true,
  deliveredAt: true,
  // O ESTADO DO CODIGO DA PORTA — nunca o codigo em si. Ver a nota de
  // `requiresCode` em `CourierPortalStop`.
  deliveryCode: true,
  deliveryCodeVerifiedAt: true,
  deliveryCodeWaivedAt: true,
  // O CARIMBO QUE SEPARA "EU AVISEI" DE "A LOJA CONFERIU". Depois que o toque
  // passou a marcar a entrega, o status nao consegue mais fazer essa
  // distincao sozinho: os dois lados estao em DELIVERED.
  settledAt: true,
  returnedAt: true,
  dispatchedAt: true,
  distanceMeters: true,
  plannedLegMeters: true,
  returnDistanceMeters: true,
  totalTravelMeters: true,
  deliveryFeeCents: true,
  quotedFeeCents: true,
  returnRouteDurationSec: true,
  // A CORRIDA e a TENTATIVA (Entregas V3): `stop.attempt` e `run.id`.
  runId: true,
  attemptNo: true,
} satisfies Prisma.DeliveryOrderSelect;

/**
 * As corridas das paradas abertas: identidade, hora de saida e o que decide a
 * FASE (3.4) — fechada, volta observada ou relatada, recolhida. E por elas que
 * a vista escolhe a saida fisica que mostra (`splitPortalStops`).
 */
export const COURIER_PORTAL_RUN_SELECT = {
  id: true,
  dispatchedAt: true,
  closedAt: true,
  returnedAt: true,
  courierReportedReturnAt: true,
  collectedAt: true,
  // A PREVISAO DA VOLTA (Entregas V3 5.3): a referencia da corrida
  // (`run-progress`) le a presenca acima, e a vista diz a hora prevista.
  returnDueAt: true,
  // A REVISAO DO PLANO (Entregas V3 5.7): acima de 1, a loja publicou uma
  // rota nova depois da saida — o aviso da tela. Observada pelo gatilho
  // `DeliveryRun_courier_portal_plan_update` (5.5).
  planRevision: true,
} satisfies Prisma.DeliveryRunSelect;

/**
 * A REVISAO APLICADA que o aviso mostra (5.7): hora, motivo e os carimbos do
 * portal. So campos de estado — nenhuma geometria nem ponto de partida.
 */
export const COURIER_PORTAL_PLAN_SELECT = {
  revision: true,
  appliedAt: true,
  reason: true,
  portalReceivedAt: true,
  portalAcknowledgedAt: true,
} satisfies Prisma.DeliveryRunPlanRevisionSelect;

/**
 * AS PARADAS QUE A LOJA TIROU DA CORRIDA NA RUA (Entregas V3 5.3): canceladas
 * depois da saida. So o codigo e o bairro — nenhum nome, telefone ou endereco:
 * o entregador precisa saber QUAL sacola nao entregar, e nao ir ate la.
 */
export const COURIER_PORTAL_REMOVED_SELECT = {
  id: true,
  code: true,
  neighborhood: true,
  status: true,
  routeSeq: true,
  attemptNo: true,
  runId: true,
  dispatchedAt: true,
  arrivedAt: true,
  cancelledAt: true,
  returnedAt: true,
} satisfies Prisma.DeliveryOrderSelect;

/** O ticket do pedido publico: como o cliente paga e o recado da porta. */
export const COURIER_PORTAL_TICKET_SELECT = {
  orderId: true,
  paymentIntent: true,
  // O QUE O CLIENTE VAI ESTENDER NA MAO, e nao o troco.
  //
  // `cashChangeCents` continua vindo porque e o numero que a loja usa; quem
  // fala com o motoboy e `cashTenderedCents`. Ver a nota de `changeForCents`
  // em `stopPayment`.
  cashTenderedCents: true,
  cashChangeCents: true,
  customerNote: true,
  addressReference: true,
} satisfies Prisma.PublicOrderTicketSelect;

/** O que falta da conta do pedido — e o que decide "cobrar" ou "pago". */
export const COURIER_PORTAL_BILL_SELECT = {
  orderId: true,
  totalCents: true,
  paidCents: true,
} satisfies Prisma.BillSelect;

/**
 * A OCORRENCIA como o celular do entregador a ve (Entregas V3 4.4/4.5) mora em
 * `courier-portal-incidents.ts`, com o resto da leitura das ocorrencias; fica
 * reexportada aqui, junto das outras projecoes do inventario. E EXATAMENTE a
 * lista de colunas que o gatilho da migration
 * `20260928140000_ocorrencias_da_entrega` observa.
 */
export {
  COURIER_PORTAL_GOODS_SELECT,
  COURIER_PORTAL_INCIDENT_SELECT,
  COURIER_PORTAL_SETTLEMENT_RUN_SELECT,
};

/**
 * A projecao das entregas ENCERRADAS: nunca nome, telefone nem endereco.
 *
 * Os tres carimbos da volta entram aqui (18/09/2026) para que a vista possa
 * dizer "retorno confirmado as HH:MM" sem uma sexta consulta: a linha ja e
 * lida para o historico e para os agregados, e carimbo de volta nao e dado de
 * cliente — e o trabalho do proprio entregador.
 */
export const COURIER_PORTAL_HISTORY_SELECT = {
  id: true,
  code: true,
  neighborhood: true,
  status: true,
  dispatchedAt: true,
  deliveredAt: true,
  courierReportedDeliveredAt: true,
  courierReportedReturnAt: true,
  returnDueAt: true,
  returnedAt: true,
  distanceMeters: true,
  plannedLegMeters: true,
  returnDistanceMeters: true,
  totalTravelMeters: true,
  deliveryFeeCents: true,
  quotedFeeCents: true,
} satisfies Prisma.DeliveryOrderSelect;

/**
 * O INVENTARIO DA PROJECAO: por tabela, as colunas que `readRun` LE (os
 * `select` acima) e as que ele FILTRA (os `where`, alem de tenant e filial).
 * E a lista que os gatilhos da revisao precisam cobrir.
 */
export const COURIER_PORTAL_PROJECTION = {
  Courier: {
    selects: [COURIER_PORTAL_COURIER_SELECT],
    filters: [],
  },
  DeliveryOrder: {
    selects: [
      COURIER_PORTAL_STOP_SELECT,
      COURIER_PORTAL_HISTORY_SELECT,
      // A comida que volta de parada cancelada e a pendencia de acerto (4.5).
      COURIER_PORTAL_GOODS_SELECT,
      // As paradas que a loja tirou da corrida na rua (inc. 5).
      COURIER_PORTAL_REMOVED_SELECT,
    ],
    // `settledAt` saiu dos filtros no 6.7 (FIN07): o historico e o ganho
    // seguem a entrega, nao o acerto. Continua LIDO nas paradas (`settled`,
    // "relatada e nao acertada"), e por isso continua observado.
    filters: [
      'courierId',
      'status',
      'returnedAt',
      'deliveredAt',
      'runId',
      'dispatchedAt',
    ],
  },
  DeliveryRun: {
    selects: [
      COURIER_PORTAL_RUN_SELECT,
      // A corrida recolhida com acerto pendente (4.5, INC07).
      COURIER_PORTAL_SETTLEMENT_RUN_SELECT,
    ],
    filters: [
      'courierId',
      'collectedAt',
      'closedAt',
      'settlementPendingReason',
    ],
  },
  PublicOrderTicket: {
    selects: [COURIER_PORTAL_TICKET_SELECT],
    filters: ['orderId'],
  },
  Bill: {
    selects: [COURIER_PORTAL_BILL_SELECT],
    filters: ['orderId'],
  },
  // A ocorrencia congela o entregador do relato: a vista filtra por ele, pela
  // corrida/parada e tentativa, e pelo estado.
  DeliveryIncident: {
    selects: [COURIER_PORTAL_INCIDENT_SELECT],
    filters: [
      'courierId',
      'deliveryId',
      'runId',
      'attemptNo',
      'status',
      'kind',
      'goodsCustody',
    ],
  },
} as const;

/**
 * O QUE A VISTA LE E DE PROPOSITO NAO SOBE A REVISAO — com o motivo.
 *
 * O contrato de inventario exige que estas tabelas NAO tenham gatilho de
 * revisao: aparecer aqui e uma decisao, nao um esquecimento.
 */
export const COURIER_PORTAL_UNREVISIONED = {
  Branch:
    'Cadastro da loja (nome, telefone, fuso, endereco, taxas). Nao e estado da corrida e nao decide comando nenhum; muda raramente e a proxima leitura o traz.',
  /*
   * A PORTA (Entregas V3 4.2): o que `doorPaymentView` le alem da entrega, do
   * ticket e da conta. Nenhuma delas pode FAZER o motoboy cobrar errado: o
   * comando relê tudo sob a trava e confere a base que a tela mostrou
   * (409 COURIER_PAYMENT_BASIS_CHANGED), e a politica de novo (400).
   */
  BranchSettings:
    'Chaves da filial para as formas de pagamento na porta do link publico (politica, PAY09). Configuracao da loja e nao estado da corrida; o comando confere a politica de novo e uma tela velha recebe a recusa, nunca um aceite errado.',
  Order:
    'Origem do pedido e o prepaid do vinculo do parceiro (politica da porta). Nascem com o pedido e nao mudam durante a corrida.',
  PaymentCharge:
    'Cobranca do ticket SEM conta local (PAY05). Caso raro: todo pedido do link publico nasce com conta, e ai quem prova e a conta, que o gatilho da Bill observa. A mudanca chega na proxima leitura (foco, aba visivel, 60 s), e o comando confere a base sob a trava: um "cobrar" velho vira 409, nunca cobranca dupla.',
  DeliveryDoorDeclaration:
    'Sem gatilho de proposito: toda escrita da declaracao acontece na MESMA transacao de uma escrita de coluna observada da DeliveryOrder — o CAS do Entreguei muda status, e a correcao move courierDeclaredAt, que so cresce. recordDoorDeclarationWithin e o unico escritor (provado em door-payment-commands.integration.spec.ts).',
  /*
   * O PLANO APLICADO (Entregas V3 5.7): a linha APPLIED da revisao em vigor.
   */
  DeliveryRunPlanRevision:
    'Sem gatilho de proposito: a linha APPLIED nasce na MESMA transacao que sobe DeliveryRun.planRevision (observada), entao o aviso de rota nova chega pela revisao da corrida. Os carimbos de recebido e ciencia do portal tambem moram aqui e de proposito NAO sobem a revisao: sao a resposta da propria tela, e a central os le no instantaneo.',
  CourierRunToken:
    'Posicao, presenca (lastSeenAt) e tracking evoluem separados da operacao (V3-SYN09): cada batida de GPS subindo a revisao invalidaria dinheiro, pedido e permissao a cada 30 s. O portal ordena o tracking pelo proprio trackingRevision.',
} as const;

/**
 * De quanto em quanto tempo abrir o portal regrava `lastSeenAt`. A batida de
 * posicao ja carimba a presenca a cada 30 s com a pagina aberta; a leitura so
 * precisa dizer "abriu", e nao escrever uma linha a cada GET.
 */
export const COURIER_PORTAL_SEEN_THROTTLE_MS = 60_000;

type HistoryRow = {
  id: string;
  code: string;
  neighborhood: string | null;
  status: string;
  dispatchedAt: Date | null;
  deliveredAt: Date | null;
  courierReportedDeliveredAt: Date | null;
  courierReportedReturnAt: Date | null;
  returnDueAt: Date | null;
  returnedAt: Date | null;
  distanceMeters: number | null;
  plannedLegMeters: number | null;
  returnDistanceMeters: number | null;
  totalTravelMeters: number | null;
  deliveryFeeCents: number | null;
  quotedFeeCents: number | null;
};

/**
 * O ESTADO DO VALOR DE UMA ENTREGA NO PORTAL (6.7, FIN07), com a mesma regra
 * do recibo (`remunerationOf`): a volta registrada fecha o km, entao antes
 * dela o valor e estimado. O acerto do dinheiro NAO entra aqui (P6).
 */
function payStateOf(
  row: Pick<HistoryRow, 'returnedAt'>,
  pay: CourierPayResult,
): CourierPortalPayState {
  if (!pay.calculado) return 'UNAVAILABLE';
  return row.returnedAt ? 'CALCULATED' : 'ESTIMATED';
}

type PayConfig = {
  payModel: CourierPayModel;
  payFixedCents: number | null;
  payPerKmCents: number | null;
  payPercentBps: number | null;
  payZoneCents: number[];
};

/**
 * O LINK DO ENTREGADOR — emissao no painel e o portal que ele abre.
 *
 * Duas metades, e a fronteira entre elas e o ponto deste arquivo:
 *
 *   - O PAINEL (autenticado) emite, renova e revoga o link. O token cru so
 *     existe na resposta da emissao; o banco guarda o hash. Como o token e
 *     derivado do id da linha com o segredo do ambiente, o segundo envio
 *     reconstroi o MESMO link — e o que ja esta na conversa do motoboy
 *     continua valendo.
 *   - O PORTAL (anonimo, atras do `CourierLinkGuard`) le a corrida e grava
 *     chegada, entrega, retorno relatado e posicao. Desde 19/09/2026,
 *     "Entreguei" marca DELIVERED/deliveredAt, mas nao escreve `settledAt`
 *     nem `returnedAt` e nao libera o entregador. Desde 26/09/2026 o mesmo
 *     toque pode levar a DECLARACAO de como o cliente pagou
 *     (`courierDeclared*`), e o relato da volta tambem carimba a corrida
 *     (`DeliveryRun`). Dinheiro, acerto e disponibilidade continuam sendo
 *     decisoes do operador autenticado, no recolhimento.
 *
 * Toda consulta carrega `tenantId` e `branchId` da corrida resolvida, nunca
 * da URL; a entrega de outro entregador da mesma filial recebe o mesmo 404 da
 * entrega inexistente.
 */
@Injectable()
export class CourierLinkService {
  private readonly logger = new Logger(CourierLinkService.name);
  private readonly journeys: CourierJourneyService;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly audit: AuditLogService,
    private readonly realtime: RealtimeService,
    private readonly delivery: DeliveryService,
    /*
     * As ocorrencias (Entregas V3 4.4/4.5): o aviso depois do commit. A
     * escrita e de `delivery-incident-write`, na transacao do comando.
     * `@Optional()` no FIM pelo contrato de construcao por posicao dos specs;
     * `grafo-de-injecao.spec.ts` confere a injecao real.
     */
    @Optional()
    private readonly incidents?: DeliveryIncidentService,
  ) {
    this.journeys = new CourierJourneyService(prisma);
  }

  setTracking(
    run: CourierRunContext,
    input: { enabled: boolean; consentVersion: string },
  ) {
    return this.journeys.setTracking(run, input);
  }

  readTracking(run: CourierRunContext) {
    return this.journeys.tracking(run);
  }

  readJourney(run: CourierRunContext, deliveryId: string) {
    return this.journeys.readJourney(run, deliveryId);
  }

  // ======================================================================
  // O PAINEL: emitir, consultar e revogar
  // ======================================================================

  /**
   * Garante um link VIVO para o entregador e devolve o que o operador manda.
   *
   * Cria a linha se nao ha nenhuma viva (ou se a ultima expirou/foi
   * revogada); se ha, renova `expiresAt` por mais 30 dias e conta o envio. O
   * token nao muda enquanto o link estiver vivo. `message` e o texto pronto
   * para o WhatsApp: filial, paradas em ordem (codigo + bairro) e o link na
   * ultima linha — sem preco e sem nome de cliente.
   */
  async issue(
    user: JwtPayload,
    courierId: string,
    via: CourierLinkVia = 'WA_ME',
    now: Date = new Date(),
  ) {
    const branchId = this.requireBranch(user);
    const courier = await this.findCourier(user.tenantId, branchId, courierId);
    if (!courier.isActive) {
      throw new ConflictException({
        code: 'COURIER_INACTIVE',
        message:
          'Este entregador está desativado. Reative o cadastro antes de mandar o link.',
      });
    }
    const origin = this.portalOrigin();
    const keyring = this.keyring();
    const expiresAt = new Date(now.getTime() + COURIER_LINK_TTL_MS);

    const live = await this.liveRun(user.tenantId, branchId, courier.id, now);
    let linkId: string;
    let token: string;
    let sentCount: number;
    if (live) {
      // O mesmo token de sempre, reconstruido do id. Se NENHUM segredo do
      // keyring reproduz o hash guardado (segredo rotacionado sem PREVIOUS,
      // ou linha antiga de token aleatorio), o link precisa trocar — e a
      // troca e explicita, com o hash novo gravado, nunca um link morto.
      const known = keyring.verification
        .map((secret) => derivedCourierLinkToken(live.id, secret))
        .find((candidate) => candidate.hash === live.tokenHash);
      const derived =
        known ?? derivedCourierLinkToken(live.id, keyring.current);
      const renewed = await this.prisma.courierRunToken.updateMany({
        where: {
          id: live.id,
          tenantId: user.tenantId,
          branchId,
          /*
           * A LINHA PRECISA CONTINUAR VIVA NA HORA DA ESCRITA.
           *
           * `liveRun` leu ha alguns milissegundos; entre a leitura e este
           * update outro operador pode ter revogado o link (celular perdido,
           * entregador desligado). Sem este predicado a renovacao empurrava
           * `expiresAt` numa linha REVOGADA sem limpar `revokedAt`: o operador
           * recebia um link para mandar no WhatsApp e o `CourierLinkGuard`
           * respondia 404 no primeiro toque. Revogado agora e `count === 0`, e
           * o caminho de `COURIER_LINK_CHANGED` manda tentar de novo — a
           * tentativa seguinte nao acha linha viva e EMITE OUTRO token, que e
           * a decisao que a revogacao pede.
           */
          revokedAt: null,
        },
        data: {
          tokenHash: derived.hash,
          expiresAt,
          sentAt: now,
          sentVia: via,
          sentCount: { increment: 1 },
        },
      });
      if (renewed.count !== 1) {
        throw new ConflictException({
          code: 'COURIER_LINK_CHANGED',
          message: 'O link deste entregador mudou. Tente de novo.',
        });
      }
      linkId = live.id;
      token = derived.token;
      sentCount = live.sentCount + 1;
    } else {
      linkId = randomUUID();
      const derived = derivedCourierLinkToken(linkId, keyring.current);
      await this.prisma.courierRunToken.create({
        data: {
          id: linkId,
          tenantId: user.tenantId,
          branchId,
          courierId: courier.id,
          tokenHash: derived.hash,
          expiresAt,
          sentAt: now,
          sentVia: via,
          sentCount: 1,
          createdBy: user.sub,
        },
      });
      token = derived.token;
      sentCount = 1;
    }

    const [branch, stops] = await Promise.all([
      this.prisma.branch.findFirst({
        where: { id: branchId, tenantId: user.tenantId },
        select: { name: true },
      }),
      this.prisma.deliveryOrder.findMany({
        where: {
          tenantId: user.tenantId,
          branchId,
          courierId: courier.id,
          status: { in: ['ASSIGNED', 'DISPATCHED'] },
        },
        select: { code: true, neighborhood: true, routeSeq: true },
        orderBy: [{ routeSeq: 'asc' }, { code: 'asc' }],
      }),
    ]);
    const href = `${origin}${courierLinkPath(token)}`;
    const message = courierLinkMessage({
      branchName: branch?.name ?? 'Sua loja',
      courierName: courier.name,
      stops: stops.map((stop) => ({
        code: stop.code,
        neighborhood: stop.neighborhood,
      })),
      href,
    });

    // So identificadores e contagens na trilha: o token e credencial e a
    // mensagem carrega o link — nenhum dos dois pode ficar em `AuditLog`.
    await this.audit.create({
      tenantId: user.tenantId,
      branchId,
      userId: user.sub,
      action: 'courier.link.sent',
      entity: 'CourierRunToken',
      entityId: linkId,
      metadata: {
        courierId: courier.id,
        sentVia: via,
        sentCount,
        expiresAt: expiresAt.toISOString(),
        stopsCount: stops.length,
        renewed: live !== null,
      },
    });

    return {
      href,
      expiresAt: expiresAt.toISOString(),
      message,
      sentAt: now.toISOString(),
      sentVia: via,
      sentCount,
    };
  }

  /** O estado do link, para a ficha do entregador. Nunca o token. */
  async status(user: JwtPayload, courierId: string, now: Date = new Date()) {
    const branchId = this.requireBranch(user);
    const courier = await this.findCourier(user.tenantId, branchId, courierId);
    const live = await this.liveRun(user.tenantId, branchId, courier.id, now);
    return {
      active: live !== null,
      expiresAt: live?.expiresAt.toISOString() ?? null,
      sentAt: live?.sentAt?.toISOString() ?? null,
      sentVia: live?.sentVia ?? null,
      sentCount: live?.sentCount ?? 0,
      lastSeenAt: live?.lastSeenAt?.toISOString() ?? null,
      lastPositionAt: live?.lastPositionAt?.toISOString() ?? null,
    };
  }

  /**
   * Revoga TODO link vivo do entregador. O proximo envio cria outro — com
   * outro id e, portanto, outro token: o link antigo morre de verdade.
   */
  async revoke(user: JwtPayload, courierId: string, now: Date = new Date()) {
    const branchId = this.requireBranch(user);
    const courier = await this.findCourier(user.tenantId, branchId, courierId);
    const revoked = await this.prisma.$transaction(async (tx) => {
      await lockCourierJourney(tx, {
        tenantId: user.tenantId,
        branchId,
        courierId: courier.id,
      });
      return tx.courierRunToken.updateMany({
        where: {
          tenantId: user.tenantId,
          branchId,
          courierId: courier.id,
          revokedAt: null,
        },
        data: { revokedAt: now, revokedBy: user.sub },
      });
    });
    await this.audit.create({
      tenantId: user.tenantId,
      branchId,
      userId: user.sub,
      action: 'courier.link.revoked',
      entity: 'Courier',
      entityId: courier.id,
      metadata: { revoked: revoked.count },
    });
    return { ok: true as const, revoked: revoked.count };
  }

  // ======================================================================
  // O PORTAL: ler e relatar
  // ======================================================================

  /**
   * A vista inteira do portal, com a REVISAO que a ordena (Entregas V3 3.1).
   *
   * ===== UM RETRATO SO =====
   *
   * A parte operacional — revisao, entregador, filial, paradas, historico,
   * corrida, ticket e conta — e lida numa transacao `RepeatableRead`: todas as
   * consultas veem o MESMO instante do banco. Antes eram seis consultas
   * soltas, e uma conta paga entre a leitura das paradas e a da conta saia na
   * vista como "cobrar R$ 50,80" ao lado de uma parada ja conferida — nenhuma
   * versao do mundo tinha as duas coisas juntas. Com o retrato, a
   * `sync.revision` que desce e EXATAMENTE a do conteudo: os gatilhos sobem a
   * revisao no COMMIT de quem escreveu, e o retrato ve o commit inteiro
   * (conteudo e revisao) ou nada dele. Uma leitura que comecou depois mas leu
   * um estado anterior carrega a revisao anterior, e a tela a descarta
   * (V3-SYN03).
   *
   * O tracking fica fora do retrato de proposito: GPS evolui separado
   * (V3-SYN09) e tem a sua propria regua (`trackingRevision`).
   *
   * ===== NUNCA DENTRO DE UMA TRANSACAO AMBIENTE =====
   *
   * Dentro do kernel de idempotencia, `$transaction` reaproveitaria o tx do
   * comando (ReadCommitted) e leria a escrita do proprio comando ANTES de o
   * gatilho subir a revisao, que so sobe no COMMIT: conteudo novo com revisao
   * velha, exatamente a mentira que a revisao existe para impedir. As
   * respostas de POST leem a vista DEPOIS do commit (ver `command` no
   * controller), e este metodo recusa ser chamado de outro jeito.
   *
   * `lastSeenAt` e gravado DEPOIS do retrato, fora dele e com teto de uma
   * escrita por minuto: presenca nao e projecao, e uma escrita por GET era
   * uma linha a mais no WAL a cada abertura da tela.
   */
  async readRun(
    run: CourierRunContext,
    now: Date = new Date(),
  ): Promise<CourierPortalView> {
    if (this.prisma.hasAmbientTransaction()) {
      throw internalError(
        'COURIER_PORTAL_READ_INSIDE_TRANSACTION',
        'A vista do portal e lida depois do commit, nunca dentro da transacao de um comando.',
      );
    }
    const [snapshot, tracking] = await Promise.all([
      this.readPortalSnapshot(run, now),
      this.journeys.tracking(run),
    ]);
    const {
      revision,
      courier,
      branch,
      active,
      closed,
      runs,
      activeRun,
      progressRun,
      removed,
      planRow,
      tickets,
      bills,
      brandOrders,
      brands,
      door,
      incidents,
    } = snapshot;
    // Entregador apagado ou desativado depois do envio: o link morre com o
    // mesmo 404 do token inexistente.
    if (!courier || !courier.isActive || !branch) {
      throw new NotFoundException('Link não encontrado');
    }

    await this.markSeen(run, now);
    await this.stampFetchedInstructions(run, incidents, now);

    const ticketByOrder = new Map(tickets.map((row) => [row.orderId, row]));
    const billByOrder = new Map(bills.map((row) => [row.orderId, row]));
    const brandNameOf = new Map(brands.map((row) => [row.id, row.name]));
    const brandByOrder = new Map(
      brandOrders.map((row) => [row.id, brandNameOf.get(row.brandId ?? '')]),
    );

    /*
     * UMA SAIDA FISICA NA TELA (3.4, V3-RUN01): as paradas da corrida ativa —
     * ou as atribuidas, quando nada saiu — e, a parte, a reserva da proxima
     * saida. Parada de outra saida nao entra, nem na lista nem na volta.
     */
    const split = splitPortalStops(active, runs, activeRun);
    const origin =
      branch.latitude != null && branch.longitude != null
        ? { latitude: branch.latitude, longitude: branch.longitude }
        : null;
    // A TENTATIVA ENCERRADA vem da ocorrencia que a autorizou (4.5): e ela que
    // o gatilho da revisao observa, nao a coluna da entrega.
    const incidentsOf = (deliveryId: string) =>
      incidents.byStop.get(deliveryId) ?? [];
    const withAttempt = split.stops.map((row) => ({
      ...row,
      attemptEndedAt: attemptEndedAtOf(incidentsOf(row.id)),
      openIncident: hasOpenGoodsIncident(incidentsOf(row.id)),
    }));
    const view = buildCourierRunView({
      courierName: courier.name,
      origin,
      deliveries: withAttempt,
    });
    const byId = new Map(split.stops.map((row) => [row.id, row]));
    const stops: CourierPortalStop[] = view.stops.map((stop) => {
      const row = byId.get(stop.deliveryId);
      return {
        deliveryId: stop.deliveryId,
        code: stop.code,
        sequence: stop.sequence,
        status: stop.status,
        // O portal tem teto exato de JS: a marca vai no texto que ele ja mostra.
        customerName:
          row?.orderId && brandByOrder.get(row.orderId)
            ? `${stop.customerName} · ${brandByOrder.get(row.orderId)}`
            : stop.customerName,
        address: stop.addressLine,
        neighborhood: stop.neighborhood,
        phone: stop.phone,
        lat: journeyCoordinate(row?.latitude, row?.longitude)?.lat ?? null,
        lng: journeyCoordinate(row?.latitude, row?.longitude)?.lng ?? null,
        note: row?.orderId
          ? [
              ticketByOrder.get(row.orderId)?.customerNote,
              ticketByOrder.get(row.orderId)?.addressReference,
            ]
              .filter(Boolean)
              .join(' · ') || null
          : null,
        dispatchedAt: row?.dispatchedAt?.toISOString() ?? null,
        items: readItemLines(row?.items),
        payment: this.stopDoorPayment(
          row,
          row?.orderId ? ticketByOrder.get(row.orderId) : undefined,
          row?.orderId ? billByOrder.get(row.orderId) : undefined,
          door,
          branch.settings,
        ),
        arrivedAt: stop.arrivedAt,
        courierReportedDeliveredAt: stop.courierReportedDeliveredAt,
        deliveredAt: stop.deliveredAt,
        settled: row?.settledAt != null,
        // A MESMA frase do painel e da baixa, importada em vez de repetida:
        // tres copias da mesma pergunta sao tres chances de discordarem, e
        // quem paga a discordancia e o motoboy parado na porta.
        requiresCode: row ? codigoPendente(row) : false,
        canArrive: stop.canArrive,
        canDeliver: stop.canDeliver,
        attempt: { runId: row?.runId ?? null, no: row?.attemptNo ?? 0 },
        incidents: incidentsOf(stop.deliveryId).map(courierIncidentView),
        returningGoods: stop.returningGoods,
        attemptEndedAt: stop.attemptEndedAt,
      };
    });
    const departureRunId = split.departure?.runId ?? null;
    const runIncidents = incidents.runLevel.filter(
      (row) => departureRunId !== null && row.runId === departureRunId,
    );

    const payConfig: PayConfig = {
      payModel: courier.payModel,
      payFixedCents: courier.payFixedCents,
      payPerKmCents: courier.payPerKmCents,
      payPercentBps: courier.payPercentBps,
      payZoneCents: courier.payZoneCents,
    };
    const regionalization = {
      locale: branch.locale,
      currency: branch.currency,
    };
    const payFor = (row: HistoryRow): CourierPayResult =>
      courierPayForDelivery(
        payConfig,
        {
          totalTravelMeters: row.totalTravelMeters,
          outboundMeters: row.distanceMeters ?? row.plannedLegMeters,
          deliveryFeeCents: row.deliveryFeeCents,
          quotedFeeCents: row.quotedFeeCents,
        },
        branch.deliveryConfig as DeliveryConfig | null,
        regionalization,
      );
    const localDay = resolveBranchDateRange({ timeZone: branch.timezone, now });
    // As entregas de hoje ja feitas mas ainda nao retornadas estao em
    // `active` E em `closed` (status DELIVERED nos dois): o mapa por id
    // impede que contem duas vezes.
    const closedById = new Map(closed.map((row) => [row.id, row]));
    const period = (since: Date): CourierPortalPeriod => {
      const delivered = [...closedById.values()].filter(
        (row) => row.deliveredAt && row.deliveredAt >= since,
      );
      /*
       * "EU AVISEI E A LOJA AINDA NAO CONFERIU" — e essa pergunta e de
       * ACERTO, nao de status.
       *
       * Este contador existe exatamente para o estado que o toque do motoboy
       * cria. Enquanto ele perguntava por `DISPATCHED`, a resposta virou zero
       * permanente no mesmo commit em que o toque passou a gravar `DELIVERED`:
       * a conjuncao nunca mais casaria, sem erro nenhum, e o numero que o
       * entregador le no proprio bolso para saber o que esta pendente com a
       * loja sumiria em silencio.
       */
      const reported = active.filter(
        (row) =>
          row.settledAt === null &&
          row.courierReportedDeliveredAt !== null &&
          row.courierReportedDeliveredAt >= since,
      ).length;
      const meters = delivered.reduce(
        (sum, row) => sum + travelledMeters(row),
        0,
      );
      const pays = delivered.map(payFor);
      const total = courierPayTotal(pays);
      return {
        delivered: delivered.length,
        reported,
        estimated: delivered.filter(
          (row, index) => payStateOf(row, pays[index]) === 'ESTIMATED',
        ).length,
        km: kilometres(meters),
        pay: { model: courier.payModel, ...total },
      };
    };

    /*
     * O QUE A LOJA JA FECHOU, nas ultimas duas horas.
     *
     * A consulta de paradas (`active`) so traz `DELIVERED` com `returnedAt`
     * nulo — por construcao, a confirmacao do operador nunca chegava a vista.
     * Estas linhas ja vieram em `closed`: filtra-las custa zero consulta e
     * nenhuma PII a mais (`HISTORY_SELECT` nao tem nome, telefone nem
     * endereco), e so alimentam `readReturnState`, nunca as paradas.
     *
     * Desde o 6.7 (`closed` segue a entrega, nao o acerto) entra aqui tambem a
     * volta registrada com o dinheiro PENDENTE (recolhida com acerto
     * pendente, ou a volta confirmada antes da baixa): a presenca dele e fato
     * da loja, e a tela diz "retorno confirmado" ao lado do bloco do acerto
     * pendente (`run.settlement`) — nunca "encerrada" nem "pago".
     */
    const justReturned = closed.filter(
      (row) =>
        row.returnedAt !== null &&
        row.returnedAt.getTime() >= now.getTime() - RETURN_CONFIRMED_WINDOW_MS,
    );
    // Para onde a corrida vai agora (5.3) e o que a loja tirou dela: a mesma
    // conta alimenta a corrida e o aviso de rota atualizada (5.7).
    // A tentativa encerrada (4.5) sai da ocorrencia, como nas paradas acima:
    // a parada que volta com a comida nao e a proxima nem segura a volta.
    const progress = portalRunProgress(active, removed, progressRun, (id) =>
      attemptEndedAtOf(incidentsOf(id)),
    );

    return {
      serverNow: now.toISOString(),
      positionFreshMinutes: Math.round(COURIER_POSITION_FRESH_MS / 60_000),
      capabilities: { doorPaymentV2: true, incidents: true },
      courier: { name: courier.name, status: courier.status },
      tracking,
      branch: {
        name: branch.name,
        phone: branch.publicStoreContactPhone,
        timezone: branch.timezone,
        address: branch.addressLabel,
        lat: journeyCoordinate(branch.latitude, branch.longitude)?.lat ?? null,
        lng: journeyCoordinate(branch.latitude, branch.longitude)?.lng ?? null,
      },
      run: {
        stops,
        remaining: view.remaining,
        incidents: runIncidents.map(courierIncidentView),
        goodsToReturn: goodsToReturnView(incidents),
        settlement: settlementView(incidents),
        // A volta e a DESTA saida: com uma na tela, as paradas dela (sempre
        // ha uma aberta); sem nenhuma, a confirmacao recente da loja. O
        // "Voltei" relaxado (4.5) le a tentativa encerrada e a ocorrencia
        // aberta de cada parada.
        ...readReturnState(
          split.departure ? withAttempt : [...withAttempt, ...justReturned],
          now,
        ),
        ...runIdentityView(split.departure),
        // Para onde a corrida vai agora (5.3): a referencia da corrida da
        // saida na tela — ou, sem nenhuma, da corrida ativa (V3-RUN07b).
        ...progress,
      },
      reservation: reservationView(split.reservation, courier.name, origin),
      planUpdate: planUpdateView(progressRun, planRow, progress.removedStops),
      today: period(localDay.startAt),
      period: {
        days7: period(new Date(now.getTime() - 7 * DAY_MS)),
        days30: period(new Date(now.getTime() - 30 * DAY_MS)),
      },
      history: closed.slice(0, HISTORY_ROWS).map((row) => {
        const pay = payFor(row);
        return {
          deliveryId: row.id,
          code: row.code,
          neighborhood: row.neighborhood,
          dispatchedAt: row.dispatchedAt?.toISOString() ?? null,
          deliveredAt: row.deliveredAt?.toISOString() ?? null,
          km: kilometres(travelledMeters(row)),
          kmIncludesReturn:
            row.totalTravelMeters != null || row.returnDistanceMeters != null,
          payCents: pay.calculado ? pay.cents : null,
          payReason: pay.calculado ? null : pay.motivo,
          payState: payStateOf(row, pay),
        };
      }),
      // O canal de mudancas existe nesta API (3.6): a tela pode liga-lo.
      sync: { revision, channel: COURIER_PORTAL_CHANNEL_VERSION },
    };
  }

  /**
   * O RETRATO: revisao e conteudo operacional na mesma transacao
   * `RepeatableRead` (ver `readRun`). A revisao e a PRIMEIRA leitura — e ela
   * que fixa o instante do retrato — e todas as outras consultas saem do
   * mesmo `tx`, escopadas por tenant e filial, sem `include` (o guard de
   * runtime do Prisma so inspeciona linhas de topo).
   */
  private readPortalSnapshot(run: CourierRunContext, now: Date) {
    return this.prisma.$transaction(
      async (tx) => {
        const revisionRow = await tx.courierPortalRevision.findFirst({
          where: {
            tenantId: run.tenantId,
            branchId: run.branchId,
            courierId: run.courierId,
          },
          select: { revision: true },
        });
        const [courier, branch, active, closed] = await Promise.all([
          tx.courier.findFirst({
            where: {
              id: run.courierId,
              tenantId: run.tenantId,
              branchId: run.branchId,
            },
            select: COURIER_PORTAL_COURIER_SELECT,
          }),
          tx.branch.findFirst({
            where: { id: run.branchId, tenantId: run.tenantId },
            select: COURIER_PORTAL_BRANCH_SELECT,
          }),
          tx.deliveryOrder.findMany({
            where: {
              tenantId: run.tenantId,
              branchId: run.branchId,
              courierId: run.courierId,
              OR: [
                { status: { in: ['ASSIGNED', 'DISPATCHED'] } },
                { status: 'DELIVERED', returnedAt: null },
              ],
            },
            select: COURIER_PORTAL_STOP_SELECT,
          }),
          tx.deliveryOrder.findMany({
            where: {
              tenantId: run.tenantId,
              branchId: run.branchId,
              courierId: run.courierId,
              /*
               * A ENTREGA FEITA, NAO A ACERTADA (Entregas V3 6.7, FIN07).
               *
               * Ate o 6.7 esta consulta exigia `settledAt`: so contava — e so
               * dava valor a — a entrega que a loja ja tinha conferido, com
               * medo de um numero "nascido do bolso de quem vai receber". O
               * preco era o ganho dele refem do caixa (a corrida com o acerto
               * pendente sumia do bolso dele) e duas coortes para a mesma
               * pergunta: a Central paga pela hora da PORTA. O que protege o
               * numero agora e o ESTADO de cada linha (`payState`): estimado
               * ate a volta registrada, calculado depois — e nunca "pago".
               * O dinheiro da loja mora em outro bloco, o recibo (6.6).
               */
              status: 'DELIVERED',
              deliveredAt: { gte: new Date(now.getTime() - 30 * DAY_MS) },
            },
            select: COURIER_PORTAL_HISTORY_SELECT,
            orderBy: [{ deliveredAt: 'desc' }, { id: 'asc' }],
            take: PERIOD_ROWS,
          }),
        ]);

        // As CORRIDAS das paradas abertas, no mesmo retrato: e a fase delas
        // que escolhe a saida na tela (3.4).
        const runIds = [
          ...new Set(
            active
              .map((row) => row.runId)
              .filter((value): value is string => value !== null),
          ),
        ];
        const runs =
          runIds.length === 0
            ? []
            : await tx.deliveryRun.findMany({
                where: {
                  id: { in: runIds },
                  tenantId: run.tenantId,
                  branchId: run.branchId,
                  courierId: run.courierId,
                },
                select: COURIER_PORTAL_RUN_SELECT,
              });
        // QUAL corrida esta na rua e a pergunta do 5.1: a mesma leitura do
        // despacho e da liberacao, no mesmo retrato (`activeRunOf`).
        const runStates = await readCourierRunStates(
          tx,
          run.tenantId,
          run.branchId,
          [run.courierId],
        );
        const activeRun = activeRunOf(
          run.courierId,
          runStates.runs,
          runStates.latestDispatchedAt,
        );
        /*
         * A CORRIDA DA REFERENCIA (Entregas V3 5.3 sobre o 3.4): a da saida na
         * tela; sem saida nenhuma na tela, a corrida ativa — tudo cancelado na
         * rua (V3-RUN07b) nao deixa parada aberta, mas a corrida continua
         * RETURNING ate a presenca. Saida legada: nenhuma.
         */
        const shown = splitPortalStops(active, runs, activeRun).departure;
        const progressRunId = shown ? shown.runId : (activeRun?.runId ?? null);
        const progressRun =
          progressRunId === null
            ? null
            : (runs.find((row) => row.id === progressRunId) ??
              (await tx.deliveryRun.findFirst({
                where: {
                  id: progressRunId,
                  tenantId: run.tenantId,
                  branchId: run.branchId,
                  courierId: run.courierId,
                },
                select: COURIER_PORTAL_RUN_SELECT,
              })));
        // As paradas que a loja tirou DESTA corrida na rua (canceladas
        // depois da saida): so codigo e bairro descem.
        const removed =
          progressRunId === null
            ? []
            : await tx.deliveryOrder.findMany({
                where: {
                  tenantId: run.tenantId,
                  branchId: run.branchId,
                  courierId: run.courierId,
                  runId: progressRunId,
                  status: 'CANCELLED',
                  dispatchedAt: { not: null },
                },
                select: COURIER_PORTAL_REMOVED_SELECT,
                orderBy: [{ dispatchedAt: 'desc' }, { id: 'asc' }],
                take: REMOVED_STOP_ROWS,
              });
        // A ROTA ATUALIZADA (5.7): a revisao aplicada em vigor, quando a loja
        // publicou uma depois da saida.
        const planRow =
          progressRun && progressRun.planRevision > 1
            ? await tx.deliveryRunPlanRevision.findFirst({
                where: {
                  tenantId: run.tenantId,
                  branchId: run.branchId,
                  runId: progressRun.id,
                  state: 'APPLIED',
                  revision: progressRun.planRevision,
                },
                select: COURIER_PORTAL_PLAN_SELECT,
              })
            : null;

        /*
         * COMO CADA PARADA PAGA (decisao do dono, 18/09/2026). O troco
         * PROMETIDO e a intencao de pagamento moram no ticket do pedido
         * publico; o que falta da conta mora na `Bill`. DUAS consultas
         * separadas, escopadas por tenant+filial, e nenhum `include` — a mesma
         * regra do storefront, aplicada aqui por convencao.
         */
        const orderIds = active
          .map((row) => row.orderId)
          .filter((value): value is string => value !== null);
        const [tickets, bills, brandOrders, brands] =
          orderIds.length === 0
            ? [[], [], [], []]
            : await Promise.all([
                tx.publicOrderTicket.findMany({
                  where: {
                    tenantId: run.tenantId,
                    branchId: run.branchId,
                    orderId: { in: orderIds },
                  },
                  select: COURIER_PORTAL_TICKET_SELECT,
                }),
                tx.bill.findMany({
                  where: {
                    tenantId: run.tenantId,
                    branchId: run.branchId,
                    orderId: { in: orderIds },
                  },
                  select: COURIER_PORTAL_BILL_SELECT,
                }),
                tx.order.findMany({
                  where: {
                    tenantId: run.tenantId,
                    branchId: run.branchId,
                    id: { in: orderIds },
                    brandId: { not: null },
                  },
                  select: { id: true, brandId: true },
                }),
                tx.brand.findMany({
                  where: { tenantId: run.tenantId, branchId: run.branchId },
                  select: { id: true, name: true },
                }),
              ]);
        /*
         * A PORTA (Entregas V3 4.2), no MESMO retrato: a origem dos pedidos,
         * a cobranca dos tickets sem conta com intencao online (a unica
         * consulta de cobranca da vista, PAY05) e as declaracoes das paradas.
         * As chaves da filial vieram na leitura da filial.
         */
        // AS OCORRENCIAS (Entregas V3 4.5), no MESMO retrato: as da tentativa
        // de cada parada, as de nivel corrida, a comida que volta e o acerto
        // pendente de uma corrida ja recolhida.
        const incidents = await readPortalIncidentsWithin(tx, run, {
          stops: active.map((row) => ({
            id: row.id,
            attemptNo: row.attemptNo,
          })),
          runIds,
          now,
        });
        const billOrders = new Set(bills.map((bill) => bill.orderId));
        const door = await readDoorPaymentFacts(tx, run, {
          orderIds,
          chargeOrderIds: tickets
            .filter(
              (ticket) =>
                ticket.orderId !== null &&
                needsTicketCharges(ticket, billOrders.has(ticket.orderId)),
            )
            .map((ticket) => ticket.orderId as string),
          deliveryIds: active.map((row) => row.id),
        });
        return {
          revision: revisionRow?.revision ?? 0,
          courier,
          branch,
          active,
          closed,
          runs,
          activeRun,
          progressRun,
          removed,
          planRow,
          tickets,
          bills,
          brandOrders,
          brands,
          door,
          incidents,
        };
      },
      {
        isolationLevel: 'RepeatableRead',
        maxWait: 5_000,
        timeout: 10_000,
      },
    );
  }

  /**
   * "RECEBIDA NO CELULAR" (Entregas V3 4.5, INC04): a instrucao que esta
   * leitura entregou ganha `instructionFetchedAt`, fora do retrato e so onde
   * ainda e nulo — a leitura comum nao escreve nada. A Central fica sabendo
   * pelo aviso; a revisao do portal nao se move (sem laco).
   */
  private async stampFetchedInstructions(
    run: CourierRunContext,
    incidents: Awaited<ReturnType<typeof readPortalIncidentsWithin>>,
    now: Date,
  ) {
    const withInstruction = [
      ...[...incidents.byStop.values()].flat(),
      ...incidents.runLevel,
    ]
      .filter((row) => row.instructionAt !== null)
      .map((row) => row.id);
    if (withInstruction.length === 0) return;
    const notices = await stampInstructionFetched(
      this.prisma,
      run,
      withInstruction,
      now,
    );
    await this.incidents?.notify(
      { tenantId: run.tenantId, branchId: run.branchId },
      notices,
    );
  }

  /**
   * "Abriu o portal" — no maximo uma escrita por minuto por link, e nunca
   * voltando no tempo (a leitura de um relogio mais antigo nao apaga a
   * presenca mais nova). Fora do retrato: presenca nao e projecao, e esta
   * coluna nao sobe a revisao (V3-SYN09).
   */
  private async markSeen(run: CourierRunContext, now: Date) {
    await this.prisma.courierRunToken.updateMany({
      where: {
        id: run.linkId,
        tenantId: run.tenantId,
        branchId: run.branchId,
        OR: [
          { lastSeenAt: null },
          {
            lastSeenAt: {
              lt: new Date(now.getTime() - COURIER_PORTAL_SEEN_THROTTLE_MS),
            },
          },
        ],
      },
      data: { lastSeenAt: now },
    });
  }

  /**
   * A PORTA DE UMA PARADA NA VISTA (Entregas V3 4.2): `doorPaymentView` sobre
   * as linhas do retrato. `runCollectedAt` e nulo de proposito: a parada so
   * esta na vista enquanto `returnedAt` e nulo, e o recolhimento carimba o
   * retorno de toda parada entregue — o comando de correcao le a corrida sob a
   * trava de qualquer jeito.
   */
  private stopDoorPayment(
    row:
      | (Parameters<typeof doorPaymentView>[0]['row'] & {
          id: string;
          orderId: string | null;
          attemptNo: number;
        })
      | undefined,
    ticket: Parameters<typeof doorPaymentView>[0]['ticket'],
    bill: Parameters<typeof doorPaymentView>[0]['bill'],
    door: Awaited<ReturnType<typeof readDoorPaymentFacts>>,
    settings: DoorPaymentSettings | null,
  ): DoorPaymentView {
    const orderId = row?.orderId ?? null;
    return doorPaymentView({
      row,
      ticket,
      bill,
      ticketCharges: orderId ? door.charges.get(orderId) : undefined,
      declaration: row
        ? declarationOfAttempt(door.declarations.get(row.id), row.attemptNo)
        : null,
      policy: policyForStop({
        order: orderId ? door.orders.get(orderId) : null,
        hasBill: bill !== undefined,
        settings,
        release: doorPaymentRelease((key) => this.config.get(key)),
      }),
      runCollectedAt: null,
    });
  }

  /**
   * A ultima posicao fica na linha do link. Com autorizacao separada e
   * versionada, amostras precisas tambem alimentam a trilha limitada; sem
   * ela, nenhum trajeto e guardado. Distancia observada nunca muda dinheiro.
   *
   * ===== POR QUE ESTA ROTA NAO DEVOLVE A VISTA (18/09/2026) =====
   *
   * A batida chega DUAS VEZES POR MINUTO enquanto a pagina do motoboy esta
   * aberta, por entregador. Devolver a vista fazia cada batida disparar
   * `readRun`: seis consultas, tres periodos sobre ate mil linhas com calculo
   * de remuneracao POR LINHA e mais cinquenta do historico — perto de tres mil
   * calculos de pagamento para gravar duas coordenadas. A tela ja recarrega a
   * vista no seu proprio ritmo; o que ela precisa desta resposta e so o
   * relogio do servidor, que e quem decide "atrasado".
   */
  async reportPosition(
    run: CourierRunContext,
    input: {
      lat: unknown;
      lng: unknown;
      accuracyMeters?: unknown;
      recordedAt?: unknown;
    },
    now: Date = new Date(),
  ): Promise<CourierPositionReceipt> {
    const position = usableCourierPositionSample(input, now);
    if (!position) {
      throw new BadRequestException({
        code: 'COURIER_POSITION_UNUSABLE',
        message: 'Posição inválida.',
      });
    }
    const liveLink = {
      id: run.linkId,
      courierId: run.courierId,
      revokedAt: null,
      expiresAt: { gt: now },
      courier: { isActive: true },
    } satisfies Prisma.CourierRunTokenWhereInput;
    // Compare-and-set in the database: network completion order cannot move
    // the courier back to an older fix, even across concurrent API replicas.
    const updated = await this.prisma.courierRunToken.updateMany({
      where: {
        ...liveLink,
        tenantId: run.tenantId,
        branchId: run.branchId,
        OR: [{ lastPositionAt: null }, { lastPositionAt: { lt: position.at } }],
      },
      data: {
        lastLatitude: position.latitude,
        lastLongitude: position.longitude,
        lastPositionAt: position.at,
        lastSeenAt: now,
      },
    });
    if (updated.count !== 1) {
      // An old/repeated sample is harmless, but a revoked or expired link is
      // still unauthorized if it changed after the public guard ran.
      const active = await this.prisma.courierRunToken.findFirst({
        where: {
          ...liveLink,
          tenantId: run.tenantId,
          branchId: run.branchId,
        },
        select: { id: true },
      });
      if (!active) throw new NotFoundException('Link não encontrado');
      return { ok: true, serverNow: now.toISOString(), accepted: false };
    }
    this.emit(run, 'courier.position', {
      courierId: run.courierId,
      lat: position.latitude,
      lng: position.longitude,
      at: position.at.toISOString(),
    });
    // The live pin is already persisted and announced. Optional history must
    // not turn that success into an error or suppress the realtime update.
    try {
      await this.journeys.record(run, input, now);
    } catch (error) {
      this.logger.warn(
        JSON.stringify({
          event: 'courier_position_trace_failed',
          ...safeErrorDescriptor(error),
        }),
      );
    }
    return { ok: true, serverNow: now.toISOString() };
  }

  /**
   * "Cheguei": grava `arrivedAt` (e o ponto, quando ha posicao conhecida) UMA
   * vez. O toque repetido nao reescreve a hora — e a unica medida nova que a
   * tela produz.
   *
   * REPETICAO E CONTRADICAO NAO SAO A MESMA COISA, e um `if` unico as
   * confundia: quando a parada ja tinha "Entreguei" relatado, o relato caia
   * fora do bloco, nao gravava, nao chamava `announceCourierReport` e ainda
   * assim devolvia 200 com a vista. Nada mudava no painel (nao havia evento) e
   * nada era dito no celular (a resposta era sucesso) — o relato sumia entre
   * os dois. Agora os dois casos se separam:
   *
   *   - `arrivedAt` JA gravado: repeticao legitima (o dedo tocou duas vezes a
   *     mesma coisa, ou a vista do celular atrasou). Devolve a vista, como
   *     antes, mesmo que "Entreguei" ja tenha vindo depois.
   *   - `courierReportedDeliveredAt` gravado SEM chegada: contradicao — a
   *     parada foi entregue sem nunca ter sido "alcancada", e o servidor nao
   *     tem onde guardar essa chegada. Recusa com 409 e codigo proprio, o
   *     mesmo desenho de `reportReturn` com `COURIER_RUN_STOPS_PENDING`.
   *
   * O TOQUE DUPLO POR REDE LENTA NAO CHEGA AQUI DUAS VEZES: a chave do portal
   * e deterministica (`courier.arrived.<deliveryId>`, em
   * `apps/menu/src/courier/api.ts`) e o kernel de idempotencia responde o
   * replay relendo a vista, sem reentrar neste metodo. O 409 so aparece para
   * um "Cheguei" genuinamente fora de ordem.
   *
   * DEVOLVE SO O DESFECHO (Entregas V3 3.1): quem monta a vista e o controller,
   * DEPOIS do commit — lida aqui dentro, ela sairia com a revisao de antes do
   * proprio toque. `applied` quando a chegada nasceu agora; `already-applied`
   * na repeticao (ou numa parada que nao esta na rua).
   *
   * A TENTATIVA (3.3): o toque que disse outra tentativa e recusado antes de
   * qualquer escrita (`assertCurrentAttempt`), e o CAS so grava na tentativa
   * que a guarda conferiu.
   */
  async reportArrived(
    run: CourierRunContext,
    deliveryId: string,
    now: Date = new Date(),
    identity: CourierCommandIdentity = {},
  ): Promise<CourierCommandReport> {
    const delivery = await this.findOwnDelivery(run, deliveryId);
    assertCurrentAttempt(delivery, identity);
    if (delivery.arrivedAt === null && delivery.courierReportedDeliveredAt) {
      throw new ConflictException({
        code: 'COURIER_RUN_STOP_ALREADY_REPORTED',
        message:
          'Esta parada já foi relatada como entregue; "Cheguei" não se aplica mais a ela.',
      });
    }
    if (
      delivery.status === 'DISPATCHED' &&
      delivery.arrivedAt === null &&
      delivery.courierReportedDeliveredAt === null
    ) {
      const link = await this.prisma.courierRunToken.findFirst({
        where: {
          id: run.linkId,
          tenantId: run.tenantId,
          branchId: run.branchId,
        },
        select: {
          lastLatitude: true,
          lastLongitude: true,
          lastPositionAt: true,
        },
      });
      const positionAge = link?.lastPositionAt
        ? now.getTime() - link.lastPositionAt.getTime()
        : Number.POSITIVE_INFINITY;
      const arrivalPosition: JourneyCoordinate | null =
        positionAge >= 0 && positionAge <= COURIER_POSITION_FRESH_MS
          ? journeyCoordinate(link?.lastLatitude, link?.lastLongitude)
          : null;
      const updated = await this.prisma.deliveryOrder.updateMany({
        where: {
          id: delivery.id,
          tenantId: run.tenantId,
          branchId: run.branchId,
          courierId: run.courierId,
          status: 'DISPATCHED',
          arrivedAt: null,
          attemptNo: delivery.attemptNo,
        },
        data: {
          arrivedAt: now,
          arrivedLatitude: arrivalPosition?.lat ?? null,
          arrivedLongitude: arrivalPosition?.lng ?? null,
        },
      });
      if (updated.count === 1) {
        await this.touch(run, now);
        this.delivery.announceCourierReport(
          run.tenantId,
          run.branchId,
          delivery.id,
        );
        return { outcome: 'applied' };
      }
    }
    return { outcome: 'already-applied' };
  }

  /**
   * O MOTOBOY DIGITA O CODIGO QUE O CLIENTE LEU NA PORTA.
   *
   * ROTA PROPRIA, E ISSO NAO E ARRUMACAO: o codigo NAO PODE viajar no corpo do
   * "Entreguei". Aquele toque passa pelo kernel de idempotencia com uma chave
   * deterministica do proprio celular (`courier.delivered.<id>`), e o kernel
   * recusa a mesma chave com corpo diferente. Um digito errado prenderia a
   * entrega: a segunda tentativa levaria 409 de idempotencia em vez de "codigo
   * errado, tente de novo", e o codigo trancaria justamente a entrega
   * legitima. A rota propria tem recibo como as irmas (o interceptor global
   * exige politica em toda mutacao), so que com chave SORTEADA a cada envio:
   * cada "Conferir" e um comando novo, e errar volta a ser so errar.
   *
   * ESTE METODO LANCA, e quem chama e que decide o que fazer com a excecao. O
   * controlador do portal NAO deixa a recusa subir de dentro da transacao do
   * kernel — se deixasse, o rollback levaria junto o `deliveryCodeAttempts`
   * que a linha abaixo acabou de cobrar, e o contador nunca sairia de zero.
   * Ver `CourierCodeRefusal` em `courier-link-public.controller.ts`.
   *
   * O CONTADOR E POR ENTREGA E FALHA FECHADO. O limite de 20/min do Throttler
   * e por ORIGEM, e o proprio `CheckoutAttemptGuard` desta casa documenta que
   * rotacao de IP o derrota: contra seis digitos ele nao e protecao. O CAS
   * incrementa a tentativa ANTES de responder, na mesma escrita que a consome,
   * e quando ele afeta zero linhas a resposta e recusa — nunca "deixa passar
   * porque o banco nao respondeu".
   *
   * O ACERTO devolve o desfecho (Entregas V3 3.1): `applied` quando esta
   * conferencia gravou `deliveryCodeVerifiedAt`; `already-applied` quando nao
   * havia o que conferir ou outro toque conferiu no mesmo instante.
   *
   * A TENTATIVA (3.3) e conferida antes do codigo: um "Conferir" de uma saida
   * anterior recebe o 409 da tentativa velha e NAO gasta uma das cinco
   * tentativas da saida atual. Os dois CAS so escrevem na tentativa conferida.
   */
  async verifyDeliveryCode(
    run: CourierRunContext,
    deliveryId: string,
    codigoDigitado: string,
    now: Date = new Date(),
    identity: CourierCommandIdentity = {},
  ): Promise<{
    ok: true;
    restantes: number;
    outcome: CourierCommandOutcome;
  }> {
    const delivery = await this.findOwnDelivery(run, deliveryId);
    assertCurrentAttempt(delivery, identity);

    // Ja liberada pela loja, ja conferida, ou nunca exigiu: a tela nao deveria
    // ter chegado aqui, e responder "ok" e mais honesto que inventar um erro.
    if (
      delivery.deliveryCode === null ||
      delivery.deliveryCodeVerifiedAt !== null ||
      delivery.deliveryCodeWaivedAt !== null
    ) {
      return {
        ok: true as const,
        restantes: MAX_TENTATIVAS,
        outcome: 'already-applied',
      };
    }

    if (delivery.deliveryCodeAttempts >= MAX_TENTATIVAS) {
      throw new ConflictException({
        code: 'DELIVERY_CODE_LOCKED',
        message:
          'As tentativas acabaram. Peça para a loja liberar esta entrega.',
      });
    }

    const digitado = normalizarCodigoDigitado(codigoDigitado);
    if (codigoConfere(digitado, delivery.deliveryCode)) {
      const aceito = await this.prisma.deliveryOrder.updateMany({
        where: {
          id: delivery.id,
          tenantId: run.tenantId,
          branchId: run.branchId,
          courierId: run.courierId,
          deliveryCodeVerifiedAt: null,
          attemptNo: delivery.attemptNo,
        },
        data: { deliveryCodeVerifiedAt: now },
      });
      // Perder esta corrida significa que outro toque ja conferiu o MESMO
      // codigo no mesmo instante: o resultado e o mesmo, e recusar seria
      // inventar um erro onde houve sucesso.
      if (aceito.count === 0 && delivery.deliveryCodeVerifiedAt === null) {
        this.logger.warn(
          `Codigo conferido em corrida dupla (delivery=${delivery.id})`,
        );
      }
      this.delivery.announceCourierReport(
        run.tenantId,
        run.branchId,
        delivery.id,
      );
      return {
        ok: true as const,
        restantes: MAX_TENTATIVAS,
        outcome: aceito.count === 1 ? 'applied' : 'already-applied',
      };
    }

    /*
     * A TENTATIVA E COBRADA NO BANCO, com o valor lido no WHERE.
     *
     * `increment` sozinho nao segura duas tentativas simultaneas de um mesmo
     * codigo errado? Segura — o incremento e atomico. O que o WHERE com o
     * valor lido acrescenta e a recusa de gravar sobre uma linha que mudou
     * entre a leitura e a escrita: se outra tentativa ja passou, esta conta
     * como a proxima, nunca como a mesma.
     */
    const cobrada = await this.prisma.deliveryOrder.updateMany({
      where: {
        id: delivery.id,
        tenantId: run.tenantId,
        branchId: run.branchId,
        courierId: run.courierId,
        deliveryCodeAttempts: delivery.deliveryCodeAttempts,
        deliveryCodeVerifiedAt: null,
        attemptNo: delivery.attemptNo,
      },
      data: { deliveryCodeAttempts: { increment: 1 } },
    });
    if (cobrada.count !== 1) {
      // FALHA FECHADA: nao consegui cobrar a tentativa, entao nao deixo
      // tentar. O contrario seria tentativa de graca para quem esta
      // adivinhando, que e exatamente o que o contador existe para impedir.
      throw new ConflictException({
        code: 'DELIVERY_CODE_RETRY',
        message: 'Não deu para registrar a tentativa. Tente de novo.',
      });
    }
    const restantes = Math.max(
      0,
      MAX_TENTATIVAS - (delivery.deliveryCodeAttempts + 1),
    );
    await this.touch(run, now);
    throw new BadRequestException({
      code: 'DELIVERY_CODE_WRONG',
      message:
        restantes > 0
          ? 'Código errado. Confira com o cliente.'
          : 'As tentativas acabaram. Peça para a loja liberar esta entrega.',
      restantes,
    });
  }

  /**
   * "ENTREGUEI" E A ENTREGA. Quem esta na porta e ele.
   *
   * Ate 19/09/2026 este toque so deixava um bilhete: gravava
   * `courierReportedDeliveredAt` e ia embora, com o `status` ainda em
   * `DISPATCHED` e `deliveredAt` nulo. Quem marcava a entrega como entregue
   * era o OPERADOR, no painel — e o painel continuava pedindo "confirmar
   * entrega" para uma entrega que ja tinha acontecido, na casa do cliente, do
   * outro lado da cidade. O dono viu isso e escreveu a frase que virou esta
   * mudanca: "no mapa ainda aparece para eu confirmar entrega LA NO CLIENTE!
   * nao pode ser assim".
   *
   * Entao o toque passa a gravar `status: DELIVERED` e `deliveredAt` com o
   * relogio DELE, o da porta. `courierReportedDeliveredAt` continua sendo
   * gravado, agora como AUDITORIA: e o unico campo que distingue "entregue
   * porque o motoboy disse" de "entregue porque o operador baixou", e e por
   * ele que o retorno e previsto.
   *
   * O QUE ESTE TOQUE NAO FAZ, E ESSA E A LINHA INTEIRA: ele nao grava
   * `settledAt`. O dinheiro nao entrou — ele esta no bolso do motoboy, na rua.
   * O estado que nasce aqui (`DELIVERED` com `settledAt` nulo) e exatamente o
   * "entregue, dinheiro na rua" que `dinheiro-nao-e-status.spec.ts` ja exercita
   * desde a etapa anterior, e a porta do dinheiro
   * (`status IN (DISPATCHED, DELIVERED) AND settledAt IS NULL`) ja o aceita.
   *
   * Se esta era a ultima parada despachada sem relato, grava tambem
   * `returnDueAt` = agora + a volta medida no despacho DESTA parada — na
   * parada e, quando ela pertence a uma corrida persistida (`runId`), na
   * propria `DeliveryRun`, que e onde o recolhimento le a volta prevista.
   *
   * ===== A DECLARACAO DE COMO O CLIENTE PAGOU (26/09/2026) =====
   *
   * `declaration` e opcional e viaja no MESMO toque, no mesmo `updateMany`
   * que marca `DELIVERED`: forma (`courierDeclaredPaymentMethod`), nota
   * (`courierDeclaredTenderedCents`, so em dinheiro) e hora. E o que o
   * recolhimento le para calcular a especie esperada sem pedir ao operador
   * que redigite o que o motoboy ja disse — e e DECLARACAO, nao recebimento:
   * nada aqui grava `settledAt` nem cria pagamento.
   *
   * Tres recusas, todas 400 e todas ANTES de qualquer escrita:
   *   - nota sem dinheiro (`tenderedCents` com forma que nao e `CASH`);
   *   - declaracao numa parada pre-paga ou cortesia
   *     (`COURIER_DECLARATION_NOT_ALLOWED`): nao ha o que receber nessa
   *     porta, e aceitar uma forma ali criaria "dinheiro" numa entrega que o
   *     sistema ja sabe estar paga. "Pre-paga" e o que `stopPayment` prova:
   *     desde 26/09/2026 a intencao online com CONTA EM ABERTO nao prova
   *     nada — o portal mostra "cobrar" e a declaracao e aceita, porque e
   *     ela que o recolhimento vai ler para fechar aquela conta;
   *   - a validacao de forma e faixa, que e do DTO no controller.
   *
   * No EMPATE com a baixa (o operador fechou primeiro) a declaracao e gravada
   * do mesmo jeito, junto do bilhete: o dinheiro ja foi decidido pela baixa,
   * mas o que o motoboy afirmou continua valendo como auditoria. O toque
   * REPETIDO (parada ja relatada) nao regrava nada, declaracao inclusive: a
   * primeira vale, e a correcao e do recolhimento.
   *
   * ===== O TOQUE CONCLUI A OPERACAO (V3, 27/09/2026) =====
   *
   * Ate aqui o toque parava no `DeliveryOrder`, e o pedido, os itens, a
   * comanda e o estoque `ON_ITEM_DELIVERED` esperavam a baixa ou o Recolher —
   * que, com o caixa fechado, nao vinham nunca. Agora a MESMA transacao que
   * aceita o fato chama o nucleo canonico
   * (`DeliveryService.physical.applyEffectsWithin`) com o motoboy como AUTOR
   * (`courier:<id>`, um `DomainActor`, nunca um JWT fabricado). Para isso ela
   * trava na ordem da hierarquia: conta do pedido (quando ha) -> entrega ->
   * insumos -> comandas -> itens -> pedido -> corrida. Sem a conta primeiro,
   * o cancelamento do pedido (conta -> mesa -> pedido -> entrega) e o
   * recolhimento se cruzariam com este toque.
   *
   * Dentro do kernel do portal a transacao e a AMBIENTE: o fato, a conclusao,
   * o estoque, o evento, o alerta e o recibo do journal commitam juntos, e os
   * avisos (Central, cozinha, pedido, estoque) so saem depois desse commit. Um
   * rollback depois do handler nao deixa aviso nenhum de pe.
   *
   * O DINHEIRO CONTINUA INTOCADO: nada de `settledAt`, `ExternalPaymentRecord`,
   * caixa ou recebimento — a baixa e o Recolher cuidam disso.
   *
   * DEVOLVE SO O DESFECHO (Entregas V3 3.1): `applied` quando o relato foi
   * registrado agora (inclusive o bilhete do empate com a baixa);
   * `already-applied` no toque repetido. A vista e lida pelo controller DEPOIS
   * do commit do kernel — aqui dentro ela sairia com a revisao de antes deste
   * toque, porque a revisao so sobe no COMMIT.
   *
   * ===== A TENTATIVA (Entregas V3 3.3) =====
   *
   * O toque que disse outra tentativa (ou o portal antigo numa saida seguinte)
   * e recusado ANTES de tudo, e de novo SOB A TRAVA da entrega: um redespacho
   * que commitou entre a leitura e a trava tambem recusa, em vez de o toque
   * velho concluir a saida nova. O CAS so casa a tentativa conferida — o
   * segundo aparelho na MESMA tentativa perde o CAS e recebe
   * `already-applied` com a vista (V3-CMD08): um fato so, duas respostas
   * recuperaveis.
   */
  async reportDelivered(
    run: CourierRunContext,
    deliveryId: string,
    now: Date = new Date(),
    declaration?: CourierDeliveredDeclaration,
    identity: CourierCommandIdentity = {},
    door: DoorCommand | null = null,
  ): Promise<CourierCommandReport> {
    const delivery = await this.findOwnDelivery(run, deliveryId);
    assertCurrentAttempt(delivery, identity);
    /*
     * A GUARDA DO CODIGO, E ELA VEM ANTES DE TUDO.
     *
     * Aqui, e nao na tela: o Portal recebe apenas um booleano dizendo que
     * aquela parada exige codigo, porque mandar o codigo para o celular seria
     * entrega-lo a quem ele deveria provar. A tela pode ser contornada; esta
     * linha nao.
     *
     * Quatro coisas dispensam, e sao as mesmas de `codigoPendente`: nunca ter
     * exigido (`deliveryCode` nulo), ja ter conferido, a loja ter liberado com
     * motivo escrito, ou a entrega ja ter sido baixada — neste ultimo caso o
     * dinheiro ja entrou, e cobrar prova de uma corrida encerrada seria
     * prender o motoboy numa tela sem saida.
     */
    if (codigoPendente(delivery)) {
      throw new ConflictException({
        code: 'DELIVERY_CODE_REQUIRED',
        message: 'Confirme o código de entrega com o cliente antes.',
      });
    }
    /*
     * A DECLARACAO E CONFERIDA ANTES DE QUALQUER ESCRITA — e so quando veio.
     *
     * A conferencia de "pre-pago" custa as duas consultas da conta (ticket e
     * bill); o toque sem declaracao, que e a maioria, nao as paga. Uma
     * declaracao invalida lanca 400 daqui, com a linha ainda intocada: o
     * kernel desfaz a transacao e o motoboy corrige e toca de novo.
     */
    const declared = normalizeDeclaration(declaration);
    // Os dois formatos juntos nao tem leitura honesta (qual vale?): 400 antes
    // de qualquer leitura. O controller ja recusa; esta linha e a defesa.
    if (declared && door) throw declarationAmbiguous();
    if (declared) {
      const payment = await this.stopPaymentOf(run, delivery);
      if (payment.method === 'PREPAID' || payment.method === 'COURTESY') {
        throw new BadRequestException({
          code: 'COURIER_DECLARATION_NOT_ALLOWED',
          message:
            'Esta entrega não tem pagamento na porta; não há forma a declarar.',
        });
      }
    }
    // Vazio quando nao ha declaracao: o `data` do claim fica exatamente como
    // era, e o `toEqual` do spec do empate continua provando so o bilhete.
    const declarationData = declared
      ? {
          courierDeclaredPaymentMethod: declared.paymentMethod,
          courierDeclaredTenderedCents: declared.tenderedCents,
          courierDeclaredAt: now,
        }
      : {};
    // O TOQUE REPETIDO nao reabre nada: a primeira vale, sem efeito novo.
    if (
      delivery.status !== 'DISPATCHED' ||
      delivery.courierReportedDeliveredAt !== null
    ) {
      return { outcome: 'already-applied' };
    }
    const actor = courierDomainActor(run);
    const outcome = await this.prisma.$transaction(async (tx) => {
      /*
       * AS TRAVAS, NA ORDEM DA HIERARQUIA: conta -> entrega. A conta e
       * descoberta pelo pedido (unica por pedido) e conferida de novo sob a
       * trava da entrega; se mudou no meio, 409 e o motoboy toca de novo.
       */
      const billRef = delivery.orderId
        ? await tx.bill.findFirst({
            where: {
              tenantId: run.tenantId,
              branchId: run.branchId,
              orderId: delivery.orderId,
            },
            select: { id: true },
          })
        : null;
      const billId = billRef?.id ?? null;
      if (
        billId &&
        !(await lockBillForUpdate(tx, run.tenantId, run.branchId, billId))
      ) {
        throw new NotFoundException('Entrega não encontrada');
      }
      if (
        !(await lockDeliveryForUpdate(
          tx,
          run.tenantId,
          run.branchId,
          delivery.id,
        ))
      ) {
        throw new NotFoundException('Entrega não encontrada');
      }
      const locked = await tx.deliveryOrder.findFirst({
        where: {
          id: delivery.id,
          tenantId: run.tenantId,
          branchId: run.branchId,
          courierId: run.courierId,
        },
        select: {
          // A PORTA SOB A TRAVA (Entregas V3 4.3): o que `doorPaymentView`
          // le da entrega, relido depois das travas.
          ...LOCKED_DOOR_STOP_SELECT,
          deliveryCode: true,
          deliveryCodeVerifiedAt: true,
          deliveryCodeWaivedAt: true,
          settledAt: true,
          runId: true,
          attemptNo: true,
          order: { select: { bill: { select: { id: true } } } },
        },
      });
      // Tirada deste entregador entre a leitura e a trava: a de outro
      // entregador recebe o mesmo 404 da inexistente.
      if (!locked) throw new NotFoundException('Entrega não encontrada');
      // A tentativa, RELIDA sob a trava: o redespacho que commitou depois da
      // primeira leitura tambem recusa o toque velho.
      assertCurrentAttempt(locked, identity);
      if ((locked.order?.bill?.id ?? null) !== billId) {
        throw new ConflictException({
          code: 'DELIVERY_BILL_CHANGED',
          message: 'A conta da entrega mudou. Toque em "Entreguei" de novo.',
        });
      }
      // A guarda do codigo, RELIDA sob a trava: a pendencia so pode ter sido
      // resolvida no meio, nunca criada — mas quem decide e esta leitura.
      if (codigoPendente(locked)) {
        throw new ConflictException({
          code: 'DELIVERY_CODE_REQUIRED',
          message: 'Confirme o código de entrega com o cliente antes.',
        });
      }
      /*
       * O PAGAMENTO DA PORTA (Entregas V3 4.3), conferido SOB AS TRAVAS e ANTES
       * do CAS: a porta de agora e lida das linhas travadas; a base que o
       * motoboy viu tem de ser ela (409 `COURIER_PAYMENT_BASIS_CHANGED`) e o
       * pagamento tem de caber no saldo e na politica (400). Qualquer recusa
       * aqui sobe com a entrega intocada: nem fato fisico, nem declaracao.
       */
      const doorAccepted = door
        ? await this.acceptDoorCommandWithin(tx, run, locked, billId, door)
        : null;
      /*
       * O CORPO LEGADO passa pela MESMA politica (PAY09): a forma que a loja
       * nao aceita na porta, ou uma porta de parceiro, e 400 tambem para o
       * portal antigo — senao `{ paymentMethod }` contornaria a recusa do v2.
       */
      if (declared) {
        const context = await lockedDoorContextWithin(
          tx,
          { tenantId: run.tenantId, branchId: run.branchId },
          locked,
          billId,
          doorPaymentRelease((key) => this.config.get(key)),
        );
        const refusal = doorMethodRefusal(
          declared.paymentMethod,
          context.policy,
        );
        if (refusal) throw doorRefusalException(refusal);
      }

      const updated = await tx.deliveryOrder.updateMany({
        where: {
          id: delivery.id,
          tenantId: run.tenantId,
          branchId: run.branchId,
          courierId: run.courierId,
          status: 'DISPATCHED',
          courierReportedDeliveredAt: null,
          // SO A TENTATIVA CONFERIDA SOB A TRAVA (V3-CMD08, V3-RUN03).
          attemptNo: locked.attemptNo,
        },
        data: {
          status: 'DELIVERED',
          deliveredAt: now,
          /*
           * QUEM DIZ "ENTREGUEI" ESTAVA NA PORTA — e o iFood precisa saber
           * disso DENTRO DA JANELA.
           *
           * `arrivedAt` era gravado pela baixa quando o motoboy nao tocava
           * "Cheguei", e a baixa era o instante do relato. Agora ela pode
           * acontecer uma hora depois, quando ele volta. O varredor de
           * transicoes do parceiro so reporta o que carimbou nos ultimos 15
           * minutos (`REPORT_WINDOW_MS`), entao carimbar a chegada la na
           * frente faria o `REPORT_ARRIVED_AT_DESTINATION` nascer velho e
           * nunca sair — o cliente do iFood deixaria de ver "o entregador
           * chegou".
           *
           * `?? ` preserva a chegada de verdade quando ele tocou "Cheguei":
           * o TEMPO DE PORTA (chegou -> entregou) continua sendo medida real,
           * e a ordem no parceiro continua chegada antes de entrega.
           */
          arrivedAt: delivery.arrivedAt ?? now,
          courierReportedDeliveredAt: now,
          // A DECLARACAO NO MESMO CAS: forma, nota e hora nascem com a
          // entrega ou nao nascem — nunca numa segunda escrita que a rede
          // pudesse perder no meio.
          ...declarationData,
          // D9 (Entregas V3 4.5): a loja tinha autorizado a volta e o cliente
          // apareceu — o fato fisico vence, e a marca da tentativa encerrada
          // sai junto (senao o Recolher trataria como mercadoria voltando).
          attemptEndedAt: null,
          attemptEndedBy: null,
          attemptEndIncidentId: null,
          // A VERSAO SOBE PORQUE O ESTADO MUDOU. `confirmReturn` trava por
          // `version`, e uma entrega que muda de estado sem mexer nela
          // deixaria uma leitura velha do painel ganhar uma corrida que
          // deveria perder.
          version: { increment: 1 },
        },
      });
      const accepted = updated.count === 1;
      /*
       * O EMPATE: O OPERADOR BAIXOU NO MESMO INSTANTE EM QUE ELE TOCOU.
       *
       * O CAS acima exige `status: 'DISPATCHED'`, entao se a baixa chegou
       * primeiro ele afeta zero linhas — e, ate aqui, o toque do motoboy seria
       * engolido em silencio. Custaria duas coisas reais: a AUDITORIA (nunca
       * mais daria para saber que ele avisou) e a PREVISAO DE VOLTA, que so
       * nasce do relato dele.
       *
       * Entao a segunda escrita grava so o bilhete (e a declaracao, quando
       * veio — o que ele afirmou na porta e auditoria mesmo com o dinheiro ja
       * decidido pela baixa), e de proposito nao toca `deliveredAt`: a hora
       * de entrega ja foi decidida pela baixa, e reescreve-la agora criaria
       * uma entrega com hora de porta DEPOIS da hora do dinheiro. O CAS e
       * igualmente estreito — `settledAt` nao nulo e o bilhete ainda vazio —,
       * entao ele nao pode roubar o caso normal. A baixa, que chegou antes,
       * ja passou pelo nucleo da conclusao fisica: aqui nao ha efeito a mais.
       */
      const registrado =
        accepted ||
        (
          await tx.deliveryOrder.updateMany({
            where: {
              id: delivery.id,
              tenantId: run.tenantId,
              branchId: run.branchId,
              courierId: run.courierId,
              status: 'DELIVERED',
              settledAt: { not: null },
              courierReportedDeliveredAt: null,
              attemptNo: locked.attemptNo,
            },
            data: { courierReportedDeliveredAt: now, ...declarationData },
          })
        ).count === 1;
      if (!registrado)
        return {
          registrado,
          effects: null,
          notices: [],
          pendingReturnRunId: null,
        };

      /*
       * A DECLARACAO DA PORTA, revisao 1, na MESMA transacao do fato — tambem
       * no empate com a baixa, como a declaracao legada: o que o motoboy disse
       * na porta e auditoria mesmo com o dinheiro ja decidido. Nenhum
       * dinheiro se move aqui (PAY04): nada de `settledAt`, pagamento ou conta.
       *
       * A PORTA PAGA COM DINHEIRO RECEBIDO ("Ja recebi do cliente", Entregas
       * V3 4.4, §1.7): a ocorrencia `PAYMENT_CONFLICT` nasce ANTES da
       * declaracao (a declaracao guarda o id dela), sob as travas conta ->
       * entrega que o comando ja segura, e vai ao financeiro. O dinheiro
       * declarado vira custodia no recolhimento, nunca venda.
       */
      const notices: IncidentNotice[] = [];
      if (door && doorAccepted?.payment) {
        let incidentId: string | null = null;
        if (doorAccepted.context.view.state === 'PAID') {
          const opened = await openIncidentWithin(tx, {
            tenantId: run.tenantId,
            branchId: run.branchId,
            deliveryId: locked.id,
            runId: locked.runId,
            attemptNo: locked.attemptNo,
            courierId: locked.courierId,
            kind: 'PAYMENT_CONFLICT',
            source: 'SYSTEM',
            reportedBy: actor.sub,
            intentId: null,
            data: {
              detectedBy: 'DOOR_PAID_RECEIVED',
              declarationIntentId: door.intentId,
              receivedCents: doorAccepted.payment.receivedCents,
            },
            now,
          });
          const routed = await routeToBillsWithin(tx, opened.incident, now);
          incidentId = routed.id;
          notices.push(incidentNotice(routed));
        } else if (
          doorAccepted.payment.outcome === 'NOT_RECEIVED' ||
          doorAccepted.payment.outcome === 'PARTIAL'
        ) {
          /*
           * ENTREGUE SEM RECEBER, OU RECEBIDO EM PARTE (Entregas V3 4.5,
           * PAY03/PAY04): a pendencia de dinheiro nasce como ocorrencia do
           * sistema, ANTES da declaracao (que guarda o id dela), sob as travas
           * conta -> entrega que o comando ja segura. A Central ve agora; o
           * financeiro, depois do recolhimento (alerta `DELIVERY_PAYMENT_PENDING`).
           */
          const opened = await openIncidentWithin(tx, {
            tenantId: run.tenantId,
            branchId: run.branchId,
            deliveryId: locked.id,
            runId: locked.runId,
            attemptNo: locked.attemptNo,
            courierId: locked.courierId,
            kind:
              doorAccepted.payment.outcome === 'NOT_RECEIVED'
                ? 'PAYMENT_NOT_RECEIVED'
                : 'PAYMENT_PARTIAL',
            reasonCode: doorAccepted.payment.reasonCode,
            source: 'SYSTEM',
            reportedBy: actor.sub,
            intentId: null,
            data: {
              detectedBy: 'DOOR_DECLARATION',
              declarationIntentId: door.intentId,
              receivedCents: doorAccepted.payment.receivedCents,
              openCents: doorAccepted.payment.openCents,
            },
            now,
          });
          incidentId = opened.incident.id;
          notices.push(incidentNotice(opened.incident));
        }
        await recordDoorDeclarationWithin(tx, {
          tenantId: run.tenantId,
          branchId: run.branchId,
          stop: locked,
          actor: actor.sub,
          intentId: door.intentId,
          accepted: doorAccepted.payment,
          basis: door.basis,
          dueAtAcceptCents: doorAccepted.context.view.dueCents,
          previous: null,
          now,
          incidentId,
        });
      }

      /*
       * O FATO CONCLUI A OPERACAO, NA MESMA TRANSACAO (V3). Pedido, itens,
       * comanda e estoque `ON_ITEM_DELIVERED` — ou so o fato, quando a matriz
       * de autoridade diz que quem conclui e o canal ou o passe. Recusa da
       * regra de estoque vira pendencia gravada; qualquer outra falha sobe e
       * desfaz o toque inteiro.
       */
      const effects: PhysicalEffectsOutcome | null = accepted
        ? await this.delivery.physical.applyEffectsWithin(tx, {
            tenantId: run.tenantId,
            branchId: run.branchId,
            deliveryId: delivery.id,
            actor,
            source: 'COURIER_LINK',
          })
        : null;

      /*
       * AS OCORRENCIAS DA PARADA (Entregas V3 4.5), na trava da entrega que o
       * comando ja segura: as abertas que "entregue" resolve (cliente
       * ausente, endereco, acesso... — nunca dinheiro) fecham sozinhas com
       * `DELIVERED`, e a comida que a loja tinha mandado voltar nao esta mais
       * com ele (D9). A Central e avisada pelas duas.
       */
      if (accepted) {
        for (const row of await autoResolveStopIncidentsWithin(tx, {
          tenantId: run.tenantId,
          branchId: run.branchId,
          deliveryId: locked.id,
          attemptNo: locked.attemptNo,
          resolution: 'DELIVERED',
          actor: actor.sub,
          now,
        })) {
          notices.push(incidentNotice(row));
        }
        const carrying = await tx.deliveryIncident.findMany({
          where: {
            tenantId: run.tenantId,
            branchId: run.branchId,
            deliveryId: locked.id,
            attemptNo: locked.attemptNo,
            goodsCustody: 'WITH_COURIER',
          },
          select: { id: true },
        });
        for (const incident of await lockIncidentsWithin(
          tx,
          { tenantId: run.tenantId, branchId: run.branchId },
          carrying.map((row) => row.id),
        )) {
          notices.push(
            incidentNotice(
              await setIncidentCustodyWithin(tx, incident, null, now),
            ),
          );
        }
      }

      /*
       * A PREVISAO DE VOLTA SAI DA REFERENCIA DA CORRIDA (Entregas V3 5.3).
       *
       * Ate aqui: "sobrou alguma parada DESTE ENTREGADOR na rua?" e, se nao,
       * agora + a volta medida no despacho DESTA parada. Duas falhas: a
       * contagem era por entregador (nao por corrida), e a volta era a desta
       * parada mesmo quando a volta planejada saia de outra casa (B entregue
       * antes de A: a volta de A nao existe; a de B e de outro lugar).
       *
       * Agora a pergunta e a da corrida (`run-progress`): a proxima e a
       * VOLTA? A volta aceita sai da parada onde a execucao terminou, e a
       * previsao so nasce de duracao de roteirizador (D4). Pendente — a volta
       * dessa casa ainda nao foi medida — pede a derivacao DEPOIS do commit
       * (`scheduleRunReturnLeg`), sem prender o toque do entregador.
       *
       * Linha legada (sem `runId`) segue a regra antiga, por entregador.
       */
      let pendingReturnRunId: string | null = null;
      if (locked.runId) {
        const snapshot = await readRunProgress(tx, {
          tenantId: run.tenantId,
          branchId: run.branchId,
          runId: locked.runId,
        });
        const progress = snapshot?.progress;
        if (progress?.next?.kind === 'RETURN') {
          const estimate = progress.returnEstimate;
          if (estimate?.basis === 'ROUTER' && estimate.dueAt) {
            const returnDueAt = new Date(estimate.dueAt);
            if (estimate.fromDeliveryId) {
              await tx.deliveryOrder.updateMany({
                where: {
                  id: estimate.fromDeliveryId,
                  tenantId: run.tenantId,
                  branchId: run.branchId,
                  returnDueAt: null,
                },
                data: { returnDueAt },
              });
            }
            // First-write-wins, como na parada: um relato repetido nao move
            // o horario ja publicado.
            await tx.deliveryRun.updateMany({
              where: {
                id: locked.runId,
                tenantId: run.tenantId,
                branchId: run.branchId,
                courierId: run.courierId,
                returnDueAt: null,
              },
              data: { returnDueAt },
            });
          } else if (estimate?.basis === 'PENDING') {
            pendingReturnRunId = locked.runId;
          }
        }
      } else {
        const stillOut = await tx.deliveryOrder.count({
          where: {
            tenantId: run.tenantId,
            branchId: run.branchId,
            courierId: run.courierId,
            status: 'DISPATCHED',
            courierReportedDeliveredAt: null,
            // A parada cuja comida volta nao e "ainda na rua" (4.5). Na
            // corrida, a mesma regra mora em `isOpen` de `run-progress.ts`.
            attemptEndedAt: null,
          },
        });
        const returnDueAt =
          stillOut === 0
            ? returnDueFrom(now, delivery.returnRouteDurationSec)
            : null;
        if (returnDueAt) {
          await tx.deliveryOrder.updateMany({
            where: {
              id: delivery.id,
              tenantId: run.tenantId,
              branchId: run.branchId,
              returnDueAt: null,
            },
            data: { returnDueAt },
          });
        } else if (stillOut === 0) {
          // Sem a volta medida no despacho nao ha previsao: o operador ve
          // "sem previsao" em vez de um horario inventado.
          this.logger.warn(
            `Ultima parada relatada sem returnRouteDurationSec; returnDueAt fica nulo (delivery=${delivery.id})`,
          );
        }
      }
      await tx.courierRunToken.updateMany({
        where: {
          id: run.linkId,
          tenantId: run.tenantId,
          branchId: run.branchId,
        },
        data: { lastSeenAt: now },
      });
      return { registrado, effects, notices, pendingReturnRunId };
    });

    if (outcome.registrado) {
      await this.incidents?.notify(
        { tenantId: run.tenantId, branchId: run.branchId },
        outcome.notices,
      );
      /*
       * A TRILHA DE ESTOQUE E OS AVISOS. Dentro do kernel do portal isto ainda
       * esta na transacao ambiente: o `AuditLog` da baixa commita junto com o
       * fato, e cada aviso (Central, cozinha/bar, pedido, estoque, alerta) e
       * pendurado para DEPOIS do commit — um rollback do kernel nao deixa
       * nenhum de pe. Chamado sem kernel (specs), a transacao acima ja
       * commitou.
       */
      await this.delivery.physical.recordStockAudit(outcome.effects);
      this.delivery.announceCourierReport(
        run.tenantId,
        run.branchId,
        delivery.id,
      );
      this.delivery.physical.announce(outcome.effects);
      // A volta desta casa ainda nao foi medida: pedida para depois do
      // commit (Entregas V3 5.3). Nunca prende o toque.
      if (outcome.pendingReturnRunId) {
        this.delivery.scheduleRunReturnLeg(
          run.tenantId,
          run.branchId,
          outcome.pendingReturnRunId,
        );
      }
    }
    return { outcome: outcome.registrado ? 'applied' : 'already-applied' };
  }

  /**
   * A CORRECAO DA DECLARACAO DA PORTA (Entregas V3 4.3, D2) —
   * `POST .../stops/:deliveryId/payment`.
   *
   * O motoboy disse errado na porta ("era debito, nao credito") e corrige
   * antes de a loja acertar: a parada ENTREGUE, sem baixa, com a corrida nao
   * recolhida e abaixo de tres revisoes (a original conta). Fora disso, 409
   * `COURIER_DECLARATION_NOT_CORRECTABLE` — a correcao passa a ser da loja,
   * no recolhimento, onde a resolucao do operador continua vencendo.
   *
   * As travas sao as do "Entreguei": conta -> entrega. A base leva a revisao
   * da declaracao e ela entra no CAS: quem corrigiu a partir da revisao 1
   * enquanto outro aparelho ja gravou a 2 recebe 409
   * `COURIER_PAYMENT_BASIS_CHANGED`, nunca uma revisao que desfaz a outra sem
   * ve-la. A revisao nova aponta para a anterior (`supersedesId`); nada e
   * apagado nem reescrito, e nenhum dinheiro se move.
   *
   * Sem declaracao gravada (o "Entreguei" do portal antigo, ou uma porta que
   * nao pedia pagamento e passou a pedir), a base com revisao nula grava a
   * revisao 1 — e o "declarar depois" que o recolhimento ja aceitava.
   */
  async correctDoorPayment(
    run: CourierRunContext,
    deliveryId: string,
    door: DoorCommand & { payment: DoorPaymentInput },
    now: Date = new Date(),
    identity: CourierCommandIdentity = {},
  ): Promise<CourierCommandReport> {
    const delivery = await this.findOwnDelivery(run, deliveryId);
    assertCurrentAttempt(delivery, identity);
    await this.prisma.$transaction(async (tx) => {
      const billRef = delivery.orderId
        ? await tx.bill.findFirst({
            where: {
              tenantId: run.tenantId,
              branchId: run.branchId,
              orderId: delivery.orderId,
            },
            select: { id: true },
          })
        : null;
      const billId = billRef?.id ?? null;
      if (
        billId &&
        !(await lockBillForUpdate(tx, run.tenantId, run.branchId, billId))
      ) {
        throw new NotFoundException('Entrega não encontrada');
      }
      if (
        !(await lockDeliveryForUpdate(
          tx,
          run.tenantId,
          run.branchId,
          delivery.id,
        ))
      ) {
        throw new NotFoundException('Entrega não encontrada');
      }
      const locked = await tx.deliveryOrder.findFirst({
        where: {
          id: delivery.id,
          tenantId: run.tenantId,
          branchId: run.branchId,
          courierId: run.courierId,
        },
        select: {
          ...LOCKED_DOOR_STOP_SELECT,
          order: { select: { bill: { select: { id: true } } } },
        },
      });
      if (!locked) throw new NotFoundException('Entrega não encontrada');
      assertCurrentAttempt(locked, identity);
      if ((locked.order?.bill?.id ?? null) !== billId) {
        throw new ConflictException({
          code: 'DELIVERY_BILL_CHANGED',
          message: 'A conta da entrega mudou. Confira e envie de novo.',
        });
      }
      const context = await lockedDoorContextWithin(
        tx,
        { tenantId: run.tenantId, branchId: run.branchId },
        locked,
        billId,
        doorPaymentRelease((key) => this.config.get(key)),
        { withRun: true },
      );
      const blocked = correctionBlocker(locked, context);
      if (blocked) throw declarationNotCorrectable(blocked);
      const accepted = assertDoorCommandWithin(context, door, {
        requireRevision: true,
      });
      if (!accepted) {
        // Inalcancavel: `payment` e obrigatorio na correcao (DTO e tipo).
        throw internalError(
          'DOOR_CORRECTION_WITHOUT_PAYMENT',
          'A correcao chegou sem pagamento.',
        );
      }
      await recordDoorDeclarationWithin(tx, {
        tenantId: run.tenantId,
        branchId: run.branchId,
        stop: locked,
        actor: courierDomainActor(run).sub,
        intentId: door.intentId,
        accepted,
        basis: door.basis,
        dueAtAcceptCents: context.view.dueCents,
        previous: context.latest,
        now,
      });
      await tx.courierRunToken.updateMany({
        where: {
          id: run.linkId,
          tenantId: run.tenantId,
          branchId: run.branchId,
        },
        data: { lastSeenAt: now },
      });
    });
    // A Central le a declaracao pela entrega: o mesmo aviso do relato,
    // pendurado para depois do commit do kernel.
    this.delivery.announceCourierReport(
      run.tenantId,
      run.branchId,
      delivery.id,
    );
    return { outcome: 'applied' };
  }

  /**
   * A PORTA DO "ENTREGUEI" v2 sob as travas: a vista das linhas travadas, a
   * base conferida e o pagamento validado — ou a recusa, antes do CAS.
   */
  private async acceptDoorCommandWithin(
    tx: Prisma.TransactionClient,
    run: CourierRunContext,
    locked: Parameters<typeof lockedDoorContextWithin>[2],
    billId: string | null,
    door: DoorCommand,
  ): Promise<{
    context: LockedDoorContext;
    payment: ReturnType<typeof assertDoorCommandWithin>;
  }> {
    const context = await lockedDoorContextWithin(
      tx,
      { tenantId: run.tenantId, branchId: run.branchId },
      locked,
      billId,
      doorPaymentRelease((key) => this.config.get(key)),
    );
    return { context, payment: assertDoorCommandWithin(context, door) };
  }

  /**
   * "TIVE UM PROBLEMA" NUMA PARADA (Entregas V3 4.5, INC01/INC05) —
   * `POST .../stops/:deliveryId/incidents`.
   *
   * So a entrega DELE, na tentativa que a tela mostrava, e em rota — ou
   * entregue e ainda sem acerto, para o problema do pedido ou do pagamento
   * visto na porta. Trava SO a entrega (§6: um prefixo da hierarquia) e abre
   * pelo escritor unico: a mesma intencao devolve a mesma ocorrencia, e um
   * segundo relato do mesmo tipo vira `REPEATED` na que ja existe (INC05).
   * Nenhum dinheiro, nenhum estoque: e relato. A Central e avisada depois do
   * commit, com `notifiedAt` carimbado.
   */
  async reportIncident(
    run: CourierRunContext,
    deliveryId: string,
    input: CourierIncidentInput,
    identity: CourierCommandIdentity = {},
    now: Date = new Date(),
  ): Promise<CourierCommandReport> {
    this.assertCourierIncidentInput(input, false);
    const delivery = await this.findOwnDelivery(run, deliveryId);
    assertCurrentAttempt(delivery, identity);
    const opened = await this.prisma.$transaction(async (tx) => {
      if (
        !(await lockDeliveryForUpdate(
          tx,
          run.tenantId,
          run.branchId,
          delivery.id,
        ))
      ) {
        throw new NotFoundException('Entrega não encontrada');
      }
      const locked = await tx.deliveryOrder.findFirst({
        where: {
          id: delivery.id,
          tenantId: run.tenantId,
          branchId: run.branchId,
          courierId: run.courierId,
        },
        select: {
          id: true,
          status: true,
          runId: true,
          attemptNo: true,
          settledAt: true,
        },
      });
      if (!locked) throw new NotFoundException('Entrega não encontrada');
      assertCurrentAttempt(locked, identity);
      const afterDoor =
        locked.status === 'DELIVERED' &&
        locked.settledAt === null &&
        (input.kind === 'ORDER_PROBLEM' || input.kind === 'PAYMENT_PROBLEM');
      if (locked.status !== 'DISPATCHED' && !afterDoor) {
        throw new ConflictException({
          code: 'COURIER_INCIDENT_NOT_ALLOWED',
          message:
            'Esta entrega não está mais com você na rua. Fale com a loja pelo telefone.',
        });
      }
      const outcome = await openIncidentWithin(tx, {
        tenantId: run.tenantId,
        branchId: run.branchId,
        deliveryId: locked.id,
        runId: locked.runId,
        attemptNo: locked.attemptNo,
        courierId: run.courierId,
        kind: input.kind,
        reasonCode: input.reasonCode ?? null,
        note: normalizedNote(input.note),
        requestedAction: input.requestedAction ?? null,
        source: 'COURIER',
        reportedBy: courierDomainActor(run).sub,
        intentId: input.intentId,
        now,
      });
      await tx.courierRunToken.updateMany({
        where: {
          id: run.linkId,
          tenantId: run.tenantId,
          branchId: run.branchId,
        },
        data: { lastSeenAt: now },
      });
      return outcome;
    });
    return this.incidentReport(run, opened);
  }

  /**
   * "NAO CONSIGO SEGUIR" (Entregas V3 4.5, `COURIER_UNABLE`, D14) —
   * `POST /public/v1/run/:token/incidents`: a ocorrencia da CORRIDA, sem
   * parada. A corrida tem de ser dele e estar na rua (nao recolhida nem
   * fechada). A trava consultiva por corrida serializa dois relatos
   * simultaneos; a tentativa e 0 (nao ha parada).
   */
  async reportRunIncident(
    run: CourierRunContext,
    runId: string,
    input: CourierIncidentInput,
    now: Date = new Date(),
  ): Promise<CourierCommandReport> {
    this.assertCourierIncidentInput(input, true);
    const opened = await this.prisma.$transaction(async (tx) => {
      await lockRunIncidentsWithin(tx, {
        tenantId: run.tenantId,
        branchId: run.branchId,
        runId,
      });
      const target = await tx.deliveryRun.findFirst({
        where: {
          id: runId,
          tenantId: run.tenantId,
          branchId: run.branchId,
          courierId: run.courierId,
        },
        select: { id: true, collectedAt: true, closedAt: true },
      });
      if (!target) throw new NotFoundException('Corrida não encontrada');
      if (target.collectedAt || target.closedAt) {
        throw new ConflictException({
          code: 'COURIER_INCIDENT_NOT_ALLOWED',
          message:
            'Esta corrida já foi recolhida pela loja. Fale com a loja pelo telefone.',
        });
      }
      const outcome = await openIncidentWithin(tx, {
        tenantId: run.tenantId,
        branchId: run.branchId,
        deliveryId: null,
        runId: target.id,
        attemptNo: 0,
        courierId: run.courierId,
        kind: input.kind,
        reasonCode: null,
        note: normalizedNote(input.note),
        requestedAction: input.requestedAction ?? null,
        source: 'COURIER',
        reportedBy: courierDomainActor(run).sub,
        intentId: input.intentId,
        now,
      });
      await tx.courierRunToken.updateMany({
        where: {
          id: run.linkId,
          tenantId: run.tenantId,
          branchId: run.branchId,
        },
        data: { lastSeenAt: now },
      });
      return outcome;
    });
    return this.incidentReport(run, opened);
  }

  /**
   * "ENTENDI" (Entregas V3 4.5, INC04) —
   * `POST /public/v1/run/:token/incidents/:incidentId/ack`.
   *
   * Trava SO a ocorrencia (§6). E dele (o entregador congelado no relato),
   * tem instrucao, e a instrucao e a que a tela mostrava: `instructionSeq`
   * entra no CAS, e uma instrucao nova enquanto ele lia recusa com 409
   * `DELIVERY_INCIDENT_INSTRUCTION_CHANGED` (a tela mostra a nova). O
   * "Entendi" repetido da mesma instrucao nao escreve de novo.
   */
  async ackIncident(
    run: CourierRunContext,
    incidentId: string,
    input: { intentId: string; instructionSeq: number },
    now: Date = new Date(),
  ): Promise<CourierCommandReport> {
    const scope = { tenantId: run.tenantId, branchId: run.branchId };
    const acked = await this.prisma.$transaction(async (tx) => {
      const [incident] = await lockIncidentsWithin(tx, scope, [incidentId]);
      // A de outro entregador recebe o mesmo 404 da inexistente.
      if (!incident || incident.courierId !== run.courierId) {
        throw new NotFoundException('Ocorrência não encontrada');
      }
      if (incident.instruction === null || incident.instructionAt === null) {
        throw new ConflictException({
          code: 'DELIVERY_INCIDENT_NO_INSTRUCTION',
          message: 'A loja ainda não mandou instrução nesta ocorrência.',
        });
      }
      if (incident.instructionSeq !== input.instructionSeq) {
        throw new ConflictException({
          code: 'DELIVERY_INCIDENT_INSTRUCTION_CHANGED',
          message: 'A loja mandou uma instrução nova. Leia antes de confirmar.',
          current: { instructionSeq: incident.instructionSeq },
        });
      }
      if (
        incident.instructionAckAt !== null &&
        incident.instructionAckAt.getTime() >= incident.instructionAt.getTime()
      ) {
        return { row: incident, applied: false };
      }
      const row = await bumpIncidentWithin(tx, incident, {
        data: { instructionAckAt: now },
        entry: {
          type: 'COURIER_ACK',
          actor: courierDomainActor(run).sub,
          data: {
            instructionSeq: incident.instructionSeq,
            intentId: input.intentId,
          },
        },
        now,
      });
      return { row, applied: true };
    });
    if (acked.applied) {
      await this.incidents?.notify(scope, [incidentNotice(acked.row)]);
    }
    return {
      outcome: acked.applied ? 'applied' : 'already-applied',
      incidentId: acked.row.id,
    };
  }

  /** O desfecho do relato para o recibo, e o aviso a Central. */
  private async incidentReport(
    run: CourierRunContext,
    opened: OpenIncidentOutcome,
  ): Promise<CourierCommandReport> {
    if (opened.outcome !== 'replayed') {
      await this.incidents?.notify(
        { tenantId: run.tenantId, branchId: run.branchId },
        [incidentNotice(opened.incident)],
      );
    }
    return {
      outcome:
        opened.outcome === 'opened' || opened.outcome === 'reopened'
          ? 'applied'
          : 'already-applied',
      incidentId: opened.incident.id,
    };
  }

  /**
   * O RELATO QUE A LOJA ACEITA: tipo do motoboy (o de corrida so na rota da
   * corrida, e vice-versa) e motivo do tipo. 400 antes de qualquer leitura.
   */
  private assertCourierIncidentInput(
    input: CourierIncidentInput,
    runLevel: boolean,
  ) {
    if (
      !isCourierIncidentKind(input.kind) ||
      isRunLevelIncidentKind(input.kind) !== runLevel
    ) {
      throw new BadRequestException({
        code: 'COURIER_INCIDENT_KIND_INVALID',
        message: runLevel
          ? 'Só "Não consigo seguir" vale para a corrida inteira.'
          : 'Este tipo de problema não vale para uma parada.',
      });
    }
    if (!incidentReasonAllowed(input.kind, input.reasonCode ?? null)) {
      throw new BadRequestException({
        code: 'COURIER_INCIDENT_REASON_INVALID',
        message: 'Este motivo não vale para este tipo de problema.',
      });
    }
  }

  /**
   * O RECEBIDO E A CIENCIA DO PLANO (Entregas V3 5.7).
   *
   *  - `received`: a tela aplicou a vista com esta revisao (sobe sozinho).
   *  - `ack`: o motoboy tocou "Entendi". Carimba o recebido junto, se ainda
   *    nao havia (a ciencia implica o recebido: CHECK da tabela).
   *
   * So a corrida ATIVA da credencial (`activeRunOf`) e so a revisao EM VIGOR:
   * outra corrida ou outra revisao e 409 `COURIER_PLAN_STALE` — a tela rele a
   * vista. O primeiro carimbo vence (`updateMany` so onde ainda e nulo), e
   * nenhum dos dois sobe a revisao do portal nem a versao da corrida: a linha
   * da revisao nao tem gatilho, e a central le os carimbos no instantaneo. O
   * aviso `delivery.run.updated` depois do commit so pede a releitura.
   */
  async stampPlan(
    run: CourierRunContext,
    input: { runId: string; revision: number },
    kind: 'received' | 'ack',
    now: Date = new Date(),
  ): Promise<CourierCommandReport> {
    const stale = () =>
      new ConflictException({
        code: 'COURIER_PLAN_STALE',
        message: 'A rota mudou de novo. A tela vai mostrar a mais nova.',
      });
    const states = await readCourierRunStates(
      this.prisma,
      run.tenantId,
      run.branchId,
      [run.courierId],
    );
    const active = activeRunOf(
      run.courierId,
      states.runs,
      states.latestDispatchedAt,
    );
    if (active?.runId !== input.runId) throw stale();
    const head = await this.prisma.deliveryRun.findFirst({
      where: {
        id: input.runId,
        tenantId: run.tenantId,
        branchId: run.branchId,
        courierId: run.courierId,
      },
      select: { planRevision: true, version: true },
    });
    if (!head || head.planRevision !== input.revision) throw stale();
    const row = await this.prisma.deliveryRunPlanRevision.findFirst({
      where: {
        tenantId: run.tenantId,
        branchId: run.branchId,
        runId: input.runId,
        state: 'APPLIED',
        revision: input.revision,
      },
      select: { id: true },
    });
    if (!row) throw stale();
    const received = await this.prisma.deliveryRunPlanRevision.updateMany({
      where: {
        id: row.id,
        tenantId: run.tenantId,
        branchId: run.branchId,
        portalReceivedAt: null,
      },
      data: { portalReceivedAt: now },
    });
    const acknowledged =
      kind === 'ack'
        ? await this.prisma.deliveryRunPlanRevision.updateMany({
            where: {
              id: row.id,
              tenantId: run.tenantId,
              branchId: run.branchId,
              portalAcknowledgedAt: null,
            },
            data: { portalAcknowledgedAt: now, acknowledgedVia: 'PORTAL' },
          })
        : null;
    const wrote = (kind === 'ack' ? acknowledged?.count : received.count) ?? 0;
    if (wrote > 0) {
      const { tenantId, branchId } = run;
      this.prisma.deferAfterCommit(() =>
        this.delivery.announceRunUpdated(
          tenantId,
          branchId,
          input.runId,
          head.version,
        ),
      );
    }
    return { outcome: wrote > 0 ? 'applied' : 'already-applied' };
  }

  /**
   * "Voltei": carimba `courierReportedReturnAt` em toda entrega do entregador
   * ainda sem `returnedAt` — e, desde 26/09/2026, na `DeliveryRun` de cada
   * corrida dessas paradas que ainda nao o tinha. NAO libera o entregador e
   * NAO grava `returnedAt` — o operador confirma, no recolhimento. Com parada
   * despachada sem relato, e contradicao (voltou com comida na mochila) e a
   * rota recusa com 409.
   *
   * Devolve so o desfecho (Entregas V3 3.1): `applied` quando carimbou alguma
   * parada agora, `already-applied` no "Voltei" repetido.
   *
   * A CORRIDA (Entregas V3 3.3): com `scope.runId`, o bloqueio de parada
   * pendente e o carimbo ficam dentro DESTA corrida — o "Voltei" de uma volta
   * nao e barrado pela corrida seguinte ja atribuida, nem carimba paradas de
   * outra saida. Sem ela (portal antigo), todas as paradas do entregador
   * ainda sem volta confirmada, como sempre.
   */
  async reportReturn(
    run: CourierRunContext,
    now: Date = new Date(),
    scope: { runId?: string | null } = {},
  ): Promise<CourierCommandReport> {
    const runId = scope.runId ?? null;
    // So a corrida pedida, quando o toque a disse. Filtro de CORRIDA, nunca de
    // tenant: tenant e filial continuam literais em cada consulta abaixo.
    const ofRun = runId === null ? {} : { runId };
    // `tenantId`/`branchId` LITERAIS em cada consulta, e nao num objeto
    // espalhado: o gate de escopo por tenant le o argumento como texto.
    /*
     * O "VOLTEI" RELAXADO (Entregas V3 4.5, §2.3). Segura a volta so a parada
     * despachada, sem "Entreguei", SEM a tentativa encerrada pela loja e SEM
     * ocorrencia aberta que nao seja de pagamento: o motoboy que relatou
     * "cliente ausente" pode voltar com a comida antes de a loja responder, e
     * o Recolher decide (`INCIDENT_OPEN` -> "mercadoria voltou").
     */
    const unreportedRows = await this.prisma.deliveryOrder.findMany({
      where: {
        tenantId: run.tenantId,
        branchId: run.branchId,
        courierId: run.courierId,
        status: 'DISPATCHED',
        courierReportedDeliveredAt: null,
        ...ofRun,
      },
      select: { id: true, attemptNo: true, attemptEndedAt: true },
    });
    const openIncidents =
      unreportedRows.length === 0
        ? []
        : await this.prisma.deliveryIncident.findMany({
            where: {
              tenantId: run.tenantId,
              branchId: run.branchId,
              deliveryId: { in: unreportedRows.map((row) => row.id) },
              status: { in: [...ACTIVE_INCIDENT_STATUSES] },
            },
            select: { deliveryId: true, attemptNo: true, kind: true },
          });
    const paymentKinds: readonly string[] = PAYMENT_INCIDENT_KINDS;
    const unreported = unreportedRows.filter(
      (row) =>
        !returnMayCarryGoods({
          attemptEndedAt: row.attemptEndedAt,
          openIncident: openIncidents.some(
            (incident) =>
              incident.deliveryId === row.id &&
              incident.attemptNo === row.attemptNo &&
              !paymentKinds.includes(incident.kind),
          ),
        }),
    ).length;
    if (unreported > 0) {
      throw new ConflictException({
        code: 'COURIER_RUN_STOPS_PENDING',
        message:
          'Ainda há parada sem "Entreguei". Relate cada entrega antes de dizer que voltou.',
      });
    }
    const stamped = await this.prisma.deliveryOrder.updateMany({
      where: {
        tenantId: run.tenantId,
        branchId: run.branchId,
        courierId: run.courierId,
        status: { in: ['DISPATCHED', 'DELIVERED'] },
        returnedAt: null,
        courierReportedReturnAt: null,
        ...ofRun,
      },
      data: { courierReportedReturnAt: now },
    });
    if (stamped.count > 0) {
      await this.touch(run, now);
      const touched = await this.prisma.deliveryOrder.findMany({
        where: {
          tenantId: run.tenantId,
          branchId: run.branchId,
          courierId: run.courierId,
          courierReportedReturnAt: now,
          returnedAt: null,
          ...ofRun,
        },
        select: { id: true, runId: true },
      });
      /*
       * A CORRIDA OUVE O "VOLTEI" (26/09/2026). O recolhimento decide a fase
       * da corrida (`RETURNING` -> `AT_STORE`) pela `DeliveryRun`, e sem este
       * carimbo o relato do motoboy ficaria so nas paradas — o painel veria
       * "voltando" numa corrida cujo entregador ja disse que chegou. Uma
       * escrita para todas as corridas tocadas, so onde ainda nulo: o
       * "Voltei" repetido nao move a hora. Paradas legadas (sem `runId`) nao
       * tem corrida a carimbar.
       */
      const runIds = [
        ...new Set(
          touched
            .map((row) => row.runId)
            .filter((value): value is string => value !== null),
        ),
      ];
      if (runIds.length > 0) {
        await this.prisma.deliveryRun.updateMany({
          where: {
            tenantId: run.tenantId,
            branchId: run.branchId,
            courierId: run.courierId,
            id: { in: runIds },
            courierReportedReturnAt: null,
          },
          data: { courierReportedReturnAt: now },
        });
      }
      for (const row of touched) {
        this.delivery.announceCourierReport(run.tenantId, run.branchId, row.id);
      }
      return { outcome: 'applied' };
    }
    return { outcome: 'already-applied' };
  }

  // ======================================================================
  // Apoio
  // ======================================================================

  /** A linha viva (nao revogada, nao vencida) mais recente do entregador. */
  private liveRun(
    tenantId: string,
    branchId: string,
    courierId: string,
    now: Date,
  ) {
    return this.prisma.courierRunToken.findFirst({
      where: {
        tenantId,
        branchId,
        courierId,
        revokedAt: null,
        expiresAt: { gt: now },
      },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        tokenHash: true,
        expiresAt: true,
        sentAt: true,
        sentVia: true,
        sentCount: true,
        lastSeenAt: true,
        lastPositionAt: true,
      },
    });
  }

  /** So entregas DO ENTREGADOR e da filial da corrida; o resto e 404. */
  /**
   * O PORTAL ANTIGO ANTES DO RECIBO (Entregas V3, incremento 9, V3-MIG01).
   *
   * O envelope de antes da V3 nao diz corrida nem tentativa, e a chave dele e
   * DETERMINISTICA por acao e entrega (`courier.arrived.<entrega>`). Quando a
   * entrega volta para a loja e sai de novo (tentativa 2), o toque antigo
   * chega com a MESMA chave da primeira saida — e o kernel, que confere chave
   * e corpo, devolvia o recibo daquela saida (`replayed`, 200) sem rodar o
   * handler: nada era gravado, mas o aparelho ouvia "feito" para um gesto
   * feito na tela da tentativa nova, e o "Cheguei" antigo nunca mais valia
   * nela.
   *
   * `assertCurrentAttempt` ja recusa o toque sem tentativa numa saida
   * seguinte (`attemptNo > 1`), mas so quando o handler roda. Esta guarda faz
   * a MESMA pergunta ANTES do kernel, e so para o envelope antigo: a recusa
   * recuperavel (409 `COURIER_CLIENT_OUTDATED`, "recarregue a pagina") sai no
   * lugar do recibo velho, e nada e gravado. Linha legada (0) e primeira saida
   * (1) continuam valendo sem o campo, como sempre; entrega de outro
   * entregador segue para o 404 de sempre, dentro do handler.
   */
  async assertLegacyStopCommandAllowed(
    run: CourierRunContext,
    deliveryId: string,
  ): Promise<void> {
    const delivery = await this.prisma.deliveryOrder.findFirst({
      where: {
        id: deliveryId,
        tenantId: run.tenantId,
        branchId: run.branchId,
        courierId: run.courierId,
      },
      select: { attemptNo: true },
    });
    if (delivery && delivery.attemptNo > 1) throw clientOutdated();
  }

  /**
   * O "VOLTEI" ANTIGO, pela mesma razao: a chave dele e a da ULTIMA parada
   * (`courier.return.<entrega>`), e a entrega que saiu de novo como ultima
   * parada repete a chave da volta anterior. Sem corrida no corpo, o "Voltei"
   * antigo vale para todas as paradas do entregador ainda sem volta
   * confirmada; se alguma delas ja e uma saida seguinte, o toque e de uma
   * tela que nao conhece aquela tentativa — mesma recusa recuperavel, antes
   * do kernel.
   */
  async assertLegacyReturnAllowed(run: CourierRunContext): Promise<void> {
    const reentered = await this.prisma.deliveryOrder.count({
      where: {
        tenantId: run.tenantId,
        branchId: run.branchId,
        courierId: run.courierId,
        status: { in: ['DISPATCHED', 'DELIVERED'] },
        returnedAt: null,
        attemptNo: { gt: 1 },
      },
    });
    if (reentered > 0) throw clientOutdated();
  }

  private async findOwnDelivery(run: CourierRunContext, deliveryId: string) {
    const delivery = await this.prisma.deliveryOrder.findFirst({
      where: {
        id: deliveryId,
        tenantId: run.tenantId,
        branchId: run.branchId,
        courierId: run.courierId,
      },
      select: {
        id: true,
        status: true,
        arrivedAt: true,
        courierReportedDeliveredAt: true,
        returnRouteDurationSec: true,
        // O ESTADO DO CODIGO DA PORTA. A guarda do toque precisa dele na mesma
        // leitura que ja acontece: uma consulta a mais aqui seria paga em toda
        // entrega, inclusive nas que nao exigem codigo nenhum.
        deliveryCode: true,
        deliveryCodeAttempts: true,
        deliveryCodeVerifiedAt: true,
        deliveryCodeWaivedAt: true,
        // `codigoPendente` pergunta tambem se a entrega ja foi baixada, entao
        // a coluna vem junto na mesma leitura.
        settledAt: true,
        // A CORRIDA a que a parada pertence (26/09/2026): e nela que o relato
        // da ultima parada carimba a volta prevista. Nula na linha legada.
        runId: true,
        // A TENTATIVA (Entregas V3 3.3): com `runId`, e o que
        // `assertCurrentAttempt` compara com o que o toque disse.
        attemptNo: true,
        // COMO A PORTA PAGA, para recusar uma declaracao onde nao ha o que
        // receber (pre-pago, cortesia). `orderId` puxa ticket e conta so
        // quando uma declaracao de fato chegou.
        orderId: true,
        totalCents: true,
        paymentStatus: true,
        paymentMethod: true,
      },
    });
    if (!delivery) throw new NotFoundException('Entrega não encontrada');
    return delivery;
  }

  /**
   * A conta da porta desta parada, com as mesmas duas consultas escopadas de
   * `readRun` (ticket e conta por `orderId`, nunca `include`). So e chamada
   * quando uma declaracao chegou: o toque comum nao paga por ela.
   */
  private async stopPaymentOf(
    run: CourierRunContext,
    delivery: {
      orderId: string | null;
      totalCents: number;
      paymentStatus: string;
      paymentMethod: PaymentMethod | null;
    },
  ): Promise<CourierStopPayment> {
    const [ticket, bill] = delivery.orderId
      ? await Promise.all([
          this.prisma.publicOrderTicket.findFirst({
            where: {
              tenantId: run.tenantId,
              branchId: run.branchId,
              orderId: delivery.orderId,
            },
            select: {
              id: true,
              paymentIntent: true,
              cashTenderedCents: true,
              cashChangeCents: true,
            },
          }),
          this.prisma.bill.findFirst({
            where: {
              tenantId: run.tenantId,
              branchId: run.branchId,
              orderId: delivery.orderId,
            },
            select: { totalCents: true, paidCents: true },
          }),
        ])
      : [null, null];
    // PAY05 tambem no corpo legado: sem conta, a intencao online so e "pago"
    // com a cobranca do ticket comprovada.
    const ticketCharges =
      ticket && needsTicketCharges(ticket, bill !== null)
        ? await this.prisma.paymentCharge.findMany({
            where: {
              tenantId: run.tenantId,
              branchId: run.branchId,
              publicOrderTicketId: ticket.id,
            },
            select: { status: true },
          })
        : [];
    return stopPayment(delivery, ticket ?? undefined, bill ?? undefined, {
      ticketCharges,
    });
  }

  private async touch(run: CourierRunContext, now: Date) {
    await this.prisma.courierRunToken.updateMany({
      where: { id: run.linkId, tenantId: run.tenantId, branchId: run.branchId },
      data: { lastSeenAt: now },
    });
  }

  private async findCourier(tenantId: string, branchId: string, id: string) {
    const courier = await this.prisma.courier.findFirst({
      where: { id, tenantId, branchId },
      select: { id: true, name: true, isActive: true },
    });
    if (!courier) throw new NotFoundException('Entregador não encontrado');
    return courier;
  }

  private requireBranch(user: JwtPayload): string {
    if (!user.branchId)
      throw new BadRequestException('Usuário sem filial ativa');
    return user.branchId;
  }

  private portalOrigin(): string {
    const configured = courierPortalOrigin(
      this.config.get<string>('PUBLIC_STORE_ORIGIN'),
    );
    if (configured) return configured;
    const production =
      (this.config.get<string>('NODE_ENV') ?? process.env.NODE_ENV) ===
      'production';
    if (!production) return DEV_PORTAL_ORIGIN;
    throw new ServiceUnavailableException({
      code: 'COURIER_LINK_ORIGIN_REQUIRED',
      message:
        'A origem do app público (PUBLIC_STORE_ORIGIN) não está configurada; sem ela não há link para mandar.',
    });
  }

  private keyring() {
    try {
      return publicStoreTokenKeyring(this.config);
    } catch {
      throw new ServiceUnavailableException({
        code: 'COURIER_LINK_SECRET_REQUIRED',
        message:
          'O segredo dos links públicos (PUBLIC_STORE_TOKEN_SECRET) não está configurado.',
      });
    }
  }

  /** A falha do aviso nunca derruba o relato: o refetch da Central cobre. */
  private emit(run: CourierRunContext, event: string, data: unknown) {
    try {
      this.realtime.emitToBranch(run.tenantId, run.branchId, event, data);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      this.logger.warn(`Aviso ${event} nao emitido (${detail})`);
    }
  }
}

/**
 * A DECLARACAO CONFERIDA — ou `null` quando nao houve declaracao nenhuma.
 *
 * Corpo vazio (`{}`, ou ausente) e "nao declarou", e nao um erro: o portal
 * antigo manda o toque sem corpo e a maioria das paradas nao pede nada. A
 * unica regra cruzada que mora aqui e "nota so em dinheiro": `tenderedCents`
 * sem `paymentMethod: 'CASH'` (forma diferente OU forma ausente) e 400 — a
 * nota de um pagamento no cartao seria um numero sem significado que o
 * recolhimento leria como especie.
 */
function normalizeDeclaration(
  input: CourierDeliveredDeclaration | undefined,
): CourierDeclarationWrite | null {
  const paymentMethod = input?.paymentMethod ?? null;
  const tenderedCents = input?.tenderedCents ?? null;
  if (paymentMethod === null && tenderedCents === null) return null;
  if (
    paymentMethod === null ||
    (tenderedCents !== null && paymentMethod !== 'CASH')
  ) {
    throw new BadRequestException({
      code: 'COURIER_DECLARATION_INVALID',
      message: 'A nota recebida só se declara em dinheiro.',
    });
  }
  return { paymentMethod, tenderedCents };
}

/** Os dois formatos de declaracao no mesmo corpo (Entregas V3 4.3). */
/** A nota do motoboy: sem espacos nas pontas; vazia vira nula. */
function normalizedNote(note: string | null | undefined): string | null {
  const trimmed = note?.trim() ?? '';
  return trimmed.length > 0 ? trimmed : null;
}

export function declarationAmbiguous(): BadRequestException {
  return new BadRequestException({
    code: 'COURIER_DECLARATION_AMBIGUOUS',
    message:
      'O pagamento veio em dois formatos ao mesmo tempo. Atualize a página e conclua de novo.',
  });
}

/** Por que a correcao ja nao e do motoboy (D2), ou nulo quando ainda e. */
function correctionBlocker(
  stop: { status: string; settledAt: Date | null },
  context: LockedDoorContext,
): string | null {
  if (stop.status !== 'DELIVERED') return 'NOT_DELIVERED';
  if (stop.settledAt !== null) return 'SETTLED';
  if (context.runCollectedAt !== null) return 'COLLECTED';
  if ((context.latest?.revision ?? 0) >= DOOR_DECLARATION_MAX_REVISIONS) {
    return 'REVISION_LIMIT';
  }
  return null;
}

/**
 * A identidade que desce: a da saida na tela (`splitPortalStops`). A corrida
 * que as paradas apontam mas que o retrato nao achou vira legado sem id — a
 * vista nao afirma uma corrida que o banco nao confirma.
 */
function runIdentityView(
  departure: PortalDeparture | null,
): CourierPortalRunIdentity {
  if (!departure) return { id: null, dispatchedAt: null, legacy: false };
  return {
    id: departure.runId,
    dispatchedAt: departure.dispatchedAt?.toISOString() ?? null,
    legacy: departure.legacy,
  };
}

/**
 * A referencia da corrida da vista (Entregas V3 5.3), sobre as colunas que a
 * revisao do portal observa: paradas vivas desta corrida, as tiradas na rua e
 * a linha da corrida. Sem geometria: o portal nao desenha perna — a volta
 * "com hora" e a hora gravada pelo servidor (que so a grava quando vem de
 * roteirizador). Corrida legada ou sem corrida: nada.
 */
/**
 * O AVISO DE ROTA ATUALIZADA (Entregas V3 5.7), ou nada: so com uma revisao
 * aplicada depois da saida (2 em diante) na corrida da tela, e so a linha
 * DESSA revisao (uma revisao velha nunca vira aviso novo).
 */
function planUpdateView(
  progressRun: { id: string; planRevision: number } | null,
  planRow: {
    revision: number | null;
    appliedAt: Date | null;
    reason: string;
    portalReceivedAt: Date | null;
    portalAcknowledgedAt: Date | null;
  } | null,
  removedStops: CourierPortalRunProgress['removedStops'],
): CourierPortalPlanUpdate | null {
  if (
    !progressRun ||
    !planRow?.appliedAt ||
    planRow.revision !== progressRun.planRevision ||
    progressRun.planRevision < 2
  )
    return null;
  return {
    runId: progressRun.id,
    revision: progressRun.planRevision,
    appliedAt: planRow.appliedAt.toISOString(),
    reason: planRow.reason,
    ackRequired: (removedStops ?? []).some((stop) => stop.goodsOnBoard),
    receivedAt: planRow.portalReceivedAt?.toISOString() ?? null,
    acknowledgedAt: planRow.portalAcknowledgedAt?.toISOString() ?? null,
  };
}

function portalRunProgress(
  active: ReadonlyArray<{
    id: string;
    code: string;
    neighborhood: string | null;
    status: string;
    routeSeq: number | null;
    attemptNo: number;
    runId: string | null;
    latitude: number;
    longitude: number;
    dispatchedAt: Date | null;
    arrivedAt: Date | null;
    deliveredAt: Date | null;
    courierReportedDeliveredAt: Date | null;
    returnedAt: Date | null;
    returnDueAt: Date | null;
  }>,
  removed: ReadonlyArray<{
    id: string;
    code: string;
    neighborhood: string | null;
    status: string;
    routeSeq: number | null;
    attemptNo: number;
    dispatchedAt: Date | null;
    arrivedAt: Date | null;
    cancelledAt: Date | null;
    returnedAt: Date | null;
  }>,
  deliveryRun: {
    id: string;
    dispatchedAt: Date;
    returnDueAt: Date | null;
    returnedAt: Date | null;
    courierReportedReturnAt: Date | null;
    closedAt: Date | null;
  } | null,
  /**
   * A tentativa que a loja encerrou (4.5), lida da OCORRENCIA que a
   * autorizou — e ela que o gatilho da revisao observa, nao a coluna da
   * entrega (ver `attemptEndedAtOf`).
   */
  attemptEndedOf: (deliveryId: string) => Date | null,
): CourierPortalRunProgress {
  if (!deliveryRun) return { next: null, returnInfo: null, removedStops: [] };
  const own = active.filter((row) => row.runId === deliveryRun.id);
  const semPerna = {
    legFromKind: null,
    legFromDeliveryId: null,
    legTargetLatitude: null,
    legTargetLongitude: null,
    hasRouteGeometry: false,
    routeSource: null,
    routeDurationSec: null,
    hasReturnGeometry: false,
    returnRouteSource: null,
    returnRouteDurationSec: null,
  };
  const progress = computeRunProgress({
    run: {
      dispatchedAt: deliveryRun.dispatchedAt,
      // A revisao do plano ainda nao desce ao portal (5.5/5.7): a referencia
      // aqui e a dos fatos, que e o que decide a proxima e a volta.
      planRevision: 1,
      planAppliedAt: null,
      planStartState: null,
      returnedAt: deliveryRun.returnedAt,
      courierReportedReturnAt: deliveryRun.courierReportedReturnAt,
      closedAt: deliveryRun.closedAt,
    },
    stops: [
      ...own.map((row) => ({
        ...semPerna,
        id: row.id,
        code: row.code,
        status: row.status,
        routeSeq: row.routeSeq,
        attemptNo: row.attemptNo,
        latitude: row.latitude,
        longitude: row.longitude,
        dispatchedAt: row.dispatchedAt,
        arrivedAt: row.arrivedAt,
        deliveredAt: row.deliveredAt,
        courierReportedDeliveredAt: row.courierReportedDeliveredAt,
        cancelledAt: null,
        returnedAt: row.returnedAt,
        attemptEndedAt: attemptEndedOf(row.id),
      })),
      ...removed.map((row) => ({
        ...semPerna,
        id: row.id,
        code: row.code,
        status: row.status,
        routeSeq: row.routeSeq,
        attemptNo: row.attemptNo,
        latitude: 0,
        longitude: 0,
        dispatchedAt: row.dispatchedAt,
        arrivedAt: row.arrivedAt,
        deliveredAt: null,
        courierReportedDeliveredAt: null,
        cancelledAt: row.cancelledAt,
        returnedAt: row.returnedAt,
      })),
    ],
  });
  const byId = new Map<string, { code: string; neighborhood: string | null }>(
    [...own, ...removed].map((row) => [row.id, row]),
  );
  let returnInfo: CourierPortalRunProgress['returnInfo'] = null;
  if (progress.next?.kind === 'RETURN') {
    const fromId = progress.returnEstimate?.fromDeliveryId ?? null;
    const from = fromId ? byId.get(fromId) : undefined;
    const dueAt =
      deliveryRun.returnDueAt ??
      own.find((row) => row.id === fromId)?.returnDueAt ??
      null;
    returnInfo = {
      fromDeliveryId: fromId,
      fromCode: from?.code ?? null,
      fromNeighborhood: from?.neighborhood ?? null,
      dueAt: dueAt?.toISOString() ?? null,
      basis: dueAt ? 'ROUTER' : fromId ? 'PENDING' : 'UNKNOWN_ORIGIN',
    };
  }
  return {
    next: progress.next,
    returnInfo,
    removedStops: progress.removed
      .filter((item) => item.reason === 'CANCELLED')
      .map((item) => {
        const row = byId.get(item.deliveryId);
        return {
          deliveryId: item.deliveryId,
          code: row?.code ?? '',
          neighborhood: row?.neighborhood ?? null,
          status: 'CANCELLED' as const,
          removedByStore: true as const,
          visited: item.visited,
          goodsOnBoard: item.goodsOnBoard,
        };
      }),
  };
}

/**
 * A reserva que desce: na ordem de rota (a mesma regra das paradas), so
 * codigo, bairro e itens. Nula quando nao ha nada reservado.
 */
function reservationView(
  rows: readonly DeliveryRow[],
  courierName: string,
  origin: { latitude: number; longitude: number } | null,
): CourierPortalReservation | null {
  if (rows.length === 0) return null;
  const byId = new Map(rows.map((row) => [row.id, row]));
  return {
    stops: buildCourierRunView({
      courierName,
      origin,
      deliveries: rows,
    }).stops.map((stop) => ({
      deliveryId: stop.deliveryId,
      code: stop.code,
      neighborhood: stop.neighborhood,
      items: readItemLines(byId.get(stop.deliveryId)?.items),
    })),
  };
}

/** Ida + volta quando medida; so a ida quando a volta ainda nao existe. */
function travelledMeters(row: {
  distanceMeters: number | null;
  plannedLegMeters: number | null;
  returnDistanceMeters: number | null;
  totalTravelMeters: number | null;
}): number {
  return (
    row.totalTravelMeters ??
    (row.distanceMeters ?? row.plannedLegMeters ?? 0) +
      (row.returnDistanceMeters ?? 0)
  );
}

function kilometres(meters: number): number {
  return Math.round(meters / 100) / 10;
}

/** Exporta o hash para o spec de integracao semear linhas sem o servico. */
export const courierLinkHash = hashRunToken;
