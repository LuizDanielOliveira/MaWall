# Estado atual do programa — derivado

> Projeção conservadora do Git para `main@41105334`, gerada por
> `scripts/project-program-truth.mjs`. Não há fonte do Control Plane v4
> disponível ou versionada; nenhum estado antigo é promovido sem prova atual no
> SHA exato.

```yaml
baseline_sha: 41105334d072e3f3671e5a11da38c18ed55b7c49
baseline_short: 41105334
generated_at: 2026-09-22
derived_digest: 5dcdc757822bc2f5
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

- **Candidato reancorado:** `41105334d072e3f3671e5a11da38c18ed55b7c49`
- **Branch:** `main`
- **Data do commit alvo:** 2026-09-22
- **Projetor:** `node scripts/project-program-truth.mjs --sha=41105334d072e3f3671e5a11da38c18ed55b7c49`
- **Gate de merge:** `FROZEN_RELEASE_CANDIDATE`
- **Gate público:** `NO_GO`

Esta projeção substitui a ancorada em `90fd4160`, 22 commits atrás na mesma
linha de história.

Os commits que contêm esta projeção ficam à frente do candidato técnico: um
arquivo dentro de um commit não pode conter o próprio SHA. O CI deve rodar de
novo no HEAD final da projeção antes do merge.

## 1. Evidência same-SHA

| Prova                                           | Resultado                                                                                                    | SHA        |   Δ | Evidência                                                                                |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------ | ---------- | --: | ---------------------------------------------------------------------------------------- |
| Histórico: CI exact-main                        | `failure`                                                                                                    | `7bbdf62f` | 303 | [run 33523702806](https://github.com/LuizDanielOliveira/MaWall/actions/runs/33523702806) |
| Histórico: Chromium exact-main                  | `skipped`; nenhum shard ou artifact same-SHA                                                                 | `7bbdf62f` | 303 | jobs de build, shards e agregação foram pulados no run `33523702806`                     |
| Histórico: segurança exact-main                 | somente `Portable Semgrep SAST` comprovado                                                                   | `7bbdf62f` | 303 | [run 33523702811](https://github.com/LuizDanielOliveira/MaWall/actions/runs/33523702811) |
| Pagamento real: cartão e Pix observados na #305 | cartão de R$ 1,00 capturado no PSP e liquidado no MaWall; Pix existentes consultados                         | `377b131f` |  60 | [PR #305](https://github.com/LuizDanielOliveira/MaWall/pull/305)                         |
| Backup produtivo restaurado em PostgreSQL local | VERIFIED somente no cluster local isolado; 433 métricas coincidentes                                         | `ec5d8869` |  49 | [restore de 22/09](../releases/evidence/restore-current-local-2026-09-22.md)             |
| Estorno: proteção local e limite externo        | 162 testes distintos locais aprovados; POST sandbox HTTP 500, sem estorno confirmado                         | `79f462a7` |  47 | [estorno de 22/09](../releases/evidence/mercadopago-refund-validation-2026-09-22.md)     |
| Candidato congelado: preflight oficial          | FAIL em versioned-candidate-manifest; identidade, toolchain e worktree PASS                                  | `41105334` |   0 | [preflight de 22/09](../releases/evidence/release-freeze-preflight-2026-09-22.json)      |
| Candidato congelado: CI oficial                 | startup_failure; nenhuma prova CI aprovada no candidato                                                      | `41105334` |   0 | [run 35728082658](https://github.com/LuizDanielOliveira/MaWall/actions/runs/35728082658) |
| Produção: frota e schema autenticados           | 13 serviços; banco 254/254, frota backend saudável e tenant guard enforce; painel 41105334, backend 7be9f5b2 | `41105334` |   0 | [snapshot sanitizado](../releases/evidence/release-freeze-observation-2026-09-22.json)   |
| Salão 3D: contratos locais anteriores ao merge  | 2843/2843 PASS em build local; não substitui CI oficial                                                      | `2099d983` |   1 | [PR #309](https://github.com/LuizDanielOliveira/MaWall/pull/309)                         |
| Backups recentes: manifestos e presença         | 20, 21 e 22/09: três backups distintos, schema 251; HEAD não prova conteúdo restaurável                      | `41105334` |   0 | [inspeção dos três backups](../releases/evidence/backup-latest-three-2026-09-22.json)    |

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

Δ é `git rev-list --count <sha>..41105334`: zero significa prova same-SHA;
qualquer outro valor é evidência de outro SHA, ainda que de árvore equivalente,
e não substitui a prova do candidato.

## 2. Control plane indisponível e legado não promovido

Não foi encontrada fonte v4 disponível ou versionada. O pacote v3 existe apenas
fora do repositório, sem `.git`, e continua ancorado em `c1ccaabd`, 517 commits
atrás de `41105334`. Seu `MANIFEST.sha256` valida 105 entradas, mas foram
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

O snapshot operacional legado `c1ccaabd` está 517 commits atrás de `41105334`.
Cada linha abaixo é uma prova de outro SHA; o estado conservador é sempre
`UNPROVEN` até existir prova same-SHA registrada em `evidence`.

<!-- stale-table:start -->

| Capability                  | Prova legado | SHA        |   Δ | Estado conservador |
| --------------------------- | ------------ | ---------- | --: | ------------------ |
| `MNY-SEED-001`              | ACCEPTED     | `c1ccaabd` | 517 | UNPROVEN           |
| `PAY-DLV-SETTLE-001`        | ACCEPTED     | `c1ccaabd` | 517 | UNPROVEN           |
| `INV-DLV-CLOSE-HOOK-001`    | ACCEPTED     | `c1ccaabd` | 517 | UNPROVEN           |
| `PAY-WALLET-001`            | ACCEPTED     | `c1ccaabd` | 517 | UNPROVEN           |
| `ORD-PUBLIC-CAS-001`        | ACCEPTED     | `c1ccaabd` | 517 | UNPROVEN           |
| `INV-NEGATIVE-001`          | ACCEPTED     | `c1ccaabd` | 517 | UNPROVEN           |
| `RBAC-STREET-001`           | ACCEPTED     | `c1ccaabd` | 517 | UNPROVEN           |
| `PAY-FINANCIAL-FLOOR-001`   | ACCEPTED     | `c1ccaabd` | 517 | UNPROVEN           |
| `TEN-GUARD-001`             | CI_PROVEN    | `c1ccaabd` | 517 | UNPROVEN           |
| `OPS-ALERT-001`             | CI_PROVEN    | `c1ccaabd` | 517 | UNPROVEN           |
| `OPS-BACKUP-001`            | CI_PROVEN    | `c1ccaabd` | 517 | UNPROVEN           |
| `REL-SHA-001`               | CI_PROVEN    | `c1ccaabd` | 517 | UNPROVEN           |
| `REL-ROLLBACK-001`          | CI_PROVEN    | `c1ccaabd` | 517 | UNPROVEN           |
| `CI-COVERAGE-001`           | CI_PROVEN    | `c1ccaabd` | 517 | UNPROVEN           |
| `SEC-MAPBOX-001`            | CI_PROVEN    | `c1ccaabd` | 517 | UNPROVEN           |
| `INT-KERNEL-001`            | CI_PROVEN    | `c1ccaabd` | 517 | UNPROVEN           |
| `SEC-VAULT-001`             | CI_PROVEN    | `c1ccaabd` | 517 | UNPROVEN           |
| `QA-PROVIDER-001`           | CI_PROVEN    | `c1ccaabd` | 517 | UNPROVEN           |
| `OFF-SYNC-001`              | CI_PROVEN    | `c1ccaabd` | 517 | UNPROVEN           |
| `INT-CURSOR-001`            | CI_PROVEN    | `c1ccaabd` | 517 | UNPROVEN           |
| `INT-PROVIDER-MANIFEST-001` | CI_PROVEN    | `c1ccaabd` | 517 | UNPROVEN           |

<!-- stale-table:end -->

## 4. Decisão por efeito

**Merge:** `FROZEN_RELEASE_CANDIDATE`. Após os merges #308 e #309, a main
observada em 22/09 permanece em 41105334. O titular decidiu manter o GitHub
Actions sem pagamento. A documentação de preparação e o conserto do coletor
Railway ficam em branch separada; não são uma publicação nova nem prova
retroativa do candidato. Qualquer futura correção incorporada muda o SHA e exige
reavaliar as provas aplicáveis. A autorização anterior de merge não equivale a
GO comercial.

**Lançamento público:** `NO_GO`, `promotionEligible: false`. Permanecem
obrigatórias provas atuais de:

- CI e segurança oficiais no candidato: os runs observados em 41105334
  terminaram em startup_failure; GitHub Actions permanece indisponível por
  decisão do titular, sem waiver ou resultado verde fabricado;
- inventário formal atualizado e coerente com os manifests, imagens, roster por
  serviço e perfil de lançamento; snapshot autenticado confirmou 13 serviços e o
  schema produtivo, mas não prova promoção ou rollback;
- reativação do trial Synthetic Sandbox por SuperAdmin, duas execuções naturais
  completas consecutivas e recebimento humano de alerta; trial expirado desde
  20/09 e replay segue PUBLIC_STORE_UNAVAILABLE;
- recuperação completa: três backups atuais verificados, restauração/upgrade até
  schema 254, smoke da aplicação isolada, recuperação da infraestrutura,
  rollback de artefato e RTO/RPO integrais;
- cerimônia financeira completa no escopo aprovado, incluindo 3DS, recusa,
  replay, conciliação, refund confirmado, chargeback controlado e jobs/DLQ;
  captura real pontual e testes locais não cobrem todo o ciclo;
- CodeQL ou controle equivalente formalmente aceito, demais lanes de segurança,
  ZAP do candidato e receipt assinado com todas as fontes obrigatórias.

O contrato atual não define GO_CONDITIONED e não aceita waiver silencioso. Falta
de orçamento é uma restrição operacional registrada; não muda sozinha os
critérios do receipt. Não há mudança para promotionEligible=true nesta
preparação.

Em 22/09 às 16:58 UTC, o banco produtivo tinha 254 migrations concluídas e zero
pendentes, head 20260922121000_retention_personal_classes. API e quatro workers
responderam saudáveis, com fingerprint sha256:140bd065a03af211 e
TENANT_GUARD_MODE=enforce. Não é correto continuar tratando essas observações
como totalmente ausentes.

O painel serve 41105334 e API/workers/cardápio servem 7be9f5b2. O diff entre os
dois commits contém somente apps/web, explicando a permanência dos outros
artefatos. Serviços de cron e infraestrutura têm identidade própria no roster;
sucesso de deploy de cron não comprova execução de backup.

IFOOD_ENABLED=false, INTEGRATION_WRITES_ENABLED=false e AI_MODE=read-only foram
observados. A proposta comercial é manter integrações não certificadas fora do
lançamento. Isso não altera automaticamente o perfil full-capability nem remove
seu blocker formal.

O manifesto beta ainda define
PUBLIC_DELIVERY/PUBLIC_ADDRESS_MAP/COURIER_LINK=false, enquanto a API observada
está true nesses três campos. Nenhuma flag produtiva foi desligada nem o perfil
formal foi ampliado nesta preparação; a divergência precisa de escopo revisado e
prova correspondente.

Pix e cartão continuam ativos. A compra real de cartão e os Pix consultados na
#305 são provas delimitadas; estorno sandbox HTTP 500 continua sem confirmação
externa. O restore já realizado conferiu 433 métricas no schema 251, sem iniciar
a aplicação; não deve ser apagado nem promovido a prova de recuperação integral
do schema 254.

A comparação dos 254 checksums aplicados encontrou 247 coincidências LF e sete
coincidências exatas com CRLF. As sete diferenças iniciais são exclusivamente
quebras de linha, sem divergência SQL inexplicada. Isso não inspeciona drift
físico de objetos no PostgreSQL.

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
