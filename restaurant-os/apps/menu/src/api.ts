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
  /*
   * IDENTIDADE DA LOJA E TETOS DO PEDIDO.
   *
   * Opcionais no TIPO de propósito, e não porque o servidor às vezes esquece: a
   * loja pode estar apontando para uma API mais antiga (rollback, deploy pela
   * metade, um serviço que ainda não subiu), e nesse caso a página tem de abrir
   * igual, só sem estas frases. Cada consumidor decide o que fazer com a
   * ausência — nunca renderizar "undefined" e nunca esconder o passo inteiro.
   */
  /** Endereço físico da retirada. Sem ele a tela diz onde retirar sem dizer onde. */
  addressLabel?: string | null;
  /** Telefone da loja: é o que transforma um beco sem saída em um caminho. */
  contactPhone?: string | null;
  /** Fuso da FILIAL. Sem ele a hora é a do aparelho — errada para quem viaja. */
  timezone?: string | null;
  description?: string | null;
  coverUrl?: string | null;
  /**
   * Os tetos que o servidor aplica no envio. Chegam aqui pelo mesmo motivo do
   * teto de troco: o cliente precisa saber ANTES de montar a sacola inteira,
   * digitar nome, telefone e endereço e só então levar a recusa.
   */
  maxOrderCents?: number | null;
  maxItems?: number | null;
  /**
   * A SESSAO DE CARRINHO — um token HMAC assinado, preso a (tenant, filial),
   * com 6 h de validade.
   *
   * Nao e identidade nem prova de que ha uma pessoa do outro lado: e um
   * identificador ESTAVEL, e a cota de cotacao de entrega passa a poder ser
   * contada sobre ele. Ate agora a unica chave era o IP, e trocar de IP e de
   * graca (CGNAT, /64 de IPv6, proxy residencial) — o que fazia o teto por IP
   * deixar de existir para quem quisesse gastar o geocoder pago da loja.
   *
   * Nasce na PRIMEIRA chamada que todo cliente ja fazia, e nao numa rota nova:
   * a superficie anonima tem seis rotas declaradas nominalmente no contrato de
   * CI, e uma setima custaria justificativa propria.
   *
   * Opcional pelo mesmo motivo dos campos acima: a loja pode estar apontando
   * para uma API que ainda nao o emite, e nesse mundo a tela nao manda nada —
   * que e exatamente o que o servidor tolera (e conta).
   */
  cartSession?: string | null;
  /**
   * Modalidades que esta loja aceita agora. A entrega vem desligada por padrao
   * no cadastro, entao oferecer as duas sem perguntar mandaria a maioria dos
   * clientes digitar CEP e conferir pino para receber uma recusa no envio.
   */
  fulfillment: { pickup: boolean; delivery: boolean };
  /**
   * A loja aceita pagamento DENTRO do site? Opcional pelo mesmo motivo dos
   * campos acima: contra uma API anterior a esta frente o campo nao vem, e a
   * tela volta a oferecer so as formas na entrega — que e o comportamento de
   * sempre e nunca cobra ninguem por engano.
   */
  onlinePayment?: OnlinePayment | null;
};

export type PaymentIntent =
  | 'CASH_ON_DELIVERY'
  | 'CARD_ON_DELIVERY'
  | 'PIX_ON_DELIVERY'
  /**
   * PAGO DENTRO DO SITE, antes de a loja aceitar. Nao e "Pix na entrega" com
   * outro nome: aqui o dinheiro entra ANTES, e por isso ele so existe quando a
   * filial habilita (ver `Store.onlinePayment`).
   */
  | 'PIX_ONLINE';

/** A politica de pre-pagamento da filial. Ver `state/online-payment.ts`. */
export type OnlinePayment = {
  pix: 'disabled' | 'offered' | 'required';
  /** Acima DESTE valor o pre-pagamento passa a ser obrigatorio. */
  requiredAboveCents: number;
};

/**
 * O QR do Pix, quando o pedido nasceu com cobranca.
 *
 * `qrCodeImageUrl` pode vir `null` e a tela NAO pode depender dela: o
 * copia-e-cola e o caminho que funciona em todo banco, e a imagem e um atalho.
 * Uma tela que so mostra a figura deixa sem saida quem esta no navegador do
 * proprio celular que abriria o banco.
 */
export type OnlineCharge = {
  chargeId: string;
  qrCodeText: string;
  qrCodeImageUrl: string | null;
  expiresAt: string;
};

/** O que o cliente precisa saber sobre o dinheiro que ele ja mandou. */
export type PaymentStatus = 'PENDING' | 'PAID' | 'EXPIRED' | 'REFUNDED';

export type OrderStatus =
  | 'PENDING_REVIEW'
  | 'ACCEPTED'
  | 'REJECTED'
  | 'EXPIRED';

/**
 * A JORNADA, na lingua do cliente.
 *
 * Sete degraus e tres desfechos. Nao e `OrderStatus`: aquele e o vocabulario do
 * TICKET (o que o link gravou), e para em "aceito"; este e o do PEDIDO, que
 * anda pela cozinha e pela rua. Colapsar os dois faria a tela chamar de
 * "aceito" um pedido que ja esta na moto.
 *
 * `PRONTO` e `PRONTO_PARA_RETIRAR` sao o mesmo degrau em modalidades
 * diferentes, e a retirada TERMINA no segundo — ver `state/journey.ts`.
 */
export type JourneyStep =
  | 'PENDING_REVIEW'
  | 'ACEITO'
  | 'EM_PREPARO'
  | 'PRONTO'
  | 'PRONTO_PARA_RETIRAR'
  | 'SAIU_PARA_ENTREGA'
  | 'ENTREGUE'
  | 'RECUSADO'
  | 'EXPIRADO'
  | 'CANCELADO';

/**
 * O corpo do acompanhamento. CINCO campos, e a lista e fechada no servidor com
 * um teste de conjunto exato — nao ha endereco, entregador nem id de pedido
 * para ler aqui, e nao e esquecimento: o link circula em grupo de familia.
 *
 * `status` sobrevive no tipo como OPCIONAL pelo mesmo motivo dos campos do
 * cabecalho da loja: a pagina pode estar apontando para uma API anterior a esta
 * frente (rollback, deploy pela metade). Nesse mundo o corpo antigo chega, e a
 * traducao de `state/journey.ts` mantem a tela de pe em vez de deixa-la branca.
 */
export type TrackedOrder = {
  journeyStep?: JourneyStep;
  status?: OrderStatus;
  promisedWindow?: { from: string; to: string } | null;
  totalCents: number;
  placedAt: string;
  rejectReason?: string | null;
  /**
   * `null` quando o pedido nao tem cobranca online — o caso comum. E a UNICA
   * coisa que o acompanhamento conta sobre o pagamento: nada de id de cobranca,
   * nada do provedor, nada de valor pago separado do total.
   */
  paymentStatus?: PaymentStatus | null;
};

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
  /**
   * A sessao de carrinho emitida pelo cabecalho da loja (ver `Store`).
   *
   * Tambem sai de `state/quote-session.ts`, e pelo mesmo motivo do token acima:
   * a tela de endereco e montada e desmontada varias vezes no mesmo pedido, e
   * uma sessao nascida la morreria em cada ida ao checkout. Ausente e tolerado
   * pelo servidor; invalida ou de outra loja e recusada com 400.
   */
  cartSession?: string;
  /**
   * O CUPOM digitado pelo cliente (D1). Cru — o servidor normaliza.
   *
   * Ele nao ganha rota propria: entra na cotacao que ja existe e volta DENTRO
   * do token assinado. Uma rota "validar cupom" anonima seria um oraculo de
   * enumeracao — bastaria um dicionario para levantar as promocoes da loja.
   */
  couponCode?: string;
  /**
   * O subtotal da sacola, como ESTA TELA o soma.
   *
   * Serve a uma coisa so: o servidor conseguir responder "quanto este cupom
   * tira?" antes de existir pedido. Nao e dinheiro e nao e obedecido — o
   * desconto que vale e recalculado no envio, contra o cardapio, item a item.
   */
  subtotalCents?: number;
};

/** A regra do cupom, para a tela recalcular o desconto sem gastar cotacao. */
export type CouponRule = {
  type: 'PERCENT' | 'FIXED' | 'FREE_SHIPPING';
  percentOff: number | null;
  amountOffCents: number | null;
  minSubtotalCents: number;
};

/**
 * O cupom, como a cotacao o devolve.
 *
 * `applied: false` e a resposta de TODA recusa — codigo que nao existe, cupom
 * vencido, esgotado, fora da modalidade ou sacola abaixo do piso. Nao ha o que
 * traduzir aqui: a resposta e uma so, de proposito, e a tela mostra uma frase
 * so. Diferenciar ajudaria exclusivamente quem esta tentando descobrir quais
 * codigos existem.
 */
export type QuotedCoupon = {
  applied: boolean;
  code: string | null;
  discountCents: number;
  rule: CouponRule | null;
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
   * O cupom desta cotacao. `null` = nada digitado e nenhuma promocao da casa
   * aplicavel. `undefined` = a API e anterior a esta frente.
   */
  coupon?: QuotedCoupon | null;
  /**
   * A conta fechada pelo SERVIDOR — e, junto com ela, a resposta a pergunta
   * "esta API entende cupom?".
   *
   * `subtotalCents` e o ECO do que a tela mandou. Uma API que ainda nao le o
   * campo devolve zero aqui, e e assim que a tela descobre, sem campo de
   * versao e sem adivinhacao, que nao deve oferecer o cupom ainda (ver
   * `serverUnderstandsCoupons`). No dia em que a rota passar a repassar o
   * subtotal, o campo do cupom acende sozinho — sem novo deploy da loja.
   */
  totals?: {
    subtotalCents: number;
    feeCents: number;
    discountCents: number;
    totalCents: number;
  };
  /**
   * Token opaco que CONGELA esta cotacao. O pedido manda so ele: taxa,
   * distancia e CUPOM gravados no ticket saem daqui, nunca do corpo da
   * requisicao.
   */
  quoteToken: string;
};

export class ShopError extends Error {
  constructor(
    readonly status: number,
    message: string,
    /**
     * Segundos de espera declarados PELO SERVIDOR (`Retry-After`), quando ele
     * declara. A tela precisa disto porque a frase de espera dela dizia
     * "aguarde alguns segundos" contra uma janela que pode ser de dez minutos:
     * o cliente obedecia, falhava de novo e desistia achando que o site
     * quebrou. `null` = o servidor nao disse, e a tela nao pode inventar.
     */
    readonly retryAfterSeconds: number | null = null,
  ) {
    super(message);
  }
}

/**
 * Status reservado para a recusa que nasce AQUI, e nao no servidor.
 *
 * Hoje so um caso: o envio que volta com total zerado (ver `placeOrder`). Nao
 * e 0 — 0 ja significa "a rede falhou e nao sabemos se chegou", que e a
 * resposta oposta.
 */
export const SHOP_REFUSED = -1;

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

/**
 * Teto de espera de UMA requisição.
 *
 * `fetch` sem `signal` não desiste nunca: em 3G ruim ou túnel de metrô a
 * promessa simplesmente não resolve, e o esqueleto do cardápio pisca para
 * sempre — o fallback com "Tentar de novo" só aparece quando o fetch REJEITA.
 * Um teto transforma "a página travou" em "a rede falhou, toque para tentar",
 * que é a única das duas que o cliente consegue resolver. O backend já faz
 * isto no lugar equivalente (4 s de `AbortController` no ViaCEP).
 *
 * O envio do pedido tem teto maior: ele é o passo mais caro do fluxo e o único
 * que o cliente não pode simplesmente refazer de cabeça.
 */
const READ_TIMEOUT_MS = 12_000;
const SEND_TIMEOUT_MS = 25_000;

/** Respiro entre a tentativa que falhou e a única repetição. */
const RETRY_DELAY_MS = 700;

/**
 * `Retry-After` chega em segundos ou como data HTTP. Valor ausente ou que não
 * dá para entender vira `null` — a tela prefere não prometer tempo nenhum a
 * prometer um tempo errado.
 */
function retryAfterOf(response: Response): number | null {
  const raw = response.headers.get('retry-after');
  if (!raw) return null;
  const seconds = Number(raw.trim());
  if (Number.isFinite(seconds) && seconds >= 0) return Math.ceil(seconds);
  const when = Date.parse(raw);
  if (!Number.isFinite(when)) return null;
  return Math.max(0, Math.ceil((when - Date.now()) / 1000));
}

async function attempt<T>(
  path: string,
  init: RequestInit | undefined,
  timeoutMs: number,
): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${BASE}${path}`, {
      ...init,
      headers: { 'content-type': 'application/json', ...init?.headers },
      // A página é anônima: nenhuma credencial acompanha a requisição, nem por
      // acidente. `omit` é explícito porque o padrão do fetch para mesma origem
      // é `same-origin`, que enviaria cookie se um dia existisse.
      credentials: 'omit',
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch {
    // Estouro do teto e falha de rede caem no MESMO status de propósito: nos
    // dois casos o cliente não sabe se o servidor recebeu, e é isso que a tela
    // precisa dizer.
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
    throw new ShopError(response.status, message, retryAfterOf(response));
  }

  try {
    return (await response.json()) as T;
  } catch {
    // 200 com corpo que não é JSON. Acontece quando algo no caminho responde
    // no lugar da API — o próprio servidor estático da loja devolve o
    // `index.html` para qualquer rota desconhecida, e um `VITE_API_URL` errado
    // cai exatamente nisso. Sem este ramo o erro escapa como `SyntaxError`,
    // que a tela não reconhece: o `catch` de carregamento só age sobre
    // `ShopError`, então o esqueleto ficaria piscando para sempre — o mesmo
    // desfecho que o teto de tempo existe para eliminar.
    throw new ShopError(0, 'network');
  }
}

/**
 * Uma requisição, com teto de tempo — e uma única repetição quando ela é
 * SEGURA de repetir.
 *
 * "Segura" aqui é literal e não é sobre o verbo HTTP: `POST /orders` fica de
 * fora mesmo tendo garantia por `clientRequestId`, porque a repetição
 * automática tiraria do cliente a decisão de reenviar um pedido que pode já
 * estar na cozinha. `POST /quote` também fica de fora: ele não grava nada, mas
 * GASTA — cada chamada aceita consome um geocode e uma rota pagos, e um retry
 * silencioso dobraria o orçamento da loja num dia de rede ruim.
 *
 * Só a falha de rede/tempo (status 0) é repetida. Um 4xx repetido dá a mesma
 * resposta, e um 5xx repetido em rajada é o que derruba de vez um servidor que
 * já está mal.
 */
async function request<T>(
  path: string,
  init?: RequestInit,
  options?: { retry?: boolean; timeoutMs?: number },
): Promise<T> {
  const timeoutMs = options?.timeoutMs ?? READ_TIMEOUT_MS;
  try {
    return await attempt<T>(path, init, timeoutMs);
  } catch (caught) {
    const retryable =
      options?.retry === true &&
      caught instanceof ShopError &&
      caught.status === 0;
    if (!retryable) throw caught;
    await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
    return attempt<T>(path, init, timeoutMs);
  }
}

/** Leitura pura: repetível sem consequência para a loja nem para o cliente. */
const READ = { retry: true } as const;

export const api = {
  store: (slug: string) =>
    request<Store>(`/s/${encodeURIComponent(slug)}`, undefined, READ),

  menu: (slug: string) =>
    request<{ etag: string; categories: MenuCategory[] }>(
      `/s/${encodeURIComponent(slug)}/menu`,
      undefined,
      READ,
    ),

  status: (slug: string) =>
    request<{ open: boolean }>(
      `/s/${encodeURIComponent(slug)}/status`,
      undefined,
      READ,
    ),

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
      // `quoteToken` que ele mesmo emitiu, e o DTO publico o chama assim. A
      // `cartSession` atravessa com o nome que ja tem, e ausente ela some do
      // corpo (JSON.stringify descarta `undefined`) — que e exatamente o que o
      // servidor tolera quando a loja roda contra uma API que nao a emite.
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
      /**
       * A cobranca, quando o pedido nasceu para ser pago agora. AUSENTE nao e
       * erro: o provedor pode ter caido, e o servidor foi construido para nao
       * derrubar o pedido por isso. O pedido existe; so o QR nao saiu, e a tela
       * manda combinar o pagamento na entrega em vez de mostrar uma falha.
       */
      payment?: OnlineCharge | null;
    }>(
      `/s/${encodeURIComponent(slug)}/orders`,
      { method: 'POST', body: JSON.stringify(payload) },
      // Sem retry automático: quem decide reenviar um pedido é o cliente. Ver
      // o comentário de `request`.
      { timeoutMs: SEND_TIMEOUT_MS },
    ),

  track: (slug: string, token: string) =>
    request<TrackedOrder>(
      `/s/${encodeURIComponent(slug)}/t/${encodeURIComponent(token)}`,
      undefined,
      READ,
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
