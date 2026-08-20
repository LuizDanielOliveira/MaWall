# REL-00 — inventário histórico não revalidado (14/08/2026)

> **HISTORICAL_UNREVALIDATED / SUPERSEDED.** Este snapshot não descreve o
> estado atual e não pode selecionar rollback. O inventário canônico mais novo
> é `rel-00-railway-inventory-2026-08-20.json`; qualquer ensaio staging exige
> ainda um snapshot staging-before autenticado e separado.

Conferência autenticada via Railway CLI (projeto `zoological-energy`, ambiente
`production`) após a onda de selagem `df2e7e25` (7/7 SUCCESS) e o
`release:smoke --env production` PASS (API, admin e menu servindo o SHA
esperado; evidência em `artifacts/release/smoke/`).

Este arquivo é evidência histórica, não o manifesto congelado do candidato e
não o inventário executável do REL-01. Os IDs abaixo só podem ser usados para
auditoria do passado; nunca devem ser copiados para production ou staging
atuais sem nova leitura autenticada.

Rollback operacional: painel Railway → serviço → Deployments → **Redeploy** no
ID abaixo (imagem já construída; sem rebuild).

| Serviço (roster)   | Serviço Railway                | Deployment ID (SUCCESS)                                            | SHA servido                                 |
| ------------------ | ------------------------------ | ------------------------------------------------------------------ | ------------------------------------------- |
| api                | intelligent-charm              | `36c416be-48bf-4d95-8084-273f82a43469`                             | `df2e7e25`                                  |
| web                | MaWall                         | `0ee52fcf-6a44-4b71-842f-6ded345a0823`                             | `df2e7e25`                                  |
| menu               | storefront                     | `e4e3f709-d7a9-48e2-a6b4-3eb81710c6fc`                             | `df2e7e25`                                  |
| worker             | restaurant-os-worker           | `123ec164-ee1d-40f2-a1a9-d4ffc83360c9`                             | `df2e7e25`                                  |
| worker-outbound    | restaurant-os-worker-outbound  | `6eec4ff6-efc7-4aeb-bd24-59059efce3ba`                             | `df2e7e25`                                  |
| worker-analytics   | restaurant-os-worker-analytics | `0cb1e919-2986-40c5-81c0-026278210926`                             | `df2e7e25`                                  |
| kafka-consumer     | restaurant-os-kafka-consumer   | `4e621383-0d04-49d9-bcf7-8b1311291f4d`                             | `df2e7e25`                                  |
| db-backup          | mawall-backup                  | `37f9925c-52f3-457b-806b-157630bdee11`                             | `a879e302` (cadência própria, cliente pg18) |
| db-backup-watchdog | db-backup-watchdog             | pendente — Source/segredos do painel com o dono                    | —                                           |
| synthetic-monitor  | —                              | serviço ainda não provisionado                                     | —                                           |
| redpanda           | restaurant-os-kafka            | broker de terceiros; rollback não se aplica a release da aplicação | —                                           |

## Onda 2 — paredes abertas: DL-01 admin + IA somente-leitura (`ade5742`)

Mesma janela, horas depois do GO. Ordem executada: bateria 49/49 PASS no
catálogo novo (`c5e68de`, que remove DELIVERY_ENABLED das condicionais
bloqueadas e admite AI_MODE=read-only sem provedor de rede) → push → 6/7
watchers rebuildados (menu corretamente SKIPPED) → `DELIVERY_ENABLED=true` +
`AI_MODE=read-only` aplicados nos 5 processos Node (env novo só depois do
código novo) → onda selada `ade5742` para alinhar o roster inteiro →
`release:smoke --expected-sha ade5742…` PASS (api, admin, menu) →
`/api/health/fleet` unânime: 5 papéis, um commit, uma migração, um schema.

| Serviço (roster) | Serviço Railway                | Deployment ID (SUCCESS)                | SHA servido |
| ---------------- | ------------------------------ | -------------------------------------- | ----------- |
| api              | intelligent-charm              | `c58e49b3-3923-41d7-ba03-0daa1f08f589` | `ade5742`   |
| web              | MaWall                         | `48e1d82b-b3eb-4807-a2bf-2083e5826bf4` | `ade5742`   |
| menu             | storefront                     | `381b4e46-5eeb-4587-910d-088e6ee3efa2` | `ade5742`   |
| worker           | restaurant-os-worker           | `4631033c-b608-40d5-89b3-14fcbbcc4ecf` | `ade5742`   |
| worker-outbound  | restaurant-os-worker-outbound  | `918caa83-3f49-4590-84aa-d57f71df8806` | `ade5742`   |
| worker-analytics | restaurant-os-worker-analytics | `f5c180ad-e45d-4365-b529-22d6ce05031c` | `ade5742`   |
| kafka-consumer   | restaurant-os-kafka-consumer   | `2e6137d5-b1d1-4cac-bcc5-ce3b9d188a92` | `ade5742`   |

Nota de leitura do painel: o deployment anterior do kafka-consumer
(`c5e68de` + env novo) consta CRASHED no histórico — é o processo antigo
recebendo SIGTERM durante o drain da substituição, não uma falha do novo; o
substituto está SUCCESS com heartbeats no grupo.

## Onda 3 — endurecimento pós-abertura (`94583be`, madrugada de 15/08)

Bateria 49/49 PASS após quatro NO_GOs legítimos (vazamento de env do dev no
canário JOB-01, âncora do program-truth envelhecida, contrato do canário
outbox-kafka atualizado para park-sem-exit, tetos de bytes do gate de
navegador recalibrando os ganhos de boot). Conteúdo: fix de raiz do
crash-loop do kafka-consumer (relógio cliente Prisma 7 × clock_timestamp do
banco; park+seek em vez de exit; publisher realtime com whenReady), motor
Mapbox resistente a boot oculto + retry explícito, kernel remote-data sem
pisca de "Atualização pendente", realtime reconectando ao acordar, 403 por
razão, copy honesta da IA leitura, boot mais rápido dentro dos tetos.

Nota de handshake: o primeiro deploy da API reprovou healthcheck porque o
papel kafka-consumer estava ausente da frota durante a janela (o consumer
velho tinha morrido no crash-loop e o novo ainda subia) — prontidão
fail-closed funcionando como desenhada; o redeploy com o roster completo
passou. `/health/fleet` 503 durante a drenagem de réplica dupla é esperado
e se resolve com o TTL do heartbeat.

| Serviço (roster) | Serviço Railway                | Deployment ID (SUCCESS)                | SHA servido |
| ---------------- | ------------------------------ | -------------------------------------- | ----------- |
| api              | intelligent-charm              | `df04ac01-a79a-4126-bdcc-03006a1b0361` | `94583be`   |
| web              | MaWall                         | `7edbaab5-d7de-426b-a83f-698d9df2683c` | `94583be`   |
| menu             | storefront                     | `0ee54e34-0e14-4ba5-98de-0d315ab774bb` | `94583be`   |
| worker           | restaurant-os-worker           | `117eec7f-fd11-458b-8f1f-78a274dbffd0` | `94583be`   |
| worker-outbound  | restaurant-os-worker-outbound  | `6201ab74-1834-41a6-a891-947d33823ce6` | `94583be`   |
| worker-analytics | restaurant-os-worker-analytics | `f355ad4e-2b44-4508-bd87-d43c4f969bec` | `94583be`   |
| kafka-consumer   | restaurant-os-kafka-consumer   | `b03ca14b-a4db-4a9d-b7eb-e9b4cd3ae87d` | `94583be`   |

Provas da onda 3: `release:smoke` PASS (api/admin/menu no SHA esperado,
evidência em `artifacts/release/smoke/smoke-production-20260815T011131523Z.json`),
`/api/health/fleet` unânime (5 papéis, 1 commit, 1 migração, 1 schema),
consumer estável com os offsets antes venenosos digeridos sem um único
evento de park. db-backup-watchdog: build verde após corrigir
Source/config-as-code via API (faltam as credenciais read-only do R2, com o
dono).

Defeitos reais do handshake corrigidos nesta janela (todos commitados na main):
template Go do Railpack × Caddyfile, dist do help-catalog × dockerignore,
TRUST_PROXY legado × parser SEC-01, paredes do preflight (chave de IA presente,
iFood ligado, teto de storage ausente), predecessor em drenagem × fleetVerdict,
readiness mudo (agora loga `readiness_failed`), janela de SCAN da frota × 87k
chaves do Redis compartilhado, prefixo `/api` no runner de smoke.
