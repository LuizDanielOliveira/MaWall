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

## Onda 2 — paredes abertas: DL-01 admin + IA somente-leitura (`ade5742`)

Mesma janela, horas depois do GO. Ordem executada: bateria 49/49 PASS no
catálogo novo (`c5e68de`, que remove DELIVERY_ENABLED das condicionais
bloqueadas e admite AI_MODE=read-only sem provedor de rede) → push → 6/7
watchers rebuildados (menu corretamente SKIPPED) → `DELIVERY_ENABLED=true` +
`AI_MODE=read-only` aplicados nos 5 processos Node (env novo só depois do
código novo) → onda selada `ade5742` para alinhar o roster inteiro →
`release:smoke --expected-sha ade5742…` PASS (api, admin, menu) →
`/api/health/fleet` unânime: 5 papéis, um commit, uma migração, um schema.

| Serviço (roster) | Serviço Railway | Deployment ID (SUCCESS) | SHA servido |
| --- | --- | --- | --- |
| api | intelligent-charm | `c58e49b3-3923-41d7-ba03-0daa1f08f589` | `ade5742` |
| web | MaWall | `48e1d82b-b3eb-4807-a2bf-2083e5826bf4` | `ade5742` |
| menu | storefront | `381b4e46-5eeb-4587-910d-088e6ee3efa2` | `ade5742` |
| worker | restaurant-os-worker | `4631033c-b608-40d5-89b3-14fcbbcc4ecf` | `ade5742` |
| worker-outbound | restaurant-os-worker-outbound | `918caa83-3f49-4590-84aa-d57f71df8806` | `ade5742` |
| worker-analytics | restaurant-os-worker-analytics | `f5c180ad-e45d-4365-b529-22d6ce05031c` | `ade5742` |
| kafka-consumer | restaurant-os-kafka-consumer | `2e6137d5-b1d1-4cac-bcc5-ce3b9d188a92` | `ade5742` |

Nota de leitura do painel: o deployment anterior do kafka-consumer
(`c5e68de` + env novo) consta CRASHED no histórico — é o processo antigo
recebendo SIGTERM durante o drain da substituição, não uma falha do novo; o
substituto está SUCCESS com heartbeats no grupo.

Defeitos reais do handshake corrigidos nesta janela (todos commitados na main):
template Go do Railpack × Caddyfile, dist do help-catalog × dockerignore,
TRUST_PROXY legado × parser SEC-01, paredes do preflight (chave de IA presente,
iFood ligado, teto de storage ausente), predecessor em drenagem × fleetVerdict,
readiness mudo (agora loga `readiness_failed`), janela de SCAN da frota × 87k
chaves do Redis compartilhado, prefixo `/api` no runner de smoke.
