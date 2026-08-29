# Verdade do programa — ponto de entrada único

> Esta é a projeção legível, dentro do repositório, do control plane externo e
> do Git. O ledger continua sendo a autoridade sobre eventos históricos; o Git
> decide qual é o candidato; o evaluator decide se alguma prova ainda é ativa.

```yaml
baseline_sha: fb55cc9ab4adc74f527affcf575df8205302a2ba
generated_at: 2026-08-29
p0_total: 26
p0_open: 26
```

| Fonte canônica                                   | Retrato relido em 29/08/2026                                                                        |
| ------------------------------------------------ | ---------------------------------------------------------------------------------------------------- |
| Candidato técnico de produto (pré-projeção)      | `fb55cc9ab4adc74f527affcf575df8205302a2ba` (`fb55cc9a`), branch `main`                              |
| Control plane externo observado nesta releitura  | baseline `c1ccaabdf34f2f075c13184504be3d8167e9e71f`, 187 commits atrás do candidato                 |
| Snapshot histórico de registry e blockers        | `2864e6a8d1e93f0aad27672c94d3366317cbda55`, 431 commits atrás do candidato                          |
| Snapshot histórico de riscos                     | `d303acceccaf5fd116e986909709a283d9aa2390`, 486 commits atrás do candidato                          |
| Registry                                         | 119 capabilities, 26 delas `priority: P0`                                                           |
| Blockers                                         | 25: **18 `OPEN`, 7 `RESOLVED_PROVEN`**                                                              |
| Risks                                            | 12: 8 P0 e 4 P1, todos ativos (7 `OPEN`, 5 `BLOCKED`); 0 `trusted_resolved`                        |
| Fila                                             | 47 itens, ancorada em `c1ccaabd`                                                                    |
| Ledger                                           | 626 eventos, 51 itens, `ledger_valid: true`; 21 itens com `active_gate_result`, todos em `c1ccaabd` |
| Evaluator contra o candidato                     | **56 erros de validação**; 0 `trusted_accepted`; 119 `UNPROVEN`; G-1…G6 `INCONCLUSIVE`; release `NO_GO` |

> **Esta releitura corrige quatro números que a projeção de 21/08 teria feito
> mentir se fossem copiados:** o ledger foi de 211 para 626 eventos e de 19 para
> 51 itens; 17 itens que terminavam em `BASELINE_DRIFT` hoje são zero, e 21
> passaram a ter prova ativa; 7 blockers saíram de `OPEN`; e o evaluator, que
> devolvia 0 erros, hoje devolve 56 e sai com `GATE_EVALUATION_INVALID`. O
> veredito de topo não mudou — 119 `UNPROVEN`, release `NO_GO` —, mas mudou
> **por qual motivo**, e isso está medido em
> [`current-state.md`](./current-state.md) §1.

O pacote completo vive, em modo somente leitura para esta projeção, em
`\\wsl.localhost\Ubuntu\home\luiz\mawall-programa-mestre-v3`. Os documentos
derivados deste diretório são:

- [`current-state.md`](./current-state.md): ancoragem, contagens, eventos e
  provas invalidadas;
- [`blockers.md`](./blockers.md): as 25 paredes externas — 18 ainda de pé — e a
  ação de cada dono;
- [`../archive/README.md`](../archive/README.md): classificação dos documentos
  históricos;
- [`../../scripts/check-program-truth.mjs`](../../scripts/check-program-truth.mjs):
  catraca de âncora, frescor, autoconsistência e rederivação.

Desde o PR [#59](https://github.com/LuizDanielOliveira/MaWall/pull/59), os gates
`Static checks and test suites` e `Portable Semgrep SAST` rodam em PR e
`main`. Ambos passaram novamente no merge `e9597e2e`, e o ruleset ativo
[`main-required-gates`](https://github.com/LuizDanielOliveira/MaWall/rules/21083236)
os exige com política estrita e sem bypass. Em 21/08 o dono decidiu formalmente
que não haverá segunda identidade revisora nem aprovação independente, e a
ausência virou risco aceito declarado. Na releitura de 29/08 essa decisão já
está lavrada na fonte: `BLK-GITHUB-GOV-001` saiu de `OPEN` e o evaluator devolve
`trusted_cleared: true`. **Isso derruba a parede, não promove a capability**:
`PGM-GIT-GOV-001`, `CI-COVERAGE-001` e `REL-SHA-001` continuam `UNPROVEN`.

A auditoria de 20/08 foi escrita antes desta ativação e recomendava não tornar
Actions obrigatórias. A autorização posterior e explícita do owner supersede
somente essa escolha operacional: os gates econômicos passam a ser controle
adicional, sem promover capability, fechar blocker por narrativa ou substituir
as provas Railway/restore/homologação exigidas por W1–W9.

## Por que nada foi promovido, em uma frase

Porque a prova existe, mas é de outro commit.

Esta é a diferença que separa esta releitura da anterior. Em 21/08 nada estava
promovido porque **não havia prova ativa nenhuma**: 17 itens tinham sofrido
`BASELINE_DRIFT` e `active_gate_result` era `null` em todos. Hoje há prova
ativa em 21 itens e 8 chegaram a `ACCEPTED` no ledger — mas todos os 21 foram
lavrados no mesmo commit, `c1ccaabd`, que está 187 commits atrás do candidato.
O evaluator confronta cada evidência com o Git real e reprova 42 vezes com
`git_sha differs from Git HEAD` e `subject tree differs from Git HEAD tree`.

`gate_results` continua sendo histórico auditável e `active_gate_result`,
prova vigente; a separação segue valendo e agora tem 101 avaliações históricas
para preservar. O que o requisito same-SHA impede é exatamente o atalho que
ficaria tentador aqui: tratar oito `ACCEPTED` lavrados cinco dias atrás como
aceitação **deste** candidato. Auditoria e autorização são eixos diferentes.

---

## (a) Qual é o SHA candidato técnico

**`fb55cc9ab4adc74f527affcf575df8205302a2ba`** (`fb55cc9a`), na branch `main`,
em 29/08/2026 — merge do PR #151 (W2, onda 2: telas de LGPD e trial).

```powershell
git rev-parse HEAD
git log -1 --format=%cs
git rev-list --count c1ccaabdf34f2f075c13184504be3d8167e9e71f..HEAD
```

O candidato está 187 commits à frente do baseline operacional `c1ccaabd` do
control plane e 431 à frente do snapshot histórico `2864e6a8` do registry e
dos blockers. O delta desde `c1ccaabd` mede 468 arquivos, 87.809 adições e
6.213 remoções, em 68 merges — a campanha de 24 a 29/08: trilho de pagamento
Mercado Pago e a forense do cartão online, campanha da DLQ, loja pública de
delivery, repaginada das telas e a onda W2 de LGPD/trial. Nenhum desses
commits toca o ledger externo nem promove capability.

O evaluator foi executado contra a árvore commitada do candidato
(`subject_tree_hash`
`sha256:a38c0892e623f2edc5c8eee37223ac78a979b021843b54f818730b250347a70a`)
e devolveu todas as 119 capabilities como `UNPROVEN`.

Alterações não commitadas não pertencem à attestation do evaluator. Qualquer
commit técnico posterior exige nova leitura same-SHA; versionar esta projeção
também não transforma a árvore anterior em prova nova de produto.

## (b) Quais P0 estão abertos

**26 de 26.** O registry tem 26 entradas com `priority: P0`: cinco de programa,
uma jornada cross-wave, dezesseis em W0 e quatro de certificação W9.

A coluna **estado no candidato** é o `verified_maturity` do evaluator contra
`fb55cc9a`, e nas 26 linhas ela vale `UNPROVEN`. Somente o literal `ACCEPTED`
fecharia uma linha aqui — e `ACCEPTED` na coluna do ledger (que carrega o SHA
da prova) não é a mesma afirmação: oito destes P0 estão `ACCEPTED` no ledger em
`c1ccaabd` e mesmo assim aparecem abertos, porque a aceitação é de outro
commit. `Δ` é `git rev-list --count <sha_do_evento>..fb55cc9a`.

<!-- p0-table:start -->

| Capability                | Estado no candidato | Gate | Execução no registry      | Último evento no ledger            | Parede declarada / próximo passo                                                    |
| ------------------------- | ------------------- | ---- | ------------------------- | ---------------------------------- | ------------------------------------------------------------------------------------ |
| `PGM-BOOT-001`            | UNPROVEN            | G-1  | READY                     | —                                  | Executar validator e reconciliar o HEAD                                             |
| `PGM-LEDGER-001`          | UNPROVEN            | G-1  | READY                     | EVIDENCE_ADDED · `e12e55cd` · Δ237 | Popular ledger no SHA observado e validar referências                               |
| `PGM-DOC-HIERARCHY-001`   | UNPROVEN            | G-1  | READY                     | EVIDENCE_ADDED · `e12e55cd` · Δ237 | Produzir crosswalk e registro de supersessão                                        |
| `PGM-EVIDENCE-001`        | UNPROVEN            | G-1  | READY                     | EVIDENCE_ADDED · `e12e55cd` · Δ237 | Validar exemplo e criar índice de evidências                                        |
| `PGM-GIT-GOV-001`         | UNPROVEN            | G-1  | BLOCKED_AUTHORITY         | EVIDENCE_ADDED · `e12e55cd` · Δ237 | `BLK-GITHUB-GOV-001` caiu; falta gate-result same-SHA neste candidato               |
| `PILOT-JOURNEY-001`       | UNPROVEN            | G2   | BLOCKED_DEPENDENCY        | —                                  | `BLK-DESIGN-PARTNERS-001` (a parede `BLK-BACKUP-001` caiu)                          |
| `PAY-FINANCIAL-FLOOR-001` | UNPROVEN            | G0   | READY                     | ACCEPTED · `c1ccaabd` · Δ187       | Reexecutar a regressão no candidato e anexar evidence same-tree                     |
| `MNY-SEED-001`            | UNPROVEN            | G0   | READY                     | ACCEPTED · `c1ccaabd` · Δ187       | Revalidar guards/cascatas no candidato                                              |
| `PAY-DLV-SETTLE-001`      | UNPROVEN            | G0   | READY                     | ACCEPTED · `c1ccaabd` · Δ187       | Revalidar concorrência e claim atômico                                              |
| `INV-DLV-CLOSE-HOOK-001`  | UNPROVEN            | G0   | READY                     | ACCEPTED · `c1ccaabd` · Δ187       | Revalidar fechamento canônico e hook                                                |
| `PAY-WALLET-001`          | UNPROVEN            | G0   | READY                     | ACCEPTED · `c1ccaabd` · Δ187       | Revalidar settle/link/reversão concorrentes                                         |
| `ORD-PUBLIC-CAS-001`      | UNPROVEN            | G0   | READY                     | ACCEPTED · `c1ccaabd` · Δ187       | Revalidar CAS antes da materialização                                               |
| `INV-NEGATIVE-001`        | UNPROVEN            | G0   | READY                     | ACCEPTED · `c1ccaabd` · Δ187       | Revalidar writers e saldo sob corrida                                               |
| `RBAC-STREET-001`         | UNPROVEN            | G0   | READY                     | ACCEPTED · `c1ccaabd` · Δ187       | Revalidar ceiling e matriz negativa                                                 |
| `TEN-GUARD-001`           | UNPROVEN            | G1   | READY                     | GATE_EVALUATED · `c1ccaabd` · Δ187 | `BLK-TENANT-ENFORCE-001` caiu; falta prova same-SHA                                 |
| `OPS-ALERT-001`           | UNPROVEN            | G1   | READY                     | GATE_EVALUATED · `c1ccaabd` · Δ187 | `BLK-ALERT-OWNER-001` caiu; falta prova same-SHA                                    |
| `OPS-DLQ-001`             | UNPROVEN            | G1   | BLOCKED_AUTHORITY         | EVIDENCE_ADDED · `c1ccaabd` · Δ187 | `BLK-DLQ-AUTH-001` (aberto)                                                         |
| `OPS-BACKUP-001`          | UNPROVEN            | G1   | READY                     | GATE_EVALUATED · `c1ccaabd` · Δ187 | `BLK-BACKUP-001` caiu; falta prova same-SHA                                         |
| `REL-SHA-001`             | UNPROVEN            | G1   | READY                     | GATE_EVALUATED · `c1ccaabd` · Δ187 | `BLK-GITHUB-GOV-001` caiu; falta prova same-SHA                                     |
| `REL-ROLLBACK-001`        | UNPROVEN            | G1   | READY                     | GATE_EVALUATED · `c1ccaabd` · Δ187 | `BLK-BACKUP-001` caiu; falta prova same-SHA                                         |
| `CI-COVERAGE-001`         | UNPROVEN            | G1   | READY                     | GATE_EVALUATED · `c1ccaabd` · Δ187 | `BLK-GITHUB-GOV-001` caiu; falta prova same-SHA                                     |
| `SEC-MAPBOX-001`          | UNPROVEN            | G1   | READY                     | GATE_EVALUATED · `c1ccaabd` · Δ187 | `BLK-MAPBOX-001` caiu; falta prova same-SHA                                         |
| `CERT-RELIABILITY-001`    | UNPROVEN            | G6   | BLOCKED_BACKUP_OWNER      | —                                  | Montar matriz W9 e executar o primeiro drill autorizado                             |
| `CERT-SECURITY-001`       | UNPROVEN            | G6   | BLOCKED_EXTERNAL_CONTRACT | —                                  | `BLK-PENTEST-001`, `BLK-PRIVACY-001`                                                |
| `CERT-QA-001`             | UNPROVEN            | G6   | BLOCKED_DEPENDENCY        | —                                  | Fechar gates anteriores e montar evidence pack                                      |
| `CERT-CUSTOMER-OPS-001`   | UNPROVEN            | G6   | BLOCKED_DEPENDENCY        | —                                  | `BLK-DESIGN-PARTNERS-001`, `BLK-PRICING-001`                                        |

<!-- p0-table:end -->

Sete linhas mudaram de execução desde 21/08 — `TEN-GUARD-001`, `OPS-ALERT-001`,
`OPS-BACKUP-001`, `REL-SHA-001`, `REL-ROLLBACK-001`, `CI-COVERAGE-001` e
`SEC-MAPBOX-001` saíram de `BLOCKED_*` para `READY`, porque as paredes delas
caíram. Nenhuma mudou de estado no candidato. É exatamente esse o par que a
projeção precisa conseguir imprimir junto: destravou, e continua sem prova.

Os oito P0 de dinheiro/estoque/RBAC com `ACCEPTED` no ledger não foram
apagados nem reaceitos aqui. O evaluator lê a evidência deles, encontra
`git_sha` e árvore diferentes do HEAD e devolve `trusted_accepted: false`.

## (c) Qual é o próximo gate e o que ele exige

**Gate corrente: `G-1` (Program Truth). Próximo: `G0` (Money, Data and
Authority).** O evaluator derivou G-1, G0, G1, G2, G3, G4, G5 e G6 como
`INCONCLUSIVE`; `GATE-SUITE-001` permanece `CLOSED` e
`PROGRAM-COMPLETE-001`, `INCOMPLETE`.

G-1 exige pacote/registry/ledger/evidence íntegros e governança de Git
observada. A parte de governança deixou de ser a pendência: o ruleset está
ativo e `BLK-GITHUB-GOV-001` foi lavrado como `RESOLVED_PROVEN`. O que impede
G-1 hoje é a integridade do próprio pacote — o evaluator sai com
`GATE_EVALUATION_INVALID` e 56 erros de validação, e um pacote que não valida
não prova gate nenhum. G0 exige as oito capabilities de
dinheiro/dado/autoridade e não admite waiver para dinheiro duplicado,
disclosure cross-tenant ou caminho destrutivo irrecuperável. As oito estão
`ACCEPTED` no ledger em `c1ccaabd` e `UNPROVEN` no evaluator contra este
candidato.

## (d) O que depende de humano ou provider

**25 blockers: 18 abertos e 7 `RESOLVED_PROVEN`.** O snapshot histórico da
fonte de blockers está ancorado em `2864e6a8`. A projeção completa está em
[`blockers.md`](./blockers.md).

Caíram entre 21 e 25/08, com evidência anexada e `trusted_cleared: true` no
evaluator: `BLK-BACKUP-001`, `BLK-ALERT-OWNER-001`, `BLK-GITHUB-GOV-001`,
`BLK-TENANT-ENFORCE-001`, `BLK-MAPBOX-001`, `BLK-EMAIL-001` e
`BLK-RELEASE-SCOPE-001`.

Continuam de pé, entre as 18, as paredes que o control plane registra
explicitamente:

- `BLK-OPENAI-001`: DPA, budget, allowlist de modelos e segredo no cofre;
- `BLK-AI-RETIRE-001`: retirada do Anthropic só após janela e aprovação;
- `BLK-HELP-CONTENT-001`: owners e revisão de conteúdo por domínio;
- `BLK-HELP-SCOPE-001`: scope LIVE próprio para Help/AI;
- `BLK-DLQ-AUTH-001`: drenagem autorizada da DLQ produtiva.

`BLK-RELEASE-SCOPE-001` merece um asterisco e ele está escrito em
[`blockers.md`](./blockers.md): a fonte o declara resolvido, mas o evaluator
devolve `release_scope_id: null` e reprova seis capabilities por falta de
scope LIVE carregado. Resolução declarada, não observada.

Autorização para implementar código não equivale a aprovar retenção de dados,
DPA, custo, rollout, conteúdo, piloto ou retirada de rollback. As 18 restantes
continuam abertas por desenho.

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
