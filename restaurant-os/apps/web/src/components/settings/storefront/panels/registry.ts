import { lazy, type ComponentType } from "react";
import type { StorefrontPanelId } from "../areas";

/**
 * Um componente por painel do registro (`areas.ts`). Cada dono (SPEC §13)
 * reescreve o CONTEUDO do proprio arquivo de painel; este mapa so muda quando
 * um painel nasce ou morre — e o contrato do registro reprova painel sem
 * componente.
 *
 * CADA PAINEL E UM CHUNK PROPRIO (carregamento sob demanda). Os 31 paineis e
 * os blocos que eles embrulham (cupons, campanhas, horarios, Clube...) pesam
 * mais que a casa inteira; dentro do chunk da aba eles estouravam o teto de
 * 70 KiB da maior rota preguicosa (`check-web-bundle-budget`). Assim a aba
 * abre com a casca, o Inicio e os quadros, e cada painel chega quando e
 * aberto — e logo depois que a aba fica ociosa, `preloadStorefrontPanels`
 * baixa todos em segundo plano, para o primeiro clique nao esperar a rede.
 */
type PanelModule = Promise<{ default: ComponentType }>;
const pick =
  <Name extends string>(name: Name) =>
  (module: Record<Name, ComponentType>) => ({ default: module[name] });

export const STOREFRONT_PANEL_LOADERS: Readonly<
  Record<StorefrontPanelId, () => PanelModule>
> = {
  situacao: () => import("./SituacaoPanel").then(pick("SituacaoPanel")),
  pronta: () => import("./ProntaPanel").then(pick("ProntaPanel")),
  marca: () => import("./MarcaPanel").then(pick("MarcaPanel")),
  marcas: () => import("./MarcasPanel").then(pick("MarcasPanel")),
  sobre: () => import("./SobrePanel").then(pick("SobrePanel")),
  cor: () => import("./CorPanel").then(pick("CorPanel")),
  entrada: () => import("./EntradaPanel").then(pick("EntradaPanel")),
  aviso: () => import("./AvisoPanel").then(pick("AvisoPanel")),
  banners: () => import("./BannersPanel").then(pick("BannersPanel")),
  stories: () => import("./StoriesPanel").then(pick("StoriesPanel")),
  destaques: () => import("./DestaquesPanel").then(pick("DestaquesPanel")),
  jeito: () => import("./JeitoPanel").then(pick("JeitoPanel")),
  meio: () => import("./MeioPanel").then(pick("MeioPanel")),
  recebe: () => import("./RecebePanel").then(pick("RecebePanel")),
  horarios: () => import("./HorariosPanel").then(pick("HorariosPanel")),
  tempos: () => import("./TemposPanel").then(pick("TemposPanel")),
  mesas: () => import("./MesasPanel").then(pick("MesasPanel")),
  acompanhamento: () =>
    import("./AcompanhamentoPanel").then(pick("AcompanhamentoPanel")),
  pix: () => import("./PixPanel").then(pick("PixPanel")),
  cartao: () => import("./CartaoPanel").then(pick("CartaoPanel")),
  entrega: () => import("./EntregaPanel").then(pick("EntregaPanel")),
  contamp: () => import("./ContampPanel").then(pick("ContampPanel")),
  cupons: () => import("./CuponsPanel").then(pick("CuponsPanel")),
  boasvindas: () => import("./BoasvindasPanel").then(pick("BoasvindasPanel")),
  clube: () => import("./ClubePanel").then(pick("ClubePanel")),
  avaliacoes: () => import("./AvaliacoesPanel").then(pick("AvaliacoesPanel")),
  contacliente: () =>
    import("./ContaclientePanel").then(pick("ContaclientePanel")),
  privacidade: () =>
    import("./PrivacidadePanel").then(pick("PrivacidadePanel")),
  endereco: () => import("./EnderecoPanel").then(pick("EnderecoPanel")),
  protecao: () => import("./ProtecaoPanel").then(pick("ProtecaoPanel")),
  diagnostico: () =>
    import("./DiagnosticoPanel").then(pick("DiagnosticoPanel")),
  agendados: () => import("./AgendadosPanel").then(pick("AgendadosPanel")),
};

const components = {} as Record<StorefrontPanelId, ComponentType>;
for (const id of Object.keys(STOREFRONT_PANEL_LOADERS) as StorefrontPanelId[])
  components[id] = lazy(STOREFRONT_PANEL_LOADERS[id]);
export const STOREFRONT_PANEL_COMPONENTS: Readonly<
  Record<StorefrontPanelId, ComponentType>
> = components;

/**
 * Baixa todos os paineis em segundo plano (uma vez). Falha de rede aqui nao e
 * erro de ninguem: o painel tenta de novo quando for aberto.
 */
let preloaded = false;
export function preloadStorefrontPanels() {
  if (preloaded) return;
  preloaded = true;
  for (const load of Object.values(STOREFRONT_PANEL_LOADERS))
    void load().catch(() => {
      preloaded = false;
    });
}
