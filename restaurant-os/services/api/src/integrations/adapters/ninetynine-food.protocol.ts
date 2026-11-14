import { createHash, timingSafeEqual } from 'node:crypto';

/**
 * Protocolo da 99Food (plataforma aberta DiDi Food) — a parte PURA.
 *
 * Tudo aqui e funcao sem I/O: leitura segura do JSON, as duas assinaturas e o
 * saneamento do envelope de evento. Mora separado do adapter de proposito —
 * a rota publica de webhook precisa destas pecas ANTES de existir conexao,
 * token ou transporte, e o que nao tem I/O se prova com teste de tabela.
 *
 * Fonte: portal `developer-food.99app.com` (Webhooks, Authentication &
 * Signature Mechanism, Order Webhooks), lido em 12/11/2026 com a conta de
 * parceiro. O que a documentacao nao diz esta marcado como NAO CONFIRMADO.
 */

/**
 * Chave do provider no kernel. Nao e `99food`: o registro de adapters exige
 * que a chave comece por letra (`/^[a-z][a-z0-9-]{1,62}$/`). O caminho da URL
 * publica (`/webhooks/providers/99food`) e independente desta chave.
 */
export const NINETYNINE_FOOD_PROVIDER = 'ninetynine-food';

/** Header em que a 99Food manda a assinatura do webhook. */
export const NINETYNINE_FOOD_SIGNATURE_HEADER = 'didi-header-sign';

/**
 * Resposta que a 99Food exige para considerar o webhook entregue. Qualquer
 * outra coisa (inclusive 200 com outro corpo) faz ela reenviar varias vezes.
 * O prazo dela e de 6 segundos por chamada.
 */
export const NINETYNINE_FOOD_WEBHOOK_ACK = Object.freeze({
  errno: 0,
  errmsg: 'ok',
});

/** Prazo que a 99Food espera pela resposta do webhook, em ms. */
export const NINETYNINE_FOOD_WEBHOOK_TIMEOUT_MS = 6_000;

/** Prazo para confirmar um `orderNew` antes do cancelamento automatico. */
export const NINETYNINE_FOOD_CONFIRM_DEADLINE_MS = 5 * 60_000;

/**
 * Tipos de evento documentados. A lista NAO e fechada do lado deles ("new
 * event types may be added in the future"): tipo desconhecido e aceito e
 * guardado cru, nunca recusado — recusar faria a 99Food reenviar para sempre
 * um evento que so nao sabemos interpretar ainda.
 */
export const NINETYNINE_FOOD_ORDER_EVENT_TYPES = [
  'orderNew',
  'orderConfirm',
  'orderReady',
  'orderCancel',
  'orderPartialCancel',
  'orderFinish',
  'orderCancelApply',
  'orderRefundApply',
  'deliveryStatus',
] as const;

export type NinetyNineFoodOrderEventType =
  (typeof NINETYNINE_FOOD_ORDER_EVENT_TYPES)[number];

/**
 * Motivos aceitos por `/v1/order/order/cancel`, com o texto da loja.
 *
 * A 99Food NAO tem endpoint de motivos (o iFood tem): a lista e a da pagina
 * "Cancel Order" do portal, lida em 14/11/2026 — o swagger antigo trazia so
 * sete. `selfDeliveryOnly`: o motivo so vale quando a entrega e da loja.
 * 1080 ("Outro motivo") exige texto: o portal pede que nunca va em branco.
 */
export const NINETYNINE_FOOD_CANCEL_REASONS = [
  { id: 1010, description: 'Item esgotado', selfDeliveryOnly: false },
  { id: 1020, description: 'Loja fechada hoje', selfDeliveryOnly: false },
  {
    id: 1030,
    description: 'Loja sem condicao de preparar agora',
    selfDeliveryOnly: false,
  },
  {
    id: 1040,
    description: 'Acidente ou falta de energia/agua',
    selfDeliveryOnly: false,
  },
  {
    id: 1050,
    description: 'Cancelado por problema com o cliente',
    selfDeliveryOnly: false,
  },
  {
    id: 1060,
    description: 'Sem entregador disponivel',
    selfDeliveryOnly: true,
  },
  {
    id: 1070,
    description: 'Cardapio precisa ser atualizado',
    selfDeliveryOnly: false,
  },
  {
    id: 1071,
    description: 'Endereco fora da area de entrega',
    selfDeliveryOnly: true,
  },
  {
    id: 1072,
    description: 'Endereco em area de risco',
    selfDeliveryOnly: true,
  },
  {
    id: 1073,
    description: 'Suspeita de fraude ou trote',
    selfDeliveryOnly: false,
  },
  {
    id: 1074,
    description: 'Duvida sobre taxas ou promocoes',
    selfDeliveryOnly: false,
  },
  {
    id: 1080,
    description: 'Outro motivo (descreva)',
    selfDeliveryOnly: false,
  },
] as const;

/** `reason_id` aceitos por `/v1/order/order/cancel`. */
export const NINETYNINE_FOOD_CANCEL_REASON_IDS =
  NINETYNINE_FOOD_CANCEL_REASONS.map((reason) => reason.id);

/**
 * A partir de quantos digitos um inteiro deixa de ser lido como `number`.
 *
 * `Number.MAX_SAFE_INTEGER` tem 16 digitos (9007199254740991), entao todo
 * inteiro de ate 15 digitos cabe sem perda. Com 16 ou mais ele PODE nao
 * caber, e a regra e simples de proposito: vira texto. Um telefone de 11
 * digitos ou um preco em centavos continua numero; `order_id`, `app_id` e
 * `shop_id` (19 digitos) viram texto.
 */
const UNSAFE_INTEGER_DIGITS = 16;

/**
 * `JSON.parse` que nao corrompe os IDs de 64 bits da 99Food.
 *
 * O aviso e deles: com `JSON.parse` o `order_id` 5764607801871631353 vira
 * 5764607801871631000 — e confirmar ou cancelar com esse numero atinge OUTRO
 * pedido, ou nenhum. A saida aqui e trocar, no texto cru, todo inteiro longo
 * por uma string com os mesmos digitos antes de parsear. Assim o ID atravessa
 * o sistema inteiro como texto, que e como o kernel ja trata `externalId`.
 *
 * Feito a mao, sem dependencia nova: o scanner so precisa saber se esta
 * dentro de uma string (para nao mexer em digitos que sao TEXTO do cliente,
 * como um telefone em `remark`) e onde um numero comeca e termina.
 *
 * Lanca `SyntaxError` exatamente como `JSON.parse` quando o texto nao e JSON.
 */
export function parseNinetyNineFoodJson(raw: string | Buffer): unknown {
  const text = typeof raw === 'string' ? raw : raw.toString('utf8');
  return JSON.parse(quoteUnsafeIntegers(text)) as unknown;
}

function quoteUnsafeIntegers(text: string): string {
  let out = '';
  let index = 0;
  const length = text.length;
  while (index < length) {
    const char = text[index];
    if (char === '"') {
      // String inteira copiada como esta. A barra invertida escapa o proximo
      // caractere, entao `\"` nao fecha a string.
      const start = index;
      index += 1;
      while (index < length && text[index] !== '"') {
        index += text[index] === '\\' ? 2 : 1;
      }
      index += 1;
      out += text.slice(start, index);
      continue;
    }
    if (char === '-' || (char >= '0' && char <= '9')) {
      const start = index;
      if (char === '-') index += 1;
      const digitsStart = index;
      while (index < length && text[index] >= '0' && text[index] <= '9') {
        index += 1;
      }
      const digits = index - digitsStart;
      const next = text[index];
      // Fracao ou expoente = numero de ponto flutuante (latitude, por
      // exemplo): copia ate o fim do token e deixa o `JSON.parse` decidir.
      if (next === '.' || next === 'e' || next === 'E') {
        while (index < length && /[0-9eE+\-.]/.test(text[index])) index += 1;
        out += text.slice(start, index);
        continue;
      }
      const token = text.slice(start, index);
      out += digits >= UNSAFE_INTEGER_DIGITS ? `"${token}"` : token;
      continue;
    }
    out += char;
    index += 1;
  }
  return out;
}

/**
 * O webhook veio mesmo da 99Food?
 *
 * A assinatura deles e `MD5(corpo cru + app_secret)` em hex, no header
 * `didi-header-sign`. MD5 e escolha DELES, nao nossa — nao ha como negociar o
 * algoritmo, e por isso a rota nao pode depender so disto (teto de tamanho e
 * de taxa valem antes).
 *
 * As mesmas tres regras do webhook do iFood:
 * 1. corpo BYTE A BYTE como chegou — reserializar muda espacos e a
 *    assinatura nunca fecha;
 * 2. comparacao em tempo constante sobre digests de tamanho fixo;
 * 3. assinatura ou segredo ausente e `false`, nunca "entao aceita".
 */
export function ninetyNineFoodWebhookSignatureMatches(
  rawBody: string | Buffer | Uint8Array,
  signature: string | null | undefined,
  appSecret: string | null | undefined,
): boolean {
  if (typeof signature !== 'string' || typeof appSecret !== 'string') {
    return false;
  }
  const received = signature.trim().toLowerCase();
  if (!/^[0-9a-f]{32}$/.test(received) || appSecret.length === 0) return false;
  const body =
    typeof rawBody === 'string' ? Buffer.from(rawBody, 'utf8') : rawBody;
  const expected = createHash('md5')
    .update(body)
    .update(appSecret, 'utf8')
    .digest('hex');
  // sha256 dos dois lados: `timingSafeEqual` exige buffers do mesmo tamanho,
  // e o digest garante isso sem ramificar pelo comprimento do que chegou.
  return timingSafeEqual(
    createHash('sha256').update(expected).digest(),
    createHash('sha256').update(received).digest(),
  );
}

type SignableValue =
  string | number | boolean | null | undefined | object | bigint;

/**
 * `sign` das chamadas que a 99Food exige assinadas (ex.: listar lojas).
 *
 * Algoritmo do portal: tira os parametros vazios, ordena as chaves em ordem
 * ASCII, monta `chave=valor` unidos por `&`, cola o `app_secret` no fim (SEM
 * separador) e tira o MD5. Array e objeto entram como o texto literal
 * `Array` — heranca do `(string)` do PHP deles, reproduzida de proposito
 * porque e o que o servidor calcula do outro lado.
 *
 * O `sign` em si nunca entra na conta.
 */
export function signNinetyNineFoodRequest(
  params: Record<string, SignableValue>,
  appSecret: string,
): string {
  const parts = Object.keys(params)
    .filter((key) => key !== 'sign')
    .filter((key) => {
      const value = params[key];
      return value !== undefined && value !== null && value !== '';
    })
    // Ordem por unidade de codigo, igual ao `ksort` do exemplo oficial.
    // `localeCompare` ordenaria maiusculas e `_` de outro jeito.
    .sort((left, right) => (left < right ? -1 : left > right ? 1 : 0))
    .map((key) => `${key}=${signableText(params[key])}`);
  return createHash('md5')
    .update(parts.join('&') + appSecret, 'utf8')
    .digest('hex');
}

function signableText(value: SignableValue): string {
  if (typeof value === 'object' && value !== null) return 'Array';
  return String(value);
}

/** Envelope de evento ja saneado. IDs sempre como TEXTO. */
export interface NinetyNineFoodEvent {
  appId: string | null;
  /** O ID da loja no NOSSO sistema — e o que resolve a conexao dona. */
  appShopId: string | null;
  type: string | null;
  /** Segundos desde a epoca, como a 99Food manda. */
  timestamp: number | null;
  orderId: string | null;
  /** Presente em `orderCancelApply` e `orderRefundApply`. */
  applyId: string | null;
  /** `data` cru (ja com IDs longos como texto), para quem souber ler o tipo. */
  data: unknown;
}

/**
 * Saneia o envelope de um evento. Nunca lanca: campo ausente ou com tipo
 * errado vira `null`, e quem decide o que fazer com um evento sem dono e a
 * rota, nao este parser.
 *
 * Espera o corpo lido por `parseNinetyNineFoodJson`. Se receber o corpo do
 * `express.json()` os IDs longos ja chegam arredondados — por isso um ID que
 * venha como `number` fora da faixa segura e DESCARTADO (vira `null`) em vez
 * de seguir adiante com digitos inventados.
 */
export function normalizeNinetyNineFoodEvent(
  body: unknown,
): NinetyNineFoodEvent {
  const envelope = asRecord(body);
  // `data` vem como objeto ou como string JSON ("json or string", diz a doc).
  const data = readData(envelope?.data);
  const dataRecord = asRecord(data);
  return {
    appId: idText(envelope?.app_id),
    appShopId: shortText(envelope?.app_shop_id),
    type: shortText(envelope?.type),
    timestamp: safeInteger(envelope?.timestamp),
    orderId: idText(dataRecord?.order_id),
    applyId: idText(dataRecord?.apply_id),
    data,
  };
}

function readData(value: unknown): unknown {
  if (typeof value !== 'string') return value ?? null;
  try {
    return parseNinetyNineFoodJson(value);
  } catch {
    return value;
  }
}

/**
 * Chave de dedupe de um evento.
 *
 * A 99Food NAO manda identificador de evento (nao confirmado se algum header
 * o traz). A chave e derivada do corpo cru: a reentrega do mesmo evento tem o
 * mesmo corpo e colide, que e o comportamento desejado. O lembrete de
 * `orderCancelApply` (reenviado a cada 2 minutos) so vira evento novo se o
 * corpo mudar — e ai e mesmo uma informacao nova.
 *
 * Tipo e pedido vao na frente so para a chave ser legivel em log e no recibo;
 * a unicidade vem do hash.
 */
export function ninetyNineFoodEventKey(
  event: Pick<NinetyNineFoodEvent, 'type' | 'orderId'>,
  rawBody: string | Buffer | Uint8Array,
): string {
  const body =
    typeof rawBody === 'string' ? Buffer.from(rawBody, 'utf8') : rawBody;
  const digest = createHash('sha256').update(body).digest('hex').slice(0, 40);
  return `${event.type ?? 'unknown'}:${event.orderId ?? '-'}:${digest}`;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function idText(value: unknown): string | null {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return /^[0-9]{1,32}$/.test(trimmed) ? trimmed : null;
  }
  if (typeof value === 'number') {
    return Number.isSafeInteger(value) && value >= 0 ? String(value) : null;
  }
  return null;
}

function shortText(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed && trimmed.length <= 255 ? trimmed : null;
}

function safeInteger(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value)
    ? value
    : null;
}
