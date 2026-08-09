# Estado atual do programa — derivado

> Documento **derivado**. Ele não decide nada: transcreve, para dentro do
> repositório, o que o ledger encadeado do control plane e o `git` desta árvore
> já afirmam. Se este arquivo divergir do ledger, o ledger vence e este arquivo
> está errado.

```yaml
baseline_sha: 9dbe043c906b61556b6820a12e6bc0c832d168b8
baseline_short: 9dbe043c
generated_at: 2026-08-08
derived_digest: be1dfbb37914b48d
ledger_run: 20260807-0045-claude-5630e08b
ledger_file: ledger/events/w0-run-20260806.jsonl
ledger_events: 107
```

`baseline_sha` é o SHA do último **rebaseline deliberado**. Nesta regeneração ele
é o HEAD (`git rev-parse HEAD` em 08/08/2026), porque a versão anterior deste
arquivo declarava `748c147a` — 9 commits atrás — e, nesses 9 commits, um item que
ela listava como ABERTO tinha sido implementado.

`derived_digest` é o hash das duas tabelas **derivadas** do diretório (§2.1 aqui
e §(b) do README). Ele existe por um motivo específico, e não decorativo: as duas
carregam uma coluna Δ que é `git rev-list --count <sha da prova>..HEAD`, então
reancorar — mover o `baseline_sha` — obriga **todo** Δ a mudar. Digest igual com
baseline diferente significa, portanto, que alguém trocou o SHA sem reler o
ledger. É a única forma de reancoragem possível sem o control plane, que é
justamente o que se tem à mão no CI e em qualquer máquina que não a do dono.

`pnpm check:program-truth` reprova se o commit não existir no histórico, se não
for ancestral do HEAD, se o documento tiver ficado mais de **25 commits** para
trás, se `generated_at` (aqui, no README **e** em `blockers.md`) estiver mais de
**7 dias** antes da data do commit julgado, ou se o `baseline_sha` mudar sem que
o `derived_digest` mude. A calibração medida de cada número, e o que cada um
**não** protege, está no cabeçalho de
[`scripts/check-program-truth.mjs`](../../scripts/check-program-truth.mjs).

- **Repositório:** `LuizDanielOliveira/MaWall`, branch `main`
- **Raiz da aplicação:** `restaurant-os`
- **Decisão de release:** `NO_GO`
- **Gate corrente:** `G-1` (Program Truth) · **Próximo:** `G0` (Money, Data and Authority)

---

## 0. O que esta regeneração corrigiu, e por quê

Uma auditoria independente apontou que este diretório estava **otimista e
atrasado** — exatamente o defeito que ele existe para impedir. Os quatro achados
dela, mais dois que apareceram ao conferir cada afirmação contra a fonte, todos
verificados aqui contra o `git`, contra o ledger e contra os manifestos:

| Achado                                                                      | Estado antes                           | Estado agora                                                             |
| --------------------------------------------------------------------------- | -------------------------------------- | ------------------------------------------------------------------------ |
| Baseline velho                                                              | `748c147a`, 9 commits atrás do HEAD    | `9dbe043c` = HEAD                                                        |
| Quota de cotação por filial listada como ABERTA                             | "Continua só `@Throttle` por IP"       | Implementada em `a621215a`, corrigida em `b9aee140` — ver §5             |
| `ACCEPTED`/`CI_PROVEN` apresentados sem força suficiente sobre o vencimento | Vencimento citado em nota de rodapé    | §2 é uma tabela por item, com a distância medida e o veredito por item   |
| Gate tolerava 50 commits de deriva e nenhuma data                           | `MAX_DRIFT = 50`, sem checagem de data | `MAX_DRIFT = 25`, teto de 7 dias em `generated_at` e digest de releitura |
| SHA das aceitações de W0 trocado                                            | "todos com `subject_sha = c2a6e78d`"   | `c2a6e78d` é a primeira evidência; gate e aceitação são de `eb78ec6c`    |
| Manifestos de evidência atribuídos a um só SHA                              | "os 26 apontam `5630e08b`"             | 9 em `c2a6e78d`, 7 em `eb78ec6c`, 10 em `5630e08b` — ver §3 linha 3      |

A regra 16 do `MASTER_EXECUTION.md` §19.1 diz que documento histórico não é
editado para parecer que sempre esteve correto. Por isso esta seção existe: o
conteúdo abaixo foi reescrito, e o registro de que ele estava errado fica.

### 0.1 A segunda passada — o que a primeira correção errou

A regeneração acima foi revisada de forma adversarial no mesmo dia, e a revisão
achou dois problemas **na própria correção** — que se abrem nos três defeitos
concretos abaixo. Ficam registrados aqui pela mesma regra 16.

| Defeito da primeira correção                                                                                                                                                                                    | O que foi feito agora                                                                                                                                                                                                        |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Apertar a deriva não fechava o buraco que a motivou.** O baseline vencido tinha 9 commits, e 9 < 15: o teto novo teria aprovado exatamente o mesmo documento errado. Deriva mede distância, não conteúdo.     | O teto voltou para **25** — acima do dia mais cheio já medido aqui (21 commits em 02/08) e abaixo dos 30 que separam o HEAD da última aceitação. E entrou o `derived_digest`, que é quem responde por "reancorou sem reler". |
| **O cabeçalho do gate oferecia uma saída que não existe.** Ele dizia que quem achasse o teto apertado podia "reexecutar a regeneração, que é um comando". §6 tem cinco passos, e os passos 2 a 4 leem o WSL.    | O cabeçalho do script agora diz, sem eufemismo, que os passos 2 a 4 exigem o control plane e **não rodam no CI** — e §6 abaixo abre com o mesmo aviso, em vez de deixá-lo implícito no meio do procedimento.                 |
| **A catraca cobria 2 dos 3 documentos.** `blockers.md` não tinha `generated_at` nenhum, declarava `snapshot_sha: d303acce` (33 commits atrás) e mesmo assim era citado pelo README como corrente, sem ressalva. | `blockers.md` ganhou bloco de metadados, entrou no laço de frescor e passou a ter a contagem de blockers verificada. O README ganhou a ressalva em §(d) e a linha na tabela de fontes concorrentes de §(a).                  |

---

## 1. Capabilities por estado, lidas do ledger

Estados abaixo são o **último evento** de cada item na RUN, não o campo
`maturity_state` do registry (que é o campo do baseline e envelhece). A
progressão normativa é `DISCOVERED → SCOPED → IMPLEMENTING → LOCALLY_PROVEN →
ADVERSARIALLY_PROVEN → CI_PROVEN → … → ACCEPTED`.

**Nenhum estado desta seção vale no candidato sem antes passar por §2.** O estado
é o que o ledger registrou; a validade dele no HEAD é outra pergunta, e a
resposta está na seção seguinte.

### 1.1 `ACCEPTED` no ledger — 7 itens (W0, alvo `G0`)

Os sete têm a mesma cadeia: `CREATED → SCOPED → STARTED` e a primeira evidência
em `c2a6e78d`; a evidência de CI, o `GATE_EVALUATED` (_"CI_PROVEN derivada de
evidencia CI com artefatos verificaveis"_) e o `ACCEPTED` em `eb78ec6c`.

| Capability               | Onda | Gate | Invariante aceita                                                               |
| ------------------------ | ---- | ---- | ------------------------------------------------------------------------------- |
| `MNY-SEED-001`           | W0   | G0   | Sem `--reset`, alvo local e confirmação forte, nenhum DELETE executa            |
| `PAY-DLV-SETTLE-001`     | W0   | G0   | Duas conexões concorrentes produzem um único recebimento                        |
| `INV-DLV-CLOSE-HOOK-001` | W0   | G0   | Delivery fecha `Bill` pelo serviço canônico e roda `ON_BILL_CLOSED` uma vez     |
| `PAY-WALLET-001`         | W0   | G0   | Claim, link, reversão e recompute convergem no ledger líquido                   |
| `ORD-PUBLIC-CAS-001`     | W0   | G0   | `accept/accept` e `accept/reject` materializam um único conjunto Order/Bill/KDS |
| `INV-NEGATIVE-001`       | W0   | G0   | Saldo 1 com dois consumidores dá um sucesso e saldo não negativo                |
| `RBAC-STREET-001`        | W0   | G0   | Nenhum ator concede capability que não possui; grant válido invalida sessão     |

### 1.2 `CI_PROVEN` sem aceitação — 10 itens (W1)

`subject_sha = 5630e08b` nos cinco eventos de cada um. O `GATE_EVALUATED` diz
literalmente: _"SEM aceitacao: o alvo do gate e PILOT_PROVEN e o piloto real e
parede externa do dono"_. Ou seja: a prova técnica existe e o que falta **não é
código** — o que não impede que a prova esteja vencida (§2.2).

| Capability                  | Gate alvo | Parede que impede a aceitação           |
| --------------------------- | --------- | --------------------------------------- |
| `INT-KERNEL-001`            | G2        | `BLK-DESIGN-PARTNERS-001` (piloto real) |
| `SEC-VAULT-001`             | G2        | `BLK-DESIGN-PARTNERS-001`               |
| `QA-PROVIDER-001`           | G2        | `BLK-DESIGN-PARTNERS-001`               |
| `MAIL-001`                  | G2        | `BLK-EMAIL-001` (provedor + DNS)        |
| `ONB-ASSISTED-001`          | G2        | `BLK-DESIGN-PARTNERS-001`               |
| `ONB-SELF-001`              | G2        | `BLK-BILLING-001`, `BLK-PRIVACY-001`    |
| `BILL-SAAS-001`             | G3        | `BLK-BILLING-001`, `BLK-PRICING-001`    |
| `PAY-PIX-PILOT-001`         | G2        | `BLK-PIX-001` (merchant/KYC)            |
| `EDGE-PRINT-FOUNDATION-001` | G2        | `BLK-HARDWARE-LAB-001`                  |
| `OFF-SYNC-001`              | G2        | `BLK-HARDWARE-LAB-001`                  |

### 1.3 `IMPLEMENTING` — 2 itens

Têm `CREATED → SCOPED → STARTED → EVIDENCE_ADDED` em `c2a6e78d` e **nenhum**
`GATE_EVALUATED`. Evidência anexada não é gate avaliado.

| Capability                | Onda | Gate | Por que parou                                                                                                                                                                                                                                                                                 |
| ------------------------- | ---- | ---- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `TEN-GUARD-001`           | W0   | G1   | Produção roda em `TENANT_GUARD_MODE=log` por contrato; sair de `log` é `BLK-TENANT-ENFORCE-001`. **PARCIAL**, não aberto do zero: a matriz negativa existe e o preflight de produção exige a variável declarada (`production-deploy-preflight.ts`) — o que falta é a autorização de `enforce` |
| `PAY-FINANCIAL-FLOOR-001` | W0   | G0   | Implementação e teste históricos observados em `737bb1e` (37 commits atrás); falta evidence pack same-tree no candidato                                                                                                                                                                       |

### 1.4 Sem evento no ledger — 1 item

| Capability         | Observação                                                                                                                                                                                                                                                 |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `OPS-RECOVERY-001` | Aparece em `current-state.yml` como achado crítico `OPEN`, mas **não tem nenhum evento** na RUN. Alerta humano, drenagem autorizada da DLQ e restore cronometrado são todos paredes externas (`BLK-ALERT-OWNER-001`, `BLK-DLQ-AUTH-001`, `BLK-BACKUP-001`) |

### 1.5 O restante do registry

O registry tem **101 capabilities**. As 19 acima são as que entraram nas duas
RUNs (`20260806-1118-claude-d303acc` e `20260807-0045-claude-5630e08b`). As 82
restantes nunca tiveram evento e permanecem no estado de baseline do registry —
majoritariamente `UNPROVEN`, distribuídas de W2 a W9. Reduzir uma onda a um
único estado é proibido pela regra `wave_rollup_policy`; a leitura por onda vive
em `current-state.yml` §`wave_states` e está congelada em `5630e08b`.

---

## 2. Provas VENCIDAS — a tabela que faltava

A regra é do próprio programa, e é incondicional. `MASTER_EXECUTION.md` §19.1,
regra 8: _"Evidência de outro SHA, digest, config ou ambiente é `STALE` para o
claim corrente."_ E `gates.yml` §`global_rules`: `same_sha_required: true`.

O HEAD é `9dbe043c`. **Nenhuma** das 19 provas do ledger foi produzida nele.
Logo, para o candidato de hoje, nenhuma delas está válida — e "vencida" aqui tem
um significado operacional exato:

> **Implementado e provado num SHA anterior; precisa de reexecução no candidato
> atual antes de qualquer promoção.**

Não significa que o código sumiu, nem que o defeito voltou. Significa que a
afirmação "isto está provado" perdeu o lastro, e que reafirmá-la sem reexecutar
seria dar por prova aquilo que a régua chama de `STALE`.

### 2.1 W0 — as 7 aceitações e os 2 em implementação

`Δ` é `git rev-list --count <sha>..HEAD`. A coluna de paths mede a forma **forte**
de vencimento: houve commit tocando os arquivos que o registry declara para
aquela capability.

<!-- stale-table:start -->

| Capability                | Estado no ledger | SHA da prova | Δ até o HEAD | `paths` declarados tocados desde a prova                                   | Veredito                                            |
| ------------------------- | ---------------- | ------------ | ------------ | -------------------------------------------------------------------------- | --------------------------------------------------- |
| `MNY-SEED-001`            | ACCEPTED         | `eb78ec6c`   | 30           | **5 commits** (`a621215a`, `748c147a`, `df4a47ac`, `35803ece`, `ca4c446e`) | VENCIDA por SHA **e por árvore**                    |
| `PAY-DLV-SETTLE-001`      | ACCEPTED         | `eb78ec6c`   | 30           | nenhum                                                                     | VENCIDA por SHA                                     |
| `INV-DLV-CLOSE-HOOK-001`  | ACCEPTED         | `eb78ec6c`   | 30           | **não mensurável** — o registry não declara `paths` para esta capability   | VENCIDA por SHA; forma forte indeterminada          |
| `PAY-WALLET-001`          | ACCEPTED         | `eb78ec6c`   | 30           | nenhum                                                                     | VENCIDA por SHA **e reaberta** por achado novo (§4) |
| `ORD-PUBLIC-CAS-001`      | ACCEPTED         | `eb78ec6c`   | 30           | **1 commit** (`6db1ce5e`)                                                  | VENCIDA por SHA **e por árvore**                    |
| `INV-NEGATIVE-001`        | ACCEPTED         | `eb78ec6c`   | 30           | **1 commit** (`748c147a`)                                                  | VENCIDA por SHA **e por árvore**                    |
| `RBAC-STREET-001`         | ACCEPTED         | `eb78ec6c`   | 30           | **1 commit** (`748c147a`)                                                  | VENCIDA por SHA **e por árvore**                    |
| `TEN-GUARD-001`           | IMPLEMENTING     | `c2a6e78d`   | 32           | **não mensurável** — sem `paths` no registry                               | Sem gate avaliado; evidência vencida por SHA        |
| `PAY-FINANCIAL-FLOOR-001` | IMPLEMENTING     | `c2a6e78d`   | 32           | nenhum                                                                     | Sem gate avaliado; evidência vencida por SHA        |
| `OPS-RECOVERY-001`        | — (sem evento)   | —            | —            | —                                                                          | Não há prova para vencer                            |

<!-- stale-table:end -->

Vale registrar onde isso põe a catraca: `eb78ec6c` — o SHA em que as 7
aceitações foram lavradas — está hoje a **30** commits do HEAD, cinco acima do
teto de deriva (25). Um documento ainda ancorado no SHA da aceitação já seria
reprovado. Sem exagerar o alcance disso, porém: o teto pega documento
**abandonado**, não documento **errado** — as duas coisas se confundem fácil, e
confundi-las foi o defeito registrado em §0.1.

### 2.2 W1 — as 10 `CI_PROVEN`

As dez têm `subject_sha = 5630e08b`, **17 commits** atrás do HEAD. Nesses 17
commits entrou, entre outros, `a621215a`, que sozinho mexeu em 42 arquivos,
incluindo `services/api/src/`, `prisma/schema.prisma`, uma migration nova e o
`ci.yml`.

**Nenhuma das 10 declara `paths` no registry**, então a forma forte de vencimento
não é mensurável para nenhuma delas — e, pela regra 4 de §(e) do
[README](./README.md) ("estado mais conservador vence"), a leitura correta é a
conservadora: **as 10 provas estão vencidas** e precisam de reexecução no
candidato antes de qualquer promoção. Como o alvo delas é `PILOT_PROVEN` e o
piloto é parede externa (`BLK-DESIGN-PARTNERS-001` e companhia), o vencimento não
muda a fila — mas muda o que se pode afirmar sobre elas hoje.

### 2.3 O defeito estrutural que isto expõe

`paths` está declarado em **7 das 101** capabilities do registry. Para as outras
94, a pergunta "esta prova foi invalidada por alguma mudança de árvore?" não tem
resposta computável: só sobra a distância em commits, que é a régua grosseira.

Isso não é um detalhe de preenchimento. A forma forte da regra same-SHA
(_"provas afetadas"_) precisa saber **quais arquivos** sustentam cada prova. Sem
`paths`, toda revalidação seletiva vira revalidação completa — ou, pior, vira
palavra dada. O conserto é no control plane (`capability-registry.yml`), fora
deste repositório, e por isso está registrado aqui como achado, não como tarefa
pronta para executar daqui.

---

## 3. Contradições conhecidas entre as fontes

| #   | Contradição                                                                                                                                                                                                | Quem vence e por quê                                                                                                                                                                                                                                                        |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | `current-state.yml` lista 9 `confirmed_critical_findings` com `state: OPEN`, entre eles os 7 que o ledger já tem como `ACCEPTED`                                                                           | **O ledger**, sobre o que ele afirma. Ele é hash-encadeado (`previous_event_hash`), validado e append-only; o `current-state.yml` é um snapshot materializado que não foi regravado depois da RUN. Mas veja §2: o que o ledger afirma vale para `eb78ec6c`, não para o HEAD |
| 2   | `current-state.yml` e `program.yml` declaram baseline `5630e08b`; o HEAD real é `9dbe043c` (17 commits à frente)                                                                                           | **O `git`.** Este documento usa `git rev-parse HEAD`                                                                                                                                                                                                                        |
| 3   | Os 26 manifestos de evidência apontam três SHAs diferentes, não um: `c2a6e78d` (9 manifestos), `eb78ec6c` (7) e `5630e08b` (10). A versão anterior deste diretório afirmava que os 26 apontavam `5630e08b` | **Os arquivos**, lidos um a um pelo campo `git_sha`. Nenhum dos três é o HEAD, então a conclusão de §2 não muda — mas a leitura anterior estava errada e teria mandado revalidar o lote errado                                                                              |
| 4   | 7 `ACCEPTED` no ledger × sub-itens ainda abertos no veredito da auditoria                                                                                                                                  | **Os dois estão certos, sobre coisas diferentes.** Ver §3.1                                                                                                                                                                                                                 |
| 5   | A versão anterior deste documento declarava baseline `748c147a` e listava a quota de cotação como ABERTA                                                                                                   | **O `git` e o código.** A quota entrou em `a621215a`; ver §0 e §5                                                                                                                                                                                                           |

### 3.1 Por que "7 ACCEPTED" e "sub-itens abertos" convivem

`ACCEPTED` no ledger significa: _a invariante escrita no registry, nos `paths`
declarados, foi provada no SHA do gate_. Não significa _o domínio inteiro está
correto_.

Exemplo literal. `MNY-SEED-001` declara
`paths: ["prisma/seed-floor-demo.ts", "prisma/schema.prisma"]` e a invariante
"zero DELETE antes de validar ambiente, alvo, `--reset` e confirmação". O
ledger aceitou isso — corretamente. A auditoria independente olhou os **quatro**
scripts destrutivos do diretório e achou três sem guarda. As duas afirmações
são verdadeiras ao mesmo tempo: o escopo aceito era um arquivo, o risco vivia em
quatro.

A lição fica registrada aqui porque ela se repete: **`ACCEPTED` é uma afirmação
sobre um escopo, não um selo sobre um assunto.** Quem lê o ledger tem que ler o
`paths` junto — e, quando o `paths` não existe (94 dos 101 casos), tem que ler
`ACCEPTED` como a afirmação mais estreita que ele pode ser.

---

## 4. `PAY-WALLET-001` reaberto — o achado da carteira

**Origem:** auditoria independente de 08/08/2026. **Estado aqui:** registrado
como P0 **ABERTO**; a correção está sendo escrita por outra frente e **não** está
neste HEAD.

O que este documento verificou por leitura de
`services/api/src/cash-registers/cash-wallet.service.ts` no HEAD `9dbe043c`, e
que é conferível sem executar nada:

1. **`hold()` decide numa consulta e escreve numa segunda instrução, sem
   transação e sem trava.** O `findMany` filtra por `cashRegisterId: null`,
   `reviewedOutsideCashAt: null`, `ignoredAt: null` e `walletEntry: null`; o
   `createMany` que vem depois não repete nenhuma dessas condições. O índice
   único em `paymentId` impede **duas entradas de carteira para o mesmo
   pagamento** — não impede uma entrada de carteira para um pagamento que
   ganhou outro destino entre as duas instruções. É a mesma classe de erro que
   o comentário de `settle()` descreve como "contando o MESMO dinheiro duas
   vezes no fechamento": a defesa foi escrita no lado da varredura, não no lado
   do envio para a carteira.
2. **`hold()` reporta o valor da leitura, não o da escrita.** `amountCents` é
   somado sobre `payments` (o resultado do `findMany`), enquanto o que
   efetivamente entrou é `created.count`, com `skipDuplicates: true`. O log de
   auditoria registra, portanto, um valor que pode cobrir pagamentos que não
   foram guardados. O próprio arquivo já enuncia a regra contrária em
   `withdraw()`: _"o que vale é a linha conquistada, não a linha lida"_.

O que este documento **não** fez: reproduzir a corrida sob concorrência real.
Docker/PostgreSQL local está desligado nesta máquina, então a prova executável é
do CI. Registrar o achado sem a reprodução é honesto; declará-lo fechado sem ela
não seria.

**Consequência de programa:** `PAY-WALLET-001` está em `money`, e `G0` tem
`known duplicate money` na lista de `formal_risk_acceptance_cannot_close` —
_hard stop_ que nem aceite formal de risco fecha. Enquanto o achado não for
corrigido **e** reprovado/reexecutado no candidato, a capability não volta a
`ACCEPTED`, e `G0` não fecha.

---

## 5. Quota de cotação por filial — item corrigido

A versão anterior deste diretório listava o item 13 do veredito pré-W2 ("quota
agregada no `/quote`") como **ABERTO**, com a frase "continua só `@Throttle` por
IP". Isso deixou de ser verdade 9 commits antes do HEAD. No candidato atual:

| Peça                                                                                               | Onde                                                                                                                                                                      |
| -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Teto configurável por filial                                                                       | `BranchSettings.publicQuoteHourlyCap` (`schema.prisma:962`, default 240) e migration `20260807235000_branch_settings_public_quote_hourly_cap`                             |
| Reserva atômica (um único método de escrita, para que duas requisições na borda não passem juntas) | `public-store/quote-quota.store.ts`, interface `QuoteQuotaStore.reserve`                                                                                                  |
| Contador compartilhado em Redis, com degradação explícita para memória do processo                 | mesma store; o campo `degraded` existe para que "o teto virou N vezes o configurado" apareça em métrica em vez de virar silêncio                                          |
| Recusa antes de gastar geocoder/roteador pagos                                                     | `public-store.controller.ts` (leitura do cap e chamada da quota antes da cotação)                                                                                         |
| Código de erro próprio e 503 (não 429), porque a culpa não é de quem está na tela                  | `DELIVERY_QUOTE_QUOTA_EXCEEDED` em `quote-quota.service.ts`                                                                                                               |
| Memória do token no storefront, para o cliente voltar ao endereço já cotado quando a loja estoura  | `apps/menu/src/state/quote-session.ts` + testes                                                                                                                           |
| Provas                                                                                             | `quote-quota.spec.ts`, `quote-quota.redis.integration.spec.ts`, `delivery-quote.spec.ts`, `public-store.integration.spec.ts`, `apps/menu/src/state/quote-session.test.ts` |

Commits: `a621215a` (implementação) e `b9aee140` (partida fria vazava o teto —
uma conexão para todos os chamadores).

Ressalva honesta, no mesmo espírito: a suíte de integração da quota contra Redis
real (`quote-quota.redis.integration.spec.ts`, com `jest-quote-quota-redis.json`)
**não foi executada nesta máquina** — Docker está desligado. Ela roda no CI.

---

## 6. Como regenerar

**Isto não é "um comando", e onde você está muda o que dá para fazer.** Os
passos 2, 3 e 4 leem
`//wsl.localhost/Ubuntu/home/luiz/mawall-programa-mestre-v3` — o control plane,
que **não existe no runner do CI** nem em nenhuma máquina que não a do dono. De
qualquer outro lugar dá para fazer o passo 1 (reancorar) e o passo 5 (provar
consistência); reler o ledger, não.

Essa assimetria é a razão de o gate ter passado a exigir `derived_digest`: como
trocar o `baseline_sha` é a única coisa que se pode fazer sem o control plane,
ela é a que acontece sob pressa. Reancorar move o HEAD, mover o HEAD muda todo Δ
das tabelas derivadas, e um digest idêntico com baseline diferente denuncia a
troca. **Se você não consegue rodar os passos 2 a 4, não reancore** — deixe o
`baseline_sha` antigo e deixe o gate reprovar por deriva, que é uma falha
honesta e legível, em vez de publicar um documento reapontado sem lastro.

Nenhum passo abaixo escreve no control plane externo — ele é **somente leitura**
a partir daqui.

```powershell
# 1. SHA e data reais  (roda em qualquer lugar)
git rev-parse HEAD
git log -1 --format=%cs

# 2. Estados por capability, lidos do ledger (EXIGE o control plane no WSL)
$ledger = '//wsl.localhost/Ubuntu/home/luiz/mawall-programa-mestre-v3/ledger/events/w0-run-20260806.jsonl'
node -e "const fs=require('fs');const evs=fs.readFileSync(process.argv[1],'utf8').split(/\r?\n/).filter(Boolean).map(JSON.parse);const byItem={};evs.forEach(e=>{(byItem[e.item_id]=byItem[e.item_id]||[]).push(e)});for(const [id,list] of Object.entries(byItem)){list.sort((a,b)=>a.sequence-b.sequence);const last=list.at(-1);console.log(id.padEnd(28), last.event_type.padEnd(16), (last.subject_sha||'').slice(0,8))}" $ledger

# 3. Vencimento por item: distancia da prova ate o HEAD, e churn nos paths
#    declarados. `paths` sai de capability-registry.yml (WSL).
git rev-list --count <subject_sha>..HEAD
git log --oneline <subject_sha>..HEAD -- <paths declarados>

# 4. Blockers agrupados por owner (EXIGE o control plane no WSL)
#    fonte: .../mawall-programa-mestre-v3/blockers.yml  ->  docs/program/blockers.md
#    Ao reler, atualize em blockers.md: generated_at, blockers_total e o
#    source_snapshot_sha que a FONTE declarar (ele nao e o baseline deste repo).
$blockers = '//wsl.localhost/Ubuntu/home/luiz/mawall-programa-mestre-v3/blockers.yml'
Select-String -Path $blockers -Pattern 'snapshot_sha:|^\s*-\s*id:|^\s*state:|resolution_state:|owner_role:'

# 5. Reescrever os tres arquivos e provar que ficaram consistentes.
#    O digest nao se calcula na mao: rode o gate, que imprime o valor esperado
#    quando `derived_digest` estiver defasado, e cole o valor impresso.
pnpm check:program-truth
```

Quando o control plane não estiver montado, as seções 1 a 3 permanecem válidas
como o **último estado lido** — é para isso que `ledger_run` e `generated_at`
existem no bloco de metadados acima. O que **não** permanece válido nesse caso é
qualquer afirmação de que uma prova continua vigente: essa depende do `git`, que
está sempre disponível.
