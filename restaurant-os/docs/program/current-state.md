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

| Prova                                                               | Resultado                                                                                                    | SHA        |   Δ | Evidência                                                                                                                                                                                                                                                                    |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ | ---------- | --: | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Histórico: CI exact-main                                            | `failure`                                                                                                    | `7bbdf62f` | 318 | [run 33523702806](https://github.com/LuizDanielOliveira/MaWall/actions/runs/33523702806)                                                                                                                                                                                     |
| Histórico: Chromium exact-main                                      | `skipped`; nenhum shard ou artifact same-SHA                                                                 | `7bbdf62f` | 318 | jobs de build, shards e agregação foram pulados no run `33523702806`                                                                                                                                                                                                         |
| Histórico: segurança exact-main                                     | somente `Portable Semgrep SAST` comprovado                                                                   | `7bbdf62f` | 318 | [run 33523702811](https://github.com/LuizDanielOliveira/MaWall/actions/runs/33523702811)                                                                                                                                                                                     |
| Pagamento real: cartão e Pix observados na #305                     | cartão de R$ 1,00 capturado no PSP e liquidado no MaWall; Pix existentes consultados                         | `377b131f` |  75 | [PR #305](https://github.com/LuizDanielOliveira/MaWall/pull/305)                                                                                                                                                                                                             |
| Histórico: primeiro backup produtivo restaurado em PostgreSQL local | VERIFIED somente no cluster local isolado; 433 métricas coincidentes                                         | `ec5d8869` |  64 | [restore de 22/09](../releases/evidence/restore-current-local-2026-09-22.md)                                                                                                                                                                                                 |
| Histórico: estorno inicialmente sem confirmação externa             | 162 testes distintos locais aprovados; POST sandbox HTTP 500, sem estorno confirmado                         | `79f462a7` |  62 | [estorno de 22/09](../releases/evidence/mercadopago-refund-validation-2026-09-22.md)                                                                                                                                                                                         |
| Histórico 41105334: preflight oficial                               | FAIL em versioned-candidate-manifest; identidade, toolchain e worktree PASS                                  | `41105334` |  15 | [preflight de 22/09](../releases/evidence/release-freeze-preflight-2026-09-22.json)                                                                                                                                                                                          |
| Histórico 41105334: CI oficial                                      | startup_failure; nenhuma prova CI aprovada no candidato                                                      | `41105334` |  15 | [run 35728082658](https://github.com/LuizDanielOliveira/MaWall/actions/runs/35728082658)                                                                                                                                                                                     |
| Histórico 41105334: frota e schema autenticados                     | 13 serviços; banco 254/254, frota backend saudável e tenant guard enforce; painel 41105334, backend 7be9f5b2 | `41105334` |  15 | [snapshot sanitizado](../releases/evidence/release-freeze-observation-2026-09-22.json)                                                                                                                                                                                       |
| Salão 3D: contratos locais anteriores ao merge                      | 2843/2843 PASS em build local; não substitui CI oficial                                                      | `2099d983` |  16 | [PR #309](https://github.com/LuizDanielOliveira/MaWall/pull/309)                                                                                                                                                                                                             |
| Histórico 41105334: manifestos e presença de três backups           | 20, 21 e 22/09: três backups distintos, schema 251; HEAD não prova conteúdo restaurável                      | `41105334` |  15 | [inspeção dos três backups](../releases/evidence/backup-latest-three-2026-09-22.json)                                                                                                                                                                                        |
| Monitor sintético: recuperação e dois ciclos naturais               | HEALTHY em 17:50 e 18:01 UTC; checkout, acompanhamento, cancelamento e heartbeat confirmados                 | `7be9f5b2` |  21 | [monitor recuperado](../releases/evidence/synthetic-restored-2026-09-22.md)                                                                                                                                                                                                  |
| Estorno sandbox confirmado e recuperação do domínio local           | PSP 201/approved e refunded 100 centavos; intenção local SUCCEEDED/REFUNDED e uma reversão                   | `41105334` |  15 | [recuperação do estorno](../releases/evidence/refund-sandbox-recovery-2026-09-22.md)                                                                                                                                                                                         |
| Backup restaurado, upgrade 254 e leitura pela API isolada           | 439 indicadores preservados; upgrade 251→254 e seis verificações HTTP aprovadas                              | `41105334` |  15 | [restore e API](../releases/evidence/restore-schema254-and-api-read-smoke-2026-09-22.md)                                                                                                                                                                                     |
| Mapas e endereços: validação local antes do merge 311               | 50 etapas requeridas aprovadas em composição; API 7965, painel 2861 e loja 838 testes                        | `a42b191d` |   2 | [revisão de mapas](../reviews/map-address-precision-2026-09-22.md)                                                                                                                                                                                                           |
| Novo candidato: merge 311                                           | MERGED na main; merge não equivale a promoção ou a receipt GO                                                | `d003aede` |   0 | [PR #311](https://github.com/LuizDanielOliveira/MaWall/pull/311)                                                                                                                                                                                                             |
| Novo candidato: CI oficial                                          | três runs completed/startup_failure; nenhuma aprovação CI no candidato                                       | `d003aede` |   0 | [run 35767550752](https://github.com/LuizDanielOliveira/MaWall/actions/runs/35767550752), [run 35767551524](https://github.com/LuizDanielOliveira/MaWall/actions/runs/35767551524), [run 35767542712](https://github.com/LuizDanielOliveira/MaWall/actions/runs/35767542712) |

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

A âncora d003aede identifica o novo candidato; cada evidência acima conserva o
SHA que foi efetivamente executado ou observado. O inventário 411 de 17:04 UTC
está arquivado em
[inventário histórico](../releases/evidence/railway-inventory-41105334-2026-09-22.json).
A publicação posterior e o inventário canônico precisam de observação própria.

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
validação local composta das 50 etapas requeridas. O congelamento de 41105334
passa a ser histórico; suas provas conservam o SHA original. O novo candidato
exige observação publicada e inventário próprios, sem reutilizar o snapshot
antigo como prova atual. GitHub Actions continua indisponível por decisão do
titular. Merge autorizado e pagamento funcional não equivalem a GO comercial.

**Lançamento público:** `NO_GO`, `promotionEligible: false`. Permanecem
obrigatórias provas atuais de:

- CI e segurança oficiais no candidato d003aede: três runs observados terminaram
  em startup_failure; GitHub Actions permanece indisponível por decisão do
  titular, sem waiver ou resultado verde fabricado;
- inventário formal atualizado após a publicação de d003aede, coerente com
  manifests, imagens, roster por serviço e perfil de lançamento; o snapshot
  histórico de 411 confirmou 13 serviços e schema produtivo, mas não prova a
  publicação do novo candidato nem rollback;
- reconhecimento humano do alerta e correção das divergências de identidade do
  watchdog após convergência da frota; a conta sintética já foi reativada e duas
  execuções naturais completas passaram, com recibo técnico de entrega ao
  Discord;
- recuperação completa: verificações profundas dos três backups distintos,
  recuperação da infraestrutura e chaves produtivas, retomada de jobs, rollback
  de artefato e RTO/RPO integrais; um backup já foi restaurado e atualizado para
  schema 254 com leitura HTTP da API isolada;
- cerimônia financeira em produção no escopo aprovado, incluindo 3DS, recusa,
  replay, conciliação, estorno com dinheiro real, chargeback controlado e
  jobs/DLQ; refund sandbox e recuperação local do domínio já foram confirmados,
  sem certificar endpoint/worker/webhook produtivos;
- CodeQL ou controle equivalente formalmente aceito, demais lanes de segurança,
  ZAP do candidato e receipt assinado com todas as fontes obrigatórias;
- política de armazenamento permanente dos resultados de geocoding conciliada
  com a conta/contrato Mapbox; a correção de precisão não ativou modalidade paga
  nem declarou essa licença comprovada.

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
artefatos. A PR #311 muda API, painel e loja pública: sua publicação precisa de
nova leitura de identidade. Crons e infraestrutura conservam identidades
próprias; sucesso de deploy de cron não comprova execução de backup.

IFOOD_ENABLED=false, INTEGRATION_WRITES_ENABLED=false e AI_MODE=read-only foram
observados no snapshot histórico. A proposta comercial é manter integrações não
certificadas fora do lançamento. Isso não altera automaticamente o perfil
full-capability nem remove seu blocker formal. Nenhuma flag foi alterada nesta
reancoragem.

O manifesto beta define PUBLIC_DELIVERY/PUBLIC_ADDRESS_MAP/COURIER_LINK=false,
enquanto a API observada no snapshot histórico estava true nesses três campos.
Nenhuma flag produtiva foi desligada nem o perfil formal ampliado nesta
preparação; a divergência precisa de escopo revisado e prova correspondente.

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
