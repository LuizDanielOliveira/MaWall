# REL-00 — inventário de deployments do GO (14/08/2026)

Conferência autenticada via Railway CLI (projeto `zoological-energy`, ambiente
`production`) após a onda de selagem `df2e7e25` (7/7 SUCCESS) e o
`release:smoke --env production` PASS (API, admin e menu servindo o SHA
esperado; evidência em `artifacts/release/smoke/`).

Este arquivo é EVIDÊNCIA de inventário, não o manifesto congelado do candidato:
`rel-00-beta-candidate.json` mantém `EXTERNAL_INVENTORY_PENDING` por desenho —
os IDs entram no manifesto de EXECUÇÃO do ensaio REL-01 (template
`rel-01-rehearsal.template.json`), junto com aprovador e operador nomeados.

Rollback operacional: painel Railway → serviço → Deployments → **Redeploy** no
ID abaixo (imagem já construída; sem rebuild).

| Serviço (roster) | Serviço Railway | Deployment ID (SUCCESS) | SHA servido |
| --- | --- | --- | --- |
| api | intelligent-charm | `36c416be-48bf-4d95-8084-273f82a43469` | `df2e7e25` |
| web | MaWall | `0ee52fcf-6a44-4b71-842f-6ded345a0823` | `df2e7e25` |
| menu | storefront | `e4e3f709-d7a9-48e2-a6b4-3eb81710c6fc` | `df2e7e25` |
| worker | restaurant-os-worker | `123ec164-ee1d-40f2-a1a9-d4ffc83360c9` | `df2e7e25` |
| worker-outbound | restaurant-os-worker-outbound | `6eec4ff6-efc7-4aeb-bd24-59059efce3ba` | `df2e7e25` |
| worker-analytics | restaurant-os-worker-analytics | `0cb1e919-2986-40c5-81c0-026278210926` | `df2e7e25` |
| kafka-consumer | restaurant-os-kafka-consumer | `4e621383-0d04-49d9-bcf7-8b1311291f4d` | `df2e7e25` |
| db-backup | mawall-backup | `37f9925c-52f3-457b-806b-157630bdee11` | `a879e302` (cadência própria, cliente pg18) |
| db-backup-watchdog | db-backup-watchdog | pendente — Source/segredos do painel com o dono | — |
| synthetic-monitor | — | serviço ainda não provisionado | — |
| redpanda | restaurant-os-kafka | broker de terceiros; rollback não se aplica a release da aplicação | — |

Defeitos reais do handshake corrigidos nesta janela (todos commitados na main):
template Go do Railpack × Caddyfile, dist do help-catalog × dockerignore,
TRUST_PROXY legado × parser SEC-01, paredes do preflight (chave de IA presente,
iFood ligado, teto de storage ausente), predecessor em drenagem × fleetVerdict,
readiness mudo (agora loga `readiness_failed`), janela de SCAN da frota × 87k
chaves do Redis compartilhado, prefixo `/api` no runner de smoke.
