const group = (id: string, name: string, builderRole: string) => ({
  id, tenantId: 'fixture-network', branchId: 'fixture-design', name, builderRole,
  pricingMode: builderRole === 'HALVES' ? 'MAX_OF_SELECTED' : 'ADDITIVE',
  isRequired: builderRole !== 'STANDARD', minSelected: builderRole === 'STANDARD' ? 0 : 1,
  maxSelected: builderRole === 'HALVES' ? 2 : 1, isActive: true,
  modifiers: [0,1,2].map(i => ({ id: `${id}-option-${i}`, name: `Opção local ${i + 1}`, isActive: true, priceCents: i * 100, priceMultiplierBps: 10000 })),
});
const groups = [
  group('local-size', 'Design · Tamanho da montagem', 'SIZE'),
  group('local-fish', 'Design · Sabores de peixe', 'HALVES'),
  group('local-appetizer', 'Design · Sabores de petiscos', 'HALVES'),
  group('local-moqueca', 'Design · Sabores de moqueca', 'HALVES'),
  group('local-pizza', 'Design · Sabores de pizza', 'HALVES'),
  group('local-extra', 'Design · Complementos', 'STANDARD'),
];
let links: unknown[] = [];
export const apiFetch = async () => { throw new Error('A fixture bloqueia requisições reais'); };
export const api = {
  modifierGroups: async () => groups,
  productModifierGroups: async () => links,
  updateProductModifierGroups: async (_token: string, productId: string, selected: { modifierGroupId: string }[]) => {
    links = selected.map((entry, index) => ({ ...entry, id: `local-link-${index}`, productId, modifierGroup: groups.find(group => group.id === entry.modifierGroupId) }));
    window.dispatchEvent(new Event('fixture-saved'));
    return links;
  },
};
