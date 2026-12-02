import { parseMoneyTyped } from "../../../model/dinheiro";
import { newPrice, ruleAmount, type ReajusteRule } from "../../../model/reajuste";

/*
 * A REGUA DO PRECO DO LOTE (conceito 4.2, "Mudar preco"), pura. Dois jeitos:
 *   - "Mesmo preco": o valor digitado vale para todos os marcados (zero nunca:
 *     para parar de vender, a chave);
 *   - "Subir ou baixar": em % ou em R$, com o sinal no proprio valor ("10"
 *     sobe, "-10" baixa) e "Terminar em ,90" no sentido pedido.
 * A conta e a do reajuste da casa (`model/reajuste.ts`, `newPrice`): o mesmo
 * arredondamento e o mesmo ",90" do reajuste dos sabores. O campo nasce vazio
 * (nunca com 10). O produto montado (o preco vem do sabor) fica de fora: o
 * reajuste dele mora em Sabores. Nenhum preco sai <= 0: quem zeraria trava o
 * "Aplicar" e o servidor nunca recebe.
 * Comentario sem acento (catraca de i18n).
 */

export type JeitoDaRegua = "mesmo" | "mudar";
export type UnidadeDaRegua = "pct" | "abs";

export type Regua = {
  jeito: JeitoDaRegua;
  unidade: UnidadeDaRegua;
  /** O que a pessoa escreveu, como escreveu (vazio ao abrir). */
  valor: string;
  /** "Terminar em ,90" (so no "Subir ou baixar"). */
  noventa: boolean;
};

export const REGUA_VAZIA: Regua = { jeito: "mudar", unidade: "pct", valor: "", noventa: false };

export type LeituraDaRegua =
  | { tipo: "vazia" }
  | { tipo: "invalida" }
  /** "Mesmo preco" com zero: recusado, como no campo do produto. */
  | { tipo: "zero" }
  | { tipo: "ok"; centavos: number }
  | { tipo: "ok"; regra: ReajusteRule };

const SINAL = /^\s*([+-])\s*/;

/** Le o que a pessoa escreveu na regua. */
export function lerRegua(regua: Regua): LeituraDaRegua {
  const texto = regua.valor.trim();
  if (!texto) return { tipo: "vazia" };
  if (regua.jeito === "mesmo") {
    const lido = parseMoneyTyped(texto);
    if (!lido.ok) return { tipo: "invalida" };
    return lido.cents > 0 ? { tipo: "ok", centavos: lido.cents } : { tipo: "zero" };
  }
  const sinal = SINAL.exec(texto)?.[1] === "-" ? "-" : "+";
  const numero = texto.replace(SINAL, "");
  if (!numero || !/^[\d.,]+$/.test(numero)) return { tipo: "invalida" };
  /* O leitor de dinheiro da casa le "10", "7,5" e "1.000"; o que ele recusa vale 0. */
  const quanto = ruleAmount(numero);
  if (!(quanto > 0)) return { tipo: "invalida" };
  return { tipo: "ok", regra: { value: numero, sign: sinal, mode: regua.unidade, round: regua.noventa } };
}

export type ItemDaRegua = { id: string; nome: string; antes: number; montado: boolean };

export type PreviaDaRegua = {
  /** O preco novo de cada marcado que muda (id para centavos). */
  precos: ReadonlyMap<string, number>;
  /** Os que mudam, na ordem dos marcados, com o antes e o depois. */
  mudam: readonly { id: string; nome: string; antes: number; depois: number }[];
  /** Os montados (o preco vem do sabor) e os sem preco no "Subir ou baixar": ficam de fora. */
  deFora: readonly ItemDaRegua[];
  /** Quem ficaria com preco zero ou negativo: com algum, nada aplica. */
  zerados: readonly ItemDaRegua[];
  /** "de R$ 34,90 a R$ 43,89 para R$ 38,40 a R$ 48,30". */
  faixa: { deMin: number; deMax: number; paraMin: number; paraMax: number } | null;
};

const PREVIA_VAZIA: PreviaDaRegua = { precos: new Map(), mudam: [], deFora: [], zerados: [], faixa: null };

/** A previa da regua sobre os marcados (o que o celular mostra com o selo "Previa"). */
export function previaDaRegua(itens: readonly ItemDaRegua[], leitura: LeituraDaRegua): PreviaDaRegua {
  if (leitura.tipo !== "ok") return PREVIA_VAZIA;
  const precos = new Map<string, number>();
  const mudam: { id: string; nome: string; antes: number; depois: number }[] = [];
  const deFora: ItemDaRegua[] = [];
  const zerados: ItemDaRegua[] = [];
  for (const item of itens) {
    if (item.montado || ("regra" in leitura && !(item.antes > 0))) {
      deFora.push(item);
      continue;
    }
    const depois = "regra" in leitura ? newPrice(item.antes, leitura.regra) : leitura.centavos;
    if (!(depois > 0)) {
      zerados.push(item);
      continue;
    }
    if (depois === item.antes) continue;
    precos.set(item.id, depois);
    mudam.push({ id: item.id, nome: item.nome, antes: item.antes, depois });
  }
  const faixa = mudam.length
    ? {
        deMin: Math.min(...mudam.map((item) => item.antes)),
        deMax: Math.max(...mudam.map((item) => item.antes)),
        paraMin: Math.min(...mudam.map((item) => item.depois)),
        paraMax: Math.max(...mudam.map((item) => item.depois)),
      }
    : null;
  return { precos, mudam, deFora, zerados, faixa };
}
