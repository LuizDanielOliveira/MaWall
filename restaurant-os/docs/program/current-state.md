# Estado atual do programa — derivado

> Documento **derivado**. Ele não decide nada: transcreve, para dentro do
> repositório, o que o ledger encadeado do control plane e o `git` desta árvore
> já afirmam. Se este arquivo divergir do ledger, o ledger vence e este arquivo
> está errado.

```yaml
baseline_sha: 748c147ad3423581dc3357102e131e5e3336a214
baseline_short: 748c147a
generated_at: 2026-08-07
ledger_run: 20260807-0045-claude-5630e08b
ledger_file: ledger/events/w0-run-20260806.jsonl
ledger_events: 107
```

`baseline_sha` é o SHA do último **rebaseline deliberado**, não do HEAD de
agora. Ele é verificado por `pnpm check:program-truth`, que reprova se o commit
não existir no histórico, se não for ancestral do HEAD, ou se o documento tiver
ficado mais de **50 commits** para trás. A explicação da escolha dos 50 está no
cabeçalho de [`scripts/check-program-truth.mjs`](../../scripts/check-program-truth.mjs).

- **Repositório:** `LuizDanielOliveira/MaWall`, branch `main`
- **Raiz da aplicação:** `restaurant-os`
- **Decisão de release:** `NO_GO`
- **Gate corrente:** `G-1` (Program Truth) · **Próximo:** `G0` (Money, Data and Authority)

---

## 1. Capabilities por estado, lidas do ledger

Estados abaixo são o **último evento** de cada item na RUN, não o campo
`maturity_state` do registry (que é o campo do baseline e envelhece). A
progressão normativa é `DISCOVERED → SCOPED → IMPLEMENTING → LOCALLY_PROVEN →
ADVERSARIALLY_PROVEN → CI_PROVEN → … → ACCEPTED`.

### 1.1 ACCEPTED — 7 itens (W0, alvo `G0`)

Todos com `subject_sha = c2a6e78d`, duas evidências cada e um `GATE_EVALUATED`
que declara `CI_PROVEN derivada de evidencia CI com artefatos verificaveis`.

| Capability | Onda | Gate | Invariante aceita |
|---|---|---|---|
| `MNY-SEED-001` | W0 | G0 | Sem `--reset`, alvo local e confirmação forte, nenhum DELETE executa |
| `PAY-DLV-SETTLE-001` | W0 | G0 | Duas conexões concorrentes produzem um único recebimento |
| `INV-DLV-CLOSE-HOOK-001` | W0 | G0 | Delivery fecha `Bill` pelo serviço canônico e roda `ON_BILL_CLOSED` uma vez |
| `PAY-WALLET-001` | W0 | G0 | Claim, link, reversão e recompute convergem no ledger líquido |
| `ORD-PUBLIC-CAS-001` | W0 | G0 | `accept/accept` e `accept/reject` materializam um único conjunto Order/Bill/KDS |
| `INV-NEGATIVE-001` | W0 | G0 | Saldo 1 com dois consumidores dá um sucesso e saldo não negativo |
| `RBAC-STREET-001` | W0 | G0 | Nenhum ator concede capability que não possui; grant válido invalida sessão |

### 1.2 CI_PROVEN sem aceitação — 10 itens (W1)

`subject_sha = 5630e08b`. O `GATE_EVALUATED` de cada um diz literalmente: *"SEM
aceitacao: o alvo do gate e PILOT_PROVEN e o piloto real e parede externa do
dono"*. Ou seja: a prova técnica existe e o que falta **não é código**.

| Capability | Gate alvo | Parede que impede a aceitação |
|---|---|---|
| `INT-KERNEL-001` | G2 | `BLK-DESIGN-PARTNERS-001` (piloto real) |
| `SEC-VAULT-001` | G2 | `BLK-DESIGN-PARTNERS-001` |
| `QA-PROVIDER-001` | G2 | `BLK-DESIGN-PARTNERS-001` |
| `MAIL-001` | G2 | `BLK-EMAIL-001` (provedor + DNS) |
| `ONB-ASSISTED-001` | G2 | `BLK-DESIGN-PARTNERS-001` |
| `ONB-SELF-001` | G2 | `BLK-BILLING-001`, `BLK-PRIVACY-001` |
| `BILL-SAAS-001` | G3 | `BLK-BILLING-001`, `BLK-PRICING-001` |
| `PAY-PIX-PILOT-001` | G2 | `BLK-PIX-001` (merchant/KYC) |
| `EDGE-PRINT-FOUNDATION-001` | G2 | `BLK-HARDWARE-LAB-001` |
| `OFF-SYNC-001` | G2 | `BLK-HARDWARE-LAB-001` |

### 1.3 IMPLEMENTING — 2 itens

Têm `CREATED → SCOPED → STARTED → EVIDENCE_ADDED` e **nenhum**
`GATE_EVALUATED`. Evidência anexada não é gate avaliado.

| Capability | Onda | Gate | Por que parou |
|---|---|---|---|
| `TEN-GUARD-001` | W0 | G1 | Produção roda em `TENANT_GUARD_MODE=log` por contrato; sair de `log` é `BLK-TENANT-ENFORCE-001` |
| `PAY-FINANCIAL-FLOOR-001` | W0 | G0 | Implementação e teste históricos observados em `737bb1e`; falta evidence pack same-tree no candidato |

### 1.4 Sem evento no ledger — 1 item

| Capability | Observação |
|---|---|
| `OPS-RECOVERY-001` | Aparece em `current-state.yml` como achado crítico `OPEN`, mas **não tem nenhum evento** na RUN. Alerta humano, drenagem autorizada da DLQ e restore cronometrado são todos paredes externas (`BLK-ALERT-OWNER-001`, `BLK-DLQ-AUTH-001`, `BLK-BACKUP-001`) |

### 1.5 O restante do registry

O registry tem **101 capabilities**. As 19 acima são as que entraram nas duas
RUNs (`20260806-1118-claude-d303acc` e `20260807-0045-claude-5630e08b`). As 82
restantes nunca tiveram evento e permanecem no estado de baseline do registry —
majoritariamente `UNPROVEN`, distribuídas de W2 a W9. Reduzir uma onda a um
único estado é proibido pela regra `wave_rollup_policy`; a leitura por onda vive
em `current-state.yml` §`wave_states` e está congelada em `5630e08b`.

---

## 2. Contradições conhecidas entre as fontes

| # | Contradição | Quem vence e por quê |
|---|---|---|
| 1 | `current-state.yml` lista 9 `confirmed_critical_findings` com `state: OPEN`, entre eles os 7 que o ledger já tem como `ACCEPTED` | **O ledger.** Ele é hash-encadeado (`previous_event_hash`), validado e append-only; o `current-state.yml` é um snapshot materializado que não foi regravado depois da RUN |
| 2 | `current-state.yml` e `program.yml` declaram baseline `5630e08b`; o HEAD real é `748c147a` (8 commits à frente) | **O `git`.** Este documento usa `git rev-parse HEAD` |
| 3 | Os 26 manifestos de evidência apontam `5630e08b`; 8 commits depois, arquivos cobertos por eles mudaram | **A regra do próprio programa:** commit que altera a árvore torna a prova afetada `STALE`. As provas de W1 precisam ser reexecutadas no candidato antes de qualquer promoção |
| 4 | 7 `ACCEPTED` no ledger × sub-itens ainda abertos no veredito da auditoria | **Os dois estão certos, sobre coisas diferentes.** Ver §3 |

### 2.1 Por que "7 ACCEPTED" e "sub-itens abertos" convivem

`ACCEPTED` no ledger significa: *a invariante escrita no registry, nos `paths`
declarados, foi provada no SHA do gate*. Não significa *o domínio inteiro está
correto*.

Exemplo literal. `MNY-SEED-001` declara
`paths: ["prisma/seed-floor-demo.ts", "prisma/schema.prisma"]` e a invariante
"zero DELETE antes de validar ambiente, alvo, `--reset` e confirmação". O
ledger aceitou isso — corretamente. A auditoria independente olhou os **quatro**
scripts destrutivos do diretório e achou três sem guarda. As duas afirmações
são verdadeiras ao mesmo tempo: o escopo aceito era um arquivo, o risco vivia em
quatro.

A lição fica registrada aqui porque ela se repete: **`ACCEPTED` é uma afirmação
sobre um escopo, não um selo sobre um assunto.** Quem lê o ledger tem que ler o
`paths` junto.

---

## 3. Reconciliação com o veredito pré-W2

O veredito foi escrito em `a65a8a70`. Desde então entraram 4 commits
(`6db1ce5e`, `314086bd`, `9cdca528`, `748c147a`) que fecham boa parte da lista.
A tabela por sub-item está no
[README](./README.md#4-reconciliação-com-o-veredito-da-auditoria-item-a-item),
que é o ponto de entrada único.

---

## 4. Como regenerar

Nenhum passo abaixo escreve no control plane externo — ele é **somente leitura**
a partir daqui.

```powershell
# 1. SHA e data reais
git rev-parse HEAD
git log -1 --format=%cs

# 2. Estados por capability, lidos do ledger (o control plane fica no WSL)
$ledger = '//wsl.localhost/Ubuntu/home/luiz/mawall-programa-mestre-v3/ledger/events/w0-run-20260806.jsonl'
node -e "const fs=require('fs');const evs=fs.readFileSync(process.argv[1],'utf8').split(/\r?\n/).filter(Boolean).map(JSON.parse);const byItem={};evs.forEach(e=>{(byItem[e.item_id]=byItem[e.item_id]||[]).push(e)});for(const [id,list] of Object.entries(byItem)){list.sort((a,b)=>a.sequence-b.sequence);console.log(id.padEnd(28), list[list.length-1].event_type)}" $ledger

# 3. Blockers agrupados por owner
#    fonte: .../mawall-programa-mestre-v3/blockers.yml  ->  docs/program/blockers.md

# 4. Reescrever este arquivo e o README, e provar que ficaram consistentes
pnpm check:program-truth
```

Quando o control plane não estiver montado, as seções 1 e 2 permanecem válidas
como o **último estado lido** — é para isso que `ledger_run` e `generated_at`
existem no bloco de metadados acima.
