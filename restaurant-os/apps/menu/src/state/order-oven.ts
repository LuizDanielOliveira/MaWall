import type { JourneyStep, MenuCategory } from '../api';
import { flavorGroupOf } from './menu-view.ts';
import type { PastOrder } from './order-history.ts';
import type { OrderTimelineStep } from './order-presentation.ts';

/**
 * A PIZZA ASSANDO NO ACOMPANHAMENTO (prototipo v7, 19/11/2026).
 *
 * Tres coisas puras, que a tela so desenha:
 *
 *  1. `ovenPhotos`: as fotos dos sabores DESTE pedido. O acompanhamento do
 *     servidor nao manda sabores nem fotos (so nome, quantidade e preco do
 *     item), entao elas saem do pedido guardado neste aparelho, cruzado com o
 *     cardapio carregado. Em outro aparelho, ou com o sabor fora do cardapio,
 *     nao ha foto — e o cartao escuro aparece sem o disco, nunca com a pizza
 *     de outra pessoa.
 *  2. `ovenStage`: quanto do anel ja andou e o quanto a pizza ja "assou".
 *  3. `ovenTimeline`: as cinco etapas do desenho. A escada continua sendo a de
 *     `orderTimeline` (quatro grupos, com os horarios reais); aqui o grupo
 *     "em preparo" se abre em dois — "A loja aceitou" (com a hora do aceite) e
 *     "no forno" — e a hora sai da frase para a coluna da direita.
 */
export type OvenPhotos = {
  images: string[];
  /** Os sabores, na ordem do pedido ("Baiana", "A Moda"). */
  names: string[];
  /** As fotos sao de sabores de uma pizza montavel? (decide a palavra "forno"). */
  pizza: boolean;
};

const NO_PHOTOS: OvenPhotos = { images: [], names: [], pizza: false };

export function ovenPhotos(order: Pick<PastOrder, 'lines'> | null | undefined, categories: readonly MenuCategory[] | null | undefined): OvenPhotos {
  if (!order || !categories) return NO_PHOTOS;
  const items = new Map(categories.flatMap((category) => category.items).map((item) => [item.id, item]));
  let fallback: OvenPhotos = NO_PHOTOS;
  for (const line of order.lines) {
    const item = items.get(line.productId);
    if (!item) continue;
    // Na ORDEM DO PEDIDO (1a metade, 2a metade), e nao na do cadastro.
    const chosen = line.modifiers.map((modifier) => modifier.modifierId);
    // O grupo de sabores do produto; no par broto (sem papel), qualquer grupo
    // cujas opcoes escolhidas tenham foto.
    const groups = flavorGroupOf(item) ? [flavorGroupOf(item)!] : item.modifierGroups;
    for (const group of groups) {
      const flavors = chosen.map((id) => group.options.find((option) => option.id === id && option.imageUrl)).filter((option) => option !== undefined);
      if (flavors.length) return { images: flavors.slice(0, 2).map((option) => option.imageUrl!), names: flavors.slice(0, 2).map((option) => option.name), pizza: true };
    }
    if (!fallback.images.length && item.imageUrl) fallback = { images: [item.imageUrl], names: [], pizza: false };
  }
  return fallback;
}

export type OvenStage = {
  /** 0 = massa crua (enviado), 1 = aceito, 2 = no forno, 3 = pronta em diante. */
  bake: 0 | 1 | 2 | 3;
  /** Quanto do anel esta preenchido, de 0 a 1. */
  progress: number;
};

export function ovenStage(step: JourneyStep): OvenStage {
  switch (step) {
    case 'PENDING_REVIEW': return { bake: 0, progress: 0.06 };
    case 'ACEITO': return { bake: 1, progress: 0.25 };
    case 'EM_PREPARO': return { bake: 2, progress: 0.55 };
    case 'PRONTO':
    case 'PRONTO_PARA_RETIRAR':
    case 'SAIU_PARA_ENTREGA': return { bake: 3, progress: 0.82 };
    case 'ENTREGUE': return { bake: 3, progress: 1 };
    default: return { bake: 0, progress: 0 };
  }
}

export type OvenRung = {
  key: 'sent' | 'accepted' | 'preparing' | 'ready' | 'done';
  title: string;
  /** A hora da etapa ("19:43"), quando o servidor a mandou. */
  time: string;
  hint: string;
  state: OrderTimelineStep['state'];
};

/** "08:53 · confirmado pela loja" -> a hora e a frase; "08:52" -> so a hora. */
function split(hint: string): { time: string; hint: string } {
  const found = /^(\d{1,2}:\d{2})(?:\s·\s(.*))?$/.exec(hint);
  return found ? { time: found[1], hint: found[2] ?? '' } : { time: '', hint };
}

export function ovenTimeline(
  base: readonly OrderTimelineStep[],
  step: JourneyStep,
  copy: { accepted: string; baking: string },
  options: { pizza: boolean; table: boolean },
): OvenRung[] {
  const rungs: OvenRung[] = [];
  for (const rung of base) {
    const parts = split(rung.hint);
    // Na mesa a escada e a do salao (quatro grupos): nada de "aceitou" e "forno".
    if (rung.key !== 'preparing' || options.table) { rungs.push({ key: rung.key, title: rung.title, time: parts.time, hint: parts.hint, state: rung.state }); continue; }
    const accepted: OvenRung['state'] = step === 'PENDING_REVIEW' ? 'next' : step === 'ACEITO' ? 'now' : 'done';
    const preparing: OvenRung['state'] = step === 'PENDING_REVIEW' || step === 'ACEITO' ? 'next' : step === 'EM_PREPARO' ? 'now' : 'done';
    // A hora que vem no grupo e a do ACEITE; "no forno" nao tem hora propria no servidor.
    rungs.push({ key: 'accepted', title: copy.accepted, time: parts.time, hint: parts.time ? parts.hint : '', state: accepted });
    rungs.push({ key: 'preparing', title: options.pizza ? copy.baking : rung.title, time: '', hint: preparing === 'now' && !parts.time ? parts.hint : '', state: preparing });
  }
  return rungs;
}
