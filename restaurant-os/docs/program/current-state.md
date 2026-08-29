# Estado atual do programa — derivado

> Projeção derivada do Git, do registry, do ledger append-only e do evaluator.
> Este arquivo não promove estado. Se divergir das fontes, as fontes e o
> evaluator vencem.

```yaml
baseline_sha: fb55cc9ab4adc74f527affcf575df8205302a2ba
baseline_short: fb55cc9a
generated_at: 2026-08-29
derived_digest: 11bf9fbaaa3a3703
control_plane_baseline_observed_sha: c1ccaabdf34f2f075c13184504be3d8167e9e71f
historical_source_snapshot_sha: 2864e6a8d1e93f0aad27672c94d3366317cbda55
ledger_events: 626
ledger_items: 51
registry_capabilities: 119
blockers_total: 25
blockers_open: 18
risks_total: 12
queue_total: 47
evaluator_validation_errors: 56
```

## 0. Ancoragem e supersessão

- **Repositório:** `LuizDanielOliveira/MaWall`
- **Branch:** `main`
- **Candidato técnico (pré-projeção):** `fb55cc9ab4adc74f527affcf575df8205302a2ba`
- **Tree:** `sha256:a38c0892e623f2edc5c8eee37223ac78a979b021843b54f818730b250347a70a`
- **Data do candidato:** 2026-08-29
- **Decisão:** `NO_GO`
- **Gate corrente:** `G-1`; **próximo:** `G0`

Esta projeção substitui a ancorada em `d495e0ec`. Ela não faz um bump cego: o
reducer e o evaluator foram reexecutados contra o Git real em 29/08/2026, e o
evaluator atestou exatamente este candidato (`subject_sha` `fb55cc9a`).

O documento anterior tinha sido gerado em 21/08 e ficou **256 commits e oito
dias** atrás do HEAD — muito além do teto de 25 commits e 7 dias de
`scripts/check-program-truth.mjs`. Enquanto isso durou, o gate reprovava e
`release:preflight`/`release:verify` não podiam ficar verdes. Essa é a falha
segura funcionando: o mecanismo não mentiu, ele parou.

O control plane observado nesta releitura declara baseline `c1ccaabd`
(2026-08-23), 119 capabilities, 25 blockers, 12 riscos e fila de 47 itens; o
candidato técnico está 187 commits à frente dele. O snapshot histórico
`2864e6a8`, preservado pelo registry e por `blockers.yml`, está 431 commits
atrás; o de riscos, `d303acce`, está 486.

Entre `c1ccaabd` e `fb55cc9a` o Git mede 468 arquivos alterados (87.809 adições
e 6.213 remoções) em 68 merges: trilho de pagamento Mercado Pago e a forense do
cartão online, campanha da DLQ, loja pública de delivery, repaginada de telas e
a onda W2 de LGPD/trial. Nada disso é promoção: nenhum desses commits toca o
ledger externo.

Mudança de código e gate local não viram maturidade por narrativa. O registry
continua sendo o retrato auditado em `2864e6a8`; o evaluator foi executado
contra o candidato técnico commitado, não contra alterações não commitadas, e é
a autoridade para a validade desse candidato. Qualquer commit técnico posterior
exige nova leitura para produzir prova same-SHA; o commit que versionar esta
projeção não herda o hash da árvore anterior como se fosse nova prova de
produto.

## 1. Resultado medido do evaluator

Comando executado em 29/08/2026, usando Python com `-B` e o repo root real. O
evaluator atestou exatamente este candidato (`subject_sha` `fb55cc9a`, tree
`sha256:a38c0892e623…`):

```text
event_count                         626
validation_errors                    56     <-- GATE_EVALUATION_INVALID
evidence_manifest_count             180
trusted_accepted                      0
verified_maturity.UNPROVEN          119
items_with_active_gate_result        21     (todos em c1ccaabd, Δ187)
historical_gate_results             101
invalidated_by_BASELINE_DRIFT         0
active_gate_result (agregado)      null
G-1..G6                     INCONCLUSIVE
GATE-SUITE-001                     CLOSED
PROGRAM-COMPLETE-001           INCOMPLETE
release_scope_id                   null
active_blockers                      18
active_P0_P1_risks                   12
incomplete_capabilities             119
evaluator_record_sha256   sha256:b30aaa218d040e80505dc3f986e7ac6cbce27f57b170eaaee605c7ab429be63b
```

**O veredito de topo é o mesmo de 21/08 e o motivo é outro.** Continuam 119
`UNPROVEN`, 0 `trusted_accepted` e release `NO_GO`. Mas em 21/08 isso
acontecia porque não havia prova ativa nenhuma: 17 itens tinham sofrido
`BASELINE_DRIFT` e `active_gate_result` era `null` em toda parte. Hoje há prova
ativa em 21 itens, 8 chegaram a `ACCEPTED` no ledger, e mesmo assim nada é
aceito **neste** candidato. A diferença está na seção seguinte.

### 1.1 Os 56 erros de validação, por categoria

O evaluator saiu com `GATE_EVALUATION_INVALID`. As 56 mensagens se dividem em
quatro famílias, contadas na saída desta releitura:

| N   | Mensagem                                                        | O que significa                                                    |
| --: | --------------------------------------------------------------- | ------------------------------------------------------------------ |
|  21 | `git_sha differs from Git HEAD`                                 | a evidência foi lavrada em `c1ccaabd`, não neste candidato        |
|  21 | `subject tree differs from Git HEAD tree`                       | a árvore provada não é a árvore deste candidato                    |
|   8 | `ACCEPTED maturity 'CI_PROVEN' is below target 'CI_PROVEN'`     | ver a observação abaixo — a mensagem compara um valor consigo mesmo |
|   6 | `scoped capability requires a loaded LIVE release scope`        | `release_scope_id` é `null` nesta avaliação                        |

As 42 primeiras são o requisito same-SHA fazendo o seu trabalho, e são a razão
concreta pela qual as 21 capabilities com prova ativa continuam `UNPROVEN`.

As 6 últimas atingem `INT-KERNEL-001`, `SEC-VAULT-001`, `QA-PROVIDER-001`,
`OFF-SYNC-001`, `INT-CURSOR-001` e `INT-PROVIDER-MANIFEST-001`, e contradizem
`blockers.yml`, que declara `BLK-RELEASE-SCOPE-001` como `RESOLVED_PROVEN`. A
parede está registrada como derrubada e o scope LIVE não aparece carregado na
avaliação. Enquanto isso não for reconciliado no control plane, a resolução
desse blocker é **declarada, não observada**.

**Observação registrada, sem conserto aqui.** As 8 mensagens
`ACCEPTED maturity 'CI_PROVEN' is below target 'CI_PROVEN'` comparam um estado
com ele mesmo e ainda assim reprovam. Isso tem cara de comparação estrita onde
deveria ser “maior ou igual”, no evaluator. O evaluator mora no control plane
externo (`//wsl.localhost/Ubuntu/home/luiz/mawall-programa-mestre-v3`), fora
deste repositório, então esta projeção **registra** o defeito e não o corrige.
Enquanto ele existir, os oito P0 de dinheiro não conseguem sair de `UNPROVEN`
nem depois de uma reexecução same-SHA — o que faz dele um bloqueador real do
caminho para G0, e não um detalhe cosmético.

## 2. Registry por onda e por eixo

As contagens abaixo são campos de **baseline** do registry externo. Elas não são
o resultado verificado do evaluator; esse resultado é 119 `UNPROVEN`.

| Onda      |       N | Implementação declarada                                                             | Maturidade declarada                                                              | Execução declarada                    |
| --------- | ------: | ----------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- | ------------------------------------- |
| PROGRAM   |       5 | PARTIAL=3, SCAFFOLD=2                                                               | LOCALLY_PROVEN=1, UNPROVEN=4                                                       | READY=4, BLOCKED_AUTHORITY=1          |
| CROSS     |      12 | ABSENT=7, PARTIAL=5                                                                 | UNPROVEN=12                                                                        | READY=1, bloqueadas=11                |
| W0        |      16 | E2E_IMPLEMENTED=1, PARTIAL=15                                                       | CI_PROVEN=15, UNPROVEN=1                                                           | READY=15, BLOCKED_AUTHORITY=1         |
| W1        |      12 | E2E_IMPLEMENTED=1, PARTIAL=10, SCAFFOLD=1                                           | CI_PROVEN=6, LOCALLY_PROVEN=1, PRODUCTION_PROVEN=1, UNPROVEN=4                     | READY=7, bloqueadas=5                 |
| W2        |      12 | ABSENT=2, CODE_COMPLETE_DISABLED=6, PARTIAL=4                                       | SANDBOX_PROVEN=5, UNPROVEN=7                                                       | bloqueadas=12                         |
| W3        |       6 | ABSENT=6                                                                            | UNPROVEN=6                                                                         | bloqueadas=6                          |
| W4        |       7 | ABSENT=4, PARTIAL=3                                                                 | UNPROVEN=7                                                                         | bloqueadas=7                          |
| W5        |      10 | ABSENT=3, CODE_COMPLETE_DISABLED=1, PARTIAL=3, SCAFFOLD=3                           | UNPROVEN=10                                                                        | bloqueadas=10                         |
| W6        |       7 | ABSENT=4, PARTIAL=2, SCAFFOLD=1                                                     | LOCALLY_PROVEN=2, UNPROVEN=5                                                       | bloqueadas=7                          |
| W7        |       6 | ABSENT=5, SCAFFOLD=1                                                                | UNPROVEN=6                                                                         | bloqueadas=6                          |
| W8        |      21 | ABSENT=10, PARTIAL=10, SCAFFOLD=1                                                   | LOCALLY_PROVEN=1, UNPROVEN=20                                                      | bloqueadas=21                         |
| W9        |       5 | ABSENT=1, PARTIAL=4                                                                 | UNPROVEN=5                                                                         | bloqueadas=5                          |
| **Total** | **119** | **ABSENT=42, CODE_COMPLETE_DISABLED=7, E2E_IMPLEMENTED=2, PARTIAL=59, SCAFFOLD=9** | **CI_PROVEN=21, LOCALLY_PROVEN=5, PRODUCTION_PROVEN=1, SANDBOX_PROVEN=5, UNPROVEN=87** | **READY=27, bloqueadas=92**           |

O registry declarado andou desde 21/08: W0 saiu de 16 `UNPROVEN` para 15
`CI_PROVEN`, e a coluna de execução foi de 12 para 27 `READY` no total, porque
sete paredes caíram. `MAIL-001` é a única entrada com `PRODUCTION_PROVEN`
declarado. Nada disso é resultado do evaluator, que continua devolvendo as 119
como `UNPROVEN`; é o retrato que a fonte declara sobre si mesma.

## 3. Estado operacional do ledger

O reducer leu os arquivos `.jsonl` em `ledger/events/`, totalizando **626
eventos e 51 itens**, com `ledger_valid: true`. A sequência e os hashes são
válidos. Em 21/08 eram 211 eventos e 19 itens.

| Grupo                                      | Itens | Último evento                  | Estado operacional | Prova ativa            |
| ------------------------------------------ | ----: | ------------------------------ | ------------------ | ---------------------- |
| Aceitos no ledger em `c1ccaabd`            |     8 | `ACCEPTED` em `c1ccaabd`       | TERMINAL           | `c1ccaabd` (Δ187)      |
| Avaliados `CI_PROVEN` em `c1ccaabd`        |    13 | `GATE_EVALUATED` em `c1ccaabd` | ACTIVE / CI_PROVEN | `c1ccaabd` (Δ187)      |
| Com evidência anexada, sem avaliação ativa |    30 | `EVIDENCE_ADDED`               | ACTIVE / IMPLEMENTING | nenhuma             |

Os 101 `gate_results` históricos permanecem auditáveis; 21 deles estão em
`active_gate_result`, e **todos os 21 apontam para o mesmo commit**,
`c1ccaabd`. Nenhum item termina em `BASELINE_DRIFT` hoje (eram 17 em 21/08):
o ledger não invalidou nada por drift — quem invalida agora é o evaluator, ao
comparar a evidência com o HEAD.

## 4. Provas vencidas e churn desde a prova

`Δ` é `git rev-list --count <sha_da_última_avaliação>..fb55cc9a`, recomputado
nesta releitura.

**Churn: NÃO MEDIDO nesta releitura, e o motivo é estrutural.** As versões
anteriores desta tabela traziam uma coluna “churn nos `paths` declarados”. O
registry lido hoje (`capability-registry.yml`) **não tem campo `paths`** em
capability nenhuma — os campos existentes são `acceptance_summary`, `blockers`,
`dependencies`, `domain`, `execution_state`, `external_effect`, `gate`, `id`,
`implementation_state`, `maturity_state`, `next_action`, `owner_role`,
`parallel_safe`, `priority`, `task_ref`, `title` e `wave`. Sem `paths`
declarado não existe conjunto de arquivos a medir, e os números que a projeção
de 20/08 imprimiu naquela coluna não podem ser reafirmados hoje por evidência.
Eles foram removidos em vez de copiados. O Δ, que é o que decide a invalidação,
está medido e atualizado.

<!-- stale-table:start -->

| Capability                  | Prova ativa no ledger | SHA da avaliação |   Δ | Churn nos `paths` declarados | Estado no candidato                          |
| --------------------------- | --------------------- | ---------------- | --: | ---------------------------- | -------------------------------------------- |
| `MNY-SEED-001`              | ACCEPTED              | `c1ccaabd`       | 187 | não medido: registry sem `paths` | UNPROVEN; git_sha e árvore diferem do HEAD |
| `PAY-DLV-SETTLE-001`        | ACCEPTED              | `c1ccaabd`       | 187 | não medido: registry sem `paths` | UNPROVEN; git_sha e árvore diferem do HEAD |
| `INV-DLV-CLOSE-HOOK-001`    | ACCEPTED              | `c1ccaabd`       | 187 | não medido: registry sem `paths` | UNPROVEN; git_sha e árvore diferem do HEAD |
| `PAY-WALLET-001`            | ACCEPTED              | `c1ccaabd`       | 187 | não medido: registry sem `paths` | UNPROVEN; git_sha e árvore diferem do HEAD |
| `ORD-PUBLIC-CAS-001`        | ACCEPTED              | `c1ccaabd`       | 187 | não medido: registry sem `paths` | UNPROVEN; git_sha e árvore diferem do HEAD |
| `INV-NEGATIVE-001`          | ACCEPTED              | `c1ccaabd`       | 187 | não medido: registry sem `paths` | UNPROVEN; git_sha e árvore diferem do HEAD |
| `RBAC-STREET-001`           | ACCEPTED              | `c1ccaabd`       | 187 | não medido: registry sem `paths` | UNPROVEN; git_sha e árvore diferem do HEAD |
| `PAY-FINANCIAL-FLOOR-001`   | ACCEPTED              | `c1ccaabd`       | 187 | não medido: registry sem `paths` | UNPROVEN; git_sha e árvore diferem do HEAD |
| `TEN-GUARD-001`             | CI_PROVEN             | `c1ccaabd`       | 187 | não medido: registry sem `paths` | UNPROVEN; git_sha e árvore diferem do HEAD |
| `OPS-ALERT-001`             | CI_PROVEN             | `c1ccaabd`       | 187 | não medido: registry sem `paths` | UNPROVEN; git_sha e árvore diferem do HEAD |
| `OPS-BACKUP-001`            | CI_PROVEN             | `c1ccaabd`       | 187 | não medido: registry sem `paths` | UNPROVEN; git_sha e árvore diferem do HEAD |
| `REL-SHA-001`               | CI_PROVEN             | `c1ccaabd`       | 187 | não medido: registry sem `paths` | UNPROVEN; git_sha e árvore diferem do HEAD |
| `REL-ROLLBACK-001`          | CI_PROVEN             | `c1ccaabd`       | 187 | não medido: registry sem `paths` | UNPROVEN; git_sha e árvore diferem do HEAD |
| `CI-COVERAGE-001`           | CI_PROVEN             | `c1ccaabd`       | 187 | não medido: registry sem `paths` | UNPROVEN; git_sha e árvore diferem do HEAD |
| `SEC-MAPBOX-001`            | CI_PROVEN             | `c1ccaabd`       | 187 | não medido: registry sem `paths` | UNPROVEN; git_sha e árvore diferem do HEAD |
| `INT-KERNEL-001`            | CI_PROVEN             | `c1ccaabd`       | 187 | não medido: registry sem `paths` | UNPROVEN; sem scope LIVE carregado          |
| `SEC-VAULT-001`             | CI_PROVEN             | `c1ccaabd`       | 187 | não medido: registry sem `paths` | UNPROVEN; sem scope LIVE carregado          |
| `QA-PROVIDER-001`           | CI_PROVEN             | `c1ccaabd`       | 187 | não medido: registry sem `paths` | UNPROVEN; sem scope LIVE carregado          |
| `OFF-SYNC-001`              | CI_PROVEN             | `c1ccaabd`       | 187 | não medido: registry sem `paths` | UNPROVEN; sem scope LIVE carregado          |
| `INT-CURSOR-001`            | CI_PROVEN             | `c1ccaabd`       | 187 | não medido: registry sem `paths` | UNPROVEN; sem scope LIVE carregado          |
| `INT-PROVIDER-MANIFEST-001` | CI_PROVEN             | `c1ccaabd`       | 187 | não medido: registry sem `paths` | UNPROVEN; sem scope LIVE carregado          |

<!-- stale-table:end -->

Os 30 itens restantes do ledger têm apenas `EVIDENCE_ADDED` e nenhuma avaliação
a invalidar. Sete dos 51 itens não são capabilities — seis `BLK-*` e o próprio
`G-1` —, então 44 capabilities aparecem no ledger e as outras **75 nunca
entraram nele**, o que bate exatamente com as 75 entradas `NO_EVENTS` do
evaluator (23 `IMPLEMENTING`, 13 `CI_PROVEN` e 8 `ACCEPTED` completam as 119).

## 5. O que mudou desde o baseline externo sem virar promoção

| Frente                          | Evidência no candidato commitado                                                                                                                         | Estado verificável de programa                                                                       |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| Paredes externas                | 7 blockers passaram a `RESOLVED_PROVEN` entre 23 e 25/08, com evidence anexada e `trusted_cleared: true`                                                  | destravou execução (12 → 27 `READY`); nenhuma capability foi promovida                                |
| Ledger                          | 211 → 626 eventos, 19 → 51 itens, 31 → 101 `gate_results`; 21 itens ganharam prova ativa e 8 chegaram a `ACCEPTED`                                        | toda a prova ativa está em `c1ccaabd`; o evaluator a recusa por `git_sha`/árvore                       |
| Pagamentos e loja pública       | trilho Mercado Pago, forense do cartão online, campanha da DLQ e loja pública de delivery entraram no candidato                                           | as capabilities correspondentes seguem `UNPROVEN`; homologação e piloto continuam blockers            |
| Scope de release                | `BLK-RELEASE-SCOPE-001` declarado `RESOLVED_PROVEN` na fonte                                                                                              | o evaluator devolve `release_scope_id: null` e reprova 6 capabilities: resolução declarada, não observada |
| Integridade do pacote           | evaluator saiu com `GATE_EVALUATION_INVALID`, 56 erros                                                                                                    | **regressão** frente aos 0 erros de 21/08; G-1 não pode ser chamado de provado                        |

## 6. Riscos, blockers e release

- 18 blockers ativos de 25, detalhados em [`blockers.md`](./blockers.md);
- 12 riscos P0/P1 ativos: 8 P0 e 4 P1; 7 `OPEN` e 5 `BLOCKED`; nenhum com
  `trusted_resolved: true`;
- 119 capabilities incompletas segundo o evaluator;
- nenhuma release scope LIVE carregada para promoção (`release_scope_id: null`);
- release permanece `NO_GO`.

A fila de 47 itens, ancorada em `c1ccaabd`, organiza trabalho seguro, mas fila
não é maturidade. Scope TEMPLATE não é autorização. Autorização técnica para
implementar não aprova provider, segredo, DPA, retenção, conteúdo, piloto ou
produção.

## 7. Como regenerar

```powershell
# 1. Candidato real
git rev-parse HEAD
git log -1 --format=%cs

# 2. Validar/reduzir o ledger, sem bytecode
wsl -d Ubuntu -- bash -lc "cd /home/luiz/mawall-programa-mestre-v3 && \
  /home/luiz/.mawall-program-v3-venv/bin/python -B \
  validators/reduce_events.py ledger/events --compact"

# 3. Avaliar o pacote contra o Git real
wsl -d Ubuntu -- bash -lc "cd /home/luiz/mawall-programa-mestre-v3 && \
  /home/luiz/.mawall-program-v3-venv/bin/python -B \
  validators/evaluate_gates.py \
  --root /home/luiz/mawall-programa-mestre-v3 \
  --repo-root /mnt/c/Users/Luiz/Documents/GitHub/MaWall --compact"

# 4. Conferir os documentos manualmente com o runtime exato. O próprio gate
# imprime o digest esperado.
node --version # deve imprimir v22.23.1
node .\scripts\check-program-truth.mjs
```

O `derived_digest` nunca deve ser inventado. Depois de reescrever as tabelas
marcadas, rode o gate, copie apenas o valor que ele calcular e rode novamente.

Dois avisos que custaram tempo nesta releitura e evitam repeti-lo:

1. **O passo 3 escreve em stderr e sai com 0.** `GATE_EVALUATION_INVALID: 56
   validation error(s)` sai por stderr enquanto o JSON vai para stdout e o
   código de saída continua `0`. Redirecionar só stdout esconde a invalidação.
   Leia `validation_errors` no JSON, não o exit code.
2. **`/tmp` do WSL não sobrevive entre invocações de `wsl.exe`.** Se a distro
   for encerrada entre um comando e o seguinte, o JSON salvo em `/tmp` some.
   Escreva em `/home/luiz/` ou faça leitura e extração no mesmo `bash -lc`.
