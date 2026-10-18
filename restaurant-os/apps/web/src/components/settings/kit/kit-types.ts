import type { RemoteDataState } from "../../../lib/remote-data-state";
import type { ComponentType } from "react";
import type { LucideIcon } from "lucide-react";

/*
 * O KIT DAS ABAS DE CONFIGURACOES (campanha config-abas, 06/10/2026).
 *
 * A aba Loja publica provou o desenho (trilho com destinos, Inicio que
 * responde a pergunta do dono, quadro de cartoes, painel de UMA tarefa com
 * abas nomeadas, gravacao no proprio campo). As outras 18 abas usam o MESMO
 * desenho sem copiar codigo: cada aba declara um registro (`KitTabDef`) e o
 * kit desenha casca, trilho, palco, gaveta, rodape e celular.
 *
 * Sem texto no registro: titulo, pergunta e "vale em" saem do catalogo pela
 * convencao `<i18n>.areas.<id>.{label,question}` e
 * `<i18n>.panels.<id>.{title,question,where,tabs.<aba>,tabsShort.<aba>}` — a
 * mesma da Loja publica (`storefrontV5.areas/panels`). O contrato
 * `settings-kit.behavior.test.mjs` cobra que toda chave exista nos dois
 * catalogos.
 */

/** Como o painel grava, dito em voz alta no rodape (SPEC Loja §1.2 item 9). */
export type KitSaveModel = "simple" | "draft" | "list";

export type KitAreaDef = {
  id: string;
  icon: LucideIcon;
  /** Classe de tom da area (`skit-tone--<tom>`); a folha decide a cor. */
  tone?: string;
};

export type KitPanelDef = {
  id: string;
  area: string;
  icon: LucideIcon;
  /** Abas, na ordem. Vazio = painel sem abas. */
  tabs: readonly string[];
  /** Modelo de gravacao; um por aba quando as abas diferem. */
  save: KitSaveModel | Readonly<Record<string, KitSaveModel>>;
};

export type KitTabDef = {
  /** Id da secao de Configuracoes ("general"): vira `data-kit-tab`. */
  id: string;
  /** Prefixo do catalogo ("settings.general"). */
  i18n: string;
  /** Canonical navigation label when the route id differs from the catalog. */
  titleKey?: string;
  /** A full module supplies its own visible page heading. */
  moduleHeading?: boolean;
  /** Destinos do trilho, na ordem; o primeiro e onde a aba abre. */
  areas: readonly KitAreaDef[];
  panels: Readonly<Record<string, KitPanelDef>>;
  /** O quadro de cada area. */
  boards: Readonly<Record<string, ComponentType>>;
  /** O conteudo de cada painel (a gaveta desenha o resto). */
  panelComponents: Readonly<Record<string, ComponentType>>;
};

export type KitRoute = {
  area: string;
  panel: string | null;
  tab: string | null;
  index: boolean;
};

/** Um problema que o trilho conta numa area (so problema, nunca fracao). */
export type KitIssues = { count: number; tone: "warn" | "bad" };

/** O estado da aba inteira, dito num lugar fixo (o resumo do trilho). */
export type KitSaveState =
  | "saved"
  | "saving"
  | "error"
  | "draft"
  | "session"
  | "readonly"
  | "idle"
  /** A leitura ainda nao chegou: nada foi lido, nada pode estar "salvo". */
  | "loading"
  /** A leitura falhou, esta velha ou sem rede: o resumo nao afirma nada. */
  | "unread";

/**
 * O ESTADO DA LEITURA REMOTA, entregue a casca. E a casca que desenha a
 * fronteira (carregando, falhou com "tentar", velha, sem rede) no quadro do
 * computador, no Inicio do celular e no topo da gaveta — a aba nao precisa
 * lembrar de embrulhar cada lugar (verificacao de 11/10/2026, M2: no celular
 * a falha de leitura nao aparecia em lugar nenhum).
 */
export type KitRemote = {
  state: RemoteDataState;
  updatedAt: number;
  onRetry: () => Promise<unknown> | unknown;
  /** Nome da superficie para diagnostico (`data-surface`). */
  surface?: string;
  /** As areas e os paineis que dependem desta leitura (padrao: todos). */
  areas?: readonly string[];
  panels?: readonly string[];
};

/** Esta area (ou este painel) depende da leitura remota da aba? */
export function kitRemoteCovers(
  remote: KitRemote | null | undefined,
  where: { area?: string | null; panel?: string | null },
): boolean {
  if (!remote) return false;
  if (where.panel) return !remote.panels || remote.panels.includes(where.panel);
  if (where.area) return !remote.areas || remote.areas.includes(where.area);
  return false;
}

/** Os paineis de uma area, na ordem do registro. */
export function kitPanelsOfArea(def: KitTabDef, area: string): string[] {
  return Object.values(def.panels)
    .filter((panel) => panel.area === area)
    .map((panel) => panel.id);
}

/** A aba valida mais proxima do pedido: a pedida, se existe; senao a primeira. */
export function kitResolveTab(
  def: KitTabDef,
  panel: string,
  tab: string | null | undefined,
): string | null {
  const tabs = def.panels[panel]?.tabs ?? [];
  if (!tabs.length) return null;
  return tab && tabs.includes(tab) ? tab : tabs[0];
}

/** O modelo de gravacao vigente numa aba (para o rodape). */
export function kitSaveModel(
  def: KitTabDef,
  panel: string,
  tab: string | null,
): KitSaveModel {
  const save = def.panels[panel]?.save ?? "simple";
  if (typeof save === "string") return save;
  return (tab ? save[tab] : undefined) ?? "simple";
}

export const kitTabId = (tab: string, panel: string, id: string) =>
  `skit-${tab}-tab-${panel}-${id}`;
export const kitTabpanelId = (tab: string, panel: string, id: string) =>
  `skit-${tab}-tabpanel-${panel}-${id}`;
