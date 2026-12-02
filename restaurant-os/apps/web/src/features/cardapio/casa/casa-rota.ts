import { useCallback, useEffect, useRef, useState } from "react";
import type { ModifierGroup } from "../../../lib/api";
import { isFlavorGroup } from "../../../components/menu/flavor-matrix";
import type { CasaAreaId, CasaBlocoId, CasaChegada, CasaFiltro, CasaLugar, CasaObjeto, CasaOpcoesDeIr, CasaOrdem, CasaPaginaId } from "./casa-contexto";
import type { EspelhoAlvo } from "./espelho/EspelhoLoja";
import type { Vitrine } from "./espelho/espelho-vitrine";

/*
 * O ENDERECO GUARDA O LUGAR (conceito 3.1; plano 2.2). O "voltar" do
 * navegador e o recarregar levam ao mesmo ponto da casa:
 *   area, pagina (so "ordem" e "trazer"; produto e conexao se deduzem),
 *   produto, bloco, agrupar, filtro, ordem, lista, grupo, categoria, conexao.
 * So vai para o endereco o que difere do padrao, nesta ordem. A entrada de
 * antes `?tab=production` abre Producao. Valor desconhecido cai no padrao.
 * Os parametros que nao sao da casa (os da bancada, por exemplo) ficam onde
 * estao.
 *
 * Trocar de destino, de pagina, de produto ou de conexao entra no historico
 * (`pushState`); filtro, ordem, bloco e o resto trocam a entrada atual
 * (`replaceState`), como as Configuracoes fazem (`SettingsCenter.tsx`).
 * O endereco e so o da casa: fora do caminho dela (outra secao do painel)
 * nada se le nem se escreve. A chegada (o que o `ir` pede alem do lugar)
 * nunca vai para o endereco e vale so na visita em que foi pedida
 * (`useLugarEChegadaDaCasa`).
 * Comentario sem acento (catraca de i18n).
 */

export const AREAS_DA_CASA: readonly CasaAreaId[] = ["inicio", "produtos", "sabores", "complementos", "categorias", "producao", "canais"];
export const PAGINAS_DA_CASA: readonly CasaPaginaId[] = ["produto", "ordem", "conexao", "trazer"];
export const BLOCOS_DA_CASA: readonly CasaBlocoId[] = ["nome", "complementos", "preparo", "canais", "custo"];
export const FILTROS_DA_CASA: readonly CasaFiltro[] = ["pausados", "falta", "fora", "nome-longo", "sem-ficha", "sem-custo"];
export const ORDENS_DA_CASA: readonly CasaOrdem[] = [
  "loja",
  "falta",
  "nome",
  "maior-preco",
  "menor-preco",
  "maior-margem",
  "menor-margem",
  "novos",
];

export const LUGAR_PADRAO: CasaLugar = {
  area: "produtos",
  pagina: null,
  produto: null,
  bloco: null,
  agrupar: null,
  filtro: null,
  ordem: "loja",
  lista: null,
  grupo: null,
  categoria: null,
  conexao: null,
};

export const CHEGADA_VAZIA: CasaChegada = {
  veioDe: null,
  foco: null,
  serie: null,
  miniatura: null,
  realcar: null,
  termo: null,
  doProduto: null,
};

/** Os parametros da casa, na ordem em que vao para o endereco. */
const PARAMETROS = ["area", "pagina", "produto", "bloco", "agrupar", "filtro", "ordem", "lista", "grupo", "categoria", "conexao"] as const;
/** A entrada da tela de antes que a casa le e apaga ao reescrever o endereco. */
const PARAMETROS_DE_ANTES = ["tab"] as const;

const MAIOR_ID = 200;

function um<T extends string>(lista: readonly T[], valor: string | null): T | null {
  return lista.find((item) => item === valor) ?? null;
}

function idDe(valor: string | null): string | null {
  const limpo = valor?.trim() ?? "";
  return limpo && limpo.length <= MAIOR_ID ? limpo : null;
}

/**
 * Deixa o lugar coerente: produto aberto e a pagina "produto"; a conexao
 * aberta em Canais e a pagina "conexao"; "ordem" mora em Categorias e
 * "trazer" em Produtos; bloco so existe com produto.
 */
export function normalizarLugar(lugar: CasaLugar): CasaLugar {
  const saida: CasaLugar = { ...lugar };
  if (saida.produto) saida.pagina = "produto";
  else if (saida.pagina === "produto") saida.pagina = null;
  if (saida.pagina === "conexao") {
    if (saida.conexao) saida.area = "canais";
    else saida.pagina = null;
  }
  if (saida.pagina === null && saida.conexao && saida.area === "canais") saida.pagina = "conexao";
  if (saida.pagina === "ordem") saida.area = "categorias";
  if (saida.pagina === "trazer") saida.area = "produtos";
  if (saida.pagina !== "produto") saida.bloco = null;
  return saida;
}

/** Le o lugar de uma busca de endereco (com ou sem o "?" na frente). */
export function lerLugar(busca: string): CasaLugar {
  const parametros = new URLSearchParams(busca);
  const deAntes = parametros.get("tab") === "production" ? "producao" : null;
  return normalizarLugar({
    area: um(AREAS_DA_CASA, parametros.get("area")) ?? deAntes ?? LUGAR_PADRAO.area,
    pagina: um(PAGINAS_DA_CASA, parametros.get("pagina")),
    produto: idDe(parametros.get("produto")),
    bloco: um(BLOCOS_DA_CASA, parametros.get("bloco")),
    agrupar: parametros.get("agrupar") === "praca" ? "praca" : null,
    filtro: um(FILTROS_DA_CASA, parametros.get("filtro")),
    ordem: um(ORDENS_DA_CASA, parametros.get("ordem")) ?? LUGAR_PADRAO.ordem,
    lista: idDe(parametros.get("lista")),
    grupo: idDe(parametros.get("grupo")),
    categoria: idDe(parametros.get("categoria")),
    conexao: idDe(parametros.get("conexao")),
  });
}

/** So os parametros que diferem do padrao, na ordem da tabela, sem o "?". */
export function escreverLugar(lugar: CasaLugar): string {
  const normal = normalizarLugar(lugar);
  const parametros = new URLSearchParams();
  if (normal.area !== LUGAR_PADRAO.area) parametros.set("area", normal.area);
  if (normal.pagina === "ordem" || normal.pagina === "trazer") parametros.set("pagina", normal.pagina);
  if (normal.produto) parametros.set("produto", normal.produto);
  if (normal.bloco) parametros.set("bloco", normal.bloco);
  if (normal.agrupar) parametros.set("agrupar", normal.agrupar);
  if (normal.filtro) parametros.set("filtro", normal.filtro);
  if (normal.ordem !== LUGAR_PADRAO.ordem) parametros.set("ordem", normal.ordem);
  if (normal.lista) parametros.set("lista", normal.lista);
  if (normal.grupo) parametros.set("grupo", normal.grupo);
  if (normal.categoria) parametros.set("categoria", normal.categoria);
  if (normal.conexao) parametros.set("conexao", normal.conexao);
  return parametros.toString();
}

/**
 * A busca inteira do endereco para um lugar: os parametros da casa primeiro,
 * depois os que nao sao dela (intocados). Com "?" na frente, ou vazia.
 */
export function montarBusca(buscaAtual: string, lugar: CasaLugar): string {
  const outros = new URLSearchParams(buscaAtual);
  for (const nome of [...PARAMETROS, ...PARAMETROS_DE_ANTES]) outros.delete(nome);
  const juntos = [escreverLugar(lugar), outros.toString()].filter(Boolean).join("&");
  return juntos ? `?${juntos}` : "";
}

/** O que identifica o lugar sem filtro e ordem: destino, pagina, produto e conexao. */
export function baseDoLugar(lugar: CasaLugar): string {
  return [lugar.area, lugar.pagina ?? "", lugar.produto ?? "", lugar.conexao ?? ""].join("|");
}

/**
 * A visita ao lugar: um numero que muda cada vez que a base do lugar muda
 * (destino, pagina, produto ou conexao), mesmo voltando a uma base ja vista.
 * Muda no proprio desenho (estado guardado do desenho anterior), sem um quadro
 * com o estado velho. O que a coluna guarda vale so na visita em que foi
 * guardado: abrir e fechar o produto, ou ir a Sabores e voltar, comeca do zero.
 */
export function useVisitaDoLugar(base: string): number {
  const [visita, setVisita] = useState({ base, n: 0 });
  if (visita.base === base) return visita.n;
  const proxima = { base, n: visita.n + 1 };
  setVisita(proxima);
  return proxima.n;
}

/** De onde sai o objeto padrao de cada destino e de cada bloco do produto (o registro da casa). */
export type ObjetosDaCasa = {
  daArea: (area: CasaAreaId) => CasaObjeto;
  doBloco: (bloco: CasaBlocoId) => CasaObjeto;
};

/**
 * O objeto que o lugar pede (conceito 3.4, quem decide o objeto): no produto,
 * o do bloco a vista, senao o do bloco do endereco, senao o de Nome e preco;
 * na conexao, o canal; senao, o do destino. A escolha na faixa vence este ate
 * o lugar mudar, e a troca espera o campo em foco (a coluna da casa).
 */
export function objetoDoLugar(lugar: CasaLugar, blocoAVista: CasaBlocoId | null, objetos: ObjetosDaCasa): CasaObjeto {
  if (lugar.pagina === "produto") return objetos.doBloco(blocoAVista ?? lugar.bloco ?? "nome");
  return lugar.pagina === "conexao" ? "canal" : objetos.daArea(lugar.area);
}

export function mesmoLugar(a: CasaLugar, b: CasaLugar): boolean {
  return escreverLugar(a) === escreverLugar(b);
}

/** Troca de destino, pagina, produto ou conexao entra no historico; o resto troca a entrada. */
export function modoDaTroca(antes: CasaLugar, depois: CasaLugar): "push" | "replace" {
  return baseDoLugar(antes) === baseDoLugar(depois) ? "replace" : "push";
}

/** Entrar num destino pelo trilho: o destino limpo, sem nada da visita anterior. */
export function destinoDaArea(area: CasaAreaId): CasaLugar {
  return { ...LUGAR_PADRAO, area };
}

/**
 * O que sai do lugar quando a loja da lente muda: o produto aberto fecha, e a
 * lista e o grupo pedidos no endereco saem. Eles eram da loja de antes, e os
 * grupos sao da filial: a grade de sabores da outra loja aceitaria a lista
 * pedida e mostraria e gravaria os precos da pizza da outra marca com a lente
 * nesta. As paginas que guardam rascunho tambem fecham: a troca de marca ja
 * perguntou "Descartar as alteracoes que nao foram salvas?" (conceito 4.3 e
 * 4.11), e a pagina Ordem e a Trazer que ficassem montadas manteriam o
 * rascunho descartado na tela (o selo voltaria a "Alteracao nao salva" e a
 * proxima saida perguntaria de novo). A Ordem volta a Categorias (com a linha
 * da categoria) e a Trazer a Produtos. O resto do lugar fica.
 */
export function destinoDaTrocaDeLoja(lugar: CasaLugar): Partial<CasaLugar> {
  const fecharAPagina =
    lugar.pagina === "produto"
      ? { pagina: null, produto: null, bloco: null }
      : lugar.pagina === "ordem" || lugar.pagina === "trazer"
        ? { pagina: null }
        : {};
  return { ...fecharAPagina, lista: null, grupo: null };
}

/**
 * O "Ver se chegou" (a linha de alcance da coluna e o resultado do lote de
 * Produtos): a pagina da conexao no resultado da ultima publicacao desta
 * visita, ou em "Sem confirmacao", sem ler o iFood. Mora aqui, e nao em
 * Canais, porque a coluna (na abertura da casa) tambem pede; o publico.ts de
 * Canais reexporta os dois. O pedido fecha o produto aberto (`produto: null`):
 * sem isso, o endereco normalizado volta ao produto e a pagina nunca abre.
 */
export function focoDoResultado(publicId: string): string {
  return `canais.resultado:${publicId}`;
}

export function irAoResultado(ir: (destino: Partial<CasaLugar>, opcoes?: CasaOpcoesDeIr) => void, publicId: string): void {
  ir({ area: "canais", pagina: "conexao", conexao: publicId, produto: null }, { modo: "push", chegada: { foco: focoDoResultado(publicId) } });
}

function semIndefinidos(destino: Partial<CasaLugar>): Partial<CasaLugar> {
  const saida: Record<string, unknown> = {};
  for (const [chave, valor] of Object.entries(destino)) if (valor !== undefined) saida[chave] = valor;
  return saida as Partial<CasaLugar>;
}

/**
 * O lugar depois de um pedido de ir (o contrato de `ctx.ir`). O destino que
 * nomeia a area sem nomear pagina nem produto e a ida a um destino: parte do
 * destino limpo (`destinoDaArea`) e poe o resto por cima. Assim o conserto
 * da prontidao `{ area: "complementos", grupo }`, pedido com o produto
 * aberto, fecha o produto, e o filtro, a ordem e a categoria de Produtos nao
 * vao junto para outro destino. O pedido sem area (filtro, ordem, produto,
 * bloco, "voltar" de uma pagina) muda so o que nomeia, a partir de `antes`.
 */
export function lugarDoDestino(antes: CasaLugar, destino: Partial<CasaLugar>): CasaLugar {
  const pedido = semIndefinidos(destino);
  const area = pedido.area;
  const base = area !== undefined && pedido.pagina === undefined && pedido.produto === undefined ? destinoDaArea(area) : antes;
  return normalizarLugar({ ...base, ...pedido });
}

/**
 * A ida passa pela guarda da casa (`gravacao.andar`, que pergunta com
 * rascunho registrado)? So quando troca a pagina, ou seja a base do lugar
 * (destino, pagina, produto ou conexao): e isso que desmonta quem tem
 * rascunho (a ordem, a ficha, os codigos). Filtro, ordem, bloco e secao
 * ficam na mesma pagina e vao direto. Quem ja perguntou no proprio lugar
 * diz (`jaPerguntou`).
 */
export function idaPassaPelaGuarda(antes: CasaLugar, destino: Partial<CasaLugar>, opcoes?: CasaOpcoesDeIr): boolean {
  if (opcoes?.jaPerguntou) return false;
  return baseDoLugar(lugarDoDestino(antes, destino)) !== baseDoLugar(antes);
}

/**
 * O `ir` da casa (o contrato de `ctx.ir`): a ida que troca a pagina passa
 * pela guarda (`andar`, o `gravacao.andar` da casa, que pergunta com rascunho
 * registrado), a que fica na mesma pagina ou ja perguntou vai direto
 * (`idaPassaPelaGuarda`). Mora aqui, e nao no CardapioCasa, para o teste
 * montar o mesmo gancho com a guarda de verdade. `lugarAgora` e o lugar do
 * ultimo pedido (o de agora, mesmo antes de a casa desenhar de novo).
 */
export function useIrPelaGuarda(
  lugarAgora: { readonly current: CasaLugar },
  irAgora: (destino: Partial<CasaLugar>, opcoes?: CasaOpcoesDeIr) => void,
  andar: (seguir: () => void) => void,
): (destino: Partial<CasaLugar>, opcoes?: CasaOpcoesDeIr) => void {
  return useCallback(
    (destino: Partial<CasaLugar>, opcoes?: CasaOpcoesDeIr) => {
      if (!idaPassaPelaGuarda(lugarAgora.current, destino, opcoes)) {
        irAgora(destino, opcoes);
        return;
      }
      andar(() => irAgora(destino, opcoes));
    },
    [lugarAgora, irAgora, andar],
  );
}

/**
 * O que o toque no celular pede: o lugar e, quando ha, o campo que recebe o
 * foco. Os focos que as areas cumprem com `data-campo`:
 *   "produto.foto:PRODUTO"     o "Trocar foto" do produto aberto;
 *   "produto.preco:PRODUTO"    o campo Preco do bloco Nome e preco;
 *   "sabores.preco:OPCAO"      a celula do sabor na lista dele, em Sabores;
 *   "complementos.opcao:OPCAO" a opcao aberta no grupo, no bloco Complementos.
 */
export type DestinoDoToque = Partial<CasaLugar> & { foco?: string };

/** Abrir o produto sem trocar o destino de onde ele abre (o "voltar" diz de onde veio). */
function noProduto(produto: string, bloco: CasaBlocoId | null): Partial<CasaLugar> {
  return { pagina: "produto", produto, bloco, grupo: null };
}

/**
 * A lista de sabores de um produto que e montado pelo sabor (meio a meio ou
 * preco zero que vem do sabor): o grupo de metades primeiro.
 */
function listaDoMontado(
  produtoId: string,
  vitrine: Pick<Vitrine, "produtos" | "grupos">,
  gruposPorId: ReadonlyMap<string, ModifierGroup>,
): string | null {
  const produto = vitrine.produtos.find((item) => item.id === produtoId);
  if (!produto || !(produto.montador || produto.precoCents === 0)) return null;
  const sabores = (vitrine.grupos.get(produtoId) ?? []).filter((grupo) => {
    const real = gruposPorId.get(grupo.id);
    return Boolean(real && isFlavorGroup(real));
  });
  return (sabores.find((grupo) => grupo.papel === "HALVES") ?? sabores[0])?.id ?? null;
}

/**
 * A tabela do toque no celular (conceito 3.4):
 *   p: com aba foto     o produto aberto, foco em "Trocar foto";
 *   p: com aba preco    o campo Preco; produto montado vai a Sabores, na lista dele;
 *   p:                  o produto aberto;
 *   g:                  o produto, bloco Complementos, grupo aberto;
 *   o: grupo de sabores Sabores, na lista desse grupo, com a linha do sabor;
 *   o: outro grupo      o produto, bloco Complementos, grupo e opcao abertos;
 *   v:                  so o celular volta (o palco nao muda: objeto vazio).
 * As celulas do trilho de sabores da loja chegam como o: do montador.
 */
export function rotearToque(
  alvo: EspelhoAlvo,
  vitrine: Pick<Vitrine, "produtos" | "grupos">,
  gruposPorId: ReadonlyMap<string, ModifierGroup>,
): DestinoDoToque {
  if (alvo.parte === "voltar") return {};
  if (alvo.parte === "opcao") {
    const grupo = gruposPorId.get(alvo.grupo);
    if (grupo && isFlavorGroup(grupo)) return { ...destinoDaArea("sabores"), lista: alvo.grupo, foco: `sabores.preco:${alvo.opcao}` };
    return { ...noProduto(alvo.produto, "complementos"), grupo: alvo.grupo, foco: `complementos.opcao:${alvo.opcao}` };
  }
  if (alvo.parte === "grupo") return { ...noProduto(alvo.produto, "complementos"), grupo: alvo.grupo };
  if (alvo.parte === "foto") return { ...noProduto(alvo.produto, null), foco: `produto.foto:${alvo.produto}` };
  if (alvo.parte === "preco") {
    const lista = listaDoMontado(alvo.produto, vitrine, gruposPorId);
    if (lista) return { ...destinoDaArea("sabores"), lista };
    return { ...noProduto(alvo.produto, "nome"), foco: `produto.preco:${alvo.produto}` };
  }
  return noProduto(alvo.produto, null);
}

function lerDaJanela(): CasaLugar {
  return typeof window === "undefined" ? { ...LUGAR_PADRAO } : lerLugar(window.location.search);
}

function lerCaminho(): string {
  return typeof window === "undefined" ? "" : window.location.pathname;
}

/** O que um pedido de ir fez: o lugar de antes e o de depois (iguais quando ja estava la). */
export type TrocaDeLugar = { antes: CasaLugar; depois: CasaLugar };

/**
 * O lugar da casa ligado ao endereco: le ao montar (e reescreve o endereco
 * na forma canonica, sem apagar o que nao e da casa), escreve a cada troca e
 * acompanha o "voltar" e o "avancar" do navegador enquanto a pessoa continua
 * na mesma tela. Quando o voltar ou o avancar muda o lugar (por fora do
 * `ir`), avisa `aoMudarPorFora`: a chegada pedida pelo `ir` nao vale mais.
 *
 * O caminho e o da montagem. Com a pessoa ja em outra secao do painel (cada
 * secao e um caminho proprio, `dashboardSectionPath`), o `ir` que chega
 * atrasado (a copia que terminou de gravar, a pagina que acabou de virar, o
 * grupo novo que voltou do servidor) nao faz nada e devolve null, a mesma
 * regra do voltar: nunca escreve `?area=...` no endereco de outra tela nem
 * cria entrada a mais no historico dela.
 */
export function useLugarDaCasa(aoMudarPorFora?: () => void): {
  lugar: CasaLugar;
  ir: (destino: Partial<CasaLugar>, modo?: "push" | "replace") => TrocaDeLugar | null;
} {
  const [lugar, setLugar] = useState<CasaLugar>(lerDaJanela);
  const [caminho] = useState(lerCaminho);
  const atual = useRef(lugar);
  atual.current = lugar;
  const avisar = useRef(aoMudarPorFora);
  avisar.current = aoMudarPorFora;

  useEffect(() => {
    if (typeof window === "undefined") return;
    const canonica = montarBusca(window.location.search, atual.current);
    if (canonica !== window.location.search) {
      window.history.replaceState(window.history.state, "", `${caminho}${canonica}${window.location.hash}`);
    }
    const aoVoltar = () => {
      if (window.location.pathname !== caminho) return;
      const lido = lerLugar(window.location.search);
      if (mesmoLugar(atual.current, lido)) return;
      atual.current = lido;
      setLugar(lido);
      avisar.current?.();
    };
    window.addEventListener("popstate", aoVoltar);
    return () => window.removeEventListener("popstate", aoVoltar);
  }, [caminho]);

  const ir = useCallback(
    (destino: Partial<CasaLugar>, modo?: "push" | "replace"): TrocaDeLugar | null => {
      if (typeof window !== "undefined" && window.location.pathname !== caminho) return null;
      const antes = atual.current;
      const depois = lugarDoDestino(antes, destino);
      if (mesmoLugar(antes, depois)) return { antes, depois };
      const jeito = modo ?? modoDaTroca(antes, depois);
      atual.current = depois;
      setLugar(depois);
      if (typeof window === "undefined") return { antes, depois };
      const endereco = `${caminho}${montarBusca(window.location.search, depois)}${window.location.hash}`;
      if (jeito === "push") window.history.pushState({}, "", endereco);
      else window.history.replaceState(window.history.state, "", endereco);
      return { antes, depois };
    },
    [caminho],
  );

  return { lugar, ir };
}

/* ---------- a chegada (plano 2.2: vive so na sessao e vale para aquela chegada) ---------- */

/**
 * A chegada que um pedido de ir deixa (o contrato de `ctx.ir`), ou null
 * quando fica a de agora (mesma base e nada pedido). Noutra base, a chegada
 * nova leva so o que foi pedido: `veioDe` diz de onde a pagina abriu (o
 * destino de antes, ou o de antes da pagina anterior) e a serie so vai se
 * pedida. Na mesma base, o pedido troca o foco, o realce e o resto, e
 * `veioDe` e a serie ficam os de agora quando nao pedidos.
 */
export function chegadaDoPedido(antes: CasaLugar, depois: CasaLugar, agora: CasaChegada, pedida?: Partial<CasaChegada>): CasaChegada | null {
  const mesmaBase = baseDoLugar(depois) === baseDoLugar(antes);
  if (mesmaBase && !pedida) return null;
  const veioDe = depois.pagina === null ? null : antes.pagina === null ? antes.area : agora.veioDe;
  return {
    veioDe: pedida && pedida.veioDe !== undefined ? pedida.veioDe : mesmaBase ? agora.veioDe : veioDe,
    serie: pedida && pedida.serie !== undefined ? pedida.serie : mesmaBase ? agora.serie : null,
    foco: pedida?.foco ?? null,
    miniatura: pedida?.miniatura ?? null,
    realcar: pedida?.realcar ?? null,
    termo: pedida?.termo ?? null,
    doProduto: pedida?.doProduto ?? null,
  };
}

/** A chegada guardada e a visita em que ela vale. */
type ChegadaGuardada = { visita: number; valor: CasaChegada };

const CHEGADA_INICIAL: ChegadaGuardada = { visita: 0, valor: CHEGADA_VAZIA };
/** Nenhuma visita e a da chegada descartada (as visitas comecam em 0). */
const CHEGADA_DESCARTADA: ChegadaGuardada = { visita: -1, valor: CHEGADA_VAZIA };

/**
 * O LUGAR E A CHEGADA DA CASA (plano 2.2). O lugar vai e volta pelo endereco
 * (`useLugarDaCasa`). A chegada fica guardada com a visita em que vale (a
 * mesma da coluna, `useVisitaDoLugar`) e sai quando o voltar ou o avancar do
 * navegador muda o lugar: voltar e avancar ate uma base ja vista nunca revive
 * a chegada velha (o nome de "Criar como sabor" de volta na linha de criacao
 * com o foco no preco, a um Enter de um sabor repetido; o veredito da linha;
 * o foco de um toque antigo no celular; o "Voltar a {produto}" no grupo).
 * `ir` devolve a troca, ou null quando o endereco ja e de outra tela (nada
 * muda, nem a chegada).
 */
export function useLugarEChegadaDaCasa(): {
  lugar: CasaLugar;
  visita: number;
  chegada: CasaChegada;
  ir: (destino: Partial<CasaLugar>, opcoes?: CasaOpcoesDeIr) => TrocaDeLugar | null;
} {
  const [guardada, setGuardada] = useState<ChegadaGuardada>(CHEGADA_INICIAL);
  const descartar = useCallback(() => setGuardada(CHEGADA_DESCARTADA), []);
  const { lugar, ir: irNoEndereco } = useLugarDaCasa(descartar);
  const base = baseDoLugar(lugar);
  const visita = useVisitaDoLugar(base);
  const chegada = guardada.visita === visita ? guardada.valor : CHEGADA_VAZIA;
  const desenhado = useRef({ base, visita, chegada });
  desenhado.current = { base, visita, chegada };

  const ir = useCallback(
    (destino: Partial<CasaLugar>, opcoes?: CasaOpcoesDeIr): TrocaDeLugar | null => {
      const troca = irNoEndereco(destino, opcoes?.modo);
      if (!troca) return null;
      const agora = desenhado.current;
      const valor = chegadaDoPedido(troca.antes, troca.depois, agora.chegada, opcoes?.chegada);
      /* A visita em que o destino vai ser desenhado: a de agora na mesma base
         do ultimo desenho, senao a seguinte (`useVisitaDoLugar` soma 1). */
      if (valor) setGuardada({ visita: baseDoLugar(troca.depois) === agora.base ? agora.visita : agora.visita + 1, valor });
      return troca;
    },
    [irNoEndereco],
  );

  return { lugar, visita, chegada, ir };
}
