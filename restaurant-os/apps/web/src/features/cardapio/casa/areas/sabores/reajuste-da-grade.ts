import type { Modifier } from "../../../../../lib/api";
import { parseMoneyTyped } from "../../../model/dinheiro";
import { endIn90, newPrice, ruleAmount, zeroedRows, type ReajusteMode, type ReajusteRule } from "../../../model/reajuste";
import type { ColunaDaGrade, LinhaDaGrade } from "./grade";

/*
 * O REAJUSTE DOS SABORES (conceito 4.4, "Reajustar precos"): a regua no
 * lugar, embaixo da barra. A conta e a do reajuste de sempre
 * (`model/reajuste.ts`: subir ou baixar em % ou em dinheiro, terminar em ,90
 * no sentido pedido, nada a zero), com dois jeitos a mais da grade:
 *   - "Mesmo preco": todas as celulas das listas ligadas vao ao valor digitado;
 *   - "Proporcional a Grande": cada lista ligada vale um tanto % da lista de
 *     referencia (a primeira da familia), sabor a sabor; o sabor que nao esta
 *     na referencia fica como esta.
 * O valor de "Subir ou baixar" aceita o sinal na frente ("-5" baixa 5).
 * Celula pausada tambem reajusta (volta a vender com o preco certo).
 * Funcao pura: o plano diz o que muda, o que zeraria (a trava) e o impacto.
 * Comentario sem acento (catraca de i18n).
 */

export type ModoDoReajuste = "subir" | "mesmo" | "proporcional";

export type PedidoDeReajuste = {
  modo: ModoDoReajuste;
  unidade: ReajusteMode;
  valor: string;
  noventa: boolean;
  /** Em "Proporcional": a porcentagem de cada lista ligada sobre a referencia ("65"). */
  proporcoes: Readonly<Record<string, string>>;
};

export type LinhaDoReajuste = { coluna: ColunaDaGrade; opcao: Modifier; nome: string; antes: number; depois: number };

export type ErroDoReajuste = "semValor" | "valorInvalido" | null;

export type PlanoDoReajuste = {
  /** As celulas das listas ligadas que mudam de preco. */
  mudam: LinhaDoReajuste[];
  /** As que ficariam sem preco (a trava: nada aplica). */
  zeradas: LinhaDoReajuste[];
  erro: ErroDoReajuste;
};

/* O sinal de menos da tipografia (U+2212) tambem baixa. */
const MENOS = new RegExp(`^\\s*[-${String.fromCharCode(0x2212)}]\\s*`);
const MAIS = /^\s*\+\s*/;

/** A regra de "Subir ou baixar": o sinal sai do valor ("-5" baixa). */
export function regraDoValor(valor: string, unidade: ReajusteMode, noventa: boolean): ReajusteRule {
  const baixa = MENOS.test(valor);
  const limpo = valor.replace(MENOS, "").replace(MAIS, "");
  return { value: limpo, sign: baixa ? "-" : "+", mode: unidade, round: noventa };
}

/** Um numero de porcentagem ("65", "62,5"); null quando nao se le. */
export function porcentagemDe(texto: string): number | null {
  const limpo = texto.trim().replace("%", "").replace(",", ".").trim();
  if (!/^\d+(\.\d+)?$/.test(limpo)) return null;
  const numero = Number(limpo);
  return Number.isFinite(numero) && numero > 0 ? numero : null;
}

/**
 * As listas que o reajuste muda: as ligadas; em "Proporcional", menos a de
 * referencia (a Grande e a base, nao muda com ela mesma).
 */
export function listasDoReajuste(
  colunas: readonly ColunaDaGrade[],
  ligadas: ReadonlySet<string>,
  modo: ModoDoReajuste,
  referencia: Pick<ColunaDaGrade, "id"> | null,
): ColunaDaGrade[] {
  return colunas.filter((coluna) => ligadas.has(coluna.id) && !(modo === "proporcional" && coluna.id === referencia?.id));
}

/**
 * As listas ligadas quando a pessoa escolhe "Proporcional a Grande": se so a
 * Grande estava ligada (a coluna em foco era a dela), nada mudaria; liga as
 * outras, que sao as que seguem a Grande. Senao, fica como estava.
 */
export function ligadasNoProporcional(colunas: readonly ColunaDaGrade[], ligadas: ReadonlySet<string>, referencia: Pick<ColunaDaGrade, "id"> | null): ReadonlySet<string> {
  if (!referencia || listasDoReajuste(colunas, ligadas, "proporcional", referencia).length) return ligadas;
  return new Set([...ligadas, ...colunas.filter((coluna) => coluna.id !== referencia.id).map((coluna) => coluna.id)]);
}

export function planoDoReajuste(entrada: {
  linhas: readonly LinhaDaGrade[];
  colunas: readonly ColunaDaGrade[];
  ligadas: ReadonlySet<string>;
  /** A lista de referencia de "Proporcional" (a primeira da familia). */
  referencia: ColunaDaGrade | null;
  pedido: PedidoDeReajuste;
}): PlanoDoReajuste {
  const { linhas, colunas, ligadas, referencia, pedido } = entrada;
  const alvo = listasDoReajuste(colunas, ligadas, pedido.modo, referencia);
  const todas: LinhaDoReajuste[] = [];
  if (pedido.modo === "proporcional") {
    if (!referencia) return { mudam: [], zeradas: [], erro: "semValor" };
    for (const coluna of alvo) {
      const texto = pedido.proporcoes[coluna.id] ?? "";
      if (!texto.trim()) return { mudam: [], zeradas: [], erro: "semValor" };
      const pct = porcentagemDe(texto);
      if (pct === null) return { mudam: [], zeradas: [], erro: "valorInvalido" };
      for (const linha of linhas) {
        const opcao = linha.cells[coluna.id];
        const base = linha.cells[referencia.id];
        if (!opcao || !base) continue;
        let depois = Math.round((base.priceCents * pct) / 100);
        if (pedido.noventa) depois = endIn90(depois, depois >= opcao.priceCents ? "+" : "-");
        todas.push({ coluna, opcao, nome: linha.name, antes: opcao.priceCents, depois: Math.max(0, depois) });
      }
    }
  } else {
    if (!pedido.valor.trim()) return { mudam: [], zeradas: [], erro: "semValor" };
    if (pedido.modo === "mesmo") {
      const lido = parseMoneyTyped(pedido.valor);
      if (!lido.ok) return { mudam: [], zeradas: [], erro: "valorInvalido" };
      for (const coluna of alvo) {
        for (const linha of linhas) {
          const opcao = linha.cells[coluna.id];
          if (!opcao) continue;
          const depois = pedido.noventa ? endIn90(lido.cents, "+") : lido.cents;
          todas.push({ coluna, opcao, nome: linha.name, antes: opcao.priceCents, depois: Math.max(0, depois) });
        }
      }
    } else {
      const regra = regraDoValor(pedido.valor, pedido.unidade, pedido.noventa);
      if (!(ruleAmount(regra.value) > 0)) return { mudam: [], zeradas: [], erro: "valorInvalido" };
      for (const coluna of alvo) {
        for (const linha of linhas) {
          const opcao = linha.cells[coluna.id];
          if (!opcao) continue;
          todas.push({ coluna, opcao, nome: linha.name, antes: opcao.priceCents, depois: newPrice(opcao.priceCents, regra) });
        }
      }
    }
  }
  const mudam = todas.filter((linha) => linha.depois !== linha.antes);
  const zeradas = zeroedRows(mudam.map((linha) => ({ linha, next: linha.depois }))).map((item) => item.linha);
  return { mudam, zeradas, erro: null };
}

/** A faixa de precos do impacto ("de R$ 32,00 a R$ 48,00 para R$ 35,20 a R$ 52,80"). */
export function faixaDoImpacto(mudam: readonly LinhaDoReajuste[]): { de: number; ate: number; para: number; paraAte: number } | null {
  if (!mudam.length) return null;
  const antes = mudam.map((linha) => linha.antes);
  const depois = mudam.map((linha) => linha.depois);
  return { de: Math.min(...antes), ate: Math.max(...antes), para: Math.min(...depois), paraAte: Math.max(...depois) };
}

/** Os dois exemplos reais: o sabor mais barato e o mais caro (pelo preco de antes). */
export function exemplosDoReajuste(mudam: readonly LinhaDoReajuste[]): LinhaDoReajuste[] {
  if (!mudam.length) return [];
  const ordenadas = [...mudam].sort((a, b) => a.antes - b.antes);
  const primeiro = ordenadas[0];
  const ultimo = ordenadas[ordenadas.length - 1];
  return primeiro === ultimo ? [primeiro] : [primeiro, ultimo];
}
