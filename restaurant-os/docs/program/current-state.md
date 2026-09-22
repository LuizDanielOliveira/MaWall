# Estado atual do programa — derivado

> Projeção conservadora do Git para `main@d003aede`, gerada por
> `scripts/project-program-truth.mjs`. Não há fonte do Control Plane v4
> disponível ou versionada; nenhum estado antigo é promovido sem prova atual no
> SHA exato.

```yaml
baseline_sha: d003aede3342b9c7dfcaf435aa4d9bd96933ad18
baseline_short: d003aede
generated_at: 2026-09-22
derived_digest: 1633d50a55913d12
supersedes_sha: 90fd4160aa7d4f787ab31bd5788afafaa380c3dd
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

- **Candidato reancorado:** `d003aede3342b9c7dfcaf435aa4d9bd96933ad18`
- **Branch:** `main`
- **Data do commit alvo:** 2026-09-22
- **Projetor:** `node scripts/project-program-truth.mjs --sha=d003aede3342b9c7dfcaf435aa4d9bd96933ad18`
- **Gate de merge:** `MERGED_WITH_LOCAL_VALIDATION`
- **Gate público:** `NO_GO`

Esta projeção substitui a ancorada em `90fd4160`, 37 commits atrás na mesma
linha de história.

Os commits que contêm esta projeção ficam à frente do candidato técnico: um
arquivo dentro de um commit não pode conter o próprio SHA. O CI deve rodar de
novo no HEAD final da projeção antes do merge.

## 1. Evidência same-SHA

| Prova                                                               | Resultado                                                                                                     | SHA        |   Δ | Evidência                                                                                                                                                                                                                                                                    |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- | ---------- | --: | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Histórico: CI exact-main                                            | `failure`                                                                                                     | `7bbdf62f` | 318 | [run 33523702806](https://github.com/LuizDanielOliveira/MaWall/actions/runs/33523702806)                                                                                                                                                                                     |
| Histórico: Chromium exact-main                                      | `skipped`; nenhum shard ou artifact same-SHA                                                                  | `7bbdf62f` | 318 | jobs de build, shards e agregação foram pulados no run `33523702806`                                                                                                                                                                                                         |
| Histórico: segurança exact-main                                     | somente `Portable Semgrep SAST` comprovado                                                                    | `7bbdf62f` | 318 | [run 33523702811](https://github.com/LuizDanielOliveira/MaWall/actions/runs/33523702811)                                                                                                                                                                                     |
| Pagamento real: cartão e Pix observados na #305                     | cartão de R$ 1,00 capturado no PSP e liquidado no MaWall; Pix existentes consultados                          | `377b131f` |  75 | [PR #305](https://github.com/LuizDanielOliveira/MaWall/pull/305)                                                                                                                                                                                                             |
| Histórico: primeiro backup produtivo restaurado em PostgreSQL local | VERIFIED somente no cluster local isolado; 433 métricas coincidentes                                          | `ec5d8869` |  64 | [restore de 22/09](../releases/evidence/restore-current-local-2026-09-22.md)                                                                                                                                                                                                 |
| Histórico: estorno inicialmente sem confirmação externa             | 162 testes distintos locais aprovados; POST sandbox HTTP 500, sem estorno confirmado                          | `79f462a7` |  62 | [estorno de 22/09](../releases/evidence/mercadopago-refund-validation-2026-09-22.md)                                                                                                                                                                                         |
| Histórico 41105334: preflight oficial                               | FAIL em versioned-candidate-manifest; identidade, toolchain e worktree PASS                                   | `41105334` |  15 | [preflight de 22/09](../releases/evidence/release-freeze-preflight-2026-09-22.json)                                                                                                                                                                                          |
| Histórico 41105334: CI oficial                                      | startup_failure; nenhuma prova CI aprovada no candidato                                                       | `41105334` |  15 | [run 35728082658](https://github.com/LuizDanielOliveira/MaWall/actions/runs/35728082658)                                                                                                                                                                                     |
| Histórico 41105334: frota e schema autenticados                     | 13 serviços; banco 254/254, frota backend saudável e tenant guard enforce; painel 41105334, backend 7be9f5b2  | `41105334` |  15 | [snapshot sanitizado](../releases/evidence/release-freeze-observation-2026-09-22.json)                                                                                                                                                                                       |
| Salão 3D: contratos locais anteriores ao merge                      | 2843/2843 PASS em build local; não substitui CI oficial                                                       | `2099d983` |  16 | [PR #309](https://github.com/LuizDanielOliveira/MaWall/pull/309)                                                                                                                                                                                                             |
| Histórico 41105334: manifestos e presença de três backups           | 20, 21 e 22/09: três backups distintos, schema 251; HEAD não prova conteúdo restaurável                       | `41105334` |  15 | [inspeção dos três backups](../releases/evidence/backup-latest-three-2026-09-22.json)                                                                                                                                                                                        |
| Monitor sintético: recuperação e dois ciclos naturais               | HEALTHY em 17:50 e 18:01 UTC; checkout, acompanhamento, cancelamento e heartbeat confirmados                  | `7be9f5b2` |  21 | [monitor recuperado](../releases/evidence/synthetic-restored-2026-09-22.md)                                                                                                                                                                                                  |
| Estorno sandbox confirmado e recuperação do domínio local           | PSP 201/approved e refunded 100 centavos; intenção local SUCCEEDED/REFUNDED e uma reversão                    | `41105334` |  15 | [recuperação do estorno](../releases/evidence/refund-sandbox-recovery-2026-09-22.md)                                                                                                                                                                                         |
| Backup restaurado, upgrade 254 e leitura pela API isolada           | 439 indicadores preservados; upgrade 251→254 e seis verificações HTTP aprovadas                               | `41105334` |  15 | [restore e API](../releases/evidence/restore-schema254-and-api-read-smoke-2026-09-22.md)                                                                                                                                                                                     |
| Mapas e endereços: validação local antes do merge 311               | 50 etapas requeridas aprovadas em composição; API 7965, painel 2861 e loja 838 testes                         | `a42b191d` |   2 | [revisão de mapas](../reviews/map-address-precision-2026-09-22.md)                                                                                                                                                                                                           |
| Novo candidato: merge 311                                           | MERGED na main; merge não equivale a promoção ou a receipt GO                                                 | `d003aede` |   0 | [PR #311](https://github.com/LuizDanielOliveira/MaWall/pull/311)                                                                                                                                                                                                             |
| Novo candidato: CI oficial                                          | três runs completed/startup_failure; nenhuma aprovação CI no candidato                                        | `d003aede` |   0 | [run 35767550752](https://github.com/LuizDanielOliveira/MaWall/actions/runs/35767550752), [run 35767551524](https://github.com/LuizDanielOliveira/MaWall/actions/runs/35767551524), [run 35767542712](https://github.com/LuizDanielOliveira/MaWall/actions/runs/35767542712) |
| Candidato publicado: frota e schema autenticados                    | API, painel, cardápio e quatro workers em d003aede; 254 migrations e zero pendências                          | `d003aede` |   0 | [observação das 21:57 UTC](../releases/evidence/final-release-observation-2026-09-22T21-57-30-348Z-d003aede3342b9c7dfcaf435aa4d9bd96933ad18.json)                                                                                                                            |
| Inventário Railway atual: vínculo válido, completude parcial        | AUTHENTICATED_PARTIAL; nove findings; hash/frescor/binding/autoridade sem problemas de validação              | `d003aede` |   0 | [binding do inventário](../releases/evidence/final-inventory-binding-2026-09-22.json)                                                                                                                                                                                        |
| Watchdog: identidade publicada e ciclo natural do candidato         | seis checks de identidade healthy/OK em d003aede no ciclo natural das 22:00 UTC; leitura dentro da tolerância | `d003aede` |   0 | [watchdog publicado e observado](../releases/evidence/watchdog-release-identity-2026-09-22.md)                                                                                                                                                                               |
| Backup nativo 254 e API d003aede restaurada localmente              | 439 indicadores conferidos, zero migrations aplicadas, seis verificações HTTP aprovadas                       | `d003aede` |   0 | [backup 254 e API recuperada](../releases/evidence/backup-native254-and-api-d003aede-2026-09-22.md)                                                                                                                                                                          |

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

A âncora d003aede identifica o candidato de código; cada evidência conserva o
SHA efetivamente executado ou observado. O inventário 411 de 17:04 UTC está
arquivado em
[inventário histórico](../releases/evidence/railway-inventory-41105334-2026-09-22.json).
A publicação posterior e o inventário canônico possuem agora observações
próprias, sem substituir os registros antigos.

A homologação iFood 60/60 é evidência externa apresentada pelo titular, sem SHA
do ensaio nas imagens:
[avaliação por escopo](../releases/evidence/ifood-homologation-assessment-2026-09-22.md).
Por isso não foi transformada em linha de teste same-SHA d003aede; Orders/Events
e liberação de credenciais/merchant/runtime são dimensões separadas.

A capacidade PostgreSQL e a vazão de retenção foram medidas em leitura isolada:
[diagnóstico de capacidade](../releases/evidence/postgres-capacity-assessment-2026-09-22.md).
Volume perto de 94% e ausência de dados vencidos pedem dimensionamento; a prova
não autoriza destruir dados nem altera a política de 90 dias.

Δ é `git rev-list --count <sha>..d003aede`: zero significa prova same-SHA;
qualquer outro valor é evidência de outro SHA, ainda que de árvore equivalente,
e não substitui a prova do candidato.

## 2. Control plane indisponível e legado não promovido

Não foi encontrada fonte v4 disponível ou versionada. O pacote v3 existe apenas
fora do repositório, sem `.git`, e continua ancorado em `c1ccaabd`, 532 commits
atrás de `d003aede`. Seu `MANIFEST.sha256` valida 105 entradas, mas foram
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

O snapshot operacional legado `c1ccaabd` está 532 commits atrás de `d003aede`.
Cada linha abaixo é uma prova de outro SHA; o estado conservador é sempre
`UNPROVEN` até existir prova same-SHA registrada em `evidence`.

<!-- stale-table:start -->

| Capability                  | Prova legado | SHA        |   Δ | Estado conservador |
| --------------------------- | ------------ | ---------- | --: | ------------------ |
| `MNY-SEED-001`              | ACCEPTED     | `c1ccaabd` | 532 | UNPROVEN           |
| `PAY-DLV-SETTLE-001`        | ACCEPTED     | `c1ccaabd` | 532 | UNPROVEN           |
| `INV-DLV-CLOSE-HOOK-001`    | ACCEPTED     | `c1ccaabd` | 532 | UNPROVEN           |
| `PAY-WALLET-001`            | ACCEPTED     | `c1ccaabd` | 532 | UNPROVEN           |
| `ORD-PUBLIC-CAS-001`        | ACCEPTED     | `c1ccaabd` | 532 | UNPROVEN           |
| `INV-NEGATIVE-001`          | ACCEPTED     | `c1ccaabd` | 532 | UNPROVEN           |
| `RBAC-STREET-001`           | ACCEPTED     | `c1ccaabd` | 532 | UNPROVEN           |
| `PAY-FINANCIAL-FLOOR-001`   | ACCEPTED     | `c1ccaabd` | 532 | UNPROVEN           |
| `TEN-GUARD-001`             | CI_PROVEN    | `c1ccaabd` | 532 | UNPROVEN           |
| `OPS-ALERT-001`             | CI_PROVEN    | `c1ccaabd` | 532 | UNPROVEN           |
| `OPS-BACKUP-001`            | CI_PROVEN    | `c1ccaabd` | 532 | UNPROVEN           |
| `REL-SHA-001`               | CI_PROVEN    | `c1ccaabd` | 532 | UNPROVEN           |
| `REL-ROLLBACK-001`          | CI_PROVEN    | `c1ccaabd` | 532 | UNPROVEN           |
| `CI-COVERAGE-001`           | CI_PROVEN    | `c1ccaabd` | 532 | UNPROVEN           |
| `SEC-MAPBOX-001`            | CI_PROVEN    | `c1ccaabd` | 532 | UNPROVEN           |
| `INT-KERNEL-001`            | CI_PROVEN    | `c1ccaabd` | 532 | UNPROVEN           |
| `SEC-VAULT-001`             | CI_PROVEN    | `c1ccaabd` | 532 | UNPROVEN           |
| `QA-PROVIDER-001`           | CI_PROVEN    | `c1ccaabd` | 532 | UNPROVEN           |
| `OFF-SYNC-001`              | CI_PROVEN    | `c1ccaabd` | 532 | UNPROVEN           |
| `INT-CURSOR-001`            | CI_PROVEN    | `c1ccaabd` | 532 | UNPROVEN           |
| `INT-PROVIDER-MANIFEST-001` | CI_PROVEN    | `c1ccaabd` | 532 | UNPROVEN           |

<!-- stale-table:end -->

## 4. Decisão por efeito

**Merge:** `MERGED_WITH_LOCAL_VALIDATION`. A PR #311 foi incorporada à main em
d003aede3342b9c7dfcaf435aa4d9bd96933ad18, após autorização do titular e
validação local composta das 50 etapas requeridas. A observação autenticada de
21:57 UTC confirmou API, painel, cardápio e quatro workers no candidato, schema
254 e enforce. O inventário canônico foi renovado e vinculado ao manifesto, mas
continua AUTHENTICATED_PARTIAL. O congelamento de 41105334 e suas provas
conservam o SHA original. GitHub Actions continua indisponível por decisão do
titular. Merge autorizado, publicação e pagamento funcional não equivalem a GO
comercial.

**Lançamento público:** `NO_GO`, `promotionEligible: false`. Permanecem
obrigatórias provas atuais de:

- CI e segurança oficiais no candidato d003aede: três runs observados terminaram
  em startup_failure; GitHub Actions permanece indisponível por decisão do
  titular, sem waiver ou resultado verde fabricado;
- resolver os nove findings do inventário formal AUTHENTICATED_PARTIAL e a
  divergência do perfil beta; o snapshot atual já confirma sete aplicações em
  d003aede, schema 254 e vínculo/hash/frescor válidos, mas não prova rollback ou
  promoção;
- reconhecimento humano do alerta e observabilidade continuada: o watchdog
  publicou o roster d003aede e seis checks de identidade passaram no ciclo
  natural das 22:00 UTC, observado ainda dentro da tolerância de 20 minutos;
  recibo Discord é técnico, sem reconhecimento humano;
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
  quando começarem a vencer.

O contrato atual não define GO_CONDITIONED e não aceita waiver silencioso. Falta
de orçamento é uma restrição operacional registrada; não muda sozinha os
critérios do receipt. publicGate=NO_GO e promotionEligible=false permanecem.

Histórico de 22/09 às 16:58 UTC, candidato 41105334: banco produtivo com 254
migrations concluídas e zero pendentes, head
20260922121000_retention_personal_classes. API e quatro workers estavam
saudáveis, fingerprint sha256:140bd065a03af211 e TENANT_GUARD_MODE=enforce. Essa
observação não é uma leitura do novo candidato.

No snapshot histórico de 41105334, o painel servia 41105334 e
API/workers/cardápio serviam 7be9f5b2; o diff só em apps/web explicava os demais
artefatos. A nova observação de 21:57 UTC confirma as sete aplicações em
d003aede e o banco com 254 migrations, zero pendências, head
20260922121000_retention_personal_classes e fingerprint sha256:140bd065a03af211.
Crons e infraestrutura conservam identidades próprias conforme watchPatterns.

IFOOD_ENABLED=false, INTEGRATION_WRITES_ENABLED=false e AI_MODE=read-only foram
novamente observados às 21:57 UTC. As novas imagens do titular mostram
homologação iFood CONCLUDED em 22/09, 60/60 para seis cenários de
pedidos/eventos por polling. A aprovação apresentada é reconhecida; não
identifica o SHA ensaiado nem comprova outros módulos, credenciais/merchant de
produção ou ativação no MaWall. A parede INT_01_NOT_CERTIFIED ainda existe no
código. Nenhuma flag foi alterada nesta reancoragem.

O manifesto beta define PUBLIC_DELIVERY/PUBLIC_ADDRESS_MAP/COURIER_LINK=false,
enquanto a API observada às 21:57 UTC estava true nesses três campos. Nenhuma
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

Inventário canônico renovado para d003aede, SHA-256
d80f5ccbc88aaa12c2769b2fd0776c72c90d0bb8271959a88a72edf94802a411: manifesto,
inventário, frescor, binding e autoridade sem erro de validação;
AUTHENTICATED_PARTIAL com nove findings permanece. Sete alvos anteriores foram
observados como canRedeploy=true, sem executar rollback. NO_GO,
promotionEligible=false e waivers=[] permanecem.

Watchdog publicado às 21:58:17 UTC com tag e roster d003aede para
API/painel/cardápio. O ciclo natural das 22:00:15.536 UTC registrou seis checks
de identidade healthy/OK no SHA exato e recibo técnico Discord DELIVERED.
Leitura das 22:06–22:07 UTC ainda dentro da tolerância de 20 minutos;
api-live/api-ready conservavam timestamp anterior por persistência horária. Não
houve cron manual, escrita KV ou alerta manual; leitura humana e operação
posterior à tolerância não estão provadas por esse registro.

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
