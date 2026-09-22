# Estado atual do programa — derivado

> Projeção conservadora do Git para `main@3cfcb5cb`, gerada por
> `scripts/project-program-truth.mjs`. Não há fonte do Control Plane v4
> disponível ou versionada; nenhum estado antigo é promovido sem prova atual no
> SHA exato.

```yaml
baseline_sha: 3cfcb5cb5cde468dd7f2ebf1946ef68f83094788
baseline_short: 3cfcb5cb
generated_at: 2026-09-22
derived_digest: 2fa60d5ec28ddc56
supersedes_sha: d003aede3342b9c7dfcaf435aa4d9bd96933ad18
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

- **Candidato reancorado:** `3cfcb5cb5cde468dd7f2ebf1946ef68f83094788`
- **Branch:** `main`
- **Data do commit alvo:** 2026-09-22
- **Projetor:** `node scripts/project-program-truth.mjs --sha=3cfcb5cb5cde468dd7f2ebf1946ef68f83094788`
- **Gate de merge:** `MERGED_WITH_LOCAL_VALIDATION`
- **Gate público:** `NO_GO`

Esta projeção substitui a ancorada em `d003aede`, 15 commits atrás na mesma
linha de história.

Os commits que contêm esta projeção ficam à frente do candidato técnico: um
arquivo dentro de um commit não pode conter o próprio SHA. O CI deve rodar de
novo no HEAD final da projeção antes do merge.

## 1. Evidência same-SHA

| Prova                                                               | Resultado                                                                                                                                   | SHA                        |   Δ | Evidência                                                                                                                                                                                                                                                                                       |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------- | --: | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Histórico: CI exact-main                                            | `failure`                                                                                                                                   | `7bbdf62f`                 | 333 | [run 33523702806](https://github.com/LuizDanielOliveira/MaWall/actions/runs/33523702806)                                                                                                                                                                                                        |
| Histórico: Chromium exact-main                                      | `skipped`; nenhum shard ou artifact same-SHA                                                                                                | `7bbdf62f`                 | 333 | jobs de build, shards e agregação foram pulados no run `33523702806`                                                                                                                                                                                                                            |
| Histórico: segurança exact-main                                     | somente `Portable Semgrep SAST` comprovado                                                                                                  | `7bbdf62f`                 | 333 | [run 33523702811](https://github.com/LuizDanielOliveira/MaWall/actions/runs/33523702811)                                                                                                                                                                                                        |
| Pagamento real: cartão e Pix observados na #305                     | cartão de R$ 1,00 capturado no PSP e liquidado no MaWall; Pix existentes consultados                                                        | `377b131f`                 |  90 | [PR #305](https://github.com/LuizDanielOliveira/MaWall/pull/305)                                                                                                                                                                                                                                |
| Histórico: primeiro backup produtivo restaurado em PostgreSQL local | VERIFIED somente no cluster local isolado; 433 métricas coincidentes                                                                        | `ec5d8869`                 |  79 | [restore de 22/09](../releases/evidence/restore-current-local-2026-09-22.md)                                                                                                                                                                                                                    |
| Histórico: estorno inicialmente sem confirmação externa             | 162 testes distintos locais aprovados; POST sandbox HTTP 500, sem estorno confirmado                                                        | `79f462a7`                 |  77 | [estorno de 22/09](../releases/evidence/mercadopago-refund-validation-2026-09-22.md)                                                                                                                                                                                                            |
| Histórico 41105334: preflight oficial                               | FAIL em versioned-candidate-manifest; identidade, toolchain e worktree PASS                                                                 | `41105334`                 |  30 | [preflight de 22/09](../releases/evidence/release-freeze-preflight-2026-09-22.json)                                                                                                                                                                                                             |
| Histórico 41105334: CI oficial                                      | startup_failure; nenhuma prova CI aprovada no candidato                                                                                     | `41105334`                 |  30 | [run 35728082658](https://github.com/LuizDanielOliveira/MaWall/actions/runs/35728082658)                                                                                                                                                                                                        |
| Histórico 41105334: frota e schema autenticados                     | 13 serviços; banco 254/254, frota backend saudável e tenant guard enforce; painel 41105334, backend 7be9f5b2                                | `41105334`                 |  30 | [snapshot sanitizado](../releases/evidence/release-freeze-observation-2026-09-22.json)                                                                                                                                                                                                          |
| Salão 3D: contratos locais anteriores ao merge                      | 2843/2843 PASS em build local; não substitui CI oficial                                                                                     | `2099d983`                 |  31 | [PR #309](https://github.com/LuizDanielOliveira/MaWall/pull/309)                                                                                                                                                                                                                                |
| Histórico 41105334: manifestos e presença de três backups           | 20, 21 e 22/09: três backups distintos, schema 251; HEAD não prova conteúdo restaurável                                                     | `41105334`                 |  30 | [inspeção dos três backups](../releases/evidence/backup-latest-three-2026-09-22.json)                                                                                                                                                                                                           |
| Monitor sintético: recuperação e dois ciclos naturais               | HEALTHY em 17:50 e 18:01 UTC; checkout, acompanhamento, cancelamento e heartbeat confirmados                                                | `7be9f5b2`                 |  36 | [monitor recuperado](../releases/evidence/synthetic-restored-2026-09-22.md)                                                                                                                                                                                                                     |
| Estorno sandbox confirmado e recuperação do domínio local           | PSP 201/approved e refunded 100 centavos; intenção local SUCCEEDED/REFUNDED e uma reversão                                                  | `41105334`                 |  30 | [recuperação do estorno](../releases/evidence/refund-sandbox-recovery-2026-09-22.md)                                                                                                                                                                                                            |
| Backup restaurado, upgrade 254 e leitura pela API isolada           | 439 indicadores preservados; upgrade 251→254 e seis verificações HTTP aprovadas                                                             | `41105334`                 |  30 | [restore e API](../releases/evidence/restore-schema254-and-api-read-smoke-2026-09-22.md)                                                                                                                                                                                                        |
| Mapas e endereços: validação local antes do merge 311               | 50 etapas requeridas aprovadas em composição; API 7965, painel 2861 e loja 838 testes                                                       | `a42b191d`                 |  17 | [revisão de mapas](../reviews/map-address-precision-2026-09-22.md)                                                                                                                                                                                                                              |
| Histórico d003aede: merge 311                                       | MERGED na main; merge não equivale a promoção ou a receipt GO                                                                               | `d003aede`                 |  15 | [PR #311](https://github.com/LuizDanielOliveira/MaWall/pull/311)                                                                                                                                                                                                                                |
| Histórico d003aede: CI oficial                                      | três runs completed/startup_failure; nenhuma aprovação CI no candidato                                                                      | `d003aede`                 |  15 | [run 35767550752](https://github.com/LuizDanielOliveira/MaWall/actions/runs/35767550752), [run 35767551524](https://github.com/LuizDanielOliveira/MaWall/actions/runs/35767551524), [run 35767542712](https://github.com/LuizDanielOliveira/MaWall/actions/runs/35767542712)                    |
| Histórico d003aede: frota e schema autenticados                     | API, painel, cardápio e quatro workers em d003aede; 254 migrations e zero pendências                                                        | `d003aede`                 |  15 | [observação das 21:57 UTC](../releases/evidence/final-release-observation-2026-09-22T21-57-30-348Z-d003aede3342b9c7dfcaf435aa4d9bd96933ad18.json)                                                                                                                                               |
| Histórico d003aede: inventário com vínculo válido e nove findings   | AUTHENTICATED_PARTIAL; nove findings; hash/frescor/binding/autoridade sem problemas de validação                                            | `d003aede`                 |  15 | [binding do inventário](../releases/evidence/final-inventory-binding-2026-09-22.json), [inventário arquivado](../releases/evidence/railway-inventory-d003aede-2026-09-22.json)                                                                                                                  |
| Histórico d003aede: identidade e ciclo natural do watchdog          | seis checks de identidade healthy/OK em d003aede no ciclo natural das 22:00 UTC; leitura dentro da tolerância                               | `d003aede`                 |  15 | [watchdog publicado e observado](../releases/evidence/watchdog-release-identity-2026-09-22.md)                                                                                                                                                                                                  |
| Backup nativo 254 e API d003aede restaurada localmente              | 439 indicadores conferidos, zero migrations aplicadas, seis verificações HTTP aprovadas                                                     | `d003aede`                 |  15 | [backup 254 e API recuperada](../releases/evidence/backup-native254-and-api-d003aede-2026-09-22.md)                                                                                                                                                                                             |
| Provas operacionais incorporadas: merge 310                         | MERGED em c892da71; sem promoção                                                                                                            | `c892da71`                 |   3 | [PR #310](https://github.com/LuizDanielOliveira/MaWall/pull/310)                                                                                                                                                                                                                                |
| Preflight e verify oficiais em c892da71                             | quatro fases PASS; FAIL em candidate-migration-policy, sem executar as fases seguintes                                                      | `c892da71`                 |   3 | [preflight](../releases/evidence/release-preflight-c892da71-2026-09-22.json), [verify](../releases/evidence/release-verify-c892da71-2026-09-22.json)                                                                                                                                            |
| Portal Agora: implementação e validação local composta              | 841 testes, incluindo 206 do portal; builds/typecheck e jornadas Chromium com fixtures                                                      | `62032190`                 |  14 | [revisão do portal](../reviews/courier-agora-mobile-2026-09-22.md)                                                                                                                                                                                                                              |
| Candidato 3cfcb5cb: merge 312 e publicação do portal                | MERGED; cardápio/portal SUCCESS em 3cfcb5cb; API/painel/workers preservados em d003aede                                                     | `3cfcb5cb`                 |   0 | [PR #312](https://github.com/LuizDanielOliveira/MaWall/pull/312), [publicação](../releases/evidence/courier-release-publication-2026-09-22.md), [snapshot das 22:35 UTC](../releases/evidence/final-release-observation-2026-09-22T22-35-33-279Z-3cfcb5cb5cde468dd7f2ebf1946ef68f83094788.json) |
| Candidato 3cfcb5cb: CI oficial                                      | startup_failure nos dois runs observados; sem CI ou segurança aprovados                                                                     | `3cfcb5cb`                 |   0 | [run 35791733475](https://github.com/LuizDanielOliveira/MaWall/actions/runs/35791733475), [run 35791728201](https://github.com/LuizDanielOliveira/MaWall/actions/runs/35791728201)                                                                                                              |
| Inventário 3cfcb5cb: vínculo válido, completude parcial             | AUTHENTICATED_PARTIAL; 14 findings; validações de manifesto/inventário/frescor/binding/autoridade sem erro                                  | `3cfcb5cb`                 |   0 | [binding atualizado](../releases/evidence/final-inventory-binding-3cfcb5cb-2026-09-22.json)                                                                                                                                                                                                     |
| Watchdog 3cfcb5cb: publicação com roster explícito                  | PUBLISHED_IDENTITY_CONFIRMED_AWAIT_NATURAL_CRON às 22:34 UTC                                                                                | `3cfcb5cb`                 |   0 | [publicação do watchdog](../releases/evidence/watchdog-3cfcb5cb-publish-2026-09-22T22-33-53-420Z.json)                                                                                                                                                                                          |
| Medidor PUB-03: correção local posterior ao candidato               | quatro checkouts claros e dois percursos do portal PASS; 28 testes do gate PASS                                                             | `a7e507d5` (não ancestral) |   0 | [diagnóstico e validação do medidor](../reviews/courier-agora-mobile-2026-09-22.md#acompanhamento-textarea-recolhido-no-pub-03)                                                                                                                                                                 |
| Histórico 3cfcb5cb: leitura anterior à recuperação natural do menu  | às 22:43, dois estados persistidos do menu ainda falhavam; última observação 22:30, anterior à publicação do novo roster                    | `3cfcb5cb`                 |   0 | [snapshot antecedente](../releases/evidence/watchdog-3cfcb5cb-observe-2026-09-22T22-43-33-189Z.json)                                                                                                                                                                                            |
| Watchdog 3cfcb5cb: recuperação natural observada às 22:45           | menu-health/menu-version healthy/OK no ciclo 22:45:09.555; oito estados saudáveis, seis identidades correspondentes; OBSERVED_NOT_YET_FINAL | `3cfcb5cb`                 |   0 | [observação natural](../releases/evidence/watchdog-3cfcb5cb-observe-2026-09-22T22-45-08-258Z.json)                                                                                                                                                                                              |

As três primeiras linhas preservam o histórico dos runs antigos; não descrevem o
resultado de CI da integração de 22/09.

No run de segurança histórico, CodeQL, SBOM, ZAP e as demais lanes separadas
ficaram `skipped`; o `success` do workflow não as transforma em provas.

A autorização atual e os resultados locais da integração estão em
[integração de 22/09](../audits/integracao-2026-09-22.md). Nenhum deles é
apresentado como GitHub Actions verde ou prova operacional same-SHA de todo o
sistema.

As novas observações de 22/09 corrigem a documentação sem converter histórico em
prova same-SHA. O checklist e as fronteiras de aprovação estão em
[conferência do candidato](../releases/evidence/release-freeze-review-2026-09-22.md).

A âncora 3cfcb5cb identifica o candidato publicado; cada prova conserva o SHA
executado ou observado. Inventários anteriores:
[41105334](../releases/evidence/railway-inventory-41105334-2026-09-22.json) e
[d003aede](../releases/evidence/railway-inventory-d003aede-2026-09-22.json).
Preflight/verify em c892da71 e a correção posterior a7e507d5 do medidor não
viram prova integral same-SHA 3cfcb5cb por esta reancoragem.

A homologação iFood 60/60 é evidência externa apresentada pelo titular, sem SHA
do ensaio nas imagens:
[avaliação por escopo](../releases/evidence/ifood-homologation-assessment-2026-09-22.md).
Por isso não foi transformada em teste same-SHA do candidato. Orders/Events e
disponibilidade de credenciais, autorização de merchant e ativação do runtime
são dimensões separadas; a verificação do portal autenticado aguarda login.

A capacidade PostgreSQL e a vazão de retenção foram medidas em leitura isolada:
[diagnóstico de capacidade](../releases/evidence/postgres-capacity-assessment-2026-09-22.md).
Volume perto de 94% e ausência de dados vencidos pedem dimensionamento; a prova
não autoriza destruir dados nem altera a política de 90 dias.

O roster final, inventário e limites da publicação do portal estão em
[publicação de 22/09](../releases/evidence/courier-release-publication-2026-09-22.md).
As duas execuções naturais recuperadas do sintético e o restore nativo 254/API
d003aede permanecem provas válidas nos SHAs registrados, sem reclassificação
automática para o candidato.

A leitura atual do watchdog encerra às 22:45:36.750 UTC. Snapshots de
22:34/publicação e 22:43/estados anteriores permanecem históricos.
OBSERVED_NOT_YET_FINAL não foi elevado a prova após a tolerância nem a
reconhecimento humano; timestamps individuais distinguem recuperação nova de
estado persistido.

Δ é `git rev-list --count <sha>..3cfcb5cb`: zero significa prova same-SHA;
qualquer outro valor é evidência de outro SHA, ainda que de árvore equivalente,
e não substitui a prova do candidato.

## 2. Control plane indisponível e legado não promovido

Não foi encontrada fonte v4 disponível ou versionada. O pacote v3 existe apenas
fora do repositório, sem `.git`, e continua ancorado em `c1ccaabd`, 547 commits
atrás de `3cfcb5cb`. Seu `MANIFEST.sha256` valida 105 entradas, mas foram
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

O snapshot operacional legado `c1ccaabd` está 547 commits atrás de `3cfcb5cb`.
Cada linha abaixo é uma prova de outro SHA; o estado conservador é sempre
`UNPROVEN` até existir prova same-SHA registrada em `evidence`.

<!-- stale-table:start -->

| Capability                  | Prova legado | SHA        |   Δ | Estado conservador |
| --------------------------- | ------------ | ---------- | --: | ------------------ |
| `MNY-SEED-001`              | ACCEPTED     | `c1ccaabd` | 547 | UNPROVEN           |
| `PAY-DLV-SETTLE-001`        | ACCEPTED     | `c1ccaabd` | 547 | UNPROVEN           |
| `INV-DLV-CLOSE-HOOK-001`    | ACCEPTED     | `c1ccaabd` | 547 | UNPROVEN           |
| `PAY-WALLET-001`            | ACCEPTED     | `c1ccaabd` | 547 | UNPROVEN           |
| `ORD-PUBLIC-CAS-001`        | ACCEPTED     | `c1ccaabd` | 547 | UNPROVEN           |
| `INV-NEGATIVE-001`          | ACCEPTED     | `c1ccaabd` | 547 | UNPROVEN           |
| `RBAC-STREET-001`           | ACCEPTED     | `c1ccaabd` | 547 | UNPROVEN           |
| `PAY-FINANCIAL-FLOOR-001`   | ACCEPTED     | `c1ccaabd` | 547 | UNPROVEN           |
| `TEN-GUARD-001`             | CI_PROVEN    | `c1ccaabd` | 547 | UNPROVEN           |
| `OPS-ALERT-001`             | CI_PROVEN    | `c1ccaabd` | 547 | UNPROVEN           |
| `OPS-BACKUP-001`            | CI_PROVEN    | `c1ccaabd` | 547 | UNPROVEN           |
| `REL-SHA-001`               | CI_PROVEN    | `c1ccaabd` | 547 | UNPROVEN           |
| `REL-ROLLBACK-001`          | CI_PROVEN    | `c1ccaabd` | 547 | UNPROVEN           |
| `CI-COVERAGE-001`           | CI_PROVEN    | `c1ccaabd` | 547 | UNPROVEN           |
| `SEC-MAPBOX-001`            | CI_PROVEN    | `c1ccaabd` | 547 | UNPROVEN           |
| `INT-KERNEL-001`            | CI_PROVEN    | `c1ccaabd` | 547 | UNPROVEN           |
| `SEC-VAULT-001`             | CI_PROVEN    | `c1ccaabd` | 547 | UNPROVEN           |
| `QA-PROVIDER-001`           | CI_PROVEN    | `c1ccaabd` | 547 | UNPROVEN           |
| `OFF-SYNC-001`              | CI_PROVEN    | `c1ccaabd` | 547 | UNPROVEN           |
| `INT-CURSOR-001`            | CI_PROVEN    | `c1ccaabd` | 547 | UNPROVEN           |
| `INT-PROVIDER-MANIFEST-001` | CI_PROVEN    | `c1ccaabd` | 547 | UNPROVEN           |

<!-- stale-table:end -->

## 4. Decisão por efeito

**Merge:** `MERGED_WITH_LOCAL_VALIDATION`. A #310 incorporou as provas
operacionais em c892da71 e a #312 incorporou o novo fluxo do portal em
3cfcb5cb5cde468dd7f2ebf1946ef68f83094788. O cardápio/portal foi publicado com
SUCCESS; a observação autenticada das 22:35 UTC confirmou esse artefato e API,
painel e quatro workers em d003aede, conforme os insumos de cada serviço. Schema
254 e enforce permanecem. Preflight e verify oficiais executados em c892da71
limpo passaram nas quatro primeiras fases e pararam na política de migrations;
não foram executados integralmente em 3cfcb5cb. Inventário renovado e vinculado,
mas AUTHENTICATED_PARTIAL. GitHub Actions permanece indisponível por decisão do
titular. Os SHAs históricos, NO_GO e promotionEligible=false são preservados.

**Lançamento público:** `NO_GO`, `promotionEligible: false`. Permanecem
obrigatórias provas atuais de:

- CI e segurança oficiais no candidato 3cfcb5cb: runs 35791733475 e 35791728201
  terminaram em startup_failure; GitHub Actions permanece indisponível por
  decisão do titular, sem waiver ou resultado verde fabricado;
- resolver os 14 findings do inventário formal AUTHENTICATED_PARTIAL e a
  divergência do perfil beta; o snapshot atual confirma cardápio/portal em
  3cfcb5cb, API/painel/workers em d003aede, schema 254 e vínculo/hash/frescor
  válidos, sem provar rollback ou promoção;
- reconhecimento humano do alerta e observabilidade continuada após a tolerância
  do roster atual: às 22:45 UTC, menu-health/menu-version passaram naturalmente
  em 3cfcb5cb e os oito estados estavam saudáveis, com seis identidades
  correspondentes a API/painel d003aede e cardápio 3cfcb5cb. Os demais
  timestamps ainda eram anteriores; a janela de 20 minutos não havia expirado e
  não há comprovação de todas as identidades após ela;
- recuperação completa: verificações profundas dos três backups naturais
  distintos, recuperação da infraestrutura e chaves produtivas, retomada de
  jobs, rollback de artefato e RTO/RPO integrais; um novo backup extraordinário
  já nasceu com schema 254 e passou no restore/API d003aede isolados;
- cerimônia financeira em produção no escopo aprovado, incluindo 3DS, recusa,
  replay, conciliação, estorno com dinheiro real, chargeback controlado e
  jobs/DLQ; refund sandbox e recuperação local do domínio já foram confirmados,
  sem certificar endpoint/worker/webhook produtivos;
- CodeQL ou controle equivalente formalmente aceito, demais lanes de segurança,
  ZAP do candidato e receipt assinado com todas as fontes obrigatórias;
- política de armazenamento permanente dos resultados de geocoding conciliada
  com a conta/contrato Mapbox; a correção de precisão não ativou modalidade paga
  nem declarou essa licença comprovada;
- decisão de capacidade e dimensionamento da retenção: volume PostgreSQL perto
  de 94%, sem snapshots vencidos para apagar; lote padrão de 200 exclusões por
  tenant/classe/dia é inferior às 5.760 novas amostras diárias de uma filial
  quando começarem a vencer; a proposta de ampliar somente o volume de 5 para 10
  GB aguarda confirmação específica, sem execução ou mudança de retenção;
- resolver a política de migrations e repetir os comandos oficiais no candidato
  aprovado: em c892da71, preflight e verify pararam em 28 findings distribuídos
  em 17 das 66 migrations desde 1dcb53ba. São exigências de revisão do gate, não
  28 defeitos produtivos demonstrados.

O contrato atual não define GO_CONDITIONED e não aceita waiver silencioso. Falta
de orçamento é uma restrição operacional registrada; não muda sozinha os
critérios do receipt. publicGate=NO_GO e promotionEligible=false permanecem.

Histórico de 22/09 às 16:58 UTC, candidato 41105334: banco produtivo com 254
migrations concluídas e zero pendentes, head
20260922121000_retention_personal_classes. API e quatro workers estavam
saudáveis, fingerprint sha256:140bd065a03af211 e TENANT_GUARD_MODE=enforce. Essa
observação não é uma leitura do novo candidato.

No snapshot histórico de 41105334, o painel servia 41105334 e
API/workers/cardápio serviam 7be9f5b2. Às 21:57 UTC as sete aplicações estavam
em d003aede. A observação final de 22:35 UTC registra cardápio/portal em
3cfcb5cb e API, painel e quatro workers ainda em d003aede; a identidade por
insumos explica essa distribuição. Banco com 254 migrations, zero pendências,
head 20260922121000_retention_personal_classes e fingerprint
sha256:140bd065a03af211. Crons e infraestrutura mantêm as próprias identidades.

IFOOD_ENABLED=false, INTEGRATION_WRITES_ENABLED=false e AI_MODE=read-only foram
novamente observados às 22:35 UTC na API d003aede. As imagens do titular mostram
homologação iFood CONCLUDED em 22/09, 60/60 nos seis cenários de pedidos/eventos
por polling. A aprovação é reconhecida; não identifica o SHA ensaiado nem
comprova os demais módulos ou autorização/operação de merchant produtivo no
MaWall. A verificação autenticada do aplicativo ainda depende do login no
portal. A parede INT_01_NOT_CERTIFIED permanece e nenhuma flag foi alterada.

O manifesto beta define PUBLIC_DELIVERY/PUBLIC_ADDRESS_MAP/COURIER_LINK=false,
enquanto a API observada às 22:35 UTC estava true nesses três campos. Nenhuma
flag produtiva foi desligada nem o perfil formal ampliado nesta preparação; a
divergência precisa de escopo revisado e prova correspondente.

Pix e cartão possuem as provas delimitadas da #305. O refund sandbox que antes
respondeu HTTP 500 foi retomado com a mesma intenção e chave: POST 201/approved
e GET refunded; o domínio financeiro local produziu uma reversão e saldo zero.
Não houve outra cobrança, dinheiro real, certificação do endpoint HTTP ou do
worker produtivo.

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

Inventário canônico de 3cfcb5cb coletado às 22:34 UTC e vinculado às 22:35,
SHA-256 15f559ed825d65ee3692fe2f92d5985ff90f56bc556abd444f817c40605e03b1:
manifesto, inventário, frescor, binding e autoridade sem erro de validação.
AUTHENTICATED_PARTIAL com 14 findings, ante nove no inventário histórico
d003aede, agora arquivado. Sete alvos anteriores têm canRedeploy=true; o alvo
anterior do cardápio é d003aede. Nenhum rollback executado. NO_GO,
promotionEligible=false e waivers=[] permanecem.

Watchdog publicado às 22:34:11 UTC na versão
500859c9-826b-4b5d-971e-07c7b6d9dad6, release 3cfcb5cb e roster API/painel
d003aede, cardápio 3cfcb5cb. O roster foi visto naturalmente às 22:35:09.277. A
leitura das 22:43 ainda mostrava dois estados do menu falhando, persistidos às
22:30 contra a expectativa antiga d003aede; o snapshot foi preservado. No ciclo
natural das 22:45:09.555, menu-health/menu-version recuperaram para healthy/OK
em 3cfcb5cb. Ao fechar a leitura às 22:45:36.750, os oito estados eram healthy e
as seis identidades correspondiam ao roster, mas API/painel conservavam
timestamps de 22:00 e api-live/api-ready de 21:45, pois estados saudáveis
inalterados são persistidos no máximo uma vez por hora. Não são oito sondagens
novas: a tolerância de 20 minutos ainda não havia expirado e o resultado é
OBSERVED_NOT_YET_FINAL. Último recibo técnico Discord às 22:00; sem novo alerta
necessário, reconhecimento humano, cron/alerta manual ou escrita KV.

Novo backup extraordinário pelo serviço oficial Railway, produzido em 22/09 às
21:59 UTC no código de backup 4a38744e, já contém schema 254. Restore local
preservou 439 indicadores, aplicou zero migrations e iniciou a API exportada de
d003aede com seis verificações HTTP aprovadas. Preparação até cleanup levou
141,93 s, excluindo build prévio e recuperação Railway; a idade de 0,04 h do
backup manual não é RPO do cron. Não são três novos backups naturais nem
retomada integral da frota.

Diagnóstico de capacidade às 18:43–18:50 UTC: volume PostgreSQL 93,998% ocupado,
cerca de 300 MB livres, zero snapshots além do TTL de 90 dias.
OperationalMetricSnapshot concentra 94,69% do banco; foram observadas 86.400
novas amostras/dia em 15 filiais. A retenção executa sem erro, mas o lote padrão
de 200 por tenant/classe/dia não acompanha a entrada de 5.760/dia de uma filial
quando os registros vencerem. Não houve exclusão, redução de TTL ou expansão de
volume nesta prova; não há prazo de esgotamento comprovado.

Preflight e verify oficiais em main limpa c892da71: identidade, toolchain,
worktree e manifesto versionado PASS. Ambos pararam em
candidate-migration-policy: 28 findings em 17 migrations, dentre 66 desde
1dcb53badf370fe3274e380974d97daae2b584f4 — 14 adições a enum, três remoções de
constraint, nove escritas de dados e duas operações de procedure. Não são 28
bugs de produção nem prova de falha das migrations já aplicadas. As fases
posteriores e o receipt não foram certificados.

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
