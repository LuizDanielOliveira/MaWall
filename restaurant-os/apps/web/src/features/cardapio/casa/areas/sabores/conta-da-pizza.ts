import { checkedScaleCentsByBps } from "@restaurant-os/money-core";
import type { Modifier, ModifierGroup, Product } from "../../../../../lib/api";
import { getSelectedModifiersTotal } from "../../../../../components/modifiers/modifiers.utils";
import { opcoesEmOrdem } from "./grade";

/*
 * A CONTA DA PIZZA DO CLIENTE (conceito 4.4, cartao "A PIZZA DO CLIENTE", e
 * 6.1). A regra e a do servidor e nunca uma conta nova: o total sai de
 * `getSelectedModifiersTotal` (a mesma de `resolveModifiers`, com o montador
 * explicito), somado ao preco base do produto:
 *   - ate 2 sabores, vale o preco do sabor mais caro, uma vez;
 *   - com tamanho, o tamanho soma o acrescimo dele e multiplica o preco do
 *     sabor mais caro (fora da faixa do multiplicador, vale o preco cru);
 *   - a lista de 1 sabor vende 1 sabor por pizza.
 * Borda e adicionais somam por fora: o cartao diz a regra e mostra a borda a
 * parte, a conta e a do sabor (e do tamanho). O preco que esta sendo digitado
 * na grade entra por cima (`digitado`), para o "O cliente paga" acompanhar ao
 * vivo. As linhas (base, tamanho e sabor com "x 1,6") sao as que o cartao
 * escreve na casa que vende por tamanho.
 * Funcoes puras.
 * Comentario sem acento (catraca de i18n).
 */

export type PrecoDigitado = { opcao: string; centavos: number } | null;

export type EscolhaDaPizza = {
  /** Uma ou duas metades, na ordem (null = metade vazia). */
  sabores: readonly (Modifier | null)[];
  /** A opcao do grupo de tamanho, quando a pizza tem tamanho. */
  tamanho: Modifier | null;
};

export type LinhaDaConta =
  | { tipo: "base"; nome: string; centavos: number }
  | { tipo: "tamanho"; nome: string; centavos: number }
  | { tipo: "sabor"; nome: string; centavos: number; bps: number; escalado: number };

export type RegraDaPizza = "maisCaro" | "umSabor" | "tamanho";

export type ContaDaPizza = {
  /** O que o cliente paga (preco base + escolhas). */
  total: number;
  /** As linhas da conta (so na casa que vende por tamanho). */
  linhas: LinhaDaConta[];
  regra: RegraDaPizza;
  /** Quantos sabores a lista deixa escolher. */
  maximo: number;
};

const BPS_NEUTRO = 10_000;

/** O preco da opcao com o digitado por cima. */
function precoDe(opcao: Modifier, digitado: PrecoDigitado): number {
  return digitado && digitado.opcao === opcao.id ? digitado.centavos : opcao.priceCents;
}

function comDigitado(grupo: ModifierGroup, digitado: PrecoDigitado): ModifierGroup {
  if (!digitado || !grupo.modifiers.some((opcao) => opcao.id === digitado.opcao)) return grupo;
  return { ...grupo, modifiers: grupo.modifiers.map((opcao) => (opcao.id === digitado.opcao ? { ...opcao, priceCents: digitado.centavos } : opcao)) };
}

/** Quantos sabores a lista deixa escolher por pizza (no minimo 1). */
export function maximoDaLista(lista: Pick<ModifierGroup, "maxSelected">): number {
  return Math.max(1, Math.trunc(lista.maxSelected || 1));
}

/**
 * A escolha que o cartao mostra ao abrir: com 2 sabores, o mais barato e o
 * mais caro a venda (mostra a faixa de preco da lista); com 1, o mais barato.
 * Com tamanho, o tamanho de multiplicador 1 (o de referencia), senao o
 * primeiro a venda.
 */
export function escolhaPadrao(lista: ModifierGroup, tamanho: ModifierGroup | null): EscolhaDaPizza {
  const aVenda = opcoesEmOrdem(lista).filter((opcao) => opcao.isActive);
  const porPreco = [...aVenda].sort((a, b) => a.priceCents - b.priceCents);
  const maximo = maximoDaLista(lista);
  const sabores: (Modifier | null)[] =
    maximo >= 2 ? [porPreco[0] ?? null, porPreco.length > 1 ? porPreco[porPreco.length - 1] : null] : [porPreco[0] ?? null];
  const tamanhos = tamanho ? opcoesEmOrdem(tamanho).filter((opcao) => opcao.isActive) : [];
  const referencia = tamanhos.find((opcao) => (opcao.priceMultiplierBps ?? BPS_NEUTRO) === BPS_NEUTRO) ?? tamanhos[0] ?? null;
  return { sabores, tamanho: referencia };
}

/** A escala do sabor como o servidor faz; fora da faixa, o preco cru. */
function escalar(centavos: number, bps: number): number {
  if (bps === BPS_NEUTRO) return centavos;
  try {
    return checkedScaleCentsByBps(centavos, bps);
  } catch {
    return centavos;
  }
}

/**
 * A conta da pizza. `lista` e o grupo de sabores; `tamanho`, o grupo de
 * tamanho da pizza (ou null). O total e a regra do servidor; as linhas dizem a
 * conta por partes quando ha tamanho.
 */
export function contaDaPizza(entrada: {
  produto: Pick<Product, "name" | "priceCents" | "builderKind">;
  lista: ModifierGroup;
  tamanho: ModifierGroup | null;
  escolha: EscolhaDaPizza;
  digitado?: PrecoDigitado;
  /** O nome curto do produto para a linha da base ("Pizza"). */
  nomeDaBase?: string;
}): ContaDaPizza {
  const digitado = entrada.digitado ?? null;
  const lista = comDigitado(entrada.lista, digitado);
  const maximo = maximoDaLista(entrada.lista);
  const sabores = entrada.escolha.sabores.filter((opcao): opcao is Modifier => Boolean(opcao)).slice(0, maximo);
  const tamanho = entrada.tamanho && entrada.escolha.tamanho ? entrada.escolha.tamanho : null;
  const grupos = entrada.tamanho ? [entrada.tamanho, lista] : [lista];
  const selecoes = [...(tamanho ? [{ modifierId: tamanho.id, quantity: 1 }] : []), ...sabores.map((opcao) => ({ modifierId: opcao.id, quantity: 1 }))];
  const total = entrada.produto.priceCents + getSelectedModifiersTotal(grupos, selecoes, entrada.produto.builderKind);
  const regra: RegraDaPizza = entrada.tamanho ? "tamanho" : maximo >= 2 ? "maisCaro" : "umSabor";
  const linhas: LinhaDaConta[] = [];
  if (entrada.tamanho) {
    linhas.push({ tipo: "base", nome: entrada.nomeDaBase ?? entrada.produto.name, centavos: entrada.produto.priceCents });
    if (tamanho) linhas.push({ tipo: "tamanho", nome: tamanho.name, centavos: tamanho.priceCents });
    const maisCaro = [...sabores].sort((a, b) => precoDe(b, digitado) - precoDe(a, digitado))[0];
    if (maisCaro) {
      const centavos = precoDe(maisCaro, digitado);
      const bps = tamanho?.priceMultiplierBps ?? BPS_NEUTRO;
      linhas.push({ tipo: "sabor", nome: maisCaro.name, centavos, bps, escalado: escalar(centavos, bps) });
    }
  }
  return { total, linhas, regra, maximo };
}

/** O multiplicador em texto curto do sabor na conta: 16000 vira "1,6"; 6000, "0,6". */
export function multiplicadorCurto(bps: number, idioma: string): string {
  const valor = bps / BPS_NEUTRO;
  return new Intl.NumberFormat(idioma, { minimumFractionDigits: 0, maximumFractionDigits: 4 }).format(valor);
}

/** A frase de uma linha da conta, pronta para `t(key, params)`. */
export type FraseDaConta = { key: string; params: Record<string, string> };

/**
 * A linha da conta como o cartao escreve: "Pizza R$ 69,90", "Grande + R$
 * 50,00" e "Camarao R$ 18,00 x 1,6 = R$ 28,80" (o sabor sem multiplicador
 * fica so com o preco). `dinheiro` e o formatador da casa.
 */
export function fraseDaLinha(linha: LinhaDaConta, dinheiro: (centavos: number) => string, idioma: string): FraseDaConta {
  if (linha.tipo === "base") return { key: "cardapio.casa.sabores.pizza.linhaBase", params: { nome: linha.nome, preco: dinheiro(linha.centavos) } };
  if (linha.tipo === "tamanho") return { key: "cardapio.casa.sabores.pizza.linhaTamanho", params: { nome: linha.nome, preco: dinheiro(linha.centavos) } };
  if (linha.bps === BPS_NEUTRO) return { key: "cardapio.casa.sabores.pizza.linhaSabor", params: { nome: linha.nome, preco: dinheiro(linha.centavos) } };
  return {
    key: "cardapio.casa.sabores.pizza.linhaSaborVezes",
    params: { nome: linha.nome, preco: dinheiro(linha.centavos), vezes: multiplicadorCurto(linha.bps, idioma), total: dinheiro(linha.escalado) },
  };
}

/** O multiplicador no campo do cabecalho e da opcao: 6000 vira "0,60"; 16000, "1,60". */
export function multiplicadorDoCampo(bps: number, idioma: string): string {
  const valor = bps / BPS_NEUTRO;
  return new Intl.NumberFormat(idioma, { minimumFractionDigits: 2, maximumFractionDigits: 4 }).format(valor);
}
