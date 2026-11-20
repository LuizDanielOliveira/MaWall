import { recoverableLazy } from "./lazy-recovery";
import { createElement, type ComponentProps } from "react";
import { createWelcomeLoader } from "./welcome-loader";

/**
 * AS TRÊS TELAS QUE NINGUÉM BAIXA ANTES DE ESCOLHER COMIDA.
 *
 * `CheckoutScreen` (970 linhas), `AddressStep` (982) e `DoneScreen` (822) somam
 * 2.774 linhas que **só existem depois** de a pessoa ter decidido pedir. Até
 * aqui elas viajavam no mesmo pacote do cardápio: quem abria o link pelo
 * Instagram, olhava o preço e fechava a aba — a maioria — pagava o download do
 * fechamento inteiro para não usar nada dele.
 *
 * POR QUE ISTO NÃO CONTRARIA `vite.config.ts`. O comentário de lá diz que
 * "nesta escala, dividir custa mais em ida-e-volta de rede do que economiza em
 * bytes". Era verdade: quando foi escrito, o pacote tinha 66 KB e as telas eram
 * pequenas. Com 92 KB e um fluxo onde duas telas de mil linhas só aparecem
 * depois de uma decisão do cliente, a conta virou — e `manualChunks: undefined`
 * continua valendo, porque ele governa agrupamento MANUAL; `import()` dinâmico
 * segue produzindo pedaço próprio.
 *
 * A OBJEÇÃO REAL do comentário — uma ida à rede no pior momento possível, que é
 * na hora de pagar — é resolvida por `prefetchCheckout`, não ignorada.
 */
export const CheckoutScreen = recoverableLazy(
  () => import("../screens/CheckoutScreen"),
  (module) => module.CheckoutScreen,
  "CheckoutScreen",
);
export const TableCheckoutScreen = recoverableLazy(
  () => import("../screens/TableCheckoutScreen"),
  (module) => module.TableCheckoutScreen,
  "TableCheckoutScreen",
);

export const AddressStep = recoverableLazy(
  () => import("../screens/AddressStep"),
  (module) => module.AddressStep,
  "AddressStep",
);

export const StoreInfoDrawer = recoverableLazy(
  () => import("../components/StoreInfoDrawer"), (module) => module.StoreInfoDrawer, "StoreInfoDrawer",
);
export const OrderPanel = recoverableLazy(
  () => import("../components/OrderPanel"), (module) => module.OrderPanel, "OrderPanel",
);

export const DoneScreen = recoverableLazy(
  () => import("../screens/DoneScreen"),
  (module) => module.DoneScreen,
  "DoneScreen",
);

export const OrdersScreen = recoverableLazy(
  () => import("../screens/OrdersScreen"),
  (module) => module.OrdersScreen,
  "OrdersScreen",
);
export const AccountScreen = recoverableLazy(
  () => import("../screens/AccountScreen"),
  (module) => module.AccountScreen,
  "AccountScreen",
);
export const CouponsScreen = recoverableLazy(
  () => import("../screens/CouponsScreen"),
  (module) => module.CouponsScreen,
  "CouponsScreen",
);
export const LoginScreen = recoverableLazy(
  () => import("../screens/LoginScreen"),
  (module) => module.LoginScreen,
  "LoginScreen",
);
export const BranchSwitcher = recoverableLazy(
  () => import("../components/BranchSwitcher"),
  (module) => module.BranchSwitcher,
  "BranchSwitcher",
);
export const ProductScreen = recoverableLazy(() => import("../screens/ProductScreen"), (module) => module.ProductScreen, "ProductScreen");
export const BuilderScreen = recoverableLazy(() => import("../screens/BuilderScreen"), (module) => module.BuilderScreen, "BuilderScreen");
export const GiftStrip = recoverableLazy(() => import("../components/GiftStrip"), (module) => module.GiftStrip, "GiftStrip");
export const PartySuggest = recoverableLazy(() => import("../components/PartySuggest"), (module) => module.PartySuggest, "PartySuggest");
export const RankRail = recoverableLazy(() => import("../components/RankRail"), (module) => module.RankRail, "RankRail");
export const MakeYours = recoverableLazy(() => import("../components/HomeExtras"), (module) => module.MakeYours, "MakeYours");
export const KitchenBrands = recoverableLazy(() => import("../components/HomeExtras"), (module) => module.KitchenBrands, "KitchenBrands");
export const ReorderCard = recoverableLazy(() => import("../components/ReorderCard"), (module) => module.ReorderCard, "ReorderCard");
export const SearchScreen = recoverableLazy(() => import("../screens/SearchScreen"), (module) => module.SearchScreen, "SearchScreen");
export const BrandSheet = recoverableLazy(() => import("../components/BrandSheet"), (module) => module.BrandSheet, "BrandSheet");
export const FlavorScreen = recoverableLazy(() => import("../screens/FlavorScreen"), (module) => module.FlavorScreen, "FlavorScreen");
export const CartScreen = recoverableLazy(() => import("../screens/CartScreen"), (module) => module.CartScreen, "CartScreen");
export const PixScreen = recoverableLazy(() => import("../screens/PixScreen"), (module) => module.PixScreen, "PixScreen");
export const TrackingScreen = recoverableLazy(() => import("../screens/TrackingScreen"), (module) => module.TrackingScreen, "TrackingScreen");
export const RateScreen = recoverableLazy(() => import("../screens/RateScreen"), (module) => module.RateScreen, "RateScreen");
const welcomeLoader = createWelcomeLoader(
  () => import("../components/WelcomeCouponPopup"),
  (url) => import(/* @vite-ignore */ url) as Promise<typeof import("../components/WelcomeCouponPopup")>,
  () => globalThis.location?.origin ?? null,
);
const LazyWelcomeCouponPopup = recoverableLazy(
  welcomeLoader.load,
  (module) => module.WelcomeCouponPopup,
  "WelcomeCouponPopup",
);
/** A prepared popup renders synchronously, avoiding a second cold Suspense overlay. */
export function WelcomeCouponPopup(props: ComponentProps<typeof import("../components/WelcomeCouponPopup")["WelcomeCouponPopup"]>) {
  return createElement(welcomeLoader.current()?.WelcomeCouponPopup ?? LazyWelcomeCouponPopup, props);
}
export function prefetchWelcomeCoupon(): Promise<boolean> {
  return welcomeLoader.prefetch();
}
/**
 * O pop-up ainda vale para a conta? (R3, UX m6). A regra mora no pedaco do
 * pop-up (`welcomeCouponVerdict`) para a entrada nao crescer; o App so pergunta
 * depois do `prefetchWelcomeCoupon`, entao o pedaco ja esta na memoria. Pedaco
 * que nao carrega vira `unknown`: sem pop-up nesta visita.
 */
export function welcomeCouponVerdict(...args: Parameters<typeof import("../components/WelcomeCouponPopup")["welcomeCouponVerdict"]>): Promise<"show" | "used" | "unknown"> {
  return welcomeLoader.load().then((module) => module.welcomeCouponVerdict(...args), () => "unknown" as const);
}

// [freeze:lazy:card-form:start] bloco congelado do trilho de pagamento (plano §4.1/§4.4); hash em payment-rail-freeze.test.mjs — CardPaymentForm e prefetchCardForm
/**
 * O FORMULÁRIO DE CARTÃO — o pedaço que quase ninguém baixa.
 *
 * Ele é o caso mais forte de tudo que está neste arquivo: as três telas acima
 * pelo menos aparecem para quem termina um pedido, e esta só aparece para quem
 * termina um pedido E escolhe cartão E numa loja que habilitou cartão (hoje,
 * nenhuma: `PUBLIC_CARD_ONLINE` está fechada por BLK-CARD-001). Somando o
 * formulário, a validação de bandeira/Luhn/CPF e o dicionário próprio de
 * frases, é peso que quem paga em dinheiro não tem por que carregar.
 *
 * A biblioteca de criptografia não está aqui dentro nem em pedaço nenhum: ela
 * vem do CDN do provedor no momento em que este formulário monta — ver
 * `state/card-tokenization.ts`, que explica por que hospedá-la seria um
 * problema de escopo PCI e não de bytes.
 */
export const CardPaymentForm = recoverableLazy(
  () => import("../components/CardPaymentForm"),
  (module) => module.CardPaymentForm,
  "CardPaymentForm",
);

/**
 * BUSCA O FORMULÁRIO NO TOQUE DO CARD, e não na montagem dele.
 *
 * O gatilho é escolher "Cartão agora" no seletor — o instante em que o
 * formulário deixa de ser hipotético e ainda faltam alguns quadros até ele
 * precisar existir na tela. Falha em silêncio pelo mesmo motivo do
 * `prefetchCheckout`: o `React.lazy` refaz a busca na montagem, dentro do
 * `Suspense`.
 */
export function prefetchCardForm(): void {
  void import("../components/CardPaymentForm").catch(() => undefined);
}
// [freeze:lazy:card-form:end]

/** As telas DEPOIS do pedido ja foram pedidas? */
let askedAfterOrder = false;

/**
 * AS TELAS DEPOIS DO "FAZER PEDIDO" VEM COM O FECHAMENTO (gate
 * checkout-captcha, 02/10/2026). Um deploy no meio do fechamento: o pedido
 * saia UMA vez (o dinheiro certo), mas a confirmacao e o acompanhamento eram
 * pedacos da versao velha — 404 — e, com o envio ainda no ar, a recarga
 * automatica nao pode acontecer. Resultado medido: "Nao conseguimos abrir
 * esta etapa" logo depois de pedir. Buscados quando o fechamento abre, eles
 * ja estao na memoria quando o pedido sai. Falha em silencio, como as outras
 * pre-cargas: o `lazy` refaz na montagem.
 */
export function prefetchAfterOrder(): void {
  if (askedAfterOrder) return;
  askedAfterOrder = true;
  void Promise.all([
    import("../screens/DoneScreen"),
    import("../screens/TrackingScreen"),
    import("../screens/PixScreen"),
  ]).catch(() => {
    askedAfterOrder = false;
  });
}

/** Já foi pedido? Buscar de novo é desperdício, não erro. */
let asked = false;

/**
 * BUSCA O FECHAMENTO NO MOMENTO EM QUE ELE DEIXA DE SER HIPOTÉTICO.
 *
 * O gatilho é o PRIMEIRO item entrando na sacola — não a abertura da loja (aí
 * não teria dividido nada) e não o toque em "Ver pedido" (aí a espera cairia
 * exatamente em cima do gesto). Entre um e outro há, no mínimo, o tempo de a
 * pessoa escolher o segundo item; num 3G ruim isso é mais que suficiente para
 * um pedaço desta ordem de tamanho.
 *
 * Falha em silêncio de propósito: se a rede cair aqui, o `React.lazy` tenta de
 * novo quando a tela for realmente montada, e é lá — dentro do
 * `PublicErrorBoundary`, que preserva a sacola e os dados já digitados — que o
 * cliente merece ver o erro. Um aviso agora seria sobre uma tela que ele ainda
 * nem pediu.
 */
export function prefetchCheckout(): void {
  if (asked) return;
  asked = true;
  void import("../screens/CheckoutScreen").catch(() => {
    // Nao houve pedido de tela nenhuma ainda: o `lazy` refaz na montagem.
    asked = false;
  });
}
