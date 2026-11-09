/*
 * A ENTREGA DO NOVO PEDIDO (W3): o endereco, a cotacao e as regras do passo 1.
 *
 * Tudo puro (sem React, sem rede): o modal guarda isto em `draft.address`, o
 * controle cota pelo ponto e os testes de `lib/novo-pedido-entrega*.test.mjs`
 * leem as mesmas funcoes.
 *
 * Regras que vieram do prototipo e da critica:
 * - escolher o endereco nunca e implicito: sem candidato escolhido nao ha
 *   ponto; sem numero (ou "Sem numero" marcado) nao ha confirmacao (A1);
 * - endereco aproximado (o mapa achou a rua, nao a porta) pede conferencia
 *   com o cliente ou o pino movido a mao;
 * - a taxa e do servidor: a cotacao e por ponto e so vale a ultima pedida
 *   (a resposta atrasada de um ponto velho nunca substitui a nova);
 * - fora da area: "Virar retirada" ou "Entregar mesmo assim" com motivo;
 * - complemento e referencia ainda nao tem coluna no servidor (S2): viajam
 *   dentro do `address`, na convencao da via do entregador (`courier-slip`).
 *
 * Comentario sem acento de proposito (catraca de i18n).
 */
import type { AddressCandidate } from "../../../lib/api";
import type { Draft } from "./draft";

export type Point = { lat: number; lng: number };

export type Place = {
  /** Candidato da busca, cliente salvo (`saved:`) ou usado ha pouco (`recent:`). */
  id: string;
  /** Rotulo completo do provedor (ou o endereco salvo, ja composto). */
  label: string;
  /** So a rua, sem numero. */
  street: string;
  /** O numero que o provedor achou (null = achou so a rua). */
  houseNumber: string | null;
  district: string | null;
  city: string | null;
  state: string | null;
  postalCode: string | null;
  lat: number;
  lng: number;
  /** O provedor nao garante a porta (rua, interpolado, impreciso). */
  approx: boolean;
  /**
   * Endereco ja composto (cliente salvo): numero, complemento e referencia
   * vieram dentro do rotulo. Nao pede numero de novo.
   */
  whole: boolean;
  /** Quando foi usado pela ultima vez (cliente salvo, usado ha pouco). */
  usedAt: string | null;
  /** Distancia em linha reta da busca (so para a lista). */
  km: number | null;
};

export type Quote =
  | { state: "loading" }
  | { state: "error" }
  | {
      state: "ready";
      km: number | null;
      feeCents: number | null;
      /** Minutos por rua; null quando o roteirizador degradou. */
      etaMinutes: number | null;
      out: boolean;
      /** A distancia saiu de linha reta (roteirizador degradado). */
      estimated: boolean;
      maxKm: number;
    };

export type DeliveryAddress = {
  query: string;
  place: Place | null;
  number: string;
  noNumber: boolean;
  complement: string;
  reference: string;
  /** Pino movido a mao: vence o provedor. */
  pin: Point | null;
  /** "Conferi rua e numero com o cliente". */
  approxOk: boolean;
  confirmed: boolean;
  /** Tentou confirmar com algo faltando: o campo que falta acende. */
  tried: boolean;
  quote: Quote | null;
  /** "Entregar mesmo assim" (fora da area). */
  force: boolean;
  reason: string;
};

export const EMPTY_ADDRESS: DeliveryAddress = Object.freeze({
  query: "",
  place: null,
  number: "",
  noNumber: false,
  complement: "",
  reference: "",
  pin: null,
  approxOk: false,
  confirmed: false,
  tried: false,
  quote: null,
  force: false,
  reason: "",
}) as DeliveryAddress;

export const ADDRESS_MAX = 300;
export const COMPLEMENT_MAX = 60;
export const REFERENCE_MAX = 120;
export const NUMBER_MAX = 20;
/** Acima disto a coordenada nao localiza uma casa: no maximo um quarteirao. */
const IMPRECISE_ABOVE_METERS = 120;

/** O endereco do rascunho, sempre com todos os campos (rascunho velho incluido). */
export function addressOf(draft: Pick<Draft, "address">): DeliveryAddress {
  const raw = draft.address as Partial<DeliveryAddress> | null;
  if (!raw || typeof raw !== "object") return EMPTY_ADDRESS;
  return { ...EMPTY_ADDRESS, ...raw };
}

export function isApproxCandidate(candidate: AddressCandidate): boolean {
  return (
    candidate.kind !== "address" ||
    candidate.numberMatched === false ||
    ["interpolated", "approximate"].includes(candidate.accuracy ?? "") ||
    candidate.precisionMeters > IMPRECISE_ABOVE_METERS
  );
}

const clean = (value: string | null | undefined) => {
  const text = (value ?? "").trim();
  return text ? text : null;
};

/**
 * A rua e o lugar de um candidato. Nem todo provedor separa os campos (o
 * Nominatim manda so o rotulo): a rua e o primeiro pedaco do rotulo e o lugar
 * sao os seguintes, sem regiao, pais nem CEP, ate tres.
 */
export function candidateParts(candidate: AddressCandidate): { street: string; context: string[] } {
  const street = clean(candidate.street) ?? candidate.label.split(", ")[0] ?? candidate.label;
  const known = [clean(candidate.district), clean(candidate.city), clean(candidate.state)].filter(
    (part): part is string => Boolean(part),
  );
  if (known.length) return { street, context: known };
  const pieces = (candidate.fullLabel || candidate.label)
    .split(", ")
    .slice(1)
    .filter((part) => !/^Regi.o |^Brasil$|^Brazil$|^\d{5}-?\d{3}$/.test(part.trim()));
  return { street, context: pieces.slice(0, 3) };
}

export function placeFromCandidate(candidate: AddressCandidate): Place {
  const number = clean(candidate.houseNumber);
  const parts = candidateParts(candidate);
  const known = Boolean(clean(candidate.district) || clean(candidate.city));
  return {
    id: candidate.id,
    label: candidate.fullLabel || candidate.label,
    street: parts.street,
    houseNumber: number && number !== "S/N" ? number : null,
    district: known ? clean(candidate.district) : parts.context[0] ?? null,
    city: known ? clean(candidate.city) : parts.context.slice(1).join(", ") || null,
    state: known ? clean(candidate.state) : null,
    postalCode: clean(candidate.postalCode),
    lat: candidate.lat,
    lng: candidate.lng,
    approx: isApproxCandidate(candidate),
    whole: false,
    usedAt: null,
    km: candidate.distanceKm,
  };
}

/** O ultimo endereco do cliente salvo: ja tem numero e o ponto confirmado. */
export function placeFromSaved(
  saved: { label: string; lat: number; lng: number; at: string },
  customerId: string,
): Place {
  const [head, ...rest] = saved.label.split(", ");
  return {
    id: `saved:${customerId}`,
    label: saved.label,
    street: head ?? saved.label,
    houseNumber: null,
    district: rest.length > 1 ? rest[1] ?? null : null,
    city: null,
    state: null,
    postalCode: null,
    lat: saved.lat,
    lng: saved.lng,
    approx: false,
    whole: true,
    usedAt: saved.at,
    km: null,
  };
}

/** O numero que vai no endereco ("S/N" quando nao ha). */
export function numberOf(address: DeliveryAddress): string {
  return address.noNumber ? "S/N" : address.number.trim();
}

/** O ponto que vale: o pino movido a mao ou o do provedor. */
export function pointOf(address: DeliveryAddress): Point | null {
  if (address.pin) return address.pin;
  return address.place ? { lat: address.place.lat, lng: address.place.lng } : null;
}

/** Falta o numero (A1): so endereco de busca, nunca o ja composto. */
export function needsNumber(address: DeliveryAddress): boolean {
  return Boolean(address.place && !address.place.whole && !address.noNumber && !address.number.trim());
}

/**
 * O endereco e aproximado e ninguem conferiu: o provedor achou so a rua, ou
 * o numero digitado nao e o que o provedor achou (o ponto continua no meio da
 * rua). O pino movido a mao conta como conferido.
 */
export function needsApproxCheck(address: DeliveryAddress): boolean {
  const place = address.place;
  if (!place || place.whole || address.pin || address.approxOk) return false;
  if (place.approx) return true;
  const typed = numberOf(address);
  return Boolean(typed && typed !== "S/N" && typed !== (place.houseNumber ?? ""));
}

/** A primeira linha do endereco: "Rua Dom Aguirre, 1500". */
export function streetLine(address: DeliveryAddress): string {
  const place = address.place;
  if (!place) return "";
  if (place.whole) return place.label.split(" · ")[0].split(", ").slice(0, 2).join(", ");
  const number = numberOf(address);
  return number ? `${place.street}, ${number}` : place.street;
}

/** Bairro e cidade (a segunda linha do cartao). */
export function contextLine(place: Place): string {
  if (place.whole) return place.label.split(", ").slice(2).join(", ");
  return [place.district, place.city].filter(Boolean).join(" · ");
}

function joinAddress(
  head: string,
  complement: string,
  context: string,
  reference: string,
): string {
  return (
    head +
    (complement ? ` \u2014 ${complement}` : "") +
    (context ? `, ${context}` : "") +
    (reference ? ` · Ref.: ${reference}` : "")
  );
}

/**
 * O `address` do `POST /delivery`: rua, numero, complemento, bairro e cidade,
 * referencia. Ate 300 caracteres: se passar, a referencia encolhe primeiro,
 * depois o complemento; a rua e o numero nunca.
 */
export function composeAddress(address: DeliveryAddress): string {
  const place = address.place;
  if (!place) return "";
  const complement = address.complement.trim().slice(0, COMPLEMENT_MAX);
  const reference = address.reference.trim().slice(0, REFERENCE_MAX);
  const head = place.whole ? place.label : streetLine(address);
  const context = place.whole
    ? ""
    : [place.district, place.city, place.state].filter(Boolean).join(", ");
  let text = joinAddress(head, complement, context, reference);
  if (text.length > ADDRESS_MAX && reference) {
    const room = Math.max(0, reference.length - (text.length - ADDRESS_MAX));
    text = joinAddress(head, complement, context, reference.slice(0, room).trim());
  }
  if (text.length > ADDRESS_MAX && complement) {
    const room = Math.max(0, complement.length - (text.length - ADDRESS_MAX));
    text = joinAddress(head, complement.slice(0, room).trim(), context, "");
  }
  return text.slice(0, ADDRESS_MAX);
}

export const quoteReady = (address: DeliveryAddress) =>
  address.quote?.state === "ready" ? address.quote : null;

/**
 * O motivo do fora do raio que o envio leva: so com a taxa calculada fora do
 * raio, "Entregar mesmo assim" e 3 letras ou mais (o mesmo corte de 200 do
 * corpo de `POST /delivery`).
 */
export function outReasonSent(address: DeliveryAddress): string | null {
  const reason = address.reason.trim();
  return quoteReady(address)?.out && address.force && reason.length >= 3 ? reason.slice(0, 200) : null;
}

/** Os tetos do servidor (`delivery-fulfillment-note.ts`). */
export const DELIVERY_NOTE_MAX = 200;
const FULFILLMENT_NOTE_MAX = 300;

/** Uma linha so, como o servidor guarda a nota (quebra de linha vira espaco). */
function oneLine(text: string): string {
  return text.replace(/\s*[\r\n]+\s*/g, " ").trim();
}

/** O tamanho da observacao como o servidor conta: uma linha, ponto de codigo. */
export function noteSize(note: string): number {
  return Array.from(oneLine(note)).length;
}

/**
 * QUANTO CABE DE VERDADE NA OBSERVACAO DA ENTREGA (critico A3, 09/11/2026).
 *
 * O servidor junta numa linha so o endereco, o motivo do fora do raio e
 * "Obs.: " + a observacao, e corta tudo em 300 (`deliveryFulfillmentNote`).
 * O contador dizia 200/200 e a comanda saia cortada em "trabalho...": com
 * endereco longo ou motivo, a nota sumia inteira. Aqui a mesma composicao:
 * o que sobra para a observacao, nunca mais que os 200 da porta. Passar disso
 * barra no Falta; nada e cortado calado. (A correcao de fundo e a S2: colunas
 * proprias para complemento, referencia e observacao.)
 */
export function deliveryNoteRoom(draft: Pick<Draft, "address">): number {
  const address = addressOf(draft);
  const reason = outReasonSent(address);
  const head = [oneLine(composeAddress(address)), reason ? `Fora do raio liberado: ${oneLine(reason)}` : ""]
    .filter(Boolean)
    .join(" · ");
  const used = Array.from(head).length + (head ? Array.from(" · ").length : 0) + Array.from("Obs.: ").length;
  return Math.max(0, Math.min(DELIVERY_NOTE_MAX, FULFILLMENT_NOTE_MAX - used));
}

/** Fora da area e ninguem liberou (ou liberou sem motivo). */
export function outOfArea(address: DeliveryAddress): boolean {
  return Boolean(quoteReady(address)?.out);
}

/**
 * A taxa que entra no total: so com a cotacao pronta; fora da area, so
 * liberada (o servidor cobra a faixa mais distante).
 */
export function deliveryFee(draft: Pick<Draft, "channel" | "address">): number | null {
  if (draft.channel !== "entrega") return null;
  const address = addressOf(draft);
  const quote = quoteReady(address);
  if (!quote || quote.feeCents == null) return null;
  if (quote.out && !address.force) return null;
  return quote.feeCents;
}

export type ClientMissing =
  | "phoneOrName"
  | "name2"
  | "address"
  | "houseNumber"
  | "approx"
  | "confirmAddress"
  | "quoting"
  | "quoteFailed"
  | "outDecide"
  | "outReason";

/**
 * O que falta no passo 1 da entrega, na ordem em que o caixa resolve com o
 * cliente na linha (porta de `missing()` do prototipo).
 */
export function clientMissing(draft: Pick<Draft, "customer" | "address">): ClientMissing | null {
  const name = draft.customer.name.trim();
  const phone = draft.customer.phone.replace(/\D/g, "");
  const address = addressOf(draft);
  if (!name && phone.length < 10) return "phoneOrName";
  if (name.length < 2) return "name2";
  if (!address.place) return "address";
  if (needsNumber(address)) return "houseNumber";
  if (needsApproxCheck(address)) return "approx";
  if (!address.confirmed) return "confirmAddress";
  const quote = address.quote;
  if (!quote || quote.state === "loading") return "quoting";
  if (quote.state === "error") return "quoteFailed";
  if (quote.out && !address.force) return "outDecide";
  if (quote.out && address.reason.trim().length < 3) return "outReason";
  return null;
}

export const clientDone = (draft: Pick<Draft, "customer" | "address">) =>
  clientMissing(draft) === null;

/** Trocar o endereco (ou o numero) desfaz a confirmacao e a cotacao. */
export function unconfirmed(patch: Partial<DeliveryAddress>): Partial<DeliveryAddress> {
  return { ...patch, confirmed: false, quote: null, force: false, reason: "", tried: false };
}

/**
 * A rua que nao cabe encolhe sem cortar palavra: abrevia o tipo (Rua -> R.,
 * Avenida -> Av., Estrada -> Estr.) e so depois tira palavras do meio, sempre
 * com a reticencia no lugar delas e mantendo a primeira e a ultima (R5 da
 * critica: "Estr. do Ipatinga, 4200", nunca "Estrada d..., 4200"). Sem a
 * reticencia, "Avenida Doutor Antonio Carlos Comitre" virava "Av. Doutor
 * Comitre", uma rua que nao existe, e duas ruas viravam iguais (critico M6).
 * `FitStreet` so usa as formas cortadas quando nem a inteira cabe em duas
 * linhas.
 */
export const STREET_CUT = "…";

const STREET_ABBR: Array<[RegExp, string]> = [
  [/^Rua(?=\s)/, "R."],
  [/^Avenida(?=\s)/, "Av."],
  [/^Estrada(?=\s)/, "Estr."],
  [/^Travessa(?=\s)/, "Tv."],
  [/^Alameda(?=\s)/, "Al."],
  [/^Rodovia(?=\s)/, "Rod."],
  [/^Pra\u00e7a(?=\s)/, "P\u00e7."],
  [/^Largo(?=\s)/, "Lgo."],
];

export function streetCandidates(full: string): string[] {
  const out = [full];
  let short = full;
  let typed = false;
  for (const [pattern, abbreviation] of STREET_ABBR) {
    if (pattern.test(short)) {
      short = short.replace(pattern, abbreviation);
      typed = true;
      break;
    }
  }
  if (short !== full) out.push(short);
  const words = short.split(/\s+/);
  const head = typed ? [words[0]] : [];
  const rest = typed ? words.slice(1) : words;
  if (rest.length > 2) {
    const first = rest[0];
    const last = rest[rest.length - 1];
    let middle = rest.slice(1, -1);
    while (middle.length) {
      middle = middle.slice(0, -1);
      out.push([...head, first, ...middle, STREET_CUT, last].join(" "));
    }
  }
  return out;
}

/** A hora em que chega: agora + preparo + rua. Sem rua medida, nao promete. */
export function arrivalAt(
  now: number,
  prepMinutes: number | null,
  routeMinutes: number | null,
): number | null {
  // Sem o preparo do servidor nao ha horario honesto: o texto fica neutro.
  if (routeMinutes == null || prepMinutes == null) return null;
  return now + (prepMinutes + routeMinutes) * 60_000;
}
