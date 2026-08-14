# Estado atual do programa — derivado

> Projeção derivada do Git, do registry, do ledger append-only e do evaluator.
> Este arquivo não promove estado. Se divergir das fontes, as fontes e o
> evaluator vencem.

```yaml
baseline_sha: d213dfedffbdaff778f251ff780f215961d8fd30
baseline_short: d213dfed
generated_at: 2026-08-14
derived_digest: 647eb2750dc2e45a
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
- **Branch:** `main` (o candidato passou a viver em `main` após o merge da onda GO)
- **Candidato técnico (pré-projeção):** `d213dfedffbdaff778f251ff780f215961d8fd30`
- **Tree:** `sha256:4a0c85c5fd348e36e5288126c10d75ce185740f7a2c646ff98cfac4f91f0fce1`
- **Data do candidato:** 2026-08-14
- **Decisão:** `NO_GO`
- **Gate corrente:** `G-1`; **próximo:** `G0`

Esta projeção substitui a ancorada em `39acdc23`. Ela não faz um bump cego: o
reducer e o evaluator foram reexecutados contra o Git real em 14/08/2026. O
control plane observado nesta releitura declara baseline `e80bdbb4`, 119
capabilities, 25 blockers, 12 riscos e fila de 47 itens; o candidato técnico
está 82 commits à frente dele. O snapshot histórico `2864e6a8`, preservado pelo
registry e por `blockers.yml`, está 91 commits atrás do candidato.

Entre `e80bdbb4` e `d213dfed`, o Git mede 82 commits e 1.062 arquivos alterados
(172.240 adições e 46.423 remoções). Além do delta já descrito pelas projeções
anteriores (IA/flags e Help, operação de mesa, impressão, entregas, link/loja
pública, tempo real tenant-scoped, capabilities canônicas de REL-00,
verificação fail-closed do candidato de release e a resposta integral à
auditoria de 11/08 — segurança/regionalização/money-core, idempotência,
escopos de tenant, backup criptografado, e2e/canário modernizados, gates de
navegador verdes e pipeline manual de release), os 26 commits novos — 1 de
13/08 (a própria reancoragem em `39acdc23`) e 25 de 14/08 — são a onda GO de
REL-00: correções de deploy/build (template do Caddy protegido do Railpack,
dist do help-catalog reconstruído na cadeia, ondas coordenadas num único
commit), endurecimento de produção (janela de scan da frota Redis, handshake
de prontidão com predecessor em draining, `pg_dump` cliente 18, inbox Kafka
parqueia em vez de crash-loop, readiness com evento estruturado), resiliência
do frontend (reconexão ao acordar, banner de stale, capability-off como
indisponível e não erro, mapa de entregas sobrevivendo a boot oculto, boot
mais rápido), a certificação por processo de DL-01 admin e IA read-only com
paredes abertas, o candidato movido para `main` após o merge GO e a prova
hermética do JOB-01 com `AI_MODE=off`. Permanece a decisão operacional de
manter os workflows só em `workflow_dispatch` enquanto a cota de GitHub
Actions estiver esgotada, com a bateria local antes do push.

Mudança de código e gate local não viram maturidade por narrativa. O registry
continua sendo o retrato auditado em `2864e6a8`; o evaluator foi executado
contra o candidato técnico commitado, não contra alterações não commitadas, e é
a autoridade para a validade desse candidato. Qualquer commit técnico posterior
exige nova leitura para produzir prova same-SHA; o commit que versionar esta
projeção não herda o hash da árvore anterior como se fosse nova prova de produto.

## 1. Resultado medido do evaluator

Comando executado em 14/08/2026, usando Python com `-B` e o repo root real. O
evaluator atestou exatamente este candidato (`subject_sha` `d213dfed`, tree
`sha256:4a0c85c5…`):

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
evaluator_record_sha256             sha256:b679e4ee4448264a324b190d4df512760e48f57bc05225944a63576d5164ccc1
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

`Δ` é `git rev-list --count <sha_da_última_avaliação>..d213dfed`. “Churn” conta
commits que tocaram os `paths` declarados pela capability. Ausência de `paths`
torna a forma forte de invalidação não mensurável; o drift same-SHA continua
suficiente para invalidar.

<!-- stale-table:start -->

| Capability | Histórico | SHA da avaliação | Δ | Churn nos `paths` declarados | Estado no candidato |
| --- | --- | --- | ---: | --- | --- |
| `MNY-SEED-001` | CI_PROVEN / aceito historicamente | `2d0e6900` | 92 | 9 commits: `2864e6a8`, `d3f6b9b9`, `bf7ae8a`, `9a04796`, `68ca091`, `4d9de51`, `d23baa8`, `88e1a57`, `7ce2b35` | UNPROVEN; invalidada por BASELINE_DRIFT |
| `PAY-DLV-SETTLE-001` | CI_PROVEN / aceito historicamente | `2d0e6900` | 92 | 7 commits: `c332760`, `77ce4d9`, `9a04796`, `4d9de51`, `d23baa8`, `1e2f5b2`, `7ce2b35` | UNPROVEN; invalidada por BASELINE_DRIFT |
| `INV-DLV-CLOSE-HOOK-001` | CI_PROVEN / aceito historicamente | `2d0e6900` | 92 | não mensurável: sem `paths` | UNPROVEN; invalidada por BASELINE_DRIFT |
| `PAY-WALLET-001` | CI_PROVEN / aceito historicamente | `2d0e6900` | 92 | 3 commits: `4d9de51`, `1e2f5b2`, `7ce2b35` | UNPROVEN; invalidada por BASELINE_DRIFT |
| `ORD-PUBLIC-CAS-001` | CI_PROVEN / aceito historicamente | `2d0e6900` | 92 | 8 commits: `77ce4d9`, `fe2d255`, `acdaab0`, `68ca091`, `4d9de51`, `d23baa8`, `1e2f5b2`, `7ce2b35` | UNPROVEN; invalidada por BASELINE_DRIFT |
| `INV-NEGATIVE-001` | CI_PROVEN / aceito historicamente | `2d0e6900` | 92 | 6 commits: `3195bd60`, `bf7ae8a`, `a3e32a5`, `d23baa8`, `1e2f5b2`, `7ce2b35` | UNPROVEN; invalidada por BASELINE_DRIFT |
| `RBAC-STREET-001` | CI_PROVEN / aceito historicamente | `2d0e6900` | 92 | 4 commits: `bf7ae8a`, `4d439a9`, `88e1a57`, `7ce2b35` | UNPROVEN; invalidada por BASELINE_DRIFT |
| `INT-KERNEL-001` | CI_PROVEN histórico | `5630e08b` | 130 | não mensurável: sem `paths` | UNPROVEN; invalidada por BASELINE_DRIFT |
| `SEC-VAULT-001` | CI_PROVEN histórico | `5630e08b` | 130 | não mensurável: sem `paths` | UNPROVEN; invalidada por BASELINE_DRIFT |
| `QA-PROVIDER-001` | CI_PROVEN histórico | `5630e08b` | 130 | não mensurável: sem `paths` | UNPROVEN; invalidada por BASELINE_DRIFT |
| `MAIL-001` | CI_PROVEN histórico | `5630e08b` | 130 | não mensurável: sem `paths` | UNPROVEN; invalidada por BASELINE_DRIFT |
| `ONB-ASSISTED-001` | CI_PROVEN histórico | `5630e08b` | 130 | não mensurável: sem `paths` | UNPROVEN; invalidada por BASELINE_DRIFT |
| `ONB-SELF-001` | CI_PROVEN histórico | `5630e08b` | 130 | não mensurável: sem `paths` | UNPROVEN; invalidada por BASELINE_DRIFT |
| `BILL-SAAS-001` | CI_PROVEN histórico | `5630e08b` | 130 | não mensurável: sem `paths` | UNPROVEN; invalidada por BASELINE_DRIFT |
| `PAY-PIX-PILOT-001` | CI_PROVEN histórico | `5630e08b` | 130 | não mensurável: sem `paths` | UNPROVEN; invalidada por BASELINE_DRIFT |
| `EDGE-PRINT-FOUNDATION-001` | CI_PROVEN histórico | `5630e08b` | 130 | não mensurável: sem `paths` | UNPROVEN; invalidada por BASELINE_DRIFT |
| `OFF-SYNC-001` | CI_PROVEN histórico | `5630e08b` | 130 | não mensurável: sem `paths` | UNPROVEN; invalidada por BASELINE_DRIFT |

<!-- stale-table:end -->

`TEN-GUARD-001` e `PAY-FINANCIAL-FLOOR-001` não entram na tabela: não possuem
avaliação histórica a invalidar, somente evidence anexada em `c2a6e78d` (Δ145).

## 5. O que mudou desde o baseline externo sem virar promoção

| Frente | Evidência no candidato commitado | Estado verificável de programa |
| --- | --- | --- |
| IA, Help e experiência operacional | commits alteram flags/admin, feedback de indisponibilidade, conteúdo de Help, impressão, mesa e Sinapse | as capabilities correspondentes continuam `UNPROVEN`; provider, privacidade, conteúdo aprovado e scope LIVE permanecem blockers |
| Entregas, link e loja pública | commits alteram preço/endereço, antifraude, pagamento, tempo real, UX e identidade visual | mudança de código não é jornada same-SHA nem piloto; nenhuma capability foi promovida |
| Integrações e alertas | fundações anteriores permanecem no histórico e o delta inclui escopo tenant/realtime | iFood real, escala homologada e destino humano continuam abertos no evaluator |
| CI e release | `.github/workflows/ci.yml` e `security.yml` aceitam somente disparo manual; `gate:local` preserva a bateria pré-push | o gate local não produz required check nem revisão protegida; `BLK-GITHUB-GOV-001` continua aberto |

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
