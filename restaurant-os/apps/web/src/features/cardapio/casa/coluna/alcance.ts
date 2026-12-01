import type { ModifierGroup, Product } from "../../../../lib/api";
import { productInBrand, storeOfSaved } from "../../../../lib/brand-lens-scope";
import { isFlavorGroup } from "../../../../components/menu/flavor-matrix";
import { commonPrefix } from "../../../novo-pedido/model/board-layout";
import type { BulkAction, BulkInfo, CatalogItem, Change, HistoryEntry } from "../../model/historico";
import type { CasaBlocoId, CasaObjeto, CasaTexto } from "../casa-contexto";
import type { ConexaoDaCasa } from "../casa-dados";
import { partesDoNome } from "../espelho/espelho-regras";
import type { FormaDoPonto, MarcaDaFaixa } from "./objeto-da-coluna";

/*
 * O ALCANCE DE UMA MUDANCA (conceito 4.9, a tabela; plano 2.5 e decisao 7).
 * Toda mudanca aceita ja entra no historico da casa com o antes e o depois
 * (`model/historico.ts`). A coluna le a mais nova (`entries[0]`) e diz, numa
 * frase que comeca pelo nome, ate onde ela chegou: loja, balcao, comanda e os
 * canais. Os pontos da faixa "Quem recebe" seguem a frase:
 *   cheio     ja vale ali;
 *   vazado    vai quando publicar, ou foi enviado e nao ha confirmacao;
 *   tracejado nao leva (a 99Food nao leva foto);
 *   apagado   nao mudou ali.
 * Regras que a tabela manda e esta funcao segue:
 *   - "Enviado" nunca vira "confirmado": a rota nao diz se o comando saiu, e o
 *     painel nao sabe se o produto ja esta no iFood (o vinculo e 2a onda); a
 *     frase do envio leva a condicao ("iFood, onde ja esta: pausa enviada");
 *   - a conexao que so recebe pedidos manda pausar e mudar pelo app do iFood;
 *   - o preco proprio do iFood fica la ("continua R$ 39,90"); enquanto a
 *     consulta de precos do canal nao volta (ou falha, ou a permissao nao
 *     deixa ler), nao se sabe: a frase nao fala de envio nem leva o link;
 *   - produto em duas lojas ou mais: o comeco nomeia as lojas;
 *   - sabor que muda de faixa da loja (Classica, Da casa, Especial) diz a faixa;
 *   - pausado que esta em "Peca tambem" sai de la enquanto estiver pausado.
 * A linha inteira cabe em 2 linhas (conceito 3.4; regra do dono): a frase
 * comeca pelo nome curto do produto (`nomeCurto`, o nome que a conceito
 * escreve: sem o detalhe depois do " - " e sem os parenteses), e as frases do
 * catalogo sao as curtas que o teste mede com a letra de verdade.
 * Funcao pura: tudo o que ela precisa saber da tela chega em `ctx`. A frase
 * fica ate a proxima gravacao; o Desfazer que voltou conta como gravacao (a
 * frase diz o que voltou).
 * Comentario sem acento (catraca de i18n).
 */

export type TipoDoAlcance =
  | "pausa"
  | "volta"
  | "preco"
  | "nome"
  | "descricao"
  | "foto"
  | "galeria"
  | "video"
  | "precoDeAntes"
  | "etiquetas"
  | "tempo"
  | "praca"
  | "categoria"
  | "soRestaurante"
  | "tipo"
  | "meioAMeio"
  | "soInteira"
  | "tirar"
  | "deVolta"
  | "deVoltaVendendo"
  | "outro"
  | "opcaoPausa"
  | "opcaoVolta"
  | "opcaoPreco"
  | "opcaoOutro"
  | "sabor"
  | "categoriaLigada"
  | "categoriaDesligada"
  | "categoriaOutro"
  | "ordemDasCategorias"
  | "pracaLigada"
  | "pracaDesligada"
  | "pracaOutro"
  | "grupo";

export type PontosDoAlcance = Readonly<Record<MarcaDaFaixa, FormaDoPonto>>;

export type Alcance = {
  tipo: TipoDoAlcance;
  /** A primeira frase, que comeca pelo nome. */
  frase: CasaTexto;
  /** As frases seguintes, na ordem ("Sai de 'Peca tambem'...", a do iFood, a da 99Food). */
  depois: readonly CasaTexto[];
  /** "Ver se chegou" depois da ultima frase (o pedido saiu para o iFood e ainda nao ha confirmacao). */
  link: "ver-se-chegou" | null;
  /** A conexao do link (a pagina dela, no Cardapio). */
  conexao: string | null;
  pontos: PontosDoAlcance;
};

export type ProdutoDoAlcance = Pick<Product, "id" | "name"> &
  Partial<Pick<Product, "category" | "categoryId" | "kitchenStationId" | "modifierGroups" | "isActive">>;
export type GrupoDoAlcance = Pick<ModifierGroup, "id" | "name"> & Partial<Pick<ModifierGroup, "builderRole" | "modifiers">>;
export type ConexaoDoAlcance = Pick<ConexaoDaCasa, "publicId" | "provedor" | "papel" | "loja">;

export type CtxDoAlcance = {
  conexoes: readonly ConexaoDoAlcance[];
  produtos: readonly ProdutoDoAlcance[];
  /** Os nomes das lojas onde o produto vende (duas ou mais: a frase nomeia as lojas). */
  lojasDoProduto: (produto: ProdutoDoAlcance) => readonly string[];
  /**
   * O preco proprio do produto no iFood, em centavos; null quando vale o da
   * loja; undefined quando nao se sabe (a consulta nao voltou, falhou, ou a
   * permissao nao deixa ler).
   */
  precosDoCanal: (produtoId: string) => number | null | undefined;
  dinheiro: (centavos: number) => string;
  /** "na Caserita e na Dom Vitorio": as lojas ja com o artigo, juntas no idioma da tela. */
  juntarLojas: (lojas: readonly string[]) => string;
  /** Junta nomes no idioma da tela ("Sabores Grande e Sabores Broto"). */
  juntar?: (itens: readonly string[]) => string;
  grupos?: ReadonlyMap<string, GrupoDoAlcance>;
  /** O nome curto da lista de sabores ("Grande"). */
  nomeDaLista?: (grupoId: string) => string | null;
  /** Nome de cada praca, pelo id. */
  pracas?: ReadonlyMap<string, string>;
  /** Os produtos em "Peca tambem" (configuracao da loja). */
  pecaTambem?: ReadonlySet<string>;
};

/* As chaves, por extenso (o contrato da casa confere cada literal). */
const T = {
  pausa: "cardapio.casa.coluna.alcance.pausa",
  volta: "cardapio.casa.coluna.alcance.volta",
  preco: "cardapio.casa.coluna.alcance.preco",
  nome: "cardapio.casa.coluna.alcance.nome",
  descricao: "cardapio.casa.coluna.alcance.descricao",
  foto: "cardapio.casa.coluna.alcance.foto",
  galeria: "cardapio.casa.coluna.alcance.galeria",
  video: "cardapio.casa.coluna.alcance.video",
  precoDeAntes: "cardapio.casa.coluna.alcance.precoDeAntes",
  etiquetas: "cardapio.casa.coluna.alcance.etiquetas",
  tempo: "cardapio.casa.coluna.alcance.tempo",
  praca: "cardapio.casa.coluna.alcance.praca",
  pracaPadrao: "cardapio.casa.coluna.alcance.pracaPadrao",
  categoria: "cardapio.casa.coluna.alcance.categoria",
  soRestaurante: "cardapio.casa.coluna.alcance.soRestaurante",
  tipo: "cardapio.casa.coluna.alcance.tipo",
  meioAMeio: "cardapio.casa.coluna.alcance.meioAMeio",
  soInteira: "cardapio.casa.coluna.alcance.soInteira",
  tirar: "cardapio.casa.coluna.alcance.tirar",
  deVolta: "cardapio.casa.coluna.alcance.deVolta",
  deVoltaVendendo: "cardapio.casa.coluna.alcance.deVoltaVendendo",
  outro: "cardapio.casa.coluna.alcance.outro",
  lojasPausa: "cardapio.casa.coluna.alcance.lojas.pausa",
  lojasVolta: "cardapio.casa.coluna.alcance.lojas.volta",
  lojasPreco: "cardapio.casa.coluna.alcance.lojas.preco",
  lojasNome: "cardapio.casa.coluna.alcance.lojas.nome",
  lojasDescricao: "cardapio.casa.coluna.alcance.lojas.descricao",
  lojasFoto: "cardapio.casa.coluna.alcance.lojas.foto",
  lotePausa: "cardapio.casa.coluna.alcance.lote.pausa",
  loteVolta: "cardapio.casa.coluna.alcance.lote.volta",
  lotePreco: "cardapio.casa.coluna.alcance.lote.preco",
  loteTirar: "cardapio.casa.coluna.alcance.lote.tirar",
  loteDeVolta: "cardapio.casa.coluna.alcance.lote.deVolta",
  loteCategoria: "cardapio.casa.coluna.alcance.lote.categoria",
  lotePraca: "cardapio.casa.coluna.alcance.lote.praca",
  loteTempo: "cardapio.casa.coluna.alcance.lote.tempo",
  opcaoPausa: "cardapio.casa.coluna.alcance.opcao.pausa",
  opcaoVolta: "cardapio.casa.coluna.alcance.opcao.volta",
  opcaoPreco: "cardapio.casa.coluna.alcance.opcao.preco",
  opcaoOutro: "cardapio.casa.coluna.alcance.opcao.outro",
  opcaoSemProduto: "cardapio.casa.coluna.alcance.opcao.semProduto",
  saborClassica: "cardapio.casa.coluna.alcance.sabor.classica",
  saborDaCasa: "cardapio.casa.coluna.alcance.sabor.daCasa",
  saborEspecial: "cardapio.casa.coluna.alcance.sabor.especial",
  categoriaLigada: "cardapio.casa.coluna.alcance.categoriaLigada",
  categoriaDesligada: "cardapio.casa.coluna.alcance.categoriaDesligada",
  categoriaOutro: "cardapio.casa.coluna.alcance.categoriaOutro",
  ordemDasCategorias: "cardapio.casa.coluna.alcance.ordemDasCategorias",
  pracaLigada: "cardapio.casa.coluna.alcance.pracaLigada",
  pracaDesligada: "cardapio.casa.coluna.alcance.pracaDesligada",
  pracaOutro: "cardapio.casa.coluna.alcance.pracaOutro",
  grupo: "cardapio.casa.coluna.alcance.grupo",
  pecaTambem: "cardapio.casa.coluna.alcance.pecaTambem",
  canalPausaEnviada: "cardapio.casa.coluna.alcance.canal.pausaEnviada",
  canalVoltaEnviada: "cardapio.casa.coluna.alcance.canal.voltaEnviada",
  canalPrecoEnviado: "cardapio.casa.coluna.alcance.canal.precoEnviado",
  canalLotePausaEnviada: "cardapio.casa.coluna.alcance.canal.lote.pausaEnviada",
  canalLoteVoltaEnviada: "cardapio.casa.coluna.alcance.canal.lote.voltaEnviada",
  canalLotePrecoEnviado: "cardapio.casa.coluna.alcance.canal.lote.precoEnviado",
  canalLotePrecoProprio: "cardapio.casa.coluna.alcance.canal.lote.precoProprio",
  canalOpcaoPausaEnviada: "cardapio.casa.coluna.alcance.canal.opcao.pausaEnviada",
  canalOpcaoVoltaEnviada: "cardapio.casa.coluna.alcance.canal.opcao.voltaEnviada",
  canalOpcaoPrecoEnviado: "cardapio.casa.coluna.alcance.canal.opcao.precoEnviado",
  canalPausaPeloApp: "cardapio.casa.coluna.alcance.canal.pausaPeloApp",
  canalVoltaPeloApp: "cardapio.casa.coluna.alcance.canal.voltaPeloApp",
  canalPrecoPeloApp: "cardapio.casa.coluna.alcance.canal.precoPeloApp",
  canalOpcaoPeloApp: "cardapio.casa.coluna.alcance.canal.opcaoPeloApp",
  canalPrecoProprio: "cardapio.casa.coluna.alcance.canal.precoProprio",
  canalQuandoPublicar: "cardapio.casa.coluna.alcance.canal.quandoPublicar",
  canalAoPublicar: "cardapio.casa.coluna.alcance.canal.aoPublicar",
  canalSoPeloApp: "cardapio.casa.coluna.alcance.canal.soPeloApp",
  canalCategoriaNoIfood: "cardapio.casa.coluna.alcance.canal.categoriaNoIfood",
  canalFotoNa99: "cardapio.casa.coluna.alcance.canal.fotoNa99",
  canalMeioAMeioNa99: "cardapio.casa.coluna.alcance.canal.meioAMeioNa99",
} as const;

/* A frase do iFood vem quando ha conexao que publica ou que so recebe pedidos. */
const temFraseDoIfood = (papel: string | null | undefined): boolean => papel === "publica" || papel === "so-pedidos";

/* ---------- os pontos ---------- */

type Forma3 = readonly [FormaDoPonto, FormaDoPonto, FormaDoPonto];
const C: FormaDoPonto = "cheio";
const A: FormaDoPonto = "apagado";

/** Loja, balcao e cozinha por tipo de mudanca: quem passa a mostrar a mudanca. */
const NA_CASA: Readonly<Record<TipoDoAlcance, Forma3>> = {
  pausa: [C, C, A],
  volta: [C, C, A],
  preco: [C, C, A],
  nome: [C, C, C],
  descricao: [C, A, A],
  foto: [C, C, A],
  galeria: [C, A, A],
  video: [C, A, A],
  precoDeAntes: [C, A, A],
  etiquetas: [C, A, A],
  tempo: [A, A, C],
  praca: [A, A, C],
  categoria: [C, C, A],
  soRestaurante: [A, A, A],
  tipo: [A, A, A],
  meioAMeio: [C, C, C],
  soInteira: [C, C, C],
  tirar: [C, C, A],
  deVolta: [C, C, A],
  deVoltaVendendo: [C, C, A],
  outro: [C, C, A],
  opcaoPausa: [C, C, A],
  opcaoVolta: [C, C, A],
  opcaoPreco: [C, C, A],
  opcaoOutro: [C, C, A],
  sabor: [C, C, A],
  categoriaLigada: [C, C, A],
  categoriaDesligada: [C, C, A],
  categoriaOutro: [C, A, A],
  ordemDasCategorias: [C, C, A],
  pracaLigada: [C, C, C],
  pracaDesligada: [C, C, C],
  pracaOutro: [A, A, C],
  grupo: [C, C, A],
};

/** Todos apagados: nada mudou nesta visita. */
export const PONTOS_APAGADOS: PontosDoAlcance = { loja: A, balcao: A, cozinha: A, ifood: A, "99food": A };

function pontosDe(tipo: TipoDoAlcance, ifood: FormaDoPonto, noventa: FormaDoPonto): PontosDoAlcance {
  const [loja, balcao, cozinha] = NA_CASA[tipo];
  return { loja, balcao, cozinha, ifood, "99food": noventa };
}

/* ---------- os canais que recebem ---------- */

type Canais = {
  /** O iFood que vende o que mudou: publica, so recebe pedidos, ou nenhum. */
  ifood: "publica" | "so-pedidos" | null;
  /** A conexao do "Ver se chegou" (a que publica; senao a primeira). */
  conexao: string | null;
  /** Ha 99Food que vende o que mudou. */
  noventa: boolean;
};

/**
 * Os canais que recebem o que mudou: as conexoes que rodam (publicam ou so
 * recebem pedidos) e cuja loja vende algum dos produtos. A conexao com erro
 * ou desconectada nao recebe nada e nao entra na frase.
 */
export function canaisQueRecebem(produtos: readonly ProdutoDoAlcance[], conexoes: readonly ConexaoDoAlcance[]): Canais {
  const vendem = conexoes.filter(
    (conexao) =>
      (conexao.papel === "publica" || conexao.papel === "so-pedidos") &&
      produtos.some((produto) => productInBrand(produto, storeOfSaved(conexao.loja))),
  );
  const ifood = vendem.filter((conexao) => conexao.provedor === "ifood");
  const publica = ifood.find((conexao) => conexao.papel === "publica") ?? null;
  return {
    ifood: publica ? "publica" : ifood.length ? "so-pedidos" : null,
    conexao: (publica ?? ifood[0])?.publicId ?? null,
    noventa: vendem.some((conexao) => conexao.provedor === "99food"),
  };
}

/**
 * As conexoes do iFood que publicam o cardapio e cuja loja vende algum dos
 * produtos, na ordem da lista de conexoes: para onde um lote de Produtos foi
 * de fato. O "Ver se chegou" do lote vai direto quando e uma so e pergunta
 * "Qual iFood?" quando sao varias (o lote de "Todas as marcas" com produtos
 * de duas lojas); sem nenhuma, nao ha o que ver. A mesma regra de loja de
 * `canaisQueRecebem` (a coluna), nunca a primeira conexao da lente.
 */
export function conexoesQuePublicam<C extends ConexaoDoAlcance>(produtos: readonly ProdutoDoAlcance[], conexoes: readonly C[]): C[] {
  return conexoes.filter(
    (conexao) =>
      conexao.provedor === "ifood" &&
      conexao.papel === "publica" &&
      produtos.some((produto) => productInBrand(produto, storeOfSaved(conexao.loja))),
  );
}

/* ---------- as faixas da loja (copia de apps/menu/src/state/pizza-builder.ts `priceBands`) ---------- */

export type FaixaDoSabor = "classica" | "daCasa" | "especial";
const ORDEM_DAS_FAIXAS: readonly FaixaDoSabor[] = ["classica", "daCasa", "especial"];

/**
 * A faixa de cada sabor pelo preco, como a loja agrupa o trilho: ate R$ 3
 * acima do mais barato, ate R$ 13 acima, e o resto. Faixa de um sabor so se
 * junta a vizinha de baixo (a de cima, quando e a primeira). A loja conta o
 * preco da pizza com o sabor; com o preco base igual para todos, a conta com o
 * preco do sabor da as mesmas faixas.
 */
export function faixasDosSabores(precos: readonly { id: string; centavos: number }[]): Map<string, FaixaDoSabor> {
  const saida = new Map<string, FaixaDoSabor>();
  if (!precos.length) return saida;
  const menor = Math.min(...precos.map((item) => item.centavos));
  const faixaDe = (centavos: number): FaixaDoSabor => (centavos <= menor + 300 ? "classica" : centavos <= menor + 1300 ? "daCasa" : "especial");
  let grupos = ORDEM_DAS_FAIXAS.map((faixa) => ({ faixa, itens: precos.filter((item) => faixaDe(item.centavos) === faixa) })).filter(
    (grupo) => grupo.itens.length > 0,
  );
  while (grupos.length > 1) {
    const sozinho = grupos.findIndex((grupo) => grupo.itens.length === 1);
    if (sozinho < 0) break;
    const destino = sozinho > 0 ? sozinho - 1 : 1;
    const juntos = new Set([...grupos[destino].itens, ...grupos[sozinho].itens]);
    grupos[destino] = { faixa: grupos[destino].faixa, itens: precos.filter((item) => juntos.has(item)) };
    grupos = grupos.filter((_, indice) => indice !== sozinho);
  }
  for (const grupo of grupos) for (const item of grupo.itens) saida.set(item.id, grupo.faixa);
  return saida;
}

const FRASE_DA_FAIXA: Readonly<Record<FaixaDoSabor, string>> = {
  classica: T.saborClassica,
  daCasa: T.saborDaCasa,
  especial: T.saborEspecial,
};

/** A faixa nova do sabor, quando o preco o tirou da faixa de antes (senao null). */
function faixaNova(grupo: GrupoDoAlcance | undefined, opcao: string, antes: number, depois: number): FaixaDoSabor | null {
  if (!grupo || !grupo.modifiers || !isFlavorGroup(grupo as ModifierGroup)) return null;
  const ativos = grupo.modifiers.filter((item) => item.isActive !== false);
  if (!ativos.some((item) => item.id === opcao)) return null;
  const com = (centavos: number) => ativos.map((item) => ({ id: item.id, centavos: item.id === opcao ? centavos : item.priceCents }));
  const faixaAntes = faixasDosSabores(com(antes)).get(opcao) ?? null;
  const faixaDepois = faixasDosSabores(com(depois)).get(opcao) ?? null;
  return faixaDepois && faixaDepois !== faixaAntes ? faixaDepois : null;
}

/* ---------- o nome curto ---------- */

const PARENTESES = /\s*\([^)]*\)/g;
/*
 * PRECO_NO_FIM e DIGITO_COLADO sao COPIAS das expressoes de `partesDoNome`
 * (espelho/espelho-regras.ts), com os acentos em escape de 2 digitos: as duas
 * andam JUNTO com ela. Se a regra da loja mudar la, `umaVoltaDaLoja` segue a
 * nova e `voltaSemParenteses` ficaria na velha; o teste "as copias do nome
 * curto andam junto com partesDoNome" (cardapio-casa-coluna.test.mjs) compara
 * o texto das duas e cai. Quando espelho-regras.ts exportar as expressoes,
 * importar de la no lugar das copias.
 */
const PRECO_NO_FIM = /\s+(?:por|a)\s+(?:apenas\s+|s[o\xf3]\s+)?(?:R\$\s?)?\d[\d.]*(?:,\d{2})?\s*$/i;
const DIGITO_COLADO = /(\d)(?=[A-Z\xc0-\xda][a-z\xe0-\xfa])/g;
const espacosSimples = (texto: string) => texto.replace(/\s+/g, " ").trim();

/** Uma volta da regra da loja: o principal sem o detalhe nem os parenteses. */
function umaVoltaDaLoja(nome: string): string {
  const curto = espacosSimples(partesDoNome(nome).principal.replace(PARENTESES, ""));
  return curto || espacosSimples(nome);
}

/*
 * Tira o preco do fim so quando ele e um so: "X a 2 por 5" leva dois, e
 * tirar um deixaria o outro para a volta seguinte (que daria "X"). Os dois
 * ficam, e o nome nao encolhe de volta em volta.
 */
function semOPrecoDoFim(texto: string): string {
  const sem = texto.replace(PRECO_NO_FIM, "");
  return sem !== texto && PRECO_NO_FIM.test(sem) ? texto : sem;
}

/** A volta que repete ate parar: os passos de `partesDoNome` sobre o nome ja sem parenteses. */
function voltaSemParenteses(texto: string): string {
  const [principal] = semOPrecoDoFim(texto.replace(/ -$/, ""))
    .replace(DIGITO_COLADO, "$1 ")
    .split(" - ");
  return espacosSimples(principal ?? "");
}

/**
 * O nome curto de um produto, o que a frase de alcance escreve (a conceito
 * 4.9 escreve "Pizza Tradicional Grande" para a "Pizza Tradicional Grande (8
 * pedacos) - 1 ou 2 sabores"): o principal da loja (`partesDoNome`, sem o
 * detalhe depois do " - " nem o "por R$" do fim), sem os parenteses e com os
 * espacos simples. Sem sobra, o nome como veio.
 * IDEMPOTENTE (nomeCurto(nomeCurto(x)) === nomeCurto(x)): quem ja passa o
 * nome curto recebe o mesmo nome. Uma volta da regra da loja basta quando o
 * que ela devolve ja e estavel (todo nome real da bancada) e fica como era.
 * Quando nao e (os parenteses saiam depois do "por 5": "Coca por 5 (lata)"
 * dava "Coca por 5", e a volta seguinte, "Coca"), os parenteses saem antes e
 * os passos repetem ate parar, sem tirar dois precos do fim.
 */
export function nomeCurto(nome: string): string {
  const umaVolta = umaVoltaDaLoja(nome);
  if (umaVoltaDaLoja(umaVolta) === umaVolta) return umaVolta;
  let atual = espacosSimples(nome.replace(PARENTESES, ""));
  /* Cada volta so encurta (depois da primeira): o teto e so guarda. */
  for (let volta = 0; volta < 32; volta += 1) {
    const proxima = voltaSemParenteses(atual);
    if (proxima === atual) break;
    atual = proxima;
  }
  return atual || espacosSimples(nome);
}

/**
 * O nome curto de uma lista de sabores, para a frase ("na Grande"): o nome do
 * produto que usa a lista, sem o que todos os produtos de pizza tem em comum
 * ("Pizza Tradicional") e sem os parenteses ("(8 pedacos)"). Sem produto, o
 * nome do grupo.
 */
export function nomeCurtoDaLista(
  grupoId: string,
  produtos: readonly ProdutoDoAlcance[],
  grupos: ReadonlyMap<string, GrupoDoAlcance>,
): string | null {
  const usaGrupo = (produto: ProdutoDoAlcance, id: string) =>
    (produto.modifierGroups ?? []).some((vinculo) => (vinculo.modifierGroup?.id ?? vinculo.modifierGroupId) === id);
  const usam = produtos.filter((produto) => produto.isActive !== false && usaGrupo(produto, grupoId));
  if (!usam.length) return grupos.get(grupoId)?.name ?? null;
  const deSabores = produtos.filter(
    (produto) =>
      produto.isActive !== false &&
      (produto.modifierGroups ?? []).some((vinculo) => {
        const grupo = grupos.get(vinculo.modifierGroup?.id ?? vinculo.modifierGroupId);
        return Boolean(grupo && isFlavorGroup(grupo as ModifierGroup));
      }),
  );
  const nomes = deSabores.map((produto) => nomeCurto(produto.name));
  const nome = nomeCurto(usam[0].name);
  /* O prefixo comum vem em palavras (e sem caixa nem acento): corta pelas palavras. */
  const comum = nomes.includes(nome) ? commonPrefix(nomes) : "";
  const curto = comum ? nome.split(" ").slice(comum.split(" ").length).join(" ") : nome;
  return curto || nome || grupos.get(grupoId)?.name || null;
}

/* ---------- o tipo da mudanca ---------- */

/** O tipo de uma mudanca de produto pelo que ela gravou. */
export function tipoDaMudanca(kind: HistoryEntry["kind"], depois: Change): TipoDoAlcance {
  if (kind === "availability") return depois.isAvailable ? "volta" : "pausa";
  if (kind === "price") return "preco";
  if (kind === "description") return "descricao";
  if (kind === "image") return "foto";
  if (kind === "builder") return depois.builderKind === "HALF_AND_HALF" ? "meioAMeio" : "soInteira";
  if ("isActive" in depois) return depois.isActive === false ? "tirar" : depois.isAvailable === false ? "deVolta" : "deVoltaVendendo";
  if ("isAvailable" in depois) return depois.isAvailable ? "volta" : "pausa";
  if ("priceCents" in depois) return "preco";
  if ("name" in depois) return "nome";
  if ("description" in depois) return "descricao";
  if ("imageUrl" in depois) return "foto";
  if ("galleryImageUrls" in depois) return "galeria";
  if ("videoUrl" in depois) return "video";
  if ("compareAtCents" in depois) return "precoDeAntes";
  if ("tags" in depois) return "etiquetas";
  if ("preparationTimeMinutes" in depois) return "tempo";
  if ("kitchenStationId" in depois) return "praca";
  if ("categoryId" in depois) return "categoria";
  if ("builderKind" in depois) return depois.builderKind === "HALF_AND_HALF" ? "meioAMeio" : "soInteira";
  if ("sku" in depois || "costCents" in depois) return "soRestaurante";
  if ("type" in depois) return "tipo";
  return "outro";
}

const ACAO_INVERSA: Readonly<Record<BulkAction, BulkAction>> = {
  pause: "resume",
  resume: "pause",
  deactivate: "restore",
  restore: "deactivate",
  price: "price",
  category: "category",
  station: "station",
  prep: "prep",
};

/** O que o Desfazer fez: a mesma mudanca, com o antes e o depois trocados. */
export function mudancaDesfeita(entrada: HistoryEntry): HistoryEntry {
  if (entrada.bulk) {
    return {
      ...entrada,
      bulk: {
        ...entrada.bulk,
        action: ACAO_INVERSA[entrada.bulk.action],
        items: entrada.bulk.items.map((item) => ({ ...item, before: item.after, after: item.before })),
      },
    };
  }
  if (entrada.catalog) {
    return {
      ...entrada,
      catalog: { ...entrada.catalog, items: entrada.catalog.items.map((item) => ({ ...item, before: item.after, after: item.before })) },
    };
  }
  return { ...entrada, before: entrada.after, after: entrada.before };
}

/* ---------- as frases ---------- */

type Montagem = {
  tipo: TipoDoAlcance;
  frase: CasaTexto;
  depois: CasaTexto[];
  link: boolean;
  conexao: string | null;
  ifood: FormaDoPonto;
  noventa: FormaDoPonto;
};

function pronto(m: Montagem): Alcance {
  return {
    tipo: m.tipo,
    frase: m.frase,
    depois: m.depois,
    link: m.link ? "ver-se-chegou" : null,
    conexao: m.link ? m.conexao : null,
    pontos: pontosDe(m.tipo, m.ifood, m.noventa),
  };
}

function produtoDe(id: string, nome: string, ctx: CtxDoAlcance): ProdutoDoAlcance {
  return ctx.produtos.find((produto) => produto.id === id) ?? { id, name: nome };
}

/** Uma mudanca num produto so (a chave, o preco, um campo, a foto...). */
function doProduto(entrada: { id: string; nome: string; kind: HistoryEntry["kind"]; depois: Change }, ctx: CtxDoAlcance): Alcance {
  const produto = produtoDe(entrada.id, entrada.nome, ctx);
  const nome = nomeCurto(entrada.nome || produto.name);
  const tipo = tipoDaMudanca(entrada.kind, entrada.depois);
  const lojas = ctx.lojasDoProduto(produto);
  const varias = lojas.length >= 2;
  const emLojas = varias ? ctx.juntarLojas(lojas) : "";
  const canais = canaisQueRecebem([produto], ctx.conexoes);
  const m: Montagem = { tipo, frase: { key: T.outro, params: { nome } }, depois: [], link: false, conexao: canais.conexao, ifood: A, noventa: A };
  const base = (umaLoja: string, emVarias: string, extra: Record<string, string | number> = {}) =>
    varias ? { key: emVarias, params: { nome, lojas: emLojas, ...extra } } : { key: umaLoja, params: { nome, ...extra } };

  switch (tipo) {
    case "pausa":
    case "volta": {
      m.frase = tipo === "pausa" ? base(T.pausa, T.lojasPausa) : base(T.volta, T.lojasVolta);
      /* "Peca tambem" so quando nao vem a frase do iFood: a linha inteira
         nunca passa de 2 linhas (regra do dono). */
      if (tipo === "pausa" && ctx.pecaTambem?.has(produto.id) && !temFraseDoIfood(canais.ifood)) m.depois.push({ key: T.pecaTambem });
      if (canais.ifood === "publica") {
        m.depois.push({ key: tipo === "pausa" ? T.canalPausaEnviada : T.canalVoltaEnviada });
        /* Com as lojas nomeadas a linha nao tem lugar para o atalho. */
        m.link = !varias;
        m.ifood = "vazado";
      } else if (canais.ifood === "so-pedidos") {
        m.depois.push({ key: tipo === "pausa" ? T.canalPausaPeloApp : T.canalVoltaPeloApp });
      }
      break;
    }
    case "preco": {
      const preco = ctx.dinheiro(entrada.depois.priceCents ?? 0);
      m.frase = base(T.preco, T.lojasPreco, { preco });
      /* undefined: nao se sabe se o iFood tem preco proprio. O servidor so
         manda o preco a quem nao tem; sem saber, a frase nao fala de envio. */
      const proprio = canais.ifood ? ctx.precosDoCanal(produto.id) : null;
      if (canais.ifood && typeof proprio === "number") {
        m.depois.push({ key: T.canalPrecoProprio, params: { preco: ctx.dinheiro(proprio) } });
      } else if (canais.ifood === "so-pedidos") {
        m.depois.push({ key: T.canalPrecoPeloApp });
      } else if (canais.ifood === "publica" && proprio === null) {
        m.depois.push({ key: T.canalPrecoEnviado });
        m.link = !varias;
        m.ifood = "vazado";
      }
      break;
    }
    case "nome": {
      m.frase = base(T.nome, T.lojasNome);
      if (canais.ifood === "publica") {
        m.depois.push({ key: T.canalQuandoPublicar });
        m.ifood = "vazado";
      } else if (canais.ifood === "so-pedidos") {
        m.depois.push({ key: T.canalSoPeloApp });
      }
      break;
    }
    case "descricao": {
      m.frase = base(T.descricao, T.lojasDescricao);
      if (canais.ifood === "publica") {
        m.depois.push({ key: T.canalQuandoPublicar });
        m.ifood = "vazado";
      }
      break;
    }
    case "foto": {
      m.frase = base(T.foto, T.lojasFoto);
      /* Com a frase da 99Food depois, a do iFood vem na forma curta ("ao
         publicar"): a linha inteira cabe em 2 linhas. */
      if (canais.ifood) {
        m.depois.push({ key: canais.noventa ? T.canalAoPublicar : T.canalQuandoPublicar });
        if (canais.ifood === "publica") m.ifood = "vazado";
      }
      if (canais.noventa) {
        m.depois.push({ key: T.canalFotoNa99 });
        m.noventa = "tracejado";
      }
      break;
    }
    case "meioAMeio":
    case "soInteira": {
      m.frase = { key: tipo === "meioAMeio" ? T.meioAMeio : T.soInteira, params: { nome } };
      const na99 = tipo === "meioAMeio" && canais.noventa;
      if (canais.ifood === "publica") {
        m.depois.push({ key: na99 ? T.canalAoPublicar : T.canalQuandoPublicar });
        m.ifood = "vazado";
      }
      if (na99) {
        m.depois.push({ key: T.canalMeioAMeioNa99 });
        m.noventa = "tracejado";
      }
      break;
    }
    case "praca": {
      const praca = entrada.depois.kitchenStationId ? (ctx.pracas?.get(entrada.depois.kitchenStationId) ?? null) : null;
      m.frase = praca ? { key: T.praca, params: { nome, praca } } : { key: T.pracaPadrao, params: { nome } };
      break;
    }
    default:
      m.frase = { key: T[tipo as keyof typeof T] ?? T.outro, params: { nome } };
  }
  return pronto(m);
}

const DA_ACAO: Readonly<Record<BulkAction, TipoDoAlcance>> = {
  pause: "pausa",
  resume: "volta",
  deactivate: "tirar",
  restore: "deVolta",
  price: "preco",
  category: "categoria",
  station: "praca",
  prep: "tempo",
};

/** O que o lote gravou num produto, como mudanca de um produto so. */
function mudancaDoItem(acao: BulkAction, depois: Change): { kind: HistoryEntry["kind"]; depois: Change } {
  if (acao === "pause" || acao === "resume") return { kind: "availability", depois: { isAvailable: acao === "resume" } };
  if (acao === "deactivate") return { kind: "active", depois: { isActive: false } };
  if (acao === "restore") return { kind: "active", depois: { isActive: true, isAvailable: false } };
  if (acao === "price") return { kind: "price", depois };
  return { kind: "field", depois };
}

/** Um lote: o primeiro nome e "e mais N" (um produto so vira a frase do produto). */
function doLote(lote: BulkInfo, ctx: CtxDoAlcance): Alcance | null {
  const itens = lote.items;
  if (!itens.length) return null;
  const [primeiro] = itens;
  if (itens.length === 1) {
    const mudanca = mudancaDoItem(lote.action, primeiro.after);
    return doProduto({ id: primeiro.productId, nome: primeiro.productName, ...mudanca }, ctx);
  }
  const tipo = DA_ACAO[lote.action];
  const nome = nomeCurto(primeiro.productName);
  const count = itens.length - 1;
  const produtos = itens.map((item) => produtoDe(item.productId, item.productName, ctx));
  const canais = canaisQueRecebem(produtos, ctx.conexoes);
  const m: Montagem = { tipo, frase: { key: T.outro, params: { nome } }, depois: [], link: false, conexao: canais.conexao, ifood: A, noventa: A };
  /* O lote nunca leva o atalho nem o "Peca tambem" (regra das 2 linhas): o
     "Ver se chegou" do lote mora na linha do resultado, no palco. */
  const enviado = (chave: string) => {
    m.depois.push({ key: chave });
    m.ifood = "vazado";
  };
  switch (lote.action) {
    case "pause":
      m.frase = { key: T.lotePausa, params: { nome, count } };
      if (canais.ifood === "publica") enviado(T.canalLotePausaEnviada);
      else if (canais.ifood === "so-pedidos") m.depois.push({ key: T.canalPausaPeloApp });
      break;
    case "resume":
      m.frase = { key: T.loteVolta, params: { nome, count } };
      if (canais.ifood === "publica") enviado(T.canalLoteVoltaEnviada);
      else if (canais.ifood === "so-pedidos") m.depois.push({ key: T.canalVoltaPeloApp });
      break;
    case "price": {
      m.frase = { key: T.lotePreco, params: { nome, count } };
      if (canais.ifood === "so-pedidos") {
        m.depois.push({ key: T.canalPrecoPeloApp });
      } else if (canais.ifood === "publica") {
        /* O preco so vai a quem nao tem preco proprio no iFood. Enviado so
           quando se sabe de todos e nenhum tem; com algum preco proprio, a
           frase diz que esses nao mudam; sem saber de algum, nada do iFood. */
        const proprios = produtos.map((produto) => ctx.precosDoCanal(produto.id));
        if (proprios.some((preco) => preco === undefined)) break;
        if (proprios.some((preco) => typeof preco === "number")) m.depois.push({ key: T.canalLotePrecoProprio });
        else enviado(T.canalLotePrecoEnviado);
      }
      break;
    }
    case "deactivate":
      m.frase = { key: T.loteTirar, params: { nome, count } };
      break;
    case "restore":
      m.frase = { key: T.loteDeVolta, params: { nome, count } };
      break;
    case "category":
      m.frase = { key: T.loteCategoria, params: { nome, count } };
      break;
    case "station":
      m.frase = { key: T.lotePraca, params: { nome, count, praca: lote.target ?? "" } };
      break;
    case "prep":
      m.frase = { key: T.loteTempo, params: { nome, count } };
      break;
  }
  return pronto(m);
}

function numero(valor: unknown): number | null {
  return typeof valor === "number" && Number.isFinite(valor) ? valor : null;
}

/** Uma opcao (borda, adicional, sabor): o nome dela, os produtos que usam o grupo. */
function daOpcao(itens: readonly CatalogItem[], ctx: CtxDoAlcance): Alcance {
  const [item] = itens;
  const nome = item.name;
  const idsDosGrupos = [...new Set(itens.map((outro) => outro.groupId).filter((id): id is string => Boolean(id)))];
  const nomesDosGrupos = idsDosGrupos.map((id) => ctx.grupos?.get(id)?.name).filter((valor): valor is string => Boolean(valor));
  const grupo = nomesDosGrupos.length > 1 && ctx.juntar ? ctx.juntar(nomesDosGrupos) : (nomesDosGrupos[0] ?? "");
  const usam = ctx.produtos.filter(
    (produto) =>
      produto.isActive !== false &&
      (produto.modifierGroups ?? []).some((vinculo) => idsDosGrupos.includes(vinculo.modifierGroup?.id ?? vinculo.modifierGroupId)),
  );
  const count = usam.length;
  const depois = item.after;
  const tipo: TipoDoAlcance =
    "isActive" in depois ? (depois.isActive === false ? "opcaoPausa" : "opcaoVolta") : "priceCents" in depois ? "opcaoPreco" : "opcaoOutro";
  const canais = canaisQueRecebem(usam, ctx.conexoes);
  const m: Montagem = { tipo, frase: { key: T.opcaoOutro, params: { nome, count, grupo } }, depois: [], link: false, conexao: canais.conexao, ifood: A, noventa: A };

  if (tipo === "opcaoPreco" && itens.length === 1 && item.groupId) {
    const antes = numero(item.before.priceCents);
    const agora = numero(depois.priceCents);
    const faixa = antes !== null && agora !== null ? faixaNova(ctx.grupos?.get(item.groupId), item.id, antes, agora) : null;
    if (faixa && agora !== null) {
      const lista = ctx.nomeDaLista?.(item.groupId) ?? grupo;
      return pronto({ ...m, tipo: "sabor", frase: { key: FRASE_DA_FAIXA[faixa], params: { nome, preco: ctx.dinheiro(agora), lista } } });
    }
  }
  if (!count) return pronto({ ...m, frase: { key: T.opcaoSemProduto, params: { nome, grupo } } });

  const enviado = (chave: string) => {
    m.depois.push({ key: chave, params: { grupo } });
    m.link = true;
    m.ifood = "vazado";
  };
  if (tipo === "opcaoPausa" || tipo === "opcaoVolta") {
    m.frase = { key: tipo === "opcaoPausa" ? T.opcaoPausa : T.opcaoVolta, params: { nome, count, grupo } };
    if (canais.ifood === "publica") enviado(tipo === "opcaoPausa" ? T.canalOpcaoPausaEnviada : T.canalOpcaoVoltaEnviada);
    else if (canais.ifood === "so-pedidos") m.depois.push({ key: T.canalOpcaoPeloApp });
  } else if (tipo === "opcaoPreco") {
    m.frase = { key: T.opcaoPreco, params: { nome, count, grupo, preco: ctx.dinheiro(numero(depois.priceCents) ?? 0) } };
    if (canais.ifood === "publica") enviado(T.canalOpcaoPrecoEnviado);
    else if (canais.ifood === "so-pedidos") m.depois.push({ key: T.canalOpcaoPeloApp });
  }
  return pronto(m);
}

/** Categoria, praca ou grupo (o catalogo fora do produto). */
function doCatalogo(itens: readonly CatalogItem[], ctx: CtxDoAlcance): Alcance | null {
  const [item] = itens;
  if (!item) return null;
  if (item.entity === "modifier") return daOpcao(itens, ctx);
  const nome = item.name;
  const depois = item.after;
  /* A nota do historico (o grupo novo, ligar ou desligar o grupo num produto)
     grava `after` vazio: nada mudou na loja por ela, entao a linha fica na nota
     do lugar ou vazia (nunca "regra nova na loja e no balcao" de um grupo que
     ainda nao esta em produto nenhum). */
  if (item.entity === "group" && Object.keys(depois).length === 0) return null;
  const m: Montagem = { tipo: "outro", frase: { key: T.outro, params: { nome } }, depois: [], link: false, conexao: null, ifood: A, noventa: A };
  if (item.entity === "category") {
    if ("isActive" in depois) {
      m.tipo = depois.isActive === false ? "categoriaDesligada" : "categoriaLigada";
      m.frase = { key: depois.isActive === false ? T.categoriaDesligada : T.categoriaLigada, params: { nome } };
      const daCategoria = ctx.produtos.filter((produto) => produto.categoryId === item.id);
      if (depois.isActive === false && canaisQueRecebem(daCategoria, ctx.conexoes).ifood) m.depois.push({ key: T.canalCategoriaNoIfood });
    } else if (itens.length > 1 && itens.every((outro) => outro.entity === "category" && "sortOrder" in outro.after)) {
      m.tipo = "ordemDasCategorias";
      m.frase = { key: T.ordemDasCategorias };
    } else {
      m.tipo = "categoriaOutro";
      m.frase = { key: T.categoriaOutro, params: { nome } };
    }
    return pronto(m);
  }
  if (item.entity === "station") {
    if ("isActive" in depois) {
      m.tipo = depois.isActive === false ? "pracaDesligada" : "pracaLigada";
      m.frase = { key: depois.isActive === false ? T.pracaDesligada : T.pracaLigada, params: { nome } };
    } else {
      m.tipo = "pracaOutro";
      m.frase = { key: T.pracaOutro, params: { nome } };
    }
    return pronto(m);
  }
  m.tipo = "grupo";
  m.frase = { key: T.grupo, params: { nome } };
  return pronto(m);
}

/**
 * A linha de alcance de uma mudanca do historico (plano 2.5). `null` quando
 * nao ha mudanca. A mudanca desfeita diz o que voltou; o Desfazer recusado ou
 * que falhou deixa a frase da mudanca (nada voltou).
 */
export function alcanceDa(entrada: HistoryEntry | null | undefined, ctx: CtxDoAlcance): Alcance | null {
  if (!entrada) return null;
  const mudanca = entrada.status === "done" ? mudancaDesfeita(entrada) : entrada;
  if (mudanca.kind === "catalog") return mudanca.catalog ? doCatalogo(mudanca.catalog.items, ctx) : null;
  if (mudanca.kind === "bulk") return mudanca.bulk ? doLote(mudanca.bulk, ctx) : null;
  return doProduto({ id: mudanca.productId, nome: mudanca.productName, kind: mudanca.kind, depois: mudanca.after }, ctx);
}

/** As chaves que a linha escreve fora das frases (o ponto e o rotulo do atalho). */
export const SEPARADOR_DO_ALCANCE = "cardapio.casa.coluna.alcance.separador";
/* "Ver se chegou >": o "ir" da casa, que abre a pagina da conexao (fica no
   Cardapio, por isso a seta reta; a diagonal e so de atalho para outra tela). */
export const ROTULO_DO_VER_SE_CHEGOU = "cardapio.casa.canais.verSeChegou";

/**
 * A linha de alcance inteira, ja traduzida, como a tela escreve: a frase, as
 * seguintes e, com o atalho, o ponto e o "Ver se chegou >" no fim, separados
 * por um espaco. E o texto do `aria-live` da faixa recolhida e o que a linha
 * aberta mostra (o teste monta as duas e compara com esta conta).
 * `comAtalho`: o atalho so cabe na coluna larga (a caixa de 342); na de 310,
 * na folha do celular e na faixa recolhida a linha vai sem ele (regra das 2
 * linhas; o "Sem confirmacao" da pagina da conexao segue a vista). Sem a
 * conexao, nao ha para onde ir: a linha vai sem o atalho.
 */
export function textoDoAlcance(
  alcance: Alcance | null,
  t: (chave: string, params?: Record<string, string | number>) => string,
  comAtalho = true,
): string {
  if (!alcance) return "";
  const partes = [alcance.frase, ...alcance.depois].map((parte) => t(parte.key, parte.params));
  if (alcance.link && alcance.conexao && comAtalho) partes.push(t(SEPARADOR_DO_ALCANCE), t(ROTULO_DO_VER_SE_CHEGOU));
  return partes.join(" ");
}

/* ---------- a nota do lugar ---------- */

export type NotaDoLugar =
  | { tipo: "previa" }
  | { tipo: "custo" }
  | { tipo: "complementos"; produto: string; nome: string }
  | { tipo: "todas"; loja: string }
  | { tipo: "pizza" }
  | { tipo: "semMarcas" };

/**
 * Sem mudanca nesta visita, a linha mostra a nota do lugar, uma por vez, ou
 * nada (conceito 3.4 e 4.9). A previa do lote vence tudo enquanto a regua esta
 * aberta. So o celular tem nota (os outros objetos dizem tudo sozinhos):
 *   custo         a parte "Custo e nota fiscal" a vista;
 *   complementos  o celular mostra o produto que usa o grupo ("Trocar");
 *   todas         "Todas as marcas": o celular mostra uma loja ("Trocar");
 *   pizza         a pizza meio a meio vira trilho e "Monte sua pizza";
 *   semMarcas     sem branch.manage: cores e capa sao as padrao.
 */
export function notaDoLugar(entrada: {
  objeto: CasaObjeto;
  previa: boolean;
  /** A parte do produto a vista (com o produto aberto). */
  bloco: CasaBlocoId | null;
  grupo: { produto: string; nome: string } | null;
  todas: { loja: string } | null;
  pizza: boolean;
  semMarcas: boolean;
}): NotaDoLugar | null {
  if (entrada.objeto !== "loja") return null;
  if (entrada.previa) return { tipo: "previa" };
  if (entrada.bloco === "custo") return { tipo: "custo" };
  if (entrada.grupo) return { tipo: "complementos", produto: entrada.grupo.produto, nome: entrada.grupo.nome };
  if (entrada.todas) return { tipo: "todas", loja: entrada.todas.loja };
  if (entrada.pizza) return { tipo: "pizza" };
  if (entrada.semMarcas) return { tipo: "semMarcas" };
  return null;
}
