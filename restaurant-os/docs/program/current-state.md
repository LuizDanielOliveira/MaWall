# Estado atual do programa — derivado

> Projeção derivada do Git, do registry, do ledger append-only e do evaluator.
> Este arquivo não promove estado. Se divergir das fontes, as fontes e o
> evaluator vencem.

```yaml
baseline_sha: d495e0ece81cc0ec2cb735946beb0caa1501a88f
baseline_short: d495e0ec
generated_at: 2026-08-21
derived_digest: f3bf21497a30bd27
control_plane_baseline_observed_sha: e80bdbb4c06a68afdfc4489adb3f7d049d640e19
historical_source_snapshot_sha: 2864e6a8d1e93f0aad27672c94d3366317cbda55
ledger_events: 211
ledger_items: 19
registry_capabilities: 119
blockers_total: 25
risks_total: 12
queue_total: 47
```

## 0. Ancoragem e supersessão

- **Repositório:** `LuizDanielOliveira/MaWall`
- **Branch:** `main`
- **Candidato técnico (pré-projeção):** `d495e0ece81cc0ec2cb735946beb0caa1501a88f`
- **Tree:** `sha256:7648992a137815e43d07bed0b72f698c9997c3f64352a73b36e4f438a8786388`
- **Data do candidato:** 2026-08-21
- **Decisão:** `NO_GO`
- **Gate corrente:** `G-1`; **próximo:** `G0`

Esta projeção substitui a ancorada em `5ac213f1`. Ela não faz um bump cego: o
reducer e o evaluator foram relidos contra o Git real em 21/08/2026. O
control plane observado nesta releitura declara baseline `e80bdbb4`, 119
capabilities, 25 blockers, 12 riscos e fila de 47 itens; o candidato técnico
está 166 commits à frente dele. O snapshot histórico `2864e6a8`, preservado pelo
registry e por `blockers.yml`, está 175 commits atrás do candidato.

Entre `e80bdbb4` e `d495e0ec`, o Git mede 166 commits e 1.413 arquivos alterados
(283.669 adições e 63.408 remoções). O delta reúne todo o histórico já descrito
pelas projeções anteriores e, depois do HEAD auditado `53c99c9`, vinte e sete
commits: a fundação de CI econômica (PR #59), a fatia W1/P1.1 (PRs #60–#63) e a
execução W1 de 20–21/08 (PRs #64–#67) — inventário Railway v2 autenticado,
dívida integral da bateria paga na fonte, contrato de volume retido por decisão
do dono e as duas primeiras execuções integrais verdes de `release:verify`
(LOCAL_PASS em `20cd8895` e neste próprio candidato `d495e0ec`). O PR #59
passou os dois gates no head e novamente no merge; o ruleset
`21083236` exige esses contextos com `strict=true` e sem bypass. PR obrigatório,
resolução de threads, anti-delete e anti-non-fast-forward também estão ativos.
Isso é avanço comprovado de governança, não promoção automática: teste negativo
e gate-result no ledger continuam ausentes, e o candidato permanece `NO_GO`.
Em 21/08 o dono decidiu formalmente que não haverá segunda identidade revisora;
a ausência passa a ser risco aceito declarado, e `BLK-GITHUB-GOV-001` segue
aberto no control plane até a decisão ser lavrada lá.

Mudança de código e gate local não viram maturidade por narrativa. O registry
continua sendo o retrato auditado em `2864e6a8`; o evaluator foi executado
contra o candidato técnico commitado, não contra alterações não commitadas, e é
a autoridade para a validade desse candidato. Qualquer commit técnico posterior
exige nova leitura para produzir prova same-SHA; o commit que versionar esta
projeção não herda o hash da árvore anterior como se fosse nova prova de produto.

## 1. Resultado medido do evaluator

Comando executado em 21/08/2026, usando Python com `-B` e o repo root real. O
evaluator atestou exatamente este candidato (`subject_sha` `d495e0ec`, tree
`sha256:7648992a1378…`):

```text
event_count                         211
validation_errors                   0
evidence_manifest_count             40
trusted_accepted                    0
verified_maturity.UNPROVEN          119
invalidated_by_BASELINE_DRIFT       17
active_gate_result                  0
historical_gate_results             31
G-1..G6                             INCONCLUSIVE
GATE-SUITE-001                      CLOSED
PROGRAM-COMPLETE-001                INCOMPLETE
active_blockers                     25
active_P0_P1_risks                  12
incomplete_capabilities             119
evaluator_record_sha256             sha256:138b2c08a3974b58917be47622d8feaedfc4e8dfcb0df7177e4c9a2f2ce88ee3
```

`event_count`, `validation_errors`, `evidence_manifest_count`,
`trusted_accepted`, `verified_maturity` e `evaluator_record_sha256` vêm do JSON
do evaluator desta releitura. `invalidated_by_BASELINE_DRIFT`,
`active_gate_result` e `historical_gate_results` vêm do reducer sobre o ledger
append-only, que não ganhou eventos desde a leitura de 13/08 (seguem 211
eventos e 19 itens; o estado operacional bruto no evaluator confere: 7
`REOPENED` + 10 `CI_PROVEN` histórico = 17 em drift, 2 `IMPLEMENTING`).

Não há `ACCEPTED` vigente. Existem avaliações e aceitações históricas, mas a
última transição dos 17 itens avaliados é `BASELINE_DRIFT`, com
`active_gate_result: null`. Os outros dois itens do ledger têm apenas
`EVIDENCE_ADDED`, sem `GATE_EVALUATED`.

### 1.1 Por que o control plane precisava ser corrigido

O reducer sempre guardou `gate_results` como histórico. O defeito era o
evaluator tratar o último elemento desse histórico como se ainda fosse a prova
ativa após um drift. Isso misturava duas perguntas:

1. “qual avaliação aconteceu?” — respondida por `gate_results`;
2. “qual avaliação ainda autoriza estado neste candidato?” — respondida por
   `active_gate_result`.

Agora `BASELINE_DRIFT` preserva a cadeia e limpa somente a referência ativa. O
evaluator reconhece essa invalidação explícita, não revalida a evidência
histórica como claim corrente e não promove nada. O efeito concreto foi remover
86 falsos erros de revalidação sem criar um único `trusted_accepted`: auditoria
permanece inteira, decisão corrente permanece fail-closed.

## 2. Registry por onda e por eixo

As contagens abaixo são campos de **baseline** do registry externo. Elas não são
o resultado verificado do evaluator; esse resultado é 119 `UNPROVEN`.

| Onda      |       N | Implementação declarada                                                             | Maturidade declarada                                 | Execução declarada                                |
| --------- | ------: | ----------------------------------------------------------------------------------- | ---------------------------------------------------- | ------------------------------------------------- |
| PROGRAM   |       5 | PARTIAL=3, SCAFFOLD=2                                                               | UNPROVEN=5                                           | READY=4, BLOCKED_AUTHORITY=1                      |
| CROSS     |      12 | ABSENT=7, PARTIAL=5                                                                 | UNPROVEN=12                                          | READY=1, BLOCKED_DECISION=6, BLOCKED_DEPENDENCY=5 |
| W0        |      16 | E2E_IMPLEMENTED=1, PARTIAL=14, SCAFFOLD=1                                           | UNPROVEN=16                                          | READY=7, demais bloqueadas=9                      |
| W1        |      12 | ABSENT=1, PARTIAL=10, SCAFFOLD=1                                                    | LOCALLY_PROVEN=5, UNPROVEN=7                         | bloqueadas=12                                     |
| W2        |      12 | ABSENT=2, CODE_COMPLETE_DISABLED=6, PARTIAL=4                                       | SANDBOX_PROVEN=5, UNPROVEN=7                         | bloqueadas=12                                     |
| W3        |       6 | ABSENT=6                                                                            | UNPROVEN=6                                           | bloqueadas=6                                      |
| W4        |       7 | ABSENT=4, PARTIAL=3                                                                 | UNPROVEN=7                                           | bloqueadas=7                                      |
| W5        |      10 | ABSENT=3, CODE_COMPLETE_DISABLED=1, PARTIAL=3, SCAFFOLD=3                           | UNPROVEN=10                                          | bloqueadas=10                                     |
| W6        |       7 | ABSENT=4, PARTIAL=2, SCAFFOLD=1                                                     | LOCALLY_PROVEN=2, UNPROVEN=5                         | bloqueadas=7                                      |
| W7        |       6 | ABSENT=5, SCAFFOLD=1                                                                | UNPROVEN=6                                           | bloqueadas=6                                      |
| W8        |      21 | ABSENT=10, PARTIAL=10, SCAFFOLD=1                                                   | LOCALLY_PROVEN=1, UNPROVEN=20                        | bloqueadas=21                                     |
| W9        |       5 | ABSENT=1, PARTIAL=4                                                                 | UNPROVEN=5                                           | bloqueadas=5                                      |
| **Total** | **119** | **ABSENT=43, CODE_COMPLETE_DISABLED=7, E2E_IMPLEMENTED=1, PARTIAL=58, SCAFFOLD=10** | **LOCALLY_PROVEN=8, SANDBOX_PROVEN=5, UNPROVEN=106** | **READY=12, bloqueadas=107**                      |

As 18 capabilities acrescentadas para GPT/Sinapse, Help e Integration Hub estão
incluídas nesses totais. O trabalho de código no candidato não substitui
evidence same-tree, revisão independente, scope LIVE, provider real, decisão de
privacidade ou piloto.

## 3. Estado operacional do ledger

O reducer leu os seis arquivos `.jsonl` em `ledger/events/` (o sétimo arquivo
do diretório é `README.md`), totalizando 211 eventos e 19 itens. A sequência e
os hashes são válidos.

| Grupo                                      | Itens | Último evento                  | Estado operacional            | Prova ativa |
| ------------------------------------------ | ----: | ------------------------------ | ----------------------------- | ----------- |
| W0 historicamente aceitos                  |     7 | `BASELINE_DRIFT` em `2864e6a8` | BLOCKED / REOPENED            | nenhuma     |
| W1 historicamente `CI_PROVEN`              |    10 | `BASELINE_DRIFT` em `2864e6a8` | BLOCKED / CI_PROVEN histórico | nenhuma     |
| `TEN-GUARD-001`, `PAY-FINANCIAL-FLOOR-001` |     2 | `EVIDENCE_ADDED` em `c2a6e78d` | ACTIVE / IMPLEMENTING         | nenhuma     |

Os 31 `gate_results` históricos permanecem auditáveis: 21 pertencem às três
rodadas dos sete itens W0 e 10 à rodada W1. Zero deles está em
`active_gate_result`.

## 4. Provas invalidadas e churn desde a prova

`Δ` é `git rev-list --count <sha_da_última_avaliação>..d495e0ec`, recomputado
nesta releitura. “Churn” conta commits que tocaram os `paths` declarados pela
capability; as listas de churn abaixo foram medidas na releitura de 20/08
(baseline `5ac213f1`) e não foram re-expandidas para os commits de execução W1
posteriores — o Δ, que decide a invalidação, está atualizado. Ausência de `paths`
torna a forma forte de invalidação não mensurável; o drift same-SHA continua
suficiente para invalidar.

<!-- stale-table:start -->

| Capability                  | Histórico                         | SHA da avaliação |   Δ | Churn nos `paths` declarados                                                                                                                                                       | Estado no candidato                     |
| --------------------------- | --------------------------------- | ---------------- | --: | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------- |
| `MNY-SEED-001`              | CI_PROVEN / aceito historicamente | `2d0e6900`       | 176 | 13 commits: `2864e6a8`, `d3f6b9b9`, `bf7ae8a`, `9a04796`, `68ca091`, `4d9de51`, `d23baa8`, `88e1a57`, `7ce2b35`, `3c1f8c26`, `1117e025`, `fd517386`, `45e65d00`                    | UNPROVEN; invalidada por BASELINE_DRIFT |
| `PAY-DLV-SETTLE-001`        | CI_PROVEN / aceito historicamente | `2d0e6900`       | 176 | 14 commits: `c3327603`, `77ce4d9e`, `9a04796e`, `4d9de517`, `d23baa84`, `1e2f5b2a`, `7ce2b35e`, `1b574fa1`, `d8cf5ff4`, `d43dd93d`, `1117e025`, `9e8fceea`, `45e65d00`, `a4867302` | UNPROVEN; invalidada por BASELINE_DRIFT |
| `INV-DLV-CLOSE-HOOK-001`    | CI_PROVEN / aceito historicamente | `2d0e6900`       | 176 | não mensurável: sem `paths`                                                                                                                                                        | UNPROVEN; invalidada por BASELINE_DRIFT |
| `PAY-WALLET-001`            | CI_PROVEN / aceito historicamente | `2d0e6900`       | 176 | 8 commits: `4d9de517`, `1e2f5b2a`, `7ce2b35e`, `1b574fa1`, `d8cf5ff4`, `9e8fceea`, `45e65d00`, `a4867302`                                                                          | UNPROVEN; invalidada por BASELINE_DRIFT |
| `ORD-PUBLIC-CAS-001`        | CI_PROVEN / aceito historicamente | `2d0e6900`       | 176 | 11 commits: `77ce4d9e`, `fe2d255c`, `acdaab0e`, `68ca0914`, `4d9de517`, `d23baa84`, `1e2f5b2a`, `7ce2b35e`, `fd517386`, `45e65d00`, `a4867302`                                     | UNPROVEN; invalidada por BASELINE_DRIFT |
| `INV-NEGATIVE-001`          | CI_PROVEN / aceito historicamente | `2d0e6900`       | 176 | 6 commits: `3195bd60`, `bf7ae8a6`, `a3e32a5c`, `d23baa84`, `1e2f5b2a`, `7ce2b35e`                                                                                                  | UNPROVEN; invalidada por BASELINE_DRIFT |
| `RBAC-STREET-001`           | CI_PROVEN / aceito historicamente | `2d0e6900`       | 176 | 5 commits: `bf7ae8a6`, `4d439a9c`, `88e1a57d`, `7ce2b35e`, `1b574fa1`                                                                                                              | UNPROVEN; invalidada por BASELINE_DRIFT |
| `INT-KERNEL-001`            | CI_PROVEN histórico               | `5630e08b`       | 214 | não mensurável: sem `paths`                                                                                                                                                        | UNPROVEN; invalidada por BASELINE_DRIFT |
| `SEC-VAULT-001`             | CI_PROVEN histórico               | `5630e08b`       | 214 | não mensurável: sem `paths`                                                                                                                                                        | UNPROVEN; invalidada por BASELINE_DRIFT |
| `QA-PROVIDER-001`           | CI_PROVEN histórico               | `5630e08b`       | 214 | não mensurável: sem `paths`                                                                                                                                                        | UNPROVEN; invalidada por BASELINE_DRIFT |
| `MAIL-001`                  | CI_PROVEN histórico               | `5630e08b`       | 214 | não mensurável: sem `paths`                                                                                                                                                        | UNPROVEN; invalidada por BASELINE_DRIFT |
| `ONB-ASSISTED-001`          | CI_PROVEN histórico               | `5630e08b`       | 214 | não mensurável: sem `paths`                                                                                                                                                        | UNPROVEN; invalidada por BASELINE_DRIFT |
| `ONB-SELF-001`              | CI_PROVEN histórico               | `5630e08b`       | 214 | não mensurável: sem `paths`                                                                                                                                                        | UNPROVEN; invalidada por BASELINE_DRIFT |
| `BILL-SAAS-001`             | CI_PROVEN histórico               | `5630e08b`       | 214 | não mensurável: sem `paths`                                                                                                                                                        | UNPROVEN; invalidada por BASELINE_DRIFT |
| `PAY-PIX-PILOT-001`         | CI_PROVEN histórico               | `5630e08b`       | 214 | não mensurável: sem `paths`                                                                                                                                                        | UNPROVEN; invalidada por BASELINE_DRIFT |
| `EDGE-PRINT-FOUNDATION-001` | CI_PROVEN histórico               | `5630e08b`       | 214 | não mensurável: sem `paths`                                                                                                                                                        | UNPROVEN; invalidada por BASELINE_DRIFT |
| `OFF-SYNC-001`              | CI_PROVEN histórico               | `5630e08b`       | 214 | não mensurável: sem `paths`                                                                                                                                                        | UNPROVEN; invalidada por BASELINE_DRIFT |

<!-- stale-table:end -->

`TEN-GUARD-001` e `PAY-FINANCIAL-FLOOR-001` não entram na tabela: não possuem
avaliação histórica a invalidar, somente evidence anexada em `c2a6e78d` (Δ229).

## 5. O que mudou desde o baseline externo sem virar promoção

| Frente                             | Evidência no candidato commitado                                                                                                                                                            | Estado verificável de programa                                                                                                                         |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| IA, Help e experiência operacional | commits alteram flags/admin, feedback de indisponibilidade, conteúdo de Help, impressão, mesa e Sinapse                                                                                     | as capabilities correspondentes continuam `UNPROVEN`; provider, privacidade, conteúdo aprovado e scope LIVE permanecem blockers                        |
| Entregas, link e loja pública      | commits alteram preço/endereço, antifraude, pagamento, tempo real, UX e identidade visual                                                                                                   | mudança de código não é jornada same-SHA nem piloto; nenhuma capability foi promovida                                                                  |
| Integrações e alertas              | fundações anteriores permanecem no histórico e o delta inclui escopo tenant/realtime                                                                                                        | iFood real, escala homologada e destino humano continuam abertos no evaluator                                                                          |
| CI e release                       | merge `e9597e2e` passou os dois gates; ruleset `21083236` exige checks, PR, threads, anti-delete e anti-non-FF sem bypass; `release:verify` integral deu LOCAL_PASS em `20cd8895` e `d495e0ec`; frota Railway convergida no candidato; watchdog Cloudflare ativo com alerta real entregue e resolvido no Discord do dono | evidência local forte, nenhuma capability promovida: faltam teste negativo e gate-result no ledger; segunda identidade descartada por decisão do dono (risco aceito declarado); `BLK-GITHUB-GOV-001` continua aberto |

## 6. Riscos, blockers e release

- 25 blockers ativos, detalhados em [`blockers.md`](./blockers.md);
- 12 riscos P0/P1 ativos: 8 P0 e 4 P1;
- 119 capabilities incompletas segundo o evaluator;
- nenhuma release scope LIVE carregada para promoção;
- release permanece `NO_GO`.

A fila de 47 itens organiza trabalho seguro, mas fila não é maturidade. Scope
TEMPLATE não é autorização. Autorização técnica para implementar não aprova
provider, segredo, DPA, retenção, conteúdo, piloto ou produção.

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
