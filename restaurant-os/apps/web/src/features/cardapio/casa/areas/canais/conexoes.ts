import type { Product } from "../../../../../lib/api";
import { productInBrand, storeOfSaved } from "../../../../../lib/brand-lens-scope";
import { addCalendarDays, branchDateKey, currentBranchDateKey, formatTime, getActiveFormatting } from "../../../../../ui/formatters";
import { NOME_MAX_IFOOD } from "../../../model/completude";
import type { CasaTexto } from "../../casa-contexto";
import type { ConexaoDaCasa } from "../../casa-dados";
import { NOME_MAX_99FOOD, daLojaDaLente, letrasDoNome, limiteDaLente, nomeNoCanal, recebeNa99Food } from "../../coluna/ficha";
import { COLUNAS_DA_GRADE, vaosHarmonicos } from "../../movimento/harmonia";

/*
 * AS CONTAS DE CANAIS SEM REACT (conceito 4.8 e 5.2): quais conexoes a lente
 * mostra, o lider que segue a lente, o estado e a conversa de cada conexao, a
 * comissao em porcento, o nome de um produto real como chega, os nomes que nao
 * cabem, as fileiras harmonicas dos cartoes, a margem no canal e o pedido de
 * chegada da pagina da conexao. Cada uma devolve dado ou a frase pronta
 * (`CasaTexto`, chave escrita por extenso); quem desenha so traduz.
 * Nenhuma regra nova de negocio: o corte da 99Food e o da ficha do canal
 * (`nomeNoCanal`), o teto do iFood e o da prontidao (`NOME_MAX_IFOOD`), as
 * fileiras sao as da casa (`vaosHarmonicos`).
 * Comentario sem acento (catraca de i18n).
 */

/* `letrasDoNome`, `limiteDaLente` e `recebeNa99Food` moram na ficha (a regra unica que Produtos tambem le); daqui saem para quem ja usava. */
export { NOME_MAX_99FOOD, NOME_MAX_IFOOD, letrasDoNome, limiteDaLente, nomeNoCanal, recebeNa99Food };

/* ---------- as conexoes da lente ---------- */

const ORDEM_DO_PROVEDOR: Readonly<Record<ConexaoDaCasa["provedor"], number>> = { ifood: 0, "99food": 1, outro: 2 };

/** iFood primeiro, depois a 99Food e o resto; no mesmo canal, pelo nome. */
export function ordenarConexoes<T extends Pick<ConexaoDaCasa, "provedor" | "nome">>(conexoes: readonly T[]): T[] {
  return [...conexoes].sort((a, b) => ORDEM_DO_PROVEDOR[a.provedor] - ORDEM_DO_PROVEDOR[b.provedor] || a.nome.localeCompare(b.nome));
}

/**
 * O canal que recebe o cardapio: o iFood e a 99Food (conceito 4.8). As outras
 * conexoes da filial (a nota fiscal, o caixa de fora, um canal que a casa nao
 * conhece) nao recebem o cardapio daqui e nao aparecem em Canais: o cartao
 * diria "So recebe pedidos" de uma integracao fiscal, e a pagina, as regras
 * da 99Food.
 */
export function recebeOCardapio(conexao: Pick<ConexaoDaCasa, "provedor">): boolean {
  return conexao.provedor === "ifood" || conexao.provedor === "99food";
}

/**
 * As conexoes que a lente mostra em Canais: so os canais que recebem o
 * cardapio, da loja da lente (`daLojaDaLente`, da ficha: a regra unica de loja
 * que o limite do nome tambem le). Numa loja, so os dela (a conexao sem marca
 * e da loja principal); em "Todas as marcas" ou sem marcas, todos.
 */
export function conexoesDaLente<T extends Pick<ConexaoDaCasa, "loja" | "provedor" | "nome">>(
  conexoes: readonly T[],
  lente: { id: string | null; todas: boolean },
  marcasLigadas: boolean,
): T[] {
  return ordenarConexoes(conexoes.filter((conexao) => recebeOCardapio(conexao) && daLojaDaLente(conexao, lente, marcasLigadas)));
}

/** O nome da loja da conexao (a sem marca e a principal), ou null quando a lente nao conhece a loja. */
export function lojaDaConexao(conexao: Pick<ConexaoDaCasa, "loja">, marcas: readonly { id: string; name: string }[]): string | null {
  const loja = storeOfSaved(conexao.loja);
  return marcas.find((marca) => marca.id === loja)?.name ?? null;
}

/**
 * O nome da conexao na pagina e nos botoes: "iFood da Caserita" (a frase
 * `cardapio.casa.canais.pagina.titulo` em `juntar`); sem o nome da loja, o
 * nome da conexao na casa ("iFood - Caserita").
 */
export function nomeDaPagina(
  conexao: Pick<ConexaoDaCasa, "loja" | "provedor" | "nome">,
  marcas: readonly { id: string; name: string }[],
  juntar: (canal: "ifood" | "99food", loja: string) => string,
): string {
  const loja = lojaDaConexao(conexao, marcas);
  return loja && conexao.provedor !== "outro" ? juntar(conexao.provedor, loja) : conexao.nome;
}

/** O iFood que publica o cardapio (o unico que aceita publicar e trazer). */
export function publicaNoIfood(conexao: Pick<ConexaoDaCasa, "provedor" | "papel">): boolean {
  return conexao.provedor === "ifood" && conexao.papel === "publica";
}

export type LiderDosCanais = { tipo: "publicar"; conexao: ConexaoDaCasa } | { tipo: "qual"; conexoes: readonly ConexaoDaCasa[] } | { tipo: "conectar" } | null;

/**
 * O lider de Canais segue a lente (conceito 4.8): numa loja com o iFood que
 * publica, "Ver o que muda no iFood da Caserita"; com mais de um, "Ver o que
 * muda no iFood" com "Qual iFood?"; sem conexao nenhuma, "Conectar em
 * Integracoes" (sem dourado). Com conexao, mas nenhuma que publica, nao ha
 * lider: os cartoes dizem por que.
 */
export function liderDosCanais(visiveis: readonly ConexaoDaCasa[]): LiderDosCanais {
  if (!visiveis.length) return { tipo: "conectar" };
  const publicam = visiveis.filter(publicaNoIfood);
  if (publicam.length > 1) return { tipo: "qual", conexoes: publicam };
  if (publicam.length === 1) return { tipo: "publicar", conexao: publicam[0] };
  return null;
}

/* ---------- o estado e a conversa ---------- */

export const PAPEL_DA_CONEXAO: Readonly<Record<ConexaoDaCasa["papel"], string>> = {
  publica: "cardapio.casa.canais.cartao.papel.publica",
  "so-pedidos": "cardapio.casa.canais.cartao.papel.soPedidos",
  "com-erro": "cardapio.casa.canais.cartao.papel.comErro",
  desconectada: "cardapio.casa.canais.cartao.papel.desconectada",
};

/** O nome do canal com o artigo ("o iFood", "a 99Food"), para "Ultima conversa com o iFood". */
export const CANAL_COM_ARTIGO: Readonly<Record<ConexaoDaCasa["provedor"], string>> = {
  ifood: "cardapio.casa.canais.canalComArtigo.ifood",
  "99food": "cardapio.casa.canais.canalComArtigo.noventaENove",
  outro: "cardapio.casa.canais.canalComArtigo.outro",
};

/** O nome curto do canal ("iFood", "99Food"); a conexao de outro canal usa o nome dela. */
export const NOME_DO_CANAL: Readonly<Record<"ifood" | "99food", string>> = {
  ifood: "cardapio.casa.conexao.canal.ifood",
  "99food": "cardapio.casa.conexao.canal.noventaENove",
};

export type Quando = { dia: "hoje" | "ontem" | "data"; hora: string; data: string };

function diaEMes(iso: string): string {
  const { locale, timeZone } = getActiveFormatting();
  try {
    return new Intl.DateTimeFormat(locale, { day: "2-digit", month: "2-digit", timeZone }).format(new Date(iso));
  } catch {
    return "";
  }
}

/**
 * Quando foi, no calendario da filial (nunca no do navegador): hoje e ontem
 * dizem so a hora; antes disso, o dia e o mes ("28/11, 18:02").
 */
export function quandoFoi(iso: string | null | undefined): Quando | null {
  if (!iso || Number.isNaN(Date.parse(iso))) return null;
  const dia = branchDateKey(iso);
  const hoje = currentBranchDateKey();
  const hora = formatTime(iso);
  if (dia === hoje) return { dia: "hoje", hora, data: "" };
  if (dia === addCalendarDays(hoje, -1)) return { dia: "ontem", hora, data: "" };
  return { dia: "data", hora, data: diaEMes(iso) };
}

const CONVERSA: Readonly<Record<Quando["dia"], string>> = {
  hoje: "cardapio.casa.canais.cartao.conversa.hoje",
  ontem: "cardapio.casa.canais.cartao.conversa.ontem",
  data: "cardapio.casa.canais.cartao.conversa.em",
};

/** "Ultima conversa com o iFood: hoje, 18:02." (o canal com artigo chega traduzido). */
export function conversaDa(conexao: Pick<ConexaoDaCasa, "ultimaConversa">, canal: string): CasaTexto | null {
  const quando = quandoFoi(conexao.ultimaConversa);
  if (!quando) return null;
  return { key: CONVERSA[quando.dia], params: { canal, hora: quando.hora, data: quando.data } };
}

const DECIDIDO: Readonly<Record<Quando["dia"], string>> = {
  hoje: "cardapio.casa.canais.preco.decidido.hoje",
  ontem: "cardapio.casa.canais.preco.decidido.ontem",
  data: "cardapio.casa.canais.preco.decidido.em",
};

/** "Decidido hoje, 18:02." / "Decidido em 28/11, 18:02." */
export function decididoEm(iso: string | null | undefined): CasaTexto | null {
  const quando = quandoFoi(iso);
  return quando ? { key: DECIDIDO[quando.dia], params: { hora: quando.hora, data: quando.data } } : null;
}

const ENVIADA: Readonly<Record<Quando["dia"], string>> = {
  hoje: "cardapio.casa.canais.semConfirmacao.enviada.hoje",
  ontem: "cardapio.casa.canais.semConfirmacao.enviada.ontem",
  data: "cardapio.casa.canais.semConfirmacao.enviada.em",
};

/** "Enviada hoje, 18:02." */
export function enviadaEm(iso: string | null | undefined): CasaTexto | null {
  const quando = quandoFoi(iso);
  return quando ? { key: ENVIADA[quando.dia], params: { hora: quando.hora, data: quando.data } } : null;
}

/** Pontos-base em porcento, no idioma da filial ("12", "3,2"). */
export function porcentoDeBps(bps: number): string {
  const { locale } = getActiveFormatting();
  return new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(bps / 100);
}

/**
 * A comissao da conexao: "Comissao estimada 12 % - pagamento 3,2 %". Sem o
 * numero, "Comissao nao configurada" (ausente nunca vira 0).
 */
export function comissaoDa(conexao: Pick<ConexaoDaCasa, "comissaoBps" | "taxaPagamentoBps">): CasaTexto {
  if (conexao.comissaoBps === null) return { key: "cardapio.casa.canais.cartao.semComissao" };
  const comissao = porcentoDeBps(conexao.comissaoBps);
  if (conexao.taxaPagamentoBps === null) return { key: "cardapio.casa.canais.cartao.comissaoSemPagamento", params: { comissao } };
  return { key: "cardapio.casa.canais.cartao.comissao", params: { comissao, pagamento: porcentoDeBps(conexao.taxaPagamentoBps) } };
}

/* ---------- os produtos de cada conexao ---------- */

type ProdutoDaLoja = Pick<Product, "id" | "name" | "isActive" | "imageUrl"> & Partial<Pick<Product, "category" | "isAvailable">>;

/** Os produtos que a conexao recebe: os da loja dela que estao no cardapio. */
export function produtosDaConexao<T extends ProdutoDaLoja>(conexao: Pick<ConexaoDaCasa, "loja">, produtos: readonly T[]): T[] {
  return produtos.filter((produto) => produto.isActive && productInBrand(produto, storeOfSaved(conexao.loja)));
}

/** As conexoes (do iFood e da 99Food) que recebem o produto, com o iFood primeiro. */
export function conexoesDoProduto<T extends Pick<ConexaoDaCasa, "loja" | "provedor" | "nome">>(produto: Pick<Product, "category">, conexoes: readonly T[]): T[] {
  return ordenarConexoes(
    conexoes.filter((conexao) => (conexao.provedor === "ifood" || conexao.provedor === "99food") && productInBrand(produto, storeOfSaved(conexao.loja))),
  );
}

export type NomeComoChega = { produto: ProdutoDaLoja; fica: string; perde: string };

/**
 * Um produto real como chega no canal, para a miniatura do cartao: na 99Food,
 * o que tem o nome mais longo (o corte na letra 50 aparece quando existe); no
 * iFood, o primeiro a venda, pela ordem do nome.
 */
export function nomeComoChega(conexao: Pick<ConexaoDaCasa, "loja" | "provedor">, produtos: readonly ProdutoDaLoja[]): NomeComoChega | null {
  const daLoja = produtosDaConexao(conexao, produtos);
  if (!daLoja.length) return null;
  const noventa = conexao.provedor === "99food";
  const escolhido = noventa
    ? [...daLoja].sort((a, b) => Array.from(b.name).length - Array.from(a.name).length || a.name.localeCompare(b.name))[0]
    : ([...daLoja].filter((produto) => produto.isAvailable !== false).sort((a, b) => a.name.localeCompare(b.name))[0] ?? daLoja[0]);
  const corte = nomeNoCanal(escolhido.name, noventa ? "99food" : "ifood");
  return { produto: escolhido, fica: corte.fica, perde: corte.perde };
}

export type NomeQueNaoCabe = { id: string; nome: string; letras: number };

/** Os nomes que passam do limite do canal (a 99Food corta na 50; o iFood recusa acima de 100). */
export function nomesQueNaoCabem(produtos: readonly Pick<Product, "id" | "name" | "isActive">[], limite: number): NomeQueNaoCabe[] {
  return produtos
    .filter((produto) => produto.isActive)
    .map((produto) => ({ id: produto.id, nome: produto.name, letras: letrasDoNome(produto.name) }))
    .filter((item) => item.letras > limite)
    .sort((a, b) => b.letras - a.letras || a.nome.localeCompare(b.nome));
}

/** O nome partido no limite, por letra de verdade (o que fica e o que o canal perde). */
export function cortarNome(nome: string, limite: number): { fica: string; perde: string } {
  const letras = Array.from(nome);
  return letras.length <= limite ? { fica: nome, perde: "" } : { fica: letras.slice(0, limite).join(""), perde: letras.slice(limite).join("") };
}

/* ---------- as fileiras dos cartoes ---------- */

/**
 * Quantas das 60 colunas da grade cada cartao ocupa, nas duas larguras: tres
 * por fileira (1920; 4 viram 2 + 2, 5 viram 3 + 2) e dois por fileira (1366,
 * cartoes de 322); a fileira que sobra estica. Nenhuma fileira com um cartao
 * sozinho do lado de um buraco.
 */
export function vaosDosCartoes(quantos: number): { tres: number[]; dois: number[] } {
  const tres = vaosHarmonicos(quantos, 3);
  const dois = Array.from({ length: Math.max(0, quantos) }, (_vazio, indice) =>
    quantos % 2 === 1 && indice === quantos - 1 ? COLUNAS_DA_GRADE : COLUNAS_DA_GRADE / 2,
  );
  return { tres, dois };
}

/* ---------- a margem no canal ---------- */

/**
 * A margem no canal depois da taxa estimada (comissao e pagamento da
 * conexao), so com custo e comissao conhecidos: "No iFood, a margem e
 * R$ 14,10 (35 %) depois da taxa estimada."
 */
export function margemNoCanal(
  precoCentavos: number,
  custoCentavos: number | null | undefined,
  conexao: Pick<ConexaoDaCasa, "comissaoBps" | "taxaPagamentoBps">,
): { margem: number; porcento: number } | null {
  if (!(precoCentavos > 0) || typeof custoCentavos !== "number" || !(custoCentavos > 0) || conexao.comissaoBps === null) return null;
  const taxa = Math.round((precoCentavos * (conexao.comissaoBps + (conexao.taxaPagamentoBps ?? 0))) / 10_000);
  const margem = precoCentavos - custoCentavos - taxa;
  return { margem, porcento: Math.round((margem * 100) / precoCentavos) };
}

/* ---------- a chegada na pagina da conexao ---------- */

export type ParteDaConexao = "publicar" | "trazer" | "preco" | "semConfirmacao" | "comoChega" | "nomes";

/**
 * As partes da pagina da conexao, pelo canal: o iFood publica, traz, tem preco
 * proprio e pendencias; a 99Food so recebe (como chega e os nomes que ela
 * corta). A conexao que nao recebe o cardapio nao tem parte nenhuma: a pagina
 * diz isso e volta, nunca mostra as regras da 99Food para ela.
 */
export function partesDaConexao(conexao: Pick<ConexaoDaCasa, "provedor">): ParteDaConexao[] {
  if (conexao.provedor === "ifood") return ["publicar", "trazer", "preco", "semConfirmacao"];
  if (conexao.provedor === "99food") return ["comoChega", "nomes"];
  return [];
}

export type PedidoDeChegada = {
  parte: ParteDaConexao | null;
  /** "Ver o que muda": a leitura do plano comeca sozinha (o gesto ja foi explicito). */
  ler: boolean;
  /** "Ver se chegou": o resultado da ultima publicacao desta visita, senao "Sem confirmacao". */
  resultado: boolean;
  /** O filtro da grade "Preco so no iFood" pedido pelo cartao ("Ver os 58", "Ver os 3"). */
  filtro: "all" | "house" | "channel";
};

const PREFIXO_DA_CHEGADA = "canais.";

/**
 * O foco que leva a uma parte da pagina da conexao (`chegada.foco`), no
 * formato `canais.<pedido>:<publicId>[:<filtro>]`. O elemento que recebe o
 * foco tem o mesmo `data-campo`, para a casa focar sem ajuda.
 */
export function focoDaConexao(pedido: "ler" | "resultado" | ParteDaConexao, publicId: string, filtro?: "house" | "channel"): string {
  return `${PREFIXO_DA_CHEGADA}${pedido}:${publicId}${filtro ? `:${filtro}` : ""}`;
}

const PARTES: readonly ParteDaConexao[] = ["publicar", "trazer", "preco", "semConfirmacao", "comoChega", "nomes"];

/**
 * O resultado da ultima publicacao responde ao "Ver se chegou"? So quando ela
 * saiu depois da mudanca mais nova da visita (levou o cardapio com a mudanca).
 * A pausa feita depois de publicar nao esta naquele resultado: quem responde
 * e "Sem confirmacao" (o que foi enviado e ficou sem resposta). Sem mudanca
 * na visita, o resultado vale. Os dois momentos sao do relogio do navegador.
 */
export function resultadoResponde(publicadaEm: number | null, ultimaMudancaEm: number | null): boolean {
  if (publicadaEm === null) return false;
  return ultimaMudancaEm === null || publicadaEm >= ultimaMudancaEm;
}

/** Le o foco da chegada (`focoDaConexao`); outro foco, ou de outra conexao, nao pede nada. */
export function lerChegada(foco: string | null, publicId: string): PedidoDeChegada {
  const nada: PedidoDeChegada = { parte: null, ler: false, resultado: false, filtro: "all" };
  if (!foco || !foco.startsWith(PREFIXO_DA_CHEGADA)) return nada;
  const [pedido, id, filtro] = foco.slice(PREFIXO_DA_CHEGADA.length).split(":");
  if (id !== publicId) return nada;
  if (pedido === "ler") return { ...nada, parte: "publicar", ler: true };
  if (pedido === "resultado") return { ...nada, parte: "publicar", resultado: true };
  const parte = PARTES.find((item) => item === pedido) ?? null;
  return { ...nada, parte, filtro: filtro === "house" || filtro === "channel" ? filtro : "all" };
}
