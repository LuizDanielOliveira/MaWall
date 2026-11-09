import { createContext, useContext, type RefObject } from "react";
import type { KeyBridge } from "./hooks/use-modal-keys";
import type { TFunction } from "i18next";
import type { ModifierGroup, OrderCustomerSuggestion, Product } from "../../lib/api";
import type { Channel, Draft, DraftAction, Line } from "./model/draft";
import type { DeliveryAddress, Place, Point } from "./model/entrega";
import type { NovoPedidoAbilities } from "./model/abilities";
import type { CatalogEntry } from "./model/catalog-model";
import type { Missing, PrimaryCode } from "./model/rules";
import type { Picks, PizzaState } from "./model/builder-model";

/*
 * O que as pecas do modal dividem: o rascunho, o estado de tela e as acoes.
 * O rascunho e o que persiste; o estado de tela (vista, pagina, montagem,
 * menus) morre com o modal. Comentario sem acento (catraca de i18n).
 */

export type Mode = "wide" | "portrait" | "phone";

export const modeFor = (width: number): Mode =>
  width >= 900 ? "wide" : width > 520 ? "portrait" : "phone";

export type BuildState = {
  productId: string;
  /** Editando uma linha que ja esta na sacola. */
  editKey: string | null;
  /** Aberta pelo Conferir: volta para la. */
  fromConferir: boolean;
  qty: number;
  note: string;
  picks: Picks;
  pizza: PizzaState | null;
  sizeId: string | null;
  hint: { kind: "max"; groupId: string } | { kind: "same" | "max2" | "paused"; name?: string } | null;
  /** Tentou adicionar com falta: os grupos que faltam acendem. */
  tried: boolean;
  /** As escolhas da linha (ou o tamanho-base da pizza) ja entraram. */
  seeded: boolean;
  /** Pagina de grupos (montagem) ou de sabores (pizza). */
  page: number;
  flavorQuery: string;
  openedAt: number;
};

export type Pop =
  | { id: "brand"; confirm?: string }
  | { id: "cart"; confirm?: "empty" | "discard" }
  | { id: "held" }
  | { id: "cats" };

export type Ui = {
  view: "menu" | "build" | "conferir";
  /**
   * O passo: Cliente (entrega: passo 1 na coluna de trabalho), Cardapio ou
   * Sacola (a sacola so e passo no celular e no tablet em pe).
   */
  tab: "client" | "menu" | "cart";
  category: string;
  query: string;
  page: number;
  pageDir: 1 | -1;
  /** Item destacado pela busca (Enter adiciona). */
  hl: number;
  build: BuildState | null;
  pop: Pop | null;
  popAnchor: HTMLElement | null;
  removed: { line: Line; index: number; at: number } | null;
  brandUndo: { lines: Line[]; brandId: string | null; auto: boolean; count: number; at: number } | null;
  tileWarn: { productId: string; kind: "paused" | "brand"; at: number } | null;
  noteOpen: boolean;
  whoOpen: boolean;
  /** Linha com o -/+ aberto no toque. */
  qtyKey: string | null;
  fresh: { key: string; n: number } | null;
  tick: { key: string; dir: "up" | "down"; n: number } | null;
  recheck: { price: number; gone: number } | null;
  walletAsk: boolean;
  walletReason: string;
};

export type BrandOption = { id: string; name: string; count: number };

export type Np = {
  t: TFunction;
  money: (cents: number) => string;
  mode: Mode;
  token: string;
  draft: Draft;
  dispatch: (action: DraftAction) => void;
  ui: Ui;
  setUi: (patch: Partial<Ui> | ((ui: Ui) => Partial<Ui>)) => void;
  abilities: NovoPedidoAbilities;
  channels: Channel[];
  /** Cardapio */
  products: Product[];
  productsState: "loading" | "error" | "ready";
  retryProducts: () => void;
  entries: CatalogEntry[];
  productById: Map<string, Product>;
  /** Marca */
  brands: BrandOption[];
  brandName: (id: string | null) => string;
  /** Regras */
  missing: Missing | null;
  primary: PrimaryCode;
  total: number;
  change: number;
  canReceive: boolean;
  allowOverpayment: boolean;
  cashClosed: boolean;
  prepMinutes: number | null;
  itemNotes: boolean;
  /** `note` livre da entrega (servidor com "delivery-note"). */
  deliveryNote: boolean;
  /** Teto de troco da entrega. */
  changeLimit: number;
  /** A loja aceita vale na porta. */
  acceptsVoucher: boolean;
  storeBanner: string | null;
  otherBrandKeys: Set<string>;
  heldCount: number;
  /** Acoes */
  act: Actions;
  /** Teclado: a montagem e a grade registram aqui o que as teclas fazem. */
  keys: RefObject<KeyBridge>;
};

export type Actions = {
  setChannel: (channel: Channel) => void;
  tapProduct: (entry: CatalogEntry, from: HTMLElement | null, qty?: number) => void;
  openBuilder: (product: Product, options?: { editKey?: string; fromConferir?: boolean }) => void;
  confirmBuild: (groups: ModifierGroup[], detail: Product, from: HTMLElement | null) => void;
  cancelBuild: () => void;
  dropEdited: () => void;
  incLine: (key: string, delta: number) => void;
  removeLine: (key: string) => void;
  undoRemove: () => void;
  editLine: (key: string, fromConferir?: boolean) => void;
  swapLine: (key: string) => void;
  acceptPrice: (key: string) => void;
  setBrand: (brandId: string | null, keepShared?: boolean) => void;
  undoBrand: () => void;
  removeOtherBrand: () => void;
  emptyCart: () => void;
  discard: () => void;
  close: () => void;
  submit: () => void;
  receive: () => void;
  payLater: () => void;
  otherMethod: () => void;
  goToMissing: () => void;
  openPop: (pop: Pop, anchor: HTMLElement | null) => void;
  closePop: () => void;
  resumeHeld: (key: string) => void;
  focus: (selector: string, select?: boolean) => void;
  /* entrega (W3) */
  /** Muda o endereco; o que muda o ponto desfaz a confirmacao. */
  address: (patch: Partial<DeliveryAddress>) => void;
  pickPlace: (place: Place, number?: string, noNumber?: boolean) => void;
  changeAddress: () => void;
  confirmAddress: (auto?: boolean) => void;
  requote: () => void;
  movePin: (point: Point) => void;
  forceOut: () => void;
  toPickup: () => void;
  acceptCustomer: (customer: OrderCustomerSuggestion) => void;
  /** Volta ao passo 1 (cliente e endereco). */
  goClient: () => void;
  /** Vai para os itens (passo 2). */
  toItems: () => void;
};

export const NpContext = createContext<Np | null>(null);

export function useNp(): Np {
  const value = useContext(NpContext);
  if (!value) throw new Error("useNp outside NovoPedidoModal");
  return value;
}
