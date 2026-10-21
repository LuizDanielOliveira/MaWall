# Estado atual do programa — derivado

> Projeção conservadora do Git para `main@0f26a9a8`, gerada por
> `scripts/project-program-truth.mjs`. Não há fonte do Control Plane v4
> disponível ou versionada; nenhum estado antigo é promovido sem prova atual no
> SHA exato.

```yaml
baseline_sha: 0f26a9a8e77bcd3763fa17296578453a9b95780b
baseline_short: 0f26a9a8
generated_at: 2026-10-20
derived_digest: 1ebc3abda3acefda
supersedes_sha: 94bdf4501a0794bfdb1f7d89384199102e1b2e6c
control_plane_version: UNVERIFIED
control_plane_generation: UNAVAILABLE_NOT_VERSIONED
live_ledger_events: UNVERIFIED
live_evidence_records: UNVERIFIED
legacy_claimed_ledger_events: 626
legacy_claimed_ledger_items: 51
legacy_claimed_registry_capabilities: 119
legacy_claimed_blockers_total: 25
legacy_claimed_blockers_open: 18
```

## 0. Ancoragem e supersessão

- **Candidato reancorado:** `0f26a9a8e77bcd3763fa17296578453a9b95780b`
- **Branch:** `main`
- **Data do commit alvo:** 2026-10-20
- **Projetor:** `node scripts/project-program-truth.mjs --sha=0f26a9a8e77bcd3763fa17296578453a9b95780b`
- **Gate de merge:** `MERGED_WITH_LOCAL_VALIDATION`
- **Gate público:** `NO_GO`

Esta projeção substitui a ancorada em `94bdf450`, 97 commits atrás na mesma
linha de história.

Os commits que contêm esta projeção ficam à frente do candidato técnico: um
arquivo dentro de um commit não pode conter o próprio SHA. O CI deve rodar de
novo no HEAD final da projeção antes do merge.

## 1. Evidência same-SHA

| Prova                                                                             | Resultado                                                                                                                                    | SHA        |   Δ | Evidência                                                                                                                                                                                                                                                                                                |
| --------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- | ---------- | --: | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Histórico: CI exact-main                                                          | `failure`                                                                                                                                    | `7bbdf62f` | 843 | [run 33523702806](https://github.com/LuizDanielOliveira/MaWall/actions/runs/33523702806)                                                                                                                                                                                                                 |
| Histórico: Chromium exact-main                                                    | `skipped`; nenhum shard ou artifact same-SHA                                                                                                 | `7bbdf62f` | 843 | jobs de build, shards e agregação foram pulados no run `33523702806`                                                                                                                                                                                                                                     |
| Histórico: segurança exact-main                                                   | somente `Portable Semgrep SAST` comprovado                                                                                                   | `7bbdf62f` | 843 | [run 33523702811](https://github.com/LuizDanielOliveira/MaWall/actions/runs/33523702811)                                                                                                                                                                                                                 |
| Pagamento real: cartão e Pix observados na #305                                   | cartão de R$ 1,00 capturado no PSP e liquidado no MaWall; Pix existentes consultados                                                         | `377b131f` | 600 | [PR #305](https://github.com/LuizDanielOliveira/MaWall/pull/305)                                                                                                                                                                                                                                         |
| Histórico: primeiro backup produtivo restaurado em PostgreSQL local               | VERIFIED somente no cluster local isolado; 433 métricas coincidentes                                                                         | `ec5d8869` | 589 | [restore de 22/09](../releases/evidence/restore-current-local-2026-09-22.md)                                                                                                                                                                                                                             |
| Histórico: estorno inicialmente sem confirmação externa                           | 162 testes distintos locais aprovados; POST sandbox HTTP 500, sem estorno confirmado                                                         | `79f462a7` | 587 | [estorno de 22/09](../releases/evidence/mercadopago-refund-validation-2026-09-22.md)                                                                                                                                                                                                                     |
| Histórico 41105334: preflight oficial                                             | FAIL em versioned-candidate-manifest; identidade, toolchain e worktree PASS                                                                  | `41105334` | 540 | [preflight de 22/09](../releases/evidence/release-freeze-preflight-2026-09-22.json)                                                                                                                                                                                                                      |
| Histórico 41105334: CI oficial                                                    | startup_failure; nenhuma prova CI aprovada no candidato                                                                                      | `41105334` | 540 | [run 35728082658](https://github.com/LuizDanielOliveira/MaWall/actions/runs/35728082658)                                                                                                                                                                                                                 |
| Histórico 41105334: frota e schema autenticados                                   | 13 serviços; banco 254/254, frota backend saudável e tenant guard enforce; painel 41105334, backend 7be9f5b2                                 | `41105334` | 540 | [snapshot sanitizado](../releases/evidence/release-freeze-observation-2026-09-22.json)                                                                                                                                                                                                                   |
| Salão 3D: contratos locais anteriores ao merge                                    | 2843/2843 PASS em build local; não substitui CI oficial                                                                                      | `2099d983` | 541 | [PR #309](https://github.com/LuizDanielOliveira/MaWall/pull/309)                                                                                                                                                                                                                                         |
| Histórico 41105334: manifestos e presença de três backups                         | 20, 21 e 22/09: três backups distintos, schema 251; HEAD não prova conteúdo restaurável                                                      | `41105334` | 540 | [inspeção dos três backups](../releases/evidence/backup-latest-three-2026-09-22.json)                                                                                                                                                                                                                    |
| Monitor sintético: recuperação e dois ciclos naturais                             | HEALTHY em 17:50 e 18:01 UTC; checkout, acompanhamento, cancelamento e heartbeat confirmados                                                 | `7be9f5b2` | 546 | [monitor recuperado](../releases/evidence/synthetic-restored-2026-09-22.md)                                                                                                                                                                                                                              |
| Histórico 22/09: estorno sandbox e recuperação do domínio local                   | PSP 201/approved e refunded 100 centavos; intenção local SUCCEEDED/REFUNDED e uma reversão                                                   | `41105334` | 540 | [recuperação do estorno](../releases/evidence/refund-sandbox-recovery-2026-09-22.md)                                                                                                                                                                                                                     |
| Backup restaurado, upgrade 254 e leitura pela API isolada                         | 439 indicadores preservados; upgrade 251→254 e seis verificações HTTP aprovadas                                                              | `41105334` | 540 | [restore e API](../releases/evidence/restore-schema254-and-api-read-smoke-2026-09-22.md)                                                                                                                                                                                                                 |
| Mapas e endereços: validação local antes do merge 311                             | 50 etapas requeridas aprovadas em composição; API 7965, painel 2861 e loja 838 testes                                                        | `a42b191d` | 527 | [revisão de mapas](../reviews/map-address-precision-2026-09-22.md)                                                                                                                                                                                                                                       |
| Histórico d003aede: merge 311                                                     | MERGED na main; merge não equivale a promoção ou a receipt GO                                                                                | `d003aede` | 525 | [PR #311](https://github.com/LuizDanielOliveira/MaWall/pull/311)                                                                                                                                                                                                                                         |
| Histórico d003aede: CI oficial                                                    | três runs completed/startup_failure; nenhuma aprovação CI no candidato                                                                       | `d003aede` | 525 | [run 35767550752](https://github.com/LuizDanielOliveira/MaWall/actions/runs/35767550752), [run 35767551524](https://github.com/LuizDanielOliveira/MaWall/actions/runs/35767551524), [run 35767542712](https://github.com/LuizDanielOliveira/MaWall/actions/runs/35767542712)                             |
| Histórico d003aede: frota e schema autenticados                                   | API, painel, cardápio e quatro workers em d003aede; 254 migrations e zero pendências                                                         | `d003aede` | 525 | [observação das 21:57 UTC](../releases/evidence/final-release-observation-2026-09-22T21-57-30-348Z-d003aede3342b9c7dfcaf435aa4d9bd96933ad18.json)                                                                                                                                                        |
| Histórico d003aede: inventário com vínculo válido e nove findings                 | AUTHENTICATED_PARTIAL; nove findings; hash/frescor/binding/autoridade sem problemas de validação                                             | `d003aede` | 525 | [binding do inventário](../releases/evidence/final-inventory-binding-2026-09-22.json), [inventário arquivado](../releases/evidence/railway-inventory-d003aede-2026-09-22.json)                                                                                                                           |
| Histórico d003aede: identidade e ciclo natural do watchdog                        | seis checks de identidade healthy/OK em d003aede no ciclo natural das 22:00 UTC; leitura dentro da tolerância                                | `d003aede` | 525 | [watchdog publicado e observado](../releases/evidence/watchdog-release-identity-2026-09-22.md)                                                                                                                                                                                                           |
| Backup nativo 254 e API d003aede restaurada localmente                            | 439 indicadores conferidos, zero migrations aplicadas, seis verificações HTTP aprovadas                                                      | `d003aede` | 525 | [backup 254 e API recuperada](../releases/evidence/backup-native254-and-api-d003aede-2026-09-22.md)                                                                                                                                                                                                      |
| Provas operacionais incorporadas: merge 310                                       | MERGED em c892da71; sem promoção                                                                                                             | `c892da71` | 513 | [PR #310](https://github.com/LuizDanielOliveira/MaWall/pull/310)                                                                                                                                                                                                                                         |
| Preflight e verify oficiais em c892da71                                           | quatro fases PASS; FAIL em candidate-migration-policy, sem executar as fases seguintes                                                       | `c892da71` | 513 | [preflight](../releases/evidence/release-preflight-c892da71-2026-09-22.json), [verify](../releases/evidence/release-verify-c892da71-2026-09-22.json)                                                                                                                                                     |
| Portal Agora: implementação e validação local composta                            | 841 testes, incluindo 206 do portal; builds/typecheck e jornadas Chromium com fixtures                                                       | `62032190` | 524 | [revisão do portal](../reviews/courier-agora-mobile-2026-09-22.md)                                                                                                                                                                                                                                       |
| Candidato 3cfcb5cb: merge 312 e publicação do portal                              | MERGED; cardápio/portal SUCCESS em 3cfcb5cb; API/painel/workers preservados em d003aede                                                      | `3cfcb5cb` | 510 | [PR #312](https://github.com/LuizDanielOliveira/MaWall/pull/312), [publicação](../releases/evidence/courier-release-publication-2026-09-22.md), [snapshot das 22:35 UTC](../releases/evidence/final-release-observation-2026-09-22T22-35-33-279Z-3cfcb5cb5cde468dd7f2ebf1946ef68f83094788.json)          |
| Candidato 3cfcb5cb: CI oficial                                                    | startup_failure nos dois runs observados; sem CI ou segurança aprovados                                                                      | `3cfcb5cb` | 510 | [run 35791733475](https://github.com/LuizDanielOliveira/MaWall/actions/runs/35791733475), [run 35791728201](https://github.com/LuizDanielOliveira/MaWall/actions/runs/35791728201)                                                                                                                       |
| Inventário 3cfcb5cb: vínculo válido, completude parcial                           | AUTHENTICATED_PARTIAL; 14 findings; validações de manifesto/inventário/frescor/binding/autoridade sem erro                                   | `3cfcb5cb` | 510 | [binding atualizado](../releases/evidence/final-inventory-binding-3cfcb5cb-2026-09-22.json)                                                                                                                                                                                                              |
| Watchdog 3cfcb5cb: publicação com roster explícito                                | PUBLISHED_IDENTITY_CONFIRMED_AWAIT_NATURAL_CRON às 22:34 UTC                                                                                 | `3cfcb5cb` | 510 | [publicação do watchdog](../releases/evidence/watchdog-3cfcb5cb-publish-2026-09-22T22-33-53-420Z.json)                                                                                                                                                                                                   |
| Medidor PUB-03: correção local posterior à publicação 3cfcb5cb                    | quatro checkouts claros e dois percursos do portal PASS; 28 testes do gate PASS                                                              | `a7e507d5` | 509 | [diagnóstico e validação do medidor](../reviews/courier-agora-mobile-2026-09-22.md#acompanhamento-textarea-recolhido-no-pub-03)                                                                                                                                                                          |
| Histórico 3cfcb5cb: leitura anterior à recuperação natural do menu                | às 22:43, dois estados persistidos do menu ainda falhavam; última observação 22:30, anterior à publicação do novo roster                     | `3cfcb5cb` | 510 | [snapshot antecedente](../releases/evidence/watchdog-3cfcb5cb-observe-2026-09-22T22-43-33-189Z.json)                                                                                                                                                                                                     |
| Watchdog 3cfcb5cb: recuperação natural observada às 22:45                         | menu-health/menu-version healthy/OK no ciclo 22:45:09.555; oito estados saudáveis, seis identidades correspondentes; OBSERVED_NOT_YET_FINAL  | `3cfcb5cb` | 510 | [observação natural](../releases/evidence/watchdog-3cfcb5cb-observe-2026-09-22T22-45-08-258Z.json)                                                                                                                                                                                                       |
| Estorno real de cartão: confirmação produtiva em 23/09                            | R$ 1,00 refunded no PSP; intent SUCCEEDED/REFUNDED, uma tentativa e uma compensação                                                          | `d003aede` | 525 | [confirmação do estorno real](../releases/evidence/refund-live-confirmation-2026-09-23T02-56-39-717Z.json)                                                                                                                                                                                               |
| Rollback de builds locais sobre restauração sintética 254                         | d003aede→7be9f5b2→d003aede PASS; 18 GET, 33 controles negativos e 189 indicadores preservados                                                | `d003aede` | 525 | [recibo do rollback local](../releases/evidence/artifact-rollback-local-2026-09-23.json)                                                                                                                                                                                                                 |
| Checkout móvel: falhas e recuperação com servidor simulado                        | 4/4 casos novos PASS; 77 testes de produto e 28 do gate PASS                                                                                 | `0fa03745` | 505 | [matriz móvel de 23/09](../reviews/mobile-checkout-operational-validation-2026-09-23.md)                                                                                                                                                                                                                 |
| Watchdog 3cfcb5cb: observação posterior à tolerância em 23/09                     | HEALTHY_EXACT_RELEASE_STATES_READ_AFTER_GRACE; oito estados saudáveis e seis identidades correspondentes                                     | `3cfcb5cb` | 510 | [leitura de 03:00–03:01 UTC](../releases/evidence/watchdog-3cfcb5cb-observe-2026-09-23T03-00-48-818Z.json)                                                                                                                                                                                               |
| Integração #314 em 23/09: seis deployments confirmados                            | MERGED às 03:11:20 UTC; sete commits incorporados, sem promoção                                                                              | `cea8e2c8` | 497 | [PR #314](https://github.com/LuizDanielOliveira/MaWall/pull/314)                                                                                                                                                                                                                                         |
| CI oficial cea8e2c8: indisponibilidade após o merge #314                          | startup_failure nos três runs; sem CI ou segurança oficiais aprovados                                                                        | `cea8e2c8` | 497 | [run 35813345691](https://github.com/LuizDanielOliveira/MaWall/actions/runs/35813345691), [run 35813346476](https://github.com/LuizDanielOliveira/MaWall/actions/runs/35813346476) e [run 35813341776](https://github.com/LuizDanielOliveira/MaWall/actions/runs/35813341776)                            |
| Três backups diários históricos: restauração profunda local em 23/09              | 3/3 VERIFIED em PostgreSQL 18.6 isolado; schema 251 e 433/433/439 indicadores reconciliados                                                  | `cea8e2c8` | 497 | [relatório dos três restores](../releases/evidence/restore-three-natural-2026-09-23.md), [sumário](../releases/evidence/restore-three-natural-2026-09-23-031739-summary.json) e [hashes/cleanup](../releases/evidence/restore-three-natural-2026-09-23-postchecks.json)                                  |
| Interface de estorno em produção: publicação cea8e2c8                             | mensagem de estorno confirmado e compensação existentes; nenhuma nova devolução enviada                                                      | `cea8e2c8` | 497 | [observação autenticada da UI](../releases/evidence/refund-ui-production-cea8e2c8-2026-09-23.json)                                                                                                                                                                                                       |
| Snapshot cea8e2c8 às 03:36 UTC: identidade e schema, fleet 503                    | seis deployments SUCCESS; API 200/cea8e2c8, schema 254/enforce; fleet 503 por commit-drift                                                   | `cea8e2c8` | 497 | [snapshot autenticado de 03:36 UTC](../releases/evidence/final-release-observation-2026-09-23T03-36-52-654Z-cea8e2c86277fca9ff3197f3e03a2c7db9732d25.json)                                                                                                                                               |
| Inventário cea8e2c8: renovação e binding em 23/09                                 | AUTHENTICATED_PARTIAL, nove findings; validações manifesto/inventário/frescor/binding/autoridade sem erro                                    | `cea8e2c8` | 497 | [binding de 03:38 UTC](../releases/evidence/final-inventory-binding-cea8e2c8-2026-09-23.json)                                                                                                                                                                                                            |
| Watchdog cea8e2c8: publicação do novo roster                                      | PUBLISHED_IDENTITY_CONFIRMED_AWAIT_NATURAL_CRON às 03:31 UTC                                                                                 | `cea8e2c8` | 497 | [publicação do watchdog](../releases/evidence/watchdog-cea8e2c8-publish-2026-09-23T03-30-35-862Z.json)                                                                                                                                                                                                   |
| Watchdog cea8e2c8: primeira observação anterior à tolerância                      | OBSERVED_NOT_YET_FINAL às 03:38:29 UTC; grace não encerrada, estados persistidos ainda em falha                                              | `cea8e2c8` | 497 | [primeira observação do novo roster](../releases/evidence/watchdog-cea8e2c8-observe-2026-09-23T03-37-57-425Z.json)                                                                                                                                                                                       |
| Frota cea8e2c8: recuperação observada às 03:38:28 UTC                             | GET 200, ok=true, cinco membros cea8e2c8 e problems=[]                                                                                       | `cea8e2c8` | 497 | [diagnóstico posterior da frota](../releases/evidence/fleet-readonly-diagnostic-2026-09-23T03-38-28-353Z.json)                                                                                                                                                                                           |
| Publicação cea8e2c8: sonda oficial strict e identidade complementar               | exitCode=0/verified=true; três verificações complementares PASS às 03:38:52 UTC                                                              | `cea8e2c8` | 497 | [recibo da sonda strict](../releases/evidence/published-sha-strict-cea8e2c8-2026-09-23T03-38-52-959Z-e1e0c08d.json)                                                                                                                                                                                      |
| Watchdog cea8e2c8: recuperação natural de api-fleet às 03:40 UTC                  | api-fleet healthy/OK e identidades correspondentes; OBSERVED_NOT_YET_FINAL às 03:42:18                                                       | `cea8e2c8` | 497 | [última observação do watchdog](../releases/evidence/watchdog-cea8e2c8-observe-2026-09-23T03-41-47-113Z.json)                                                                                                                                                                                            |
| Convergência de migrations com fallback publicado 6d720b20                        | 7 grupos PASS; 36/36 integração, 88/88 unitários do export e 104/104 testes locais de gates                                                  | `6d720b20` | 480 | [prova de convergência](../releases/evidence/migration-convergence-6d720b20-2026-09-23.md) e [recibo fixado](../releases/evidence/migration-convergence-6d720b20-2026-09-23.json)                                                                                                                        |
| Roster autenticado 6d720b20 às 08:57 UTC                                          | API/kafka-consumer SUCCESS e canRedeploy=true; AUTHENTICATED_PARTIAL com nove findings                                                       | `6d720b20` | 480 | [inventário renovado](../releases/evidence/railway-inventory-go-onboarding-2026-09-23.json)                                                                                                                                                                                                              |
| Watchdog 6d720b20 após a tolerância                                               | HEALTHY_EXACT_RELEASE_STATES_READ_AFTER_GRACE, 8/8 checks; encerrado 08:27:07 UTC                                                            | `6d720b20` | 480 | [observação after-grace](../releases/evidence/watchdog-recovery-after-grace-2026-09-23T08-26-41-097Z.json)                                                                                                                                                                                               |
| Sintético natural observado às 09:00 UTC                                          | 8 HEALTHY em duas horas; últimos ciclos 08:45:59.856 e 09:00:33.339                                                                          | `6d720b20` | 480 | [monitor sintético](../releases/evidence/synthetic-recovery-natural-2026-09-23T09-00-38-631Z.json)                                                                                                                                                                                                       |
| Backup schema 256 e recuperação isolada da base 6d720b20                          | VERIFIED: 444 métricas, API, três workers, reload Redis AOF e replay sem duplicação                                                          | `6d720b20` | 480 | [ensaio e limites](../releases/evidence/recovery-observability-2026-09-23.md), [sumário final](../releases/evidence/recovery-schema 256-2026-09-23T08-59-56-380Z-summary.json) e [manifestos recentes](../releases/evidence/recovery-backups-readonly-2026-09-23T09-00-51-857Z.json)                     |
| Pagamentos reais existentes reconfirmados por leitura às 08:25–08:30              | 4 Pix approved/accredited correspondentes e cartão de R$ 1,00 integralmente refunded                                                         | `6d720b20` | 480 | [PSP somente leitura](../releases/evidence/payment-provider-readonly-2026-09-23T08-25-15-565Z.json), [refund persistido/PSP](../releases/evidence/refund-live-confirmation-2026-09-23T08-30-51-736Z.json) e [classificação da fila](../releases/evidence/financial-queue-classification-2026-09-23.json) |
| Recuperação de disputa conhecida sem callback final — continuação local           | 28/28 testes PostgreSQL e 85/85 unitários; lint PASS                                                                                         | `6d720b20` | 480 | [correção e prova financeira](../releases/evidence/financial-recovery-go-2026-09-23.md) e [recibo com hashes](../releases/evidence/financial-recovery-go-2026-09-23.json)                                                                                                                                |
| Recuperação do checkout após resposta perdida — Chromium local                    | 3/3 jornadas PASS em 390×844; mesmo comando, um pedido e uma cobrança                                                                        | `6d720b20` | 480 | [relatório de recuperação](../releases/evidence/menu-payment-recovery-2026-09-23.md) e [recibo](../releases/evidence/menu-payment-recovery-2026-09-23.json)                                                                                                                                              |
| Onboarding iFood gerenciado — autoridade e concorrência locais                    | 10/10 testes PostgreSQL; dois cadastros concorrentes sob quota um produzem um DRAFT                                                          | `6d720b20` | 480 | [recibo com hashes](../releases/evidence/ifood-managed-onboarding-pg-2026-09-23.json) e [síntese da rodada](../releases/evidence/go-onboarding-assessment-2026-09-23.md)                                                                                                                                 |
| Interface de onboarding iFood — continuação local                                 | 38/38 componentes/payload e 73/73 unitários API; build, typecheck e lint passaram                                                            | `6d720b20` | 480 | [validação de interface e limites](../releases/evidence/integration-onboarding-ui-2026-09-23.md)                                                                                                                                                                                                         |
| Cinco frentes: processos locais reais                                             | Background, conta nova e Kafka/outbox PASS; 97 contratos; 40 chamadas HTTP                                                                   | `fd69154b` | 464 | [evidência](../releases/evidence/go-process-proof-2026-09-23.md)                                                                                                                                                                                                                                         |
| Cinco frentes: monitor natural e responsável humano                               | 8/8 checks e 8 jornadas saudáveis; Luiz recebeu alerta e assumiu resposta                                                                    | `276921da` | 468 | [evidência](../releases/evidence/recovery-monitor-close-five-2026-09-23.md)                                                                                                                                                                                                                              |
| Cinco frentes: restore e rollback atualizados                                     | Backup real 256; 444 métricas; 15 capturas/15 deduplicações; rollback local PASS                                                             | `276921da` | 468 | [evidência](../releases/evidence/recovery-monitor-close-five-2026-09-23.md)                                                                                                                                                                                                                              |
| Cinco frentes: encerramento sem captura protegido                                 | 72 unitários e 22 PostgreSQL PASS; censo DLQ completo                                                                                        | `fd69154b` | 464 | [evidência](../releases/evidence/financial-exceptions-closure-2026-09-23.md)                                                                                                                                                                                                                             |
| Cinco frentes: roteiro físico móvel adiado                                        | PENDING_PHYSICAL_DEVICE; fluxo normal relatado no iPhone 12/Safari                                                                           | `fd69154b` | 464 | [evidência](../releases/evidence/mobile-field-status-2026-09-23.md)                                                                                                                                                                                                                                      |
| iFood: aplicativo aprovado em 25/09, Order e Events homologados                   | e-mail "Homologação aprovada" e Portal "Parcialmente homologado"; Merchant não homologado; nenhuma loja de produção                          | `84f29afd` | 415 | [observação de 25/09](../releases/evidence/ifood-portal-observation-2026-09-25.json) e [decisão do dono](../releases/ifood-pedidos-decisao-do-dono-2026-09-25.md)                                                                                                                                        |
| Merges de 25/09: 345, 347, 348, 349 e 346                                         | MERGED 14:01–14:32 UTC; portão local 53/53 na mesma árvore do main                                                                           | `84f29afd` | 415 | [publicação e relatos de 25/09](../releases/evidence/publication-and-owner-reports-2026-09-25.md)                                                                                                                                                                                                        |
| Banco: índice curto de OperationalMetricSnapshot removido (#346)                  | MERGED 14:32 UTC com o volume a 95% (relato); uso depois não lido                                                                            | `84f29afd` | 415 | [PR #346](https://github.com/LuizDanielOliveira/MaWall/pull/346) e [memorando de capacidade](../releases/postgres-capacidade-decisao-pendente-2026-09-24.md)                                                                                                                                             |
| Estorno Pix real relatado pelo titular em 25/09                                   | RELATADO às 14:35 UTC; sem ID do pagamento, sem leitura do PSP ou do banco                                                                   | `84f29afd` | 415 | [publicação e relatos de 25/09](../releases/evidence/publication-and-owner-reports-2026-09-25.md)                                                                                                                                                                                                        |
| Merges de 25/09, noite: 350, 351, 352 e 353                                       | MERGED 22:05:11–22:06:04 UTC; portão local 53/53 em 12,7 min na mesma árvore do main                                                         | `17f48fbe` | 411 | [registro da noite de 25/09](../releases/evidence/owner-reports-evening-2026-09-25.md)                                                                                                                                                                                                                   |
| Estorno Pix real: observação documental do painel do PSP                          | DOCUMENTAL; ID 180817615060 conhecido; sem GET ao PSP nem leitura do banco                                                                   | `17f48fbe` | 411 | [observação documental](../releases/evidence/mercadopago-pix-refund-owner-observation-2026-09-25.json)                                                                                                                                                                                                   |
| Relatório de liberações do Mercado Pago, setembro/2026                            | TRANSCRITO de captura; 180264030918 casa com a leitura de 23/09; saldo 0,32                                                                  | `17f48fbe` | 411 | [transcrição do relatório](../releases/evidence/mercadopago-released-money-report-transcription-2026-09-25.json)                                                                                                                                                                                         |
| Volume do Postgres a 77% depois da #346                                           | LEITURA DE PAINEL pelo titular, captura recebida ~23:18 UTC (hora da captura não lida); previsão do memorando era ~76%                       | `17f48fbe` | 411 | [registro da noite de 25/09](../releases/evidence/owner-reports-evening-2026-09-25.md) e [memorando de capacidade](../releases/postgres-capacidade-decisao-pendente-2026-09-24.md)                                                                                                                       |
| Ambiente e empresa, pelo titular: AI_MODE, MAIL e dados cadastrais                | AI_MODE=read-only em captura; MAIL_ENABLED não lido (tratado como desligado); razão social e CNPJ informados                                 | `17f48fbe` | 411 | [registro da noite de 25/09](../releases/evidence/owner-reports-evening-2026-09-25.md) e [LGPD do piloto](../lgpd/README.md)                                                                                                                                                                             |
| Inventário Railway 76f89a87: leitura autenticada de 26/09                         | AUTHENTICATED_PARTIAL; 11 findings; API e quatro workers SUCCESS em 76f89a87, painel b08c0c21, loja 4e1122d7                                 | `6dfcae92` | 399 | [inventário sanitizado](../releases/evidence/railway-inventory-76f89a87-2026-09-26.json)                                                                                                                                                                                                                 |
| Smoke de release 76f89a87 em produção, 26/09                                      | FAIL por identidade: api PASS (76f89a87, head 20260926120000); admin serve b08c0c21 e menu 4e1122d7; fleet, synthetic e browser não aferidos | `6dfcae92` | 399 | [smoke de 26/09](../releases/evidence/release-76f89a87-smoke-2026-09-26.json)                                                                                                                                                                                                                            |
| Três backups diários 23–25/09: manifestos e HEAD lidos em 26/09                   | VERIFIED_THREE_MANIFESTS_AND_HEAD_ONLY; último com 23,45 h; os três no schema 256 (head 20260923150000), anteriores ao #360                  | `6dfcae92` | 399 | [leitura dos manifestos](../releases/evidence/recovery-backups-readonly-2026-09-26T05-43-27-559Z.json)                                                                                                                                                                                                   |
| Análise por leitura de código da faixa 6dfcae92 → 9373a79c (PRs #375–#395), 29/09 | LEITURA DE CÓDIGO; 19 commits, 18 migrations (258 → 276, uma irreversível), 11 achados com arquivo e linha; nenhum estado muda               | `9373a79c` | 380 | [análise da faixa](../releases/evidence/analise-faixa-6dfcae92-9373a79c-2026-09-29.md)                                                                                                                                                                                                                   |

As três primeiras linhas preservam o histórico dos runs antigos; não descrevem o
resultado de CI das integrações de 22–23/09.

No run de segurança histórico, CodeQL, SBOM, ZAP e as demais lanes separadas
ficaram `skipped`; o `success` do workflow não as transforma em provas.

A autorização atual e os resultados locais da integração estão em
[integração de 22/09](../audits/integracao-2026-09-22.md). Nenhum deles é
apresentado como GitHub Actions verde ou prova operacional same-SHA de todo o
sistema.

As observações de 22–23/09 atualizam os fatos sem converter histórico em prova
same-SHA. Limites e recibos da rodada estão em
[continuação operacional de 23/09](../releases/evidence/production-operations-2026-09-23.md);
o checklist anterior permanece em
[conferência do candidato](../releases/evidence/release-freeze-review-2026-09-22.md).

A âncora publicada agora é 6d720b20 (PR #318); a continuação
codex/go-ifood-onboarding-20260923 ainda não tem publicação certificada. As
linhas de evidência que usam 6d720b20 como sourceBase/sourceWorkingTree
identificam explicitamente essa condição e os hashes, sem atribuir ao commit
base mudanças posteriores. As observações cea8e2c8/f9e80fbe e os respectivos
gates continuam históricos. A consolidação está em
[provas e limites desta rodada](../releases/evidence/go-onboarding-assessment-2026-09-23.md).

iFood: o
[relatório 60/60](../releases/evidence/ifood-homologation-assessment-2026-09-22.md)
continua sem SHA do ensaio. A
[observação das 03:58 UTC de 23/09](../releases/evidence/ifood-activation-observation-2026-09-23.json)
registrou app IN_REVIEW, zero merchants e solicitação em análise. A
[de 25/09](../releases/evidence/ifood-portal-observation-2026-09-25.json), por
capturas do titular, registra o app aprovado para produção, Order e Events
homologados, Merchant não, e nenhuma loja de produção. Cadastro Profissional e
onboarding DRAFT local não provam vínculo de tenant com merchant ou operação
ativada.

Capacidade: a leitura histórica das 02:25 registrou 94,47% de 5 GB; o
[roster das 08:57](../releases/evidence/railway-inventory-go-onboarding-2026-09-23.json)
registra 94,70%. Hobby foi mantido. O checkpoint durável da base 6d720b20 foi
exercitado na recuperação isolada, inclusive replay após reinício. Em 25/09 o
titular leu 95% antes da #346, que removeu o índice curto de
OperationalMetricSnapshot (928 MB em 23/09); o painel da Railway, em captura do
titular recebida às ~23:18 UTC (hora da captura não lida; deployments a 51–59
min na tela), mostrou 77% (~3,8 GB de 5,00 GB), contra a previsão de ~76% do
[memorando](../releases/postgres-capacidade-decisao-pendente-2026-09-24.md). É
leitura de painel num instante, não a série de métricas. Nenhum dado foi
apagado; ritmo, TTL e dimensionamento continuam pendentes.

A
[publicação de 22/09](../releases/evidence/courier-release-publication-2026-09-22.md),
sintético natural 7be9f5b2, restore nativo 254/API d003aede, rollback sintético
d003aede→7be9f5b2→d003aede e
[três restores históricos 251](../releases/evidence/restore-three-natural-2026-09-23.md)
têm escopos próprios. A última prova supera a inspeção anterior por
manifesto/HEAD para aqueles três IDs; não certifica aplicação, recuperação da
frota ou execução automática do cron.

As falhas e leituras anteriores do watchdog estão preservadas por SHA/data. A
[leitura das 08:26–08:27 UTC](../releases/evidence/watchdog-recovery-after-grace-2026-09-23T08-26-41-097Z.json)
prova oito checks saudáveis, identidade exata e after-grace da base 6d720b20; o
[sintético às 09:00](../releases/evidence/synthetic-recovery-natural-2026-09-23T09-00-38-631Z.json)
confirma ciclos naturais consecutivos. Não houve cron/alerta manual ou escrita
KV; reconhecimento humano não foi comprovado.

O [restore final nativo 256](../releases/evidence/recovery-schema
256-2026-09-23T08-59-56-380Z-summary.json) e a
[convergência com rollback 6d720b20](../releases/evidence/migration-convergence-6d720b20-2026-09-23.md)
são provas locais diferentes. A primeira usa cópia de backup real; a segunda usa
dados sintéticos com o export exato. Nenhuma equivale a rollback/failover
Railway ou torna o candidato final aprovado.

A
[consolidação das cinco frentes](../releases/evidence/five-go-fronts-2026-09-23.md)
distingue correções, execução local, leitura produtiva e dependências pendentes.
Não declara as cinco integralmente concluídas. Os relatórios anteriores
permanecem históricos; esta atualização supersede afirmações de falta de
reconhecimento humano e de impossibilidade local dos ensaios de processo.

As linhas de 25/09 separam leitura de relato. O que o titular contou ou mostrou
em captura (aprovação do iFood, volume a 95%, estorno Pix, troca do segredo do
iFood e remoção do token do R2) fica como relato, com a hora. As leituras de
fora usaram só rotas públicas. O
[registro do dia](../releases/evidence/publication-and-owner-reports-2026-09-25.md)
lista o que fecharia cada pendência.

As observações documentais da noite de 25/09 (estorno Pix 180817615060,
relatório de liberações de setembro, volume a 77%, AI_MODE=read-only) vêm de
capturas do titular, não versionadas, cada uma com o hash da cópia recebida no
[registro da noite](../releases/evidence/owner-reports-evening-2026-09-25.md).
Elas dão o ID que faltava e um casamento documental do estorno de cartão de
23/09 com o relatório do PSP; não substituem GET ao PSP, leitura do banco ou
série de métricas, e nenhum estado de bloqueio muda por elas.

O [relato de 26/09](../releases/evidence/owner-reports-2026-09-26.md) (sessão
local do dono lendo a Railway em 26/09; sem captura, sem hash) muda o estado
observado de e-mail (ligado), cupom/vale (ligados nos cinco), tenant guard
(enforce nos cinco), backups (três COMMITTED, watchdog HEALTHY) e publicação
(8010f61a SUCCESS). É relato: nenhuma linha de evidência foi acrescentada e
nenhum blocker muda de estado; cada item traz a leitura que fecharia.

Δ é `git rev-list --count <sha>..0f26a9a8`: zero significa prova same-SHA;
qualquer outro valor é evidência de outro SHA, ainda que de árvore equivalente,
e não substitui a prova do candidato.

## 2. Control plane indisponível e legado não promovido

Não foi encontrada fonte v4 disponível ou versionada. O pacote v3 existe apenas
fora do repositório, sem `.git`, e continua ancorado em `c1ccaabd`, 1057 commits
atrás de `0f26a9a8`. Seu `MANIFEST.sha256` valida 105 entradas, mas foram
observados 1.422 arquivos; logo ele não autentica o pacote inteiro nem permite
projetar o estado atual de forma determinística. O validador do control plane
(`validators/validate.py`) também não está versionado: sua saída é `UNVERIFIED`
aqui.

Os números da projeção de 01/09/2026 anterior a esta série (4 eventos vivos e 3
provas) não são repetidos como fatos: vinham de uma geração v4 que nunca foi
versionada.

Desde 11/10/2026 a autoridade do Program Truth é o próprio repositório: este
source versionado, o escopo W1 em `docs/releases/release-scope-w1.json`
(carregado pelo avaliador do release, `scripts/lib/release-scope.mjs`) e o
recibo GO assinado pela chave SSH do dono em `docs/releases/evidence/go/`. A
atestação externa do control plane v4 deixa de ser exigida porque ele nunca
existiu versionado; ver a
[decisão](../releases/go-local-sem-actions-decisao-do-dono-2026-10-11.md).

**Autoridade:** `REPO_VERSIONED_OWNER_SIGNED` —
[decisão do dono](../releases/go-local-sem-actions-decisao-do-dono-2026-10-11.md)
e [escopo W1](../releases/release-scope-w1.json). O escopo classifica as 30
paredes de `blockers.md`; o avaliador do release
(`scripts/lib/release-scope.mjs`) deriva dele e das provas de
`docs/releases/evidence/go-w1/` os bloqueios `PROGRAM_GATES_INCONCLUSIVE` e
`PROGRAM_TRUTH_EXTERNAL_ATTESTATION_MISSING`; o GO só existe com o recibo
assinado pelo dono em `docs/releases/evidence/go/`.

As alegações legadas — 626 eventos, 51 itens, 119 capabilities, 25 blockers e 18
blockers abertos — permanecem identificadas como `legacy_claimed_*`, não como
prova do candidato. Este projetor as copia do source; não as verifica.

## 3. Provas antigas e distância real

O snapshot operacional legado `c1ccaabd` está 1057 commits atrás de `0f26a9a8`.
Cada linha abaixo é uma prova de outro SHA; o estado conservador é sempre
`UNPROVEN` até existir prova same-SHA registrada em `evidence`.

<!-- stale-table:start -->

| Capability                  | Prova legado | SHA        |    Δ | Estado conservador |
| --------------------------- | ------------ | ---------- | ---: | ------------------ |
| `MNY-SEED-001`              | ACCEPTED     | `c1ccaabd` | 1057 | UNPROVEN           |
| `PAY-DLV-SETTLE-001`        | ACCEPTED     | `c1ccaabd` | 1057 | UNPROVEN           |
| `INV-DLV-CLOSE-HOOK-001`    | ACCEPTED     | `c1ccaabd` | 1057 | UNPROVEN           |
| `PAY-WALLET-001`            | ACCEPTED     | `c1ccaabd` | 1057 | UNPROVEN           |
| `ORD-PUBLIC-CAS-001`        | ACCEPTED     | `c1ccaabd` | 1057 | UNPROVEN           |
| `INV-NEGATIVE-001`          | ACCEPTED     | `c1ccaabd` | 1057 | UNPROVEN           |
| `RBAC-STREET-001`           | ACCEPTED     | `c1ccaabd` | 1057 | UNPROVEN           |
| `PAY-FINANCIAL-FLOOR-001`   | ACCEPTED     | `c1ccaabd` | 1057 | UNPROVEN           |
| `TEN-GUARD-001`             | CI_PROVEN    | `c1ccaabd` | 1057 | UNPROVEN           |
| `OPS-ALERT-001`             | CI_PROVEN    | `c1ccaabd` | 1057 | UNPROVEN           |
| `OPS-BACKUP-001`            | CI_PROVEN    | `c1ccaabd` | 1057 | UNPROVEN           |
| `REL-SHA-001`               | CI_PROVEN    | `c1ccaabd` | 1057 | UNPROVEN           |
| `REL-ROLLBACK-001`          | CI_PROVEN    | `c1ccaabd` | 1057 | UNPROVEN           |
| `CI-COVERAGE-001`           | CI_PROVEN    | `c1ccaabd` | 1057 | UNPROVEN           |
| `SEC-MAPBOX-001`            | CI_PROVEN    | `c1ccaabd` | 1057 | UNPROVEN           |
| `INT-KERNEL-001`            | CI_PROVEN    | `c1ccaabd` | 1057 | UNPROVEN           |
| `SEC-VAULT-001`             | CI_PROVEN    | `c1ccaabd` | 1057 | UNPROVEN           |
| `QA-PROVIDER-001`           | CI_PROVEN    | `c1ccaabd` | 1057 | UNPROVEN           |
| `OFF-SYNC-001`              | CI_PROVEN    | `c1ccaabd` | 1057 | UNPROVEN           |
| `INT-CURSOR-001`            | CI_PROVEN    | `c1ccaabd` | 1057 | UNPROVEN           |
| `INT-PROVIDER-MANIFEST-001` | CI_PROVEN    | `c1ccaabd` | 1057 | UNPROVEN           |

<!-- stale-table:end -->

## 4. Decisão por efeito

**Merge:** `MERGED_WITH_LOCAL_VALIDATION`. As duas rodadas de 25/09 (#345–#349 e
#350–#353) mergearam árvores cujo tree é o mesmo das combinadas 5357a115
(28f55d9f) e fac41a42 (58d8bb5c) aprovadas em `pnpm gate:local -- --required`
com Postgres real. A publicação foi lida só por rotas públicas: painel 30ea9c37
construído às 22:18:10 UTC, loja 4e1122d7, readiness 200; o commit da API não
foi lido (rota autenticada). As capturas do titular à noite acrescentam o ID do
estorno Pix, o relatório do PSP e o volume a 77%, todos como prova documental. O
CI oficial segue indisponível, não há flag de descarte, waiver ou decisão GO;
promotionEligible continua false.

**Lançamento público:** `NO_GO`, `promotionEligible: false`. Permanecem
obrigatórias provas atuais de:

- Em 09/10/2026 o dono decidiu operar sem GitHub Actions
  ([decisão](../releases/ci-local-decisao-do-dono-2026-10-09.md)): o gate de
  merge passa a ser a atestação local verificável (`pnpm gate:attest` e
  `pnpm gate:verify-attestation`). CodeQL, o job integral de banco/broker/E2E, a
  ronda diária de segurança e o executor GO protegido seguem sem equivalente; a
  decisão lista essas lacunas, que não constituem waiver. Em 11/10/2026 o dono
  decidiu que o GO formal também não depende do Actions
  ([decisão](../releases/go-local-sem-actions-decisao-do-dono-2026-10-11.md)): a
  promoção passa a ser `pnpm release:promote` no candidato exato, com recibo
  canônico assinado pela chave SSH do dono e conferido por
  `pnpm release:verify-go`; CodeQL segue `SEM_EQUIVALENTE_LOCAL`, como risco
  aceito com controles compensatórios, nunca PASS.;
- Executar preflight/verify no SHA final, observar publicação e gerar o recibo
  assinado pelo dono quando todas as provas do escopo W1 existirem
  ([escopo](../releases/release-scope-w1.json),
  [o que falta](../../../auditoria/go-formal-2026-10-11/falta-para-go.md)). Os
  três ensaios de processo passaram localmente com PostgreSQL/Redis/Kafka
  isolados, removendo o impedimento técnico da rodada anterior.;
- Recuperação cloud e RTO/RPO integrais: acesso executável à imagem Railway
  original e isolamento de saída no Hobby não comprovados. Restore local do
  backup schema 256 e rollback276→efc→276 passaram. Três backups naturais no
  schema atual ainda não existem; primeira possibilidade 25/09 se as próximas
  execuções e a origem automática forem comprovadas.;
- Frota: nove findings preservados no inventário atual. Cinco SHAs auxiliares
  têm inputs declarados iguais; isso não dispensa o gate. Redeploy sintético,
  rollback backup-watchdog e volume retido exigem solução operacional. Escopo
  das flags produtivas continua separado do inventário de nomes.;
- Monitoramento: Luiz reconheceu o alerta Discord e assumiu resposta. Oito
  checks naturais e jornadas sintéticas passaram em 276921da. Falta encerramento
  cronometrado de incidente no SLA e observação própria após próxima
  publicação.;
- Financeiro: disposição individual de refunds/outbox pendentes e conciliação
  externa restante. O estorno Pix real de 25/09 foi mostrado em captura pelo
  titular (ID 180817615060, R$ 1,00, devolução R$ 0,99 mais taxa); falta o GET
  ao PSP e a RefundIntent SUCCEEDED/REFUNDED com uma compensação. O relatório de
  liberações de setembro foi mostrado e transcrito, sem importador nem
  conciliação com o razão. Censo dos 71.042 envelopes Redis concluído; o
  descarte auditado geraria mais de 142 mil linhas no banco, portanto permanece
  sem execução. Provas controladas/sandbox de 3DS não equivalem a desafio
  produtivo; emissor decide o desafio, e chargeback não deve ser fabricado.;
- Campo móvel: iPhone 12/Safari teve fluxo normal relatado pelo titular; testes
  físicos de endereço/GPS, teclado e perda de conexão ficaram para depois por
  disponibilidade. Quatro casos Chromium controlados e roteiro pronto não fecham
  a prova física.;
- Capacidade PostgreSQL: 95% pelo titular em 25/09 antes da #346 e 77% no painel
  da Railway, em captura do titular recebida às ~23:18 UTC (hora da captura não
  lida; deployments a 51–59 min na tela; previsão do memorando ~76%). É leitura
  de painel, não a série de métricas: ritmo de crescimento, TTL e
  dimensionamento continuam pendentes. Licenciamento de armazenamento de
  geocoding pendente. Hobby preservado; nenhuma expansão ou purga de dados foi
  feita.;
- iFood: aplicativo aprovado para produção em 25/09, "Parcialmente homologado"
  (Order e Events; Merchant não homologado). Falta a loja de produção: merchant
  autorizado no Portal, Verificar acesso aprovado, grant válido e operação
  comprovada, sem anunciar disponibilidade integral..

O contrato atual não define GO_CONDITIONED e não aceita waiver silencioso. Falta
de orçamento é uma restrição operacional registrada; não muda sozinha os
critérios do receipt. publicGate=NO_GO e promotionEligible=false permanecem.

Histórico de 22/09 às 16:58 UTC, candidato 41105334: banco produtivo com 254
migrations concluídas e zero pendentes, head
20260922121000_retention_personal_classes. API e quatro workers estavam
saudáveis, fingerprint sha256:140bd065a03af211 e TENANT_GUARD_MODE=enforce. Essa
observação não é uma leitura do novo candidato.

Histórico de 22/09: painel 41105334/API-workers-menu 7be9f5b2, sete aplicações
d003aede às 21:57 UTC, e menu 3cfcb5cb/API-painel-workers d003aede às 22:35 UTC.
Em 23/09, API/painel/quatro workers foram publicados em cea8e2c8 com SUCCESS e
menu permaneceu 3cfcb5cb. O snapshot de 03:36 preserva 254 checksums
correspondentes (247 LF/sete CRLF), zero migrations pendentes e fleet 503
durante coexistência outbound antiga/nova. Às 03:38:28, fleet retornou 200 com
cinco membros cea8e2c8/enforce e problems=[]; a sonda strict de 03:38:52 passou
por watchPatterns e verificações adicionais. Nenhum resultado inicial foi
apagado; crons e infraestrutura mantêm identidades próprias.

iFood: o relatório do titular comprova CONCLUDED, 60/60 Orders/Events por
polling em 22/09, sem SHA ensaiado. Em 23/09 às 03:01 UTC, a leitura autenticada
confirmou perfil Profissional após o cadastro pelo titular, app IN_REVIEW e zero
merchants. Login/cadastro concluídos não equivalem a operação real. O snapshot
cea8e2c8 de 03:36 UTC confirma IFOOD_ENABLED=false,
INTEGRATION_WRITES_ENABLED=false e AI_MODE=read-only; nenhuma flag foi aberta.

Divergência histórica: o manifesto beta define
PUBLIC_DELIVERY/PUBLIC_ADDRESS_MAP/COURIER_LINK=false, enquanto a API observada
às 22:35 UTC de 22/09 estava true nesses três campos. Nenhuma flag produtiva foi
desligada nem o perfil formal ampliado nesta preparação. O roster de 23/09
inventaria nomes, não revalida os valores; a divergência precisa de escopo
revisado e prova correspondente.

Histórico de 22/09: o refund sandbox antes interrompido por HTTP 500 foi
retomado com a mesma intenção/chave, POST 201/approved e GET refunded; o domínio
local produziu uma reversão e saldo zero, sem dinheiro real nessa prova. Em
23/09 às 02:54:47 UTC, o estorno real de cartão de R$ 1,00 foi confirmado pela
UI/API/worker d003aede: RefundIntent SUCCEEDED/REFUNDED, uma tentativa e uma
compensação de 100 centavos; o GET posterior ao PSP confirmou
live_mode=true/refunded. São provas distintas, sem certificação de 3DS,
chargeback ou crédito final na fatura.

A recuperação anterior de 433 métricas no schema 251 permanece histórica. Uma
nova execução restaurou o backup de 22/09, preservou 439 indicadores no upgrade
251→254 e serviu o cardápio pela API exportada de 41105334. Restore 115,77 s,
upgrade 3,80 s e RPO 11,60 h descrevem apenas o ensaio local; não são RTO/RPO de
desastre Railway.

O trial interno do monitor foi reativado pelo SuperAdmin/MFA, até 21/12/2026. As
execuções naturais de 17:50 e 18:01 UTC passaram no código 7be9f5b2, incluindo
checkout, acompanhamento, cancelamento e heartbeat. Foram pedidos
CASH_ON_DELIVERY sem cobrança online; leitura humana do alerta continua sem
comprovação.

O domínio público Mapbox foi incluído e mapa/pino foram conferidos em produção
antes da #311. A #311 acrescenta números reais de casas, confirmação da entrada
e proteção contra respostas antigas, validados com Mapbox real em prévias
isoladas. Não certifica celular físico, precisão GPS ou uma nova transação
financeira.

A comparação histórica dos 254 checksums aplicados encontrou 247 coincidências
LF e sete coincidências exatas com CRLF. As diferenças iniciais eram
exclusivamente quebras de linha, sem divergência SQL inexplicada; não foi
inspeção de drift físico dos objetos PostgreSQL.

Inventário cea8e2c8 recolhido em 23/09 às 03:37 UTC e vinculado às 03:38:01,
hash 6f305e5746264639313c7dcb55e2c334296e53698fc3d03bd9b2fde294655fed:
manifesto/inventário/frescor/binding/autoridade sem erros, porém
AUTHENTICATED_PARTIAL com nove findings. O inventário anterior 3cfcb5cb/hash
15f559ed tinha 14 findings e foi preservado. O volume retido sem proprietário
permanece nominalmente declarado pela mesma opção --retained-volume e com seu
finding; não é waiver. Sete alvos anteriores canRedeploy=true não comprovam
rollback Railway. NO_GO, promotionEligible=false e waivers=[] permanecem.

Watchdog do roster 3cfcb5cb publicado em 22/09 às 22:34:11 UTC, versão
500859c9-826b-4b5d-971e-07c7b6d9dad6. O snapshot das 22:43 preserva falhas
antigas do menu; às 22:45 os oito estados já eram saudáveis, ainda antes do fim
da tolerância. A leitura de 23/09 encerrada às 03:01:17 UTC confirmou oito
estados saudáveis e seis identidades correspondentes, todas observadas após a
tolerância: HEALTHY_EXACT_RELEASE_STATES_READ_AFTER_GRACE. Prova restrita ao
roster API/painel d003aede e menu 3cfcb5cb, sem cron/alerta manual, escrita KV
ou reconhecimento humano do alerta. Não certifica o novo roster cea8e2c8.

Novo backup extraordinário pelo serviço oficial Railway, produzido em 22/09 às
21:59 UTC no código de backup 4a38744e, já contém schema 254. Restore local
preservou 439 indicadores, aplicou zero migrations e iniciou a API exportada de
d003aede com seis verificações HTTP aprovadas. Preparação até cleanup levou
141,93 s, excluindo build prévio e recuperação Railway; a idade de 0,04 h do
backup manual não é RPO do cron. Não são três novos backups naturais nem
retomada integral da frota.

Histórico de capacidade: em 22/09 às 18:43–18:50 UTC o volume estava 93,998%
ocupado; em 23/09 às 02:25 passou a 94,47%. A análise identificou 86.400
snapshots/dia em 15 filiais e retenção insuficiente para esse ingresso. A
correção de checkpoint durável foi incorporada à base publicada 6d720b20 e
validada novamente na cópia restaurada: 15/15 filiais capturadas, 15/15
deduplicadas após reinício, sem novas linhas no replay. O roster das 08:57
registra 94,70%; não há redução sustentada de crescimento ou prazo de
esgotamento comprovados. Hobby, TTL, índices e dados produtivos foram
preservados.

Histórico: preflight e verify em main limpa c892da71 passaram identidade,
toolchain, worktree e manifesto, parando em candidate-migration-policy. A
revisão de 23/09 classificou os mesmos 28 findings em 17 de 66 migrations desde
1dcb53badf370fe3274e380974d97daae2b584f4: 14 enums, três constraints, nove
escritas e duas rotinas/trigger. Não são 28 bugs demonstrados. Provas de
compatibilidade e backfill continuam necessárias; nenhum SQL aplicado, baseline
ou waiver foi alterado, e as fases posteriores/receipt não foram certificados.

Portal Agora da #312: retorno no fluxo normal, parada ativa primeiro, próximas
paradas legíveis e entregas finalizadas compactas, preservando identidade da
loja e estado do servidor. Validação local composta: 841 testes do menu/portal,
incluindo 206 do portal, builds/typecheck e Chromium com API fictícia em 320,
336, 390 e 430 px, claro/escuro conforme a matriz registrada. Não equivale a
aparelho físico, teclado nativo, GPS real ou entrega em produção.

As quatro falhas PUB-03 do checkout eram falsos positivos ao medir textarea
dentro de details fechado. A correção posterior do medidor, a7e507d5, exige 0
controles fechado → 1 aberto por toque → 0 recolhido, com hit-test, digitação,
nenhum controle obstruído e CLS 0 nos quatro cenários claros; 28 testes do gate
passaram. Checkout/CSS e baseline permaneceram intactos. O ensaio mede artefato
local construído sobre 62f2760d com o diff do medidor, e não é CI nem teste
integral da publicação 3cfcb5cb.

Histórico da continuação go-operacao: 23 testes financeiros privados passaram
antes da PR #318, com provedores simulados. A nova continuação
go-ifood-onboarding ampliou a prova para 28 testes de banco e 85 unitários,
corrigindo uma disputa conhecida que não era reconciliada sem callback final. As
provas e seus hashes estão no relatório financeiro; a correção ainda precisa de
publicação e observação. Não substituem 3DS, recusa, chargeback ou conciliação
externos.

Consolidação de 23/09, base publicada 6d720b20: o roster autenticado e o
manifesto apontam API/kafka-consumer ao deployment atual desse SHA como
fallback. O gate de convergência verifica ancestralidade,
schema/migrations/lockfile idênticos, disponibilidade observada e recibo
commitado com hash fixado. Passaram 36 testes de banco e 88 unitários do export
exato, além de 104 testes locais dos gates. Compatibilidade com este fallback
não torna reversíveis os backfills históricos nem comprova preferências
anteriores a eles.

Monitoramento de 23/09: às 08:26–08:27, watchdog 8/8 saudável com identidade e
after-grace completos para API/painel 6d720b20 e menu 3cfcb5cb. Às 09:00, o
sintético registrava oito jornadas naturais HEALTHY em duas horas, últimas
08:45:59.856 e 09:00:33.339, incluindo acompanhamento, cancelamento e heartbeat.
O executável sintético permanece 7be9f5b; não são pagamentos online. Recibo
Discord DELIVERED é técnico, sem reconhecimento humano comprovado.

Recuperação de 23/09: backup existente concluído às 06:20:12, produtor 4a38744e,
schema 256/head 20260923150000_ifood_orders_production_grants. Restore final
08:59:56–09:03:07 VERIFIED com 444 métricas intactas, API e três workers
exportados de 6d720b20, Redis AOF/restart e replay de checkpoint. Restore 89,52
s; preparação até smoke 189,03 s; incluindo cleanup 191,31 s; idade do backup
2,67 h. Não são RTO/RPO de desastre produtivo. O horário é compatível com o
cron, mas o manifesto não atesta o ator do disparo. Três tentativas anteriores
FAILED foram preservadas; a correção de rótulo de origem não altera seus
resultados.

Onboarding iFood gerenciado local: o restaurante informa nome e merchant; a
credencial da plataforma fica no backend, restrita ao ambiente production,
cifrada e vinculada a tenant/filial. Dois cadastros concorrentes sob quota um
convergiram para um DRAFT e uma selagem, sem grant, comando ou sincronização.
Retry preservou conexão PAUSED. Dez testes de banco e 23 de autoridade passaram.
Isso não configura a conta real, não valida propriedade do merchant e não ativa
Orders/Events automaticamente.

Checkout após resposta perdida: três jornadas Chromium em viewport 390×844
passaram com backend/PSP controlados (Pix por tentativa, Pix após recarga e
cartão após recarga), mantendo comando/chave e um pedido/uma cobrança; token de
cartão não foi persistido nem reenviado. A confirmação beforeunload foi aceita
apenas pelo harness e registrada. Não certifica aparelho físico, Safari, teclado
nativo, rádio ou pagamento real.

Leituras financeiras às 08:25–08:30 reconfirmaram quatro Pix reais existentes e
o refund de cartão de R$ 1,00 já concluído, com uma compensação. Jobs naturais
de reconcile e expiração estavam executando; nenhum refund estava devido no
ciclo observado. Nove intenções de refund produtivas e uma sandbox em
DEAD_LETTER permanecem sem redrive. O defeito local corrigido recupera o
resultado final de disputa já conhecida, não descobre uma disputa cuja
notificação inicial nunca chegou.

Observação 26/09 (relato): `SUPER_ADMIN_EMAILS=admin@demo.com` na API de
produção, segundo o
[relato de 26/09](../releases/evidence/owner-reports-2026-09-26.md). É a lista
de quem pode emitir e revogar o grant de produção do iFood e quem tem poder de
plataforma; é uma identidade de demonstração. Decisão do dono de 11/10/2026
([decisão](../releases/super-admin-decisao-do-dono-2026-10-11.md)):
`admin@demo.com` continua como super-admin; o que precisa ser verdade é a conta
ter senha que não é de semente e MFA ativo. Fecha com o veredito `SEGURO` da
etapa `super-admin` (sessão do banco somente leitura) versionado com data, que é
a prova `super-admin-seguro` do escopo W1; nenhum grant antes disso. Nenhum
valor além do relatado foi transcrito.

Observação 26/09 (relato): `PUBLIC_DELIVERY`, `PUBLIC_ADDRESS_MAP`,
`PUBLIC_CARD_ONLINE` e `PUBLIC_PIX_ONLINE` valem `true` na API e `false` nos
quatro workers, segundo o
[relato de 26/09](../releases/evidence/owner-reports-2026-09-26.md). O manifesto
beta (rel-00-beta-candidate.json) diz `false` para as duas primeiras (a
divergência da API já era conhecida desde 22/09) e `true` para as duas últimas
(aí são os workers que divergem). Ação do dono: alinhar os quatro workers ao
manifesto, ou o manifesto ao que se quer, antes de ler a frota. Fecha com a
leitura da frota sem divergência, ou com o manifesto revisado por decisão
registrada. No mesmo relato, o release 8010f61a (#358) está SUCCESS em API,
painel e quatro workers desde 01:18 UTC de 26/09 e f3e488fe (#355, só docs) foi
SKIPPED; a publicação não foi lida pela sessão (`/version.json`, readiness, rota
da frota). NO_GO preservado.

Esta projeção não decide GO. O projetor só recalcula âncora, data, distâncias e
digest a partir do git; as decisões acima vêm de `program-truth.source.json` e
só mudam por edição revisável desse arquivo, com a prova same-SHA
correspondente.

## 5. Como conferir

```bash
node scripts/check-program-truth.mjs
node scripts/project-program-truth.mjs --check
```

A primeira linha é a catraca do CI (âncora, frescor, autoconsistência e
rederivação). A segunda reprojeta os três documentos no `baseline_sha` declarado
e reprova se algum deles foi editado à mão em vez de regenerado.
