# Estado atual do programa — derivado

> Projeção conservadora do Git para `main@7bbdf62f`. Não há fonte do Control
> Plane v4 disponível ou versionada; nenhum estado antigo é promovido sem prova
> atual no SHA exato.

```yaml
baseline_sha: 7bbdf62fc47e5c38bc43394156aa43cd3db73a98
baseline_short: 7bbdf62f
generated_at: 2026-09-01
derived_digest: 6394105cd0f67f50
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

- **PR de origem:** [#159](https://github.com/LuizDanielOliveira/MaWall/pull/159)
- **Branch:** `main`
- **Candidato reancorado:** `7bbdf62fc47e5c38bc43394156aa43cd3db73a98`
- **Gate de merge:** `BLOCKED_CI_EXACT_SHA`
- **Gate público:** `NO_GO`

Esta projeção substitui a ancorada em `c716d86b`. Esse commit existe, mas não é
ancestral de `7bbdf62f`: o squash do PR #159 criou outra linha de história. Por
isso, `c716d86b` não pode continuar como baseline de `main`.

Os commits que contêm esta projeção ficam à frente do candidato técnico: um
arquivo dentro de um commit não pode conter o próprio SHA. O CI deve rodar de
novo no HEAD final da projeção antes do merge.

## 1. Evidência same-SHA

| Prova                | Resultado                                    | SHA        | Evidência                                                                                |
| -------------------- | -------------------------------------------- | ---------- | ---------------------------------------------------------------------------------------- |
| CI exact-main        | `failure`                                    | `7bbdf62f` | [run 33523702806](https://github.com/LuizDanielOliveira/MaWall/actions/runs/33523702806) |
| Chromium exact-main  | `skipped`; nenhum shard ou artifact same-SHA | `7bbdf62f` | jobs de build, shards e agregação foram pulados no run `33523702806`                     |
| Segurança exact-main | somente `Portable Semgrep SAST` comprovado   | `7bbdf62f` | [run 33523702811](https://github.com/LuizDanielOliveira/MaWall/actions/runs/33523702811) |

No run de segurança, CodeQL, SBOM, ZAP e as demais lanes separadas ficaram
`skipped`; o `success` do workflow não as transforma em provas. Evidência de
outro SHA, ainda que de árvore equivalente, não substitui esse resultado.

## 2. Control plane indisponível e legado não promovido

Não foi encontrada fonte v4 disponível ou versionada. Os números anteriores de
4 eventos vivos e 3 provas não são repetidos como fatos desta reancoragem. O
pacote v3 existe apenas fora do repositório, sem `.git`, e continua ancorado em
`c1ccaabd`. Seu `MANIFEST.sha256` valida 105 entradas, mas foram observados
1.422 arquivos; logo ele não autentica o pacote inteiro nem permite projetar o
estado atual de forma determinística.

A projeção anterior preservava como alegações legadas 626 eventos, 51 itens,
119 capabilities, 25 blockers e 18 blockers abertos. Esses números permanecem
identificados como `legacy_claimed_*`, não como prova do candidato.

## 3. Provas antigas e distância real

O snapshot operacional legado `c1ccaabd` está 214 commits atrás de
`7bbdf62f`.

<!-- stale-table:start -->

| Capability                  | Prova legado | SHA        |   Δ | Estado conservador |
| --------------------------- | ------------ | ---------- | --: | ------------------ |
| `MNY-SEED-001`              | ACCEPTED     | `c1ccaabd` | 214 | UNPROVEN           |
| `PAY-DLV-SETTLE-001`        | ACCEPTED     | `c1ccaabd` | 214 | UNPROVEN           |
| `INV-DLV-CLOSE-HOOK-001`    | ACCEPTED     | `c1ccaabd` | 214 | UNPROVEN           |
| `PAY-WALLET-001`            | ACCEPTED     | `c1ccaabd` | 214 | UNPROVEN           |
| `ORD-PUBLIC-CAS-001`        | ACCEPTED     | `c1ccaabd` | 214 | UNPROVEN           |
| `INV-NEGATIVE-001`          | ACCEPTED     | `c1ccaabd` | 214 | UNPROVEN           |
| `RBAC-STREET-001`           | ACCEPTED     | `c1ccaabd` | 214 | UNPROVEN           |
| `PAY-FINANCIAL-FLOOR-001`   | ACCEPTED     | `c1ccaabd` | 214 | UNPROVEN           |
| `TEN-GUARD-001`             | CI_PROVEN    | `c1ccaabd` | 214 | UNPROVEN           |
| `OPS-ALERT-001`             | CI_PROVEN    | `c1ccaabd` | 214 | UNPROVEN           |
| `OPS-BACKUP-001`            | CI_PROVEN    | `c1ccaabd` | 214 | UNPROVEN           |
| `REL-SHA-001`               | CI_PROVEN    | `c1ccaabd` | 214 | UNPROVEN           |
| `REL-ROLLBACK-001`          | CI_PROVEN    | `c1ccaabd` | 214 | UNPROVEN           |
| `CI-COVERAGE-001`           | CI_PROVEN    | `c1ccaabd` | 214 | UNPROVEN           |
| `SEC-MAPBOX-001`            | CI_PROVEN    | `c1ccaabd` | 214 | UNPROVEN           |
| `INT-KERNEL-001`            | CI_PROVEN    | `c1ccaabd` | 214 | UNPROVEN           |
| `SEC-VAULT-001`             | CI_PROVEN    | `c1ccaabd` | 214 | UNPROVEN           |
| `QA-PROVIDER-001`           | CI_PROVEN    | `c1ccaabd` | 214 | UNPROVEN           |
| `OFF-SYNC-001`              | CI_PROVEN    | `c1ccaabd` | 214 | UNPROVEN           |
| `INT-CURSOR-001`            | CI_PROVEN    | `c1ccaabd` | 214 | UNPROVEN           |
| `INT-PROVIDER-MANIFEST-001` | CI_PROVEN    | `c1ccaabd` | 214 | UNPROVEN           |

<!-- stale-table:end -->

## 4. Decisão por efeito

**Merge:** `BLOCKED_CI_EXACT_SHA`. O run exact-main `33523702806` falhou e
Chromium foi pulado. Falta CI integral verde no HEAD final desta projeção e
receipt JIT específico para esse SHA.

**Lançamento público:** `NO_GO`, `promotionEligible: false`. Faltam prova
Railway same-SHA/schema/fingerprint, migrations e restore atual, três backups,
rollback/RTO, watchdog humano, `TENANT_GUARD_MODE=enforce`,
reconcile/refund/DLQ real, Pix/KYC, cartão/3DS/PCI, Sinapse, iFood real e
CodeQL/controle equivalente mais ZAP no deploy candidato.

## 5. Como conferir

```bash
node scripts/check-program-truth.mjs
python3 -B validators/validate.py .
```
