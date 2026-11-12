/*
 * A MONTAGEM GUARDADA (Quadro do cardapio, prototipo v4 aprovado em
 * 11/11/2026). Hoje sair da montagem descartava o que foi escolhido; agora,
 * com algo feito (sabor, opcao, observacao ou quantidade), a montagem fica no
 * rascunho como "Montando" e um toque a retoma igual. Editar uma linha e sair
 * continua descartando a edicao (a linha original fica, como antes).
 * Comentario sem acento (catraca de i18n).
 */
import type { BuildState } from "../np-context";
import { countIn } from "./builder-model";
import type { HeldBuild } from "./draft";

/**
 * Algo foi feito nesta montagem (o tamanho-base da pizza nao conta: veio
 * sozinho; a quantidade so conta se o operador a mudou AQUI: "2 x" da busca
 * abrindo o produto errado nao trava o pedido).
 */
export function buildHasContent(build: BuildState | null | undefined): boolean {
  if (!build) return false;
  if (build.pizza && (build.pizza.flavors[0] || build.pizza.flavors[1])) return true;
  if (build.note.trim() || build.qty !== (build.qty0 ?? 1)) return true;
  return Object.keys(build.picks).some((groupId) => countIn(build.picks, groupId) > 0);
}

/** A montagem como fica guardada no rascunho. */
export function heldOf(build: BuildState, name: string, key: string = build.holdKey ?? ""): HeldBuild {
  return {
    key,
    productId: build.productId,
    name,
    qty: build.qty,
    note: build.note,
    picks: build.picks,
    pizza: build.pizza,
    sizeId: build.sizeId,
  };
}

/** A montagem guardada de volta na tela, ja semeada (as escolhas sao as dela). */
export function buildOfHeld(held: HeldBuild, now: number): BuildState {
  return {
    productId: held.productId,
    editKey: null,
    fromConferir: false,
    qty: held.qty,
    note: held.note,
    picks: held.picks,
    pizza: held.pizza,
    sizeId: held.sizeId,
    hint: null,
    tried: false,
    seeded: true,
    page: 0,
    flavorQuery: "",
    openedAt: now,
    holdKey: held.key,
    // Retomada: o que foi guardado E conteudo (a quantidade tambem, R2). A
    // quantidade "de partida" so vale na 1a abertura (a que veio da busca).
    qty0: 1,
    fromHeld: true,
  };
}
