# Verdade do programa — ponto de entrada único

> **Se você tem só este repositório, leia só este arquivo.** Ele responde as seis
> perguntas do gate `G-1` (Program Truth) e diz, para cada resposta, o arquivo ou
> o comando que a sustenta. Nada aqui pede que você reconcilie narrativa de plano
> nenhum: onde duas fontes discordam, este documento diz qual vence e por quê.

```yaml
baseline_sha: 748c147ad3423581dc3357102e131e5e3336a214
generated_at: 2026-08-07
p0_total: 10
p0_open: 3
```

| Onde vive o quê                                                | Caminho                                                                                          |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| Estado derivado (SHA, capabilities por estado)                 | [`current-state.md`](./current-state.md)                                                         |
| Paredes externas, agrupadas por dono                           | [`blockers.md`](./blockers.md)                                                                   |
| Quais documentos ainda valem                                   | [`../archive/README.md`](../archive/README.md)                                                   |
| Gate que impede este diretório de envelhecer calado            | [`../../scripts/check-program-truth.mjs`](../../scripts/check-program-truth.mjs)                 |
| Control plane completo (101 capabilities, ledger, validadores) | fora do repo: `\\wsl.localhost\Ubuntu\home\luiz\mawall-programa-mestre-v3` — **somente leitura** |

O control plane mora fora do repositório de propósito: versioná-lo aqui mudaria
o SHA auditado e faria o próprio bootstrap entrar em `RECONCILE_ONLY`. O preço
disso era que quem tinha só o repositório não conseguia responder nada. Este
diretório paga esse preço trazendo o **resultado** para dentro, sem trazer a
máquina.

---

## (a) Qual é o SHA candidato

**`748c147ad3423581dc3357102e131e5e3336a214`** (`748c147a`), branch `main`, em
07/08/2026.

```powershell
git rev-parse HEAD
```

Cuidado com três respostas concorrentes que ainda circulam pelo repositório e
pelo control plane, **todas desatualizadas**:

| Fonte                                                  | SHA que ela declara     | Distância até o HEAD |
| ------------------------------------------------------ | ----------------------- | -------------------- |
| `current-state.yml` e `program.yml` (WSL)              | `5630e08b`              | 8 commits            |
| `docs/programa-mestre/entrada-externa.md`              | `d303acce`              | 24 commits           |
| Manifestos de evidência (26 arquivos, WSL)             | `5630e08b`              | 8 commits            |
| `docs/plano-paridade-consolidado.md`                   | `4fdbbbf5`              | anterior a todos     |
| `docs/auditoria-total-liberacao-9-ondas-2026-08-04.md` | `768a9373` / `693f00ba` | anterior a todos     |

**Consequência que não é cosmética:** pela regra escrita pelo próprio programa,
um commit que altera a árvore de produto torna `STALE` as provas do SHA
anterior. Os 8 commits desde `5630e08b` tocam código coberto pelos manifestos de
W1 — então as 10 capabilities `CI_PROVEN` precisam ser reexecutadas no candidato
antes de qualquer promoção. Isso não é um defeito descoberto agora; é o preço
normal de andar.

## (b) Quais P0 estão abertos

**3 de 10.** A tabela abaixo é derivada do **ledger** (`ledger/events/w0-run-20260806.jsonl`,
107 eventos hash-encadeados), não do snapshot `current-state.yml` — que ainda
lista todos como `OPEN` e por isso está errado (ver §3).

<!-- p0-table:start -->

| Capability                | Estado no ledger | Gate | O que ainda falta                                                                                                    |
| ------------------------- | ---------------- | ---- | -------------------------------------------------------------------------------------------------------------------- |
| `MNY-SEED-001`            | ACCEPTED         | G0   | — (escopo aceito: `seed-floor-demo.ts`; os outros 3 scripts destrutivos foram fechados depois, em `6db1ce5e`)        |
| `PAY-DLV-SETTLE-001`      | ACCEPTED         | G0   | —                                                                                                                    |
| `INV-DLV-CLOSE-HOOK-001`  | ACCEPTED         | G0   | —                                                                                                                    |
| `PAY-WALLET-001`          | ACCEPTED         | G0   | —                                                                                                                    |
| `ORD-PUBLIC-CAS-001`      | ACCEPTED         | G0   | — (o retry de idempotência e o job de expiração, que a auditoria achou depois, entraram em `6db1ce5e`)               |
| `INV-NEGATIVE-001`        | ACCEPTED         | G0   | —                                                                                                                    |
| `RBAC-STREET-001`         | ACCEPTED         | G0   | —                                                                                                                    |
| `TEN-GUARD-001`           | IMPLEMENTING     | G1   | Sair de `TENANT_GUARD_MODE=log`: janela de observação, critérios de abort e canary — parede `BLK-TENANT-ENFORCE-001` |
| `PAY-FINANCIAL-FLOOR-001` | IMPLEMENTING     | G0   | Evidence pack same-tree no candidato; a prova histórica é de `737bb1e`                                               |
| `OPS-RECOVERY-001`        | SEM_EVENTO       | G1   | Alerta que chega a humano, DLQ drenada sob autorização e restore cronometrado — 3 paredes externas                   |

<!-- p0-table:end -->

Nenhum dos 3 abertos é resolvível escrevendo código: dois esperam autorização
produtiva e um espera reexecução de prova no candidato.

**Como reproduzir a tabela** (o control plane é lido, nunca escrito):

```powershell
$ledger = '//wsl.localhost/Ubuntu/home/luiz/mawall-programa-mestre-v3/ledger/events/w0-run-20260806.jsonl'
node -e "const fs=require('fs');const e=fs.readFileSync(process.argv[1],'utf8').split(/\r?\n/).filter(Boolean).map(JSON.parse);const m={};e.forEach(x=>{(m[x.item_id]=m[x.item_id]||[]).push(x)});for(const[k,v]of Object.entries(m)){v.sort((a,b)=>a.sequence-b.sequence);console.log(k.padEnd(28),v.at(-1).event_type)}" $ledger
```

## (c) Qual é o próximo gate e o que ele exige

**Gate corrente: `G-1` (Program Truth). Próximo: `G0` (Money, Data and Authority).**

`G-1` tem cinco critérios. Quatro passam a existir com este diretório; o quinto
depende de um administrador:

| Critério  | Exigência                                                                                                                                           | Onde está                                                                                                 |
| --------- | --------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `G-1-C01` | `current-state` referencia HEAD/candidato e data                                                                                                    | [`current-state.md`](./current-state.md), verificado por `pnpm check:program-truth`                       |
| `G-1-C02` | Registry com IDs únicos, owner, estados, dependências, gate e próxima ação                                                                          | `capability-registry.yml` (WSL, 101 entradas) + §(b) aqui                                                 |
| `G-1-C03` | Planos históricos classificados e não competindo com o ledger                                                                                       | [`../archive/README.md`](../archive/README.md)                                                            |
| `G-1-C04` | Schema de evidence pack e política same-SHA ativos                                                                                                  | 26 manifestos em `evidence/manifests/` (WSL); a política está em §(a)                                     |
| `G-1-C05` | Estado de branch protection / reviewer / CODEOWNERS **observado**, e a ausência registrada como blocker explícito — nunca descrita como enforcement | `.github/CODEOWNERS` existe e cobre o dinheiro SaaS; a proteção **não** está ativa → `BLK-GITHUB-GOV-001` |

`G-1-C05` é a razão pela qual `G-1` não fecha sozinho. `CODEOWNERS` sem branch
protection é **advisory**: ele sugere revisor e não impede merge. O texto do
critério antecipa exatamente esse erro de leitura.

`G0` exige, além das 8 capabilities de dinheiro/dado/autoridade, oito critérios
com três categorias de _hard stop_ que nem aceitação formal de risco pode
fechar: `known duplicate money`, `cross-tenant disclosure` e
`unrecoverable destructive data path`. Fonte: `gates.yml`.

## (d) O que depende de humano ou provider

**20 blockers, 9 grupos de dono.** A lista completa, agrupada por quem age, está em
[`blockers.md`](./blockers.md). O resumo do caminho crítico:

| Prioridade | Blocker                   | O que destrava                                                                         | Custo/ação                                                     |
| ---------- | ------------------------- | -------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| 1          | `BLK-GITHUB-GOV-001`      | **Nada sai de `LOCALLY_PROVEN` sem isto.** Fecha `G-1-C05` e `G1-C08`                  | GitHub Pro (~US$ 4/mês) ou repo público, e habilitar o ruleset |
| 2          | `BLK-ALERT-OWNER-001`     | Efeito dominó: destino humano de alerta → drill → janela de observação do tenant guard | Escolher canal/destino e aprovar a janela                      |
| 3          | `BLK-TENANT-ENFORCE-001`  | Único caminho de `TEN-GUARD-001` para `G1`                                             | Autorizar `log → enforce` com critérios de abort e canary      |
| 4          | `BLK-BACKUP-001`          | `G1-C06` é _hard stop_: sem restore medido não há `PILOT_READY`                        | Provider de backup externo/PITR e janela de drill              |
| 5          | `BLK-DLQ-AUTH-001`        | `G1-C04`; a ferramenta está pronta e provada contra DLQ falsa                          | Janela de 30–60 min + comandante do incidente                  |
| 6          | `BLK-DESIGN-PARTNERS-001` | 15 capabilities, incluindo as 10 `CI_PROVEN` de W1 que esperam piloto                  | Recrutar 3–5 restaurantes; 1 unidade piloto                    |

## (e) Que prova muda cada estado

A régua é a do `MASTER_EXECUTION.md` §3.4. Ela existe para que "está pronto" não
seja uma opinião:

| De → para                               | A prova que move                                                         | Quem pode                                        |
| --------------------------------------- | ------------------------------------------------------------------------ | ------------------------------------------------ |
| `IMPLEMENTING → LOCALLY_PROVEN`         | Teste determinístico reproduzível na máquina, no mesmo tree              | `EXECUTOR`                                       |
| `LOCALLY_PROVEN → ADVERSARIALLY_PROVEN` | Refutação em sessão independente, read-only, tentando quebrar o critério | `REFUTER` (nunca a mesma sessão que implementou) |
| `ADVERSARIALLY_PROVEN → CI_PROVEN`      | Check obrigatório verde no **SHA candidato**, com artefatos verificáveis | `CI_VERIFIER`                                    |
| `CI_PROVEN → PILOT_PROVEN`              | Jornada real numa unidade real, reconciliada                             | `BUSINESS_OWNER` + `OPERATIONS_OWNER`            |
| `PILOT_PROVEN → ACCEPTED`               | Evidência same-SHA + revisão independente + obrigações do perfil         | `RELEASE_STEWARD`                                |

Quatro regras que decidem discussão:

1. **`skipped` não é sucesso** (`gates.yml`: `skipped_is_success: false`). Um
   check que não executou não aprovou nada.
2. **Same-SHA é obrigatório.** Commit que altera a árvore torna `STALE` as
   provas afetadas do tree anterior.
3. **`ACCEPTED` é sobre um escopo, não sobre um assunto.** Ele afirma a
   invariante escrita no registry, nos `paths` declarados — nada além. Ler o
   `paths` junto do estado é obrigatório; ver [`current-state.md` §2.1](./current-state.md#21-por-que-7-accepted-e-sub-itens-abertos-convivem).
4. **Estado mais conservador vence** quando duas provas válidas divergem.

## (f) Quais documentos são históricos

`restaurant-os/docs/` tem mais de 50 arquivos e vários **planos** com baselines
mutuamente incompatíveis. O índice explícito — cada documento marcado `VIGENTE`
ou `HISTÓRICO`, com o baseline que ele declara — está em
[`../archive/README.md`](../archive/README.md).

Regra de precedência, do mais forte para o mais fraco:

1. o **ledger** do control plane (hash-encadeado, append-only);
2. **este diretório** (`docs/program/`), derivado do ledger e do `git`;
3. `current-state.yml` / `capability-registry.yml` (snapshots, envelhecem);
4. runbooks operacionais (`deploy-railway.md`, `dlq-runbook.md`, …) — vigentes
   para _como fazer_, mudos sobre _estado do programa_;
5. planos e auditorias datados — **históricos**: contexto e evidência, nunca
   decisão.

Nenhum arquivo foi movido: mover quebraria links dentro e fora do repositório.
A marcação vive no índice e num cabeçalho de uma linha no topo de cada
documento histórico.

---

## 2. O gate que mantém isto honesto

```powershell
pnpm check:program-truth
```

Ele reprova em dois casos:

- **Âncora podre.** `current-state.md` declara `baseline_sha`; o gate exige que
  o commit exista no histórico, seja ancestral do HEAD e esteja no máximo **50
  commits** atrás.
- **Documento que se contradiz.** O README declara `p0_total` e `p0_open` no
  bloco de metadados; o gate conta a tabela de §(b) e reprova se os números não
  baterem com ela.

**Por que não `baseline_sha == HEAD`:** um gate assim reprovaria todo commit que
não reescrevesse o documento, inclusive um typo de CSS. Alarme que sempre toca é
igual a não ter alarme, e o desfecho previsível seria alguém apagar o step. O
documento declara o SHA do último **rebaseline deliberado** e o gate mede
distância. O raciocínio completo, e a calibração dos 50, estão no cabeçalho de
[`scripts/check-program-truth.mjs`](../../scripts/check-program-truth.mjs).

Roda no CI junto dos outros `check:*` (`.github/workflows/ci.yml`). O checkout
usa `fetch-depth: 100` porque um clone raso não teria o commit do baseline e o
gate acusaria o documento por um defeito do clone.

---

## 3. O ledger discorda do snapshot — e do veredito

Três divergências reais, documentadas em vez de maquiadas.

### 3.1 Ledger × `current-state.yml`

`current-state.yml` (linhas 181–241) lista **9** achados críticos com
`state: OPEN`. O ledger, na mesma pasta, tem **7 `ACCEPTED`** para 7 deles.

**O ledger vence.** Ele é hash-encadeado (`previous_event_hash` ligando 107
eventos), append-only e validado; o `current-state.yml` é um snapshot
materializado que ninguém regravou depois da RUN. O snapshot não está mentindo
por má-fé — ele simplesmente parou em 07/08 07:29Z e a RUN continuou.

### 3.2 Ledger × veredito da auditoria

O veredito diz que `P0-04` tem 2 sub-itens não feitos e que `P0-01/05/06` têm 6
parciais, enquanto o ledger tem essas capabilities como `ACCEPTED`. **Os dois
estão certos**, e a razão importa mais que a contradição:

`ACCEPTED` afirma a invariante do registry nos `paths` declarados. `MNY-SEED-001`
declarava `paths: ["prisma/seed-floor-demo.ts", "prisma/schema.prisma"]`. A
auditoria olhou os **quatro** scripts destrutivos do diretório e achou três sem
guarda. Escopo aceito: um arquivo. Risco real: quatro.

Isso não invalida o ledger — invalida a leitura preguiçosa dele. Por isso a
regra 3 de §(e) virou texto normativo aqui.

### 3.3 Veredito × HEAD atual

O veredito foi medido em `a65a8a70`. Os 4 commits seguintes fecham a maior parte
da lista, o que **não** está refletido em nenhuma outra fonte. Ver §4.

---

## 4. Reconciliação com o veredito da auditoria, item a item

Numeração da §3a do veredito pré-W2. "Fechado" significa _código e prova existem
no HEAD_, não _aceito por gate_.

| #   | Item do veredito                               | No HEAD `748c147a`                                               | Prova                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| --- | ---------------------------------------------- | ---------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Testes de `apps/menu` no CI                    | **Fechado**                                                      | `.github/workflows/ci.yml:153`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| 2   | Node pinado no CI                              | **Fechado**                                                      | `ci.yml:96` e `security.yml:207` = `22.23.1`; divergência agora reprova em `check:deploy-contract`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| 3   | CODEOWNERS de dinheiro SaaS                    | **Fechado como arquivo, advisory como efeito**                   | `.github/CODEOWNERS:27-38`; sem branch protection não impede merge (`BLK-GITHUB-GOV-001`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| 4   | Escalonamento no Alertmanager                  | **Fechado**                                                      | `deploy/observability/alertmanager/alertmanager.yml` com sub-rotas por `severity`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| 5   | Dead-man switch                                | **Fechado**                                                      | `prometheus/alerts.yml` (`Watchdog`) + receiver `heartbeat-watchdog`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| 6   | Ticket público nunca vira `EXPIRED`            | **Fechado**                                                      | `public-order-expiry.service.ts` + `public-order-inbox-expiry.spec.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| 7   | Retry de idempotência devolve token morto      | **Fechado**                                                      | `public-order-idempotent-retry.spec.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| 8   | Autoridade única de COGS                       | **Fechado**                                                      | `services/api/src/costing/cogs.ts` + `cogs-authority.spec.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| 9   | Congelar receita e timing no pedido            | **Fechado**                                                      | `order-item-cost-snapshot.integration.spec.ts`, `stock-consumption-snapshot.spec.ts` + 2 migrations                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| 10  | Separar sangrar de fechar caixa                | **Fechado**                                                      | `cash-authority.ts`, `cash-movement-authority.guard.ts`, `cash-register-duty-segregation.integration.spec.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| 11  | Matriz negativa por papel                      | **Fechado**                                                      | `auth/rbac-catalog.ts` + `role-negative-authority.spec.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| 12  | Seeds destrutivos sem gate                     | **Fechado**                                                      | `database/reset-target-gate.ts` aplicado a 6 scripts + `destructive-scripts.spec.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| 13  | Quota agregada no `/quote`                     | **ABERTO**                                                       | Continua só `@Throttle` por IP (`public-store.controller.ts:161`). Ganhou recusa antes do geocoder quando a loja não entrega — reduz o desperdício, não cria teto por filial                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| 14  | Validação **financeira** no drill de restore   | **PARCIAL — o SQL agora é executado; o drill ponta a ponta não** | Provado: `scripts/lib/financial-fingerprint.mjs` (37 tabelas, 72 colunas de centavos, recorte por status/método/tipo, digest linha a linha, tolerância zero) e, desde 08/08/2026, um teste de integração que **executa** o SQL gerado contra o `postgres:16-alpine` do CI — escreve duas contas do mesmo tenant, troca os `totalCents` e afirma que contagem e somas não mudam enquanto o digest muda (`scripts/tests/integration/financial-fingerprint.pg.test.mjs`, `ci.yml`). Antes disso nenhuma linha dos ~15 KB de SQL tinha rodado, e o teste citado como prova vermelha trocava o campo `digest` na mão. Catraca `check:recovery-coverage` no CI impede coluna `*Cents` nova nascer fora do drill. **Não executado**: o restore drill completo (dump + restore em banco descartável + comparação) exige Docker/PostgreSQL local, desligado nesta máquina |
| 15  | Drill de backup atualizado + rollback ensaiado | **PARCIAL — o executável existe, a execução não**                | Provado: planejador de rollback classifica os 1.637 comandos das 178 migrations sem nenhum "desconhecido" (130 voltam por SQL, 48 só por restore) e deriva o inverso de **cada ação** de um `ALTER TABLE` multi-ação — o defeito corrigido em 08/08/2026, que deixava 13 migrations com down de 1 de 12 colunas; `deploy plan` pergunta às origens qual SHA está publicado em vez de assumir o HEAD, e recusa rollback de artefato quando há migration na janela; as duas recusas de segurança do `migration execute`; auditoria `db:drill:audit` mede a defasagem (drill de 13/07 sobre 40 de 178 migrations). **Não executado**: restore drill e rollback de migration exigem PostgreSQL (Docker desligado); rollback de deploy exige janela do dono. RPO/RTO medidos × desconhecidos em `docs/recuperacao-rpo-rto.md`                                         |
| 16  | pt-BR / en-US em smoke                         | **Fechado no gate, dívida aberta no código**                     | Jornada roda duas vezes por idioma (`check-web-journey-smoke.mjs:57`) e falha se o catálogo do segundo idioma não for aplicado. A catraca ainda conta 2.652 acentos hardcoded em 60 arquivos (era 2.677/61)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| 17  | Jornada em navegador                           | **Fechado, ainda `soft`**                                        | `check-web-journey-smoke.mjs` (2.325 linhas) no agregador; roda e reporta, ainda não reprova                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| 18  | Estado vazio                                   | **Fechado**                                                      | Cenário `empty` na jornada: o vazio aparece e não é `role="alert"`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| 19  | Firefox                                        | **Fechado, ainda `soft`**                                        | `check-web-firefox-smoke.mjs` + provisionamento explícito em `ci.yml:178`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| 20  | Sonda de SHA publicado                         | **Fechado como sonda informativa, por desenho**                  | `check-published-sha.mjs`; não bloqueia porque o CI julga um commit e o deploy é um fato posterior — bloquear transformaria deriva de deploy em bloqueio de deploy                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| 21  | `configFingerprint` em web e menu              | **Fechado**                                                      | `public-config-fingerprint.mjs` nos dois apps                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| 22  | Todo o G-1                                     | **Fechado por este diretório**                                   | `docs/program/`, `docs/archive/README.md`, `check-program-truth.mjs`. Board: §5                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| 23  | Gate de redação de PII                         | **Fechado**                                                      | Contrato das chaves redigidas em `check-operations-contract.mjs`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |

**Placar honesto:** 20 dos 23 fechados no código, 3 abertos (13, 14, 15) — todos
os três na família backup/restore/quota, nenhum deles bloqueado por terceiro. O
14 e o 15 dividem a mesma linha divisória, e ela é deliberada: o executável está
provado (inclusive com SQL rodando contra PostgreSQL no CI), a **execução ponta
a ponta** — dump real, restore, rollback cronometrado — não. Fechar um dos dois
sem essa execução seria apostar que o caminho completo funciona de primeira.
Dois dos fechados (17 e 19) rodam como `soft` e ainda não reprovam o CI; a
promoção é apagar o campo `soft` em `scripts/check-web-quality.mjs` depois do
primeiro `PASS` verde no CI.

---

## 5. Issues que deveriam existir no board

`gh issue list --state all` devolve `[]`: **o board está vazio**. Criar issues
no GitHub é escrita no repositório remoto e depende de decisão do dono — então
o conteúdo mora aqui, pronto para copiar, e o board deixa de ser pré-requisito
para a informação existir.

Uma issue por blocker, 20 no total. Título e corpo curto; o detalhe completo
(ação humana exata, evidência que fecha, gates afetados) está em
[`blockers.md`](./blockers.md).

| #   | Título                                                                           | Corpo curto                                                                                                                                                                                                                                                                   |
| --- | -------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | `BLK-GITHUB-GOV-001` — Habilitar branch protection em `main`                     | Sem ruleset, nenhuma capability sai de `LOCALLY_PROVEN`, `CODEOWNERS` é advisory e push direto continua possível. Ação: assinar GitHub Pro (ou tornar o repo público) e habilitar proteção + required checks. Fecha `G-1-C05` e `G1-C08`. Dono: administrador do repositório. |
| 2   | `BLK-ALERT-OWNER-001` — Definir destino humano de alerta e escala on-call        | Regra e UI não provam que um humano recebe o alerta. Ação: escolher canal/destino, severidades e política de escalonamento; aprovar janela do drill. Destrava collector em produção, drill de alerta e a janela de observação do tenant guard. Dono: Owner/SRE.               |
| 3   | `BLK-TENANT-ENFORCE-001` — Autorizar `log → enforce` do tenant guard             | Produção roda em `TENANT_GUARD_MODE=log` por contrato; violação detectada ainda entrega dado. Ação: revisar violações, aprovar canary por tenant/filial e change JIT com critérios de abort. Fecha `G1-C05`. Dono: Security/SRE/Owner.                                        |
| 4   | `BLK-BACKUP-001` — Contratar backup externo/PITR e autorizar drill de restore    | RPO medido hoje é de ~15 dias e crescendo; RTO nunca exercitado. `G1-C06` é _hard stop_. Ação: selecionar provider, definir retenção/custódia e autorizar janela isolada com observer nomeado. Dono: Owner/Infrastructure Provider.                                           |
| 5   | `BLK-DLQ-AUTH-001` — Autorizar janela de drenagem da DLQ real                    | Ferramenta completa (fencing Redis CAS, journal, resume) provada contra DLQ falsa. Ação: aprovar change record por classe/lote após diagnóstico read-only; 30–60 min + hosts efetivos. Fecha `G1-C04`. Dono: Incident Commander/Owner.                                        |
| 6   | `BLK-DESIGN-PARTNERS-001` — Recrutar 3–5 design partners e 1 unidade piloto      | 15 capabilities esperam operador real, incluindo as 10 `CI_PROVEN` de W1 cujo alvo é `PILOT_PROVEN`. Ação: recrutar grupo regional e assinar desenho de piloto/medição. Dono: Founder/Product/Sales.                                                                          |
| 7   | `BLK-IFOOD-001` — Concluir homologações Order/Logistics/Financial do iFood       | Adapter amplo e sandbox prontos; homologação e merchant real não têm substituto técnico. Ação: abrir/continuar processo Developer iFood, fornecer IDs/escopos no cofre e expor endpoint HTTPS. Dono: Integrations/Business Owner.                                             |
| 8   | `BLK-MAPBOX-001` — Emitir tokens Mapbox restritos e decidir licença de geocoding | Frontend só pode receber `pk.*` com restrição de URL; persistência permanente de geocoding é decisão de licença e custo. Ação: criar/rotacionar tokens e escolher a política. Dono: Owner/Platform.                                                                           |
| 9   | `BLK-PIX-001` — Escolher provider Pix e concluir KYC                             | Cobrança e refund reais dependem de merchant. Ação: confirmar provider/rail, concluir KYC e configurar credencial no cofre; definir política de tarifa/limite/refund. Dono: Owner/Finance/Payments.                                                                           |
| 10  | `BLK-BILLING-001` — Aprovar packaging e provider de cobrança SaaS                | Regras alteram contrato, receita e experiência. Ação: aprovar provider, planos, trial, preço, dunning, nota de serviço e política de suspensão; alinhar contador/jurídico. Dono: Business/Finance.                                                                            |
| 11  | `BLK-EMAIL-001` — Selecionar provider de e-mail e autorizar DNS                  | SPF/DKIM/DMARC e reputação exigem domínio real; hoje convite e reset são entregues à mão. Ação: escolher SES/Resend/equivalente e autorizar os registros DNS. Dono: Owner/Platform.                                                                                           |
| 12  | `BLK-META-001` — Decidir rota WhatsApp (Cloud API ou BSP) e iniciar verificação  | Templates, número e Business Verification dependem da Meta/BSP. Ação: escolher rota, iniciar verificação e aprovar finalidade/consentimento + DPA. Dono: Owner/Marketing/Privacy.                                                                                             |
| 13  | `BLK-FISCAL-001` — Selecionar provider fiscal e a primeira UF/regime             | Regra e homologação variam por UF/regime/documento e exigem responsabilidade profissional. Ação: escolher provider/especialista e definir ambiente de homologação; certificado A1 só em custódia segura. Dono: Owner/Contador.                                                |
| 14  | `BLK-TEF-001` — Escolher rail de TEF e obter kit de homologação                  | Venda, cancelamento, NSU e recovery precisam de pinpad físico e certificação do adquirente. Ação: decidir Stone/SiTef/PayGo e disponibilizar device + lab. Dono: Owner/Payments/Hardware Partner.                                                                             |
| 15  | `BLK-CARD-001` — Aprovar provider de cartão e escopo PCI                         | Responsabilidade financeira e credenciais pertencem ao provider/owner. Ação: aprovar provider e hosted checkout/fields, concluir KYC e registrar escopo PCI. Dono: Owner/Payments/Legal.                                                                                      |
| 16  | `BLK-MARKETPLACE-002` — Escolher o segundo marketplace só após iFood estável     | APIs e capabilities não devem ser presumidas; a ordem depende de demanda e acesso. Ação: obter readiness D3 de um provider (Keeta/99Food/outro) antes de iniciar adapter. Dono: Business/Integrations.                                                                        |
| 17  | `BLK-HARDWARE-LAB-001` — Montar device lab mínimo                                | Emulação não prova driver, papel, corte, reconexão nem acessibilidade física. Ação: definir a matriz mínima a partir dos design partners e inventariar o lab. Bloqueia 7 capabilities. Dono: Owner/Customer Operations.                                                       |
| 18  | `BLK-PRICING-001` — Aprovar oferta, mensalidade, limites e suporte               | Preço e risco comercial são decisão de negócio, e 11 capabilities dependem dele. Ação: aprovar as hipóteses de packaging numa planilha versionada. Dono: Founder/Business.                                                                                                    |
| 19  | `BLK-PRIVACY-001` — Nomear responsável e aprovar matriz de tratamento            | Bases legais, retenção, DPA/suboperadores e fluxo de direitos são decisão humana; 15 capabilities dependem. Ação: nomear responsável e aprovar a matriz por dado/finalidade. Dono: Owner/Legal/Privacy.                                                                       |
| 20  | `BLK-PENTEST-001` — Contratar pentest autenticado independente                   | Scanner interno não substitui pentest; `G6-C03` exige zero crítico/alto não aceito. Ação: contratar auditor, aprovar escopo, janela e rules of engagement. Dono: Owner/Security.                                                                                              |

Além dos 20, três issues de trabalho interno que a auditoria deixou em aberto e
que **não** dependem de ninguém (§4, itens 13–15):

| #   | Título                                           | Corpo curto                                                                                                                                                                                    |
| --- | ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 21  | Teto de cotação por filial no `/quote` público   | O endpoint que gasta Mapbox tem só `@Throttle` por IP (20/10min). IPs distribuídos queimam a conta da loja. Adicionar quota agregada por filial/janela, com recusa antes do geocoder.          |
| 22  | Validação financeira no drill de restore         | O drill compara contagem de tabelas/tenants/usuários e passa com valor corrompido se o número de linhas bater. Reconciliar somas de `Bill`, `Payment` e `CashRegister` entre origem e restore. |
| 23  | Recriar o drill de backup e cronometrar rollback | `scripts/backup-restore-drill.mjs` é citado na remediação e não existe. Último drill: 13/07 sobre 40 migrations; `main` tem 175. Rollback de deploy e de migration nunca foram cronometrados.  |
