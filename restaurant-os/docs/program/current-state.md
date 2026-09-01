# Estado atual do programa — derivado

> Projeção do Control Plane v4. O pacote v3 foi preservado como legado não
> verificável: os bytes dos 626 eventos declarados não estavam disponíveis.

```yaml
baseline_sha: c716d86b08271df52bab24dd3081836ee3317dc5
baseline_short: c716d86b
generated_at: 2026-09-01
derived_digest: 600ebe5bfff9dd0a
control_plane_version: 4.0.0
control_plane_generation: RECONCILED_GENESIS
live_ledger_events: 4
live_evidence_records: 3
legacy_claimed_ledger_events: 626
legacy_claimed_ledger_items: 51
legacy_claimed_registry_capabilities: 119
legacy_claimed_blockers_total: 25
legacy_claimed_blockers_open: 18
```

## 0. Ancoragem e supersessão

- **PR:** [#158](https://github.com/LuizDanielOliveira/MaWall/pull/158)
- **Branch:** `claude/mawall-launch-analysis-uc50ra`
- **Candidato técnico pré-projeção:** `c716d86b08271df52bab24dd3081836ee3317dc5`
- **Gate de merge:** `PROJECTION_PENDING`
- **Gate público:** `NO_GO`

Esta projeção substitui a ancorada em `fb55cc9a`. A nova fonte registra o
candidato, os workflows same-SHA, preserva o estado antigo como
`UNVERIFIED_LEGACY_SNAPSHOT` e inicia um ledger append-only novo.

Os commits que contêm esta projeção ficam à frente do candidato técnico: um
arquivo dentro de um commit não pode conter o próprio SHA. O CI deve rodar de
novo no HEAD final da projeção antes do merge.

## 1. Evidência same-SHA

| Prova | Resultado | SHA | Evidência |
| --- | --- | --- | --- |
| CI completo | `success` | `c716d86b` | [run 33513347485](https://github.com/LuizDanielOliveira/MaWall/actions/runs/33513347485) |
| Chromium | 8/8 shards; 356/356 casos | `c716d86b` | artifact `9803551948`, digest `sha256:956a986b…863d` |
| Segurança portátil | `success` | `c716d86b` | [run 33513347484](https://github.com/LuizDanielOliveira/MaWall/actions/runs/33513347484) |

CodeQL continua indisponível sem GHAS; ZAP continua manual porque precisa
apontar para um deploy do mesmo candidato.

## 2. Legado preservado, não promovido

O v3 afirmava 626 eventos, 51 itens, 119 capabilities, 25 blockers e 56 erros
do evaluator. Sem o runtime, o v4 conserva isso apenas como histórico. A fonte
viva começa com `RECONCILED_GENESIS`, `CI_VERIFIED`,
`SECURITY_VERIFIED` e `PROGRAM_TRUTH_DERIVED`.

## 3. Provas antigas e distância real

O snapshot operacional legado `c1ccaabd` está 230 commits atrás.

<!-- stale-table:start -->

| Capability | Prova legado | SHA | Δ | Estado v4 |
| --- | --- | --- | --: | --- |
| `MNY-SEED-001` | ACCEPTED | `c1ccaabd` | 230 | UNPROVEN |
| `PAY-DLV-SETTLE-001` | ACCEPTED | `c1ccaabd` | 230 | UNPROVEN |
| `INV-DLV-CLOSE-HOOK-001` | ACCEPTED | `c1ccaabd` | 230 | UNPROVEN |
| `PAY-WALLET-001` | ACCEPTED | `c1ccaabd` | 230 | UNPROVEN |
| `ORD-PUBLIC-CAS-001` | ACCEPTED | `c1ccaabd` | 230 | UNPROVEN |
| `INV-NEGATIVE-001` | ACCEPTED | `c1ccaabd` | 230 | UNPROVEN |
| `RBAC-STREET-001` | ACCEPTED | `c1ccaabd` | 230 | UNPROVEN |
| `PAY-FINANCIAL-FLOOR-001` | ACCEPTED | `c1ccaabd` | 230 | UNPROVEN |
| `TEN-GUARD-001` | CI_PROVEN | `c1ccaabd` | 230 | UNPROVEN |
| `OPS-ALERT-001` | CI_PROVEN | `c1ccaabd` | 230 | UNPROVEN |
| `OPS-BACKUP-001` | CI_PROVEN | `c1ccaabd` | 230 | UNPROVEN |
| `REL-SHA-001` | CI_PROVEN | `c1ccaabd` | 230 | UNPROVEN |
| `REL-ROLLBACK-001` | CI_PROVEN | `c1ccaabd` | 230 | UNPROVEN |
| `CI-COVERAGE-001` | CI_PROVEN | `c1ccaabd` | 230 | UNPROVEN |
| `SEC-MAPBOX-001` | CI_PROVEN | `c1ccaabd` | 230 | UNPROVEN |
| `INT-KERNEL-001` | CI_PROVEN | `c1ccaabd` | 230 | UNPROVEN |
| `SEC-VAULT-001` | CI_PROVEN | `c1ccaabd` | 230 | UNPROVEN |
| `QA-PROVIDER-001` | CI_PROVEN | `c1ccaabd` | 230 | UNPROVEN |
| `OFF-SYNC-001` | CI_PROVEN | `c1ccaabd` | 230 | UNPROVEN |
| `INT-CURSOR-001` | CI_PROVEN | `c1ccaabd` | 230 | UNPROVEN |
| `INT-PROVIDER-MANIFEST-001` | CI_PROVEN | `c1ccaabd` | 230 | UNPROVEN |

<!-- stale-table:end -->

## 4. Decisão por efeito

**Merge:** `PROJECTION_PENDING`. Falta CI verde no HEAD que contém esta
projeção e receipt JIT específico para esse SHA.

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
