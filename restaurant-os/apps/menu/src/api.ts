import {
  ENDPOINT_TIMEOUT_MS,
  fetchJson,
  HttpRequestFailure,
  type ApiErrorKind,
  type RuntimeSchema,
} from "./http-contract.ts";
import { sealCaptchaIntoBody } from "./state/turnstile.ts";
import { couponSubmitReasonOf, type CouponRefusalReason, type CouponSubmitReason } from "./state/coupon-reason.ts";
import {
  cancelResponseV1,
  menuResponseV1,
  orderResponseV1,
  quoteResponseV1,
  sessionResponseV1,
  statusResponseV1,
  storeResponseV1,
  trackedOrderResponseV1,
} from "./public-response-schemas.ts";

export type ModifierOption = {
  id: string;
  name: string;
  priceCents: number;
  available: boolean;
  /** Size multiplier for the published HALF_AND_HALF contract. Missing = 1x. */
  priceMultiplierBps?: number;
  /**
   * Foto da opcao (Loja App v5, D22): o montador meio a meio mostra a foto de
   * cada sabor. Opcional pelas tres formas da porta — API anterior nao manda
   * (`undefined`), opcao sem foto manda `null`, e o gradiente com iniciais
   * cobre os dois casos na tela.
   */
  imageUrl?: string | null;
  /** O que vem no sabor (ingredientes). API anterior nao manda. */
  description?: string | null;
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
  /**
   * COMO O GRUPO PRECIFICA (Loja App v5, D6): `SUM` (cada opcao soma o seu
   * preco — o comportamento de sempre) ou `MAX_OF_SELECTED` (a pizza meio a
   * meio cobra o sabor mais caro). Texto e nao enum fechado: um valor que este
   * bundle nao conhece cai em `SUM` na tela, e quem decide o total continua
   * sendo o servidor (`resolveModifiers`). Ausente = `SUM`.
   */
  pricingMode?: string | null;
  /** Explicit builder semantics; legacy groups remain STANDARD. */
  builderRole?: 'STANDARD' | 'SIZE' | 'HALVES' | null;
};

export type MenuItem = {
  id: string;
  name: string;
  description: string | null;
  priceCents: number;
  imageUrl: string | null;
  /** Up to seven extra photos; omitted by APIs predating the gallery. */
  galleryImageUrls?: string[];
  /** Optional for menus served by an earlier API. The image remains the poster. */
  videoUrl?: string | null;
  available: boolean;
  /**
   * O MENOR valor que o cliente consegue pagar por este item: o preço base mais
   * a opção mais barata de cada grupo OBRIGATÓRIO.
   *
   * Sem ele o card de uma pizza cujo tamanho é grupo obrigatório anuncia o
   * preço-base, e o cliente descobre o valor real só dentro do modal — o card
   * mentia por omissão. Opcional porque a loja pode estar apontando para uma API
   * anterior a esta frente; nesse mundo o card volta a mostrar só `priceCents`.
   */
  priceFromCents?: number | null;
  /** Minutos de preparo. Alimenta a coleção "prontos mais rápido". */
  prepMinutes?: number | null;
  /**
   * POSIÇÃO no ranking da filial — `1` é o mais pedido. **Não é contagem**, e
   * ordena de forma CRESCENTE.
   *
   * É posto e não volume de propósito: publicar "vendeu 340 unidades" numa rota
   * anônima entrega o faturamento por produto do restaurante a qualquer um com o
   * link. Só os 20 primeiros recebem número; `null` é "sem posto".
   */
  popularity?: number | null;
  /** Vazio para produto simples — e o que decide adicao rapida vs configurador. */
  modifierGroups: ModifierGroup[];
  /*
   * LOJA APP v5 (29/09/2026) — TRES CAMPOS OPCIONAIS DO CARD, todos pelas
   * mesmas tres formas da porta: API anterior nao manda (`undefined`), o
   * servidor pode mandar `null`/vazio, e ausente significa "sem selo".
   */
  /** Etiquetas curtas do card ("vegano", "picante", "mais pedido"). */
  tags?: string[];
  /** Selo "novo": derivado no servidor de `newBadgeDays` da filial. */
  isNew?: boolean | null;
  /**
   * Que montador abre este produto (D6): `null`/ausente = configurador de
   * sempre; um texto conhecido (ex.: `HALF_AND_HALF`) abre o montador meio a
   * meio. Texto e nao enum: valor desconhecido cai no configurador.
   */
  builderKind?: string | null;
  /*
   * LOJA PUBLICA 2.0 (17/11/2026) — dois campos opcionais do cartao. A loja
   * sobe antes da API: ausente = sem risco e sem selo.
   */
  /** "Preco de antes" riscado. So vem quando e MAIOR que o preco do cartao. */
  compareAtCents?: number | null;
  /** Selo "Mais pedido": top 3 da semana nesta loja, com volume minimo. */
  popular?: boolean;
};

/**
 * Uma outra loja da MESMA filial (folha "N cardapios"). Nunca de outra filial.
 */
export type SiblingBrand = {
  name: string;
  slug: string;
  logoUrl: string | null;
  tagline: string | null;
  open: boolean;
};

/** Uma escolha do cliente. So id e quantidade: o preco e do servidor. */
export type ModifierChoice = { modifierId: string; quantity: number };

export type MenuCategory = {
  id: string;
  name: string;
  /** Coleção em destaque, renderizada antes das categorias comuns. */
  featured?: boolean | null;
  /**
   * Uma linha sob o titulo da categoria (Loja App v5: "Serve 2 pessoas",
   * "Sextas apos 18h"). Opcional e nulavel como `featured`.
   */
  note?: string | null;
  items: MenuItem[];
};

export type Store = {
  requireCustomerAccountBeforePayment?: boolean;
  customerSessionTenantRefs?: string[];
  captcha?: { provider: 'turnstile' | 'recaptcha'; siteKey: string } | null;
  name: string;
  slug: string;
  logoUrl: string | null;
  currency: string;
  locale: string;
  accentColor: string | null;
  prepMinutes: { min: number; max: number };
  notice: string | null;
  minOrderCents: number;
  maxChangeCents: number;
  /** API anterior não publica o teto específico da retirada. */
  pickupMaxChangeCents?: number;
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
  /** Fuso IANA autoritativo da filial; nunca substituído pelo aparelho. */
  timezone: string;
  description?: string | null;
  coverUrl?: string | null;
  /**
   * O PONTO FOCAL DA CAPA, em % da largura e da altura (contrato c3,
   * 02/10/2026). A capa da Home e recortada (`object-fit: cover`) num retangulo
   * que muda com a tela; sem ponto focal o recorte e sempre o centro, e o prato
   * da foto do dono saia cortado ao meio no celular. O painel deixa arrastar o
   * ponto sobre a foto; ausente = centro (50/50), o de sempre.
   */
  coverFocal?: { x: number; y: number } | null;
  /**
   * O tema da loja — `light`, `dark` ou `auto`. Decisão da MARCA, não do
   * sistema operacional do cliente.
   *
   * Até aqui a paleta escura entrava sozinha por `prefers-color-scheme`, com os
   * mesmos tokens do sistema de gestão: toda loja aberta num celular no modo
   * escuro parecia um painel administrativo com a logo do restaurante, e
   * nenhuma filial podia optar por outra coisa.
   *
   * Opcional pelo mesmo motivo dos campos acima: contra uma API anterior a esta
   * frente o campo não vem, e `resolveTheme` cai no claro — que é o padrão
   * novo, e não o comportamento antigo.
   */
  theme?: string | null;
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
  fulfillment: {
    pickup: boolean;
    delivery: boolean;
    /** Pedido na mesa por QR (Loja App v5, D5). Ausente = desligado. */
    table?: boolean;
  };
  /**
   * Capacidades publicas efetivamente autorizadas pelo manifesto de release.
   *
   * As seis da Loja App v5 sao OPCIONAIS e ausente significa desligado — e o
   * que deixa um bundle novo abrir contra uma API anterior sem mostrar uma
   * aba "Conta" que nao tem servidor por tras (§3.2 do plano, D29).
   */
  capabilities: {
    coupon: boolean;
    addressMap: boolean;
    customerLogin?: boolean;
    customerPasswordLogin?: boolean;
    customerOtpLogin?: boolean;
    reviews?: boolean;
    loyalty?: boolean;
    branches?: boolean;
    couponsList?: boolean;
    table?: boolean;
    /**
     * A API confere `confirmedCouponCode` no envio (02/10/2026). Ausente =
     * API anterior, que recusaria o campo novo: a loja nao o manda.
     */
    couponConfirmation?: boolean;
    marketingAttribution?: boolean;
    fiscalReceipt?: boolean;
  };
  /**
   * A loja aceita pagamento DENTRO do site? Opcional pelo mesmo motivo dos
   * campos acima: contra uma API anterior a esta frente o campo nao vem, e a
   * tela volta a oferecer so as formas na entrega — que e o comportamento de
   * sempre e nunca cobra ninguem por engano.
   */
  onlinePayment?: OnlinePayment | null;
  /**
   * O que a maquininha do entregador aceita ALEM do obvio.
   *
   * Separado de `onlinePayment` porque as duas coisas nao sao a mesma: aquele
   * descreve dinheiro que entra ANTES, dentro do site; este descreve o que
   * acontece na porta. Opcional pelo mesmo motivo dos campos acima — contra uma
   * API anterior a esta frente o campo nao vem, e a tela volta a oferecer so as
   * tres formas de sempre.
   */
  onDeliveryPayment?: OnDeliveryPayment | null;
  /**
   * O pedido so chega a loja depois que o pagamento e confirmado?
   *
   * Muda o que a tela DIZ depois do envio, e nao o que ela oferece: com isto
   * ligado, "pedido enviado, aguarde a confirmacao da loja" e mentira — a loja
   * nao recebeu nada e nao vai receber ate o Pix cair. Quem le a frase errada
   * fica esperando em vez de pagar.
   *
   * Opcional pelo mesmo motivo dos campos acima: contra uma API anterior a
   * esta frente ele nao vem, e ausente significa o comportamento de sempre —
   * o pedido chega a loja na hora.
   */
  paymentFirst?: boolean;
  /*
   * =====================================================================
   * LOJA APP v5 (29/09/2026, plano 09-plan-v1 §3.2) — TUDO OPCIONAL.
   *
   * A regra e uma so e vale para cada campo abaixo: AUSENTE OU `null` =
   * DESLIGADO. A loja publicada pode estar falando com uma API anterior a
   * esta campanha (rollback, deploy pela metade — cada servico tem
   * `watchPatterns` proprio na Railway), e nesse mundo a Home abre como a de
   * hoje, sem banner, sem stories, sem pilula de filial, sem aba de conta.
   * Nenhum consumidor renderiza "undefined" e nenhum esconde uma tela
   * inteira por causa de um campo a menos.
   *
   * `storeResponseV1` valida cada um destes campo a campo QUANDO VEM (tipo
   * errado e defeito de servidor e derruba o parse); chave que este bundle
   * nao conhece continua passando em silencio, como sempre passou.
   * =====================================================================
   */
  /**
   * Referencia OPACA do tenant (hash, S-07) — o que agrupa filiais irmas no
   * aparelho (historico, filial preferida) sem publicar o id interno.
   */
  tenantRef?: string | null;
  /** A rede a que a filial pertence ("Casa Luiz"), quando ha mais de uma. */
  network?: { name: string } | null;
  /** O nome CURTO desta filial na pilula ("Pinheiros"). */
  branchLabel?: string | null;
  /** Uma frase sob o nome, na capa. */
  tagline?: string | null;
  /**
   * As variantes de tela escolhidas pela filial (D2/D3/D4): `home` CAPA ou
   * PROMO, `product` PAGE ou SHEET, `checkout` SINGLE ou STEPS. Texto, nao
   * enum fechado: valor desconhecido cai no padrao de cada uma na tela.
   */
  variants?: {
    home?: string | null;
    product?: string | null;
    checkout?: string | null;
  } | null;
  /** Banners da capa (§2.3), ja filtrados por janela e `active` no servidor. */
  banners?: StoreBanner[];
  /** Stories da capa (§2.4), idem. */
  stories?: StoreStory[];
  /**
   * Coordenadas da filial — SO quando `publicShowDistance` esta ligado (D12,
   * S-15). E a UNICA coisa que publica onde a loja fica; a distancia e
   * calculada no aparelho.
   */
  location?: { latitude: number; longitude: number } | null;
  /** Media e contagem MATERIALIZADAS (D10); `null` abaixo do minimo de avaliacoes. */
  rating?: { average: number; count: number } | null;
  /** O clube de pontos da rede (D7); `null` = sem clube. */
  loyalty?: {
    name: string;
    pointsPerReal: number;
    levels: Array<{ name: string; minPoints: number }>;
  } | null;
  loyaltyTeaser?: import('./loyalty-teaser').LoyaltyTeaserPresentation | null;
  /** As regras de agendamento da filial (row 70); ausente = as constantes de hoje. */
  schedule?: {
    enabled: boolean;
    minLeadMinutes: number;
    maxDays: number;
    slotMinutes: number;
  } | null;
  /** Minutos a mais na entrega e o piso da entrega gratis (D11, derivado do cupom). */
  delivery?: { extraMinutes: number; freeAboveCents: number | null } | null;
  /** Produtos sugeridos na sacola ("Complete seu pedido"). */
  upsellProductIds?: string[];
  /** Dias em que um produto e "novo"; `null`/0 = sem selo. */
  newBadgeDays?: number | null;
  /** O que o acompanhamento pode mostrar (D14) — a tela le, o servidor decide. */
  tracking?: {
    showsItems: boolean;
    showsCourier: boolean;
    showsMap: boolean;
  } | null;
  /** O cupom de boas-vindas anunciado na capa (row 7); `null` = nenhum. */
  welcomeCoupon?: {
    code: string;
    headline: string;
    percentOff: number | null;
    amountOffCents: number | null;
    minSubtotalCents: number;
    endsAt: string | null;
    firstOrderOnly: boolean;
  } | null;
  /**
   * LOJA PUBLICA 2.0: as outras lojas (marcas) da MESMA filial, sem a atual.
   * Ausente ou vazio = a folha "N cardapios" nao aparece.
   */
  siblingBrands?: SiblingBrand[];
};

/**
 * Um banner da capa (plano §2.3). Foto OU gradiente + emoji — nunca os dois
 * obrigatorios. `targetKind` e texto (`PRODUCT`, `CATEGORY`, `COUPON`,
 * `BUILDER`, `SCREEN`, `NONE`) e NUNCA `URL` (D27: um banner que sai da loja
 * e um salto de phishing a partir de uma pagina confiavel); um valor que este
 * bundle nao conhece vira `NONE` na tela.
 */
export type StoreBanner = {
  id: string;
  eyebrow?: string | null;
  title: string;
  subtitle?: string | null;
  imageUrl?: string | null;
  gradientKey?: string | null;
  emoji?: string | null;
  focalX?: number | null;
  focalY?: number | null;
  targetKind: string;
  targetRef?: string | null;
};

/** Um story da capa (plano §2.4): so `PRODUCT` ou `CATEGORY` como alvo. */
export type StoreStory = {
  id: string;
  label: string;
  imageUrl?: string | null;
  gradientKey?: string | null;
  emoji?: string | null;
  targetKind: string;
  targetRef?: string | null;
};

// [freeze:api:payment-types:start] bloco congelado do trilho de pagamento (plano §4.1/§4.4); hash em payment-rail-freeze.test.mjs — PaymentIntent, OnlinePayment, OnlineCardPayment, SealedCard, OnDeliveryPayment, OnlineCharge, PaymentStatus
export type PaymentIntent =
  | "CASH_ON_DELIVERY"
  | "CARD_ON_DELIVERY"
  | "PIX_ON_DELIVERY"
  /**
   * VALE-REFEICAO / VALE-ALIMENTACAO na porta. Mesma maquininha do cartao, mas
   * a intencao e outra: quem tem saldo de vale e nao tem limite no credito
   * precisa saber ANTES de montar a sacola que aquela loja recebe. So existe
   * onde a filial se credenciou (ver `Store.onDeliveryPayment`).
   */
  | "VOUCHER_ON_DELIVERY"
  /**
   * PAGO DENTRO DO SITE, antes de a loja aceitar. Nao e "Pix na entrega" com
   * outro nome: aqui o dinheiro entra ANTES, e por isso ele so existe quando a
   * filial habilita (ver `Store.onlinePayment`).
   */
  | "PIX_ONLINE"
  /**
   * CARTAO DE CREDITO PAGO DENTRO DO SITE, com 3-D Secure e antifraude do
   * provedor.
   *
   * Irmao do `PIX_ONLINE` no que importa — o dinheiro entra ANTES de a loja
   * aceitar, e a filial precisa ter habilitado —, mas com uma diferenca que
   * governa o desenho inteiro desta frente: o Pix nao tem dado de portador, e
   * o cartao tem. O numero, a validade e o CVV NUNCA cruzam o nosso servidor —
   * e, desde a migracao para o Mercado Pago, nem sequer cruzam o nosso
   * JavaScript: eles sao digitados dentro de iframes do provedor e o que sai
   * daqui e um token de uso unico (ver `SealedCard`). E isso, e so isso, que
   * mantem a empresa fora do escopo do PCI-DSS.
   */
  | "CARD_ONLINE";

/** A politica de pre-pagamento da filial. Ver `state/online-payment.ts`. */
export type OnlinePayment = {
  pix: "disabled" | "offered" | "required";
  /** Requirement remains true even when the Pix receiving account is unavailable. */
  prepaymentRequired?: boolean;
  /** The server has an operational block covering every payment method. */
  unavailable?: boolean;
  /** Acima DESTE valor o pre-pagamento passa a ser obrigatorio. */
  requiredAboveCents: number;
  /**
   * CARTAO ONLINE — ausente significa DESLIGADO, e essa e a resposta certa
   * contra qualquer API que nao conheca esta frente (rollback, deploy pela
   * metade, ou a capability `PUBLIC_CARD_ONLINE` fechada, que e o estado de
   * hoje por causa de BLK-CARD-001).
   *
   * NAO e um terceiro modo dentro de `pix`: as duas formas convivem, e uma
   * loja pode oferecer as duas, so uma ou nenhuma.
   */
  card?: OnlineCardPayment | null;
};

/**
 * A POLITICA DE CARTAO ONLINE DA FILIAL, como o servidor a publica.
 *
 * Cada campo existe porque a tela nao pode inventa-lo:
 *
 *   - `mode` nunca vale `required`. Exigir cartao seria trocar fraude por
 *     faturamento perdido, e quem exige pre-pagamento ja tem o Pix, que e mais
 *     barato para a loja e nao tem contestacao;
 *   - `provider` diz QUAL trilho. Ele e novo, e e a diferenca entre uma loja
 *     que tokeniza com o SDK certo e uma que carrega o SDK antigo contra a
 *     credencial de outro provedor — falha muda, no ultimo toque. A loja so
 *     oferece cartao quando reconhece o valor (ver `onlineCardPolicy`);
 *   - `publicKey` e a chave PUBLICA DA CONTA DA FILIAL QUE RECEBE, e nao mais
 *     uma chave global do MaWall. Ela e o que permite tokenizar o cartao no
 *     navegador — sem ela o formulario nao pode existir, porque a unica
 *     alternativa seria mandar o numero em claro para o nosso servidor;
 *   - `maxInstallments`/`minInstallmentCents` sao a politica de parcelamento da
 *     filial. A tela nunca oferece uma parcela abaixo do piso.
 *
 * OS CAMPOS DE 3-D SECURE SAIRAM DO CONTRATO E O NAVEGADOR PAROU DE LE-LOS.
 * No desenho do PagBank a autenticacao era uma SESSAO pedida antes da cifra, e
 * por isso `threeDSecureSession` viajava aqui. No Mercado Pago o desafio volta
 * NA RESPOSTA da cobranca, como 402 com codigo proprio (ver
 * `CARD_CHALLENGE_CODE`), entao nao ha o que pedir antes: a sessao deixou de
 * existir e o modo deixou de decidir qualquer coisa nesta ponta.
 *
 * `threeDSecure` continua DECLARADO como opcional, e `threeDSecureSession` nao
 * aparece mais em lugar nenhum. A assimetria e proposital: um payload de uma
 * API anterior a esta frente (rollback, deploy pela metade) ainda traz os dois,
 * e o parser precisa aceitar sem derrubar a loja — mas um campo que continua no
 * TIPO e um campo que alguem volta a ler.
 */
export type OnlineCardPayment = {
  mode: "disabled" | "offered";
  /**
   * O trilho. Hoje so `mercadopago` e reconhecido; qualquer outro valor — e a
   * AUSENCIA — desligam o cartao. Ver o comentario de `onlineCardPolicy`: cair
   * no SDK antigo por engano cobraria na conta errada.
   */
  provider?: string | null;
  /** Chave publica DA CONTA QUE RECEBE, usada SO no navegador. */
  publicKey: string | null;
  /** Teto de parcelas da filial. `1` = so a vista. */
  maxInstallments: number;
  /** Piso por parcela, em centavos. Abaixo disso a parcela nao e oferecida. */
  minInstallmentCents: number;
  /** Vestigio do trilho anterior. O navegador nao le mais. */
  threeDSecure?: "off" | "required" | null;
  /**
   * Ambiente do provedor. NAO vai para o SDK: o MercadoPago.js V2 nao recebe
   * ambiente — quem escolhe e a propria chave publica (`TEST-...` contra
   * `APP_USR-...`). Continua no envelope porque o servidor continua sabendo, e
   * porque um campo que some do contrato quebra quem ainda o valida.
   */
  environment?: "sandbox" | "production" | null;
};

/**
 * O CARTAO, DEPOIS DE TOKENIZADO — a UNICA coisa que sai deste navegador.
 *
 * Nao ha PAN, nao ha validade e nao ha CVV aqui dentro, e desta vez por um
 * motivo mais forte que disciplina: os tres nunca estiveram no alcance do nosso
 * JavaScript. Eles sao digitados dentro de iframes do provedor e lidos por ele
 * (ver `state/card-tokenization.ts`). O que sai e `token`: um identificador de
 * USO UNICO, emitido pelo SDK contra a chave publica da conta que recebe, que
 * nao e reversivel e expira.
 *
 * A fronteira do escopo PCI e literalmente a lista de campos deste objeto. Um
 * campo a mais aqui — nem que fosse "so os quatro ultimos digitos" — e um dado
 * de portador a mais atravessando o nosso servidor, e a revisao que o
 * acrescentar tem de justificar exatamente isso.
 *
 * SUMIRAM `encrypted` E `authenticationId`, e nao por renomeacao. `encrypted`
 * era um blob que o PagBank sabia abrir; nao existe equivalente aqui, porque o
 * token nao carrega o cartao — ele APONTA para um cartao guardado no provedor.
 * `authenticationId` era a prova de um 3-D Secure feito ANTES da cobranca;
 * nesse trilho a autenticacao acontece DEPOIS, como desafio na resposta, e um
 * campo esperando um identificador que ninguem mais emite viraria um `null`
 * eterno que alguem um dia leria como "nao autenticado".
 *
 * O espelho deste tipo no servidor e `CardOnlineChargeInput`
 * (`services/api/src/payments/card-online-provider.port.ts`).
 */
export type SealedCard = {
  /** PSP reference verified against the authenticated account by the server. */
  savedCardId?: string;
  /** Token de uso unico emitido pelo SDK do Mercado Pago, dentro do navegador. */
  token?: string;
  /** Cartao cifrado pelo SDK do PagBank com a chave publica da conta. */
  encrypted?: string;
  /** Nome impresso, que o PagBank exige ao lado do blob cifrado. */
  holderName?: string;
  /** Parcelas escolhidas. `1` = a vista. */
  installments: number;
  /** Bandeira como o provedor a nomeia: 'master' | 'visa' | 'elo' | ... */
  paymentMethodId: string;
  /** Emissor, quando o SDK resolve. Ausencia e legitima. */
  issuerId?: string | null;
  /** E-mail do pagador, quando o cliente informou. */
  payerEmail?: string | null;
  /** CPF do titular, so digitos, quando informado. */
  payerDocument?: string | null;
  /**
   * O PERFIL DE DISPOSITIVO colhido pelo `security.js` do provedor, publicado
   * por ele em `window.MP_DEVICE_SESSION_ID`.
   *
   * Opaco: esta loja nao le, nao interpreta e nao guarda — ele atravessa ate o
   * cabecalho `X-meli-session-id` da cobranca, no servidor.
   *
   * POR QUE ELE EXISTE. A primeira cobranca real desta loja voltou
   * `cc_rejected_high_risk` — antifraude do provedor, nao o banco emissor. O
   * perfil de dispositivo e uma das entradas que mais pesam naquela decisao, e
   * nao estava indo nenhuma.
   *
   * AUSENCIA E LEGITIMA e nao bloqueia: bloqueador de conteudo, rede lenta, ou
   * o cliente que tocou em "Pagar" antes de a coleta terminar. A cobranca sai
   * sem ele, com nota de risco pior — que e melhor que nao sair.
   */
  deviceId?: string | null;
};

/**
 * O QUE A LOJA RECEBE NA PORTA — as quatro formas, e nao mais so o vale.
 *
 * ATE ESTA FRENTE ESTE COMENTARIO DIZIA que dinheiro, cartao e Pix na entrega
 * "estao sempre disponiveis" e por isso nao viajavam: publica-los como `true`
 * fixo seria descrever um interruptor que nao existe. O interruptor passou a
 * existir. Uma loja pode decidir que so recebe pago dentro do link — sem troco
 * na rua, sem maquininha com o entregador —, e essa decisao precisa chegar
 * aqui: senao a tela oferece dinheiro, o cliente escolhe, preenche tudo e leva
 * a recusa no envio.
 *
 * OS TRES CLASSICOS SAO OPCIONAIS E AUSENTE SIGNIFICA LIGADO — o oposto da
 * regra do vale logo abaixo, e de proposito. Contra uma API anterior a esta
 * frente eles simplesmente nao vem, e nesse mundo a loja aceita todos: tratar
 * a ausencia como desligado esconderia toda forma de pagamento da tela no
 * primeiro deploy em que a vitrine subisse antes da API.
 *
 * `voucher` continua obrigatorio e continua sendo o contrario: ausente e
 * DESLIGADO, porque anunciar vale sem credenciamento manda o entregador ate a
 * porta para descobrir la que a maquininha recusa.
 */
export type OnDeliveryPayment = {
  cash?: boolean;
  card?: boolean;
  pix?: boolean;
  voucher: boolean;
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

/**
 * O que o cliente precisa saber sobre o dinheiro que ele ja mandou.
 *
 * `REFUND_PENDING` e o estado IMEDIATO de todo pedido pago que a loja recusa
 * ou que expira: o servidor abre a intencao de estorno na mesma transacao e so
 * a conclui quando o provedor devolve o dinheiro — minutos, quando o worker
 * roda; horas, quando ele nao roda. Ele faltava nesta lista, e a resposta
 * inteira era rejeitada pelo schema justamente na hora em que a tela precisa
 * dizer que o dinheiro esta voltando.
 */
export type PaymentStatus =
  | "PENDING"
  | "PAID"
  | "REFUND_PENDING"
  | "EXPIRED"
  | "REFUNDED";
// [freeze:api:payment-types:end]

export type OrderStatus =
  | "PENDING_REVIEW"
  | "ACCEPTED"
  | "REJECTED"
  | "EXPIRED"
  | "CANCELLED_BY_CUSTOMER";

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
  | "PENDING_REVIEW"
  | "ACEITO"
  | "EM_PREPARO"
  | "PRONTO"
  | "PRONTO_PARA_RETIRAR"
  | "SAIU_PARA_ENTREGA"
  | "ENTREGUE"
  | "RECUSADO"
  | "EXPIRADO"
  | "CANCELADO";

/**
 * O ESTADO DO PAGAMENTO QUE O ACOMPANHAMENTO PODE DIZER: o `PaymentStatus` do
 * trilho (congelado) e, desde a onda R4, `CARD_REFUSED` — o cartao foi
 * recusado e nada foi cobrado. So chega a quem pede com `paymentView=v2`
 * (`api.trackOrder`); antes ele caia em `EXPIRED`.
 */
export type TrackedPaymentStatus = PaymentStatus | "CARD_REFUSED";

/**
 * O corpo do acompanhamento. NOVE campos, e a lista e fechada no servidor com
 * um teste de conjunto exato — nao ha endereco, entregador nem id de pedido
 * para ler aqui, e nao e esquecimento: o link circula em grupo de familia.
 */
export type TrackedOrder = {
  journeyStep: JourneyStep;
  promisedWindow: { from: string; to: string } | null;
  totalCents: number;
  placedAt: string;
  /** Modalidade autoritativa do ticket, inclusive depois de F5/outro aparelho. */
  fulfillment: Fulfillment;
  /** Relogio autoritativo do servidor para a linha de frescor. */
  serverNow: string;
  rejectReason: string | null;
  /**
   * `null` quando o pedido nao tem cobranca online — o caso comum. E a UNICA
   * coisa que o acompanhamento conta sobre o pagamento: nada de id de cobranca,
   * nada do provedor, nada de valor pago separado do total.
   */
  paymentStatus: TrackedPaymentStatus | null;
  /**
   * A LOJA AINDA NAO RECEBEU ESTE PEDIDO, porque ele ainda nao foi pago.
   *
   * Campo NOVO e opcional em vez de um degrau novo em `JourneyStep`: aquele
   * enum e validado item a item pelo `public-response-schemas`, e um valor
   * desconhecido derruba a tela de quem esta com a aba aberta desde antes do
   * deploy — que e exatamente quem acabou de pedir. Um booleano desconhecido
   * e ignorado em silencio.
   *
   * `PENDING_REVIEW` continua sendo a verdade sobre o ticket: ninguem da loja
   * revisou. Isto acrescenta que ninguem PODE revisar ainda.
   */
  awaitingPayment?: boolean;
  /**
   * O NUMERO DO PEDIDO na lingua do balcao ("Pedido #2534", Tela 03).
   * Opcional pelas mesmas tres formas da porta: API anterior nao manda; e
   * `null` enquanto o pedido interno nao existe (antes do aceite) — a tela
   * cai no titulo de estado.
   */
  displayCode?: string | null;
  /**
   * PARA QUANDO o pedido foi agendado, em ISO. `null` e o pedido de sempre.
   *
   * ELE EXISTE AQUI PARA O LINK SOBREVIVER AO APARELHO (29/08). O agendamento
   * chegava so pela resposta do envio, entao vivia na memoria de UMA aba: quem
   * reabria o link no celular de outra pessoa — que e o que um link de
   * acompanhamento existe para permitir — via um pedido sem hora nenhuma.
   *
   * `undefined` e API anterior a este campo, e ali a tela MANTEM o que a sessao
   * sabia; `null` e o servidor afirmando "para agora". Os dois casos parecem
   * iguais e mandam fazer coisas opostas — por isso a distincao nao pode ser
   * apagada com um `?? null` no meio do caminho.
   */
  scheduledFor?: string | null;
  /**
   * O COPIA-E-COLA PARA QUEM AINDA PRECISA PAGAR — e o que faz o pedido
   * sobreviver ao F5, a outra aba e a outro aparelho.
   *
   * O QR chegava so na resposta do ENVIO, ou seja, vivia na memoria de UMA aba.
   * Isso era coerente enquanto a loja mandava o pedido para a cozinha de
   * qualquer jeito e o QR era conveniencia. Desde 01/09/2026 nenhum pedido
   * online chega a loja sem pagar, entao perder a aba passou a significar um
   * pedido que NAO PODE ser pago e morre na expiracao — venda perdida por
   * construcao, sem ninguem errar nada.
   *
   * O servidor so o manda enquanto ha o que pagar: cobranca aberta, no prazo,
   * de pedido ainda retido. `undefined` e API anterior a este campo — e ali a
   * tela continua com o que a sessao sabia, que e o comportamento de sempre.
   *
   * NAO VAI PARA O `localStorage`. A regra de nunca persistir pagamento no
   * aparelho continua de pe; o que mudou e que agora existe uma fonte melhor
   * que a memoria da aba, que e o servidor.
   */
  paymentAction?: {
    qrCodeText: string;
    qrCodeImageUrl: string | null;
    expiresAt: string;
  } | null;
  /**
   * O CODIGO DA PORTA — o numero que o cliente dita para o motoboy na entrega.
   *
   * O servidor so o manda durante `SAIU_PARA_ENTREGA`, e so enquanto ele nao
   * foi gasto (conferido pelo motoboy ou liberado pela loja). `null` cobre tres
   * situacoes que a tela nao precisa distinguir — retirada, entrega que nao
   * exige codigo, e codigo ja usado — e em todas elas o bloco simplesmente nao
   * existe. `undefined` e API anterior a esta frente.
   *
   * NAO VAI PARA O `localStorage`, pela mesma regra do pagamento: o aparelho
   * nao e fonte de verdade, e um codigo guardado sobreviveria a baixa da
   * entrega e apareceria de novo no F5 seguinte, depois de ja ter sido usado.
   */
  deliveryCode?: string | null;
  /*
   * =====================================================================
   * LOJA APP v5 (29/09/2026, plano §3.2 e D30) — A LINHA DO TEMPO, OS ITENS,
   * O ENTREGADOR E A MESA. Tudo OPCIONAL, pelas mesmas tres formas da porta.
   *
   * ESTAS CHAVES ENTRAM AQUI (e em `allowedKeys` do schema) ANTES de a API
   * passar a emiti-las, e a ordem e a regra D30: a API so comeca a mandar
   * cada uma ≥24 h DEPOIS de a loja que as aceita estar publicada. Uma aba
   * de acompanhamento aberta desde antes do deploy pergunta a cada 25 s com o
   * bundle velho, e uma chave que ele nao conhece derruba a resposta INTEIRA
   * (`allowedKeys`) — foi o que `awaitingPayment` custou em producao.
   *
   * O QUE NUNCA VEM, e que o teste de contrato do servidor afirma em
   * negativo: `destination` (o endereco de quem pediu), `plate` (a placa
   * identifica uma pessoa), `phone`, `document`, `note` dos itens. O link de
   * acompanhamento circula em grupo de familia.
   * =====================================================================
   */
  /** Marcos da linha do tempo (ISO). `null` = ainda nao aconteceu. */
  acceptedAt?: string | null;
  readyAt?: string | null;
  dispatchedAt?: string | null;
  deliveredAt?: string | null;
  /** Os itens, SEM observacao (`note`): nome, quantidade e unitario. */
  items?: Array<{ name: string; quantity: number; unitCents: number }> | null;
  /** Primeiro nome e veiculo do entregador — nunca placa nem telefone (D14). */
  courier?: { firstName: string; vehicle: string | null } | null;
  /** Posicao ARREDONDADA e FRESCA do entregador, so na parada atual (D14). */
  courierPosition?: { latitude: number; longitude: number; at: string } | null;
  /** Imagem estatica do mapa com loja + entregador, so em SAIU_PARA_ENTREGA. */
  mapImageUrl?: string | null;
  /** A avaliacao que este pedido ja recebeu; `null` = ainda nao avaliado. */
  review?: { rating: number } | null;
  /** `TABLE` quando o pedido nasceu de um QR de mesa (D5); `null` = nao. */
  serviceMode?: string | null;
  /** O nome da mesa ("Mesa 12") — nunca o id. */
  tableLabel?: string | null;
};

export type Fulfillment = "PICKUP" | "DELIVERY";

/**
 * A resposta do cancelamento pelo cliente. UM campo, e so os desfechos que ja
 * satisfazem a intencao de quem clicou: cancelado por ele, recusado pela loja
 * ou expirado — o segundo clique devolve o mesmo corpo em vez de um erro.
 * `ACEITO` nunca aparece aqui: o servidor responde 409, porque a comida ja
 * esta sendo preparada e fingir sucesso deixaria o cliente esperando um
 * cancelamento que nao houve.
 */
export type CancelOrderResult = {
  status: Extract<JourneyStep, "CANCELADO" | "RECUSADO" | "EXPIRADO">;
};

export type PublicStoreStatus = {
  open: boolean;
  reason: string | null;
  nextOpenAt: string | null;
  /** Instante em que esta leitura deixa de ser segura para autorizar submit. */
  staleAfter: string;
  /** Nunca substituido pelo relogio civil do aparelho. */
  serverNow: string;
};

export type Coordinate = { latitude: number; longitude: number };

/**
 * Entrada da cotacao.
 *
 * Note o que NAO esta aqui: rua, bairro, cidade e UF. O servidor resolve isso
 * pelo CEP e devolve — deixar o cliente digitar a rua abriria a porta para o
 * ticket sair com um endereco que nao existe no CEP que o entregador vai usar.
 */
export type QuoteRequest = {
  /** Retirada pode cotar cupom sem geocodificar um endereco inexistente. */
  fulfillment?: Fulfillment;
  postalCode?: string;
  number?: string;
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
  /** Product quantities bind product-specific rewards; prices remain server-authoritative. */
  items?: Array<{ productId: string; quantity: number }>;
};

/** A regra do cupom, para a tela recalcular o desconto sem gastar cotacao. */
export type CouponRule = {
  type: "PERCENT" | "FIXED" | "FREE_SHIPPING";
  percentOff: number | null;
  amountOffCents: number | null;
  minSubtotalCents: number;
  rewardProductId?: string;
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
  /**
   * O MOTIVO DA RECUSA — so para a CONTA dona do pedido (contrato de 02/10/2026).
   *
   * A frase unica acima continua valendo para o anonimo, e e por isso que este
   * campo e opcional: o servidor so o manda quando a cotacao chegou com uma
   * conta valida E o codigo digitado existe, e publico e e da propria filial.
   * Ai o motivo nao e oraculo — a pessoa ja esta identificada e o cupom ja
   * aparece na vitrine — e e ele que impede a sacola de prometer um desconto
   * que o envio recusaria (o cupom de 1o pedido do dono, em 01/10/2026).
   * Valor desconhecido de uma API futura nao vira erro: `couponRefusalOf`
   * le so os tres motivos que esta tela sabe explicar.
   */
  reason?: CouponRefusalReason;
  /**
   * O PISO do cupom, junto da recusa `MIN_SUBTOTAL` (contrato c7, 02/10/2026):
   * so para a conta dona de um cupom publico, como o motivo. Com ele a sacola
   * diz QUANTO falta ("Faltam R$ 8,00 em itens"), em vez de so "falta valor".
   */
  minSubtotalCents?: number;
};

export type { CouponRefusalReason, CouponSubmitReason };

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

export type PlaceOrderPayload = {
  fiscalRecipientTaxId?: string;
  orderProtocol?: 'v5';
  customerContextRef?: string;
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
  quoteToken?: string;
  /**
   * O CUPOM QUE A TELA MOSTROU APLICADO (02/10/2026) — o `coupon.code` da
   * cotacao cujo `quoteToken` vai neste mesmo corpo. Nao e dinheiro e nao
   * aplica nada: o desconto continua saindo so do token. E a outra metade de
   * uma conferencia que o servidor faz antes de qualquer escrita — o token
   * carrega o cupom que a pessoa viu? Se nao, 422 `QUOTE_STALE` em vez de um
   * pedido pelo preco cheio. So vai quando a API anuncia
   * `capabilities.couponConfirmation`.
   */
  confirmedCouponCode?: string;
  paymentIntent: PaymentIntent;
  cashTenderedCents?: number | null;
  paymentIntentNote?: string;
  website?: string;
  /**
   * PARA QUANDO — ausente significa "para agora", que e o pedido de sempre.
   *
   * ISO 8601 COM FUSO, como o DTO publico exige, e nunca "HH:MM": o cliente
   * pode estar em outro fuso que o da loja, e um horario sem fuso obrigaria o
   * servidor a adivinhar de quem e o relogio. Quem monta a string e
   * `state/schedule.ts`, a partir da hora de parede DA LOJA.
   *
   * As tres travas vivem no servidor (antecedencia minima, teto de dias e a
   * agenda da filial). A tela prova as duas primeiras antes de enviar porque
   * sao numeros fixos; a terceira ela nao tem como saber — o cabecalho publico
   * nao publica horario de funcionamento — e a recusa vira frase.
   */
  scheduledFor?: string;
  /** Sinal antifraude congelado junto do restante do comando. */
  elapsedMs: number;
  /**
   * A VERSAO DO AVISO DE PRIVACIDADE QUE A PESSOA ACEITOU (02/09/2026).
   *
   * `AAAA-MM-DD` — o servidor recusa outro formato. Sai de
   * `privacy-notice.ts`, que e o unico lugar onde o texto e a versao vivem
   * juntos: se um mudar sem o outro, o ticket aponta para o aviso errado.
   *
   * OPCIONAL NO TIPO porque a API pode ser mais antiga que este bundle e
   * ignorar o campo; ausente ou nulo significa "nao aceitou aviso nenhum", e o
   * ticket grava nulo. Nao ha default de nenhum lado: um default fabricaria
   * consentimento.
   *
   * O INSTANTE NAO VIAJA DAQUI. O carimbo e do relogio do servidor — um
   * horario de aceite escolhido pelo proprio interessado nao prova nada.
   */
  privacyNoticeVersion?: string | null;
  privacyNoticePresentedVersion?: string | null;
};

// [freeze:api:order-result:start] bloco congelado do trilho de pagamento (plano §4.1/§4.4); hash em payment-rail-freeze.test.mjs — PlaceOrderResult e CardChallenge
export type PlaceOrderResult = {
  trackingToken: string;
  status: OrderStatus;
  totalCents: number;
  scheduledFor?: string;
  payment?: OnlineCharge | null;
  /**
   * O DESAFIO DO BANCO EMISSOR (3-D Secure), quando ele pede um.
   *
   * O pedido EXISTE e a cobranca esta viva: ninguem recusou nada. O que falta
   * e o portador confirmar no aplicativo do banco, e ate esta frente essa
   * confirmacao era impossivel — o servidor respondia 402 e a loja mandava
   * usar outra forma de pagamento. Venda perdida com o cartao bom.
   *
   * OPCIONAL, e ausente e o caso comum: a maioria esmagadora dos cartoes nao
   * abre desafio. Ausente TAMBEM cobre a API anterior a esta frente, que
   * respondia 402 com `CARD_CHALLENGE_CODE` — aquele caminho continua tratado
   * no checkout, pelo mesmo motivo de sempre: a vitrine pode subir antes da
   * API, e quem sobe primeiro nao pode quebrar.
   */
  cardChallenge?: CardChallenge | null;
};

/**
 * O QUE O NAVEGADOR PRECISA PARA ABRIR O DESAFIO DO BANCO.
 *
 * Nada aqui e segredo do portador: a senha e o aplicativo do banco vivem
 * DENTRO da pagina que esta URL abre, e nunca passam por esta loja. `creq` e
 * um envelope opaco que o emissor emitiu e espera de volta — de uso UNICO, e
 * por isso ele nao e guardado em lugar nenhum.
 */
export type CardChallenge = {
  /** Endereco do EMISSOR. Sempre https — a pagina do desafio recusa o resto. */
  url: string;
  /** `null` quando o emissor nao pediu envelope de volta. */
  creq: string | null;
};
// [freeze:api:order-result:end]

/**
 * O MOTIVO DA RECUSA DO CARTAO (onda R4, contrato k1) — espelho do enum
 * fechado `CardRefusalReason` de `services/api/src/payments/
 * payment-charges.service.ts`: as familias da recusa na criacao e
 * `ISSUER_DECLINED`, a recusa do emissor (que de proposito nao diz qual
 * verificacao pegou o cartao). `pub03-contract.test.mjs` prende as duas listas.
 */
export type CardRefusalReason =
  | "AMOUNT"
  | "PAYER_DOCUMENT"
  | "PAYER_EMAIL"
  | "CARD_TOKEN"
  | "CARD_DATA"
  | "INSTALLMENTS"
  | "GENERIC"
  | "ISSUER_DECLINED";
export const CARD_REFUSAL_REASONS: readonly CardRefusalReason[] = [
  "AMOUNT",
  "PAYER_DOCUMENT",
  "PAYER_EMAIL",
  "CARD_TOKEN",
  "CARD_DATA",
  "INSTALLMENTS",
  "GENERIC",
  "ISSUER_DECLINED",
];

export class ShopError extends Error {
  readonly status: number;
  readonly retryAfterSeconds: number | null;
  readonly kind: ApiErrorKind;
  readonly code: string;
  readonly schemaId: string | null;
  /**
   * A FRASE PARA O CLIENTE, quando existe — e so ela vai para a tela.
   *
   * `message` (Error.message) continua existindo para log e telemetria, e ate
   * 02/09/2026 era o que as telas renderizavam como TITULO do erro: quando o
   * corpo nao trazia `message`, o cliente lia "unavailable", "malformed",
   * "timeout" ou "HTTP 403" no topo do checkout — um enum interno, em ingles,
   * sem verbo e sem dizer se foi cobrado. Agora a tela le `userMessage`: a
   * frase que o SERVIDOR escreveu para gente, ou `null`, e nesse caso a tela
   * escolhe a frase dela (`describeCheckoutFailure`). Nunca o transporte.
   */
  readonly userMessage: string | null;
  /**
   * O motivo do 422 `PUBLIC_COUPON_UNAVAILABLE`, quando o servidor o declara:
   * os tres da conta dona do pedido (ver `QuotedCoupon.reason`) ou
   * `QUOTE_STALE` (o token nao carregava o cupom que a tela mostrou — a saida
   * e recotar, nao tirar o cupom). Alimenta so a frase e a saida ao lado do
   * cupom; o desfecho do envio continua decidido pelo `code`, como sempre.
   */
  couponReason: CouponSubmitReason | null = null;
  /**
   * O MOTIVO FECHADO DO 402 `PUBLIC_ORDER_CARD_DECLINED` (onda R4), quando o
   * servidor o declara: decide a SAIDA ao lado da frase — na recusa por valor
   * outro cartao nao resolve; num dado recusado a saida e corrigir os dados.
   * API anterior nao manda: `null`, e a tela faz o que sempre fez.
   */
  cardRefusalReason: CardRefusalReason | null = null;

  constructor(
    status: number,
    message: string,
    /**
     * Segundos de espera declarados PELO SERVIDOR (`Retry-After`), quando ele
     * declara. A tela precisa disto porque a frase de espera dela dizia
     * "aguarde alguns segundos" contra uma janela que pode ser de dez minutos:
     * o cliente obedecia, falhava de novo e desistia achando que o site
     * quebrou. `null` = o servidor nao disse, e a tela nao pode inventar.
     */
    retryAfterSeconds: number | null = null,
    kind: ApiErrorKind = status === 0 ? "network" : "validation",
    code = status === 0 ? "network_failure" : `http_${status}`,
    schemaId: string | null = null,
    /**
     * Quem constroi o erro AQUI no cliente (ex.: `t.errors.storageRequired`)
     * ja passa uma frase de tela em `message`; por isso o padrao e ela mesma.
     * So o transporte (`attempt`) passa `null` de proposito.
     */
    userMessage: string | null = message,
  ) {
    super(message);
    this.name = "ShopError";
    this.status = status;
    this.retryAfterSeconds = retryAfterSeconds;
    this.kind = kind;
    this.code = code;
    this.schemaId = schemaId;
    this.userMessage = userMessage;
  }
}

/**
 * A `message` do corpo so vale como frase de tela quando e TEXTO: o Nest devolve
 * `message: string[]` na validacao de DTO (frases tecnicas em ingles), e isso
 * nao e para o cliente ler.
 */
function serverUserMessage(payload: unknown): string | null {
  if (!payload || typeof payload !== "object" || !("message" in payload)) {
    return null;
  }
  const message = (payload as { message?: unknown }).message;
  return typeof message === "string" && message.trim().length > 0
    ? message
    : null;
}

// [freeze:api:refusal-codes:start] bloco congelado do trilho de pagamento (plano §4.1/§4.4); hash em payment-rail-freeze.test.mjs — SHOP_REFUSED, CARD_CHALLENGE_CODE, CARD_DECLINED_CODE
/**
 * Status reservado para a recusa que nasce AQUI, e nao no servidor.
 *
 * Hoje so um caso: o envio que volta com total zerado (ver `placeOrder`). Nao
 * e 0 — 0 ja significa "a rede falhou e nao sabemos se chegou", que e a
 * resposta oposta.
 */
export const SHOP_REFUSED = -1;

/**
 * OS DOIS 402 DO CARTAO — e por que eles precisam de codigos diferentes.
 *
 * O servidor responde 402 em dois desfechos que parecem o mesmo e mandam o
 * cliente para lugares opostos:
 *
 *   - `PUBLIC_ORDER_CARD_DECLINED`: o emissor disse NAO. A saida e outro cartao
 *     ou outra forma de pagamento;
 *   - `PUBLIC_ORDER_CARD_CHALLENGE_REQUIRED`: o emissor quer AUTENTICAR o
 *     portador (3-D Secure) antes de decidir. Ninguem recusou nada. Mostrar
 *     "cartao recusado" aqui manda o cliente ligar para o banco a toa; mostrar
 *     "pagamento aprovado" manda a cozinha separar comida que ninguem pagou.
 *     As duas frases sao mentira, e por isso este desfecho precisa da terceira.
 *
 * A TELA REAGE AO CODIGO E NUNCA A FRASE. O servidor manda a mensagem em
 * portugues e a loja a exibe onde ela e a melhor disponivel, mas casar por
 * texto e como a traducao de uma palavra vira um ramo morto sem nenhum teste
 * vermelho — e o ramo morto aqui e justamente o que impede a loja de dizer
 * "pedido enviado" para uma compra que o banco ainda nao autorizou.
 *
 * O QUE O NAVEGADOR **NAO** RECEBE, e esta e a pendencia declarada: a URL do
 * desafio (`externalResourceUrl`) e o `creq` do emissor NAO viajam neste
 * envelope. O servidor os tem — `CardOnlineCharge.challenge`, em
 * `services/api/src/payments/card-online-provider.port.ts` — e nao os publica,
 * porque abrir o desafio exigiria postar um formulario num iframe do BANCO, com
 * um formato que so a homologacao define (BLK-CARD-001) e num dominio que
 * nenhuma CSP nossa conhece ainda. Enquanto isso a venda se perde DIZENDO o que
 * aconteceu, que e a diferenca entre um cliente que tenta outra forma e um
 * cliente olhando uma tela parada.
 *
 * Espelho dos literais em `public-order.service.ts`. Divergir aqui nao quebra
 * typecheck nem build: produz a frase generica de recusa em cima do unico
 * desfecho que precisava de explicacao propria.
 */
export const CARD_CHALLENGE_CODE = "PUBLIC_ORDER_CARD_CHALLENGE_REQUIRED";
export const CARD_DECLINED_CODE = "PUBLIC_ORDER_CARD_DECLINED";
// [freeze:api:refusal-codes:end]

/**
 * O CODIGO QUE O SERVIDOR DECLAROU, quando ele declara um.
 *
 * O transporte carimba `http_<status>` em toda falha de servidor, e isso
 * bastava enquanto STATUS e DESFECHO eram a mesma coisa. Deixaram de ser: os
 * dois 402 do cartao pedem frases opostas na tela, e a unica coisa que os
 * distingue e o `code` do corpo — que o proprio servidor documenta como
 * existindo "para a loja poder reagir sem depender da frase em portugues".
 *
 * A FORMA E CONFERIDA ANTES DE ADOTAR, e nao por desconfianca do nosso backend:
 * este valor acaba gravado no `localStorage` do aparelho (`markRejected`), e a
 * rota e publica e anonima. Um `code` sem teto e sem alfabeto seria um canal
 * para empurrar bytes arbitrarios para dentro do armazenamento do cliente por
 * cima de uma resposta de erro. Fora do formato, fica o `http_<status>` de
 * sempre — que nunca mente, so diz menos.
 */
function serverDeclaredCode(payload: unknown, fallback: string): string {
  if (!payload || typeof payload !== "object" || !("code" in payload)) {
    return fallback;
  }
  const code = (payload as { code?: unknown }).code;
  return typeof code === "string" && /^[A-Z][A-Z0-9_]{2,63}$/.test(code)
    ? code
    : fallback;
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
import { publicApiRoot } from "./public-api-root.ts";

const API_ROOT = publicApiRoot(import.meta.env?.VITE_API_URL);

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
const READ_TIMEOUT_MS = ENDPOINT_TIMEOUT_MS.read;
const SEND_TIMEOUT_MS = ENDPOINT_TIMEOUT_MS.command;

/** Respiro entre a tentativa que falhou e a única repetição. */
const RETRY_DELAY_MS = 700;

/**
 * `Retry-After` chega em segundos ou como data HTTP. Valor ausente ou que não
 * dá para entender vira `null` — a tela prefere não prometer tempo nenhum a
 * prometer um tempo errado.
 */
async function attempt<T>(
  path: string,
  init: RequestInit | undefined,
  timeoutMs: number,
  schema?: RuntimeSchema<T>,
): Promise<T> {
  const { signal, ...requestInit } = init ?? {};
  try {
    return await fetchJson<T>(
      `${BASE}${path}`,
      {
        ...requestInit,
        headers: {
          accept: "application/json",
          ...(requestInit.body === undefined
            ? {}
            : { "content-type": "application/json" }),
          ...requestInit.headers,
        },
        // A página é anônima: nenhum cookie acompanha a requisição, mesmo se
        // um futuro deploy servir loja e admin na mesma origem.
        credentials: "omit",
      },
      { timeoutMs, signal: signal ?? undefined, schema },
    );
  } catch (error) {
    if (!(error instanceof HttpRequestFailure)) throw error;
    const body = error.payload;
    const userMessage = serverUserMessage(body);
    // `message` e a descricao de TRANSPORTE, para log e telemetria. Nunca vai
    // a tela: ver `ShopError.userMessage`.
    const message =
      userMessage ??
      (error.kind === "timeout"
        ? "timeout"
        : error.kind === "malformed"
          ? "malformed"
          : error.kind === "unavailable"
            ? "unavailable"
            : error.kind === "network"
              ? error.code
              : `HTTP ${error.status}`);
    const failure = new ShopError(
      error.status,
      message,
      error.retryAfterSeconds,
      error.kind,
      // O `code` do CORPO ganha do `http_<status>` do transporte quando ele
      // existe e tem forma. Ver `serverDeclaredCode`.
      serverDeclaredCode(body, error.code),
      error.schemaId,
      userMessage,
    );
    // So o 422 do cupom carrega motivo, e so um motivo conhecido passa (os
    // tres da conta ou QUOTE_STALE): o resto do corpo nao chega a tela.
    if (failure.code === "PUBLIC_COUPON_UNAVAILABLE" && body && typeof body === "object") {
      failure.couponReason = couponSubmitReasonOf((body as { couponReason?: unknown }).couponReason);
    }
    // O mesmo cuidado no 402 do cartao: so um motivo da lista fechada passa.
    if (failure.code === CARD_DECLINED_CODE && body && typeof body === "object") {
      const reason = (body as { cardRefusalReason?: unknown }).cardRefusalReason;
      failure.cardRefusalReason = CARD_REFUSAL_REASONS.includes(reason as CardRefusalReason)
        ? (reason as CardRefusalReason)
        : null;
    }
    throw failure;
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
  options?: {
    retry?: boolean;
    timeoutMs?: number;
    signal?: AbortSignal;
    schema?: RuntimeSchema<T>;
  },
): Promise<T> {
  const timeoutMs = options?.timeoutMs ?? READ_TIMEOUT_MS;
  const requestInit = options?.signal
    ? { ...init, signal: options.signal }
    : init;
  try {
    return await attempt<T>(path, requestInit, timeoutMs, options?.schema);
  } catch (caught) {
    const retryable =
      options?.retry === true &&
      caught instanceof ShopError &&
      caught.status === 0 &&
      caught.code !== "request_aborted";
    if (!retryable) throw caught;
    await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
    return attempt<T>(path, requestInit, timeoutMs, options?.schema);
  }
}

/** Leitura pura: repetível sem consequência para a loja nem para o cliente. */
const READ = { retry: true } as const;

/*
 * A PORTA DOS MODULOS NOVOS DA LOJA APP v5 (onda 0, 29/09/2026).
 *
 * `request` nao era exportada — e nao virou: `api-catalog.ts` (filiais,
 * cupons, mesa) e, nas ondas seguintes, `api-customer.ts` (conta, pedidos,
 * clube) precisam da MESMA disciplina de transporte que este arquivo ja tem
 * (teto de tempo, `accept` sem forcar `content-type` em GET, `credentials:
 * "omit"`, o `ShopError` com `code` do corpo, o schema por resposta) sem
 * copiar uma linha dela. Copiar seria a segunda implementacao de "como falar
 * com a API publica", e a divergencia apareceria so em quem tem fome.
 *
 * E UM APELIDO, NAO UM WRAPPER: o mesmo objeto de funcao, para que
 * `error-boundary-contract.test.mjs` continue lendo `requestInit.body ===
 * undefined` e `schema: <nome>` de uma unica implementacao. `PUBLIC_READ` e
 * o `READ` de sempre (retry so em falha de rede/tempo), com o nome que diz
 * para que ele serve fora deste arquivo.
 *
 * O TRILHO DE PAGAMENTO NAO PASSA POR AQUI. `api.placeOrderSnapshot`,
 * `api.track` e o resto da fatia congelada continuam chamando `request`
 * diretamente, byte a byte como antes (§4.1 do plano).
 */
export const publicRequest = request;
export const PUBLIC_READ = READ;

/**
 * O SINAL ANÔNIMO — a única saída desta loja que não espera resposta.
 *
 * Ela existe separada de `request` de propósito, e as diferenças são todas
 * deliberadas:
 *
 *   sem retry      um erro perdido é um ponto de gráfico perdido; um retry
 *                  automático num aparelho que está falhando em laço é uma
 *                  rajada contra a nossa própria API, exatamente quando ela já
 *                  pode ser a causa;
 *   sem schema     não há resposta para validar — o servidor responde 204;
 *   sem throw      todo desfecho vira `undefined`. É a regra que
 *                  `StorefrontFunnelService` já escreve do outro lado:
 *                  observabilidade nunca pode derrubar a coisa observada;
 *   `keepalive`    o erro mais valioso é o da última tela antes de a aba
 *                  fechar. Sem isto o navegador cancela o envio no `unload` e
 *                  justamente esse se perde.
 *
 * NÃO MUDA A CSP. O destino é `BASE` — a mesma origem que todo o resto desta
 * página já usa, e que o `connect-src` de `vite.config.ts` já resolve da mesma
 * `VITE_API_URL`. Uma telemetria apontando para um terceiro exigiria abrir a
 * política; esta não abre nada.
 */
function beacon(slug: string, body: unknown): void {
  try {
    void fetch(`${BASE}/s/${encodeURIComponent(slug)}/beacon`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      credentials: "omit",
      keepalive: true,
    }).catch(() => undefined);
  } catch {
    /* `fetch` ausente, corpo não serializável, aba morrendo: nada a fazer. */
  }
}

/**
 * A MEDIDA DE CAMPO, pela mesma porta e com as mesmas quatro regras do
 * `beacon` acima — sem retry, sem schema, sem throw, com `keepalive`.
 *
 * DUAS DIFERENÇAS, e as duas têm motivo escrito:
 *
 * `/rum` NÃO leva slug. A rota do servidor mede também o painel, que não tem
 * loja nenhuma, e por isso ela não fica sob o `PublicStoreGuard`. Aqui isso é
 * uma vantagem: a medida sai mesmo fora de `/pedir/:slug` — a página de erro,
 * o link errado, a raiz — que é exatamente onde o cliente tem a pior
 * experiência e onde o beacon de funil, escopado por loja, não alcança.
 *
 * `fetch` COM `keepalive`, e não `navigator.sendBeacon`. O sendBeacon envia
 * SEMPRE com credenciais (é o que a especificação manda) e não deixa
 * acrescentar cabeçalho. Se houver cookie de sessão para a origem da API — o
 * caso normal de quem também opera o painel —, o `CsrfOriginGuard` do servidor
 * passa a exigir `x-csrf-token` e responde 403 em silêncio, e a medida some
 * sem ninguém perceber. `credentials: "omit"` fecha essa porta; `keepalive` dá
 * a mesma garantia de entrega no descarregamento que o sendBeacon daria.
 */
function rum(sample: unknown): void {
  try {
    void fetch(`${BASE}/rum`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(sample),
      credentials: "omit",
      keepalive: true,
    }).catch(() => undefined);
  } catch {
    /* idem `beacon`. */
  }
}

export const api = {
  beacon,
  rum,

  store: (
    slug: string,
    options?: {
      signal?: AbortSignal;
      /**
       * DE ONDE O CLIENTE VEIO, na primeira e única carga do cabeçalho.
       *
       * Viaja de carona porque esta é a MESMA requisição que faz o servidor
       * contar a visita (`observeVisit`): a origem chega no instante em que o
       * topo do funil é registrado, sem uma segunda ida à rede por visitante —
       * que numa loja anônima seria dobrar o custo de quem só abriu e fechou.
       *
       * Query e não corpo porque a rota é `GET`, e uma das seis palavras de
       * `TRAFFIC_ORIGINS` — nunca o `document.referrer`, que é uma URL e pode
       * carregar o que a pessoa buscou.
       */
      from?: string;
    },
  ) =>
    request<Store>(
      `/s/${encodeURIComponent(slug)}${
        options?.from ? `?from=${encodeURIComponent(options.from)}` : ""
      }`,
      undefined,
      {
        ...READ,
        signal: options?.signal,
        schema: storeResponseV1,
      },
    ),

  /**
   * A SESSAO DE CARRINHO — pedida SO por quem vai cotar.
   *
   * Rota propria desde 02/09/2026: ela emitia um token assinado novo a cada
   * chamada dentro do cabecalho da loja, e era isso que impedia o cabecalho de
   * ser cacheavel (PUB-02/PERF-012). Quem abre o link, olha o preco e fecha a
   * aba — a maioria — nunca chega a pedir esta rota.
   *
   * Falha aqui NAO e falha de checkout: o servidor tolera (e conta) cotacao sem
   * sessao. Quem chama trata a recusa como ausencia. Ver `createQuoteMemory`.
   */
  session: (slug: string, options?: { signal?: AbortSignal }) =>
    request<{ cartSession: string | null }>(
      `/s/${encodeURIComponent(slug)}/session`,
      undefined,
      { ...READ, ...options, schema: sessionResponseV1 },
    ),

  menu: (slug: string, options?: { signal?: AbortSignal }) =>
    request<{ etag: string; categories: MenuCategory[] }>(
      `/s/${encodeURIComponent(slug)}/menu`,
      undefined,
      { ...READ, ...options, schema: menuResponseV1 },
    ),

  status: (slug: string, options?: { signal?: AbortSignal }) =>
    request<PublicStoreStatus>(
      `/s/${encodeURIComponent(slug)}/status`,
      undefined,
      { ...READ, ...options, schema: statusResponseV1 },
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
    return request<Quote>(
      `/s/${encodeURIComponent(slug)}/quote`,
      {
        method: "POST",
        // O nome muda de proposito na fronteira: para o servidor este e o
        // `quoteToken` que ele mesmo emitiu, e o DTO publico o chama assim. A
        // `cartSession` atravessa com o nome que ja tem, e ausente ela some do
        // corpo (JSON.stringify descarta `undefined`) — que e exatamente o que o
        // servidor tolera quando a loja roda contra uma API que nao a emite.
        body: JSON.stringify({ ...address, quoteToken: previousQuoteToken }),
      },
      {
        timeoutMs: SEND_TIMEOUT_MS,
        schema: quoteResponseV1,
      },
    );
  },

  // [freeze:api:place-and-track:start] bloco congelado do trilho de pagamento (plano §4.1/§4.4); hash em payment-rail-freeze.test.mjs — api.placeOrderSnapshot e api.track
  /**
   * Envia os bytes que `public-order-transaction` congelou.
   *
   * A mesma UUID viaja no corpo (`clientRequestId`) e neste header. O retry nao
   * recebe um objeto porque serializa-lo outra vez abriria espaco para trocar
   * `elapsedMs`, ordem de modifiers ou qualquer outro byte depois do timeout.
   */
  placeOrderSnapshot: (
    slug: string,
    snapshot: string,
    key: string,
    sealedCard?: SealedCard | null,
    captchaToken?: string | null,
  ) =>
    request<PlaceOrderResult>(
      `/s/${encodeURIComponent(slug)}/orders`,
      {
        method: "POST",
        headers: { "Idempotency-Key": key },
        body: sealCaptchaIntoBody(sealCardIntoSnapshot(snapshot, sealedCard), captchaToken),
      },
      // Sem retry automático: quem decide reenviar um pedido é o cliente. Ver
      // o comentário de `request`.
      { timeoutMs: SEND_TIMEOUT_MS, schema: orderResponseV1 },
    ),

  track: (slug: string, token: string, options?: { signal?: AbortSignal }) =>
    request<TrackedOrder>(
      `/s/${encodeURIComponent(slug)}/t/${encodeURIComponent(token)}?view=v5`,
      undefined,
      { ...READ, ...options, schema: trackedOrderResponseV1 },
    ),
  // [freeze:api:place-and-track:end]

  /**
   * O ACOMPANHAMENTO QUE ENTENDE O CARTAO RECUSADO (onda R4, contrato k2).
   *
   * A mesma rota, o mesmo schema e a mesma politica de leitura de `track`
   * (congelado, e que continua servindo a confirmacao do envio em
   * `completePlacement`), mais `paymentView=v2`: o parametro com que esta
   * loja declara ao servidor que o parser dela aceita `CARD_REFUSED` em
   * `paymentStatus`. Sem ele a API responde `EXPIRED` sobre o cartao
   * recusado, e a tela dizia "o prazo de pagamento terminou" sobre um cartao
   * que ninguem deixou vencer (revisao de pagamento da R3, N4). Uma API
   * anterior ignora o parametro e segue no vocabulario de sempre, que este
   * parser tambem aceita — nenhuma ordem de deploy quebra a outra ponta.
   */
  trackOrder: (slug: string, token: string, options?: { signal?: AbortSignal }) =>
    request<TrackedOrder>(
      `/s/${encodeURIComponent(slug)}/t/${encodeURIComponent(token)}?view=v5&paymentView=v2`,
      undefined,
      { ...READ, ...options, schema: trackedOrderResponseV1 },
    ),

  /**
   * Cancela o proprio pedido, enquanto a loja ainda nao aceitou.
   *
   * A posse do token E a autorizacao — a mesma do acompanhamento. O servidor
   * faz um CAS a partir de `PENDING_REVIEW`: depois do aceite a rota responde
   * 409 mandando falar com a loja, e a tela traduz isso em frase, nao em
   * retry. Sem repeticao automatica pelo mesmo motivo do envio: e um comando,
   * e quem decide insistir e o cliente — a chave idempotente garante que o
   * segundo toque colide no mesmo resultado em vez de virar segunda transicao.
   */
  cancel: (slug: string, token: string, key: string) =>
    request<CancelOrderResult>(
      `/s/${encodeURIComponent(slug)}/t/${encodeURIComponent(token)}/cancel`,
      { method: "POST", headers: { "Idempotency-Key": key } },
      { timeoutMs: SEND_TIMEOUT_MS, schema: cancelResponseV1 },
    ),
};

// [freeze:api:seal-and-request-id:start] bloco congelado do trilho de pagamento (plano §4.1/§4.4); hash em payment-rail-freeze.test.mjs — sealCardIntoSnapshot e newClientRequestId
/**
 * O CARTAO CIFRADO ENTRA NO CORPO NA HORA DE ENVIAR — e sai de la sem deixar
 * copia.
 *
 * Ele nao pode viver dentro do `snapshot`. O snapshot e o comando CONGELADO em
 * `localStorage` (`state/public-order-transaction.ts`), guardado por sete dias
 * para o caso de a rede cair no meio do envio; gravar o token do cartao ali
 * significaria dado de portador — um ponteiro para ele, mas ainda dado de
 * portador — persistido no aparelho, sobrevivendo ao pedido, ao F5 e a quem
 * pegar o celular depois. E o token do provedor e de uso unico e expira: um
 * replay dele dias depois nao pagaria nada, so deixaria o rastro.
 *
 * Por isso a costura e AQUI, no ultimo instante antes do `fetch`, por
 * concatenacao de texto e nao por `JSON.parse`/`stringify`: reserializar
 * abriria espaco para trocar `elapsedMs`, a ordem dos modifiers ou qualquer
 * outro byte depois de um timeout — que e exatamente o que o congelamento
 * existe para impedir. Inserir `"card":{...},` logo apos a primeira chave
 * preserva TODOS os outros bytes, literalmente.
 *
 * CONSEQUENCIA ACEITA: uma recuperacao pos-timeout reenvia os mesmos bytes SEM
 * o cartao. Se o primeiro POST chegou, a chave idempotente devolve o mesmo
 * resultado e esta certo; se nao chegou, o servidor recusa por falta do cartao
 * e o cliente digita de novo — que e o unico desfecho honesto, porque o token
 * de uso unico ja nao valia mesmo.
 */
export function sealCardIntoSnapshot(
  snapshot: string,
  sealedCard?: SealedCard | null,
): string {
  if (!sealedCard) return snapshot;
  // Nao ha pedido publico com corpo vazio; um `{}` aqui significa snapshot
  // corrompido, e emendar o cartao nele produziria JSON invalido.
  if (snapshot.charCodeAt(0) !== 0x7b || snapshot.length <= 2) {
    throw new ShopError(SHOP_REFUSED, "snapshot_not_sealable");
  }
  return `{"card":${JSON.stringify(sealedCard)},${snapshot.slice(1)}`;
}

/**
 * Identificador do envio, estável entre tentativas.
 *
 * Gerado UMA vez por sacola e reusado se o envio falhar por rede: é assim que
 * um toque duplo ou um "tentar de novo" colide na chave única do servidor em
 * vez de virar dois pedidos na cozinha.
 */
export function newClientRequestId() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  if (typeof crypto === "undefined" || typeof crypto.getRandomValues !== "function") {
    throw new Error("secure random UUID unavailable");
  }
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, "0"));
  return `${hex.slice(0, 4).join("")}-${hex.slice(4, 6).join("")}-${hex.slice(6, 8).join("")}-${hex.slice(8, 10).join("")}-${hex.slice(10).join("")}`;
}
// [freeze:api:seal-and-request-id:end]
