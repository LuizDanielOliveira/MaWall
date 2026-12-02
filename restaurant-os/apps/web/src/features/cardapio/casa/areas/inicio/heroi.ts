import type { Product } from "../../../../../lib/api";
import { glue } from "../../../../novo-pedido/model/board-layout";
import type { Pendencia, Prontidao } from "../../../model/completude";
import type { CasaLugar, CasaTexto } from "../../casa-contexto";
import { nomeCurto } from "../../coluna/alcance";

/*
 * O HEROI DO INICIO EM CONTA PURA (conceito 4.1): as tres linhas e o lider
 * saem da prontidao, a mesma conta do anel, do contador do trilho e de "O que
 * falta" (uma conta so). Nada e recontado aqui: a manchete e a fracao da
 * prontidao; o apoio diz NOMES (o primeiro motivo de nao vender e, depois,
 * quem vende sem foto ou sem descricao); o lider e o conserto do primeiro.
 *
 *   - Com o que nao vende: "58 de 61 produtos prontos na loja." / "Combo X-Egg
 *     nao vende: falta o preco. Calzone e Kuat 2 litros vendem sem foto." /
 *     "Proximo: por preco em Combo X-Egg".
 *   - So foto ou descricao faltando: "Calzone e Kuat 2 litros vendem, mas sem
 *     foto." / "Proximo: por foto em Calzone".
 *   - Completo: "Os 61 produtos estao prontos na loja." / "3 estao pausados
 *     agora. O resto esta a venda." (sem lider: o normal nao aparece). O 3 e
 *     o mesmo "PAUSADOS AGORA - 3" do "O que acabou?" (as linhas: produto,
 *     sabor e opcao), que quem chama passa pronto: nada e recontado aqui.
 *   - Vazio: "Seu cardapio ainda esta vazio." e as duas entradas.
 *   - Tudo fora do cardapio: a frase e o caminho de volta (nao e "vazio": os
 *     produtos existem).
 * Os nomes vao curtos (`nomeCurto`, o mesmo da coluna) e colados (`glue`: o
 * hifen de "Coca-Cola" nunca parte a palavra, o "2 litros" nunca separa):
 * a frase cabe em 2 linhas. No compacto, a frase diz um nome so antes do "e
 * mais N". Quem vende vem antes de quem esta pausado; com todos os citados
 * pausados, a frase diz "esta pausado", nunca "vende". Ate 3 miniaturas: os
 * produtos que a frase cita.
 * O LIDER tem o rotulo com o nome e o curto, sem o nome (o compacto, e o
 * palco com um nome longo demais para a pilula de uma linha so): o rotulo do
 * botao nunca quebra.
 * As chaves sao literais por extenso (o contrato do texto confere cada uma).
 * Funcoes puras; quem junta os nomes ("A e B", "A, B e mais 3") e o idioma.
 * Comentario sem acento (catraca de i18n).
 */

const T = {
  manchete: "cardapio.casa.inicio.heroi.manchete",
  mancheteNenhum: "cardapio.casa.inicio.heroi.mancheteNenhum",
  mancheteTodos: "cardapio.casa.inicio.heroi.mancheteTodos",
  pausados: "cardapio.casa.inicio.heroi.pausados",
  nadaPausado: "cardapio.casa.inicio.heroi.nadaPausado",
  semPreco: "cardapio.casa.inicio.heroi.naoVende.semPreco",
  semCategoria: "cardapio.casa.inicio.heroi.naoVende.semCategoria",
  nenhumaPraca: "cardapio.casa.inicio.heroi.naoVende.nenhumaPraca",
  categoria: "cardapio.casa.inicio.heroi.naoVende.categoria",
  categoriaEMais: "cardapio.casa.inicio.heroi.naoVende.categoriaEMais",
  praca: "cardapio.casa.inicio.heroi.naoVende.praca",
  pracaEMais: "cardapio.casa.inicio.heroi.naoVende.pracaEMais",
  grupo: "cardapio.casa.inicio.heroi.naoVende.grupo",
  grupoEMais: "cardapio.casa.inicio.heroi.naoVende.grupoEMais",
  proximoPreco: "cardapio.casa.inicio.heroi.proximo.preco",
  proximoFoto: "cardapio.casa.inicio.heroi.proximo.foto",
  proximoDescricao: "cardapio.casa.inicio.heroi.proximo.descricao",
  proximoCategoria: "cardapio.casa.inicio.heroi.proximo.categoria",
  proximoPraca: "cardapio.casa.inicio.heroi.proximo.praca",
  proximoProducao: "cardapio.casa.inicio.heroi.proximo.producao",
  proximoGrupo: "cardapio.casa.inicio.heroi.proximo.grupo",
  proximoSemCategoria: "cardapio.casa.inicio.heroi.proximo.semCategoria",
} as const;

/**
 * A 2a frase: quem vende sem foto, sem descricao ou sem uma das duas (com a 1a
 * frase antes, ou sozinha); com todos os citados pausados, "esta pausado e
 * sem foto" (com ou sem a 1a frase, a mesma).
 */
const SEGUNDA_FRASE = {
  comBloqueio: {
    foto: "cardapio.casa.inicio.heroi.vendemSemFoto",
    descricao: "cardapio.casa.inicio.heroi.vendemSemDescricao",
    fotoOuDescricao: "cardapio.casa.inicio.heroi.vendemSemFotoOuDescricao",
  },
  sozinha: {
    foto: "cardapio.casa.inicio.heroi.soSemFoto",
    descricao: "cardapio.casa.inicio.heroi.soSemDescricao",
    fotoOuDescricao: "cardapio.casa.inicio.heroi.soSemFotoOuDescricao",
  },
  pausados: {
    foto: "cardapio.casa.inicio.heroi.pausadosSemFoto",
    descricao: "cardapio.casa.inicio.heroi.pausadosSemDescricao",
    fotoOuDescricao: "cardapio.casa.inicio.heroi.pausadosSemFotoOuDescricao",
  },
} as const;

/** O rotulo curto do lider, sem o nome (o compacto e o nome longo), pela regra que ele conserta. */
const LIDER_CURTO: Readonly<Partial<Record<string, string>>> = {
  "no-price": "cardapio.casa.inicio.heroi.proximoCurto.preco",
  "no-image": "cardapio.casa.inicio.heroi.proximoCurto.foto",
  "no-description": "cardapio.casa.inicio.heroi.proximoCurto.descricao",
  "no-category": "cardapio.casa.inicio.heroi.proximoCurto.semCategoria",
  "category-inactive": "cardapio.casa.inicio.heroi.proximoCurto.categoria",
  "station-inactive": "cardapio.casa.inicio.heroi.proximoCurto.praca",
  "no-station": "cardapio.casa.inicio.heroi.proximoCurto.producao",
  "group-empty": "cardapio.casa.inicio.heroi.proximoCurto.grupo",
};

/**
 * Ate quantas letras o nome cabe no rotulo longo do lider, no palco, numa
 * linha so (a coluna do texto do heroi de 1366, 538 de largura, a 14/750:
 * "Proximo: escrever a descricao de " e " ->" levam o resto). Acima disso, o
 * curto (o apoio ja diz o nome).
 */
const LETRAS_DO_NOME_NO_LIDER = 32;

type AcaoDoLider =
  /** O campo de preco da linha em "O que falta" (o foco e o anel da falta). */
  | { tipo: "preco"; produto: string; texto: CasaTexto }
  /** Abre o arquivo e envia a foto ali mesmo. */
  | { tipo: "foto"; produto: string; texto: CasaTexto }
  /** Abre o produto no campo Descricao. */
  | { tipo: "descricao"; produto: string; texto: CasaTexto }
  /** Liga a categoria ou a praca ali mesmo. */
  | { tipo: "ligar"; entidade: "categoria" | "praca"; id: string; nome: string; texto: CasaTexto }
  /** Vai ao destino do conserto. */
  | { tipo: "ir"; destino: Partial<CasaLugar>; texto: CasaTexto }
  /** O botao "Por numa categoria" da linha em "O que falta". */
  | { tipo: "categoria"; produto: string; texto: CasaTexto };

/**
 * O lider e a pendencia que ele conserta (a linha de "O que falta" que sai
 * quando ele grava); `curto` e o rotulo sem o nome, e `cabeNoPalco` diz se o
 * rotulo com o nome cabe na pilula de uma linha so do palco.
 */
export type LiderDoHeroi = AcaoDoLider & { pendencia: string; curto: CasaTexto; cabeNoPalco: boolean };

export type HeroiDoInicio =
  | { tipo: "vazio" }
  | { tipo: "fora" }
  | { tipo: "pronto"; total: number; manchete: CasaTexto; apoio: CasaTexto }
  | {
      tipo: "falta";
      pronto: number;
      total: number;
      manchete: CasaTexto;
      apoio: readonly CasaTexto[];
      /** Os produtos que a frase cita (ate 3), para as miniaturas. */
      miniaturas: readonly string[];
      lider: LiderDoHeroi | null;
    };

export type EntradaDoHeroi = {
  prontidao: Pick<Prontidao, "pronto" | "total" | "pendencias">;
  /** Todos os produtos da filial (`data.allProducts`): os nomes e as fotos. */
  produtos: readonly Product[];
  /** A lente tem algum produto (no cardapio ou fora dele, ou na conta da prontidao). */
  temProdutos: boolean;
  /**
   * Quantas linhas estao pausadas agora: o "PAUSADOS AGORA" do "O que
   * acabou?" (produto, sabor e opcao; o bloqueado nao conta), a mesma conta.
   */
  pausados: number;
  /** "A e B", "A, B e mais 3" no idioma da tela (`mais` = os que nao foram nomeados). */
  juntar: (nomes: readonly string[], mais: number) => string;
  /** Quantos nomes a frase diz antes do "e mais" (2 no palco; 1 no compacto, a frase cabe em 2 linhas a 360). */
  nomesNaFrase?: number;
};

/** Quantos nomes a frase diz antes do "e mais", no palco. */
const NOMES_NA_FRASE = 2;

/** O nome do produto como a frase o diz: curto e colado (so exibicao). */
function nomeDe(produtos: ReadonlyMap<string, Product>, id: string): string {
  const produto = produtos.get(id);
  return produto ? glue(nomeCurto(produto.name)) : "";
}

/** O produto esta no cardapio com a chave desligada (pausado; o bloqueado nem chega aqui). */
function estaPausado(produtos: ReadonlyMap<string, Product>, id: string): boolean {
  const produto = produtos.get(id);
  return Boolean(produto && produto.isActive && !produto.isAvailable);
}

/** O texto de um parametro da pendencia (o nome da categoria, da praca, do grupo, a loja). */
function parametro(pendencia: Pendencia, nome: string): string {
  const valor = pendencia.texto.params?.[nome];
  return valor === undefined ? "" : String(valor);
}

/** A frase do primeiro motivo de nao vender, com o nome do produto (e "e mais N" quando pega varios). */
function fraseDoBloqueio(pendencia: Pendencia, produtos: ReadonlyMap<string, Product>): CasaTexto | null {
  const primeiroProduto = pendencia.produtos[0];
  const nome = primeiroProduto ? nomeDe(produtos, primeiroProduto) : "";
  const outros = Math.max(0, pendencia.produtos.length - 1);
  const comMais = (sozinho: string, varios: string, params: Record<string, string>): CasaTexto =>
    outros > 0 ? { key: varios, params: { ...params, nome, count: outros } } : { key: sozinho, params: { ...params, nome } };
  switch (pendencia.regra) {
    case "no-price":
      return { key: T.semPreco, params: { nome } };
    case "no-category":
      return { key: T.semCategoria, params: { nome, loja: parametro(pendencia, "loja") } };
    case "no-station":
      return { key: T.nenhumaPraca };
    case "category-inactive":
      return comMais(T.categoria, T.categoriaEMais, { categoria: parametro(pendencia, "nome") });
    case "station-inactive":
      return comMais(T.praca, T.pracaEMais, { praca: parametro(pendencia, "nome") });
    case "group-empty":
      return comMais(T.grupo, T.grupoEMais, { grupo: parametro(pendencia, "nome") });
    default:
      return null;
  }
}

/** O lider do primeiro motivo (nao vende, ou foto e descricao), com a pendencia que ele conserta. */
function liderDe(pendencia: Pendencia, produtos: ReadonlyMap<string, Product>): LiderDoHeroi | null {
  const acao = acaoDoLider(pendencia, produtos);
  const curto = LIDER_CURTO[pendencia.regra];
  if (!acao || !curto) return null;
  const nome = String(acao.texto.params?.nome ?? "");
  return { ...acao, pendencia: pendencia.id, curto: { key: curto }, cabeNoPalco: nome.length <= LETRAS_DO_NOME_NO_LIDER };
}

function acaoDoLider(pendencia: Pendencia, produtos: ReadonlyMap<string, Product>): AcaoDoLider | null {
  const id = pendencia.alvo.id;
  const nomeDoAlvo = parametro(pendencia, "nome");
  switch (pendencia.regra) {
    case "no-price":
      return { tipo: "preco", produto: id, texto: { key: T.proximoPreco, params: { nome: nomeDe(produtos, id) } } };
    case "no-image":
      return { tipo: "foto", produto: id, texto: { key: T.proximoFoto, params: { nome: nomeDe(produtos, id) } } };
    case "no-description":
      return { tipo: "descricao", produto: id, texto: { key: T.proximoDescricao, params: { nome: nomeDe(produtos, id) } } };
    case "no-category":
      return { tipo: "categoria", produto: id, texto: { key: T.proximoSemCategoria, params: { nome: nomeDe(produtos, id) } } };
    case "category-inactive":
      return { tipo: "ligar", entidade: "categoria", id, nome: nomeDoAlvo, texto: { key: T.proximoCategoria, params: { nome: nomeDoAlvo } } };
    case "station-inactive":
      return { tipo: "ligar", entidade: "praca", id, nome: nomeDoAlvo, texto: { key: T.proximoPraca, params: { nome: nomeDoAlvo } } };
    case "no-station":
      return { tipo: "ir", destino: { area: "producao" }, texto: { key: T.proximoProducao } };
    case "group-empty":
      return pendencia.conserto.tipo === "ir"
        ? { tipo: "ir", destino: pendencia.conserto.destino, texto: { key: T.proximoGrupo, params: { nome: nomeDoAlvo } } }
        : null;
    default:
      return null;
  }
}

/** Foto ou descricao faltando num produto que vende (o que tira do "pronto" sem impedir a venda). */
function faltaDeVitrine(pendencia: Pendencia, bloqueados: ReadonlySet<string>): boolean {
  return pendencia.nivel === "completar" && (pendencia.regra === "no-image" || pendencia.regra === "no-description") && !bloqueados.has(pendencia.alvo.id);
}

/**
 * Os produtos sem foto ou sem descricao (que nao estao bloqueados) e o que
 * falta neles: primeiro os que vendem, depois os pausados, cada grupo na ordem
 * da conta (a frase e as miniaturas nomeiam primeiro quem vende; o lider
 * conserta o primeiro). `pausados`: todos os citados estao pausados.
 */
function semFotoOuDescricao(pendencias: readonly Pendencia[], bloqueados: ReadonlySet<string>, produtos: ReadonlyMap<string, Product>) {
  const vendem: string[] = [];
  const parados: string[] = [];
  let foto = false;
  let descricao = false;
  for (const pendencia of pendencias) {
    if (!faltaDeVitrine(pendencia, bloqueados)) continue;
    if (pendencia.regra === "no-image") foto = true;
    else descricao = true;
    const id = pendencia.alvo.id;
    const lista = estaPausado(produtos, id) ? parados : vendem;
    if (!vendem.includes(id) && !parados.includes(id)) lista.push(id);
  }
  const ids = [...vendem, ...parados];
  const tipo: "foto" | "descricao" | "fotoOuDescricao" = foto && descricao ? "fotoOuDescricao" : foto ? "foto" : "descricao";
  return { ids, tipo, pausados: ids.length > 0 && vendem.length === 0 };
}

export function heroiDoInicio(entrada: EntradaDoHeroi): HeroiDoInicio {
  const { pronto, total, pendencias } = entrada.prontidao;
  if (!entrada.temProdutos) return { tipo: "vazio" };
  if (total === 0) return { tipo: "fora" };
  if (pronto >= total) {
    return {
      tipo: "pronto",
      total,
      manchete: { key: T.mancheteTodos, params: { count: total } },
      apoio: entrada.pausados > 0 ? { key: T.pausados, params: { count: entrada.pausados } } : { key: T.nadaPausado },
    };
  }
  const produtos = new Map(entrada.produtos.map((produto) => [produto.id, produto]));
  const naoVende = pendencias.filter((pendencia) => pendencia.nivel === "naoVende");
  const bloqueados = new Set(naoVende.flatMap((pendencia) => pendencia.produtos));
  const apoio: CasaTexto[] = [];
  const miniaturas: string[] = [];
  const primeiroBloqueio = naoVende[0] ?? null;
  const fraseUm = primeiroBloqueio ? fraseDoBloqueio(primeiroBloqueio, produtos) : null;
  if (primeiroBloqueio && fraseUm) {
    apoio.push(fraseUm);
    const citado = primeiroBloqueio.regra === "no-station" ? null : (primeiroBloqueio.produtos[0] ?? null);
    if (citado) miniaturas.push(citado);
  }
  const faltam = semFotoOuDescricao(pendencias, bloqueados, produtos);
  if (faltam.ids.length) {
    const nomeados = faltam.ids.slice(0, Math.max(1, entrada.nomesNaFrase ?? NOMES_NA_FRASE));
    const nomes = entrada.juntar(
      nomeados.map((id) => nomeDe(produtos, id)),
      faltam.ids.length - nomeados.length,
    );
    const frases = faltam.pausados ? SEGUNDA_FRASE.pausados : fraseUm ? SEGUNDA_FRASE.comBloqueio : SEGUNDA_FRASE.sozinha;
    apoio.push({ key: frases[faltam.tipo], params: { nomes, count: faltam.ids.length } });
    for (const id of nomeados) if (!miniaturas.includes(id)) miniaturas.push(id);
  }
  /* O lider conserta o primeiro que a frase cita (quem vende vem antes de quem esta pausado). */
  const primeiroCitado = faltam.ids[0] ?? null;
  const primeiroDaVitrine =
    primeiroCitado === null ? null : (pendencias.find((pendencia) => faltaDeVitrine(pendencia, bloqueados) && pendencia.alvo.id === primeiroCitado) ?? null);
  const doLider = primeiroBloqueio ?? primeiroDaVitrine;
  return {
    tipo: "falta",
    pronto,
    total,
    manchete: pronto === 0 ? { key: T.mancheteNenhum, params: { count: total } } : { key: T.manchete, params: { pronto, count: total } },
    apoio,
    miniaturas: miniaturas.slice(0, 3),
    lider: doLider ? liderDe(doLider, produtos) : null,
  };
}
