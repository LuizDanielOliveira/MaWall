import {
  dashboardIntegrationPath,
  dashboardSectionPath,
  dashboardSettingsPath,
  type DashboardSection,
  type IntegrationTab,
} from "../../../lib/dashboard-route";

/*
 * OS ATALHOS PARA OUTRAS TELAS (conceito 4.10 "EM OUTRAS TELAS" e as linhas
 * de onda "fora" da conceito 8). O que mora fora do Cardapio nao e copiado:
 * o Cardapio aponta para la, com o caminho escrito, porque o atalho so chega
 * a secao (as Configuracoes poem no endereco so o painel, risco R11).
 *
 * Cada atalho tem o id, a secao do painel, o parametro (o painel das
 * Configuracoes ou a aba da conexao) e as chaves do rotulo e do caminho, no
 * ramo `cardapio.casa.fora`, escritas por extenso (chave estatica). `naLista`
 * marca os 14 que a busca do trilho mostra em "EM OUTRAS TELAS"; os outros
 * sao os links escritos no lugar ("Mudar na Loja publica", "Ver se chegou").
 * O teste de rota de cada atalho e do pacote da busca (P9).
 * Comentario sem acento (catraca de i18n).
 */

export type AtalhoId =
  | "horario"
  | "destaques"
  | "jeitoDeMostrar"
  | "cupons"
  | "clube"
  | "separarMarca"
  | "estoque"
  | "cardapioEstoque"
  | "esgotarPorInsumo"
  | "notaFiscal"
  | "vinculoIfood"
  | "itensRetidos"
  | "divergencias"
  | "divulgar"
  | "destaqueDaCategoria"
  | "pecaTambem"
  | "verNaLoja"
  | "verSeChegou"
  | "fiscalDaCategoria"
  | "conectarCanal";

export type AtalhoParaFora = {
  id: AtalhoId;
  secao: DashboardSection;
  /** O painel das Configuracoes ou a aba da conexao em Integracoes. */
  parametro: string | null;
  /** Aparece na lista "EM OUTRAS TELAS" da busca do trilho. */
  naLista: boolean;
  /** Chave do rotulo. */
  rotulo: string;
  /** Chave do caminho escrito ("Configuracoes, Loja publica, Pedidos e entrega"). */
  caminho: string;
};

export const ATALHOS_PARA_FORA: Readonly<Record<AtalhoId, AtalhoParaFora>> = {
  horario: {
    id: "horario",
    secao: "settings",
    parametro: "storefront",
    naLista: true,
    rotulo: "cardapio.casa.fora.horario.rotulo",
    caminho: "cardapio.casa.fora.horario.caminho",
  },
  destaques: {
    id: "destaques",
    secao: "settings",
    parametro: "storefront",
    naLista: true,
    rotulo: "cardapio.casa.fora.destaques.rotulo",
    caminho: "cardapio.casa.fora.destaques.caminho",
  },
  jeitoDeMostrar: {
    id: "jeitoDeMostrar",
    secao: "settings",
    parametro: "storefront",
    naLista: true,
    rotulo: "cardapio.casa.fora.jeitoDeMostrar.rotulo",
    caminho: "cardapio.casa.fora.jeitoDeMostrar.caminho",
  },
  cupons: {
    id: "cupons",
    secao: "settings",
    parametro: "storefront",
    naLista: true,
    rotulo: "cardapio.casa.fora.cupons.rotulo",
    caminho: "cardapio.casa.fora.cupons.caminho",
  },
  clube: {
    id: "clube",
    secao: "settings",
    parametro: "storefront",
    naLista: true,
    rotulo: "cardapio.casa.fora.clube.rotulo",
    caminho: "cardapio.casa.fora.clube.caminho",
  },
  separarMarca: {
    id: "separarMarca",
    secao: "settings",
    parametro: "storefront",
    naLista: true,
    rotulo: "cardapio.casa.fora.separarMarca.rotulo",
    caminho: "cardapio.casa.fora.separarMarca.caminho",
  },
  estoque: {
    id: "estoque",
    secao: "inventory",
    parametro: null,
    naLista: true,
    rotulo: "cardapio.casa.fora.estoque.rotulo",
    caminho: "cardapio.casa.fora.estoque.caminho",
  },
  cardapioEstoque: {
    id: "cardapioEstoque",
    secao: "inventory",
    parametro: null,
    naLista: true,
    rotulo: "cardapio.casa.fora.cardapioEstoque.rotulo",
    caminho: "cardapio.casa.fora.cardapioEstoque.caminho",
  },
  esgotarPorInsumo: {
    id: "esgotarPorInsumo",
    secao: "settings",
    parametro: "stock",
    naLista: true,
    rotulo: "cardapio.casa.fora.esgotarPorInsumo.rotulo",
    caminho: "cardapio.casa.fora.esgotarPorInsumo.caminho",
  },
  notaFiscal: {
    id: "notaFiscal",
    secao: "settings",
    parametro: "fiscal",
    naLista: true,
    rotulo: "cardapio.casa.fora.notaFiscal.rotulo",
    caminho: "cardapio.casa.fora.notaFiscal.caminho",
  },
  vinculoIfood: {
    id: "vinculoIfood",
    secao: "integrations",
    parametro: "overview",
    naLista: true,
    rotulo: "cardapio.casa.fora.vinculoIfood.rotulo",
    caminho: "cardapio.casa.fora.vinculoIfood.caminho",
  },
  itensRetidos: {
    id: "itensRetidos",
    secao: "integrations",
    parametro: "catalog",
    naLista: true,
    rotulo: "cardapio.casa.fora.itensRetidos.rotulo",
    caminho: "cardapio.casa.fora.itensRetidos.caminho",
  },
  divergencias: {
    id: "divergencias",
    secao: "integrations",
    parametro: "activity",
    naLista: true,
    rotulo: "cardapio.casa.fora.divergencias.rotulo",
    caminho: "cardapio.casa.fora.divergencias.caminho",
  },
  divulgar: {
    id: "divulgar",
    secao: "marketing",
    parametro: null,
    naLista: true,
    rotulo: "cardapio.casa.fora.divulgar.rotulo",
    caminho: "cardapio.casa.fora.divulgar.caminho",
  },
  destaqueDaCategoria: {
    id: "destaqueDaCategoria",
    secao: "settings",
    parametro: "storefront",
    naLista: false,
    rotulo: "cardapio.casa.fora.destaqueDaCategoria.rotulo",
    caminho: "cardapio.casa.fora.destaqueDaCategoria.caminho",
  },
  pecaTambem: {
    id: "pecaTambem",
    secao: "settings",
    parametro: "storefront",
    naLista: false,
    rotulo: "cardapio.casa.fora.pecaTambem.rotulo",
    caminho: "cardapio.casa.fora.pecaTambem.caminho",
  },
  verNaLoja: {
    id: "verNaLoja",
    secao: "settings",
    parametro: "storefront",
    naLista: false,
    rotulo: "cardapio.casa.fora.verNaLoja.rotulo",
    caminho: "cardapio.casa.fora.verNaLoja.caminho",
  },
  verSeChegou: {
    id: "verSeChegou",
    secao: "integrations",
    parametro: "activity",
    naLista: false,
    rotulo: "cardapio.casa.fora.verSeChegou.rotulo",
    caminho: "cardapio.casa.fora.verSeChegou.caminho",
  },
  fiscalDaCategoria: {
    id: "fiscalDaCategoria",
    secao: "settings",
    parametro: "fiscal",
    naLista: false,
    rotulo: "cardapio.casa.fora.fiscalDaCategoria.rotulo",
    caminho: "cardapio.casa.fora.fiscalDaCategoria.caminho",
  },
  conectarCanal: {
    id: "conectarCanal",
    secao: "integrations",
    parametro: null,
    naLista: false,
    rotulo: "cardapio.casa.fora.conectarCanal.rotulo",
    caminho: "cardapio.casa.fora.conectarCanal.caminho",
  },
};

/** Os atalhos na ordem da lista "EM OUTRAS TELAS" (conceito 4.10). */
export const ATALHOS_DA_LISTA: readonly AtalhoParaFora[] = Object.values(ATALHOS_PARA_FORA).filter((item) => item.naLista);

const ABAS_DA_CONEXAO: readonly IntegrationTab[] = ["overview", "orders", "store", "catalog", "reviews", "finance", "activity", "health", "settings"];

function abaDa(parametro: string | null): IntegrationTab | null {
  return ABAS_DA_CONEXAO.find((aba) => aba === parametro) ?? null;
}

/**
 * O endereco do atalho. Nas Configuracoes, o painel; em Integracoes, a aba da
 * conexao quando ela e conhecida (senao a secao); no resto, a secao.
 */
export function enderecoDoAtalho(atalho: AtalhoParaFora, conexao: string | null = null): string {
  if (atalho.secao === "settings" && atalho.parametro) return dashboardSettingsPath(atalho.parametro);
  if (atalho.secao === "integrations") {
    const aba = abaDa(atalho.parametro);
    return conexao && aba ? dashboardIntegrationPath(conexao, aba) : dashboardSectionPath("integrations");
  }
  return dashboardSectionPath(atalho.secao);
}
