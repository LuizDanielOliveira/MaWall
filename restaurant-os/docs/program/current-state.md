# Estado atual do programa — derivado

> Projeção conservadora do Git para
> `codex/conclusao-auditoria-20260921@90fd4160`, gerada por
> `scripts/project-program-truth.mjs`. Não há fonte do Control Plane v4
> disponível ou versionada; nenhum estado antigo é promovido sem prova atual no
> SHA exato.

```yaml
baseline_sha: 90fd4160aa7d4f787ab31bd5788afafaa380c3dd
baseline_short: 90fd4160
generated_at: 2026-09-22
derived_digest: 9b0c1307199af3e2
supersedes_sha: e86a777b92f8f4787f6055214abec9bc78145957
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

- **Candidato reancorado:** `90fd4160aa7d4f787ab31bd5788afafaa380c3dd`
- **Branch:** `codex/conclusao-auditoria-20260921`
- **Data do commit alvo:** 2026-09-22
- **Projetor:** `node scripts/project-program-truth.mjs --sha=90fd4160aa7d4f787ab31bd5788afafaa380c3dd`
- **Gate de merge:** `AUTHORIZED_LOCAL_VALIDATION_REQUIRED`
- **Gate público:** `NO_GO`

Esta projeção substitui a ancorada em `e86a777b`, 49 commits atrás na mesma
linha de história.

Os commits que contêm esta projeção ficam à frente do candidato técnico: um
arquivo dentro de um commit não pode conter o próprio SHA. O CI deve rodar de
novo no HEAD final da projeção antes do merge.

## 1. Evidência same-SHA

| Prova                                           | Resultado                                                                            | SHA        |   Δ | Evidência                                                                                |
| ----------------------------------------------- | ------------------------------------------------------------------------------------ | ---------- | --: | ---------------------------------------------------------------------------------------- |
| Histórico: CI exact-main                        | `failure`                                                                            | `7bbdf62f` | 281 | [run 33523702806](https://github.com/LuizDanielOliveira/MaWall/actions/runs/33523702806) |
| Histórico: Chromium exact-main                  | `skipped`; nenhum shard ou artifact same-SHA                                         | `7bbdf62f` | 281 | jobs de build, shards e agregação foram pulados no run `33523702806`                     |
| Histórico: segurança exact-main                 | somente `Portable Semgrep SAST` comprovado                                           | `7bbdf62f` | 281 | [run 33523702811](https://github.com/LuizDanielOliveira/MaWall/actions/runs/33523702811) |
| Pagamento real: cartão e Pix observados na #305 | cartão de R$ 1,00 capturado no PSP e liquidado no MaWall; Pix existentes consultados | `377b131f` |  38 | [PR #305](https://github.com/LuizDanielOliveira/MaWall/pull/305)                         |
| Backup produtivo restaurado em PostgreSQL local | VERIFIED somente no cluster local isolado; 433 métricas coincidentes                 | `ec5d8869` |  27 | [restore de 22/09](../releases/evidence/restore-current-local-2026-09-22.md)             |
| Estorno: proteção local e limite externo        | 162 testes distintos locais aprovados; POST sandbox HTTP 500, sem estorno confirmado | `79f462a7` |  25 | [estorno de 22/09](../releases/evidence/mercadopago-refund-validation-2026-09-22.md)     |

As três primeiras linhas preservam o histórico dos runs antigos; não descrevem o
resultado de CI da integração de 22/09.

No run de segurança histórico, CodeQL, SBOM, ZAP e as demais lanes separadas
ficaram `skipped`; o `success` do workflow não as transforma em provas.

A autorização atual e os resultados locais da integração estão em
[integração de 22/09](../audits/integracao-2026-09-22.md). Nenhum deles é
apresentado como GitHub Actions verde ou prova operacional same-SHA de todo o
sistema.

Δ é `git rev-list --count <sha>..90fd4160`: zero significa prova same-SHA;
qualquer outro valor é evidência de outro SHA, ainda que de árvore equivalente,
e não substitui a prova do candidato.

## 2. Control plane indisponível e legado não promovido

Não foi encontrada fonte v4 disponível ou versionada. O pacote v3 existe apenas
fora do repositório, sem `.git`, e continua ancorado em `c1ccaabd`, 495 commits
atrás de `90fd4160`. Seu `MANIFEST.sha256` valida 105 entradas, mas foram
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

O snapshot operacional legado `c1ccaabd` está 495 commits atrás de `90fd4160`.
Cada linha abaixo é uma prova de outro SHA; o estado conservador é sempre
`UNPROVEN` até existir prova same-SHA registrada em `evidence`.

<!-- stale-table:start -->

| Capability                  | Prova legado | SHA        |   Δ | Estado conservador |
| --------------------------- | ------------ | ---------- | --: | ------------------ |
| `MNY-SEED-001`              | ACCEPTED     | `c1ccaabd` | 495 | UNPROVEN           |
| `PAY-DLV-SETTLE-001`        | ACCEPTED     | `c1ccaabd` | 495 | UNPROVEN           |
| `INV-DLV-CLOSE-HOOK-001`    | ACCEPTED     | `c1ccaabd` | 495 | UNPROVEN           |
| `PAY-WALLET-001`            | ACCEPTED     | `c1ccaabd` | 495 | UNPROVEN           |
| `ORD-PUBLIC-CAS-001`        | ACCEPTED     | `c1ccaabd` | 495 | UNPROVEN           |
| `INV-NEGATIVE-001`          | ACCEPTED     | `c1ccaabd` | 495 | UNPROVEN           |
| `RBAC-STREET-001`           | ACCEPTED     | `c1ccaabd` | 495 | UNPROVEN           |
| `PAY-FINANCIAL-FLOOR-001`   | ACCEPTED     | `c1ccaabd` | 495 | UNPROVEN           |
| `TEN-GUARD-001`             | CI_PROVEN    | `c1ccaabd` | 495 | UNPROVEN           |
| `OPS-ALERT-001`             | CI_PROVEN    | `c1ccaabd` | 495 | UNPROVEN           |
| `OPS-BACKUP-001`            | CI_PROVEN    | `c1ccaabd` | 495 | UNPROVEN           |
| `REL-SHA-001`               | CI_PROVEN    | `c1ccaabd` | 495 | UNPROVEN           |
| `REL-ROLLBACK-001`          | CI_PROVEN    | `c1ccaabd` | 495 | UNPROVEN           |
| `CI-COVERAGE-001`           | CI_PROVEN    | `c1ccaabd` | 495 | UNPROVEN           |
| `SEC-MAPBOX-001`            | CI_PROVEN    | `c1ccaabd` | 495 | UNPROVEN           |
| `INT-KERNEL-001`            | CI_PROVEN    | `c1ccaabd` | 495 | UNPROVEN           |
| `SEC-VAULT-001`             | CI_PROVEN    | `c1ccaabd` | 495 | UNPROVEN           |
| `QA-PROVIDER-001`           | CI_PROVEN    | `c1ccaabd` | 495 | UNPROVEN           |
| `OFF-SYNC-001`              | CI_PROVEN    | `c1ccaabd` | 495 | UNPROVEN           |
| `INT-CURSOR-001`            | CI_PROVEN    | `c1ccaabd` | 495 | UNPROVEN           |
| `INT-PROVIDER-MANIFEST-001` | CI_PROVEN    | `c1ccaabd` | 495 | UNPROVEN           |

<!-- stale-table:end -->

## 4. Decisão por efeito

**Merge:** `AUTHORIZED_LOCAL_VALIDATION_REQUIRED`. Em 22/09, o titular
determinou o merge de todo o trabalho. A consulta remota informou main 74339ecb
com protected=false e nenhum status check nas PRs #304, #306 e #307; isso não
equivale a CI aprovado. A candidata integra a auditoria com os pagamentos já
publicados pela #305, o checkout da #306 e as entregas da #307. O resultado e os
limites das verificações da árvore integrada estão em
docs/audits/integracao-2026-09-22.md. A autorização de merge não fecha provas
externas nem concede GO comercial geral.

**Lançamento público:** `NO_GO`, `promotionEligible: false`. Permanecem
obrigatórias provas atuais de:

- publicação do candidato: cada serviço no SHA esperado pelo
  roster/watchPatterns, schema e fingerprint coerentes;
- três backups, rollback, smoke da aplicação após restore e RTO integral do
  serviço; um backup produtivo foi restaurado e verificado somente em PostgreSQL
  local isolado;
- watchdog com destino humano e `TENANT_GUARD_MODE=enforce`;
- reconcile, refund e DLQ em ambiente real;
- escopo restante de KYC/3DS/PCI, refund, chargeback e reconciliação D+1, além
  de Sinapse e iFood real; vendas reais pontuais de Pix e cartão já foram
  verificadas na #305;
- CodeQL ou controle equivalente e ZAP contra o deploy candidato.

Pix e cartão permanecem obrigatórios e ativos no manifesto. A compra real de
cartão e os Pix consultados na #305 são provas delimitadas, não homologação de
todo o ciclo financeiro. O `NO_GO` não autoriza desligá-los para facilitar
promoção.

O restore de 22/09 conferiu migrations, sentinelas e 433 métricas financeiras do
backup selecionado. Não iniciou a aplicação restaurada nem provou failover
Railway; o estorno sandbox terminou em HTTP 500 e continua sem confirmação
externa.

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
