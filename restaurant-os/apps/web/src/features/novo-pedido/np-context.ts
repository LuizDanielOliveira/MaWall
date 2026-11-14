import { createContext, useContext, type RefObject } from "react";
import type { AddGuard, KeyBridge } from "./hooks/use-modal-keys";
import type { TFunction } from "i18next";
import type { ModifierGroup, OrderCustomerSuggestion, Product } from "../../lib/api";
import type { Channel, Draft, DraftAction, HeldBuild, Line } from "./model/draft";
import type { DeliveryAddress, Place, Point } from "./model/entrega";
import type { NovoPedidoAbilities } from "./model/abilities";
import type { CatalogEntry } from "./model/catalog-model";
import type { Missing, PrimaryCode } from "./model/rules";
import type { Picks, PizzaState } from "./model/builder-model";
import type { SessionBill, SessionLine, TableProjection, TableView } from "./model/mesa";
import type { Adjustments, AdjustPerms, AdjustTotals, Approval, DiscountPolicy, DiscountState, FeeState, ServiceState } from "./model/adjust";
import type { AdjustFeatures } from "./model/adjust-payload";
import type { Approver } from "./api/novo-pedido-client";

/*
 * O que as pecas do modal dividem: o rascunho, o estado de tela e as acoes.
 * O rascunho e o que persiste; o estado de tela (vista, pagina, montagem,
 * menus) morre com o modal. Comentario sem acento (catraca de i18n).
 */

export type Mode = "wide" | "portrait" | "phone";

export const modeFor = (width: number): Mode =>
  width >= 900 ? "wide" : width > 520 ? "portrait" : "phone";

/**
 * O desenho novo do modo largo (Comanda viva: casca de tres trilhos na janela
 * inteira, cardapio em cartoes, busca e marcas no cabecalho, montagem em folha
 * com a comanda a vista) so vale a partir de 1280 px, onde o prototipo aprovado existe.
 * Abaixo disso o modal fica como a producao de 11/11/2026 (decisao de 11/11,
 * 22:44). E O UNICO corte: toda peca do desenho novo pergunta a `desenhoNovo`.
 */
export const DESENHO_NOVO_MIN = 1280;
export const desenhoNovoFor = (width: number): boolean => width >= DESENHO_NOVO_MIN;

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
  hint:
    | { kind: "max"; groupId: string }
    | { kind: "same" | "max2" | "paused"; name?: string; half?: number }
    /** Quadro: a resposta do campo do sabor ("Nenhum sabor com ...") no proprio rodape. */
    | { kind: "text"; text: string; name?: string }
    /** Sacola cheia (50 linhas): o Adicionar nao fecha; so enquanto ela estiver cheia. */
    | { kind: "full" }
    | null;
  /** Tentou adicionar com falta: os grupos que faltam acendem. */
  tried: boolean;
  /** As escolhas da linha (ou o tamanho-base da pizza) ja entraram. */
  seeded: boolean;
  /** Pagina de grupos (montagem) ou de sabores (pizza). */
  page: number;
  flavorQuery: string;
  openedAt: number;
  /**
   * Quadro: a chave da montagem no rascunho quando guardada (a mesma em toda
   * saida, entao guardar duas vezes nao duplica).
   */
  holdKey?: string;
  /** Quadro: a quantidade com que a montagem abriu ("2 x" da busca nao e conteudo). */
  qty0?: number;
  /**
   * Veio de uma montagem guardada ("Montando", Retomar). Abaixo de 1280 px
   * nao se cria "Montando" (a producao descarta ao sair), mas a que nasceu
   * guardada acima do corte continua sendo guardada ao sair (regra de 12/11).
   */
  fromHeld?: boolean;
  /** Quadro: qual dos achados pela busca o Enter escolhe (setas trocam). */
  fsel?: number;
  /** Quadro: o campo da observacao aberto no lugar do status (tela estreita). */
  noteOpen?: boolean;
};

export type Pop =
  | { id: "brand"; confirm?: string }
  | { id: "cart"; confirm?: "empty" | "discard" }
  | { id: "held" }
  | { id: "cats" };

/** O que o servidor anunciou ao abrir (`intake-context`). */
export type IntakeState = "known" | "loading" | "error";

export type Ui = {
  view: "menu" | "build" | "conferir" | "ajustes";
  /** A taxa trocada saiu porque a cotacao mudou (o endereco): a taxa que era, para o aviso. */
  feeReset?: number | null;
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
  brandUndo: {
    lines: Line[];
    brandId: string | null;
    auto: boolean;
    count: number;
    at: number;
    /** O que tirou os itens: trocar a marca, esvaziar a sacola ou tirar os de outra marca. */
    reason: "brand" | "empty" | "conflict";
  } | null;
  tileWarn: { productId: string; kind: "paused" | "brand"; at: number } | null;
  /** A 51a linha nao entrou (o servidor recusa acima de 50): aviso na sacola. */
  cartFull: number | null;
  /**
   * O cliente salvo aceito trocou o telefone completo que o caixa digitou:
   * o campo diz o de antes (revisao da Mesa, 4).
   */
  phoneSwap: string | null;
  /**
   * O servidor recusou liberar fora do raio (S3, 403): o "Entregar mesmo
   * assim" sai e a caixa diz que so gerente libera.
   */
  outForbidden: boolean;
  noteOpen: boolean;
  whoOpen: boolean;
  /** Linha com o -/+ aberto no toque. */
  qtyKey: string | null;
  fresh: { key: string; n: number } | null;
  tick: { key: string; dir: "up" | "down"; n: number } | null;
  recheck: { price: number; gone: number } | null;
  walletAsk: boolean;
  walletReason: string;
  /** Por em espera nao coube no aparelho: o aviso fica e o segundo fechar sai. */
  holdFailed: boolean;
  /**
   * O canal do rascunho nao existe mais para esta pessoa: virou outro. Ou o
   * aparelho nao guarda o progresso do lancamento da mesa (sem espaco).
   */
  notice: "deliveryOff" | "tableOff" | "tableMemory" | null;
  /**
   * Filtro e pagina da grade de mesas: vivem aqui (e nao no passo) para
   * sobreviver a ida aos itens e volta; zeram ao trocar de canal e com
   * rascunho novo. `null` = a pagina da mesa escolhida.
   */
  tableQuery: string;
  tablePage: number | null;
  /** O gesto da mesa que virou nao conseguiu conferir a conta antiga: o cartao diz (B2). */
  adoptFailed: boolean;
  /** Quadro: a montagem guardada que saiu pelo X (o Desfazer volta no lugar). */
  heldUndo: { build: HeldBuild; index: number; at: number } | null;
  /**
   * Comanda viva (>= 1280 px): o "Mostrar pausados" do pe do trilho. Escondido
   * (o padrao), o pausado so aparece na busca, riscado.
   */
  pausedShown?: boolean;
  /**
   * Comanda viva: a categoria cuja secao esta no topo do cardapio rolado em
   * "Tudo" (o trilho acompanha a rolagem); `null` no topo.
   */
  spy?: string | null;
  /**
   * Comanda viva com `onCreated` (decisao 6): o tiquete da tela "Pedido
   * criado", que espera o operador (N ou Enter = novo pedido; Esc = fecha).
   */
  done?: DoneTicket | null;
};

/** O que a tela "Pedido criado" mostra: o codigo real e o que saiu. */
export type DoneTicket = {
  code: string;
  channel: Channel;
  /** O nome do cliente (pode faltar no balcao) ou, na Mesa, o codigo da mesa. */
  who: string;
  brand: string;
  count: number;
  totalCents: number;
  /** A frase do pouso (troco, taxa recalculada, "Recebido · na cozinha"). */
  note: string;
  tone: "ok" | "warn";
};

export type BrandOption = { id: string; name: string; count: number };

/** A mesa como o salao a ve agora (W4): a grade, a escolhida e a conta dela. */
export type MesaState = {
  tables: TableView[];
  tablesState: "loading" | "error" | "ready";
  retryTables: () => void;
  /** A mesa escolhida no rascunho, como esta agora. */
  view: TableView | null;
  /** O que ja esta na conta da escolhida (o rascunho da sessao por ultimo). */
  lines: SessionLine[] | null;
  linesState: "idle" | "loading" | "error" | "ready";
  /** A conta do servidor (com `bill.view`): itens, servico, desconto e total. */
  bill: SessionBill | null;
  /** Os itens da conta, no formato das linhas do cartao. */
  billLines: SessionLine[] | null;
  billState: "none" | "loading" | "error" | "ready";
  /** Le de novo so o que falhou: a conta, os pedidos da sessao ou os dois. */
  retryBill: () => void;
  /** A taxa de servico da filial (`settings.view`); sem ela, `null`. */
  servicePercent: number | null;
  /** O que a conta fica depois de lancar (a regra do servidor), ou `null`. */
  projection: TableProjection | null;
  /** Os itens da sacola, somados (o valor deste pedido). */
  cartCents: number;
  /** Itens alheios do rascunho da sessao, ainda sem "Enviar junto". */
  foreign: SessionLine[];
  /** Quantos itens alheios faltam confirmar (mesmo antes da conta recarregar). */
  foreignCount: number;
  /**
   * As UNIDADES desses itens ("2× Frango" sao 2), para o texto; `null`
   * enquanto as linhas nao chegaram (vale `foreignCount`). A logica conta linhas.
   */
  foreignUnits: number | null;
  /** Itens alheios que o operador mandou junto (vao no envio, com o valor). */
  together: SessionLine[];
  /** Total na conta (a conta do servidor, ou a soma dos itens). */
  onBill: number | null;
  /** O que a conta ja recebeu (0 sem pagamento ou sem `bill.view`). */
  paid: number;
  /** Divisoes da conta (o pagamento por partes). */
  splits: number;
  /** Cobranca viva na conta: "terminal" (maquininha) ou "online" (Pix, link). */
  charge: "terminal" | "online" | null;
  /** A mesa mudou de atendimento desde a escolha, ou a conta foi para outra mesa. */
  turn: { kind: "ok" } | { kind: "turned"; free: boolean } | { kind: "moved"; to: TableView };
  /** A filial deixa lancar depois da conta pedida. */
  allowAfterRequest: boolean;
  /** A mesma regra com o estado a vista: `null` = ainda nao se sabe (o servidor decide). */
  allowAfterKnown: boolean | null;
  /** Conta pedida trava itens novos agora. */
  locked: boolean;
  /** Pode reabrir: `bill.request_payment` e a conta visivel. */
  canReopen: boolean;
  /** Algum passo ja foi feito no servidor (a mesa nao troca mais). */
  started: boolean;
};

export type Np = {
  t: TFunction;
  money: (cents: number) => string;
  mode: Mode;
  /** O desenho novo (>= 1280 px, so no modo largo): ver `desenhoNovoFor`. */
  desenhoNovo: boolean;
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
  /**
   * Os que vendiam quando o modal abriu (B5): se acabarem agora, ficam no
   * lugar, riscados, mesmo com os pausados escondidos no trilho.
   */
  soldAtOpen: ReadonlySet<string> | null;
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
  /** O campo da observacao do item aparece (some so com o recurso ausente confirmado). */
  itemNotes: boolean;
  /** O campo da observacao da entrega aparece (idem, "delivery-note"). */
  deliveryNote: boolean;
  /** O que o servidor anuncia (`intake-context`): conhecido, carregando ou sem contato. */
  intakeState: IntakeState;
  retryIntake: () => void;
  /** Teto de troco da entrega. */
  changeLimit: number;
  /**
   * "Entregar mesmo assim": com a S3 anunciada, `delivery.out_of_range`;
   * sem ela, a regra de tela de antes (`delivery.config.manage`).
   */
  outOfRangeAllowed: boolean;
  /** Teto do "troco para" no balcao e na retirada (0 = a loja nao registra troco). */
  counterChangeLimit: number;
  /** A loja aceita vale na porta. */
  acceptsVoucher: boolean;
  storeBanner: string | null;
  /** Mesa (W4). */
  mesa: MesaState;
  adjust: AdjustCtx;
  otherBrandKeys: Set<string>;
  heldCount: number;
  /** Acoes */
  act: Actions;
  /** Teclado: a montagem e a grade registram aqui o que as teclas fazem. */
  keys: RefObject<KeyBridge>;
};

/** Alvo de foco: um seletor, ou seletores em ordem de preferencia. */
export type FocusTarget = string | readonly string[];

/**
 * A primeira escolha da montagem (B1): a opcao marcada (ou a primeira) do
 * primeiro grupo visivel; sem grupos, o "Adicionar"; esperando o detalhe, a
 * propria montagem (`[data-wait]`, `tabIndex=-1`); com o detalhe que falhou,
 * o "Voltar" (a folha leva ao "Tentar de novo" por conta propria).
 */
export const BUILD_FOCUS: FocusTarget = [
  // A folha da montagem (>= 1280 px): o campo do sabor, como o prototipo; sem
  // ele, a 1a opcao dos grupos menores.
  ".npm #np-flv-q",
  ".npm [data-opt][tabindex='0']",
  ".np-group:not([hidden]) [data-rv][tabindex='0']",
  ".np-group:not([hidden]) button",
  "#np-build-add",
  // A montagem esperando o detalhe (nada para escolher ainda): o foco fica
  // nela, nunca no "Voltar".
  ".npm[data-wait]",
  ".np-build[data-wait]",
  "#np-build-back",
];

/** Os Ajustes do pedido (desconto, taxa, servico, acrescimo) como a tela os ve. */
export type AdjustCtx = {
  features: AdjustFeatures;
  perms: AdjustPerms;
  /** `defaultDiscountLimitPercent` da filial; nulo enquanto nao se sabe. */
  limitPct: number | null;
  /** `allowDiscounts` da filial (falso so quando a filial desligou). */
  allowDiscounts: boolean;
  /** Ha pelo menos uma secao neste canal: o botao Ajustes aparece. */
  any: boolean;
  /** O desconto conferido contra os itens de agora (na Mesa, a conta depois de lancar). */
  discount: DiscountState | null;
  /** O que o caixa da sozinho (teto em R$ e limite % da filial). */
  policy: DiscountPolicy;
  /** A base do desconto: os itens; na Mesa, a conta depois de lancar. */
  discountBase: number;
  /** O total com este desconto em centavos no lugar do atual (`null` sem a conta da mesa). */
  discountAfter: (cents: number) => number | null;
  /** A taxa do gerente (entrega), conferida contra quem esta no teclado. */
  fee: FeeState | null;
  /** O servico desta conta (mesa), conferido contra quem esta no teclado. */
  service: ServiceState | null;
  /** O servico da filial (`settings.view`); sem ele, `null`. */
  housePct: number | null;
  /** A conta da mesa depois de lancar com este servico (`null` = o da casa). */
  serviceAfter: (pct: number | null) => TableProjection | null;
  /** Os totais com os ajustes (fora da mesa). */
  totals: AdjustTotals;
  /** A taxa cotada (entrega), sem a do gerente. */
  quotedFeeCents: number | null;
  /** Quem pode aprovar a acao, e o gerente confirmar com o codigo do app. */
  approvers: (action: string) => Promise<Approver[]>;
  /** Quem esta logado (a caixa do gerente marca "voce"). */
  selfId: string | null;
  /** O step-up proprio ainda vale (300 s): o ajuste segue sem perguntar de novo. */
  selfReuse: (amountCents: number) => Approval | null;
  approve: (input: { approverId: string; code: string; action: string; amountCents: number }) => Promise<Approval>;
};

export type Actions = {
  setChannel: (channel: Channel) => void;
  openAdjust: () => void;
  closeAdjust: () => void;
  setAdjust: (patch: Partial<Adjustments>) => void;
  tapProduct: (entry: CatalogEntry, from: HTMLElement | null, qty?: number) => void;
  openBuilder: (product: Product, options?: { editKey?: string; fromConferir?: boolean; qty?: number }) => void;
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
  /**
   * Quadro: a montagem acabou de fechar (Adicionar/Voltar ha menos de 400 ms):
   * o toque, o clique ou o Enter que ainda eram para ela nao lancam o pedido.
   */
  /** `stamp`: a hora do EVENTO de agora (sem ela, o agora). */
  justLeftBuild: (stamp?: number) => boolean;
  /** O "Adicionar" recem-tocado: onde estava e quando (o 2o toque ali nao vale). */
  addGuard: () => AddGuard | null;
  /** Quadro: guarda a montagem aberta (com algo feito) antes de sair dela. */
  stashBuild: () => void;
  /** Quadro: retoma a montagem guardada (a aberta com algo escolhido fica guardada). */
  resumeBuild: (key: string) => void;
  /** Quadro: descarta a montagem guardada, com Desfazer no lugar. */
  discardBuild: (key: string) => void;
  undoDiscardBuild: () => void;
  /**
   * Foco no proximo quadro. Uma lista (array) e uma ordem de preferencia: o
   * primeiro que existe, nao esta desabilitado e recebe foco (63). Uma string
   * com virgula acharia o primeiro da PAGINA, nunca o preferido.
   */
  focus: (selector: FocusTarget, select?: boolean) => void;
  /* entrega (W3) */
  /** Muda o endereco; o que muda o ponto desfaz a confirmacao. */
  address: (patch: Partial<DeliveryAddress>) => void;
  pickPlace: (place: Place, number?: string, noNumber?: boolean) => void;
  changeAddress: () => void;
  confirmAddress: (auto?: boolean, patch?: Partial<DeliveryAddress>) => void;
  requote: () => void;
  movePin: (point: Point) => void;
  forceOut: () => void;
  toPickup: () => void;
  acceptCustomer: (customer: OrderCustomerSuggestion) => void;
  /** Volta ao passo 1 (cliente e endereco). */
  goClient: () => void;
  /** Cumpre o foco que ficou pendente (o passo chegou depois do pedido). */
  flushFocus: () => void;
  /** Vai para os itens (passo 2). */
  toItems: () => void;
  /**
   * O Enter (gesto) no passo da entrega com o endereco confirmado: aos itens
   * so com o cliente pronto; senao, ao que falta no proprio passo. Com a taxa
   * calculando, o pedido de seguir fica guardado e a resposta o cumpre (19).
   */
  advanceClient: () => void;
  /* mesa (W4) */
  /** `advance`: Enter ou Espaco na mesa, que segue aos itens quando nada trava. */
  pickTable: (tableId: string, options?: { advance?: boolean }) => void;
  setPeople: (people: number) => void;
  /** "Reabrir a conta": so marca a intencao; o PATCH sai ao lancar. */
  reopenBill: () => void;
  keepBill: () => void;
  /** "Enviar junto": os itens alheios do rascunho da sessao vao no envio. */
  sendTogether: () => void;
  /**
   * A mesa mudou de atendimento: "Usar a conta nova" / "Abrir de novo" (os
   * passos recomecam na sessao de agora) ou "Ir para a mesa 05" (a conta foi
   * para outra mesa e o rascunho segue o cliente).
   */
  adoptTable: () => void;
};

export const NpContext = createContext<Np | null>(null);

export function useNp(): Np {
  const value = useContext(NpContext);
  if (!value) throw new Error("useNp outside NovoPedidoModal");
  return value;
}
