# Estado atual do programa — derivado

> Projeção derivada do Git, do registry, do ledger append-only e do evaluator.
> Este arquivo não promove estado. Se divergir das fontes, as fontes e o
> evaluator vencem.

```yaml
baseline_sha: 6f73c8f8eac3271577515e3c72a8bcbd6522bded
baseline_short: 6f73c8f8
generated_at: 2026-08-10
derived_digest: 8e5106171f9326e4
control_plane_baseline_observed_sha: ef8301e98b48172972ceaf602707c9d0c79bc9cb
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
- **Branch:** `codex/gpt-sinapse-help-integration-hub`
- **Candidato técnico (pré-projeção):** `6f73c8f8eac3271577515e3c72a8bcbd6522bded`
- **Tree:** `sha256:cf535696302d22aa5d734ebfc968a7ec740bb8eb96b2b73427673231bfaa100c`
- **Data do candidato:** 2026-08-10
- **Decisão:** `NO_GO`
- **Gate corrente:** `G-1`; **próximo:** `G0`

Esta projeção substitui a ancorada em `9dbe043c`. Ela não faz um bump cego: a
fonte externa foi relida integralmente e mudou materialmente desde aquela
versão. O control plane observado nesta releitura declara baseline `ef8301e9`,
119 capabilities, 25 blockers, 12 riscos e fila de 47 itens; o candidato técnico
está um commit à frente dele. O snapshot histórico `2864e6a8`, preservado pelas
fontes de registry, blockers e drift, está sete commits atrás do candidato.

Os sete commits desde esse snapshot histórico são:

| SHA | Mudança |
| --- | --- |
| `d3f6b9b9` | fundações governadas de IA e feature flags |
| `3195bd60` | leituras limitadas de integrações e pedidos |
| `933ac0c3` | Central de Ajuda compartilhada e rollout guardado |
| `42278e5c` | Integration Hub escalável |
| `712fbf95` | escopo tenant no envio de alertas |
| `ef8301e9` | rederivação da verdade do programa no repositório |
| `6f73c8f8` | restauração do orçamento de lint type-aware nos testes da API |

Código presente nos cinco commits de produto e ajustes nos dois commits de
manutenção não viram maturidade por narrativa. O registry continua sendo o
retrato auditado em `2864e6a8`; o evaluator foi executado contra o candidato
técnico pré-projeção e é a autoridade para a validade desse candidato. O commit
destes documentos fica um commit à frente por construção e não herda o hash da
árvore técnica como se fosse uma nova prova de produto.

## 1. Resultado medido do evaluator

Comando executado em 10/08/2026, usando Python com `-B` e o repo root real:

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
evaluator_record_sha256             sha256:c537e23cb35371cbaee5c4f1a76602260f9bd58846a38cc6608b87d41c2a3da9
```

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

| Onda | N | Implementação declarada | Maturidade declarada | Execução declarada |
| --- | ---: | --- | --- | --- |
| PROGRAM | 5 | PARTIAL=3, SCAFFOLD=2 | UNPROVEN=5 | READY=4, BLOCKED_AUTHORITY=1 |
| CROSS | 12 | ABSENT=7, PARTIAL=5 | UNPROVEN=12 | READY=1, BLOCKED_DECISION=6, BLOCKED_DEPENDENCY=5 |
| W0 | 16 | E2E_IMPLEMENTED=1, PARTIAL=14, SCAFFOLD=1 | UNPROVEN=16 | READY=7, demais bloqueadas=9 |
| W1 | 12 | ABSENT=1, PARTIAL=10, SCAFFOLD=1 | LOCALLY_PROVEN=5, UNPROVEN=7 | bloqueadas=12 |
| W2 | 12 | ABSENT=2, CODE_COMPLETE_DISABLED=6, PARTIAL=4 | SANDBOX_PROVEN=5, UNPROVEN=7 | bloqueadas=12 |
| W3 | 6 | ABSENT=6 | UNPROVEN=6 | bloqueadas=6 |
| W4 | 7 | ABSENT=4, PARTIAL=3 | UNPROVEN=7 | bloqueadas=7 |
| W5 | 10 | ABSENT=3, CODE_COMPLETE_DISABLED=1, PARTIAL=3, SCAFFOLD=3 | UNPROVEN=10 | bloqueadas=10 |
| W6 | 7 | ABSENT=4, PARTIAL=2, SCAFFOLD=1 | LOCALLY_PROVEN=2, UNPROVEN=5 | bloqueadas=7 |
| W7 | 6 | ABSENT=5, SCAFFOLD=1 | UNPROVEN=6 | bloqueadas=6 |
| W8 | 21 | ABSENT=10, PARTIAL=10, SCAFFOLD=1 | LOCALLY_PROVEN=1, UNPROVEN=20 | bloqueadas=21 |
| W9 | 5 | ABSENT=1, PARTIAL=4 | UNPROVEN=5 | bloqueadas=5 |
| **Total** | **119** | **ABSENT=43, CODE_COMPLETE_DISABLED=7, E2E_IMPLEMENTED=1, PARTIAL=58, SCAFFOLD=10** | **LOCALLY_PROVEN=8, SANDBOX_PROVEN=5, UNPROVEN=106** | **READY=12, bloqueadas=107** |

As 18 capabilities acrescentadas para GPT/Sinapse, Help e Integration Hub estão
incluídas nesses totais. O trabalho de código no candidato não substitui
evidence same-tree, revisão independente, scope LIVE, provider real, decisão de
privacidade ou piloto.

## 3. Estado operacional do ledger

O reducer leu os sete arquivos `.jsonl`, 211 eventos e 19 itens. A sequência e
os hashes são válidos.

| Grupo | Itens | Último evento | Estado operacional | Prova ativa |
| --- | ---: | --- | --- | --- |
| W0 historicamente aceitos | 7 | `BASELINE_DRIFT` em `2864e6a8` | BLOCKED / REOPENED | nenhuma |
| W1 historicamente `CI_PROVEN` | 10 | `BASELINE_DRIFT` em `2864e6a8` | BLOCKED / CI_PROVEN histórico | nenhuma |
| `TEN-GUARD-001`, `PAY-FINANCIAL-FLOOR-001` | 2 | `EVIDENCE_ADDED` em `c2a6e78d` | ACTIVE / IMPLEMENTING | nenhuma |

Os 31 `gate_results` históricos permanecem auditáveis: 21 pertencem às três
rodadas dos sete itens W0 e 10 à rodada W1. Zero deles está em
`active_gate_result`.

## 4. Provas invalidadas e churn desde a prova

`Δ` é `git rev-list --count <sha_da_última_avaliação>..6f73c8f8`. “Churn” conta
commits que tocaram os `paths` declarados pela capability. Ausência de `paths`
torna a forma forte de invalidação não mensurável; o drift same-SHA continua
suficiente para invalidar.

<!-- stale-table:start -->

| Capability | Histórico | SHA da avaliação | Δ | Churn nos `paths` declarados | Estado no candidato |
| --- | --- | --- | ---: | --- | --- |
| `MNY-SEED-001` | CI_PROVEN / aceito historicamente | `2d0e6900` | 8 | 2 commits: `2864e6a8`, `d3f6b9b9` | UNPROVEN; invalidada por BASELINE_DRIFT |
| `PAY-DLV-SETTLE-001` | CI_PROVEN / aceito historicamente | `2d0e6900` | 8 | nenhum | UNPROVEN; invalidada por BASELINE_DRIFT |
| `INV-DLV-CLOSE-HOOK-001` | CI_PROVEN / aceito historicamente | `2d0e6900` | 8 | não mensurável: sem `paths` | UNPROVEN; invalidada por BASELINE_DRIFT |
| `PAY-WALLET-001` | CI_PROVEN / aceito historicamente | `2d0e6900` | 8 | nenhum | UNPROVEN; invalidada por BASELINE_DRIFT |
| `ORD-PUBLIC-CAS-001` | CI_PROVEN / aceito historicamente | `2d0e6900` | 8 | nenhum | UNPROVEN; invalidada por BASELINE_DRIFT |
| `INV-NEGATIVE-001` | CI_PROVEN / aceito historicamente | `2d0e6900` | 8 | 1 commit: `3195bd60` | UNPROVEN; invalidada por BASELINE_DRIFT |
| `RBAC-STREET-001` | CI_PROVEN / aceito historicamente | `2d0e6900` | 8 | nenhum | UNPROVEN; invalidada por BASELINE_DRIFT |
| `INT-KERNEL-001` | CI_PROVEN histórico | `5630e08b` | 46 | não mensurável: sem `paths` | UNPROVEN; invalidada por BASELINE_DRIFT |
| `SEC-VAULT-001` | CI_PROVEN histórico | `5630e08b` | 46 | não mensurável: sem `paths` | UNPROVEN; invalidada por BASELINE_DRIFT |
| `QA-PROVIDER-001` | CI_PROVEN histórico | `5630e08b` | 46 | não mensurável: sem `paths` | UNPROVEN; invalidada por BASELINE_DRIFT |
| `MAIL-001` | CI_PROVEN histórico | `5630e08b` | 46 | não mensurável: sem `paths` | UNPROVEN; invalidada por BASELINE_DRIFT |
| `ONB-ASSISTED-001` | CI_PROVEN histórico | `5630e08b` | 46 | não mensurável: sem `paths` | UNPROVEN; invalidada por BASELINE_DRIFT |
| `ONB-SELF-001` | CI_PROVEN histórico | `5630e08b` | 46 | não mensurável: sem `paths` | UNPROVEN; invalidada por BASELINE_DRIFT |
| `BILL-SAAS-001` | CI_PROVEN histórico | `5630e08b` | 46 | não mensurável: sem `paths` | UNPROVEN; invalidada por BASELINE_DRIFT |
| `PAY-PIX-PILOT-001` | CI_PROVEN histórico | `5630e08b` | 46 | não mensurável: sem `paths` | UNPROVEN; invalidada por BASELINE_DRIFT |
| `EDGE-PRINT-FOUNDATION-001` | CI_PROVEN histórico | `5630e08b` | 46 | não mensurável: sem `paths` | UNPROVEN; invalidada por BASELINE_DRIFT |
| `OFF-SYNC-001` | CI_PROVEN histórico | `5630e08b` | 46 | não mensurável: sem `paths` | UNPROVEN; invalidada por BASELINE_DRIFT |

<!-- stale-table:end -->

`TEN-GUARD-001` e `PAY-FINANCIAL-FLOOR-001` não entram na tabela: não possuem
avaliação histórica a invalidar, somente evidence anexada em `c2a6e78d` (Δ61).

## 5. O que mudou nas frentes novas sem virar promoção

| Frente | Código no candidato | Estado verificável de programa |
| --- | --- | --- |
| IA/OpenAI | gateway/provider, Responses com `store: false`, schemas estritos, quota/custo fail-closed e rollback Anthropic explícito | `AI-PROVIDER-001` e família continuam `UNPROVEN`; `BLK-OPENAI-001` e `BLK-PRIVACY-001` abertos |
| Conversas | nenhum contrato persistente aprovado de thread/retenção/stream/cancelamento | `AI-CONVERSATION-001` continua ABSENT/UNPROVEN e bloqueada por decisão de privacidade |
| Help | catálogo tipado, rota/drawer, flags server-side e consulta mobile acessível | conteúdo revisado continua 0/30; `BLK-HELP-CONTENT-001` e `BLK-HELP-SCOPE-001` abertos |
| Integration Hub | cursores, manifests, deep links, budgets, summary e fallback legado | capabilities continuam UNPROVEN; iFood real/escala homologada continuam bloqueados |
| Alertas | writes/read tenant+branch e testes adversariais | não prova destino humano; `BLK-ALERT-OWNER-001` continua aberto |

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

# 4. Conferir os documentos. O próprio gate imprime o digest esperado.
pnpm check:program-truth
```

O `derived_digest` nunca deve ser inventado. Depois de reescrever as tabelas
marcadas, rode o gate, copie apenas o valor que ele calcular e rode novamente.
