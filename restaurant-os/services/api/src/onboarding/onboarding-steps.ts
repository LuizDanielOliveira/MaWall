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
  { key: 'fiscal_setup', label: 'Configuracao fiscal', required: true },
  {
    key: 'pos_integration',
    label: 'Integracao PDV em modo sombra',
    required: false,
  },
  { key: 'impact_baseline', label: 'Baseline de impacto', required: true },
  { key: 'go_live_review', label: 'Revisao de go-live', required: true },
] as const;
