import type { KitchenStation, Product } from "../../../../../lib/api";
import { linhaDaPendencia, rotuloDoConserto, type Pendencia } from "../../../model/completude";
import type { CasaLugar, CasaTexto } from "../../casa-contexto";
import type { AchadoDaBusca, FatoDoProduto } from "./filtros";

/*
 * A 2a LINHA DE CADA PRODUTO (conceito 4.2), pura. O que ela diz, na ordem e
 * so com o que existe:
 *   - em "Todas as marcas", as lojas onde ele vende ("Caserita e Dom Vitorio");
 *   - as escolhas: ate 2 nomes de grupo e "e mais 1";
 *   - a praca e o tempo ("Cozinha - 25 min");
 *   - "margem 68%", so com custo;
 *   - o preco do iFood da lente, so quando difere ("iFood R$ 69,90"; em
 *     "Todas as marcas", com a loja: "iFood - Dom R$ 69,90");
 *   - o preco de antes, riscado ("de R$ 79,90"), so quando existe;
 *   - o sabor que a busca achou ("tem o sabor Calabresa");
 *   - no fim, em suave, o primeiro "vende, mas confira" ou "falta completar"
 *     ("Falta: descricao").
 * Quando o produto NAO VENDE, a 2a linha vira o motivo e o conserto (o
 * primeiro motivo, na ordem de `menu-product-state.js`, e o conserto da
 * prontidao): "Nao vende: o Bar esta desligado - Ligar o Bar".
 * As frases sao da conta de prontidao (`completude.ts`); o que e so desta
 * linha devolve os dados, e quem desenha traduz.
 * Comentario sem acento (catraca de i18n).
 */

export type PrecoNoCanal = {
  /** O nome da loja da conexao, so em "Todas as marcas" ("Dom"); null: a lente ja diz qual. */
  loja: string | null;
  centavos: number;
};

export type ParteDaSegunda =
  | { tipo: "lojas"; nomes: readonly string[] }
  | { tipo: "escolhas"; grupos: readonly string[]; mais: number }
  | { tipo: "praca"; nome: string | null; minutos: number | null }
  | { tipo: "margem"; porcento: number }
  | { tipo: "canal"; loja: string | null; centavos: number }
  | { tipo: "antes"; centavos: number }
  | { tipo: "sabor"; nome: string; mais: number };

/** O conserto que mora na linha, ao lado do motivo. */
export type ConsertoDaLinha =
  /** O proprio campo da linha (o preco): tocar na frase leva o foco a ele. */
  | { tipo: "campo"; campo: string }
  /** "Por numa categoria": o painel preso com as categorias da loja. */
  | { tipo: "categoria"; rotulo: CasaTexto }
  /** "Ligar", "Ligar o Bar": liga a categoria ou a praca na hora. */
  | { tipo: "ligar"; entidade: "categoria" | "praca"; id: string; rotulo: CasaTexto }
  /** "Producao", "Ver Bordas": vai ao lugar do conserto. */
  | { tipo: "ir"; destino: Partial<CasaLugar>; rotulo: CasaTexto };

export type SegundaLinha =
  | { tipo: "motivo"; pendencia: Pendencia; frase: CasaTexto; conserto: ConsertoDaLinha | null }
  | { tipo: "normal"; partes: readonly ParteDaSegunda[]; falta: CasaTexto | null };

export type EntradaDaSegunda = {
  fato: FatoDoProduto;
  pracas: readonly KitchenStation[];
  /** As lojas onde o produto vende, so em "Todas as marcas" (vazio fora dela). */
  lojas: readonly string[];
  /** Os precos proprios do iFood que diferem do preco da loja. */
  precosNoCanal: readonly PrecoNoCanal[];
  /** O que a busca achou (o sabor), quando ha busca. */
  achado: AchadoDaBusca | null;
};

const MAX_GRUPOS = 2;

/** O nome de cada grupo do produto, na ordem do vinculo (a lista ja traz o nome). */
export function gruposDoProduto(produto: Pick<Product, "modifierGroups">): string[] {
  return [...(produto.modifierGroups ?? [])]
    .map((vinculo, indice) => ({ vinculo, indice }))
    .sort((a, b) => (a.vinculo.sortOrder ?? 0) - (b.vinculo.sortOrder ?? 0) || a.indice - b.indice)
    .map(({ vinculo }) => vinculo.modifierGroup?.name ?? "")
    .filter(Boolean);
}

/** A praca do produto pelo nome: a propria, ou a padrao para onde ele vai. */
export function nomeDaPraca(produto: Product, pracas: readonly KitchenStation[]): string | null {
  if (produto.type === "SERVICE") return null;
  const propria = produto.kitchenStationId ? pracas.find((praca) => praca.id === produto.kitchenStationId) : null;
  if (propria) return propria.name;
  return produto.kitchenStation?.name ?? produto.fallbackStation?.name ?? null;
}

/** O conserto da linha a partir do conserto da prontidao. */
export function consertoDaPendencia(pendencia: Pendencia): ConsertoDaLinha | null {
  const rotulo = rotuloDoConserto(pendencia, "linha");
  const conserto = pendencia.conserto;
  if (conserto.tipo === "campo") {
    if (conserto.campo === "categoria" && rotulo) return { tipo: "categoria", rotulo };
    return { tipo: "campo", campo: conserto.campo };
  }
  if (!rotulo) return null;
  if (conserto.tipo === "ligar") return { tipo: "ligar", entidade: conserto.entidade, id: conserto.id, rotulo };
  return { tipo: "ir", destino: conserto.destino, rotulo };
}

export function segundaLinha(entrada: EntradaDaSegunda): SegundaLinha {
  const { fato } = entrada;
  const motivo = fato.noCardapio ? fato.pendencias.find((pendencia) => pendencia.nivel === "naoVende") : undefined;
  if (motivo) {
    const frase = linhaDaPendencia(motivo);
    if (frase) return { tipo: "motivo", pendencia: motivo, frase, conserto: consertoDaPendencia(motivo) };
  }
  const { produto } = fato;
  const partes: ParteDaSegunda[] = [];
  if (entrada.lojas.length) partes.push({ tipo: "lojas", nomes: entrada.lojas });
  const grupos = gruposDoProduto(produto);
  if (grupos.length) partes.push({ tipo: "escolhas", grupos: grupos.slice(0, MAX_GRUPOS), mais: Math.max(0, grupos.length - MAX_GRUPOS) });
  const praca = nomeDaPraca(produto, entrada.pracas);
  const minutos = produto.preparationTimeMinutes && produto.preparationTimeMinutes > 0 ? produto.preparationTimeMinutes : null;
  if (praca || minutos) partes.push({ tipo: "praca", nome: praca, minutos });
  if (fato.margem !== null) partes.push({ tipo: "margem", porcento: Math.round(fato.margem) });
  for (const canal of entrada.precosNoCanal) partes.push({ tipo: "canal", loja: canal.loja, centavos: canal.centavos });
  const antes = produto.compareAtCents;
  if (typeof antes === "number" && antes > fato.preco) partes.push({ tipo: "antes", centavos: antes });
  if (entrada.achado && !entrada.achado.direto && entrada.achado.sabor) {
    partes.push({ tipo: "sabor", nome: entrada.achado.sabor, mais: Math.max(0, entrada.achado.sabores - 1) });
  }
  const aviso = fato.noCardapio ? fato.pendencias.find((pendencia) => pendencia.nivel === "confira" || pendencia.nivel === "completar") : undefined;
  return { tipo: "normal", partes, falta: aviso ? linhaDaPendencia(aviso) : null };
}
