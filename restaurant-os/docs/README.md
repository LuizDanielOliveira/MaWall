# Documentação — onde está o estado e onde está o plano

1. **Estado do programa:** [`docs/program/current-state.md`](program/current-state.md), com [`README.md`](program/README.md) (P0 e gates) e [`blockers.md`](program/blockers.md) (paredes externas). É a única fonte do que está provado; `pnpm check:program-truth` a guarda a cada PR.
2. **Plano:** o **Plano Único de 02/09/2026** (etapas E0–E7, uma ordem de prova) é o único plano vigente. Ele substitui as Waves W1–W9, as Fases A–F e todo `plano-*.md`; nenhum outro documento o disputa, e, quando versionado, entra em `docs/program/`, ao lado do estado.
3. **Releases:** [`docs/releases/`](releases/) guarda manifestos, decisões do dono e evidências, por data e por SHA.
4. **Como operar:** [`docs/runbooks/`](runbooks/) e os runbooks e contratos na raiz de `docs/` (deploy, backup, incidentes, LGPD, observabilidade, regras de produto); README de código fica ao lado do código.
5. **História:** [`docs/archive/`](archive/README.md) reúne, por mês, os planos, pareceres, auditorias e ondas anteriores — contexto e evidência, nunca decisão. Cinco históricos ainda ficam fora do arquivo porque código os cita; a lista está no índice.
