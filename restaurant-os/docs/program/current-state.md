# Estado atual do programa — derivado

> Projeção conservadora do Git para
> `codex/conclusao-auditoria-20260921@e86a777b`, gerada por
> `scripts/project-program-truth.mjs`. Não há fonte do Control Plane v4
> disponível ou versionada; nenhum estado antigo é promovido sem prova atual no
> SHA exato.

```yaml
baseline_sha: e86a777b92f8f4787f6055214abec9bc78145957
baseline_short: e86a777b
generated_at: 2026-09-19
derived_digest: 1ea5caf847a6bebe
supersedes_sha: 86258384fbb888b5d2274b993bd075f8974e15e2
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

- **Candidato reancorado:** `e86a777b92f8f4787f6055214abec9bc78145957`
- **Branch:** `codex/conclusao-auditoria-20260921`
- **Data do commit alvo:** 2026-09-19
- **Projetor:** `node scripts/project-program-truth.mjs --sha=e86a777b92f8f4787f6055214abec9bc78145957`
- **Gate de merge:** `BLOCKED_CI_EXACT_SHA`
- **Gate público:** `NO_GO`

Esta projeção substitui a ancorada em `86258384`. Esse commit existe, mas não é
ancestral de `e86a777b`: outra linha de história (squash ou rebase). Por isso
`86258384` não pode continuar como baseline.

Os commits que contêm esta projeção ficam à frente do candidato técnico: um
arquivo dentro de um commit não pode conter o próprio SHA. O CI deve rodar de
novo no HEAD final da projeção antes do merge.

## 1. Evidência same-SHA

| Prova                | Resultado                                    | SHA        |   Δ | Evidência                                                                                |
| -------------------- | -------------------------------------------- | ---------- | --: | ---------------------------------------------------------------------------------------- |
| CI exact-main        | `failure`                                    | `7bbdf62f` | 232 | [run 33523702806](https://github.com/LuizDanielOliveira/MaWall/actions/runs/33523702806) |
| Chromium exact-main  | `skipped`; nenhum shard ou artifact same-SHA | `7bbdf62f` | 232 | jobs de build, shards e agregação foram pulados no run `33523702806`                     |
| Segurança exact-main | somente `Portable Semgrep SAST` comprovado   | `7bbdf62f` | 232 | [run 33523702811](https://github.com/LuizDanielOliveira/MaWall/actions/runs/33523702811) |

No run de segurança, CodeQL, SBOM, ZAP e as demais lanes separadas ficaram
`skipped`; o `success` do workflow não as transforma em provas.

Δ é `git rev-list --count <sha>..e86a777b`: zero significa prova same-SHA;
qualquer outro valor é evidência de outro SHA, ainda que de árvore equivalente,
e não substitui a prova do candidato.

## 2. Control plane indisponível e legado não promovido

Não foi encontrada fonte v4 disponível ou versionada. O pacote v3 existe apenas
fora do repositório, sem `.git`, e continua ancorado em `c1ccaabd`, 446 commits
atrás de `e86a777b`. Seu `MANIFEST.sha256` valida 105 entradas, mas foram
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

O snapshot operacional legado `c1ccaabd` está 446 commits atrás de `e86a777b`.
Cada linha abaixo é uma prova de outro SHA; o estado conservador é sempre
`UNPROVEN` até existir prova same-SHA registrada em `evidence`.

<!-- stale-table:start -->

| Capability                  | Prova legado | SHA        |   Δ | Estado conservador |
| --------------------------- | ------------ | ---------- | --: | ------------------ |
| `MNY-SEED-001`              | ACCEPTED     | `c1ccaabd` | 446 | UNPROVEN           |
| `PAY-DLV-SETTLE-001`        | ACCEPTED     | `c1ccaabd` | 446 | UNPROVEN           |
| `INV-DLV-CLOSE-HOOK-001`    | ACCEPTED     | `c1ccaabd` | 446 | UNPROVEN           |
| `PAY-WALLET-001`            | ACCEPTED     | `c1ccaabd` | 446 | UNPROVEN           |
| `ORD-PUBLIC-CAS-001`        | ACCEPTED     | `c1ccaabd` | 446 | UNPROVEN           |
| `INV-NEGATIVE-001`          | ACCEPTED     | `c1ccaabd` | 446 | UNPROVEN           |
| `RBAC-STREET-001`           | ACCEPTED     | `c1ccaabd` | 446 | UNPROVEN           |
| `PAY-FINANCIAL-FLOOR-001`   | ACCEPTED     | `c1ccaabd` | 446 | UNPROVEN           |
| `TEN-GUARD-001`             | CI_PROVEN    | `c1ccaabd` | 446 | UNPROVEN           |
| `OPS-ALERT-001`             | CI_PROVEN    | `c1ccaabd` | 446 | UNPROVEN           |
| `OPS-BACKUP-001`            | CI_PROVEN    | `c1ccaabd` | 446 | UNPROVEN           |
| `REL-SHA-001`               | CI_PROVEN    | `c1ccaabd` | 446 | UNPROVEN           |
| `REL-ROLLBACK-001`          | CI_PROVEN    | `c1ccaabd` | 446 | UNPROVEN           |
| `CI-COVERAGE-001`           | CI_PROVEN    | `c1ccaabd` | 446 | UNPROVEN           |
| `SEC-MAPBOX-001`            | CI_PROVEN    | `c1ccaabd` | 446 | UNPROVEN           |
| `INT-KERNEL-001`            | CI_PROVEN    | `c1ccaabd` | 446 | UNPROVEN           |
| `SEC-VAULT-001`             | CI_PROVEN    | `c1ccaabd` | 446 | UNPROVEN           |
| `QA-PROVIDER-001`           | CI_PROVEN    | `c1ccaabd` | 446 | UNPROVEN           |
| `OFF-SYNC-001`              | CI_PROVEN    | `c1ccaabd` | 446 | UNPROVEN           |
| `INT-CURSOR-001`            | CI_PROVEN    | `c1ccaabd` | 446 | UNPROVEN           |
| `INT-PROVIDER-MANIFEST-001` | CI_PROVEN    | `c1ccaabd` | 446 | UNPROVEN           |

<!-- stale-table:end -->

## 4. Decisão por efeito

**Merge:** `BLOCKED_CI_EXACT_SHA`. Em 21/09, Actions está enabled e os workflows
estão active, mas o run da main `35609745643` terminou em startup_failure, sem
jobs. Provas locais da revisão estão em docs/audits/execucao-2026-09-21.md; não
substituem automaticamente os checks exigidos pelo ruleset nem o receipt JIT.

**Lançamento público:** `NO_GO`, `promotionEligible: false`. Permanecem
obrigatórias provas atuais de:

- publicação do candidato: cada serviço no SHA esperado pelo
  roster/watchPatterns, schema e fingerprint coerentes;
- migrations, três backups, restore no schema atual, rollback e RTO;
- watchdog com destino humano e `TENANT_GUARD_MODE=enforce`;
- reconcile, refund e DLQ em ambiente real;
- Pix/KYC, cartão/3DS/PCI, Sinapse e iFood real;
- CodeQL ou controle equivalente e ZAP contra o deploy candidato.

Pix e cartão permanecem obrigatórios e ativos no manifesto. O `NO_GO` exige
fechar suas provas reais; não autoriza desligá-los para facilitar promoção.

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
