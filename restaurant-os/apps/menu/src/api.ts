export type ModifierOption = {
  id: string;
  name: string;
  priceCents: number;
  available: boolean;
};

export type ModifierGroup = {
  id: string;
  name: string;
  description: string | null;
  minSelected: number;
  maxSelected: number;
  required: boolean;
  /** A regra em portugues, escrita pelo MESMO codigo que a valida. */
  rule: string;
  options: ModifierOption[];
};

export type MenuItem = {
  id: string;
  name: string;
  description: string | null;
  priceCents: number;
  imageUrl: string | null;
  available: boolean;
  /** Vazio para produto simples — e o que decide adicao rapida vs configurador. */
  modifierGroups: ModifierGroup[];
};

/** Uma escolha do cliente. So id e quantidade: o preco e do servidor. */
export type ModifierChoice = { modifierId: string; quantity: number };

export type MenuCategory = { id: string; name: string; items: MenuItem[] };

export type Store = {
  name: string;
  slug: string;
  logoUrl: string | null;
  currency: string;
  accentColor: string | null;
  prepMinutes: { min: number; max: number };
  notice: string | null;
  minOrderCents: number;
  maxChangeCents: number;
  /**
   * Modalidades que esta loja aceita agora. A entrega vem desligada por padrao
   * no cadastro, entao oferecer as duas sem perguntar mandaria a maioria dos
   * clientes digitar CEP e conferir pino para receber uma recusa no envio.
   */
  fulfillment: { pickup: boolean; delivery: boolean };
};

export type PaymentIntent =
  | 'CASH_ON_DELIVERY'
  | 'CARD_ON_DELIVERY'
  | 'PIX_ON_DELIVERY';

export type OrderStatus =
  | 'PENDING_REVIEW'
  | 'ACCEPTED'
  | 'REJECTED'
  | 'EXPIRED';

export type Fulfillment = 'PICKUP' | 'DELIVERY';

export type Coordinate = { latitude: number; longitude: number };

/**
 * Entrada da cotacao.
 *
 * Note o que NAO esta aqui: rua, bairro, cidade e UF. O servidor resolve isso
 * pelo CEP e devolve — deixar o cliente digitar a rua abriria a porta para o
 * ticket sair com um endereco que nao existe no CEP que o entregador vai usar.
 */
export type QuoteRequest = {
  postalCode: string;
  number: string;
  complement?: string;
  reference?: string;
  /** Coordenada que o CLIENTE confirmou arrastando o pino. */
  pin?: Coordinate;
  /** Leitura do aparelho, quando o cliente autorizou. */
  gps?: Coordinate & { accuracyMeters: number };
  /**
   * A ultima cotacao ACEITA nesta tela, quando ja houve uma.
   *
   * Nao muda o caminho normal — o servidor consulta o provedor e emite token
   * novo do mesmo jeito. Existe para o caminho degradado: quando a loja estoura
   * o teto de consultas pagas da hora, o servidor devolve esta cotacao em vez
   * de recusar, desde que CEP, numero, pino e GPS sejam exatamente os mesmos.
   * Sem enviar isto, um cliente no meio do checkout perderia o pedido por causa
   * de um teto que nem tem a ver com ele.
   *
   * "Aceita", e nao "que esta na tela": um erro depois dela nao a invalida. Ver
   * `state/quote-session.ts`, que e quem guarda o token — a tela nunca o
   * escreve a mao.
   */
  previousQuoteToken?: string;
};

export type Quote = {
  address: {
    street: string;
    district: string;
    city: string;
    state: string;
    postalCode: string;
  };
  coordinate: Coordinate | null;
  precision: { source: string; meters: number; preciseEnough: boolean };
  delivery: {
    withinRange: boolean;
    feeCents: number;
    distanceMeters: number;
    etaMinutes: number | null;
  };
  /**
   * Token opaco que CONGELA esta cotacao. O pedido manda so ele: taxa e
   * distancia gravadas no ticket saem daqui, nunca do corpo da requisicao.
   */
  quoteToken: string;
};

export class ShopError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/**
 * Raiz da API.
 *
 * Em produção o storefront vive em domínio PRÓPRIO — separado do admin e da
 * API pelas razões descritas em `vite.config.ts`. Um caminho relativo cairia
 * no servidor estático desta origem, que só conhece `dist`: o cliente veria
 * "falha de rede" em cima de um 404 do próprio storefront.
 *
 * `VITE_API_URL` é a mesma variável que o admin consome e já inclui o `/api`.
 * Sem ela o padrão continua relativo, que é o que o proxy do `vite dev`
 * espera. A origem resolvida aqui também entra no `connect-src` da CSP, no
 * `vite.config.ts` — as duas leem a mesma variável justamente para não
 * divergirem.
 */
const API_ROOT = (
  (import.meta.env.VITE_API_URL as string | undefined) ?? '/api'
).replace(/\/+$/, '');

const BASE = `${API_ROOT}/public/v1`;

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${BASE}${path}`, {
      ...init,
      headers: { 'content-type': 'application/json', ...init?.headers },
      // A página é anônima: nenhuma credencial acompanha a requisição, nem por
      // acidente. `omit` é explícito porque o padrão do fetch para mesma origem
      // é `same-origin`, que enviaria cookie se um dia existisse.
      credentials: 'omit',
    });
  } catch {
    throw new ShopError(0, 'network');
  }

  if (!response.ok) {
    // A mensagem do servidor é usada quando existe: ela é escrita para o
    // cliente final (loja fechada, item indisponível) e é mais útil que um
    // texto genérico.
    const body: unknown = await response.json().catch(() => null);
    const message =
      body && typeof body === 'object' && 'message' in body
        ? String((body as { message: unknown }).message)
        : `HTTP ${response.status}`;
    throw new ShopError(response.status, message);
  }

  return (await response.json()) as T;
}

export const api = {
  store: (slug: string) => request<Store>(`/s/${encodeURIComponent(slug)}`),

  menu: (slug: string) =>
    request<{ etag: string; categories: MenuCategory[] }>(
      `/s/${encodeURIComponent(slug)}/menu`,
    ),

  status: (slug: string) =>
    request<{ open: boolean }>(`/s/${encodeURIComponent(slug)}/status`),

  /**
   * Cotacao da entrega.
   *
   * E a MESMA chamada que resolve o endereco pelo CEP e que precifica: separar
   * em duas faria a tela mostrar um endereco resolvido e uma taxa de outro
   * momento, e a divergencia so apareceria na porta do cliente.
   */
  quote: (slug: string, payload: QuoteRequest) => {
    const { previousQuoteToken, ...address } = payload;
    return request<Quote>(`/s/${encodeURIComponent(slug)}/quote`, {
      method: 'POST',
      // O nome muda de proposito na fronteira: para o servidor este e o
      // `quoteToken` que ele mesmo emitiu, e o DTO publico o chama assim.
      body: JSON.stringify({ ...address, quoteToken: previousQuoteToken }),
    });
  },

  placeOrder: (
    slug: string,
    payload: {
      clientRequestId: string;
      customerName: string;
      customerPhone: string;
      note?: string;
      items: Array<{
        productId: string;
        quantity: number;
        note?: string;
        modifiers?: ModifierChoice[];
      }>;
      fulfillment: Fulfillment;
      // Obrigatorio quando `fulfillment` e DELIVERY. A TAXA nao vai daqui pelo
      // mesmo motivo do troco: quem calcula e o servidor, e o token e o recibo
      // de que ele ja calculou aquilo que o cliente viu na tela.
      quoteToken?: string;
      paymentIntent: PaymentIntent;
      // O TROCO nao vai daqui: o servidor calcula. Enviar apenas com quanto o
      // cliente vai pagar e o que impede "paguei com 200, devolva 195".
      cashTenderedCents?: number | null;
      paymentIntentNote?: string;
      website?: string;
      elapsedMs: number;
    },
  ) =>
    request<{
      trackingToken: string;
      status: OrderStatus;
      totalCents: number;
    }>(`/s/${encodeURIComponent(slug)}/orders`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  track: (slug: string, token: string) =>
    request<{ status: OrderStatus; totalCents: number; placedAt: string }>(
      `/s/${encodeURIComponent(slug)}/t/${encodeURIComponent(token)}`,
    ),
};

/**
 * Identificador do envio, estável entre tentativas.
 *
 * Gerado UMA vez por sacola e reusado se o envio falhar por rede: é assim que
 * um toque duplo ou um "tentar de novo" colide na chave única do servidor em
 * vez de virar dois pedidos na cozinha.
 */
export function newClientRequestId() {
  return crypto.randomUUID();
}
