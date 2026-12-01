import type { ModifierGroup, Product } from "../../../../lib/api";
import { precoNaLoja } from "../../model/a-partir-de";
import type { CasaTexto } from "../casa-contexto";
import { gruposNaLoja, montadorDe } from "../espelho/espelho-vitrine";
import type { EspelhoGrupo } from "../espelho/espelho-tipos";

/*
 * O CARTAO DO BALCAO, EM CONTA PURA (conceito 3.4 e 4.9: "Como o balcao ve").
 * E o cartao do Novo pedido de 1280 px para cima (`.npc-card`,
 * `features/novo-pedido/model/catalog-board.ts`), lido com as mesmas regras:
 *   - o nome de vitrine, sem o " - 1 ou 2 sabores" do cadastro (a etiqueta diz);
 *   - as etiquetas pelo grupo principal: o das metades na pizza, senao o 1o
 *     grupo (os obrigatorios primeiro); "56 sabores" quando e de sabor, senao
 *     "3 opcoes"; "inteira ou meio a meio" na pizza de duas metades;
 *   - a acao: "Montar" quando o produto tem grupo, "+" quando e simples;
 *   - pausado: riscado, a foto apagada e "Pausado" no lugar da acao.
 * A lista de produtos do servidor nao traz as opcoes: as etiquetas e o "a
 * partir de" saem de `groupsById` (achado 4 do juri do construtor). O "a
 * partir de" e o da loja (`precoNaLoja`, uma conta so no painel; risco R20).
 * Comentario sem acento (catraca de i18n).
 */

export type AcaoDoBalcao = "montar" | "mais" | "pausado";

export type CartaoDoBalcao = {
  nome: string;
  foto: string | null;
  /** A inicial no lugar da foto. */
  inicial: string;
  etiquetas: readonly CasaTexto[];
  preco: { centavos: number; aPartir: boolean };
  acao: AcaoDoBalcao;
};

const TEXTO = {
  sabores: "cardapio.casa.coluna.balcao.sabores",
  opcoes: "cardapio.casa.coluna.balcao.opcoes",
  meioAMeio: "cardapio.casa.coluna.balcao.meioAMeio",
} as const;

/** O nome de vitrine do balcao (`cardName`): sem o sufixo " - 1 ou 2 sabores". */
export function nomeDoBalcao(nome: string): string {
  const curto = String(nome)
    .replace(/\s*\p{Pd}\s*\d+\s+ou\s+\d+\s+sabor(es)?\s*$/iu, "")
    .trim();
  return curto || String(nome);
}

const minimo = (grupo: EspelhoGrupo) => (grupo.obrigatorio ? Math.max(1, grupo.min) : grupo.min);

/** Os grupos como o balcao os le (`builderGroups`): os obrigatorios primeiro, depois a ordem do vinculo. */
function gruposDoBalcao(grupos: readonly EspelhoGrupo[]): EspelhoGrupo[] {
  return grupos
    .map((grupo, indice) => ({ grupo, indice }))
    .sort((a, b) => Number(minimo(b.grupo) > 0) - Number(minimo(a.grupo) > 0) || a.indice - b.indice)
    .map(({ grupo }) => grupo);
}

export function cartaoDoBalcao(
  produto: Pick<Product, "name" | "imageUrl" | "priceCents" | "modifierGroups" | "builderKind" | "isActive" | "isAvailable">,
  gruposPorId: ReadonlyMap<string, ModifierGroup>,
): CartaoDoBalcao {
  const grupos = gruposDoBalcao(gruposNaLoja(produto, gruposPorId));
  const montador = montadorDe(
    produto.builderKind,
    grupos.map((grupo) => ({
      id: grupo.id,
      builderRole: grupo.papel,
      pricingMode: grupo.cobranca ?? "ADDITIVE",
      minSelected: grupo.min,
      maxSelected: grupo.max,
      isRequired: grupo.obrigatorio,
      isActive: true,
    })),
  );
  const metades = montador.kind === "explicit" ? (grupos.find((grupo) => grupo.id === montador.halves.id) ?? null) : null;
  const principal = metades ?? grupos[0] ?? null;
  const pausado = !(produto.isActive && produto.isAvailable);
  const etiquetas: CasaTexto[] = [];
  const aVenda = principal ? principal.opcoes.filter((opcao) => opcao.ativa).length : 0;
  if (!pausado && principal && aVenda > 0) {
    const deSabor = Boolean(metades) || /\bsabor/i.test(principal.nome.normalize("NFD"));
    etiquetas.push({ key: deSabor ? TEXTO.sabores : TEXTO.opcoes, params: { count: aVenda } });
  }
  if (!pausado && metades && metades.max >= 2) etiquetas.push({ key: TEXTO.meioAMeio });
  const preco = precoNaLoja(produto, gruposPorId);
  const nome = nomeDoBalcao(produto.name);
  return {
    nome,
    foto: typeof produto.imageUrl === "string" && produto.imageUrl.trim() ? produto.imageUrl.trim() : null,
    inicial: (Array.from(nome.trim())[0] ?? "").toLocaleUpperCase(),
    etiquetas,
    preco: { centavos: preco.centavos, aPartir: preco.aPartir },
    acao: pausado ? "pausado" : (produto.modifierGroups ?? []).length > 0 ? "montar" : "mais",
  };
}
