/**
 * OS PASSOS DO ONBOARDING, sem dependencia nenhuma.
 *
 * A lista vivia dentro de `onboarding.service.ts`, que importa Nest e Prisma
 * — e por isso o portao de deriva do catalogo de ajuda
 * (`scripts/check-help-catalog.mjs`) nao conseguia le-la: secoes, relatorios e
 * abas de integracao eram comparados com o catalogo a cada PR, e as nove
 * superficies de onboarding dependiam de alguem comparar a mao. Aqui e o
 * lugar que o portao importa; o servico reexporta.
 */
export const STANDARD_ONBOARDING_STEPS = [
  { key: 'business_profile', label: 'Perfil do restaurante', required: true },
  { key: 'branch_operations', label: 'Operacao da filial', required: true },
  { key: 'catalog', label: 'Cardapio e estoque', required: true },
  { key: 'team_access', label: 'Equipe e permissoes', required: true },
  {
    key: 'payments_setup',
    label: 'Configuracao de pagamentos',
    required: true,
  },
  // OPCIONAL desde 15/10/2026, por decisao do dono: "isso precisa ser 100%
  // simplificado, para no maximo ter 1 dia ou horas para alguem se interessar
  // pelo sistema e comecar a usar ele". A filial opera sem nota fiscal no
  // MaWall e liga a nota quando tiver certificado A1 e CSC
  // (docs/releases/nota-fiscal-e-maquininha-decisao-do-dono-2026-10-15.md).
  { key: 'fiscal_setup', label: 'Configuracao fiscal', required: false },
  {
    key: 'pos_integration',
    label: 'Integracao PDV em modo sombra',
    required: false,
  },
  { key: 'impact_baseline', label: 'Baseline de impacto', required: true },
  { key: 'go_live_review', label: 'Revisao de go-live', required: true },
] as const;

const CANONICAL_REQUIRED = new Map<string, boolean>(
  STANDARD_ONBOARDING_STEPS.map((step) => [step.key, step.required]),
);

/**
 * A LISTA CANONICA MANDA no que e obrigatorio, nao a linha gravada.
 *
 * Cada execucao grava `required` por etapa no dia em que nasce, e a migracao
 * `20260721110000_onboarding_canonical_required_steps` regravou a etapa fiscal
 * como obrigatoria em toda execucao aberta. Confiar na linha deixaria o
 * restaurante que comecou antes de 15/10/2026 preso a uma regra que o dono
 * revogou. Etapa desconhecida (nenhuma hoje) cai no valor gravado.
 */
export function canonicalStepRequired(key: string, persisted: boolean) {
  return CANONICAL_REQUIRED.get(key) ?? persisted;
}
