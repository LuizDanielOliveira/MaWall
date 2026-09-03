# /app/onboarding — Primeiros passos da filial

Auditada por mim, no laço principal, em 03/09/2026.

## Arquivos lidos
- `apps/web/src/components/onboarding/OnboardingChecklist.tsx` (:63, :222-230, :290, :328-329, :526-545)
- `services/api/src/onboarding/onboarding.service.ts` (ids de passo)
- `packages/help-catalog/src/inventory.ts` (`ONBOARDING_SURFACES`)

## Veredito
Passou. Os passos vêm do servidor (`api.onboardingCurrent`, `:63`) com `required`
por passo; progresso é calculado sobre a lista real (`:222-230`). Os **nove**
ids batem nas três pontas — servidor, painel e catálogo de ajuda
(`branch_operations business_profile catalog fiscal_setup go_live_review
impact_baseline payments_setup pos_integration team_access`). Aqui a deriva
que achei no catálogo de relatórios e integrações não aconteceu.

## Achados
Nenhum. Fica a nota: o portão de deriva que instalei no #176 cobre seções,
relatórios e abas de integração; superfícies de onboarding ainda dependem de
alguém comparar à mão, como fiz agora. Vale estender.

## Não consegui
- Não exercitei "concluir" um passo contra o servidor.
