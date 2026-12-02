import type { Category, KitchenStation, Modifier, ModifierGroup, Product } from "../../../../lib/api";
import { buildFlavorMatrix, isFlavorGroup } from "../../../../components/menu/flavor-matrix";
import { fold } from "../../../novo-pedido/model/board-layout";
import { compareShowcase } from "../../model/agrupar";
import { groupsInScope, usedBy } from "../../model/grupos-catalogo";
import type { CasaAreaId, CasaBlocoId, CasaChegada, CasaLugar, CasaTexto } from "../casa-contexto";
import type { ConexaoDaCasa } from "../casa-dados";
import { ATALHOS_DA_LISTA, ATALHOS_PARA_FORA, enderecoDoAtalho, type AtalhoId } from "../casa-fora";
import { destinoDaArea } from "../casa-rota";
import { daLojaDaLente } from "../coluna/ficha";
import { FOCO_DAS_FOTOS, FOCO_DO_ACABOU } from "./focos";
import { palavraDaBusca, textoDaBusca } from "./grafias";

/*
 * A BUSCA DO TRILHO EM CONTA PURA (conceito 4.10; plano 1.3, "busca.ts
 * (puro)"). Monta o indice do que a busca acha, com o texto ja dobrado, e
 * responde a cada termo com os grupos na ordem da conceito: as partes do
 * cardapio (os 7 destinos e os dois lugares que os sinonimos chamam, "O que
 * acabou?" e as fotos dos produtos), PRODUTOS, SABORES, COMPLEMENTOS,
 * CATEGORIAS, PRACAS, NO PRODUTO e EM OUTRAS TELAS. Antes de digitar: os 7
 * destinos e a lista inteira de EM OUTRAS TELAS.
 *
 * A COMPARACAO (a busca de pizzaria): sem acento e sem caixa (`fold`, o
 * mesmo do Novo pedido), palavra por palavra; toda palavra do termo tem de
 * estar no texto do item. As grafias de pizzaria viram uma so dos dois lados
 * (conceito 4.1: mussarela e mucarela, calabreza e calabresa, catupiri e
 * catupiry): o "z" entre vogais e o "s" de sempre, e "calabrezza" continua
 * outra palavra, como no "O que acabou?". O plural acha o singular ("bordas"
 * acha Bordas e Borda de Catupiry; "opcoes", opcao). "Refri" abrange os
 * refrigerantes pelo nome de cada um (o cardapio chama o refrigerante pela
 * marca: Coca-Cola, Kuat, Guarana).
 * O texto de um item do cardapio (produto, sabor, grupo, opcao, categoria,
 * praca) e o nome dele (mais o codigo do produto e o recheio do sabor); o
 * "onde" so explica, nunca casa: "produtos" nao acha todo grupo "em 14
 * produtos". O texto de um item da casa (destino, campo do produto, atalho)
 * e o nome, o onde e as palavras dos sinonimos (conceito 4.10):
 * "modificador", "adicional" e "opcao" no destino Complementos; "estacao" em
 * Producao; "nota", "NCM" e "CFOP" nos codigos fiscais; "esgotar" no "O que
 * acabou?" (o resto do termo vira a busca de la); "foto" nas fotos dos
 * produtos.
 * A ORDEM dentro do grupo: o nome igual ao termo, o nome que comeca com ele,
 * a palavra que comeca com ele, o nome que o contem, as palavras dos
 * sinonimos (e o codigo e o recheio), e por ultimo so o onde ("nota" leva
 * aos codigos fiscais antes da ficha tecnica, que so mora "em Custo e nota
 * fiscal"); no empate, a ordem da loja.
 *
 * A IDA (`idaDaBusca`): o que o Enter e o toque fazem com cada item, no
 * destino dele e com o foco no campo certo (o `data-campo` que a area ja
 * tem): o produto abre (com a serie do "Proximo" pelos achados); o sabor abre
 * Sabores na lista dele com a linha aberta; o grupo e a opcao abrem o detalhe
 * em Complementos; a categoria abre a linha dela em Categorias; a praca vai a
 * Producao com o foco no nome dela. Os campos do produto: com o produto
 * aberto, a parte e o campo dele; sem produto, a busca pede o produto
 * (conceito 4.10: "Escolha o produto. A ficha tecnica fica em Custo e nota
 * fiscal."). So busca: digitar nunca muda nada.
 * Comentario sem acento (catraca de i18n).
 */

export type GrupoDaBusca = "partes" | "produtos" | "sabores" | "complementos" | "categorias" | "pracas" | "noProduto" | "fora";

/** A ordem dos grupos na tela (conceito 4.10), com as partes do cardapio em cima. */
export const ORDEM_DOS_GRUPOS: readonly GrupoDaBusca[] = ["partes", "produtos", "sabores", "complementos", "categorias", "pracas", "noProduto", "fora"];

/** Os campos que moram dentro do produto (o grupo "NO PRODUTO"). */
export type CampoDoProduto =
  | "ficha"
  | "codigos"
  | "custo"
  | "codigo"
  | "precoIfood"
  | "nomeCanais"
  | "tempo"
  | "praca"
  | "tipo"
  | "etiquetas"
  | "precoAntes"
  | "galeria";

/** O texto de uma linha: uma frase do catalogo, ou um nome do cardapio (dado: nunca passa pelo t). */
export type TextoDaBusca = CasaTexto | { nome: string };

/** Para onde cada item leva. */
export type AlvoDaBusca =
  | { tipo: "destino"; area: CasaAreaId }
  | { tipo: "acabou"; termo: string | null }
  | { tipo: "fotos" }
  | { tipo: "produto"; produto: string }
  | { tipo: "sabor"; lista: string; opcao: string }
  | { tipo: "grupo"; grupo: string }
  | { tipo: "opcao"; grupo: string; opcao: string }
  | { tipo: "categoria"; categoria: string }
  | { tipo: "praca"; praca: string }
  | { tipo: "campo"; campo: CampoDoProduto }
  | { tipo: "fora"; atalho: AtalhoId };

export type ItemDaBusca = {
  /** Unico na lista (a chave da linha). */
  id: string;
  grupo: GrupoDaBusca;
  alvo: AlvoDaBusca;
  /** O nome (14/700 na linha). */
  nome: TextoDaBusca;
  /** Onde esta (12/600 embaixo: "sabor em 3 listas"). */
  onde: TextoDaBusca;
};

/** Um destino do trilho como a busca le (as chaves do registro da casa). */
export type AreaDaBusca = { id: CasaAreaId; rotulo: string; pergunta: string };

/** O que a busca procura: o dado da lente, os destinos e o que a pessoa pode ver. */
export type FonteDaBusca = {
  areas: readonly AreaDaBusca[];
  /** Os produtos da lente (`data.products`). */
  produtos: readonly Product[];
  /** As categorias da lente (`data.categories`). */
  categorias: readonly Category[];
  pracas: readonly KitchenStation[];
  gruposPorId: ReadonlyMap<string, ModifierGroup>;
  /** A lente esta numa loja: os grupos sao os que os produtos dela usam (como em Complementos). */
  naLoja: boolean;
  /**
   * O que a permissao tira (conceito 4.11): sem estoque, a ficha tecnica; sem
   * ver as configuracoes, os codigos fiscais; sem mudar as configuracoes
   * (settings.manage), o preco e o nome por canal, porque sem ela a parte
   * Canais do produto so mostra a nota (BlocoCanaisDoProduto) e a lista das
   * conexoes nem e lida (useConexoes): a busca nao leva a um beco.
   */
  pode: { verEstoque: boolean; verConfig: boolean; editarConfig: boolean };
};

/* ---------- a palavra como a busca compara (as grafias moram em grafias.ts) ---------- */

export { palavraDaBusca, textoDaBusca };

/** As formas que a palavra do termo procura: ela e o singular ("bordas", "borda"; "opcoes", "opcao"). */
function formasDe(palavra: string): string[] {
  const formas = [palavra];
  if (palavra.length > 4 && palavra.endsWith("oes")) formas.push(`${palavra.slice(0, -3)}ao`);
  if (palavra.length > 4 && palavra.endsWith("ais")) formas.push(`${palavra.slice(0, -3)}al`);
  if (palavra.length > 4 && palavra.endsWith("es")) formas.push(palavra.slice(0, -2));
  if (palavra.length > 3 && palavra.endsWith("s")) formas.push(palavra.slice(0, -1));
  return formas;
}

/* A palavra que abrange outras: o cardapio chama o refrigerante pela marca. */
const ABRANGE: readonly { termos: readonly string[]; tambem: readonly string[] }[] = [
  {
    termos: ["refri", "refrigerante", "soda"],
    tambem: ["refrigerante", "coca", "guarana", "kuat", "fanta", "sprite", "pepsi", "sukita", "schweppes", "tonica", "soda", "dolly", "vedete", "antarctica", "h2oh"],
  },
];

function abrangidas(palavra: string): readonly string[] {
  if (palavra.length < 4) return [];
  return ABRANGE.find((grupo) => grupo.termos.some((termo) => termo.startsWith(palavra) || palavra.startsWith(termo)))?.tambem ?? [];
}

/** Uma palavra do termo: como foi escrita (o resto do "esgotar") e as formas que ela procura. */
export type PalavraDoTermo = { cru: string; formas: readonly string[]; abrange: readonly string[] };

export function palavrasDoTermo(termo: string): PalavraDoTermo[] {
  const saida: PalavraDoTermo[] = [];
  for (const cru of termo.split(/\s+/)) {
    for (const parte of fold(cru).split(/[^a-z0-9]+/)) {
      if (!parte) continue;
      const palavra = palavraDaBusca(parte);
      saida.push({ cru, formas: formasDe(palavra), abrange: abrangidas(palavra) });
    }
  }
  return saida;
}

function casaPalavra(texto: string, palavra: PalavraDoTermo): boolean {
  if (palavra.formas.some((forma) => texto.includes(forma))) return true;
  const comEspaco = ` ${texto}`;
  return palavra.abrange.some((outra) => comEspaco.includes(` ${outra}`));
}

function comecaPalavra(texto: string, palavra: PalavraDoTermo): boolean {
  const comEspaco = ` ${texto}`;
  return palavra.formas.some((forma) => comEspaco.includes(` ${forma}`));
}

/* ---------- os campos do produto (o grupo "NO PRODUTO") ---------- */

type DefDoCampo = {
  id: CampoDoProduto;
  rotulo: string;
  onde: string;
  /** A frase do "Escolha o produto" (sem produto aberto). */
  escolha: string;
  /** A parte do produto (o bloco); null e a coluna da foto. */
  bloco: CasaBlocoId | null;
  /** O `data-campo` que recebe o foco; null quando o campo nao tem um so (a ficha, os codigos, o nome por canal). */
  foco: ((produto: string, conexao: string | null) => string | null) | null;
  /** As palavras que tambem levam ao campo (sinonimos da conceito e o mesmo em ingles). */
  palavras: string;
  /** Sem a permissao, o campo sai (conceito 4.11): estoque (verEstoque), config (verConfig), canais (editarConfig). */
  precisa?: "estoque" | "config" | "canais";
};

/* Onde cada campo mora no produto: uma frase por parte ("em cada produto > Custo e nota fiscal"). */
const NA_PARTE = {
  nome: "cardapio.casa.busca.ondeNoProduto.nome",
  preparo: "cardapio.casa.busca.ondeNoProduto.preparo",
  canais: "cardapio.casa.busca.ondeNoProduto.canais",
  custo: "cardapio.casa.busca.ondeNoProduto.custo",
  foto: "cardapio.casa.busca.ondeNoProduto.foto",
} as const;

const CAMPOS: readonly DefDoCampo[] = [
  {
    id: "ficha",
    rotulo: "cardapio.casa.busca.campo.ficha.rotulo",
    onde: NA_PARTE.custo,
    escolha: "cardapio.casa.busca.campo.ficha.escolha",
    bloco: "custo",
    foco: null,
    palavras: "receita insumo insumos estoque recipe",
    precisa: "estoque",
  },
  {
    id: "codigos",
    rotulo: "cardapio.casa.busca.campo.codigos.rotulo",
    onde: NA_PARTE.custo,
    escolha: "cardapio.casa.busca.campo.codigos.escolha",
    bloco: "custo",
    foco: null,
    palavras: "nota notas fiscal ncm cfop csosn tax",
    precisa: "config",
  },
  {
    id: "custo",
    rotulo: "cardapio.casa.busca.campo.custo.rotulo",
    onde: NA_PARTE.custo,
    escolha: "cardapio.casa.busca.campo.custo.escolha",
    bloco: "custo",
    foco: (produto) => `custo.custo:${produto}`,
    palavras: "lucro cost margin",
  },
  {
    id: "codigo",
    rotulo: "cardapio.casa.busca.campo.codigo.rotulo",
    onde: NA_PARTE.custo,
    escolha: "cardapio.casa.busca.campo.codigo.escolha",
    bloco: "custo",
    foco: (produto) => `custo.codigo:${produto}`,
    palavras: "sku pdv",
  },
  {
    id: "precoIfood",
    rotulo: "cardapio.casa.busca.campo.precoIfood.rotulo",
    onde: NA_PARTE.canais,
    escolha: "cardapio.casa.busca.campo.precoIfood.escolha",
    bloco: "canais",
    foco: (produto, conexao) => (conexao ? `canais.preco:${conexao}:${produto}` : null),
    palavras: "canal canais",
    precisa: "canais",
  },
  {
    id: "nomeCanais",
    rotulo: "cardapio.casa.busca.campo.nomeCanais.rotulo",
    onde: NA_PARTE.canais,
    escolha: "cardapio.casa.busca.campo.nomeCanais.escolha",
    bloco: "canais",
    foco: null,
    palavras: "canal canais letras",
    precisa: "canais",
  },
  {
    id: "tempo",
    rotulo: "cardapio.casa.busca.campo.tempo.rotulo",
    onde: NA_PARTE.preparo,
    escolha: "cardapio.casa.busca.campo.tempo.escolha",
    bloco: "preparo",
    foco: (produto) => `produto.tempo:${produto}`,
    palavras: "minutos demora",
  },
  {
    id: "praca",
    rotulo: "cardapio.casa.busca.campo.praca.rotulo",
    onde: NA_PARTE.preparo,
    escolha: "cardapio.casa.busca.campo.praca.escolha",
    bloco: "preparo",
    foco: (produto) => `produto.praca:${produto}`,
    palavras: "praca estacao cozinha station",
  },
  {
    id: "tipo",
    rotulo: "cardapio.casa.busca.campo.tipo.rotulo",
    onde: NA_PARTE.preparo,
    escolha: "cardapio.casa.busca.campo.tipo.escolha",
    bloco: "preparo",
    foco: (produto) => `produto.tipo:${produto}`,
    palavras: "",
  },
  {
    id: "etiquetas",
    rotulo: "cardapio.casa.busca.campo.etiquetas.rotulo",
    onde: NA_PARTE.nome,
    escolha: "cardapio.casa.busca.campo.etiquetas.escolha",
    bloco: "nome",
    foco: (produto) => `produto.etiquetas:${produto}`,
    palavras: "tag selo",
  },
  {
    id: "precoAntes",
    rotulo: "cardapio.casa.busca.campo.precoAntes.rotulo",
    onde: NA_PARTE.nome,
    escolha: "cardapio.casa.busca.campo.precoAntes.escolha",
    bloco: "nome",
    foco: (produto) => `produto.precoAntes:${produto}`,
    palavras: "promocao riscado desconto",
  },
  {
    id: "galeria",
    rotulo: "cardapio.casa.busca.campo.galeria.rotulo",
    onde: NA_PARTE.foto,
    escolha: "cardapio.casa.busca.campo.galeria.escolha",
    bloco: null,
    foco: (produto) => `produto.foto:${produto}`,
    palavras: "fotos video",
  },
];

/** A frase do "Escolha o produto" de cada campo (a chave do catalogo). */
export function fraseDaEscolha(campo: CampoDoProduto): string {
  return (CAMPOS.find((def) => def.id === campo) ?? CAMPOS[0]).escolha;
}

/**
 * Onde o campo mora no produto: a parte que a pagina rola ate ela e o campo
 * que recebe o foco. `conexao` e a do "Preco so no iFood" (`conexaoDoPreco`).
 */
export function chegadaAoCampo(campo: CampoDoProduto, produto: string, conexao: string | null): { bloco: CasaBlocoId | null; foco: string | null } {
  const def = CAMPOS.find((item) => item.id === campo) ?? CAMPOS[0];
  return { bloco: def.bloco, foco: def.foco ? def.foco(produto, conexao) : null };
}

/* ---------- as partes do cardapio ---------- */

/* As palavras que levam a cada destino alem do nome e da pergunta (conceito 4.10, sinonimos; e o mesmo em ingles). */
const PALAVRAS_DO_DESTINO: Readonly<Partial<Record<CasaAreaId, string>>> = {
  complementos: "modificador modificadores adicional adicionais opcao opcoes grupo grupos modifier option",
  producao: "estacao estacoes praca pracas station",
};

/* Os dois lugares que os sinonimos chamam. O "O que acabou?" casa por qualquer
   palavra dele no termo, e o resto do termo vira a busca de la ("esgotar
   calabresa"); as fotos, so quando o termo e a propria palavra. */
const LUGARES = {
  acabou: {
    rotulo: "cardapio.casa.busca.lugar.acabou.rotulo",
    onde: "cardapio.casa.busca.lugar.acabou.onde",
    chaves: ["esgotar", "esgotou", "esgotado", "esgotados", "esgota", "acabou", "acabar", "acabaram"],
  },
  fotos: {
    rotulo: "cardapio.casa.busca.lugar.fotos.rotulo",
    onde: "cardapio.casa.busca.lugar.fotos.onde",
    chaves: ["foto", "fotos", "photo", "photos"],
  },
} as const;

/* As chaves de chegada moram em focos.ts, folha sem import: quem as le
   importa de la, nunca daqui (importar daqui poe a busca inteira no pedaco
   de quem le). Por isso a busca nao as reexporta. */

/* ---------- o indice ---------- */

type Entrada = {
  item: ItemDaBusca;
  /** O nome dobrado (a ordem: o nome igual ou que comeca com o termo vem antes). */
  nome: string;
  /** O nome e as palavras dos sinonimos (o codigo do produto, o recheio do sabor), dobrados. */
  chaves: string;
  /** Tudo o que a busca procura dentro: as chaves e o onde dos itens da casa, dobrados. */
  texto: string;
  /** A ordem natural (a da loja). */
  ordem: number;
  /** Os dois lugares dos sinonimos casam pelas chaves. */
  lugar?: { tipo: "acabou" | "fotos"; chaves: readonly string[] };
};

export type IndiceDaBusca = { entradas: readonly Entrada[] };

const SEM_TEXTO = "";

function produtosEmOrdem(produtos: readonly Product[], categorias: readonly Category[]): Product[] {
  const posicao = new Map([...categorias].sort(compareShowcase).map((categoria, indice) => [categoria.id, indice]));
  const fim = posicao.size;
  return [...produtos].sort((a, b) => {
    const pa = a.categoryId ? (posicao.get(a.categoryId) ?? fim) : fim;
    const pb = b.categoryId ? (posicao.get(b.categoryId) ?? fim) : fim;
    return pa - pb || compareShowcase(a, b);
  });
}

function ondeDoProduto(produto: Product, categoria: string | null): TextoDaBusca {
  if (!produto.isActive) return { key: "cardapio.casa.busca.onde.fora" };
  if (!produto.isAvailable) {
    return categoria ? { key: "cardapio.casa.busca.onde.pausado", params: { categoria } } : { key: "cardapio.casa.busca.onde.pausadoSemCategoria" };
  }
  return categoria ? { nome: categoria } : { key: "cardapio.casa.busca.onde.semCategoria" };
}

function porOrdem(a: Modifier, b: Modifier): number {
  return a.sortOrder - b.sortOrder;
}

/**
 * O indice da busca: um item por destino, lugar, produto, sabor (um por nome,
 * em todas as listas), grupo e opcao de complemento (uma por nome), categoria,
 * praca, campo do produto e atalho, com o texto ja dobrado. `traduzir` da o
 * texto dos itens da casa na lingua da tela (a busca casa com o que se le).
 */
export function montarIndice(fonte: FonteDaBusca, traduzir: (texto: CasaTexto) => string): IndiceDaBusca {
  const entradas: Entrada[] = [];
  /* `palavras`: os sinonimos, o codigo, o recheio; `onde`: so dos itens da casa (o do cardapio explica e nao casa). */
  const por = (item: ItemDaBusca, nome: string, palavras: string, onde: string, lugar?: Entrada["lugar"]) => {
    const chaves = palavras ? `${nome} ${palavras}` : nome;
    entradas.push({
      item,
      nome: textoDaBusca(nome),
      chaves: textoDaBusca(chaves),
      texto: textoDaBusca(onde ? `${chaves} ${onde}` : chaves),
      ordem: entradas.length,
      lugar,
    });
  };

  for (const area of fonte.areas) {
    const nome: CasaTexto = { key: area.rotulo };
    const onde: CasaTexto = { key: area.pergunta };
    por(
      { id: `destino:${area.id}`, grupo: "partes", alvo: { tipo: "destino", area: area.id }, nome, onde },
      traduzir(nome),
      PALAVRAS_DO_DESTINO[area.id] ?? SEM_TEXTO,
      traduzir(onde),
    );
  }
  for (const tipo of ["acabou", "fotos"] as const) {
    const def = LUGARES[tipo];
    const nome: CasaTexto = { key: def.rotulo };
    const onde: CasaTexto = { key: def.onde };
    const alvo: AlvoDaBusca = tipo === "acabou" ? { tipo, termo: null } : { tipo };
    por({ id: `lugar:${tipo}`, grupo: "partes", alvo, nome, onde }, traduzir(nome), SEM_TEXTO, traduzir(onde), { tipo, chaves: def.chaves });
  }

  const nomeDaCategoria = new Map(fonte.categorias.map((categoria) => [categoria.id, categoria.name]));
  for (const produto of produtosEmOrdem(fonte.produtos, fonte.categorias)) {
    const categoria = (produto.categoryId ? nomeDaCategoria.get(produto.categoryId) : null) ?? produto.category?.name ?? null;
    por(
      { id: `produto:${produto.id}`, grupo: "produtos", alvo: { tipo: "produto", produto: produto.id }, nome: { nome: produto.name }, onde: ondeDoProduto(produto, categoria) },
      produto.name,
      produto.sku ?? SEM_TEXTO,
      SEM_TEXTO,
    );
  }

  const noEscopo = groupsInScope(fonte.gruposPorId, fonte.produtos, fonte.naLoja);
  const matriz = buildFlavorMatrix(noEscopo.filter(isFlavorGroup));
  for (const linha of matriz.rows) {
    const coluna = matriz.columns.find((candidata) => linha.cells[candidata.group.id]);
    const opcao = coluna ? linha.cells[coluna.group.id] : undefined;
    if (!coluna || !opcao) continue;
    const opcoes = Object.values(linha.cells);
    const recheio = opcoes.map((item) => item.description?.trim() ?? SEM_TEXTO).find(Boolean) ?? SEM_TEXTO;
    por(
      {
        id: `sabor:${linha.key}`,
        grupo: "sabores",
        alvo: { tipo: "sabor", lista: coluna.group.id, opcao: opcao.id },
        nome: { nome: linha.name },
        onde: { key: "cardapio.casa.busca.onde.sabor", params: { count: opcoes.length } },
      },
      linha.name,
      recheio,
      SEM_TEXTO,
    );
  }

  const complementos = noEscopo.filter((grupo) => !isFlavorGroup(grupo));
  for (const grupo of complementos) {
    const usam = usedBy(grupo.id, fonte.produtos).length;
    por(
      {
        id: `grupo:${grupo.id}`,
        grupo: "complementos",
        alvo: { tipo: "grupo", grupo: grupo.id },
        nome: { nome: grupo.name },
        onde: usam ? { key: "cardapio.casa.busca.onde.grupo", params: { count: usam } } : { key: "cardapio.casa.busca.onde.grupoSemProduto" },
      },
      grupo.name,
      SEM_TEXTO,
      SEM_TEXTO,
    );
  }
  /* A opcao uma vez por nome, com os grupos em que ela esta ("Catupiry: opcao em 3 grupos"). */
  const opcoes = new Map<string, { nome: string; onde: { grupo: ModifierGroup; opcao: Modifier }[] }>();
  for (const grupo of complementos) {
    for (const opcao of [...grupo.modifiers].sort(porOrdem)) {
      const chave = textoDaBusca(opcao.name);
      if (!chave) continue;
      const vista = opcoes.get(chave);
      if (!vista) opcoes.set(chave, { nome: opcao.name.trim(), onde: [{ grupo, opcao }] });
      else if (!vista.onde.some((item) => item.grupo.id === grupo.id)) vista.onde.push({ grupo, opcao });
    }
  }
  for (const [chave, { nome, onde }] of opcoes) {
    const primeira = onde[0];
    por(
      {
        id: `opcao:${chave}`,
        grupo: "complementos",
        alvo: { tipo: "opcao", grupo: primeira.grupo.id, opcao: primeira.opcao.id },
        nome: { nome },
        onde:
          onde.length === 1
            ? { key: "cardapio.casa.busca.onde.opcao", params: { grupo: primeira.grupo.name } }
            : { key: "cardapio.casa.busca.onde.opcaoEmGrupos", params: { count: onde.length } },
      },
      nome,
      SEM_TEXTO,
      SEM_TEXTO,
    );
  }

  for (const categoria of [...fonte.categorias].sort(compareShowcase)) {
    const quantos = fonte.produtos.filter((produto) => produto.isActive && produto.categoryId === categoria.id).length;
    const onde: CasaTexto = !categoria.isActive
      ? { key: "cardapio.casa.busca.onde.categoriaDesligada" }
      : quantos
        ? { key: "cardapio.casa.busca.onde.categoria", params: { count: quantos } }
        : { key: "cardapio.casa.busca.onde.categoriaVazia" };
    por({ id: `categoria:${categoria.id}`, grupo: "categorias", alvo: { tipo: "categoria", categoria: categoria.id }, nome: { nome: categoria.name }, onde }, categoria.name, SEM_TEXTO, SEM_TEXTO);
  }

  for (const praca of [...fonte.pracas].sort(compareShowcase)) {
    const quantos = fonte.produtos.filter((produto) => produto.isActive && produto.kitchenStationId === praca.id).length;
    const onde: CasaTexto = !praca.isActive
      ? { key: "cardapio.casa.busca.onde.pracaDesligada" }
      : quantos
        ? { key: "cardapio.casa.busca.onde.praca", params: { count: quantos } }
        : { key: "cardapio.casa.busca.onde.pracaVazia" };
    por({ id: `praca:${praca.id}`, grupo: "pracas", alvo: { tipo: "praca", praca: praca.id }, nome: { nome: praca.name }, onde }, praca.name, SEM_TEXTO, SEM_TEXTO);
  }

  for (const campo of CAMPOS) {
    if (campo.precisa === "estoque" && !fonte.pode.verEstoque) continue;
    if (campo.precisa === "config" && !fonte.pode.verConfig) continue;
    if (campo.precisa === "canais" && !fonte.pode.editarConfig) continue;
    const nome: CasaTexto = { key: campo.rotulo };
    const onde: CasaTexto = { key: campo.onde };
    por({ id: `campo:${campo.id}`, grupo: "noProduto", alvo: { tipo: "campo", campo: campo.id }, nome, onde }, traduzir(nome), campo.palavras, traduzir(onde));
  }

  for (const atalho of ATALHOS_DA_LISTA) {
    const nome: CasaTexto = { key: atalho.rotulo };
    const onde: CasaTexto = { key: atalho.caminho };
    por({ id: `fora:${atalho.id}`, grupo: "fora", alvo: { tipo: "fora", atalho: atalho.id }, nome, onde }, traduzir(nome), SEM_TEXTO, traduzir(onde));
  }

  return { entradas };
}

/* ---------- a busca ---------- */

export type GrupoDeResultados = { grupo: GrupoDaBusca; itens: readonly ItemDaBusca[] };

export type ResultadoDaBusca = {
  /** O termo como a busca le (vazio antes de digitar). */
  termo: string;
  grupos: readonly GrupoDeResultados[];
  /** O que o Enter abre (null antes de digitar e sem nada achado). */
  primeiro: ItemDaBusca | null;
  /** Quantos itens a busca achou (zero antes de digitar). */
  total: number;
};

type Achado = { entrada: Entrada; item: ItemDaBusca; pontos: number };

/*
 * Os pontos do item para o termo (menos e antes), ou null quando ele nao
 * casa: 0 o nome igual, 1 o nome que comeca com o termo, 2 a palavra do nome
 * que comeca com ele, 3 o nome que o contem, 4 so com as palavras dos
 * sinonimos, 5 so com o onde.
 */
function pontosDe(entrada: Entrada, palavras: readonly PalavraDoTermo[], junto: string): number | null {
  if (!palavras.every((palavra) => casaPalavra(entrada.texto, palavra))) return null;
  if (palavras.every((palavra) => casaPalavra(entrada.nome, palavra))) {
    if (entrada.nome === junto) return 0;
    if (entrada.nome.startsWith(junto)) return 1;
    return comecaPalavra(entrada.nome, palavras[0]) ? 2 : 3;
  }
  return palavras.every((palavra) => casaPalavra(entrada.chaves, palavra)) ? 4 : 5;
}

/** O lugar dos sinonimos: pelas chaves (com o resto do termo) ou pelo nome, como os outros. */
function achadoDoLugar(entrada: Entrada, lugar: NonNullable<Entrada["lugar"]>, palavras: readonly PalavraDoTermo[], termo: string, junto: string): Achado | null {
  const ehChave = (palavra: PalavraDoTermo) => palavra.formas[0].length >= 4 && lugar.chaves.some((chave) => palavra.formas.some((forma) => chave.startsWith(forma)));
  const daChave = palavras.filter(ehChave);
  if (daChave.length) {
    if (lugar.tipo === "fotos" && daChave.length !== palavras.length) return null;
    const crus = new Set(daChave.map((palavra) => palavra.cru));
    const resto = termo
      .split(/\s+/)
      .filter((cru) => cru && !crus.has(cru))
      .join(" ");
    const item: ItemDaBusca = lugar.tipo === "acabou" ? { ...entrada.item, alvo: { tipo: "acabou", termo: resto || null } } : entrada.item;
    return { entrada, item, pontos: 0 };
  }
  const pontos = pontosDe(entrada, palavras, junto);
  return pontos === null ? null : { entrada, item: entrada.item, pontos };
}

function agrupar(achados: readonly Achado[]): GrupoDeResultados[] {
  const porGrupo = new Map<GrupoDaBusca, Achado[]>();
  for (const achado of achados) {
    const lista = porGrupo.get(achado.item.grupo);
    if (lista) lista.push(achado);
    else porGrupo.set(achado.item.grupo, [achado]);
  }
  return ORDEM_DOS_GRUPOS.flatMap((grupo) => {
    const lista = porGrupo.get(grupo);
    if (!lista?.length) return [];
    lista.sort((a, b) => a.pontos - b.pontos || a.entrada.ordem - b.entrada.ordem);
    return [{ grupo, itens: lista.map((achado) => achado.item) }];
  });
}

function resultado(termo: string, grupos: GrupoDeResultados[], comPrimeiro: boolean): ResultadoDaBusca {
  const total = grupos.reduce((soma, grupo) => soma + grupo.itens.length, 0);
  return { termo, grupos, primeiro: comPrimeiro ? (grupos[0]?.itens[0] ?? null) : null, total: comPrimeiro ? total : 0 };
}

/**
 * Os grupos que a busca mostra para o termo. Antes de digitar, os 7 destinos
 * e a lista inteira de EM OUTRAS TELAS (conceito 4.10).
 */
export function buscar(indice: IndiceDaBusca, termo: string): ResultadoDaBusca {
  const palavras = palavrasDoTermo(termo);
  if (!palavras.length) {
    const antes = indice.entradas
      .filter((entrada) => (entrada.item.grupo === "partes" && entrada.item.alvo.tipo === "destino") || entrada.item.grupo === "fora")
      .map((entrada) => ({ entrada, item: entrada.item, pontos: 0 }));
    return resultado("", agrupar(antes), false);
  }
  const junto = palavras.map((palavra) => palavra.formas[0]).join(" ");
  const achados: Achado[] = [];
  for (const entrada of indice.entradas) {
    if (entrada.lugar) {
      const achado = achadoDoLugar(entrada, entrada.lugar, palavras, termo, junto);
      if (achado) achados.push(achado);
      continue;
    }
    const pontos = pontosDe(entrada, palavras, junto);
    if (pontos !== null) achados.push({ entrada, item: entrada.item, pontos });
  }
  return resultado(junto, agrupar(achados), true);
}

/**
 * Os produtos para escolher depois de um campo do produto, sem produto
 * aberto ("Escolha o produto."): todos, na ordem da loja, antes de digitar;
 * os achados, digitando.
 */
export function produtosParaEscolher(indice: IndiceDaBusca, termo: string): ResultadoDaBusca {
  const produtos = indice.entradas.filter((entrada) => entrada.item.grupo === "produtos");
  const palavras = palavrasDoTermo(termo);
  if (!palavras.length) return resultado("", agrupar(produtos.map((entrada) => ({ entrada, item: entrada.item, pontos: 0 }))), false);
  const junto = palavras.map((palavra) => palavra.formas[0]).join(" ");
  const achados: Achado[] = [];
  for (const entrada of produtos) {
    const pontos = pontosDe(entrada, palavras, junto);
    if (pontos !== null) achados.push({ entrada, item: entrada.item, pontos });
  }
  return resultado(junto, agrupar(achados), true);
}

/* ---------- a ida ---------- */

export type IdaDaBusca =
  /** Um lugar da casa, com a chegada (o foco no campo certo). */
  | { tipo: "ir"; destino: Partial<CasaLugar>; chegada?: Partial<CasaChegada> }
  /** O produto aberto, com a serie do "Proximo" pelos achados. */
  | { tipo: "produto"; produto: string; serie: CasaChegada["serie"] }
  /** O campo do produto que ja esta aberto: a parte e o foco. */
  | { tipo: "campo"; bloco: CasaBlocoId | null; foco: string | null }
  /** Um campo do produto sem produto aberto: a busca pede o produto. */
  | { tipo: "escolher"; campo: CampoDoProduto }
  /** Outra tela do painel. */
  | { tipo: "fora"; href: string };

export type ContextoDaIda = {
  /** O produto aberto agora (a pagina "produto"), ou null. */
  produtoAberto: string | null;
  /** Os produtos achados, na ordem da tela (a serie do "Proximo"). */
  achados: readonly string[];
  /** O nome da serie ("com calabresa"), ja traduzido. */
  nomeDaSerie: string;
  /** A conexao do campo "Preco so no iFood" (`conexaoDoPreco`). */
  conexaoDoPreco: string | null;
  /** A conexao dos atalhos de Integracoes (`conexaoDoAtalho`). */
  conexaoDoAtalho: string | null;
};

/** O que o Enter e o toque fazem com o item (conceito 4.10: o destino dele, com a linha aberta). */
export function idaDaBusca(alvo: AlvoDaBusca, contexto: ContextoDaIda): IdaDaBusca {
  switch (alvo.tipo) {
    case "destino":
      return { tipo: "ir", destino: destinoDaArea(alvo.area) };
    case "acabou":
      return { tipo: "ir", destino: { area: "inicio" }, chegada: { foco: FOCO_DO_ACABOU, termo: alvo.termo } };
    case "fotos":
      return { tipo: "ir", destino: { area: "produtos" }, chegada: { foco: FOCO_DAS_FOTOS } };
    case "produto":
      return {
        tipo: "produto",
        produto: alvo.produto,
        serie: contexto.achados.length > 1 && contexto.achados.includes(alvo.produto) ? { ids: contexto.achados, tipo: "busca", nome: contexto.nomeDaSerie } : null,
      };
    case "sabor":
      return { tipo: "ir", destino: { area: "sabores", lista: alvo.lista }, chegada: { foco: `sabores.preco:${alvo.opcao}` } };
    case "grupo":
      return { tipo: "ir", destino: { area: "complementos", grupo: alvo.grupo }, chegada: { foco: `complementos.grupoNome:${alvo.grupo}` } };
    case "opcao":
      return { tipo: "ir", destino: { area: "complementos", grupo: alvo.grupo }, chegada: { foco: `complementos.opcao:${alvo.opcao}` } };
    case "categoria":
      return { tipo: "ir", destino: { area: "categorias", categoria: alvo.categoria }, chegada: { foco: `categorias.nome:${alvo.categoria}` } };
    case "praca":
      return { tipo: "ir", destino: { area: "producao" }, chegada: { foco: `producao.nome:${alvo.praca}` } };
    case "campo":
      return contexto.produtoAberto
        ? { tipo: "campo", ...chegadaAoCampo(alvo.campo, contexto.produtoAberto, contexto.conexaoDoPreco) }
        : { tipo: "escolher", campo: alvo.campo };
    case "fora":
      return { tipo: "fora", href: enderecoDoAtalho(ATALHOS_PARA_FORA[alvo.atalho], contexto.conexaoDoAtalho) };
  }
}

/* ---------- as conexoes dos atalhos ---------- */

type LenteDaBusca = { id: string | null; todas: boolean };

function ifoodsDaLente(conexoes: readonly Pick<ConexaoDaCasa, "publicId" | "provedor" | "loja">[], lente: LenteDaBusca, marcasLigadas: boolean) {
  return conexoes.filter((conexao) => conexao.provedor === "ifood" && daLojaDaLente(conexao, lente, marcasLigadas));
}

/**
 * A conexao dos atalhos de Integracoes ("Vinculo com o iFood", "Itens
 * retidos", "Divergencias"): a unica do iFood da loja da lente, para o atalho
 * chegar a aba dela. Com mais de uma, ou nenhuma, a secao, sem adivinhar.
 */
export function conexaoDoAtalho(conexoes: readonly Pick<ConexaoDaCasa, "publicId" | "provedor" | "loja">[], lente: LenteDaBusca, marcasLigadas: boolean): string | null {
  const ifoods = ifoodsDaLente(conexoes, lente, marcasLigadas);
  return ifoods.length === 1 ? ifoods[0].publicId : null;
}

/**
 * A conexao do campo "Preco so no iFood" do produto aberto: a primeira do
 * iFood da loja da lente. Sem ela, a ida leva so a parte Canais.
 */
export function conexaoDoPreco(conexoes: readonly Pick<ConexaoDaCasa, "publicId" | "provedor" | "loja">[], lente: LenteDaBusca, marcasLigadas: boolean): string | null {
  return ifoodsDaLente(conexoes, lente, marcasLigadas)[0]?.publicId ?? null;
}
