/**
 * A PIZZA MEIO A MEIO E UMA PIZZA SO (06/11/2026).
 *
 * Ate aqui a comanda imprimia cada complemento como "  + Grupo: opcao". Numa
 * pizza do montador isso virava
 *
 *   1x Pizza Doce Grande (8 pedacos) - 1 ou 2 sabores
 *     + Sabores doces (grande): Abacaxi
 *     + Sabores doces (grande): Banoffee
 *
 * e a cozinha da Caserita leu DUAS pizzas no primeiro pedido de teste. Os
 * sabores agora saem do meio dos complementos e viram metades: a comanda diz
 * "MEIO A MEIO (1 pizza, 2 sabores)" e lista "1/2 Abacaxi" e "1/2 Banoffee".
 *
 * O grupo de sabores e o mesmo que o montador cobra (`builder-pricing.ts`):
 * papel `HALVES` quando a composicao e explicita; nas composicoes antigas, sem
 * papel, o grupo que cobra a mais cara (`MAX_OF_SELECTED`). Produto que nao e
 * do montador nao muda nada.
 */

export type TicketModifierSource = {
  groupNameSnapshot: string;
  nameSnapshot: string;
  quantity: number;
  /**
   * Preco do complemento POR UNIDADE do item (o `extraCents` e
   * `sum(priceCents x quantity)`). So vem quando a comanda mostra valores.
   */
  priceCents?: number;
  /** Papel do grupo no montador (`STANDARD`, `SIZE`, `HALVES`). */
  builderRole?: string | null;
  pricingMode?: string | null;
};

export type TicketFlavor = {
  /** "INTEIRA", "1/2", "1/3"... */
  portion: string;
  name: string;
};

export type TicketItemLayout = {
  name: string;
  modifiers: Array<{ group: string; name: string; priceCents?: number }>;
  flavors?: TicketFlavor[];
};

/**
 * "... - 1 ou 2 sabores" no fim do nome e regra de VENDA ("pode escolher ate
 * dois"). Na comanda o papel ja diz quantos sabores foram, e o sufixo era
 * justamente o que fazia "2 sabores" parecer "2 pizzas".
 */
const FLAVOR_RULE_SUFFIX =
  /\s*[-–—]\s*\d+\s*(?:ou|a|até|ate)\s*\d+\s*sabor(?:es)?\s*$/iu;

function plain(modifier: TicketModifierSource) {
  // O adicional so aparece quando custa algo: "+ Borda de catupiry +R$ 8,00".
  const extra =
    typeof modifier.priceCents === 'number'
      ? modifier.priceCents * Math.max(modifier.quantity, 1)
      : 0;
  return {
    group: modifier.groupNameSnapshot,
    name:
      modifier.quantity > 1
        ? `${modifier.quantity}x ${modifier.nameSnapshot}`
        : modifier.nameSnapshot,
    ...(extra > 0 ? { priceCents: extra } : {}),
  };
}

function gcd(a: number, b: number): number {
  return b === 0 ? a : gcd(b, a % b);
}

function portionOf(part: number, whole: number): string {
  if (part >= whole) return 'INTEIRA';
  const divisor = gcd(part, whole);
  return `${part / divisor}/${whole / divisor}`;
}

export function ticketItemLayout(
  product: { name: string; builderKind?: string | null },
  modifiers: readonly TicketModifierSource[],
): TicketItemLayout {
  if (product.builderKind !== 'HALF_AND_HALF') {
    return { name: product.name, modifiers: modifiers.map(plain) };
  }
  const explicit = modifiers.some(
    (modifier) => modifier.builderRole === 'HALVES',
  );
  const isFlavor = (modifier: TicketModifierSource) =>
    explicit
      ? modifier.builderRole === 'HALVES'
      : (!modifier.builderRole || modifier.builderRole === 'STANDARD') &&
        modifier.pricingMode === 'MAX_OF_SELECTED';
  const flavorRows = modifiers.filter(isFlavor);
  const slices = flavorRows.reduce(
    (total, modifier) => total + Math.max(modifier.quantity, 1),
    0,
  );
  if (slices === 0) {
    return { name: product.name, modifiers: modifiers.map(plain) };
  }
  const flavors = flavorRows.map((modifier) => ({
    portion: portionOf(Math.max(modifier.quantity, 1), slices),
    name: modifier.nameSnapshot,
  }));
  const name = product.name.replace(FLAVOR_RULE_SUFFIX, '').trim();
  return {
    name: name || product.name,
    modifiers: modifiers.filter((modifier) => !isFlavor(modifier)).map(plain),
    flavors,
  };
}

/**
 * O titulo das metades, dito para nao deixar duvida de que e UMA pizza.
 * `quantity` e a quantidade do item ("2x" = cada pizza com os sabores).
 */
export function flavorHeading(
  flavors: readonly TicketFlavor[],
  quantity: number,
): string {
  if (flavors.length <= 1) return 'INTEIRA';
  const kind =
    flavors.length === 2 ? 'MEIO A MEIO' : `${flavors.length} SABORES`;
  return quantity > 1
    ? `${kind} (cada pizza com ${flavors.length} sabores)`
    : `${kind} (1 pizza, ${flavors.length} sabores)`;
}
