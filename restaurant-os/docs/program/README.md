# Verdade do programa — ponto de entrada único

> Projeção conservadora do Git, gerada por `scripts/project-program-truth.mjs`.
> O Git decide o candidato; checks exact-SHA provam o código. O Control Plane v4
> não está disponível nem versionado nesta reancoragem.

```yaml
baseline_sha: 90fd4160aa7d4f787ab31bd5788afafaa380c3dd
generated_at: 2026-09-22
p0_total: 26
p0_open: 26
```

| Fonte                                           | Estado em 22/09/2026                                                                                                                                                                                                                   |
| ----------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Candidato reancorado                            | `90fd4160aa7d4f787ab31bd5788afafaa380c3dd`, `codex/conclusao-auditoria-20260921`                                                                                                                                                       |
| Control Plane v4                                | indisponível e não versionado; nenhuma contagem viva promovida                                                                                                                                                                         |
| Pacote v3                                       | externo, sem Git e parcial; `MANIFEST.sha256` cobre 105 de 1.422 arquivos                                                                                                                                                              |
| Histórico: CI exact-main                        | [run 33523702806](https://github.com/LuizDanielOliveira/MaWall/actions/runs/33523702806) falhou; Chromium foi `skipped` (SHA `7bbdf62f`, Δ281)                                                                                         |
| Histórico: segurança exact-main                 | [run 33523702811](https://github.com/LuizDanielOliveira/MaWall/actions/runs/33523702811): somente Portable Semgrep comprovado; demais partes não comprovadas (SHA `7bbdf62f`, Δ281)                                                    |
| Pagamento real: cartão e Pix observados na #305 | A #305 registra uma compra real de cartão com identidade, recebedor, BRL e valor correspondentes, cobrança SETTLED, conta PAID e pedido liberado. Não homologa todos os emissores, 3DS, estornos ou chargebacks. (SHA `377b131f`, Δ38) |
| Backup produtivo restaurado em PostgreSQL local | Restauração efetiva do backup selecionado, RTO do motor de 136,21 s e RPO observado de 23,74 h. Não inclui aplicação restaurada ou recuperação Railway. (SHA `ec5d8869`, Δ27)                                                          |
| Estorno: proteção local e limite externo        | O estorno externo permanece não comprovado. A intenção e a chave de idempotência devem ser preservadas; HTTP 500 não é devolução concluída. (SHA `79f462a7`, Δ25)                                                                      |
| Merge                                           | `AUTHORIZED_LOCAL_VALIDATION_REQUIRED` merge autorizado pelo titular em 22/09; resultados finais da integração registrados na PR #304, sem CI remoto comprovado                                                                        |
| Lançamento público                              | `NO_GO`; `promotionEligible: false`                                                                                                                                                                                                    |

Não existe fonte v4 local ou versionada que permita recalcular geração, eventos
ou evidências. O v3 encontrado fora do repositório continua ancorado em
`c1ccaabd`, hoje Δ495; seu manifesto verifica somente 105 entradas entre 1.422
arquivos observados. Esta projeção, portanto, conserva estados antigos como
históricos e falha fechado em `UNPROVEN`; não inventa uma nova geração do
control plane.

Os documentos deste diretório são:

- [`current-state.md`](./current-state.md): candidato, evidências e decisões;
- [`blockers.md`](./blockers.md): 30 paredes externas preservadas;
- [`program-truth.source.json`](./program-truth.source.json): os fatos mantidos
  à mão de que os três markdown derivam — edite aqui, nunca neles;
- [`project-program-truth.mjs`](../../scripts/project-program-truth.mjs):
  projetor determinístico que regenera os três markdown a partir do git e do
  source;
- [`check-program-truth.mjs`](../../scripts/check-program-truth.mjs): catraca de
  âncora, frescor, autoconsistência e rederivação.

## Governança do merge

O ruleset
[`main-required-gates (registro histórico)`](https://github.com/LuizDanielOliveira/MaWall/rules/21083236)
exige `Static checks and test suites` e `Portable Semgrep SAST`, com branch
atualizada e threads resolvidas. Os requisitos acima descrevem o registro
histórico, não proteção ativa comprovada hoje: em 22/09 a consulta da main
retornou protected=false e as PRs #304/#306/#307 não apresentavam status checks.
Nenhuma proteção foi alterada nesta integração. O titular autorizou o merge após
informar que não reativará a assinatura do Actions por agora. Ausência de checks
não foi convertida em aprovação; a validação local e as provas externas
continuam separadas.

A projeção versionada ficará alguns commits à frente de `90fd4160`. Isso é
esperado: um commit não pode conter o próprio SHA. O merge só pode ocorrer
depois de os checks repetirem no HEAD final e um receipt JIT vincular exatamente
esse SHA.

## P0

Das 26 capabilities P0, 26 continuam abertas nesta projeção conservadora. As
colunas de execução e de ledger abaixo são históricas: `ACCEPTED` em `c1ccaabd`,
hoje Δ495, não é aceitação do candidato.

<!-- p0-table:start -->

| Capability                | Estado no candidato | Gate | Execução histórica        | Último evento no ledger            | Parede declarada / próximo passo                                      |
| ------------------------- | ------------------- | ---- | ------------------------- | ---------------------------------- | --------------------------------------------------------------------- |
| `PGM-BOOT-001`            | UNPROVEN            | G-1  | READY                     | —                                  | Executar validator e reconciliar o HEAD                               |
| `PGM-LEDGER-001`          | UNPROVEN            | G-1  | READY                     | EVIDENCE_ADDED · `e12e55cd` · Δ545 | Popular ledger no SHA observado e validar referências                 |
| `PGM-DOC-HIERARCHY-001`   | UNPROVEN            | G-1  | READY                     | EVIDENCE_ADDED · `e12e55cd` · Δ545 | Produzir crosswalk e registro de supersessão                          |
| `PGM-EVIDENCE-001`        | UNPROVEN            | G-1  | READY                     | EVIDENCE_ADDED · `e12e55cd` · Δ545 | Validar exemplo e criar índice de evidências                          |
| `PGM-GIT-GOV-001`         | UNPROVEN            | G-1  | BLOCKED_AUTHORITY         | EVIDENCE_ADDED · `e12e55cd` · Δ545 | `BLK-GITHUB-GOV-001` caiu; falta gate-result same-SHA neste candidato |
| `PILOT-JOURNEY-001`       | UNPROVEN            | G2   | BLOCKED_DEPENDENCY        | —                                  | `BLK-DESIGN-PARTNERS-001` (a parede `BLK-BACKUP-001` caiu)            |
| `PAY-FINANCIAL-FLOOR-001` | UNPROVEN            | G0   | READY                     | ACCEPTED · `c1ccaabd` · Δ495       | Reexecutar a regressão no candidato e anexar evidence same-tree       |
| `MNY-SEED-001`            | UNPROVEN            | G0   | READY                     | ACCEPTED · `c1ccaabd` · Δ495       | Revalidar guards/cascatas no candidato                                |
| `PAY-DLV-SETTLE-001`      | UNPROVEN            | G0   | READY                     | ACCEPTED · `c1ccaabd` · Δ495       | Revalidar concorrência e claim atômico                                |
| `INV-DLV-CLOSE-HOOK-001`  | UNPROVEN            | G0   | READY                     | ACCEPTED · `c1ccaabd` · Δ495       | Revalidar fechamento canônico e hook                                  |
| `PAY-WALLET-001`          | UNPROVEN            | G0   | READY                     | ACCEPTED · `c1ccaabd` · Δ495       | Revalidar settle/link/reversão concorrentes                           |
| `ORD-PUBLIC-CAS-001`      | UNPROVEN            | G0   | READY                     | ACCEPTED · `c1ccaabd` · Δ495       | Revalidar CAS antes da materialização                                 |
| `INV-NEGATIVE-001`        | UNPROVEN            | G0   | READY                     | ACCEPTED · `c1ccaabd` · Δ495       | Revalidar writers e saldo sob corrida                                 |
| `RBAC-STREET-001`         | UNPROVEN            | G0   | READY                     | ACCEPTED · `c1ccaabd` · Δ495       | Revalidar ceiling e matriz negativa                                   |
| `TEN-GUARD-001`           | UNPROVEN            | G1   | READY                     | GATE_EVALUATED · `c1ccaabd` · Δ495 | `BLK-TENANT-ENFORCE-001` caiu; falta prova same-SHA                   |
| `OPS-ALERT-001`           | UNPROVEN            | G1   | READY                     | GATE_EVALUATED · `c1ccaabd` · Δ495 | `BLK-ALERT-OWNER-001` caiu; falta prova same-SHA                      |
| `OPS-DLQ-001`             | UNPROVEN            | G1   | BLOCKED_AUTHORITY         | EVIDENCE_ADDED · `c1ccaabd` · Δ495 | `BLK-DLQ-AUTH-001` (aberto)                                           |
| `OPS-BACKUP-001`          | UNPROVEN            | G1   | READY                     | GATE_EVALUATED · `c1ccaabd` · Δ495 | `BLK-BACKUP-001` caiu; falta prova same-SHA                           |
| `REL-SHA-001`             | UNPROVEN            | G1   | READY                     | GATE_EVALUATED · `c1ccaabd` · Δ495 | `BLK-GITHUB-GOV-001` caiu; falta prova same-SHA                       |
| `REL-ROLLBACK-001`        | UNPROVEN            | G1   | READY                     | GATE_EVALUATED · `c1ccaabd` · Δ495 | `BLK-BACKUP-001` caiu; falta prova same-SHA                           |
| `CI-COVERAGE-001`         | UNPROVEN            | G1   | READY                     | GATE_EVALUATED · `c1ccaabd` · Δ495 | `BLK-GITHUB-GOV-001` caiu; falta prova same-SHA                       |
| `SEC-MAPBOX-001`          | UNPROVEN            | G1   | READY                     | GATE_EVALUATED · `c1ccaabd` · Δ495 | `BLK-MAPBOX-001` caiu; falta prova same-SHA                           |
| `CERT-RELIABILITY-001`    | UNPROVEN            | G6   | BLOCKED_BACKUP_OWNER      | —                                  | Montar matriz W9 e executar o primeiro drill autorizado               |
| `CERT-SECURITY-001`       | UNPROVEN            | G6   | BLOCKED_EXTERNAL_CONTRACT | —                                  | `BLK-PENTEST-001`, `BLK-PRIVACY-001`                                  |
| `CERT-QA-001`             | UNPROVEN            | G6   | BLOCKED_DEPENDENCY        | —                                  | Fechar gates anteriores e montar evidence pack                        |
| `CERT-CUSTOMER-OPS-001`   | UNPROVEN            | G6   | BLOCKED_DEPENDENCY        | —                                  | `BLK-DESIGN-PARTNERS-001`, `BLK-PRICING-001`                          |

<!-- p0-table:end -->

## Gates

**Gate corrente:** `G-1` (Program Truth). **Próximo:** `G0` (Money, Data and
Authority). Para o merge desta projeção, o code gate pode ficar verde sem
promover G0–G6. Para o lançamento público, permanecem obrigatórias provas atuais
de:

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

Por isso, **merge aprovado não significa deploy aprovado**.

## Como regenerar

A catraca `check-program-truth.mjs` reprova quando `baseline_sha` fica mais de
`MAX_DRIFT` commits atrás do HEAD ou quando `generated_at` fica mais de
`MAX_AGE_DAYS` dias antes da data do commit julgado. Antes de abrir (ou
reexecutar o CI de) um PR que vai estourar um desses tetos, rode o projetor no
HEAD da branch e commite os três markdown junto com o source:

```bash
pnpm project:program-truth                      # reancora no HEAD
node scripts/project-program-truth.mjs --sha=<40 hex>   # num commit exato
node scripts/check-program-truth.mjs            # confere a saída
```

O projetor lê só o git e `program-truth.source.json`: `generated_at` é a data do
commit alvo, cada Δ é `git rev-list --count`, e `derived_digest` é recalculado
do conteúdo. Ele não decide GO, não promove capability e não inventa evidência —
para registrar uma prova nova ou mudar uma decisão, edite o source e reprojete;
a mudança aparece no diff do source. Duas execuções sobre o mesmo SHA produzem
bytes idênticos, e `--check` reprojeta no baseline declarado e reprova qualquer
edição manual dos três markdown.

## Como conferir

```bash
node scripts/check-program-truth.mjs
```

O gate é determinístico por commit e reprova reancoragem sem rederivação.
