/**
 * A CORRIDA do entregador — modulo PURO.
 *
 * O motoboy abre um link no celular dele, ve as paradas na ordem e toca em
 * "cheguei", "entreguei" e, no fim, "voltei". Este arquivo decide o que ele
 * PODE ver e fazer; a rede, o banco e o parceiro ficam no servico.
 *
 * Tres regras organizam o modulo, e as tres existem porque esta e a unica rota
 * ANONIMA que muda entrega de verdade:
 *
 * 1. **O token e a unica credencial, entao o alcance dele e o gate.** Uma
 *    corrida ve as entregas DAQUELE entregador e nada mais — sem cardapio, sem
 *    caixa, sem outro motoboy. O token expira, e pode ser revogado.
 * 2. **O que o motoboy ve do cliente e o minimo para entregar.** Nome, endereco
 *    e telefone das paradas ATIVAS; nunca o valor do pedido, nunca o documento.
 *    Entrega encerrada vira historico SEM nome, telefone ou endereco. Um link
 *    que vaza nao pode virar lista de clientes.
 * 3. **Nada retrocede, e relato nao e dinheiro.** "Entreguei" nao volta para
 *    "cheguei" e entrega ja encerrada ignora toque repetido. Desde 19/09/2026
 *    "Entreguei" E a entrega: grava `status: DELIVERED` e `deliveredAt` com o
 *    relogio da porta (ver `CourierLinkService.reportDelivered`). O que o
 *    motoboy NUNCA escreve e `settledAt` (dinheiro conferido pela loja) nem
 *    `returnedAt` (a presenca dele na loja, confirmada por quem o recebe):
 *    esses dois sao do recolhimento, que e do operador. `courierReportedReturnAt`
 *    continua sendo so relato.
 */

import {
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto';
import type { PaymentMethod } from '@prisma/client';

/**
 * Tempo de vida do LINK do entregador: 30 dias.
 *
 * Ate 18/09/2026 valia `COURIER_RUN_TTL_MS` de 16 horas — um link de turno.
 * A decisao do dono mudou o objeto: o link e UM por entregador, personalizado,
 * e vive na conversa de WhatsApp dele. Um link que morresse a cada turno
 * obrigaria o operador a mandar outro todo dia e deixaria a conversa cheia de
 * enderecos mortos. Cada ENVIO renova o prazo por mais 30 dias sem trocar o
 * token; quem sai da equipe e revogado, e revogacao vence prazo.
 */
export const COURIER_LINK_TTL_MS = 30 * 24 * 60 * 60 * 1_000;

/**
 * Folga do retorno previsto antes de a tela pedir confirmacao: 10 minutos.
 *
 * `returnDueAt` e o relato da ultima parada + a volta medida no despacho. Dez
 * minutos alem disso sem `returnedAt` e o sinal de que ninguem confirmou —
 * e o sistema PEDE confirmacao em vez de assumir que ele voltou. Constante no
 * codigo, e nao por filial: a folga e a mesma para quem le a tela e para quem
 * esta na rua, e um numero configuravel aqui viraria duas verdades.
 */
export const COURIER_RETURN_GRACE_MINUTES = 10;
export const COURIER_RETURN_GRACE_MS = COURIER_RETURN_GRACE_MINUTES * 60_000;

/**
 * Idade maxima de uma posicao para a tela chamar de "ao vivo".
 *
 * Acima disto o ponto no mapa vira mentira: o motoboy pode ter perdido sinal,
 * fechado o navegador ou acabado o turno. A tela precisa dizer "ha 12 min",
 * nunca desenhar um ponto parado como se fosse atual. Tres minutos porque o
 * portal envia a cada 30 s enquanto aberto: seis envios perdidos seguidos e a
 * diferenca entre "sinal ruim no elevador" e "fechou a pagina".
 */
export const COURIER_POSITION_FRESH_MS = 3 * 60 * 1_000;

/** Admission bounds shared by the live pin and the optional journey history. */
export const COURIER_POSITION_MAX_SAMPLE_AGE_MS = 60_000;
export const COURIER_POSITION_MAX_CLOCK_SKEW_MS = 15_000;
export const COURIER_POSITION_MAX_ACCURACY_METERS = 100;

/**
 * Caminho do portal no app publico (`apps/menu`, host pedir.mawall.com.br).
 *
 * `/pedir/e/<token>`: o prefixo `/pedir/` e o mesmo da loja; `e` (entregador)
 * tem UMA letra de proposito — a gramatica de slug da loja exige tres ou mais
 * caracteres, entao este segmento nunca colide com o nome de um restaurante.
 */
export const COURIER_LINK_PATH_PREFIX = '/pedir/e/';

/** Forma do token no caminho: 32 bytes em base64url, sem folga para lixo. */
export const COURIER_LINK_TOKEN_PATTERN = /^[A-Za-z0-9_-]{16,128}$/;

/**
 * Estados de entrega que o link do entregador enxerga como ABERTOS.
 *
 * NAO existe `ARRIVED` no enum, e isso e uma decisao do sistema, nao um
 * esquecimento: chegar na porta nao muda o estado da entrega — ela continua
 * despachada ate ser entregue. A chegada e um CARIMBO (`arrivedAt`), e e por
 * isso que este modulo pergunta pelo carimbo e nunca por um status de chegada.
 */
const OPEN_DELIVERY_STATUS = new Set(['ASSIGNED', 'DISPATCHED']);

export type CourierRunRow = {
  expiresAt: Date;
  revokedAt: Date | null;
};

export type CourierRunAccess =
  | { ok: true }
  /** Motivos SEPARADOS de proposito: o motoboy precisa saber se pede outro
   *  link (expirou) ou se fala com a loja (revogado). */
  | { ok: false; reason: 'EXPIRED' | 'REVOKED' };

export function checkCourierRun(
  run: CourierRunRow,
  now: Date = new Date(),
): CourierRunAccess {
  // Revogado vence expirado: quem revogou tomou uma decisao, e ela e a
  // informacao mais util para quem esta com o celular na mao.
  if (run.revokedAt !== null) return { ok: false, reason: 'REVOKED' };
  if (run.expiresAt.getTime() <= now.getTime()) {
    return { ok: false, reason: 'EXPIRED' };
  }
  return { ok: true };
}

/** SHA-256 do token. Mesmo padrao do token de acompanhamento do storefront. */
export function hashRunToken(token: string) {
  return createHash('sha256').update(token).digest('hex');
}

/**
 * Comparacao em tempo constante entre dois hashes.
 *
 * A busca no banco ja e por hash (indice unico), entao isto cobre a conferencia
 * final: comparar com `===` vaza, por tempo, quantos caracteres iniciais
 * conferem — e um token de 32 bytes cai por forca bruta muito mais rapido do
 * que a entropia sugere quando ha esse oraculo.
 */
export function runTokenMatches(candidate: string, storedHash: string) {
  const a = Buffer.from(hashRunToken(candidate), 'hex');
  const b = Buffer.from(storedHash, 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * O TOKEN DERIVADO DO ID DA LINHA — para o link poder ser REENVIADO.
 *
 * So o hash vai para o banco; o token cru sai UMA vez, na resposta ao
 * operador. Se ele fosse aleatorio, o segundo envio nao teria como repetir o
 * link (o servidor nao o conhece) e teria de trocar o token — matando o que ja
 * esta na conversa do motoboy. Derivar por HMAC do id da linha com o segredo
 * do ambiente resolve os dois lados: o servidor reconstroi o mesmo token a
 * cada envio, e quem vaza o banco continua sem o segredo. E o mesmo desenho do
 * token de acompanhamento do pedido (`derivedTrackingToken`).
 *
 * O dominio da mensagem (`courier-link:`) separa este HMAC do de tracking:
 * o mesmo segredo nunca produz o mesmo token para dois usos diferentes.
 */
export function derivedCourierLinkToken(runId: string, secret: string) {
  const token = createHmac('sha256', secret)
    .update(`courier-link:${runId}`)
    .digest('base64url');
  return { token, hash: hashRunToken(token) };
}

/** Token aleatorio: so para specs e para o caso sem segredo, que nao reenvia. */
export function randomCourierLinkToken() {
  const token = randomBytes(32).toString('base64url');
  return { token, hash: hashRunToken(token) };
}

/** `/pedir/e/<token>` — o caminho do portal, sem origem. */
export function courierLinkPath(token: string) {
  return `${COURIER_LINK_PATH_PREFIX}${token}`;
}

/**
 * A ORIGEM PUBLICA que entra no link: a ultima de `PUBLIC_STORE_ORIGIN`.
 *
 * A API nao tem uma variavel "dominio da loja"; o que ela tem e a lista de
 * origens do app publico que recebem CORS (`PUBLIC_STORE_ORIGIN`, separada por
 * virgula). O runbook do dominio proprio acrescenta o dominio novo no FIM da
 * lista e depois remove o antigo — entao a ultima entrada e o endereco que o
 * dono quer ver na conversa de WhatsApp. Sem origem configurada nao ha link
 * absoluto, e o servico diz isso em vez de inventar um host.
 */
export function courierPortalOrigin(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const origins = raw
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map(normalizeOrigin)
    .filter((entry): entry is string => entry !== null);
  return origins.length > 0 ? origins[origins.length - 1] : null;
}

function normalizeOrigin(raw: string): string | null {
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    if (url.username || url.password || url.search || url.hash) return null;
    if (url.pathname !== '/' && url.pathname !== '') return null;
    return url.origin;
  } catch {
    return null;
  }
}

/** Uma parada da corrida, como o celular do motoboy a ve. */
export type CourierStop = {
  deliveryId: string;
  code: string;
  /** Posicao na rota. `null` quando a rota ainda nao foi otimizada. */
  sequence: number | null;
  customerName: string;
  phone: string | null;
  addressLine: string;
  neighborhood: string | null;
  latitude: number;
  longitude: number;
  status: string;
  /** Hora real da chegada, quando ele ja tocou em "cheguei". */
  arrivedAt: string | null;
  /** Hora em que ELE disse que entregou. Relato; a baixa e do operador. */
  courierReportedDeliveredAt: string | null;
  /**
   * A MARCA DE ENTREGA da corrida, quando ja existe. Nao e o acerto: quem diz
   * que o dinheiro foi conferido e `DeliveryOrder.settledAt`, que esta tela
   * nao mostra. Hoje os dois nascem juntos, na baixa do operador.
   */
  deliveredAt: string | null;
  /** O que o motoboy pode fazer AGORA nesta parada. */
  canArrive: boolean;
  canDeliver: boolean;
  /**
   * A MERCADORIA VOLTA (Entregas V3 4.5, §2.3): a loja autorizou a volta
   * (`RETURN_TO_STORE`) e a parada continua DISPATCHED ate o Recolher
   * receber a comida. Nao e ativa nem a proxima: nao conta em `remaining` e
   * nao pede "Cheguei". `canDeliver` continua valendo (D9): se o cliente
   * aparecer, o fato fisico vence e a loja e avisada.
   */
  returningGoods: boolean;
  /** Quando a loja encerrou a tentativa (nulo fora da volta). */
  attemptEndedAt: string | null;
  /** Itens em texto curto, so para ele conferir a sacola. Sem preco. */
  items: string[];
};

export type CourierRunView = {
  courierName: string;
  /** Origem da rota: de onde ele sai. */
  origin: { latitude: number; longitude: number } | null;
  stops: CourierStop[];
  /** Paradas ainda abertas. A tela do celular mostra isto grande. */
  remaining: number;
};

export type DeliveryRow = {
  id: string;
  code: string;
  routeSeq: number | null;
  customerName: string;
  phone: string | null;
  addressLine: string;
  neighborhood: string | null;
  latitude: number;
  longitude: number;
  status: string;
  arrivedAt: Date | null;
  /** Opcionais para as linhas antigas: ausente vale como "nao relatado". */
  courierReportedDeliveredAt?: Date | null;
  deliveredAt?: Date | null;
  /**
   * A TENTATIVA ENCERRADA PELA LOJA (Entregas V3 4.5). O portal a le da
   * OCORRENCIA que a autorizou (resolvida com `RETURN_TO_STORE`, mercadoria
   * com o entregador), nao da coluna da entrega: e a ocorrencia que o gatilho
   * da revisao do portal observa. Ausente = tentativa em curso.
   */
  attemptEndedAt?: Date | null;
  items: unknown;
};

/**
 * Monta o que o celular do motoboy mostra.
 *
 * A ordem e `routeSeq` e o codigo desempata. Entrega sem sequencia vai para o
 * FIM e nao para o comeco: ela ainda nao entrou na rota otimizada, e coloca-la
 * primeiro mandaria o motoboy para o lugar errado antes das paradas ja
 * planejadas.
 */
export function buildCourierRunView(input: {
  courierName: string;
  origin: { latitude: number; longitude: number } | null;
  deliveries: readonly DeliveryRow[];
}): CourierRunView {
  const stops = [...input.deliveries]
    .sort((left, right) => {
      const l = left.routeSeq ?? Number.MAX_SAFE_INTEGER;
      const r = right.routeSeq ?? Number.MAX_SAFE_INTEGER;
      return l - r || left.code.localeCompare(right.code);
    })
    .map((delivery) => {
      const reported = delivery.courierReportedDeliveredAt ?? null;
      const returningGoods =
        delivery.status === 'DISPATCHED' &&
        reported === null &&
        (delivery.attemptEndedAt ?? null) !== null;
      return {
        deliveryId: delivery.id,
        code: delivery.code,
        sequence: delivery.routeSeq,
        customerName: delivery.customerName,
        phone: delivery.phone,
        addressLine: delivery.addressLine,
        neighborhood: delivery.neighborhood,
        latitude: delivery.latitude,
        longitude: delivery.longitude,
        status: delivery.status,
        arrivedAt: delivery.arrivedAt?.toISOString() ?? null,
        courierReportedDeliveredAt: reported?.toISOString() ?? null,
        deliveredAt: delivery.deliveredAt?.toISOString() ?? null,
        // Quem ja chegou nao chega de novo. O toque repetido no bolso
        // reescreveria a hora da chegada e apagaria o tempo de porta — a unica
        // medida nova que esta tela produz. Entregar continua liberado depois
        // de chegar: e a sequencia normal. Depois de RELATAR a entrega, nem
        // chegar nem entregar de novo: nada retrocede.
        canArrive:
          delivery.status === 'DISPATCHED' &&
          delivery.arrivedAt === null &&
          reported === null &&
          !returningGoods,
        // D9: a volta autorizada nao tira o "Entreguei" — o fato fisico vence.
        canDeliver: delivery.status === 'DISPATCHED' && reported === null,
        returningGoods,
        attemptEndedAt: returningGoods
          ? (delivery.attemptEndedAt?.toISOString() ?? null)
          : null,
        items: readItemNames(delivery.items),
      };
    });

  return {
    courierName: input.courierName,
    origin: input.origin,
    stops,
    // A parada cuja mercadoria volta nao e mais "a fazer" na rua (4.5).
    remaining: stops.filter(
      (stop) =>
        OPEN_DELIVERY_STATUS.has(stop.status) &&
        stop.courierReportedDeliveredAt === null &&
        !stop.returningGoods,
    ).length,
  };
}

/**
 * Nomes dos itens, sem preco.
 *
 * O motoboy precisa conferir a sacola, nao saber quanto o cliente pagou — e um
 * link que vaza nao pode virar planilha de faturamento. O teto de 20 e a mesma
 * protecao contra payload absurdo usada no resto do sistema.
 */
export function readItemNames(raw: unknown): string[] {
  return readItemLines(raw).map((line) =>
    line.quantity > 1 ? `${line.quantity}x ${line.name}` : line.name,
  );
}

/** A mesma leitura, em pares `{ name, quantity }` para a tela do portal. */
export function readItemLines(
  raw: unknown,
): Array<{ name: string; quantity: number }> {
  if (!Array.isArray(raw)) return [];
  const lines: Array<{ name: string; quantity: number }> = [];
  for (const entry of raw.slice(0, 20)) {
    if (!entry || typeof entry !== 'object') continue;
    const record = entry as Record<string, unknown>;
    const name = typeof record.name === 'string' ? record.name.trim() : '';
    if (!name) continue;
    const qty = Number(record.qty ?? record.quantity);
    lines.push({
      name,
      quantity: Number.isSafeInteger(qty) && qty > 0 ? qty : 1,
    });
  }
  return lines;
}

/*
 * ===========================================================================
 * O QUE O MOTOBOY DECLAROU NA PORTA (26/09/2026)
 * ===========================================================================
 *
 * O recolhimento da corrida calcula a ESPECIE esperada no retorno somando o
 * que cada parada recebeu em dinheiro. Ha tres portas em que o sistema nao
 * sabe como o cliente pagou: a intencao "cartao" do pedido publico nao diz se
 * a maquininha rodou credito ou debito; a entrega de balcao criada sem forma
 * (`UNKNOWN`) nao diz nada; e o dinheiro sem nota combinada nao diz quanto o
 * cliente estendeu. Quem sabe essas tres coisas e quem estava na porta, no
 * segundo em que aconteceram — entao o "Entreguei" aceita a declaracao dele.
 *
 * E DECLARACAO, NAO RECEBIMENTO. Ela nao grava `settledAt`, nao cria
 * `ExternalPaymentRecord` e nao move dinheiro: e o que o recolhimento le para
 * nao pedir ao operador que redigite o que ja foi informado, e o que a
 * auditoria le para saber o que o motoboy afirmou. A gaveta continua sendo
 * fechada por quem recebe a moto de volta.
 */

/**
 * As formas que o motoboy pode declarar — e SO elas.
 *
 * Sao os cinco valores de `PaymentMethod` que existem numa porta: `COURTESY`
 * e `PENDING` nao sao coisa que se recebe, e o dinheiro do marketplace nunca
 * passa pela mao dele. O DTO do controller e o servico leem esta lista para
 * que a validacao e a escrita nunca discordem sobre o que e declaravel.
 */
export const COURIER_DECLARED_PAYMENT_METHODS = [
  'CASH',
  'CREDIT_MACHINE',
  'DEBIT_MACHINE',
  'PIX_EXTERNAL',
  'VOUCHER',
] as const satisfies readonly PaymentMethod[];

export type CourierDeclaredPaymentMethod =
  (typeof COURIER_DECLARED_PAYMENT_METHODS)[number];

/** A declaracao como o portal a le: forma, a nota (so em dinheiro) e a hora. */
export type CourierStopDeclaration = {
  method: PaymentMethod;
  tenderedCents: number | null;
  at: string;
};

/**
 * A declaracao gravada na linha, ou `null`.
 *
 * Forma E hora sao exigidas juntas: a escrita as grava no mesmo `data`, entao
 * uma linha com so uma das duas e uma linha que ninguem desta casa escreveu, e
 * a resposta honesta para ela e "nao declarado" — nunca uma declaracao com a
 * hora inventada. Campos ausentes (chamador antigo) valem como nulos.
 */
export function readCourierDeclaration(
  row:
    | {
        courierDeclaredPaymentMethod?: PaymentMethod | null;
        courierDeclaredTenderedCents?: number | null;
        courierDeclaredAt?: Date | null;
      }
    | undefined,
): CourierStopDeclaration | null {
  const method = row?.courierDeclaredPaymentMethod ?? null;
  const at = row?.courierDeclaredAt ?? null;
  if (method === null || at === null) return null;
  return {
    method,
    tenderedCents: row?.courierDeclaredTenderedCents ?? null,
    at: at.toISOString(),
  };
}

/**
 * ESTA PARADA AINDA PRECISA QUE O MOTOBOY DIGA COMO O CLIENTE PAGOU?
 *
 * Verdadeiro em exatamente tres situacoes, e as tres sao as em que o
 * recolhimento nao consegue calcular a especie sem perguntar a alguem:
 *
 *   - `CARD_ON_DELIVERY`: a intencao do pedido diz "cartao", e credito x
 *     debito e o que a maquininha decidiu na porta;
 *   - `UNKNOWN` com saldo a receber: a entrega de balcao sem forma nenhuma;
 *   - `CASH_ON_DELIVERY` sem a nota combinada (`changeForCents` nulo): o
 *     troco a devolver depende do que o cliente estendeu.
 *
 * Falso quando ja pago ou cortesia (nao ha o que declarar) e quando ja
 * declarado (a primeira declaracao vale; a correcao e do recolhimento). Pix e
 * vale na porta nao entram: a forma ja esta dita e nao ha nota.
 */
export function needsCourierDeclaration(
  payment: {
    method: string;
    changeForCents: number | null;
    totalCents: number | null;
  },
  declared: CourierStopDeclaration | null,
): boolean {
  if (declared !== null) return false;
  if (payment.method === 'CARD_ON_DELIVERY') return true;
  if (payment.method === 'UNKNOWN') return (payment.totalCents ?? 0) > 0;
  if (payment.method === 'CASH_ON_DELIVERY') {
    return payment.changeForCents === null;
  }
  return false;
}

/**
 * A posicao reportada e utilizavel?
 *
 * `0,0` e recusado pelo mesmo motivo do endereco de entrega: e um ponto valido
 * no Golfo da Guine, e um navegador sem permissao de localizacao devolve
 * exatamente isso em alguns aparelhos. Plotar o motoboy no Atlantico e pior que
 * nao ter ponto — quem olha o mapa confia no ponto.
 */
export function usableCourierPosition(
  latitude: unknown,
  longitude: unknown,
): { latitude: number; longitude: number } | null {
  if (typeof latitude !== 'number' || typeof longitude !== 'number') {
    return null;
  }
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
  if (latitude === 0 && longitude === 0) return null;
  if (latitude < -90 || latitude > 90) return null;
  if (longitude < -180 || longitude > 180) return null;
  return { latitude, longitude };
}

/** Legacy clients omit metadata; supplied metadata must describe a usable fix. */
export function usableCourierPositionSample(
  input: {
    lat: unknown;
    lng: unknown;
    accuracyMeters?: unknown;
    recordedAt?: unknown;
  },
  now: Date,
): { latitude: number; longitude: number; at: Date } | null {
  const position = usableCourierPosition(input.lat, input.lng);
  if (!position) return null;
  const accuracy = input.accuracyMeters;
  if (
    accuracy !== undefined &&
    (typeof accuracy !== 'number' ||
      !Number.isFinite(accuracy) ||
      accuracy <= 0 ||
      accuracy > COURIER_POSITION_MAX_ACCURACY_METERS)
  )
    return null;

  const nowMs = now.getTime();
  const capturedMs =
    input.recordedAt === undefined
      ? nowMs
      : typeof input.recordedAt === 'string'
        ? Date.parse(input.recordedAt)
        : Number.NaN;
  if (
    !Number.isFinite(capturedMs) ||
    nowMs - capturedMs > COURIER_POSITION_MAX_SAMPLE_AGE_MS ||
    capturedMs - nowMs > COURIER_POSITION_MAX_CLOCK_SKEW_MS
  )
    return null;

  // A slightly fast device clock must not extend the live pin's lifetime.
  return { ...position, at: new Date(Math.min(capturedMs, nowMs)) };
}

/** A posicao ainda descreve onde ele esta, ou virou historia? */
export function positionIsFresh(
  positionAt: Date | null,
  now: Date = new Date(),
) {
  if (!positionAt) return false;
  const age = now.getTime() - positionAt.getTime();
  return age >= 0 && age <= COURIER_POSITION_FRESH_MS;
}

/**
 * O retorno esta ATRASADO?
 *
 * So do relogio do servidor, e so sobre o que foi gravado: previsto
 * (`returnDueAt`) + 10 minutos de folga, sem `returnedAt`. Sem previsao nao ha
 * atraso — a tela nao pode acusar quem nunca teve prazo.
 */
export function returnIsLate(
  input: { returnDueAt: Date | null; returnedAt: Date | null },
  now: Date = new Date(),
) {
  if (!input.returnDueAt || input.returnedAt) return false;
  return now.getTime() > input.returnDueAt.getTime() + COURIER_RETURN_GRACE_MS;
}

/**
 * O retorno previsto, quando a ULTIMA parada ativa foi relatada.
 *
 * `reportedAt` e o relato dessa parada; `returnRouteDurationSec` e a volta
 * medida no despacho DELA. Sem a medida nao ha previsao: devolver `null` e
 * a resposta honesta — o operador ve "sem previsao" em vez de um horario que
 * ninguem mediu.
 */
export function returnDueFrom(
  reportedAt: Date,
  returnRouteDurationSec: number | null,
): Date | null {
  if (
    returnRouteDurationSec == null ||
    !Number.isFinite(returnRouteDurationSec) ||
    returnRouteDurationSec < 0
  ) {
    return null;
  }
  return new Date(reportedAt.getTime() + returnRouteDurationSec * 1_000);
}

/** O que o portal mostra sobre a volta para a loja. */
export type CourierReturnState = {
  /**
   * Ha parada esperando o "Voltei" e nenhuma despachada sem relato de entrega.
   * Some quando toda parada pendente ja tem o relato de volta, e VOLTA quando
   * a loja despacha de novo — a corrida seguinte tem botao proprio.
   */
  canReturn: boolean;
  /** A volta prevista da frente que ainda espera o "Voltei". */
  returnDueAt: string | null;
  returnLate: boolean;
  /** A confirmacao do OPERADOR, quando ja aconteceu para toda a corrida. */
  returnedAt: string | null;
  /** O relato do motoboy ("voltei"), quando toda parada pendente ja o tem. */
  courierReportedReturnAt: string | null;
};

export type ReturnRow = {
  status: string;
  courierReportedDeliveredAt: Date | null;
  returnDueAt: Date | null;
  returnedAt: Date | null;
  courierReportedReturnAt: Date | null;
  /**
   * O "VOLTEI" RELAXADO (Entregas V3 4.5, §2.3): a parada despachada sem
   * relato NAO segura a volta quando a loja ja encerrou a tentativa
   * (`attemptEndedAt`) ou quando ha ocorrencia aberta que nao e de pagamento
   * — o motoboy volta com a comida antes de a loja responder, e o Recolher
   * decide (`INCIDENT_OPEN` -> `GOODS_RETURNED`). Ausentes = regra de sempre.
   */
  attemptEndedAt?: Date | null;
  openIncident?: boolean;
};

/**
 * Le a volta a partir das entregas do entregador (as que ainda nao voltaram).
 *
 * ===== NAO EXISTE "CORRIDA" NO BANCO, E ISSO E O PONTO =====
 *
 * A entrega nao carrega numero de viagem: o portal le TODA entrega nao
 * retornada do entregador, e `returnedAt` e confirmado UMA A UMA pelo
 * operador. Confirmacao PARCIAL e o caso normal — o operador baixa as duas e
 * confirma o retorno so de uma —, entao a parada esquecida de ontem continua
 * na mesma lista da parada que saiu agora.
 *
 * Quem separa as duas e `awaiting`: as pendentes que AINDA NAO tem o "Voltei".
 * Sem essa separacao, a esquecida responde pela corrida de agora — o botao
 * "Voltei" nunca reaparece (ela ja tem relato) e o celular acusa o atraso do
 * prazo dela com a comida nova na mochila.
 *
 * `canReturn` exige que NENHUMA parada despachada esteja sem relato de
 * entrega: "voltei" com comida na mochila e contradicao, e a tela nao oferece
 * o botao. Depois de relatado, `awaiting` esvazia e o botao fecha — o toque
 * repetido nao carimba de novo (e a escrita concorda: `reportReturn` so
 * carimba linha com `courierReportedReturnAt` nulo).
 */
export function readReturnState(
  rows: readonly ReturnRow[],
  now: Date = new Date(),
): CourierReturnState {
  // So o que ja SAIU da loja espera uma volta: despachada, ou baixada pelo
  // operador e ainda sem retorno. A entrega ainda na bancada (ASSIGNED) nao
  // entra — ninguem volta de onde nao foi.
  const pending = rows.filter(
    (row) =>
      row.returnedAt === null &&
      (row.status === 'DISPATCHED' || row.status === 'DELIVERED'),
  );
  // A FRENTE DE AGORA: pendentes que ainda nao foram relatadas como voltadas.
  const awaiting = pending.filter(
    (row) => row.courierReportedReturnAt === null,
  );
  const unreported = pending.filter(
    (row) =>
      row.status === 'DISPATCHED' &&
      !row.courierReportedDeliveredAt &&
      !returnMayCarryGoods(row),
  );
  // A previsao e a da frente que ainda espera a volta; so quando nao ha mais
  // nenhuma ela pode falar pelo que ficou pendente de confirmacao.
  const due = (awaiting.length > 0 ? awaiting : pending)
    .map((row) => row.returnDueAt)
    .filter((value): value is Date => value !== null)
    .sort((left, right) => right.getTime() - left.getTime())[0];
  // O RELATO fala pela corrida inteira ou nao fala: enquanto uma pendente
  // estiver sem ele, dizer "voltou as HH:MM" seria repetir o carimbo de uma
  // corrida encerrada. Quando todas tem, vale o MAIS RECENTE — o da volta que
  // o motoboy acabou de relatar, e nao o da que o operador esqueceu de fechar.
  const reported =
    pending.length > 0 && awaiting.length === 0
      ? pending
          .map((row) => row.courierReportedReturnAt)
          .filter((value): value is Date => value !== null)
          .sort((left, right) => right.getTime() - left.getTime())[0]
      : undefined;
  const returned =
    rows.length > 0 && pending.length === 0
      ? rows
          .map((row) => row.returnedAt)
          .filter((value): value is Date => value !== null)
          .sort((left, right) => right.getTime() - left.getTime())[0]
      : undefined;
  return {
    canReturn: awaiting.length > 0 && unreported.length === 0,
    returnDueAt: due?.toISOString() ?? null,
    returnLate: returnIsLate(
      { returnDueAt: due ?? null, returnedAt: null },
      now,
    ),
    returnedAt: returned?.toISOString() ?? null,
    courierReportedReturnAt: reported?.toISOString() ?? null,
  };
}

/**
 * A parada despachada sem relato que NAO segura o "Voltei" (4.5): tentativa
 * encerrada pela loja, ou ocorrencia aberta que nao e de pagamento. A MESMA
 * pergunta da guarda do servidor (`reportReturn`) e do botao da tela.
 */
export function returnMayCarryGoods(row: {
  attemptEndedAt?: Date | null;
  openIncident?: boolean;
}): boolean {
  return (row.attemptEndedAt ?? null) !== null || row.openIncident === true;
}

/**
 * A MENSAGEM DO WHATSAPP, pronta para o operador mandar.
 *
 * Nome da filial, paradas em ordem (codigo curto + bairro) e o link na
 * ULTIMA linha, para o WhatsApp destacar. Sem preco e sem nome de cliente:
 * a mensagem circula fora do sistema, e o que o motoboy precisa para
 * reconhecer a rota e o codigo e o bairro — o resto esta atras do link.
 */
export function courierLinkMessage(input: {
  branchName: string;
  courierName: string;
  stops: ReadonlyArray<{ code: string; neighborhood: string | null }>;
  href: string;
}): string {
  const lines = [
    `${input.branchName} — rota de ${input.courierName.trim() || 'hoje'}`,
  ];
  if (input.stops.length === 0) {
    lines.push('Nenhuma parada em rota agora.');
  } else {
    input.stops.forEach((stop, index) => {
      const bairro = stop.neighborhood?.trim();
      lines.push(`${index + 1}. ${stop.code}${bairro ? ` · ${bairro}` : ''}`);
    });
  }
  lines.push('Abra seu portal para ver as paradas e confirmar as entregas:');
  lines.push(input.href);
  return lines.join('\n');
}
