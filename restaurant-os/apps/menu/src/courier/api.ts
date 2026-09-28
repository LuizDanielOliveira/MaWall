/**
 * O CONTRATO DO PORTAL DO MOTOBOY — num modulo so.
 *
 * Tudo o que a pagina `/pedir/e/<token>` sabe sobre a API mora aqui: a forma
 * da resposta (`CourierRunView`), as seis rotas, a origem e a maneira de
 * buscar. A API e construida em paralelo por outra frente contra ESTE mesmo
 * desenho; qualquer diferenca entre as duas pontas se reconcilia aqui, e em
 * nenhum outro arquivo.
 *
 * Tres regras que este modulo garante sozinho:
 *
 *   1. O TOKEN SO VIAJA NO CAMINHO. Nunca em query, nunca em cabecalho, nunca
 *      numa mensagem de erro — ele e a credencial inteira do entregador.
 *   2. NADA E CACHEADO. `cache: "no-store"` em toda chamada: a rota e viva
 *      (a parada muda de estado entre uma leitura e outra) e a resposta carrega
 *      nome e endereco de cliente, que nao podem sobreviver num cache de disco.
 *   3. SEM COOKIE, SEM CREDENCIAL. A pagina e anonima; o token e a unica
 *      chave. `credentials: "omit"` vale mesmo que loja e API um dia dividam a
 *      origem.
 *   4. TODA ESCRITA LEVA CHAVE DE IDEMPOTENCIA — E SAO DE DOIS TIPOS. O kernel
 *      da API EXIGE `Idempotency-Key` em toda mutacao: sem politica declarada
 *      a rota responde 500, e sem a chave, 400.
 *      Nos TRES RELATOS a chave nasce da ACAO e do ALVO (`idempotencyKeyFor`),
 *      nunca de um sorteio: o dedo que toca duas vezes, a rede que repete e o
 *      F5 seguido do mesmo toque produzem a MESMA chave, e o servidor grava
 *      uma vez so.
 *      No CODIGO DA PORTA ela e SORTEADA a cada envio (`freshIdempotencyKey`),
 *      e tem de ser: chave deterministica faria o recibo guardar o primeiro
 *      digito errado e devolve-lo para sempre, prendendo a entrega. Cada
 *      "Conferir" e um comando proprio; o recibo existe para a retentativa do
 *      MESMO envio (ver `verifyDeliveryCode`).
 *      A POSICAO e a unica sem chave nenhuma: o kernel a le como leitura.
 *      ENVELOPE V2 (Entregas V3 3.3): quando a view anuncia a tentativa
 *      (`sync` + `stop.attempt`), os quatro comandos levam a chave da
 *      INTENCAO (`commandKey` com a tentativa) e o corpo com `runId`/`attempt`
 *      que o envelope congelou (`deps.body`); as regras acima valem para a
 *      API que ainda nao anuncia.
 *
 * O que se ASSUME alem do contrato combinado (registrado para a reconciliacao):
 *   - `sequence` e `number | null`, como em `courier-run.ts` (rota ainda nao
 *     otimizada = null; a tela usa a ordem do array, nunca o numero).
 *   - `neighborhood` pode ser `null` (a tela omite o bairro).
 *   - `history` cobre a janela de 30 dias; "Hoje" e "7 dias" sao recortes que
 *     a pagina faz sobre ele com `serverNow`.
 *   - `today`, `period.days7` e `period.days30` tem a MESMA forma.
 *   - Os TRES RELATOS respondem a mesma view do GET — a tela renderiza o que
 *     voltou e nunca adianta o estado por conta propria. A POSICAO e a
 *     excecao: ela pode responder a view ou uma confirmacao barata
 *     (`{ ok: true, serverNow }`, 204), e a pagina aceita as duas.
 *   - `stops[].payment` (decisao do dono, 18/09) pode faltar numa API mais
 *     antiga: `null` e "sem linha de pagamento", nunca erro. Dentro dele,
 *     `declared` e `needsDeclaration` (26/09) tambem podem faltar: `null` e
 *     `false`, e o "Entreguei" continua sem corpo.
 *   - `branch.timezone` e o fuso civil da filial. Ele AINDA NAO vem na view (a
 *     API esta acrescentando); ausente ou nulo, a pagina usa o fuso do
 *     aparelho. Este e o nome esperado na reconciliacao: `branch.timezone`,
 *     como no banco e como `resolveBranchDateRange` ja o le no servidor.
 *
 * A VARREDURA DE NULOS (19/09/2026). Campo a campo contra os tipos do servidor
 * (`CourierPortalView`, `CourierPortalStop`, `CourierPortalHistoryItem`,
 * `CourierPortalPeriod`, `CourierReturnState`): todo campo que o servidor
 * declara nulavel e lido aqui com `strOrNull`/`num`-ou-nulo. O unico que exigia
 * `string` de um campo NULAVEL era `history[].dispatchedAt` — e como este
 * parser e o schema de TODA resposta, uma linha assim virava `malformed` e
 * apagava a rota inteira da tela. Qualquer campo novo entra por esta mesma
 * regra: se o servidor pode mandar nulo, o parser aceita nulo.
 */

import {
  ENDPOINT_TIMEOUT_MS,
  fetchJson,
  HttpRequestFailure,
  type RuntimeSchema,
} from "../http-contract.ts";
import {
  parseJourney,
  parseTracking,
  type CourierJourney,
  type CourierTracking,
} from "./journey-types.ts";
import { bool, isRecord, str, strOrNull } from "./parse.ts";

export type CourierStatus = "ON_ROUTE" | "AVAILABLE" | "OFFLINE" | string;
export type StopStatus = "DISPATCHED" | "DELIVERED" | string;

export type CourierStopItem = Readonly<{ name: string; quantity: number }>;

/**
 * AS FORMAS QUE O MOTOBOY PODE DECLARAR NA PORTA (26/09/2026) — a mesma lista
 * de `COURIER_DECLARED_PAYMENT_METHODS` no servidor, letra por letra: sao os
 * cinco valores de `PaymentMethod` que existem numa porta. O servidor recusa
 * qualquer outro com 400, entao esta tela nem chega a oferecer.
 */
export const COURIER_DECLARED_METHODS = [
  "CASH",
  "CREDIT_MACHINE",
  "DEBIT_MACHINE",
  "PIX_EXTERNAL",
  "VOUCHER",
] as const;

export type CourierDeclaredMethod = (typeof COURIER_DECLARED_METHODS)[number];

/**
 * O QUE ELE JA DECLAROU nesta parada, como o servidor gravou: a forma, a nota
 * (so em dinheiro; `null` = nao disse) e a hora. `null` inteiro = nao declarou.
 */
export type CourierStopDeclaration = Readonly<{
  method: string;
  tenderedCents: number | null;
  at: string;
}>;

/**
 * O CORPO OPCIONAL DO "ENTREGUEI": a declaracao que sobe junto do toque.
 *
 * `paymentMethod` e obrigatorio AQUI porque a tela so declara quando ele
 * escolheu uma forma (ou quando a unica duvida era a nota, e a forma e
 * dinheiro por definicao); `tenderedCents` so acompanha `CASH` — o servidor
 * recusa a nota com qualquer outra forma, e esta tela nao a monta.
 */
export type CourierDeliveredDeclaration = Readonly<{
  paymentMethod: CourierDeclaredMethod;
  tenderedCents?: number;
}>;

/**
 * COMO O CLIENTE PAGA NA PORTA — decisao do dono (18/09/2026).
 *
 * `method` e o enum do servidor (CASH, PIX, CARD_ON_DELIVERY, PAID_ONLINE…);
 * a tela mapeia o que conhece e mostra o texto cru do resto. `totalCents` SO
 * vem quando o pagamento e na entrega — `null` significa "ja pago", e nenhum
 * valor aparece. `changeForCents` e o troco pedido, so em dinheiro. Nada disto
 * entra no historico: e informacao para a parada ATIVA, e some com ela.
 *
 * `declared` e `needsDeclaration` entraram em 26/09/2026 com o recolhimento
 * da corrida. `needsDeclaration` e o SERVIDOR dizendo que nao sabe calcular a
 * especie desta parada sem perguntar (cartao sem credito/debito, balcao sem
 * forma, dinheiro sem nota); a tela desenha o seletor so quando ele diz isso, e
 * NUNCA bloqueia o "Entreguei" por causa dele. Ausentes numa API anterior:
 * `null` e `false`, e o cartao fica exatamente como sempre foi.
 */
export type CourierStopPayment = Readonly<{
  method: string;
  changeForCents: number | null;
  totalCents: number | null;
  declared: CourierStopDeclaration | null;
  needsDeclaration: boolean;
  /**
   * A PORTA DO SERVIDOR (Entregas V3 4.2), todos opcionais: `null` numa API
   * anterior, e a tela cai na leitura legada. `state` decide o "Já pago" — so
   * `PAID`, que o servidor so diz com prova (V3-PAY05). `basis` e o que o toque
   * devolve para o servidor conferir (PAY10); `allowedMethods`, as formas que
   * esta porta aceita (PAY09); `declaration`, o que ja foi declarado nela.
   */
  state?: string | null;
  allowedMethods?: readonly CourierDeclaredMethod[] | null;
  basis?: DoorBasis | null;
  declaration?: DoorDeclaration | null;
}>;

export type DoorBasis = Readonly<{
  dueCents: number | null;
  state: string;
  declarationRevision: number | null;
}>;

export type DoorPart = Readonly<{
  method: string;
  amountCents: number;
  tenderedCents: number | null;
}>;

export type DoorDeclaration = Readonly<{
  revision: number;
  outcome: string;
  receivedCents: number;
  parts: readonly DoorPart[];
  correctable: boolean;
}>;

export type CourierStop = Readonly<{
  deliveryId: string;
  code: string;
  sequence: number | null;
  status: StopStatus;
  customerName: string;
  address: string;
  neighborhood: string | null;
  phone: string | null;
  lat?: number | null;
  lng?: number | null;
  note?: string | null;
  dispatchedAt?: string | null;
  /** Sem preco, por contrato: o motoboy confere a sacola, nao a conta. */
  items: readonly CourierStopItem[];
  arrivedAt: string | null;
  /** O RELATO do motoboy. A baixa (`deliveredAt`) continua sendo do operador. */
  courierReportedDeliveredAt: string | null;
  deliveredAt: string | null;
  /**
   * O RESTAURANTE CONFERIU. Vem do servidor, que e quem tem `settledAt`.
   *
   * A tela nao pode mais deduzir isso de `deliveredAt`/`status`: desde que o
   * toque do motoboy marca a entrega, os dois ficam preenchidos pelo relato
   * DELE. Deduzir seria a tela afirmar "confirmada pelo restaurante" sobre
   * dinheiro que ainda esta no bolso de quem esta lendo a tela.
   */
  settled: boolean;
  canArrive: boolean;
  canDeliver: boolean;
  /**
   * ESTA PARADA PEDE O CODIGO DA PORTA ANTES DO "ENTREGUEI"?
   *
   * O CODIGO NUNCA VIAJA ATE AQUI — so este booleano. `CourierStop` desce
   * inteiro como JSON: mandar o numero junto seria entrega-lo a quem ele
   * deveria provar, e qualquer entregador leria os codigos de todas as
   * paradas dele antes de tocar qualquer campainha.
   *
   * Ausente numa API anterior a esta frente: `false`, e a tela desenha o
   * botao como sempre desenhou. E ele vira `false` sozinho quando o motoboy
   * acerta ou quando a loja libera — a tela troca o campo pelo botao sem
   * precisar saber por que.
   */
  requiresCode: boolean;
  /** Ausente numa API mais antiga: a tela simplesmente nao escreve a linha. */
  payment: CourierStopPayment | null;
  /**
   * A TENTATIVA desta parada (Entregas V3): a corrida em que ela esta e o
   * numero da tentativa. Ausente numa API anterior: `null`, e o rascunho fica
   * preso so a entrega, como sempre foi.
   */
  attempt?: CourierStopAttempt | null;
  /**
   * AS OCORRENCIAS DESTA TENTATIVA e a volta com a mercadoria (Entregas V3
   * 4.5, lidas pelo 4.7). Ausentes numa API anterior: vazio e falso.
   */
  incidents?: readonly CourierIncident[];
  returningGoods?: boolean;
}>;

export type CourierStopAttempt = Readonly<{ runId: string | null; no: number }>;

/**
 * UMA OCORRENCIA COMO O PORTAL A LE (`courierIncidentView` do servidor, 4.5):
 * a etapa que o servidor escolheu (`SENT`, `NOTIFIED`, `SEEN`, `ROUTED`,
 * `RESOLVED`), a instrucao da loja com o "Entendi" dele, e o codigo da
 * resolucao. Tres fatos separados — avisada, vista, resolvida — e a tela nao
 * deduz nenhum do outro. `intentId` e o do relato: e por ele que um envio
 * incerto se confirma sem reenviar (INC05).
 */
export type CourierIncident = Readonly<{
  id: string;
  intentId: string | null;
  kind: string;
  stage: string;
  instruction: Readonly<{
    text: string;
    seq: number;
    acked: boolean;
    ackedAt: string | null;
  }> | null;
  resolution: string | null;
}>;

/**
 * O ACERTO PENDENTE da corrida recolhida (INC07): o motivo e o que cada conta
 * ainda deve, pelo servidor. Nenhum numero daqui e somado na tela.
 */
export type CourierSettlement = Readonly<{
  /** A corrida recolhida: e dela o recibo que o bloco mostra (6.6). */
  runId: string | null;
  reason: string;
  pending: readonly Readonly<{
    code: string | null;
    kind: string;
    openCents: number | null;
  }>[];
}>;

/**
 * A REVISAO DA VIEW (Entregas V3): um contador por entregador, mantido pelo
 * banco, que ORDENA as leituras — a tela nunca aceita uma revisao menor que a
 * que ja mostra. `channel` anuncia o canal de mudancas; um canal que esta
 * tela nao conhece vira `null` e ela simplesmente nao o usa.
 */
export type CourierSync = Readonly<{
  revision: number;
  channel: "changes-v1" | null;
}>;

/** O desfecho que o servidor da ao comando — so nas respostas de POST. */
export type CourierCommandOutcome = "applied" | "already-applied" | "replayed";

export type CourierCommandResult = Readonly<{
  outcome: CourierCommandOutcome;
  target: Readonly<{
    deliveryId: string | null;
    runId: string | null;
    attempt: number | null;
  }>;
}>;

/**
 * POR QUE O MOTIVO CHEGA COMO OBJETO.
 *
 * `codigo` e o nome estavel do problema (`PAY_MODEL_UNSET`, `ZONE_WITHOUT_AMOUNT`);
 * `motivo` e a frase pt-BR que o servidor ja escreveu, e e ela que esta tela
 * imprime — este portal nao tem catalogo de traducao. `faixa` so vem em
 * `ZONE_WITHOUT_AMOUNT`, e por isso e nulavel aqui.
 */
export type CourierPayReason = Readonly<{
  codigo: string;
  motivo: string;
  faixa: number | null;
}>;

/**
 * O PAGAMENTO DO PERIODO, DISCRIMINADO — e o `CourierPayTotal` do servidor com
 * o modelo junto.
 *
 * ESTE TIPO EXISTE PARA QUE A TELA NAO CONSIGA LER CENTAVOS QUE NAO EXISTEM.
 * A forma antiga era `{ cents: number, calculadas, pendentes, motivos }`
 * sempre, e foi assim que o heroi de "SEU PAGAMENTO" imprimiu "R$ 0,00" em
 * fonte gigante para um entregador que tinha entregado tres vezes e nao tinha
 * modelo de pagamento cadastrado. O servidor nunca disse zero: ele disse "nao
 * sei calcular, e o motivo e este". Quem inventou o zero foi esta tela.
 *
 * - `nada`: nenhuma entrega deu valor. NAO EXISTE campo de centavos.
 * - `parcial`: uma parte deu valor. O campo se chama `centsCalculados` e NAO e
 *   o total do periodo — so faz sentido dito junto com `pendentes`.
 * - `completo`: so aqui existe `cents`, e so aqui ele e o total. Periodo sem
 *   nenhuma entrega cai aqui com zero, que e um zero de verdade.
 */
export type CourierPay =
  | Readonly<{
      model: string;
      estado: "nada";
      calculadas: 0;
      pendentes: number;
      motivos: readonly CourierPayReason[];
    }>
  | Readonly<{
      model: string;
      estado: "parcial";
      centsCalculados: number;
      calculadas: number;
      pendentes: number;
      motivos: readonly CourierPayReason[];
    }>
  | Readonly<{
      model: string;
      estado: "completo";
      cents: number;
      calculadas: number;
      pendentes: 0;
      motivos: readonly CourierPayReason[];
    }>;

export type CourierTotals = Readonly<{
  delivered: number;
  reported: number;
  /** Das entregas com valor, as ainda sem a volta registrada (6.7). */
  estimated?: number;
  km: number;
  pay: CourierPay;
}>;

export type CourierHistoryEntry = Readonly<{
  deliveryId?: string | null;
  code: string;
  neighborhood: string | null;
  /**
   * NULAVEL, como o servidor declara (`CourierPortalHistoryItem`): a coluna
   * aceita nulo e `unassign` a zera numa entrega que ja pode ter sido
   * despachada. Uma linha assim em trinta dias nao pode derrubar a view
   * inteira — a tela imprime travessao onde nao ha hora de saida.
   */
  dispatchedAt: string | null;
  deliveredAt: string | null;
  km: number;
  kmIncludesReturn: boolean;
  payCents: number | null;
  payReason: string | null;
  /**
   * ESTIMATED ate a volta registrada, CALCULATED depois, UNAVAILABLE sem
   * valor (6.7, FIN07). Nulo numa API anterior. Nenhum estado quer dizer
   * "pago".
   */
  payState?: string | null;
}>;

export type CourierRun = Readonly<{
  stops: readonly CourierStop[];
  canReturn: boolean;
  returnDueAt: string | null;
  returnLate: boolean;
  returnedAt: string | null;
  courierReportedReturnAt: string | null;
  /**
   * A IDENTIDADE DA CORRIDA (Entregas V3) — identidade, nao ordem: quem ordena
   * e `sync.revision`. Ausentes numa API anterior: `null`.
   */
  id?: string | null;
  dispatchedAt?: string | null;
  legacy?: boolean | null;
  /**
   * AS PARADAS QUE A LOJA TIROU DA CORRIDA NA RUA (Entregas V3 5.3/5.7): o
   * portal le so o codigo e se a sacola ainda esta com ele (o servidor manda
   * tambem id e bairro, que a tela nao usa). Ausente numa API anterior: vazio.
   */
  removedStops?: readonly CourierRemovedStop[];
  /**
   * A CORRIDA NO 4.5: as ocorrencias dela (`COURIER_UNABLE`), a mercadoria
   * que volta para a loja e o acerto pendente. Ausentes numa API anterior.
   */
  incidents?: readonly CourierIncident[];
  goodsToReturn?: readonly Readonly<{ code: string | null; reason: string }>[];
  settlement?: CourierSettlement | null;
}>;

export type CourierRemovedStop = Readonly<{
  code: string;
  goodsOnBoard: boolean;
}>;

/**
 * A ROTA ATUALIZADA PELA LOJA (Entregas V3 5.7): a revisao publicada depois
 * da saida. `receivedAt` sobe sozinho quando a tela aplica esta vista;
 * `acknowledgedAt`, no "Entendi". Ausente numa API anterior: `null`.
 */
export type CourierPlanUpdate = Readonly<{
  runId: string;
  revision: number;
  appliedAt: string;
  ackRequired: boolean;
  receivedAt: string | null;
  acknowledgedAt: string | null;
}>;

/**
 * A RESERVA DA PROXIMA SAIDA (Entregas V3 3.4): o que a loja ja atribuiu a quem
 * esta com outra saida na tela. Nunca e parada da corrida — so codigo, bairro e
 * itens para separar a sacola. Ausente numa API anterior: `null`.
 */
export type CourierReservation = Readonly<{
  stops: readonly Readonly<{
    deliveryId: string;
    code: string;
    neighborhood: string | null;
    items: readonly CourierStopItem[];
  }>[];
}>;

export type CourierRunView = Readonly<{
  serverNow: string;
  courier: Readonly<{ name: string; status: CourierStatus }>;
  /**
   * `timezone` e o fuso CIVIL da filial (o mesmo `branch.timezone` com que o
   * servidor fecha o dia em `resolveBranchDateRange`). Uma API mais antiga nao
   * o manda: `null` significa "use o fuso do aparelho", nunca erro.
   */
  branch: Readonly<{
    name: string;
    phone: string | null;
    timezone: string | null;
    address?: string | null;
    lat?: number | null;
    lng?: number | null;
  }>;
  run: CourierRun;
  reservation?: CourierReservation | null;
  planUpdate?: CourierPlanUpdate | null;
  today: CourierTotals;
  period: Readonly<{ days7: CourierTotals; days30: CourierTotals }>;
  history: readonly CourierHistoryEntry[];
  positionFreshMinutes: number;
  tracking?: CourierTracking | null;
  /** Ausente numa API anterior: `null`, e a ordem cai na regra legada. */
  sync?: CourierSync | null;
  /** So nas respostas de comando de uma API V3; `null` em todo o resto. */
  command?: CourierCommandResult | null;
  /**
   * A API sabe o pagamento da porta v2 (Entregas V3 4.3, `capabilities`):
   * so entao a tela monta o bloco novo e manda `paymentBasis`. Falso numa API
   * anterior, que recusaria os campos novos.
   */
  doorV2?: boolean;
  /**
   * A API recebe "Tive um problema" e o "Entendi" (`capabilities.incidents`,
   * 4.5): so entao a tela oferece o painel. Falso numa API anterior.
   */
  canReport?: boolean;
}>;

/**
 * O que a tela precisa saber de uma falha — e so isso.
 *
 *   gone ......... 404 uniforme: inexistente, vencido ou revogado. A tela nao
 *                  distingue porque o servidor tambem nao.
 *   rate ......... 429: "muitas tentativas, espere um minuto".
 *   network ...... nao saiu da maquina, ou estourou o tempo.
 *   unavailable .. 5xx: a API esta fora.
 *   malformed .... a resposta veio com outra forma — contrato divergiu.
 *   other ........ qualquer outro status.
 */
export type CourierRunFailureKind =
  | "gone"
  | "rate"
  | "conflict"
  | "unusable"
  | "network"
  | "unavailable"
  | "malformed"
  | "other";

/** O 409 do "Voltei" quando ainda ha parada sem relato de entrega. */
export const STOPS_PENDING_CODE = "COURIER_RUN_STOPS_PENDING";
/**
 * O 409 do kernel com o MESMO comando ainda em processamento (outra copia do
 * envio segura a chave). Nao e recusa: o desfecho ainda nao existe, e a tela
 * o trata como incerto (Entregas V3 3.3).
 */
export const COMMAND_PENDING_CODE = "IDEMPOTENCY_COMMAND_PENDING";
/** O 409 da intencao de outra tentativa ou corrida (V3-RUN03). */
export const ATTEMPT_STALE_CODE = "COURIER_STOP_ATTEMPT_STALE";
/** O 409 da API nova para um toque sem tentativa numa saida seguinte. */
export const CLIENT_OUTDATED_CODE = "COURIER_CLIENT_OUTDATED";
/** O 400 da posicao que o servidor nao consegue usar (coordenada impossivel). */
export const POSITION_UNUSABLE_CODE = "COURIER_POSITION_UNUSABLE";

/*
 * OS QUATRO DESFECHOS DO CODIGO DA PORTA — e eles sao QUATRO porque o motoboy
 * precisa de quatro respostas diferentes, na porta, com o cliente olhando.
 *
 *   WRONG .... 400: digitou errado, e ainda pode tentar. O servidor conta
 *              quantas faltam em `restantes` (ver `serverDeclaredRestantes`).
 *   RETRY .... 409: o servidor nao conseguiu COBRAR a tentativa e por isso
 *              recusou — falha fechada. Nada foi gasto; tocar de novo resolve.
 *   LOCKED ... 409: as tentativas acabaram. Aqui a tela NAO pode dizer "tente
 *              de novo": seria mentira, e ele ficaria tentando na calcada.
 *   REQUIRED . 409 do "Entreguei": a guarda do servidor barrou um relato sem
 *              codigo conferido. E a rede de seguranca de uma tela velha ou
 *              contornada; com o campo desenhado ele nao deveria aparecer.
 */
export const DELIVERY_CODE_WRONG = "DELIVERY_CODE_WRONG";
export const DELIVERY_CODE_RETRY = "DELIVERY_CODE_RETRY";
export const DELIVERY_CODE_LOCKED = "DELIVERY_CODE_LOCKED";
export const DELIVERY_CODE_REQUIRED = "DELIVERY_CODE_REQUIRED";

/**
 * O CODIGO QUE O SERVIDOR DECLAROU, quando ele declara um — e so ele.
 *
 * Mesma disciplina de `src/api.ts` (`serverDeclaredCode`), pelo mesmo motivo:
 * esta rota e publica e anonima, e o valor acaba governando a frase da tela.
 * Um `code` sem alfabeto e sem teto seria um canal para empurrar bytes
 * arbitrarios para dentro da pagina por cima de uma resposta de erro.
 */
function serverDeclaredCode(payload: unknown): string | null {
  if (!payload || typeof payload !== "object" || !("code" in payload)) {
    return null;
  }
  const code = (payload as { code?: unknown }).code;
  return typeof code === "string" && /^[A-Z][A-Z0-9_]{2,63}$/.test(code)
    ? code
    : null;
}

/**
 * QUANTAS TENTATIVAS AINDA RESTAM — quando o servidor as CONTA, e so entao.
 *
 * Mesma disciplina de `serverDeclaredCode`, e pela mesma razao: o numero
 * governa uma frase na tela de quem esta na porta. Aqui ele tem ainda um
 * segundo dono — a honestidade: ausente, torto ou fora da faixa vira `null`, e
 * a frase sai SEM contagem em vez de sair com um numero inventado. Dizer "resta
 * 1 tentativa" quando o servidor nao disse nada e a mesma falta do "R$ 0,00".
 */
function serverDeclaredRestantes(payload: unknown): number | null {
  if (!payload || typeof payload !== "object" || !("restantes" in payload)) {
    return null;
  }
  const value = (payload as { restantes?: unknown }).restantes;
  return typeof value === "number" &&
    Number.isInteger(value) &&
    value >= 0 &&
    value <= 99
    ? value
    : null;
}

export class CourierRunError extends Error {
  readonly kind: CourierRunFailureKind;
  readonly status: number;
  readonly retryAfterSeconds: number | null;
  /** O `code` do corpo, quando o servidor declarou um no formato dele. */
  readonly code: string | null;
  /** Tentativas restantes do codigo da porta, quando o servidor as contou. */
  readonly restantes: number | null;

  constructor(
    kind: CourierRunFailureKind,
    status: number,
    retryAfterSeconds: number | null = null,
    code: string | null = null,
    restantes: number | null = null,
  ) {
    // A mensagem e o codigo de transporte, nunca o caminho nem o token.
    super(`courier_run_${kind}`);
    this.name = "CourierRunError";
    this.kind = kind;
    this.status = status;
    this.retryAfterSeconds = retryAfterSeconds;
    this.code = code;
    this.restantes = restantes;
  }
}

/**
 * A MESMA origem que `src/api.ts` resolve — a expressao e copiada letra a
 * letra, e um teste compara os dois arquivos como texto. Importar de la
 * arrastaria o cliente inteiro da loja para dentro deste bundle.
 */
const API_ROOT = (
  (import.meta.env?.VITE_API_URL as string | undefined) ?? "/api"
).replace(/\/+$/, "");

const BASE = `${API_ROOT}/public/v1`;

/** O formato do token, o mesmo que `serve.mjs` e a rota reconhecem. */
export const RUN_TOKEN_PATTERN = /^[A-Za-z0-9_-]{16,128}$/;

/** `/run/<token>` mais o sufixo da acao. Token codificado por disciplina. */
export function runPath(token: string, suffix = ""): string {
  return `/run/${encodeURIComponent(token)}${suffix}`;
}

/** O que o kernel aceita como chave: 8 a 200 de `[A-Za-z0-9._:-]`. */
export const IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9._:-]{8,200}$/;

/**
 * Os tres relatos, e so eles, tem chave DETERMINISTICA. O codigo da porta tem
 * chave sorteada (`freshIdempotencyKey`) e a posicao nao tem nenhuma — o
 * kernel a le como leitura.
 */
export type ReportAction = "arrived" | "delivered" | "return";

/**
 * A CHAVE DE IDEMPOTENCIA DE UM RELATO — determinada pela ACAO e pelo ALVO.
 *
 * Nada de sorteio e nada de relogio: a mesma intencao tem de produzir a mesma
 * chave em toda tentativa. O motoboy toca "Entreguei" com luva, no sol, andando
 * — o toque duplo e a regra, nao a excecao; a rede dele cai no meio do POST e o
 * navegador repete; ele da F5 e toca de novo sem saber se pegou. Nos tres casos
 * o servidor precisa ver UMA escrita.
 *
 * O ALVO E A ENTREGA, nunca o token: a chave viaja em cabecalho e pode acabar
 * num log de proxy, e o token e a credencial inteira do entregador. O retorno
 * usa a ULTIMA parada da rota como alvo — e o que distingue o "Voltei" desta
 * rota do "Voltei" da rota seguinte, que tem outra ultima parada.
 */
export function idempotencyKeyFor(
  action: ReportAction,
  deliveryId: string,
): string {
  // O id vem do banco do servidor (uuid), mas quem constroi a chave e esta
  // pagina: um caractere fora do alfabeto viraria 400 no kernel, e trocar em
  // vez de recusar mantem a chave DETERMINISTICA, que e a propriedade que
  // importa. O teto deixa espaco para o prefixo dentro dos 200.
  const target = deliveryId.replace(/[^A-Za-z0-9._:-]/g, "-").slice(0, 160);
  if (target === "") {
    throw new TypeError("courier_idempotency_key_without_target");
  }
  return `courier.${action}.${target}`;
}

/**
 * A CHAVE DO CODIGO DA PORTA — sorteada, uma POR ENVIO.
 *
 * A rota do codigo exige `Idempotency-Key` como as outras (o kernel da API
 * recusa QUALQUER mutacao sem politica), mas ela e a unica em que a chave nao
 * pode nascer da acao e do alvo. Uma chave deterministica por entrega faria o
 * recibo guardar a resposta do PRIMEIRO digito errado e devolve-la para
 * sempre: a entrega ficaria presa na calcada com "codigo errado" eterno.
 *
 * Chave nova por envio faz cada "Conferir" ser um comando proprio. O que o
 * recibo cobre — e e para isso que ele existe — e a RETENTATIVA HTTP do mesmo
 * envio: a rede caiu depois de o servidor cobrar a tentativa, o navegador
 * repete, e o servidor devolve o mesmo desfecho sem gastar uma segunda das
 * cinco tentativas.
 *
 * O SORTEIO E DE `crypto`, e o fallback NAO LANCA. Uma chave fraca colide num
 * universo de 2^128; uma excecao aqui devolveria a entrega ao estado que esta
 * mudanca conserta — o campo do codigo sem saida. `getRandomValues` (e nao
 * `randomUUID`) porque ele vale tambem fora de contexto seguro.
 */
export function freshIdempotencyKey(): string {
  return `courier.code.${newIntentId()}`;
}

/**
 * O SORTEIO DE 128 BITS por tras da chave do codigo — e, desde Entregas V3, a
 * identidade de cada GESTO explicito (`intentId`). Uma intencao nasce uma vez
 * por toque e nunca e reescrita.
 */
export function newIntentId(): string {
  return globalThis.crypto?.getRandomValues
    ? [...globalThis.crypto.getRandomValues(new Uint8Array(16))]
        .map((byte) => byte.toString(16).padStart(2, "0"))
        .join("")
    : // Sem `crypto` no aparelho: tempo mais dois sorteios fracos. Vale menos
      // que 128 bits e esta escrito aqui que vale — o que nao pode e o motoboy
      // ficar sem conferir o codigo porque o navegador dele e velho.
      `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}${Math.random()
        .toString(36)
        .slice(2, 12)}`;
}

/**
 * Os comandos do portal. A posicao nao e comando: e leitura. Os tres ultimos
 * (Entregas V3 4.7) so existem no envelope v2: o relato da ocorrencia, o
 * "Entendi" da instrucao e a correcao da declaracao da porta.
 */
export type CommandKind =
  | "arrive"
  | "deliver"
  | "code"
  | "return"
  | "incident"
  | "ack"
  | "payment";

/**
 * A TENTATIVA QUE O GESTO QUER ATINGIR (envelope v2, Entregas V3 3.3): a
 * corrida e o numero da tentativa da parada como a tela os mostrava. `null`
 * inteiro = o envelope legado (a API nao anunciou tentativa).
 */
export type CommandIdentity = Readonly<{
  runId: string | null;
  attempt: number | null;
}>;

/** Um pedaco da chave: so o alfabeto do kernel, sem o ponto que separa. */
const keySegment = (value: string) =>
  value.replace(/[^A-Za-z0-9_:-]/g, "-").slice(0, 64) || "-";

/**
 * A CHAVE QUE O COMANDO LEVA.
 *
 * ENVELOPE V2 (3.3), quando a API anuncia a tentativa: a chave e da INTENCAO
 * — `courier.v2.<tipo>.<corrida|legacy>.<entrega|run>.<tentativa>.<gesto>`.
 * O gesto (`intentId`, 128 bits) nasce uma vez por toque explicito; o reenvio
 * de uma intencao incerta leva a MESMA chave, e um toque novo, outra. A
 * tentativa esta na chave para que a mesma intencao nunca atinja outra saida
 * da mesma entrega (V3-RUN03).
 *
 * LEGADO, contra a API que ainda nao manda `stop.attempt`: a de antes, byte a
 * byte — os relatos deterministicos (`idempotencyKeyFor`) e o codigo sorteado
 * pelo gesto. Uma API antiga recusaria os campos novos no corpo (400 de campo
 * a mais), entao a tela nova so os manda a quem os anunciou.
 */
export function commandKey(
  kind: CommandKind,
  deliveryId: string,
  intentId: string,
  identity: CommandIdentity | null = null,
): string {
  if (identity === null)
    return kind === "code"
      ? `courier.code.${intentId}`
      : idempotencyKeyFor(
          kind === "arrive"
            ? "arrived"
            : kind === "deliver"
              ? "delivered"
              : "return",
          deliveryId,
        );
  const key = `courier.v2.${kind}.${
    identity.runId === null ? "legacy" : keySegment(identity.runId)
  }.${kind === "return" ? "run" : keySegment(deliveryId)}.${
    identity.attempt ?? 0
  }.${keySegment(intentId)}`;
  // O kernel recusaria com 400 — melhor nao sair do aparelho.
  if (!IDEMPOTENCY_KEY_PATTERN.test(key))
    throw new TypeError("courier_command_key_invalid");
  return key;
}

/**
 * O CORPO DO COMANDO, montado uma vez no gesto e congelado no envelope.
 *
 *   v2 ...... a tentativa (`runId` so quando existe; `attempt` sempre nas
 *             paradas) mais o conteudo do toque — a declaracao do "Entreguei"
 *             ou o codigo. O "Voltei" leva so a corrida, quando ha uma.
 *   legado .. exatamente o de antes: "Cheguei" e "Voltei" sem corpo, o
 *             "Entreguei" so com a declaracao, o codigo so com o codigo.
 *
 * Nulo = POST sem corpo. A serializacao do envelope (`JSON.stringify` sobre o
 * objeto congelado) e a que viaja em todo envio da mesma intencao.
 */
export function commandBody(
  kind: CommandKind,
  identity: CommandIdentity | null,
  payload: Readonly<Record<string, unknown>> | null,
): Readonly<Record<string, unknown>> | null {
  if (identity === null) return payload;
  const body: Record<string, unknown> = {};
  if (identity.runId !== null) body.runId = identity.runId;
  if (kind !== "return") body.attempt = identity.attempt ?? 0;
  Object.assign(body, payload);
  return Object.keys(body).length > 0 ? body : null;
}

function num(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new TypeError(`${field}: number`);
  }
  return value;
}

/**
 * CONTADOR: inteiro seguro e nao negativo. `10.5` ou `"10"` numa revisao nao e
 * "mais ou menos 10" — e resposta torta, e comparar com ela seria ordenar a
 * tela por um numero que o servidor nao mandou.
 */
function int(value: unknown, field: string): number {
  if (!Number.isSafeInteger(value) || (value as number) < 0) {
    throw new TypeError(`${field}: integer`);
  }
  return value as number;
}

/**
 * OS CAMPOS DE ENTREGAS V3, todos OPCIONAIS: a API que ainda nao os manda e a
 * mesma de ontem, e a tela cai na regra legada em vez de derrubar a rota.
 * Presentes, sao conferidos com o mesmo rigor do resto.
 */
function parseSync(value: unknown): CourierSync | null {
  if (value == null) return null;
  if (!isRecord(value)) throw new TypeError("sync: object");
  return {
    revision: int(value.revision, "sync.revision"),
    channel:
      strOrNull(value.channel, "sync.channel") === "changes-v1"
        ? "changes-v1"
        : null,
  };
}

function parseAttempt(
  value: unknown,
  field: string,
): CourierStopAttempt | null {
  if (value == null) return null;
  if (!isRecord(value)) throw new TypeError(`${field}: object`);
  return {
    runId: strOrNull(value.runId, `${field}.runId`),
    no: int(value.no, `${field}.no`),
  };
}

const OUTCOMES: readonly string[] = ["applied", "already-applied", "replayed"];

function parseCommand(value: unknown): CourierCommandResult | null {
  if (value == null) return null;
  if (!isRecord(value)) throw new TypeError("command: object");
  const target = value.target;
  if (!isRecord(target)) throw new TypeError("command.target: object");
  const outcome = str(value.outcome, "command.outcome");
  if (!OUTCOMES.includes(outcome)) {
    throw new TypeError(
      "command.outcome: applied | already-applied | replayed",
    );
  }
  return {
    outcome: outcome as CourierCommandOutcome,
    target: {
      deliveryId: strOrNull(target.deliveryId, "command.target.deliveryId"),
      runId: strOrNull(target.runId, "command.target.runId"),
      attempt:
        target.attempt == null
          ? null
          : int(target.attempt, "command.target.attempt"),
    },
  };
}

function list(value: unknown, field: string): readonly unknown[] {
  if (!Array.isArray(value)) throw new TypeError(`${field}: array`);
  return value;
}

function parsePlanUpdate(value: unknown): CourierPlanUpdate | null {
  if (value == null) return null;
  if (!isRecord(value)) throw new TypeError("planUpdate: object");
  return {
    runId: str(value.runId, "planUpdate.runId"),
    revision: int(value.revision, "planUpdate.revision"),
    appliedAt: str(value.appliedAt, "planUpdate.appliedAt"),
    ackRequired: bool(value.ackRequired, "planUpdate.ackRequired"),
    receivedAt: strOrNull(value.receivedAt, "planUpdate.receivedAt"),
    acknowledgedAt: strOrNull(value.acknowledgedAt, "planUpdate.acknowledgedAt"),
  };
}

function parseReservation(value: unknown): CourierReservation | null {
  if (value == null) return null;
  if (!isRecord(value)) throw new TypeError("reservation: object");
  return {
    stops: list(value.stops, "reservation.stops").map((stop, index) => {
      const field = `reservation.stops[${index}]`;
      if (!isRecord(stop)) throw new TypeError(`${field}: object`);
      return {
        deliveryId: str(stop.deliveryId, `${field}.deliveryId`),
        code: str(stop.code, `${field}.code`),
        neighborhood: strOrNull(stop.neighborhood, `${field}.neighborhood`),
        items: list(stop.items, `${field}.items`).map((item, at) =>
          parseItem(item, `${field}.items[${at}]`),
        ),
      };
    }),
  };
}

function parseItem(value: unknown, field: string): CourierStopItem {
  if (!isRecord(value)) throw new TypeError(`${field}: object`);
  const quantity =
    value.quantity === undefined ? 1 : num(value.quantity, `${field}.quantity`);
  return { name: str(value.name, `${field}.name`), quantity };
}

function parseDeclaration(
  value: unknown,
  field: string,
): CourierStopDeclaration | null {
  if (value === null || value === undefined) return null;
  if (!isRecord(value)) throw new TypeError(`${field}: object`);
  return {
    method: str(value.method, `${field}.method`),
    tenderedCents:
      value.tenderedCents === null || value.tenderedCents === undefined
        ? null
        : num(value.tenderedCents, `${field}.tenderedCents`),
    at: str(value.at, `${field}.at`),
  };
}

const numOrNull = (value: unknown, field: string) =>
  value == null ? null : num(value, field);

function parseDoor(value: Record<string, unknown>, field: string) {
  const basis = value.basis;
  const declaration = value.declaration;
  return {
    state: strOrNull(value.state, `${field}.state`),
    allowedMethods:
      value.allowedMethods == null
        ? null
        : list(value.allowedMethods, `${field}.allowedMethods`).filter(
            (method): method is CourierDeclaredMethod =>
              COURIER_DECLARED_METHODS.includes(method as CourierDeclaredMethod),
          ),
    basis: isRecord(basis)
      ? {
          dueCents: numOrNull(basis.dueCents, `${field}.basis.dueCents`),
          state: str(basis.state, `${field}.basis.state`),
          declarationRevision: numOrNull(
            basis.declarationRevision,
            `${field}.basis.declarationRevision`,
          ),
        }
      : null,
    declaration: isRecord(declaration)
      ? {
          revision: int(declaration.revision, `${field}.declaration.revision`),
          outcome: str(declaration.outcome, `${field}.declaration.outcome`),
          receivedCents: num(
            declaration.receivedCents,
            `${field}.declaration.receivedCents`,
          ),
          parts: list(declaration.parts, `${field}.declaration.parts`).map(
            (part, index) => {
              const at = `${field}.declaration.parts[${index}]`;
              if (!isRecord(part)) throw new TypeError(`${at}: object`);
              return {
                method: str(part.method, `${at}.method`),
                amountCents: num(part.amountCents, `${at}.amountCents`),
                tenderedCents: numOrNull(part.tenderedCents, `${at}.tenderedCents`),
              };
            },
          ),
          correctable: declaration.correctable === true,
        }
      : null,
  };
}

function parsePayment(
  value: unknown,
  field: string,
): CourierStopPayment | null {
  if (value === null || value === undefined) return null;
  if (!isRecord(value)) throw new TypeError(`${field}: object`);
  return {
    ...parseDoor(value, field),
    method: str(value.method, `${field}.method`),
    changeForCents:
      value.changeForCents === null || value.changeForCents === undefined
        ? null
        : num(value.changeForCents, `${field}.changeForCents`),
    totalCents:
      value.totalCents === null || value.totalCents === undefined
        ? null
        : num(value.totalCents, `${field}.totalCents`),
    // Ausentes numa API anterior a 26/09/2026: nao declarou, e nada a
    // perguntar — a mesma regra de `requiresCode`, pelo mesmo motivo (o portal
    // e a API sobem em servicos diferentes).
    declared: parseDeclaration(value.declared, `${field}.declared`),
    needsDeclaration:
      value.needsDeclaration === undefined
        ? false
        : bool(value.needsDeclaration, `${field}.needsDeclaration`),
  };
}

function parseStop(value: unknown, field: string): CourierStop {
  if (!isRecord(value)) throw new TypeError(`${field}: object`);
  return {
    deliveryId: str(value.deliveryId, `${field}.deliveryId`),
    code: str(value.code, `${field}.code`),
    sequence:
      value.sequence === null || value.sequence === undefined
        ? null
        : num(value.sequence, `${field}.sequence`),
    status: str(value.status, `${field}.status`),
    customerName: str(value.customerName, `${field}.customerName`),
    address: str(value.address, `${field}.address`),
    neighborhood: strOrNull(value.neighborhood, `${field}.neighborhood`),
    phone: strOrNull(value.phone, `${field}.phone`),
    lat: value.lat == null ? null : num(value.lat, `${field}.lat`),
    lng: value.lng == null ? null : num(value.lng, `${field}.lng`),
    note: strOrNull(value.note, `${field}.note`),
    dispatchedAt: strOrNull(value.dispatchedAt, `${field}.dispatchedAt`),
    items: list(value.items, `${field}.items`).map((item, index) =>
      parseItem(item, `${field}.items[${index}]`),
    ),
    arrivedAt: strOrNull(value.arrivedAt, `${field}.arrivedAt`),
    courierReportedDeliveredAt: strOrNull(
      value.courierReportedDeliveredAt,
      `${field}.courierReportedDeliveredAt`,
    ),
    deliveredAt: strOrNull(value.deliveredAt, `${field}.deliveredAt`),
    /*
     * A COMPATIBILIDADE MORA AQUI, num lugar so.
     *
     * Painel e Portal sobem em servicos diferentes da Railway, entao existe
     * uma janela em que este app novo fala com uma API antiga. Nela o campo
     * nao vem — e, nessa API antiga, a deducao velha esta CERTA, porque so a
     * baixa do operador produzia `deliveredAt`/`DELIVERED`. Cair para ela e o
     * comportamento exato de antes; exigir o campo derrubaria a tela inteira
     * do motoboy no meio de um deploy.
     */
    settled:
      value.settled === undefined
        ? value.deliveredAt != null || value.status === "DELIVERED"
        : bool(value.settled, `${field}.settled`),
    canArrive: bool(value.canArrive, `${field}.canArrive`),
    canDeliver: bool(value.canDeliver, `${field}.canDeliver`),
    /*
     * Ausente = `false`, pela mesma razao de `settled`: exigir o campo
     * derrubaria a tela inteira do motoboy no meio de um deploy, e "esta
     * parada nao pede codigo" e a verdade historica de toda entrega criada
     * antes desta frente.
     */
    requiresCode:
      value.requiresCode === undefined
        ? false
        : bool(value.requiresCode, `${field}.requiresCode`),
    payment: parsePayment(value.payment, `${field}.payment`),
    attempt: parseAttempt(value.attempt, `${field}.attempt`),
    incidents: parseIncidents(value.incidents, field),
    returningGoods: value.returningGoods === true,
  };
}

/**
 * As ocorrencias (4.5), conferidas com o mesmo rigor do resto; a mensagem
 * cita so o bloco — a leitura torta vira `malformed` do mesmo jeito.
 */
function parseIncidents(value: unknown, field: string): CourierIncident[] {
  return list(value ?? [], field).map((row) => {
    if (!isRecord(row)) throw new TypeError(field);
    const said = row.instruction;
    return {
      id: str(row.id, field),
      intentId: strOrNull(row.intentId, field),
      kind: str(row.kind, field),
      stage: str(row.stage, field),
      instruction: isRecord(said)
        ? {
            text: str(said.text, field),
            seq: int(said.seq, field),
            acked: said.acked === true,
            ackedAt: strOrNull(said.ackedAt, field),
          }
        : null,
      resolution: isRecord(row.resolution)
        ? str(row.resolution.code, field)
        : null,
    };
  });
}

function parseSettlement(value: unknown): CourierSettlement | null {
  if (!isRecord(value)) return null;
  return {
    runId: strOrNull(value.runId, "settlement"),
    reason: str(value.reason, "settlement"),
    pending: list(value.pending, "settlement").map((row) => {
      if (!isRecord(row)) throw new TypeError("settlement");
      return {
        code: strOrNull(row.code, "settlement"),
        kind: str(row.kind, "settlement"),
        openCents: numOrNull(row.openCents, "settlement"),
      };
    }),
  };
}

function parseReason(value: unknown, field: string): CourierPayReason {
  if (!isRecord(value)) throw new TypeError(`${field}: object`);
  return {
    codigo: str(value.codigo, `${field}.codigo`),
    motivo: str(value.motivo, `${field}.motivo`),
    faixa:
      value.faixa === null || value.faixa === undefined
        ? null
        : num(value.faixa, `${field}.faixa`),
  };
}

/**
 * O `estado` decide QUAIS campos existem, e o parser le so os do estado que
 * chegou. Um estado que esta tela nao conhece derruba a view como `malformed`
 * ("Nao consegui ler a rota") — que e a saida honesta: a alternativa seria
 * escolher um campo de dinheiro no escuro, que e exatamente o defeito que este
 * tipo veio fechar.
 */
function parsePay(value: unknown, field: string): CourierPay {
  if (!isRecord(value)) throw new TypeError(`${field}: object`);
  const model = str(value.model, `${field}.model`);
  const estado = str(value.estado, `${field}.estado`);
  const pendentes = num(value.pendentes, `${field}.pendentes`);
  const calculadas = num(value.calculadas, `${field}.calculadas`);
  const motivos = list(value.motivos, `${field}.motivos`).map((motivo, index) =>
    parseReason(motivo, `${field}.motivos[${index}]`),
  );
  if (estado === "nada") {
    return { model, estado, calculadas: 0, pendentes, motivos };
  }
  if (estado === "parcial") {
    return {
      model,
      estado,
      centsCalculados: num(value.centsCalculados, `${field}.centsCalculados`),
      calculadas,
      pendentes,
      motivos,
    };
  }
  if (estado === "completo") {
    return {
      model,
      estado,
      cents: num(value.cents, `${field}.cents`),
      calculadas,
      pendentes: 0,
      motivos,
    };
  }
  throw new TypeError(`${field}.estado: nada | parcial | completo`);
}

function parseTotals(value: unknown, field: string): CourierTotals {
  if (!isRecord(value)) throw new TypeError(`${field}: object`);
  return {
    delivered: num(value.delivered, `${field}.delivered`),
    reported: num(value.reported, `${field}.reported`),
    estimated: value.estimated == null ? 0 : num(value.estimated, field),
    km: num(value.km, `${field}.km`),
    pay: parsePay(value.pay, `${field}.pay`),
  };
}

function parseHistory(value: unknown, field: string): CourierHistoryEntry {
  if (!isRecord(value)) throw new TypeError(`${field}: object`);
  return {
    deliveryId: strOrNull(value.deliveryId, `${field}.deliveryId`),
    code: str(value.code, `${field}.code`),
    neighborhood: strOrNull(value.neighborhood, `${field}.neighborhood`),
    dispatchedAt: strOrNull(value.dispatchedAt, `${field}.dispatchedAt`),
    deliveredAt: strOrNull(value.deliveredAt, `${field}.deliveredAt`),
    km: num(value.km, `${field}.km`),
    kmIncludesReturn: bool(value.kmIncludesReturn, `${field}.kmIncludesReturn`),
    payCents:
      value.payCents === null || value.payCents === undefined
        ? null
        : num(value.payCents, `${field}.payCents`),
    payReason: strOrNull(value.payReason, `${field}.payReason`),
    payState: strOrNull(value.payState, field),
  };
}

/**
 * A forma da view, conferida campo a campo. Campo a mais e ignorado; campo a
 * menos ou de outro tipo derruba a resposta como `malformed` — a tela prefere
 * dizer "nao consegui ler a rota" a desenhar uma parada pela metade.
 */
export function parseRunView(value: unknown): CourierRunView {
  if (!isRecord(value)) throw new TypeError("view: object");
  const courier = value.courier;
  const branch = value.branch;
  const run = value.run;
  const period = value.period;
  const caps = isRecord(value.capabilities) ? value.capabilities : {};
  if (!isRecord(courier)) throw new TypeError("courier: object");
  if (!isRecord(branch)) throw new TypeError("branch: object");
  if (!isRecord(run)) throw new TypeError("run: object");
  if (!isRecord(period)) throw new TypeError("period: object");
  return {
    serverNow: str(value.serverNow, "serverNow"),
    courier: {
      name: str(courier.name, "courier.name"),
      status: str(courier.status, "courier.status"),
    },
    branch: {
      name: str(branch.name, "branch.name"),
      phone: strOrNull(branch.phone, "branch.phone"),
      timezone: strOrNull(branch.timezone, "branch.timezone"),
      address: strOrNull(branch.address, "branch.address"),
      lat: branch.lat == null ? null : num(branch.lat, "branch.lat"),
      lng: branch.lng == null ? null : num(branch.lng, "branch.lng"),
    },
    run: {
      stops: list(run.stops, "run.stops").map((stop, index) =>
        parseStop(stop, `run.stops[${index}]`),
      ),
      canReturn: bool(run.canReturn, "run.canReturn"),
      returnDueAt: strOrNull(run.returnDueAt, "run.returnDueAt"),
      returnLate: bool(run.returnLate, "run.returnLate"),
      returnedAt: strOrNull(run.returnedAt, "run.returnedAt"),
      courierReportedReturnAt: strOrNull(
        run.courierReportedReturnAt,
        "run.courierReportedReturnAt",
      ),
      id: strOrNull(run.id, "run.id"),
      dispatchedAt: strOrNull(run.dispatchedAt, "run.dispatchedAt"),
      legacy: run.legacy == null ? null : bool(run.legacy, "run.legacy"),
      removedStops: list(run.removedStops ?? [], "removedStops").map(
        (stop, index) => {
          const field = `removedStops[${index}]`;
          if (!isRecord(stop)) throw new TypeError(`${field}: object`);
          return {
            code: str(stop.code, `${field}.code`),
            goodsOnBoard: bool(stop.goodsOnBoard, `${field}.goodsOnBoard`),
          };
        },
      ),
      incidents: parseIncidents(run.incidents, "run.incidents"),
      goodsToReturn: list(run.goodsToReturn ?? [], "goodsToReturn").map(
        (row) => {
          if (!isRecord(row)) throw new TypeError("goodsToReturn");
          return {
            code: strOrNull(row.code, "goodsToReturn"),
            reason: str(row.reason, "goodsToReturn"),
          };
        },
      ),
      settlement: parseSettlement(run.settlement),
    },
    reservation: parseReservation(value.reservation),
    planUpdate: parsePlanUpdate(value.planUpdate),
    today: parseTotals(value.today, "today"),
    period: {
      days7: parseTotals(period.days7, "period.days7"),
      days30: parseTotals(period.days30, "period.days30"),
    },
    doorV2: caps.doorPaymentV2 === true,
    canReport: caps.incidents === true,
    history: list(value.history, "history").map((entry, index) =>
      parseHistory(entry, `history[${index}]`),
    ),
    positionFreshMinutes: num(
      value.positionFreshMinutes,
      "positionFreshMinutes",
    ),
    tracking: value.tracking == null ? null : parseTracking(value.tracking),
    sync: parseSync(value.sync),
    command: parseCommand(value.command),
  };
}

export const runViewSchema: RuntimeSchema<CourierRunView> = Object.freeze({
  id: "public.courier-run.v1",
  parse: parseRunView,
});

export type CourierRunClientDeps = Readonly<{
  fetcher?: typeof fetch;
  /** Cancela a chamada — o link venceu ou a pagina foi desmontada. */
  signal?: AbortSignal;
  /**
   * A chave que o ENVELOPE do comando ja carrega (`commandKey`). Ausente, a
   * rota calcula a mesma de sempre.
   */
  idempotencyKey?: string;
  /**
   * O CORPO que o envelope ja carrega, serializado uma vez no gesto
   * (`null` = sem corpo). Presente, ele viaja como esta — e e por isso que o
   * reenvio de uma intencao incerta leva os MESMOS bytes (V3-CMD02). Ausente,
   * a rota monta o corpo legado de sempre.
   */
  body?: string | null;
}>;

function toCourierError(error: unknown): CourierRunError {
  if (!(error instanceof HttpRequestFailure)) {
    return new CourierRunError("other", 0);
  }
  const code = serverDeclaredCode(error.payload);
  if (error.status === 404) return new CourierRunError("gone", 404, null, code);
  if (error.status === 429) {
    return new CourierRunError("rate", 429, error.retryAfterSeconds, code);
  }
  // 409: o servidor sabe algo que esta tela ainda nao sabia — o "Voltei" com
  // parada pendente, e o codigo da porta travado ou com a tentativa nao
  // cobrada. O `code` decide a frase; a tela nunca inventa o motivo de um
  // conflito.
  if (error.status === 409) {
    return new CourierRunError(
      "conflict",
      409,
      null,
      code,
      serverDeclaredRestantes(error.payload),
    );
  }
  // A posicao que o servidor nao consegue usar nao e falha da pagina nem da
  // rede: e um descarte. Ela tem tipo proprio para a tela poder ficar calada.
  if (error.status === 400 && code === POSITION_UNUSABLE_CODE) {
    return new CourierRunError("unusable", 400, null, code);
  }
  if (error.kind === "network" || error.kind === "timeout") {
    return new CourierRunError("network", 0, null, code);
  }
  if (error.kind === "unavailable") {
    // O `Retry-After` do 503 (canal cheio) vira o piso do recuo.
    return new CourierRunError(
      "unavailable",
      error.status,
      error.retryAfterSeconds,
      code,
    );
  }
  if (error.kind === "malformed") {
    return new CourierRunError("malformed", error.status, null, code);
  }
  // O 400 do codigo errado cai AQUI (`kindForHttpStatus` chama 400 de
  // "validation", que este modulo nao distingue): o que o diferencia de
  // qualquer outro 400 e o `code`, e com ele vem a contagem das tentativas.
  return new CourierRunError(
    "other",
    error.status,
    null,
    code,
    serverDeclaredRestantes(error.payload),
  );
}

function requestInit(
  init: RequestInit,
  idempotencyKey: string | null,
): RequestInit {
  return {
    ...init,
    headers: {
      accept: "application/json",
      ...(init.body === undefined
        ? {}
        : { "content-type": "application/json" }),
      // Minusculo e de proposito: cabecalho HTTP nao tem caixa, e um nome
      // so em todo o modulo deixa o dublê do portao e os testes lerem o
      // que a pagina de fato manda.
      ...(idempotencyKey === null ? {} : { "idempotency-key": idempotencyKey }),
    },
    credentials: "omit",
    cache: "no-store",
  };
}

async function request(
  path: string,
  init: RequestInit,
  timeoutMs: number,
  deps: CourierRunClientDeps,
  idempotencyKey: string | null = null,
): Promise<CourierRunView> {
  // O corpo do envelope, quando ha um, vence o corpo legado da rota.
  if (deps.body !== undefined) init = { ...init, body: deps.body ?? undefined };
  try {
    return await fetchJson<CourierRunView>(
      `${BASE}${path}`,
      requestInit(init, deps.idempotencyKey ?? idempotencyKey),
      {
        timeoutMs,
        schema: runViewSchema,
        fetcher: deps.fetcher,
        signal: deps.signal,
      },
    );
  } catch (error) {
    throw toCourierError(error);
  }
}

/**
 * A resposta CRUA, sem schema — para a rota cuja resposta o servidor tem o
 * direito de encolher. Os erros continuam virando `CourierRunError`.
 */
async function requestRaw(
  path: string,
  init: RequestInit,
  timeoutMs: number,
  deps: CourierRunClientDeps,
  key: string | null = null,
): Promise<unknown> {
  try {
    return await fetchJson<unknown>(`${BASE}${path}`, requestInit(init, key), {
      timeoutMs,
      fetcher: deps.fetcher,
      signal: deps.signal,
    });
  } catch (error) {
    throw toCourierError(error);
  }
}

/**
 * A view, quando o corpo for uma view inteira; `null` quando for qualquer
 * outra coisa. NAO e erro: e a resposta barata de uma rota que nao promete
 * mais a view (ver `sendPosition`).
 */
export function runViewOrNull(payload: unknown): CourierRunView | null {
  try {
    return parseRunView(payload);
  } catch {
    return null;
  }
}

/** `GET /run/:token` — a view inteira. */
export function fetchRun(
  token: string,
  deps: CourierRunClientDeps = {},
): Promise<CourierRunView> {
  return request(
    runPath(token),
    { method: "GET" },
    ENDPOINT_TIMEOUT_MS.read,
    deps,
  );
}

/**
 * `POST /run/:token/plan/received` e `.../plan/ack` (Entregas V3 5.7): o
 * recebido (sozinho, quando a tela aplica a vista com a revisao nova) e o
 * "Entendi". A chave e deterministica por tipo, corrida e revisao: reenvio,
 * F5 e duplo toque repetem o recibo, e o primeiro carimbo vence no servidor.
 */
export function stampPlan(
  token: string,
  kind: "received" | "ack",
  plan: Pick<CourierPlanUpdate, "runId" | "revision">,
  deps: CourierRunClientDeps = {},
): Promise<CourierRunView> {
  return request(
    runPath(token, `/plan/${kind}`),
    {
      method: "POST",
      body: JSON.stringify({ runId: plan.runId, revision: plan.revision }),
    },
    ENDPOINT_TIMEOUT_MS.command,
    deps,
    `courier.v2.plan-${kind}.${keySegment(plan.runId)}.${plan.revision}`,
  );
}

/** `POST /run/:token/stops/:deliveryId/arrived` — "Cheguei". */
export function reportArrived(
  token: string,
  deliveryId: string,
  deps: CourierRunClientDeps = {},
): Promise<CourierRunView> {
  return request(
    runPath(token, `/stops/${encodeURIComponent(deliveryId)}/arrived`),
    { method: "POST" },
    ENDPOINT_TIMEOUT_MS.command,
    deps,
    idempotencyKeyFor("arrived", deliveryId),
  );
}

/**
 * `POST /run/:token/stops/:deliveryId/delivered` — "Entreguei" (a entrega).
 *
 * O CORPO E OPCIONAL (26/09/2026): a declaracao de como o cliente pagou, so
 * quando a tela a montou (`declarationRequest`, em `model.ts`). Sem ela o POST
 * sobe SEM corpo, exatamente como antes — a API antiga e a nova leem o mesmo
 * toque.
 *
 * A CHAVE NAO MUDA COM O CORPO. Ela continua sendo `courier.delivered.<id>`,
 * determinada pela acao e pelo alvo: a retentativa do MESMO toque (rede caiu,
 * dedo repetiu) leva a MESMA chave e a MESMA declaracao, e o servidor rele o
 * recibo em vez de gravar duas vezes. Se a declaracao mudasse entre duas
 * tentativas da mesma chave, o kernel recusaria com conflito — e a tela
 * responde a conflito relendo a rota, que mostra o que de fato ficou.
 *
 * So as chaves presentes entram no JSON: `tenderedCents` ausente nao vira
 * `null` no corpo, porque nulo e ausente sao a mesma coisa para o servidor e
 * o fingerprint do kernel nao pode divergir por um detalhe de serializacao.
 */
export function reportDelivered(
  token: string,
  deliveryId: string,
  declaration: CourierDeliveredDeclaration | null = null,
  deps: CourierRunClientDeps = {},
): Promise<CourierRunView> {
  const body =
    declaration === null
      ? {}
      : {
          body: JSON.stringify({
            paymentMethod: declaration.paymentMethod,
            ...(declaration.tenderedCents === undefined
              ? {}
              : { tenderedCents: declaration.tenderedCents }),
          }),
        };
  return request(
    runPath(token, `/stops/${encodeURIComponent(deliveryId)}/delivered`),
    { method: "POST", ...body },
    ENDPOINT_TIMEOUT_MS.command,
    deps,
    idempotencyKeyFor("delivered", deliveryId),
  );
}

/**
 * `POST /run/:token/stops/:deliveryId/code` — o codigo que o cliente dita na
 * porta. A UNICA escrita do Portal cuja chave de idempotencia e SORTEADA, e o
 * sorteio e o ponto inteiro.
 *
 * ATE 19/09/2026 ESTE COMENTARIO DIZIA O CONTRARIO: que a rota ia sem chave
 * "como a rota real exige". Era falso, e o mais caro tipo de falso — virou
 * contrato escrito em tres arquivos. O controlador nao tinha politica de
 * idempotencia nenhuma, e como o interceptor do kernel e GLOBAL, toda mutacao
 * sem politica leva 500 `IDEMPOTENCY_POLICY_MISSING`. Ou seja: o campo do
 * codigo nunca funcionou. O motoboy digitava certo e levava 500, com a comida
 * na mao e a entrega presa na rua.
 *
 * Agora a rota tem recibo como as irmas, so que com chave NOVA A CADA ENVIO
 * (`freshIdempotencyKey`). Uma chave deterministica (`courier.code.<id>`)
 * faria o recibo congelar o PRIMEIRO digito errado e devolve-lo para sempre —
 * o mesmo defeito, por outro caminho. Com chave nova, cada "Conferir" e um
 * comando proprio e errar volta a ser so errar; o que o recibo cobre e a
 * retentativa HTTP do MESMO envio, que assim nao gasta uma segunda das cinco
 * tentativas.
 *
 * A RESPOSTA E A VIEW INTEIRA: conferido o codigo, `requiresCode` daquela
 * parada vira `false` e a tela troca o campo pelo botao "Entreguei" sem
 * precisar saber por que. O valor digitado viaja no corpo e morre ali — ele
 * nao vai para `localStorage`, nem para aviso, nem para rotulo: e o segredo
 * que a porta prova, e quem o guarda e o servidor.
 */
export function verifyDeliveryCode(
  token: string,
  deliveryId: string,
  code: string,
  deps: CourierRunClientDeps = {},
): Promise<CourierRunView> {
  return request(
    runPath(token, `/stops/${encodeURIComponent(deliveryId)}/code`),
    { method: "POST", body: JSON.stringify({ code }) },
    ENDPOINT_TIMEOUT_MS.command,
    deps,
    freshIdempotencyKey(),
  );
}

/**
 * `POST /run/:token/return` — "Voltei" (relato; o operador confirma).
 *
 * `lastDeliveryId` e a ULTIMA parada da rota, e existe so para a chave: sem
 * parada nenhuma nao ha rota para encerrar, e por isso nao ha "Voltei" para
 * mandar (a tela nem desenha o botao).
 */
export function reportReturn(
  token: string,
  lastDeliveryId: string,
  deps: CourierRunClientDeps = {},
): Promise<CourierRunView> {
  return request(
    runPath(token, "/return"),
    { method: "POST" },
    ENDPOINT_TIMEOUT_MS.command,
    deps,
    idempotencyKeyFor("return", lastDeliveryId),
  );
}

/**
 * O RECIBO DA CORRIDA NO PORTAL (Entregas V3 6.6, FIN06): a projecao canonica
 * do servidor (`toCourierView`), no que a tela mostra — a custodia (o dinheiro
 * da loja) e, irmao dela, o ganho dele. Os numeros vem prontos: nenhum e
 * somado, subtraido ou deduzido aqui.
 */
export type CourierReceipt = Readonly<{
  runId: string;
  code: string;
  financial: string;
  expectedCashCents: number | null;
  cashSalesCents: number | null;
  changeFundCents: number | null;
  countedCashCents: number | null;
  differenceCents: number | null;
  /** Quantas paradas a loja ainda confere (sem forma): o esperado e nulo. */
  unknown: number;
  electronic: readonly Readonly<{
    stopCode: string;
    method: string;
    cents: number;
  }>[];
  notReceived: readonly Readonly<{ stopCode: string; remainingCents: number }>[];
  earn: Readonly<{
    state: string;
    cents: number | null;
    calculatedCents: number | null;
  }>;
}>;

/** Uma linha de "Suas corridas": a corrida, o dia e o estado do dinheiro. */
export type CourierRunRow = Readonly<{
  runId: string;
  code: string;
  dispatchedAt: string;
  financial: string;
}>;

const rows = <T>(value: unknown, read: (row: Record<string, unknown>) => T) =>
  list(value, "receipt").map((row) => {
    if (!isRecord(row)) throw new TypeError("receipt");
    return read(row);
  });

export function parseReceipt(raw: unknown): CourierReceipt {
  const field = "receipt";
  if (
    !isRecord(raw) ||
    !isRecord(raw.run) ||
    !isRecord(raw.state) ||
    !isRecord(raw.current) ||
    !isRecord(raw.current.custody) ||
    !isRecord(raw.remuneration)
  )
    throw new TypeError(field);
  const custody = raw.current.custody;
  const count = isRecord(custody.count) ? custody.count : {};
  const earn = raw.remuneration;
  return {
    runId: str(raw.run.id, field),
    code: str(raw.run.code, field),
    financial: str(raw.state.financial, field),
    expectedCashCents: numOrNull(custody.expectedCashCents, field),
    cashSalesCents: numOrNull(custody.cashSalesCents, field),
    changeFundCents: numOrNull(custody.changeFundCents, field),
    countedCashCents: numOrNull(count.countedCashCents, field),
    differenceCents: numOrNull(count.differenceCents, field),
    unknown: list(raw.current.unknown, field).length,
    electronic: rows(raw.current.electronic, (row) => ({
      stopCode: str(row.stopCode, field),
      method: str(row.method, field),
      cents: num(row.cents, field),
    })),
    notReceived: rows(raw.current.notReceived, (row) => ({
      stopCode: str(row.stopCode, field),
      remainingCents: num(row.remainingCents, field),
    })),
    earn: {
      state: str(earn.state, field),
      cents: numOrNull(earn.cents, field),
      calculatedCents: numOrNull(earn.calculatedCents, field),
    },
  };
}

export function parseRuns(
  raw: unknown,
): Readonly<{ items: CourierRunRow[]; next: string | null }> {
  if (!isRecord(raw)) throw new TypeError("runs");
  return {
    items: rows(raw.items, (row) => ({
      runId: str(row.runId, "runs"),
      code: str(row.code, "runs"),
      dispatchedAt: str(row.dispatchedAt, "runs"),
      financial: str(row.financialState, "runs"),
    })),
    next: strOrNull(raw.nextCursor, "runs"),
  };
}

/**
 * `GET /run/:token/runs/:runId/receipt` e `GET /run/:token/runs?cursor=` (6.6):
 * o corpo CRU — quem le e `parseReceipt`/`parseRuns`, e uma resposta torta vira
 * "resumo indisponivel", nunca a rota apagada. Um 404 aqui NAO e o link
 * vencido: e a corrida que ainda nao tem resumo.
 */
export function fetchReceipt(
  token: string,
  runId: string,
  deps: CourierRunClientDeps = {},
): Promise<unknown> {
  return requestRaw(
    runPath(token, `/runs/${encodeURIComponent(runId)}/receipt`),
    { method: "GET" },
    ENDPOINT_TIMEOUT_MS.read,
    deps,
  );
}

export function fetchRuns(
  token: string,
  cursor: string | null,
  deps: CourierRunClientDeps = {},
): Promise<unknown> {
  return requestRaw(
    runPath(token, `/runs${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ""}`),
    { method: "GET" },
    ENDPOINT_TIMEOUT_MS.read,
    deps,
  );
}

/**
 * OS COMANDOS SO DO ENVELOPE v2 (Entregas V3 4.7): `POST .../stops/:id/incidents`
 * e `.../incidents` (o relato), `.../incidents/:id/ack` (o "Entendi") e
 * `.../stops/:id/payment` (a correcao da declaracao, 4.3). A chave e o corpo
 * sao os do envelope (`deps`), congelados no gesto: esta funcao so leva.
 */
export function postCommand(
  token: string,
  suffix: string,
  deps: CourierRunClientDeps = {},
): Promise<CourierRunView> {
  return request(
    runPath(token, suffix),
    { method: "POST" },
    ENDPOINT_TIMEOUT_MS.command,
    deps,
  );
}

/**
 * `POST /run/:token/position` — so latitude e longitude, e SEM chave de
 * idempotencia: o kernel trata a posicao como leitura (ela sobrescreve a
 * ultima, nao acumula), e mandar uma chave aqui seria pedir ao servidor que
 * guardasse um registro por posicao a cada 30 s.
 *
 * A UNICA ROTA QUE PODE RESPONDER DE DUAS FORMAS. Devolver a view inteira aqui
 * custava ~3 000 calculos de pagamento por batida, duas vezes por minuto por
 * entregador, e a API esta trocando isso por uma resposta barata
 * (`{ ok: true, serverNow }` ou 204). As duas servem: view valida, a tela usa;
 * qualquer outro corpo, `null` — e a pagina apenas segue, porque a recarga de
 * 60 s traz o estado. Nada disso vira erro na tela: uma posicao gravada nao e
 * uma leitura de rota falhada.
 */
export async function sendPosition(
  token: string,
  position: Readonly<{
    lat: number;
    lng: number;
    accuracyMeters?: number;
    recordedAt?: string;
  }>,
  deps: CourierRunClientDeps = {},
): Promise<CourierRunView | null> {
  const payload = await requestRaw(
    runPath(token, "/position"),
    {
      method: "POST",
      body: JSON.stringify({
        lat: position.lat,
        lng: position.lng,
        ...(position.accuracyMeters === undefined
          ? {}
          : { accuracyMeters: position.accuracyMeters }),
        ...(position.recordedAt === undefined
          ? {}
          : { recordedAt: position.recordedAt }),
      }),
    },
    ENDPOINT_TIMEOUT_MS.command,
    deps,
  );
  return runViewOrNull(payload);
}

/** O corpo do canal de mudancas: so a revisao e o relogio do servidor. */
export type CourierChange = Readonly<{ revision: number; serverNow: string }>;

/**
 * `GET /run/:token/changes?after=<revisao>` — o canal de mudancas (Entregas V3
 * 3.6). O servidor responde na hora se a revisao dele passou de `after`, ou
 * segura ate 25 s; o teto daqui e o `long-poll` (35 s). O token continua so no
 * caminho: a query leva um numero.
 */
export async function fetchChanges(
  token: string,
  after: number,
  deps: CourierRunClientDeps = {},
): Promise<CourierChange> {
  const raw = await requestRaw(
    runPath(token, `/changes?after=${Math.max(0, Math.trunc(after))}`),
    { method: "GET" },
    ENDPOINT_TIMEOUT_MS["long-poll"],
    deps,
  );
  try {
    if (!isRecord(raw)) throw new TypeError("changes: object");
    return {
      revision: int(raw.revision, "revision"),
      serverNow: str(raw.serverNow, "serverNow"),
    };
  } catch {
    throw new CourierRunError("malformed", 200);
  }
}

export async function fetchJourney(
  token: string,
  deliveryId: string,
  deps: CourierRunClientDeps = {},
): Promise<CourierJourney> {
  const raw = await requestRaw(
    runPath(token, `/stops/${encodeURIComponent(deliveryId)}/journey`),
    { method: "GET" },
    ENDPOINT_TIMEOUT_MS.read,
    deps,
  );
  try {
    return parseJourney(raw);
  } catch {
    throw new CourierRunError("malformed", 200);
  }
}

export async function setTracking(
  token: string,
  enabled: boolean,
  consentVersion: string,
  deps: CourierRunClientDeps = {},
): Promise<CourierTracking> {
  const raw = await requestRaw(
    runPath(token, "/tracking"),
    { method: "POST", body: JSON.stringify({ enabled, consentVersion }) },
    ENDPOINT_TIMEOUT_MS.command,
    deps,
    freshIdempotencyKey(),
  );
  try {
    return parseTracking(raw);
  } catch {
    throw new CourierRunError("malformed", 200);
  }
}
