/**
 * A CORRIDA do entregador — modulo PURO.
 *
 * O motoboy abre um link no celular dele, ve as paradas na ordem e toca em
 * "cheguei" e "entreguei". Este arquivo decide o que ele PODE ver e fazer; a
 * rede, o banco e o parceiro ficam no servico.
 *
 * Tres regras organizam o modulo, e as tres existem porque esta e a unica rota
 * ANONIMA que muda entrega de verdade:
 *
 * 1. **O token e a unica credencial, entao o alcance dele e o gate.** Uma
 *    corrida ve as entregas DAQUELE entregador e nada mais — sem cardapio, sem
 *    caixa, sem outro motoboy. O token expira, e pode ser revogado.
 * 2. **O que o motoboy ve do cliente e o minimo para entregar.** Nome, endereco
 *    e telefone; nunca o valor do pedido, nunca o historico, nunca o documento.
 *    Um link que vaza nao pode virar lista de clientes.
 * 3. **Nada retrocede.** "Entreguei" nao volta para "cheguei", e entrega ja
 *    encerrada ignora toque repetido — o polegar do motoboy no bolso nao pode
 *    reabrir uma entrega fechada.
 */

import { createHash, timingSafeEqual } from 'node:crypto';

/** Tempo de vida do link. Um turno longo cabe; uma semana nao. */
export const COURIER_RUN_TTL_MS = 16 * 60 * 60 * 1_000;

/**
 * Idade maxima de uma posicao para a tela chamar de "ao vivo".
 *
 * Acima disto o ponto no mapa vira mentira: o motoboy pode ter perdido sinal,
 * fechado o navegador ou acabado o turno. A tela precisa dizer "ha 12 min",
 * nunca desenhar um ponto parado como se fosse atual.
 */
export const COURIER_POSITION_FRESH_MS = 3 * 60 * 1_000;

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
  /** O que o motoboy pode fazer AGORA nesta parada. */
  canArrive: boolean;
  canDeliver: boolean;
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
    .map((delivery) => ({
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
      // Quem ja chegou nao chega de novo. O toque repetido no bolso
      // reescreveria a hora da chegada e apagaria o tempo de porta — a unica
      // medida nova que esta tela produz. Entregar continua liberado depois de
      // chegar: e a sequencia normal.
      canArrive:
        delivery.status === 'DISPATCHED' && delivery.arrivedAt === null,
      canDeliver: delivery.status === 'DISPATCHED',
      items: readItemNames(delivery.items),
    }));

  return {
    courierName: input.courierName,
    origin: input.origin,
    stops,
    remaining: stops.filter((stop) => OPEN_DELIVERY_STATUS.has(stop.status))
      .length,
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
  if (!Array.isArray(raw)) return [];
  const names: string[] = [];
  for (const entry of raw.slice(0, 20)) {
    if (!entry || typeof entry !== 'object') continue;
    const record = entry as Record<string, unknown>;
    const name = typeof record.name === 'string' ? record.name.trim() : '';
    if (!name) continue;
    const qty = Number(record.qty ?? record.quantity);
    names.push(Number.isSafeInteger(qty) && qty > 1 ? `${qty}x ${name}` : name);
  }
  return names;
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

/** A posicao ainda descreve onde ele esta, ou virou historia? */
export function positionIsFresh(
  positionAt: Date | null,
  now: Date = new Date(),
) {
  if (!positionAt) return false;
  return now.getTime() - positionAt.getTime() <= COURIER_POSITION_FRESH_MS;
}
