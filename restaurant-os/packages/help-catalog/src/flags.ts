/*
 * A BANDEIRA DA AJUDA, numa folha sozinha (09/10/2026).
 *
 * `apps/web/src/components/help/help-feature.ts` mora no caminho de TODA rota
 * do painel (OperationalDashboard) e so precisa desta constante. Importada de
 * `inventory.js`, ela arrastava o modulo inteiro de inventario (secoes,
 * relatorios, abas, passos de onboarding) para o fecho estatico de cada rota:
 * o empacotador nao parte um modulo, e o inventario e dividido com o chunk da
 * Ajuda. Eram ~1,9 KB de script transferidos em toda abertura do painel —
 * inclusive em Entregas, que estava a 91 B do teto por rota.
 *
 * `inventory.ts` reexporta daqui: o valor continua tendo uma fonte so.
 */
export const HELP_CENTER_FLAG = "HELP_CENTER_ENABLED";
