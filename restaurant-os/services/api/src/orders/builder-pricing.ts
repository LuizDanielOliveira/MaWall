export const BUILDER_ROLES = ['STANDARD', 'SIZE', 'HALVES'] as const;
export type BuilderRole = (typeof BUILDER_ROLES)[number];
export const MIN_BUILDER_MULTIPLIER_BPS = 2500;
export const MAX_BUILDER_MULTIPLIER_BPS = 100000;

type BuilderGroup = {
  id: string;
  builderRole?: string | null;
  pricingMode?: string | null;
  minSelected: number;
  maxSelected: number;
  isRequired: boolean;
  isActive: boolean;
};
export function builderGroupProblem(
  group: Omit<BuilderGroup, 'id' | 'isActive'>,
): string | null {
  const role = group.builderRole ?? 'STANDARD';
  if (!(BUILDER_ROLES as readonly string[]).includes(role))
    return 'Papel do grupo inválido.';
  if (role === 'STANDARD') return null;
  if (
    role === 'SIZE' &&
    group.pricingMode === 'ADDITIVE' &&
    group.isRequired &&
    group.minSelected === 1 &&
    group.maxSelected === 1
  )
    return null;
  if (
    role === 'HALVES' &&
    group.pricingMode === 'MAX_OF_SELECTED' &&
    group.isRequired &&
    group.minSelected === 1 &&
    group.maxSelected === 2
  )
    return null;
  return role === 'SIZE'
    ? 'Tamanho: escolha obrigatória de 1 opção, com preço aditivo.'
    : 'Metades: escolha obrigatória de 1 a 2 opções, cobrando a mais cara.';
}

/** Only explicit HALF_AND_HALF compositions opt into size pricing. */
export function builderConfiguration<T extends BuilderGroup>(
  kind: string | null | undefined,
  groups: readonly T[],
):
  | { kind: 'legacy' }
  | { kind: 'explicit'; halves: T; size: T | null }
  | { kind: 'invalid'; error: string } {
  if (kind !== 'HALF_AND_HALF') return { kind: 'legacy' };
  const active = groups.filter((group) => group.isActive);
  if (
    groups.every(
      (group) => !group.builderRole || group.builderRole === 'STANDARD',
    )
  )
    return { kind: 'legacy' };
  for (const group of active) {
    const problem = builderGroupProblem(group);
    if (problem) return { kind: 'invalid', error: problem };
  }
  const halves = active.filter((group) => group.builderRole === 'HALVES');
  const sizes = active.filter((group) => group.builderRole === 'SIZE');
  if (halves.length !== 1 || sizes.length > 1)
    return {
      kind: 'invalid',
      error:
        'O montador precisa de um grupo de metades e, no máximo, um grupo de tamanho.',
    };
  return { kind: 'explicit', halves: halves[0], size: sizes[0] ?? null };
}

export function validBuilderMultiplier(value: unknown): value is number {
  return (
    Number.isSafeInteger(value) &&
    (value as number) >= MIN_BUILDER_MULTIPLIER_BPS &&
    (value as number) <= MAX_BUILDER_MULTIPLIER_BPS
  );
}
