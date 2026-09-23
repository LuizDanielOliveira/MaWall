# Estado atual do programa — derivado

> Projeção conservadora do Git para `main@e49e696e`, gerada por
> `scripts/project-program-truth.mjs`. Não há fonte do Control Plane v4
> disponível ou versionada; nenhum estado antigo é promovido sem prova atual no
> SHA exato.

```yaml
baseline_sha: e49e696e68d761861afc0f04c1a9f4fd52b3d5f7
baseline_short: e49e696e
generated_at: 2026-09-23
derived_digest: 36ecdb32ae650777
supersedes_sha: cea8e2c86277fca9ff3197f3e03a2c7db9732d25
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

- **Candidato reancorado:** `e49e696e68d761861afc0f04c1a9f4fd52b3d5f7`
- **Branch:** `main`
- **Data do commit alvo:** 2026-09-23
- **Projetor:** `node scripts/project-program-truth.mjs --sha=e49e696e68d761861afc0f04c1a9f4fd52b3d5f7`
- **Gate de merge:** `MERGED_WITH_LOCAL_VALIDATION`
- **Gate público:** `NO_GO`

Esta projeção substitui a ancorada em `cea8e2c8`, 13 commits atrás na mesma
linha de história.

Os commits que contêm esta projeção ficam à frente do candidato técnico: um
arquivo dentro de um commit não pode conter o próprio SHA. O CI deve rodar de
novo no HEAD final da projeção antes do merge.

## 1. Evidência same-SHA

| Prova                                                                | Resultado                                                                                                                                   | SHA        |   Δ | Evidência                                                                                                                                                                                                                                                                                       |
| -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ---------- | --: | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Histórico: CI exact-main                                             | `failure`                                                                                                                                   | `7bbdf62f` | 359 | [run 33523702806](https://github.com/LuizDanielOliveira/MaWall/actions/runs/33523702806)                                                                                                                                                                                                        |
| Histórico: Chromium exact-main                                       | `skipped`; nenhum shard ou artifact same-SHA                                                                                                | `7bbdf62f` | 359 | jobs de build, shards e agregação foram pulados no run `33523702806`                                                                                                                                                                                                                            |
| Histórico: segurança exact-main                                      | somente `Portable Semgrep SAST` comprovado                                                                                                  | `7bbdf62f` | 359 | [run 33523702811](https://github.com/LuizDanielOliveira/MaWall/actions/runs/33523702811)                                                                                                                                                                                                        |
| Pagamento real: cartão e Pix observados na #305                      | cartão de R$ 1,00 capturado no PSP e liquidado no MaWall; Pix existentes consultados                                                        | `377b131f` | 116 | [PR #305](https://github.com/LuizDanielOliveira/MaWall/pull/305)                                                                                                                                                                                                                                |
| Histórico: primeiro backup produtivo restaurado em PostgreSQL local  | VERIFIED somente no cluster local isolado; 433 métricas coincidentes                                                                        | `ec5d8869` | 105 | [restore de 22/09](../releases/evidence/restore-current-local-2026-09-22.md)                                                                                                                                                                                                                    |
| Histórico: estorno inicialmente sem confirmação externa              | 162 testes distintos locais aprovados; POST sandbox HTTP 500, sem estorno confirmado                                                        | `79f462a7` | 103 | [estorno de 22/09](../releases/evidence/mercadopago-refund-validation-2026-09-22.md)                                                                                                                                                                                                            |
| Histórico 41105334: preflight oficial                                | FAIL em versioned-candidate-manifest; identidade, toolchain e worktree PASS                                                                 | `41105334` |  56 | [preflight de 22/09](../releases/evidence/release-freeze-preflight-2026-09-22.json)                                                                                                                                                                                                             |
| Histórico 41105334: CI oficial                                       | startup_failure; nenhuma prova CI aprovada no candidato                                                                                     | `41105334` |  56 | [run 35728082658](https://github.com/LuizDanielOliveira/MaWall/actions/runs/35728082658)                                                                                                                                                                                                        |
| Histórico 41105334: frota e schema autenticados                      | 13 serviços; banco 254/254, frota backend saudável e tenant guard enforce; painel 41105334, backend 7be9f5b2                                | `41105334` |  56 | [snapshot sanitizado](../releases/evidence/release-freeze-observation-2026-09-22.json)                                                                                                                                                                                                          |
| Salão 3D: contratos locais anteriores ao merge                       | 2843/2843 PASS em build local; não substitui CI oficial                                                                                     | `2099d983` |  57 | [PR #309](https://github.com/LuizDanielOliveira/MaWall/pull/309)                                                                                                                                                                                                                                |
| Histórico 41105334: manifestos e presença de três backups            | 20, 21 e 22/09: três backups distintos, schema 251; HEAD não prova conteúdo restaurável                                                     | `41105334` |  56 | [inspeção dos três backups](../releases/evidence/backup-latest-three-2026-09-22.json)                                                                                                                                                                                                           |
| Monitor sintético: recuperação e dois ciclos naturais                | HEALTHY em 17:50 e 18:01 UTC; checkout, acompanhamento, cancelamento e heartbeat confirmados                                                | `7be9f5b2` |  62 | [monitor recuperado](../releases/evidence/synthetic-restored-2026-09-22.md)                                                                                                                                                                                                                     |
| Histórico 22/09: estorno sandbox e recuperação do domínio local      | PSP 201/approved e refunded 100 centavos; intenção local SUCCEEDED/REFUNDED e uma reversão                                                  | `41105334` |  56 | [recuperação do estorno](../releases/evidence/refund-sandbox-recovery-2026-09-22.md)                                                                                                                                                                                                            |
| Backup restaurado, upgrade 254 e leitura pela API isolada            | 439 indicadores preservados; upgrade 251→254 e seis verificações HTTP aprovadas                                                             | `41105334` |  56 | [restore e API](../releases/evidence/restore-schema254-and-api-read-smoke-2026-09-22.md)                                                                                                                                                                                                        |
| Mapas e endereços: validação local antes do merge 311                | 50 etapas requeridas aprovadas em composição; API 7965, painel 2861 e loja 838 testes                                                       | `a42b191d` |  43 | [revisão de mapas](../reviews/map-address-precision-2026-09-22.md)                                                                                                                                                                                                                              |
| Histórico d003aede: merge 311                                        | MERGED na main; merge não equivale a promoção ou a receipt GO                                                                               | `d003aede` |  41 | [PR #311](https://github.com/LuizDanielOliveira/MaWall/pull/311)                                                                                                                                                                                                                                |
| Histórico d003aede: CI oficial                                       | três runs completed/startup_failure; nenhuma aprovação CI no candidato                                                                      | `d003aede` |  41 | [run 35767550752](https://github.com/LuizDanielOliveira/MaWall/actions/runs/35767550752), [run 35767551524](https://github.com/LuizDanielOliveira/MaWall/actions/runs/35767551524), [run 35767542712](https://github.com/LuizDanielOliveira/MaWall/actions/runs/35767542712)                    |
| Histórico d003aede: frota e schema autenticados                      | API, painel, cardápio e quatro workers em d003aede; 254 migrations e zero pendências                                                        | `d003aede` |  41 | [observação das 21:57 UTC](../releases/evidence/final-release-observation-2026-09-22T21-57-30-348Z-d003aede3342b9c7dfcaf435aa4d9bd96933ad18.json)                                                                                                                                               |
| Histórico d003aede: inventário com vínculo válido e nove findings    | AUTHENTICATED_PARTIAL; nove findings; hash/frescor/binding/autoridade sem problemas de validação                                            | `d003aede` |  41 | [binding do inventário](../releases/evidence/final-inventory-binding-2026-09-22.json), [inventário arquivado](../releases/evidence/railway-inventory-d003aede-2026-09-22.json)                                                                                                                  |
| Histórico d003aede: identidade e ciclo natural do watchdog           | seis checks de identidade healthy/OK em d003aede no ciclo natural das 22:00 UTC; leitura dentro da tolerância                               | `d003aede` |  41 | [watchdog publicado e observado](../releases/evidence/watchdog-release-identity-2026-09-22.md)                                                                                                                                                                                                  |
| Backup nativo 254 e API d003aede restaurada localmente               | 439 indicadores conferidos, zero migrations aplicadas, seis verificações HTTP aprovadas                                                     | `d003aede` |  41 | [backup 254 e API recuperada](../releases/evidence/backup-native254-and-api-d003aede-2026-09-22.md)                                                                                                                                                                                             |
| Provas operacionais incorporadas: merge 310                          | MERGED em c892da71; sem promoção                                                                                                            | `c892da71` |  29 | [PR #310](https://github.com/LuizDanielOliveira/MaWall/pull/310)                                                                                                                                                                                                                                |
| Preflight e verify oficiais em c892da71                              | quatro fases PASS; FAIL em candidate-migration-policy, sem executar as fases seguintes                                                      | `c892da71` |  29 | [preflight](../releases/evidence/release-preflight-c892da71-2026-09-22.json), [verify](../releases/evidence/release-verify-c892da71-2026-09-22.json)                                                                                                                                            |
| Portal Agora: implementação e validação local composta               | 841 testes, incluindo 206 do portal; builds/typecheck e jornadas Chromium com fixtures                                                      | `62032190` |  40 | [revisão do portal](../reviews/courier-agora-mobile-2026-09-22.md)                                                                                                                                                                                                                              |
| Candidato 3cfcb5cb: merge 312 e publicação do portal                 | MERGED; cardápio/portal SUCCESS em 3cfcb5cb; API/painel/workers preservados em d003aede                                                     | `3cfcb5cb` |  26 | [PR #312](https://github.com/LuizDanielOliveira/MaWall/pull/312), [publicação](../releases/evidence/courier-release-publication-2026-09-22.md), [snapshot das 22:35 UTC](../releases/evidence/final-release-observation-2026-09-22T22-35-33-279Z-3cfcb5cb5cde468dd7f2ebf1946ef68f83094788.json) |
| Candidato 3cfcb5cb: CI oficial                                       | startup_failure nos dois runs observados; sem CI ou segurança aprovados                                                                     | `3cfcb5cb` |  26 | [run 35791733475](https://github.com/LuizDanielOliveira/MaWall/actions/runs/35791733475), [run 35791728201](https://github.com/LuizDanielOliveira/MaWall/actions/runs/35791728201)                                                                                                              |
| Inventário 3cfcb5cb: vínculo válido, completude parcial              | AUTHENTICATED_PARTIAL; 14 findings; validações de manifesto/inventário/frescor/binding/autoridade sem erro                                  | `3cfcb5cb` |  26 | [binding atualizado](../releases/evidence/final-inventory-binding-3cfcb5cb-2026-09-22.json)                                                                                                                                                                                                     |
| Watchdog 3cfcb5cb: publicação com roster explícito                   | PUBLISHED_IDENTITY_CONFIRMED_AWAIT_NATURAL_CRON às 22:34 UTC                                                                                | `3cfcb5cb` |  26 | [publicação do watchdog](../releases/evidence/watchdog-3cfcb5cb-publish-2026-09-22T22-33-53-420Z.json)                                                                                                                                                                                          |
| Medidor PUB-03: correção local posterior à publicação 3cfcb5cb       | quatro checkouts claros e dois percursos do portal PASS; 28 testes do gate PASS                                                             | `a7e507d5` |  25 | [diagnóstico e validação do medidor](../reviews/courier-agora-mobile-2026-09-22.md#acompanhamento-textarea-recolhido-no-pub-03)                                                                                                                                                                 |
| Histórico 3cfcb5cb: leitura anterior à recuperação natural do menu   | às 22:43, dois estados persistidos do menu ainda falhavam; última observação 22:30, anterior à publicação do novo roster                    | `3cfcb5cb` |  26 | [snapshot antecedente](../releases/evidence/watchdog-3cfcb5cb-observe-2026-09-22T22-43-33-189Z.json)                                                                                                                                                                                            |
| Watchdog 3cfcb5cb: recuperação natural observada às 22:45            | menu-health/menu-version healthy/OK no ciclo 22:45:09.555; oito estados saudáveis, seis identidades correspondentes; OBSERVED_NOT_YET_FINAL | `3cfcb5cb` |  26 | [observação natural](../releases/evidence/watchdog-3cfcb5cb-observe-2026-09-22T22-45-08-258Z.json)                                                                                                                                                                                              |
| Estorno real de cartão: confirmação produtiva em 23/09               | R$ 1,00 refunded no PSP; intent SUCCEEDED/REFUNDED, uma tentativa e uma compensação                                                         | `d003aede` |  41 | [confirmação do estorno real](../releases/evidence/refund-live-confirmation-2026-09-23T02-56-39-717Z.json)                                                                                                                                                                                      |
| Rollback de builds locais sobre restauração sintética 254            | d003aede→7be9f5b2→d003aede PASS; 18 GET, 33 controles negativos e 189 indicadores preservados                                               | `d003aede` |  41 | [recibo do rollback local](../releases/evidence/artifact-rollback-local-2026-09-23.json)                                                                                                                                                                                                        |
| Checkout móvel: falhas e recuperação com servidor simulado           | 4/4 casos novos PASS; 77 testes de produto e 28 do gate PASS                                                                                | `0fa03745` |  21 | [matriz móvel de 23/09](../reviews/mobile-checkout-operational-validation-2026-09-23.md)                                                                                                                                                                                                        |
| Watchdog 3cfcb5cb: observação posterior à tolerância em 23/09        | HEALTHY_EXACT_RELEASE_STATES_READ_AFTER_GRACE; oito estados saudáveis e seis identidades correspondentes                                    | `3cfcb5cb` |  26 | [leitura de 03:00–03:01 UTC](../releases/evidence/watchdog-3cfcb5cb-observe-2026-09-23T03-00-48-818Z.json)                                                                                                                                                                                      |
| Integração #314 em 23/09: seis deployments confirmados               | MERGED às 03:11:20 UTC; sete commits incorporados, sem promoção                                                                             | `cea8e2c8` |  13 | [PR #314](https://github.com/LuizDanielOliveira/MaWall/pull/314)                                                                                                                                                                                                                                |
| CI oficial cea8e2c8: indisponibilidade após o merge #314             | startup_failure nos três runs; sem CI ou segurança oficiais aprovados                                                                       | `cea8e2c8` |  13 | [run 35813345691](https://github.com/LuizDanielOliveira/MaWall/actions/runs/35813345691), [run 35813346476](https://github.com/LuizDanielOliveira/MaWall/actions/runs/35813346476) e [run 35813341776](https://github.com/LuizDanielOliveira/MaWall/actions/runs/35813341776)                   |
| Três backups diários históricos: restauração profunda local em 23/09 | 3/3 VERIFIED em PostgreSQL 18.6 isolado; schema 251 e 433/433/439 indicadores reconciliados                                                 | `cea8e2c8` |  13 | [relatório dos três restores](../releases/evidence/restore-three-natural-2026-09-23.md), [sumário](../releases/evidence/restore-three-natural-2026-09-23-031739-summary.json) e [hashes/cleanup](../releases/evidence/restore-three-natural-2026-09-23-postchecks.json)                         |
| Interface de estorno em produção: publicação cea8e2c8                | mensagem de estorno confirmado e compensação existentes; nenhuma nova devolução enviada                                                     | `cea8e2c8` |  13 | [observação autenticada da UI](../releases/evidence/refund-ui-production-cea8e2c8-2026-09-23.json)                                                                                                                                                                                              |
| Snapshot cea8e2c8 às 03:36 UTC: identidade e schema, fleet 503       | seis deployments SUCCESS; API 200/cea8e2c8, schema 254/enforce; fleet 503 por commit-drift                                                  | `cea8e2c8` |  13 | [snapshot autenticado de 03:36 UTC](../releases/evidence/final-release-observation-2026-09-23T03-36-52-654Z-cea8e2c86277fca9ff3197f3e03a2c7db9732d25.json)                                                                                                                                      |
| Inventário cea8e2c8: renovação e binding em 23/09                    | AUTHENTICATED_PARTIAL, nove findings; validações manifesto/inventário/frescor/binding/autoridade sem erro                                   | `cea8e2c8` |  13 | [binding de 03:38 UTC](../releases/evidence/final-inventory-binding-cea8e2c8-2026-09-23.json)                                                                                                                                                                                                   |
| Watchdog cea8e2c8: publicação do novo roster                         | PUBLISHED_IDENTITY_CONFIRMED_AWAIT_NATURAL_CRON às 03:31 UTC                                                                                | `cea8e2c8` |  13 | [publicação do watchdog](../releases/evidence/watchdog-cea8e2c8-publish-2026-09-23T03-30-35-862Z.json)                                                                                                                                                                                          |
| Watchdog cea8e2c8: primeira observação anterior à tolerância         | OBSERVED_NOT_YET_FINAL às 03:38:29 UTC; grace não encerrada, estados persistidos ainda em falha                                             | `cea8e2c8` |  13 | [primeira observação do novo roster](../releases/evidence/watchdog-cea8e2c8-observe-2026-09-23T03-37-57-425Z.json)                                                                                                                                                                              |
| Frota cea8e2c8: recuperação observada às 03:38:28 UTC                | GET 200, ok=true, cinco membros cea8e2c8 e problems=[]                                                                                      | `cea8e2c8` |  13 | [diagnóstico posterior da frota](../releases/evidence/fleet-readonly-diagnostic-2026-09-23T03-38-28-353Z.json)                                                                                                                                                                                  |
| Publicação cea8e2c8: sonda oficial strict e identidade complementar  | exitCode=0/verified=true; três verificações complementares PASS às 03:38:52 UTC                                                             | `cea8e2c8` |  13 | [recibo da sonda strict](../releases/evidence/published-sha-strict-cea8e2c8-2026-09-23T03-38-52-959Z-e1e0c08d.json)                                                                                                                                                                             |
| Watchdog cea8e2c8: recuperação natural de api-fleet às 03:40 UTC     | api-fleet healthy/OK e identidades correspondentes; OBSERVED_NOT_YET_FINAL às 03:42:18                                                      | `cea8e2c8` |  13 | [última observação do watchdog](../releases/evidence/watchdog-cea8e2c8-observe-2026-09-23T03-41-47-113Z.json)                                                                                                                                                                                   |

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

A âncora cea8e2c8 identifica o merge #314 e os seis deployments SUCCESS. A
[sonda strict](../releases/evidence/published-sha-strict-cea8e2c8-2026-09-23T03-38-52-959Z-e1e0c08d.json)
passou no modo oficial por watchPatterns, sem --sha global, complementada pela
correspondência dos insumos dos dois frontends e dos cinco membros backend ao
candidato. O menu 3cfcb5cb é esperado. Preflight/verify c892da71, estorno real
d003aede, mobile 0fa03745 e watchdog after-grace 3cfcb5cb conservam seus SHAs; a
reancoragem não cria prova integral same-SHA.

iFood: o
[relatório 60/60](../releases/evidence/ifood-homologation-assessment-2026-09-22.md)
continua sem SHA do ensaio. A
[observação autenticada de 23/09](../releases/evidence/ifood-portal-observation-2026-09-23.json)
confirmou perfil Profissional, app IN_REVIEW e zero merchants; login/cadastro
concluídos não equivalem a app aprovado, credencial autenticada no MaWall ou
operação ativada.

A
[leitura de capacidade de 23/09](../releases/evidence/postgres-capacity-readonly-2026-09-23T02-25-27-552Z.json)
registra 94,47% do volume de 5 GB. O titular escolheu manter Hobby, encerrando a
proposta de expansão desta rodada; dimensionamento continua aberto. A
[análise de crescimento](../releases/evidence/postgres-storage-growth-design-2026-09-23.md)
é projeto, não redução já implementada, e preserva TTL, índices, dados e retry
por filial.

A
[publicação de 22/09](../releases/evidence/courier-release-publication-2026-09-22.md),
sintético natural 7be9f5b2, restore nativo 254/API d003aede, rollback sintético
d003aede→7be9f5b2→d003aede e
[três restores históricos 251](../releases/evidence/restore-three-natural-2026-09-23.md)
têm escopos próprios. A última prova supera a inspeção anterior por
manifesto/HEAD para aqueles três IDs; não certifica aplicação, recuperação da
frota ou execução automática do cron.

A
[leitura de 03:01 UTC](../releases/evidence/watchdog-3cfcb5cb-observe-2026-09-23T03-00-48-818Z.json)
prova after-grace do roster anterior. O
[watchdog cea8e2c8](../releases/evidence/watchdog-cea8e2c8-publish-2026-09-23T03-30-35-862Z.json)
foi publicado às 03:30:56 e visto às 03:35:09. A primeira leitura preserva
api-fleet failing de 03:35. Na
[última leitura, encerrada às 03:42:18](../releases/evidence/watchdog-cea8e2c8-observe-2026-09-23T03-41-47-113Z.json),
api-fleet recuperou naturalmente às 03:40:09 e as identidades correspondiam, mas
dois estados antigos do painel de 03:30 continuavam failing; a tolerância de
03:55:09 ainda não venceu. Recibo técnico não prova reconhecimento humano; zero
cron/alerta manual ou escrita KV.

Δ é `git rev-list --count <sha>..e49e696e`: zero significa prova same-SHA;
qualquer outro valor é evidência de outro SHA, ainda que de árvore equivalente,
e não substitui a prova do candidato.

## 2. Control plane indisponível e legado não promovido

Não foi encontrada fonte v4 disponível ou versionada. O pacote v3 existe apenas
fora do repositório, sem `.git`, e continua ancorado em `c1ccaabd`, 573 commits
atrás de `e49e696e`. Seu `MANIFEST.sha256` valida 105 entradas, mas foram
observados 1.422 arquivos; logo ele não autentica o pacote inteiro nem permite
projetar o estado atual de forma determinística. O validador do control plane
(`validators/validate.py`) também não está versionado: sua saída é `UNVERIFIED`
aqui.

Os números da projeção de 01/09/2026 anterior a esta série (4 eventos vivos e 3
provas) não são repetidos como fatos: vinham de uma geração v4 que nunca foi
versionada.

As alegações legadas — 626 eventos, 51 itens, 119 capabilities, 25 blockers e 18
blockers abertos — permanecem identificadas como `legacy_claimed_*`, não como
prova do candidato. Este projetor as copia do source; não as verifica.

## 3. Provas antigas e distância real

O snapshot operacional legado `c1ccaabd` está 573 commits atrás de `e49e696e`.
Cada linha abaixo é uma prova de outro SHA; o estado conservador é sempre
`UNPROVEN` até existir prova same-SHA registrada em `evidence`.

<!-- stale-table:start -->

| Capability                  | Prova legado | SHA        |   Δ | Estado conservador |
| --------------------------- | ------------ | ---------- | --: | ------------------ |
| `MNY-SEED-001`              | ACCEPTED     | `c1ccaabd` | 573 | UNPROVEN           |
| `PAY-DLV-SETTLE-001`        | ACCEPTED     | `c1ccaabd` | 573 | UNPROVEN           |
| `INV-DLV-CLOSE-HOOK-001`    | ACCEPTED     | `c1ccaabd` | 573 | UNPROVEN           |
| `PAY-WALLET-001`            | ACCEPTED     | `c1ccaabd` | 573 | UNPROVEN           |
| `ORD-PUBLIC-CAS-001`        | ACCEPTED     | `c1ccaabd` | 573 | UNPROVEN           |
| `INV-NEGATIVE-001`          | ACCEPTED     | `c1ccaabd` | 573 | UNPROVEN           |
| `RBAC-STREET-001`           | ACCEPTED     | `c1ccaabd` | 573 | UNPROVEN           |
| `PAY-FINANCIAL-FLOOR-001`   | ACCEPTED     | `c1ccaabd` | 573 | UNPROVEN           |
| `TEN-GUARD-001`             | CI_PROVEN    | `c1ccaabd` | 573 | UNPROVEN           |
| `OPS-ALERT-001`             | CI_PROVEN    | `c1ccaabd` | 573 | UNPROVEN           |
| `OPS-BACKUP-001`            | CI_PROVEN    | `c1ccaabd` | 573 | UNPROVEN           |
| `REL-SHA-001`               | CI_PROVEN    | `c1ccaabd` | 573 | UNPROVEN           |
| `REL-ROLLBACK-001`          | CI_PROVEN    | `c1ccaabd` | 573 | UNPROVEN           |
| `CI-COVERAGE-001`           | CI_PROVEN    | `c1ccaabd` | 573 | UNPROVEN           |
| `SEC-MAPBOX-001`            | CI_PROVEN    | `c1ccaabd` | 573 | UNPROVEN           |
| `INT-KERNEL-001`            | CI_PROVEN    | `c1ccaabd` | 573 | UNPROVEN           |
| `SEC-VAULT-001`             | CI_PROVEN    | `c1ccaabd` | 573 | UNPROVEN           |
| `QA-PROVIDER-001`           | CI_PROVEN    | `c1ccaabd` | 573 | UNPROVEN           |
| `OFF-SYNC-001`              | CI_PROVEN    | `c1ccaabd` | 573 | UNPROVEN           |
| `INT-CURSOR-001`            | CI_PROVEN    | `c1ccaabd` | 573 | UNPROVEN           |
| `INT-PROVIDER-MANIFEST-001` | CI_PROVEN    | `c1ccaabd` | 573 | UNPROVEN           |

<!-- stale-table:end -->

## 4. Decisão por efeito

**Merge:** `MERGED_WITH_LOCAL_VALIDATION`. A base
f9e80fbe77dd9d130b3da9cb2f81cbfe31ba8e39 foi incorporada pela PR #317. Às
04:24:51 UTC de 23/09/2026, a sonda autenticada strict confirmou os dois
frontends por insumos e cinco membros backend em 6880332b, com tenant guard
enforce. A leitura do watchdog encerrada às 05:24:33 confirmou oito estados
saudáveis e identidades corretas após a tolerância; os timestamps de todos os
estados ainda não comprovam cron posterior à tolerância, e não há reconhecimento
humano. A continuação desta branch separa cadastro de integração da ativação de
Orders/Events, adiciona checkpoint durável de métricas e duas migrations
aditivas (candidato 256); seus resultados locais não representam essas
alterações já publicadas. A publicação do novo SHA exige observação posterior ao
merge. GitHub Actions permanece indisponível por decisão de orçamento;
NO_GO/promotionEligible=false são preservados.

**Lançamento público:** `NO_GO`, `promotionEligible: false`. Permanecem
obrigatórias provas atuais de:

- CI e segurança oficiais no candidato final: GitHub Actions permanece sem
  orçamento por decisão do titular. Nenhum teste local é apresentado como
  execução oficial nem waiver.;
- resolver os nove findings do inventário cea8e2c8 AUTHENTICATED_PARTIAL e a
  divergência do perfil beta. Publicação, fleet 200 com cinco membros e sonda
  strict por insumos já passaram, e o binding é válido; isso não completa
  proveniência, rollback produtivo ou promoção;
- Reconhecimento humano do alerta e observação natural da versão final após a
  tolerância. O watchdog da base f9e80fbe tinha oito estados saudáveis e
  identidades corretas às 05:24:33 UTC; faltava comprovar todos os timestamps
  após a tolerância. A nova publicação precisa de roster e observação próprios.;
- recuperação completa da frota: infraestrutura/chaves, retomada de jobs,
  rollback de imagem/roteamento Railway e RTO/RPO integrais. As três cópias
  diárias históricas de 20–22/09 já foram restauradas e reconciliadas em
  clusters locais separados, no schema original 251; não houve smoke de
  aplicação nelas nem atestação autônoma do cron/freshness. Restore produtivo
  254/API d003aede e rollback sintético local são provas separadas;
- completar a cerimônia financeira produtiva: 3DS, recusa/replay, conciliação
  integral, refund Pix, chargeback controlado e tratamento da DLQ. O estorno
  real de cartão de R$ 1,00 já passou pela UI/API/worker d003aede, com PSP
  refunded e uma compensação; isso não prova todos os cenários nem crédito final
  na fatura do emissor;
- CodeQL ou controle equivalente formalmente aceito, demais lanes de segurança,
  ZAP do candidato e receipt assinado com todas as fontes obrigatórias;
- política de armazenamento permanente dos resultados de geocoding conciliada
  com a conta/contrato Mapbox; a correção de precisão não ativou modalidade paga
  nem declarou essa licença comprovada;
- Capacidade PostgreSQL: último inventário de 02:25 UTC registrou 94,47% de 5
  GB; Hobby preservado. Checkpoint durável e redução de histórico idêntico
  implementados e testados em PostgreSQL isolado (55 unitários, 14 integração).
  Isso reduz crescimento após publicação, mas não recupera espaço já ocupado.
  Consolidação do índice de aproximadamente 928 MB ficou como proposta: ensaio
  preservou dados e concorrência, mas retenção por tenant passou de 73 a 110 ms;
  nenhum DROP produtivo foi aplicado.;
- Política de migrations: 20 findings históricos em 13 migrations (11 enums e
  nove escritas), após encerrar oito dos 28 com provas exatas. As duas operações
  de função/trigger do novo grant também foram testadas e vinculadas ao hash
  integral do SQL, incluindo rollback de falha tardia. SQL histórico e baseline
  não foram reescritos. Reexecutar preflight/verify no SHA final e manter NO_GO
  enquanto houver pendências..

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

O manifesto beta define PUBLIC_DELIVERY/PUBLIC_ADDRESS_MAP/COURIER_LINK=false,
enquanto a API observada às 22:35 UTC estava true nesses três campos. Nenhuma
flag produtiva foi desligada nem o perfil formal ampliado nesta preparação; a
divergência precisa de escopo revisado e prova correspondente.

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

Capacidade: em 22/09 às 18:43–18:50 UTC o volume estava 93,998% ocupado, sem
snapshots vencidos no TTL de 90 dias. Em 23/09 às 02:25 UTC passou a 94,47% (276
MB livres no volume de 5 GB); o titular decidiu manter Hobby e não houve
expansão, exclusão, alteração de TTL ou remoção de índice.
OperationalMetricSnapshot recebeu 86.400 amostras/dia em 15 filiais; o lote de
retenção de 200 por tenant/classe/dia não acompanha 5.760 entradas/dia de uma
filial. Coalescer amostras idênticas exige marcador durável por filial; a
análise não foi convertida em alteração insegura. Não há prazo de esgotamento
comprovado.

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

Continuação de 23/09: 23 testes financeiros em PostgreSQL privado passaram para
chargeback, replay, Pix e reconciliação, usando provedores simulados. Não
substituem 3DS, recusa, chargeback ou conciliação reais. Cadastro produtivo
iFood passa a ter interface própria, mas a última verificação do Portal ainda
mostra Em revisão; não foi emitido grant nem ativada operação externa nesta
frente.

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
