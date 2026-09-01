# Verdade do programa — ponto de entrada único

> Projeção legível do Git e do Control Plane v4. O Git decide o candidato; os
> checks provam o código; o control plane separa merge de lançamento público.

```yaml
baseline_sha: c716d86b08271df52bab24dd3081836ee3317dc5
generated_at: 2026-09-01
p0_total: 26
p0_open: 26
```

| Fonte | Estado em 01/09/2026 |
| --- | --- |
| Candidato técnico pré-projeção | `c716d86b08271df52bab24dd3081836ee3317dc5`, PR #158 |
| Control Plane v4 | gênese reconciliada; 4 eventos vivos; 3 provas same-SHA |
| Pacote v3 | legado não verificável; contagens preservadas, não promovidas |
| CI | [run 33513347485](https://github.com/LuizDanielOliveira/MaWall/actions/runs/33513347485) verde; Chromium 8/8 e 356/356 |
| Segurança | [run 33513347484](https://github.com/LuizDanielOliveira/MaWall/actions/runs/33513347484) verde |
| Merge | `PROJECTION_PENDING` até CI verde no HEAD desta projeção |
| Lançamento público | `NO_GO`; `promotionEligible: false` |

O v4 existe porque o runtime do pacote anterior não estava disponível. Ele não
fabrica os 626 eventos declarados: mantém o snapshot antigo como
`UNVERIFIED_LEGACY_SNAPSHOT` e começa uma cadeia nova a partir de fatos
verificáveis do GitHub.

Os documentos deste diretório são:

- [`current-state.md`](./current-state.md): candidato, evidências e decisões;
- [`blockers.md`](./blockers.md): 25 paredes externas preservadas;
- [`check-program-truth.mjs`](../../scripts/check-program-truth.mjs): catraca
  de âncora, frescor, autoconsistência e rederivação.

## Governança do merge

O ruleset [`main-required-gates`](https://github.com/LuizDanielOliveira/MaWall/rules/21083236)
exige `Static checks and test suites` e `Portable Semgrep SAST`, com branch
atualizada e threads resolvidas. O marcador privado no corpo do PR executa
também o CI completo, incluindo Chromium, auditoria, secret scan e SBOM.

A projeção versionada ficará alguns commits à frente de `c716d86b`. Isso é
esperado: um commit não pode conter o próprio SHA. O merge só pode ocorrer
depois de os checks repetirem no HEAD final e um receipt JIT vincular
exatamente esse SHA.

## P0

As 26 capabilities P0 continuam abertas no v4. A coluna de ledger abaixo é
histórica: `ACCEPTED` em `c1ccaabd`, hoje Δ230, não é aceitação do candidato.

<!-- p0-table:start -->

| Capability                | Estado no candidato | Gate | Execução no registry      | Último evento no ledger            | Parede declarada / próximo passo                                                    |
| ------------------------- | ------------------- | ---- | ------------------------- | ---------------------------------- | ------------------------------------------------------------------------------------ |
| `PGM-BOOT-001`            | UNPROVEN            | G-1  | READY                     | —                                  | Executar validator e reconciliar o HEAD                                             |
| `PGM-LEDGER-001`          | UNPROVEN            | G-1  | READY                     | EVIDENCE_ADDED · `e12e55cd` · Δ280 | Popular ledger no SHA observado e validar referências                               |
| `PGM-DOC-HIERARCHY-001`   | UNPROVEN            | G-1  | READY                     | EVIDENCE_ADDED · `e12e55cd` · Δ280 | Produzir crosswalk e registro de supersessão                                        |
| `PGM-EVIDENCE-001`        | UNPROVEN            | G-1  | READY                     | EVIDENCE_ADDED · `e12e55cd` · Δ280 | Validar exemplo e criar índice de evidências                                        |
| `PGM-GIT-GOV-001`         | UNPROVEN            | G-1  | BLOCKED_AUTHORITY         | EVIDENCE_ADDED · `e12e55cd` · Δ280 | `BLK-GITHUB-GOV-001` caiu; falta gate-result same-SHA neste candidato               |
| `PILOT-JOURNEY-001`       | UNPROVEN            | G2   | BLOCKED_DEPENDENCY        | —                                  | `BLK-DESIGN-PARTNERS-001` (a parede `BLK-BACKUP-001` caiu)                          |
| `PAY-FINANCIAL-FLOOR-001` | UNPROVEN            | G0   | READY                     | ACCEPTED · `c1ccaabd` · Δ230       | Reexecutar a regressão no candidato e anexar evidence same-tree                     |
| `MNY-SEED-001`            | UNPROVEN            | G0   | READY                     | ACCEPTED · `c1ccaabd` · Δ230       | Revalidar guards/cascatas no candidato                                              |
| `PAY-DLV-SETTLE-001`      | UNPROVEN            | G0   | READY                     | ACCEPTED · `c1ccaabd` · Δ230       | Revalidar concorrência e claim atômico                                              |
| `INV-DLV-CLOSE-HOOK-001`  | UNPROVEN            | G0   | READY                     | ACCEPTED · `c1ccaabd` · Δ230       | Revalidar fechamento canônico e hook                                                |
| `PAY-WALLET-001`          | UNPROVEN            | G0   | READY                     | ACCEPTED · `c1ccaabd` · Δ230       | Revalidar settle/link/reversão concorrentes                                         |
| `ORD-PUBLIC-CAS-001`      | UNPROVEN            | G0   | READY                     | ACCEPTED · `c1ccaabd` · Δ230       | Revalidar CAS antes da materialização                                               |
| `INV-NEGATIVE-001`        | UNPROVEN            | G0   | READY                     | ACCEPTED · `c1ccaabd` · Δ230       | Revalidar writers e saldo sob corrida                                               |
| `RBAC-STREET-001`         | UNPROVEN            | G0   | READY                     | ACCEPTED · `c1ccaabd` · Δ230       | Revalidar ceiling e matriz negativa                                                 |
| `TEN-GUARD-001`           | UNPROVEN            | G1   | READY                     | GATE_EVALUATED · `c1ccaabd` · Δ230 | `BLK-TENANT-ENFORCE-001` caiu; falta prova same-SHA                                 |
| `OPS-ALERT-001`           | UNPROVEN            | G1   | READY                     | GATE_EVALUATED · `c1ccaabd` · Δ230 | `BLK-ALERT-OWNER-001` caiu; falta prova same-SHA                                    |
| `OPS-DLQ-001`             | UNPROVEN            | G1   | BLOCKED_AUTHORITY         | EVIDENCE_ADDED · `c1ccaabd` · Δ230 | `BLK-DLQ-AUTH-001` (aberto)                                                         |
| `OPS-BACKUP-001`          | UNPROVEN            | G1   | READY                     | GATE_EVALUATED · `c1ccaabd` · Δ230 | `BLK-BACKUP-001` caiu; falta prova same-SHA                                         |
| `REL-SHA-001`             | UNPROVEN            | G1   | READY                     | GATE_EVALUATED · `c1ccaabd` · Δ230 | `BLK-GITHUB-GOV-001` caiu; falta prova same-SHA                                     |
| `REL-ROLLBACK-001`        | UNPROVEN            | G1   | READY                     | GATE_EVALUATED · `c1ccaabd` · Δ230 | `BLK-BACKUP-001` caiu; falta prova same-SHA                                         |
| `CI-COVERAGE-001`         | UNPROVEN            | G1   | READY                     | GATE_EVALUATED · `c1ccaabd` · Δ230 | `BLK-GITHUB-GOV-001` caiu; falta prova same-SHA                                     |
| `SEC-MAPBOX-001`          | UNPROVEN            | G1   | READY                     | GATE_EVALUATED · `c1ccaabd` · Δ230 | `BLK-MAPBOX-001` caiu; falta prova same-SHA                                         |
| `CERT-RELIABILITY-001`    | UNPROVEN            | G6   | BLOCKED_BACKUP_OWNER      | —                                  | Montar matriz W9 e executar o primeiro drill autorizado                             |
| `CERT-SECURITY-001`       | UNPROVEN            | G6   | BLOCKED_EXTERNAL_CONTRACT | —                                  | `BLK-PENTEST-001`, `BLK-PRIVACY-001`                                                |
| `CERT-QA-001`             | UNPROVEN            | G6   | BLOCKED_DEPENDENCY        | —                                  | Fechar gates anteriores e montar evidence pack                                      |
| `CERT-CUSTOMER-OPS-001`   | UNPROVEN            | G6   | BLOCKED_DEPENDENCY        | —                                  | `BLK-DESIGN-PARTNERS-001`, `BLK-PRICING-001`                                        |

<!-- p0-table:end -->

## Gates

**Gate corrente:** `G-1` (Program Truth). **Próximo:** `G0` (Money, Data and
Authority). Para o merge do PR #158, o code gate pode ficar verde sem promover
G0–G6. Para o lançamento público, permanecem obrigatórias provas atuais de:

- frota Railway same-SHA, schema e fingerprint;
- migrations, três backups, restore no schema atual, rollback e RTO;
- watchdog com destino humano e `TENANT_GUARD_MODE=enforce`;
- reconcile, refund e DLQ em ambiente real;
- Pix/KYC, cartão/3DS/PCI, Sinapse e iFood real;
- CodeQL ou controle equivalente e ZAP contra o deploy candidato.

Por isso, **merge aprovado não significa deploy aprovado**.

## Como conferir

```bash
node scripts/check-program-truth.mjs
```

O gate é determinístico por commit e reprova reancoragem sem rederivação.
