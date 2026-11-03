/*
 * O REGISTRO UNICO DA ABA LOJA PUBLICA (SPEC §5, `areas.ts`).
 *
 * Sete destinos no trilho e 32 paineis. O quadro de cada area, o indice
 * "Todas as configuracoes", a jornada da primeira vez, os atalhos do Inicio e
 * os pontos clicaveis do celular leem ESTE arquivo — e por isso que nada pode
 * morar fora dele. Um painel que nao esta aqui nao tem casa; uma aba que nao
 * esta aqui nao tem como ser aberta pelo indice. O contrato
 * `storefront-shell.behavior.test.mjs` cobra que todo painel tenha area, todo
 * painel tenha componente e todo texto tenha chave nos dois catalogos.
 *
 * Sem texto aqui: titulo, pergunta, "onde o cliente ve" e o nome de cada aba
 * saem do catalogo `storefrontV5.panels.<id>`, e o nome da area de
 * `storefrontV5.areas.<id>`. Sem cor literal: o tom da area vira uma classe
 * (`sfx-tone--<area>`) e a folha decide a cor por token.
 */

export const STOREFRONT_AREA_IDS = [
  "inicio",
  "aparencia",
  "vitrine",
  "pedidos",
  "pagamentos",
  "clientes",
  "avancado",
] as const;
export type StorefrontAreaId = (typeof STOREFRONT_AREA_IDS)[number];

/** As cinco areas de "Ajustes da loja", na ordem do trilho. */
export const STOREFRONT_SETTINGS_AREAS = [
  "aparencia",
  "vitrine",
  "pedidos",
  "pagamentos",
  "clientes",
] as const satisfies readonly StorefrontAreaId[];

/**
 * Os nomes dos icones (lucide) ficam num mapa da casca
 * (`storefront-icons.tsx`): o registro e dado puro e roda nos testes sem React.
 */
export type StorefrontIconName =
  | "home"
  | "palette"
  | "sparkles"
  | "bike"
  | "wallet"
  | "ticket"
  | "sliders"
  | "store"
  | "badge"
  | "image"
  | "info"
  | "layout"
  | "megaphone"
  | "star"
  | "smartphone"
  | "pizza"
  | "package"
  | "clock"
  | "hourglass"
  | "qr"
  | "route"
  | "pix"
  | "card"
  | "banknote"
  | "landmark"
  | "gift"
  | "award"
  | "user"
  | "fingerprint"
  | "link"
  | "shield"
  | "activity"
  | "calendar";

export type StorefrontArea = {
  id: StorefrontAreaId;
  icon: StorefrontIconName;
};

export const STOREFRONT_AREAS: readonly StorefrontArea[] = [
  { id: "inicio", icon: "home" },
  { id: "aparencia", icon: "palette" },
  { id: "vitrine", icon: "sparkles" },
  { id: "pedidos", icon: "bike" },
  { id: "pagamentos", icon: "wallet" },
  { id: "clientes", icon: "ticket" },
  { id: "avancado", icon: "sliders" },
];

/**
 * As 15 telas da previa (SPEC §7). O painel aberto escolhe a tela; a previa
 * (Agente C) desenha cada uma.
 */
export type StorefrontPreviewScreen =
  | "home"
  | "welcome"
  | "info"
  | "product"
  | "cart"
  | "checkout"
  | "register"
  | "payment"
  | "sent"
  | "coupons"
  | "account"
  | "track"
  | "rate"
  | "table"
  | "notfound";

/** Trechos da tela inicial que a previa rola ate e realca. */
export type StorefrontPreviewAnchor =
  | "notice"
  | "banners"
  | "stories"
  | "upsell"
  | "rail"
  | "modes"
  | "table"
  | "pay"
  | "club";

/**
 * Como o painel grava (SPEC §1.2 item 9), dito em voz alta no rodape:
 * - `simple`: cada campo salva sozinho ao sair dele ("Concluir");
 * - `draft`: objeto composto, salva pelo botao "Salvar <objeto>";
 * - `list`: lista de registros, cada registro tem o proprio editor.
 * Paineis com abas de modelos diferentes declaram o modelo POR ABA.
 */
export type StorefrontSaveModel = "simple" | "draft" | "list";

/** Quem escreve o painel na Onda 1 (SPEC §13). So documentacao e teste. */
export type StorefrontPanelOwner = "A" | "B" | "C";

export type StorefrontPanel = {
  id: StorefrontPanelId;
  area: StorefrontAreaId;
  icon: StorefrontIconName;
  /** Abas, na ordem. Vazio = painel sem abas. */
  tabs: readonly string[];
  /** Modelo de gravacao; um objeto por aba quando as abas diferem. */
  save: StorefrontSaveModel | Readonly<Record<string, StorefrontSaveModel>>;
  /** Tela da previa que acompanha o painel (por aba). */
  preview: (tab: string | null) => StorefrontPreviewScreen;
  /** Trecho realcado na previa (por aba); `null` = nenhum. */
  anchor: (tab: string | null) => StorefrontPreviewAnchor | null;
  owner: StorefrontPanelOwner;
};

export const STOREFRONT_PANEL_IDS = [
  // Inicio
  "situacao",
  "pronta",
  // Aparencia
  "marca",
  "marcas",
  "sobre",
  "cor",
  "entrada",
  "aviso",
  // Cardapio na loja
  "banners",
  "stories",
  "destaques",
  "jeito",
  "meio",
  // Pedidos e entrega
  "recebe",
  "horarios",
  "tempos",
  "mesas",
  "acompanhamento",
  // Pagamentos
  "pix",
  "cartao",
  "entrega",
  "contamp",
  // Clientes e promocoes
  "cupons",
  "boasvindas",
  "clube",
  "avaliacoes",
  "contacliente",
  "privacidade",
  // Avancado
  "endereco",
  "protecao",
  "diagnostico",
  "agendados",
] as const;
export type StorefrontPanelId = (typeof STOREFRONT_PANEL_IDS)[number];

const always =
  (screen: StorefrontPreviewScreen) => (): StorefrontPreviewScreen =>
    screen;
const none = () => null;
const anchor =
  (value: StorefrontPreviewAnchor) => (): StorefrontPreviewAnchor =>
    value;

export const STOREFRONT_PANELS: Readonly<
  Record<StorefrontPanelId, StorefrontPanel>
> = {
  situacao: {
    id: "situacao",
    area: "inicio",
    icon: "store",
    tabs: [],
    save: "simple",
    preview: always("home"),
    anchor: none,
    owner: "A",
  },
  pronta: {
    id: "pronta",
    area: "inicio",
    icon: "badge",
    tabs: [],
    save: "simple",
    preview: always("home"),
    anchor: none,
    owner: "A",
  },
  marca: {
    id: "marca",
    area: "aparencia",
    icon: "image",
    tabs: ["fotos", "nomes"],
    save: "simple",
    preview: always("home"),
    anchor: none,
    owner: "B",
  },
  marcas: {
    id: "marcas",
    area: "aparencia",
    icon: "store",
    tabs: [],
    save: "list",
    preview: always("home"),
    anchor: none,
    owner: "B",
  },
  sobre: {
    id: "sobre",
    area: "aparencia",
    icon: "info",
    tabs: ["sobre", "contato"],
    save: "simple",
    preview: always("info"),
    anchor: none,
    owner: "B",
  },
  cor: {
    id: "cor",
    area: "aparencia",
    icon: "palette",
    tabs: ["tema", "cor"],
    save: "simple",
    preview: always("home"),
    anchor: none,
    owner: "B",
  },
  entrada: {
    id: "entrada",
    area: "aparencia",
    icon: "layout",
    tabs: [],
    save: "simple",
    preview: always("home"),
    anchor: none,
    owner: "B",
  },
  aviso: {
    id: "aviso",
    area: "aparencia",
    icon: "megaphone",
    tabs: [],
    save: "simple",
    preview: always("home"),
    anchor: anchor("notice"),
    owner: "B",
  },
  banners: {
    id: "banners",
    area: "vitrine",
    icon: "image",
    tabs: [],
    save: "list",
    preview: always("home"),
    anchor: anchor("banners"),
    owner: "B",
  },
  stories: {
    id: "stories",
    area: "vitrine",
    icon: "sparkles",
    tabs: [],
    save: "list",
    preview: always("home"),
    anchor: anchor("stories"),
    owner: "B",
  },
  destaques: {
    id: "destaques",
    area: "vitrine",
    icon: "star",
    tabs: ["categoria", "peca", "novo"],
    save: "simple",
    preview: (tab) => (tab === "peca" ? "cart" : "home"),
    anchor: (tab) => (tab === "peca" ? "upsell" : "rail"),
    owner: "B",
  },
  jeito: {
    id: "jeito",
    area: "vitrine",
    icon: "smartphone",
    tabs: ["produto", "finalizacao", "capa"],
    save: "simple",
    preview: (tab) =>
      tab === "produto"
        ? "product"
        : tab === "finalizacao"
          ? "checkout"
          : "home",
    anchor: none,
    owner: "B",
  },
  meio: {
    id: "meio",
    area: "vitrine",
    icon: "pizza",
    tabs: [],
    save: "simple",
    preview: always("home"),
    anchor: anchor("rail"),
    owner: "B",
  },
  recebe: {
    id: "recebe",
    area: "pedidos",
    icon: "package",
    tabs: [],
    save: "simple",
    preview: always("home"),
    anchor: anchor("modes"),
    owner: "B",
  },
  horarios: {
    id: "horarios",
    area: "pedidos",
    icon: "clock",
    tabs: ["semana", "datas", "pausa"],
    save: { semana: "draft", datas: "draft", pausa: "simple" },
    preview: always("home"),
    anchor: none,
    owner: "B",
  },
  tempos: {
    id: "tempos",
    area: "pedidos",
    icon: "hourglass",
    tabs: ["preparo", "minimo", "frete"],
    save: { preparo: "simple", minimo: "simple", frete: "draft" },
    preview: (tab) => (tab === "preparo" ? "home" : "cart"),
    anchor: none,
    owner: "B",
  },
  mesas: {
    id: "mesas",
    area: "pedidos",
    icon: "qr",
    tabs: [],
    save: "list",
    preview: always("table"),
    anchor: anchor("table"),
    owner: "B",
  },
  acompanhamento: {
    id: "acompanhamento",
    area: "pedidos",
    icon: "route",
    tabs: ["mostrar", "mapa"],
    save: "simple",
    preview: always("track"),
    anchor: none,
    owner: "B",
  },
  pix: {
    id: "pix",
    area: "pagamentos",
    icon: "pix",
    tabs: [],
    save: "simple",
    preview: always("payment"),
    anchor: anchor("pay"),
    owner: "B",
  },
  cartao: {
    id: "cartao",
    area: "pagamentos",
    icon: "card",
    tabs: ["cartao", "parcelas"],
    save: "simple",
    preview: always("payment"),
    anchor: anchor("pay"),
    owner: "B",
  },
  entrega: {
    id: "entrega",
    area: "pagamentos",
    icon: "banknote",
    tabs: [],
    save: "simple",
    preview: always("payment"),
    anchor: anchor("pay"),
    owner: "B",
  },
  contamp: {
    id: "contamp",
    area: "pagamentos",
    icon: "landmark",
    tabs: [],
    save: "simple",
    preview: always("payment"),
    anchor: none,
    owner: "B",
  },
  cupons: {
    id: "cupons",
    area: "clientes",
    icon: "ticket",
    tabs: ["lista", "uso"],
    save: "list",
    preview: always("coupons"),
    anchor: none,
    owner: "C",
  },
  boasvindas: {
    id: "boasvindas",
    area: "clientes",
    icon: "gift",
    tabs: ["presente", "regra", "porque", "testar"],
    save: "simple",
    preview: (tab) => (tab === "testar" ? "cart" : "welcome"),
    anchor: none,
    owner: "C",
  },
  clube: {
    id: "clube",
    area: "clientes",
    icon: "award",
    tabs: ["programa", "niveis", "recompensas", "banner"],
    save: {
      programa: "draft",
      niveis: "draft",
      recompensas: "list",
      banner: "draft",
    },
    preview: (tab) => (tab === "banner" ? "home" : "account"),
    anchor: (tab) => (tab === "banner" ? "club" : null),
    owner: "C",
  },
  avaliacoes: {
    id: "avaliacoes",
    area: "clientes",
    icon: "star",
    tabs: ["config", "recebidas"],
    save: { config: "simple", recebidas: "list" },
    preview: always("rate"),
    anchor: none,
    owner: "C",
  },
  contacliente: {
    id: "contacliente",
    area: "clientes",
    icon: "user",
    tabs: [],
    save: "simple",
    preview: always("register"),
    anchor: none,
    owner: "C",
  },
  privacidade: {
    id: "privacidade",
    area: "clientes",
    icon: "fingerprint",
    tabs: [],
    save: "list",
    preview: always("account"),
    anchor: none,
    owner: "C",
  },
  endereco: {
    id: "endereco",
    area: "avancado",
    icon: "link",
    tabs: ["endereco", "anteriores"],
    save: { endereco: "draft", anteriores: "simple" },
    preview: always("home"),
    anchor: none,
    owner: "B",
  },
  protecao: {
    id: "protecao",
    area: "avancado",
    icon: "shield",
    tabs: ["modo", "hora", "dinheiro", "pedido", "mapa"],
    save: "simple",
    preview: always("home"),
    anchor: none,
    owner: "B",
  },
  diagnostico: {
    id: "diagnostico",
    area: "avancado",
    icon: "activity",
    tabs: [],
    save: "simple",
    preview: always("home"),
    anchor: none,
    owner: "B",
  },
  agendados: {
    id: "agendados",
    area: "avancado",
    icon: "calendar",
    tabs: [],
    save: "simple",
    preview: always("home"),
    anchor: none,
    owner: "B",
  },
};

/** Os paineis de uma area, na ordem do quadro (a mesma do registro). */
export function panelsOfArea(area: StorefrontAreaId): StorefrontPanelId[] {
  return STOREFRONT_PANEL_IDS.filter(
    (id) => STOREFRONT_PANELS[id].area === area,
  );
}

export function isStorefrontPanelId(
  value: unknown,
): value is StorefrontPanelId {
  return (
    typeof value === "string" &&
    (STOREFRONT_PANEL_IDS as readonly string[]).includes(value)
  );
}

export function isStorefrontAreaId(value: unknown): value is StorefrontAreaId {
  return (
    typeof value === "string" &&
    (STOREFRONT_AREA_IDS as readonly string[]).includes(value)
  );
}

/** A aba valida mais proxima do pedido: a pedida, se existe; senao a primeira. */
export function resolvePanelTab(
  panel: StorefrontPanelId,
  tab: string | null | undefined,
): string | null {
  const tabs = STOREFRONT_PANELS[panel].tabs;
  if (!tabs.length) return null;
  return tab && tabs.includes(tab) ? tab : tabs[0];
}

/** O modelo de gravacao vigente numa aba (para o rodape). */
export function panelSaveModel(
  panel: StorefrontPanelId,
  tab: string | null,
): StorefrontSaveModel {
  const save = STOREFRONT_PANELS[panel].save;
  if (typeof save === "string") return save;
  return (tab ? save[tab] : undefined) ?? "simple";
}
