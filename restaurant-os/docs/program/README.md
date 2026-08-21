# Verdade do programa — ponto de entrada único

> Esta é a projeção legível, dentro do repositório, do control plane externo e
> do Git. O ledger continua sendo a autoridade sobre eventos históricos; o Git
> decide qual é o candidato; o evaluator decide se alguma prova ainda é ativa.

```yaml
baseline_sha: d495e0ece81cc0ec2cb735946beb0caa1501a88f
generated_at: 2026-08-21
p0_total: 26
p0_open: 26
```

| Fonte canônica                                   | Retrato relido em 21/08/2026                                                          |
| ------------------------------------------------ | ------------------------------------------------------------------------------------- |
| Candidato técnico de produto (pré-projeção)      | `d495e0ece81cc0ec2cb735946beb0caa1501a88f` (`d495e0ec`), branch `main`                |
| Control plane externo observado nesta releitura  | baseline `e80bdbb4c06a68afdfc4489adb3f7d049d640e19`, 166 commits atrás do candidato   |
| Snapshot histórico de registry, blockers e drift | `2864e6a8d1e93f0aad27672c94d3366317cbda55`, 175 commits atrás do candidato            |
| Registry                                         | 119 capabilities                                                                      |
| Blockers                                         | 25, todos `resolution_state: OPEN`                                                    |
| Risks                                            | 12: 8 P0 e 4 P1, todos ativos (`OPEN` ou `BLOCKED`)                                   |
| Fila                                             | 47 itens                                                                              |
| Ledger                                           | 211 eventos, 19 itens; 17 terminam em `BASELINE_DRIFT`, 2 em `EVIDENCE_ADDED`         |
| Evaluator contra o candidato                     | 0 erros; 0 `trusted_accepted`; 119 `UNPROVEN`; G-1…G6 `INCONCLUSIVE`; release `NO_GO` |

O pacote completo vive, em modo somente leitura para esta projeção, em
`\\wsl.localhost\Ubuntu\home\luiz\mawall-programa-mestre-v3`. Os documentos
derivados deste diretório são:

- [`current-state.md`](./current-state.md): ancoragem, contagens, eventos e
  provas invalidadas;
- [`blockers.md`](./blockers.md): as 25 paredes externas e a ação de cada dono;
- [`../archive/README.md`](../archive/README.md): classificação dos documentos
  históricos;
- [`../../scripts/check-program-truth.mjs`](../../scripts/check-program-truth.mjs):
  catraca de âncora, frescor, autoconsistência e rederivação.

Desde o PR [#59](https://github.com/LuizDanielOliveira/MaWall/pull/59), os gates
`Static checks and test suites` e `Portable Semgrep SAST` rodam em PR e
`main`. Ambos passaram novamente no merge `e9597e2e`, e o ruleset ativo
[`main-required-gates`](https://github.com/LuizDanielOliveira/MaWall/rules/21083236)
os exige com política estrita e sem bypass. Esta é evidência nova e real, mas
ainda parcial para `BLK-GITHUB-GOV-001`: PR obrigatório, resolução de threads,
anti-delete e anti-non-fast-forward estão ativos, mas ainda faltam teste negativo e gate-result
same-SHA no ledger externo. Em 21/08 o dono decidiu formalmente que não haverá
segunda identidade revisora nem aprovação independente: a ausência vira risco
aceito declarado, sem fechar `BLK-GITHUB-GOV-001` por narrativa.

A auditoria de 20/08 foi escrita antes desta ativação e recomendava não tornar
Actions obrigatórias. A autorização posterior e explícita do owner supersede
somente essa escolha operacional: os gates econômicos passam a ser controle
adicional, sem promover capability, fechar blocker por narrativa ou substituir
as provas Railway/restore/homologação exigidas por W1–W9.

## A correção do control plane, em uma frase

`gate_results` é histórico auditável; `active_gate_result` é prova vigente.
Antes da correção, o evaluator voltava a validar o último elemento histórico
mesmo depois de `BASELINE_DRIFT`. Isso podia transformar evidência vencida em
erro corrente ou, pior, permitir que uma leitura futura confundisse história
com autorização ativa. O reducer agora preserva toda a cadeia e zera somente
`active_gate_result` no drift. O resultado medido neste candidato é fail-closed:
31 avaliações históricas continuam visíveis, nenhuma está ativa e nenhuma das
119 capabilities foi promovida.

Essa correção era necessária porque auditoria e decisão operacional são eixos
diferentes. Apagar o histórico destruiria rastreabilidade; continuar usando o
histórico como prova ativa destruiria o requisito same-SHA. A separação retém o
primeiro sem fingir o segundo.

---

## (a) Qual é o SHA candidato técnico

**`d495e0ece81cc0ec2cb735946beb0caa1501a88f`** (`d495e0ec`), na branch
`main`, em 21/08/2026 — merge do contrato de volume retido (PR #67), fecho da
execução local de W1 e segundo candidato com `release:verify` integral verde.

```powershell
git rev-parse HEAD
git log -1 --format=%cs
git rev-list --count 2864e6a8d1e93f0aad27672c94d3366317cbda55..HEAD
```

O candidato está 166 commits à frente do baseline operacional `e80bdbb4` do
control plane e 175 à frente do snapshot histórico `2864e6a8` do registry e
dos blockers. O delta desde `e80bdbb4` mede 1.413 arquivos, 283.669 adições e
63.408 remoções; inclui mudanças de produto, dados, UX, observabilidade, build
e deploy. Dos vinte e sete commits posteriores ao HEAD auditado `53c99c9`, oito
criaram os gates automáticos econômicos (PR #59), dez formam a fatia W1/P1.1
(PRs #60–#63) e nove são a execução W1 de 20–21/08 (PRs #64–#67): inventário
Railway v2 autenticado, dívida da bateria paga na fonte, contrato de volume
retido por decisão do dono e os dois primeiros LOCAL_PASS integrais de
`release:verify` (`20cd8895` e este candidato). Eles não tocaram o ledger
externo nem promovem capability. O evaluator foi executado contra a árvore commitada do
candidato (`subject_tree_hash`
`sha256:7648992a137815e43d07bed0b72f698c9997c3f64352a73b36e4f438a8786388`)
e devolveu todas as 119 capabilities como `UNPROVEN`.

Alterações não commitadas não pertencem à attestation do evaluator. Qualquer
commit técnico posterior exige nova leitura same-SHA; versionar esta projeção
também não transforma a árvore anterior em prova nova de produto.

## (b) Quais P0 estão abertos

**26 de 26.** A versão anterior desta projeção chamava somente os dez achados
operacionais de W0 de “P0”. O registry atual tem 26 entradas com
`priority: P0`: cinco de programa, uma jornada cross-wave, dezesseis em W0 e
quatro de certificação W9. A tabela agora usa a taxonomia da fonte inteira.

`BASELINE_DRIFT` significa que existe avaliação histórica, mas o evento de
invalidação retirou seu `active_gate_result`. `UNPROVEN` significa que não há
avaliação ativa confiável. Ambos contam como abertos; somente o literal
`ACCEPTED` fecharia uma linha nesta projeção.

<!-- p0-table:start -->

| Capability                | Estado no candidato | Gate | Execução no registry      | Último evento                      | Parede declarada / próximo passo                                                                  |
| ------------------------- | ------------------- | ---- | ------------------------- | ---------------------------------- | ------------------------------------------------------------------------------------------------- |
| `PGM-BOOT-001`            | UNPROVEN            | G-1  | READY                     | —                                  | Validar o pacote e reconciliar o HEAD                                                             |
| `PGM-LEDGER-001`          | UNPROVEN            | G-1  | READY                     | —                                  | Popular/validar referências do ledger no candidato                                                |
| `PGM-DOC-HIERARCHY-001`   | UNPROVEN            | G-1  | READY                     | —                                  | Manter crosswalk, supersessão e projeção derivados                                                |
| `PGM-EVIDENCE-001`        | UNPROVEN            | G-1  | READY                     | —                                  | Validar schema e índice de evidências                                                             |
| `PGM-GIT-GOV-001`         | UNPROVEN            | G-1  | BLOCKED_AUTHORITY         | —                                  | Required checks ativos; faltam PR/revisão independente, anti-delete/non-FF e gate-result same-SHA |
| `PILOT-JOURNEY-001`       | UNPROVEN            | G2   | BLOCKED_DEPENDENCY        | —                                  | `BLK-BACKUP-001`, `BLK-DESIGN-PARTNERS-001`                                                       |
| `PAY-FINANCIAL-FLOOR-001` | UNPROVEN            | G0   | READY                     | EVIDENCE_ADDED · `c2a6e78d` · Δ229 | Reexecutar e anexar evidence same-tree                                                            |
| `MNY-SEED-001`            | UNPROVEN            | G0   | READY                     | BASELINE_DRIFT · `2864e6a8` · Δ175 | Revalidar guards/cascatas no candidato                                                            |
| `PAY-DLV-SETTLE-001`      | UNPROVEN            | G0   | READY                     | BASELINE_DRIFT · `2864e6a8` · Δ175 | Revalidar concorrência e claim atômico                                                            |
| `INV-DLV-CLOSE-HOOK-001`  | UNPROVEN            | G0   | BLOCKED_DEPENDENCY        | BASELINE_DRIFT · `2864e6a8` · Δ175 | Revalidar fechamento canônico e hook                                                              |
| `PAY-WALLET-001`          | UNPROVEN            | G0   | READY                     | BASELINE_DRIFT · `2864e6a8` · Δ175 | Revalidar settle/link/reversão concorrentes                                                       |
| `ORD-PUBLIC-CAS-001`      | UNPROVEN            | G0   | READY                     | BASELINE_DRIFT · `2864e6a8` · Δ175 | Revalidar CAS antes da materialização                                                             |
| `INV-NEGATIVE-001`        | UNPROVEN            | G0   | READY                     | BASELINE_DRIFT · `2864e6a8` · Δ175 | Revalidar writers e saldo sob corrida                                                             |
| `RBAC-STREET-001`         | UNPROVEN            | G0   | READY                     | BASELINE_DRIFT · `2864e6a8` · Δ175 | Revalidar ceiling e matriz negativa                                                               |
| `TEN-GUARD-001`           | UNPROVEN            | G1   | BLOCKED_AUTHORITY         | EVIDENCE_ADDED · `c2a6e78d` · Δ229 | `BLK-TENANT-ENFORCE-001`                                                                          |
| `OPS-ALERT-001`           | UNPROVEN            | G1   | BLOCKED_DECISION          | —                                  | `BLK-ALERT-OWNER-001`                                                                             |
| `OPS-DLQ-001`             | UNPROVEN            | G1   | BLOCKED_AUTHORITY         | —                                  | `BLK-DLQ-AUTH-001`                                                                                |
| `OPS-BACKUP-001`          | UNPROVEN            | G1   | BLOCKED_BACKUP_OWNER      | —                                  | `BLK-BACKUP-001`                                                                                  |
| `REL-SHA-001`             | UNPROVEN            | G1   | BLOCKED_DEPENDENCY        | —                                  | `BLK-GITHUB-GOV-001`                                                                              |
| `REL-ROLLBACK-001`        | UNPROVEN            | G1   | BLOCKED_DEPENDENCY        | —                                  | `BLK-BACKUP-001`                                                                                  |
| `CI-COVERAGE-001`         | UNPROVEN            | G1   | BLOCKED_AUTHORITY         | —                                  | `BLK-GITHUB-GOV-001`                                                                              |
| `SEC-MAPBOX-001`          | UNPROVEN            | G1   | BLOCKED_EXTERNAL_TOKEN    | —                                  | `BLK-MAPBOX-001`                                                                                  |
| `CERT-RELIABILITY-001`    | UNPROVEN            | G6   | BLOCKED_BACKUP_OWNER      | —                                  | `BLK-BACKUP-001`                                                                                  |
| `CERT-SECURITY-001`       | UNPROVEN            | G6   | BLOCKED_EXTERNAL_CONTRACT | —                                  | `BLK-PENTEST-001`, `BLK-PRIVACY-001`                                                              |
| `CERT-QA-001`             | UNPROVEN            | G6   | BLOCKED_DEPENDENCY        | —                                  | Fechar gates anteriores e montar evidence pack                                                    |
| `CERT-CUSTOMER-OPS-001`   | UNPROVEN            | G6   | BLOCKED_DEPENDENCY        | —                                  | `BLK-DESIGN-PARTNERS-001`, `BLK-PRICING-001`                                                      |

<!-- p0-table:end -->

Os sete P0 de dinheiro/estoque/RBAC com histórico de aceitação não foram
apagados nem reaceitos. O ledger os reabriu e aplicou `BASELINE_DRIFT`; o
evaluator conserva as avaliações antigas em `gate_results`, encontra
`active_gate_result: null` e devolve `trusted_accepted: false`.

## (c) Qual é o próximo gate e o que ele exige

**Gate corrente: `G-1` (Program Truth). Próximo: `G0` (Money, Data and
Authority).** O evaluator derivou G-1, G0, G1, G2, G3, G4, G5 e G6 como
`INCONCLUSIVE`; `GATE-SUITE-001` permanece `CLOSED` e
`PROGRAM-COMPLETE-001`, `INCOMPLETE`.

G-1 exige pacote/registry/ledger/evidence íntegros e governança de Git
observada. Required checks, PR obrigatório, resolução de threads, anti-delete
e anti-non-fast-forward agora existem, mas `PGM-GIT-GOV-001` continua preso a
`BLK-GITHUB-GOV-001` porque faltam uma segunda identidade, revisão
independente, teste negativo de enforcement e registro formal no ledger. Por
isso esta projeção não chama
G-1 de provado. G0 exige as oito capabilities de dinheiro/dado/autoridade e não admite waiver para dinheiro
duplicado, disclosure cross-tenant ou caminho destrutivo irrecuperável. Hoje as
oito estão `UNPROVEN` no evaluator.

## (d) O que depende de humano ou provider

**25 blockers, todos abertos.** O snapshot histórico da fonte de blockers está
ancorado em `2864e6a8`, não mais em `d303acce`. A projeção completa está em
[`blockers.md`](./blockers.md).
Além das paredes já conhecidas de governança, operação, providers, piloto,
privacidade e certificação, o control plane registra explicitamente:

- `BLK-OPENAI-001`: DPA, budget, allowlist de modelos e segredo no cofre;
- `BLK-AI-RETIRE-001`: retirada do Anthropic só após janela e aprovação;
- `BLK-HELP-CONTENT-001`: owners e revisão de conteúdo por domínio;
- `BLK-HELP-SCOPE-001`: scope LIVE próprio para Help/AI;
- `BLK-RELEASE-SCOPE-001`: o escopo W1 continua TEMPLATE, não LIVE.

Autorização para implementar código não equivale a aprovar retenção de dados,
DPA, custo, rollout, conteúdo, piloto ou retirada de rollback. Esses blockers
continuam abertos por desenho.

## (e) Que prova muda cada estado

| De → para                               | Prova mínima                                                   |
| --------------------------------------- | -------------------------------------------------------------- |
| `IMPLEMENTING → LOCALLY_PROVEN`         | teste determinístico reproduzível no mesmo tree                |
| `LOCALLY_PROVEN → ADVERSARIALLY_PROVEN` | refutação independente e read-only                             |
| `ADVERSARIALLY_PROVEN → CI_PROVEN`      | check obrigatório verde no SHA/tree candidato                  |
| `CI_PROVEN → PILOT_PROVEN`              | jornada real reconciliada sob scope LIVE                       |
| `PILOT_PROVEN → ACCEPTED`               | evidence same-SHA, revisão independente e obrigações do perfil |

Regras decisivas: `skipped` não é sucesso; evidence de outro SHA é `STALE`;
estado mais conservador vence; blocker só fecha com evidência confiável; evento
histórico não é avaliação ativa.

## (f) Quais documentos são históricos

A ordem de precedência é:

1. ledger append-only, para o que aconteceu;
2. Git, para candidato e mudança de árvore;
3. evaluator, para validade corrente de provas e gates;
4. esta projeção;
5. snapshots do registry/current-state;
6. runbooks, planos e auditorias datadas.

O índice em [`../archive/README.md`](../archive/README.md) mantém a classificação
dos documentos históricos. Nenhum plano datado promove capability.

---

## Como conferir

```powershell
node --version # deve imprimir v22.23.1
node .\scripts\check-program-truth.mjs

wsl -d Ubuntu -- bash -lc "cd /home/luiz/mawall-programa-mestre-v3 && \
  /home/luiz/.mawall-program-v3-venv/bin/python -B \
  validators/evaluate_gates.py \
  --root /home/luiz/mawall-programa-mestre-v3 \
  --repo-root /mnt/c/Users/Luiz/Documents/GitHub/MaWall --compact"
```

O primeiro gate manual prova âncora/frescor/autoconsistência/rederivação destes
três documentos. O segundo relê a fonte externa e atesta o candidato real.
Nenhum deles cria required check, autoriza deploy, escrita em produção ou
promoção de maturidade.
