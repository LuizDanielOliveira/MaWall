# Recuperação: RPO, RTO e ensaios de rollback

> **Regra deste documento:** nenhum número aqui é estimativa. Cada linha é
> **MEDIDO** (com a data, o comando e o artefato que a produziu) ou
> **DESCONHECIDO** (com o motivo exato e o que falta para medir). Um RTO
> estimado vira promessa durante um incidente, e promessa quebrada em incidente
> custa mais que não ter número nenhum.

Última auditoria automática: rode `pnpm db:drill:audit` — ele recalcula tudo o
que está nas tabelas abaixo a partir dos artefatos reais e falha quando a
evidência vence.

> **09/10/2026 — onde o auditor lê.** Desde setembro os relatórios de
> produção são versionados em `docs/releases/evidence/`, e o auditor só lia
> `docs/releases/*.json`: dizia que a evidência mais nova era a de 21/08
> (vencida) com o restore de produção de 23/09 (schema 256, `VERIFIED`, 444
> métricas) no repositório. Agora lê as duas pastas
> (`PRODUCTION_EVIDENCE_DIRECTORIES`), e o teste
> `scripts/tests/recovery-readiness-evidence-location.test.mjs` amarra isso ao
> roteiro [`runbooks/blk-backup-001-fechamento.md`](runbooks/blk-backup-001-fechamento.md).
> Em 09/10 ele mede o RPO/RTO de produção pelo restore de 23/09 (vale até
> 23/10) e reprova "256 de 296 migrations exercitadas" até o restore do
> schema 296 daquele roteiro.

---

## 1. Estado medido em 29/08/2026

> **O que mudou nesta revisão.** As duas linhas de **produção** abaixo diziam
> `DESCONHECIDO` com o motivo "Railway exige plano Pro". Esse motivo descrevia
> o mundo de **14/07/2026** e ficou para trás: o backup de produção deixou de
> depender do plano da Railway quando o serviço próprio (`services/db-backup`)
> passou a escrever no R2, cifrado com `age` — e em **21/08/2026** um restore
> de produção foi executado, do R2 até um banco isolado, com o dinheiro
> conferido. O documento continuou dizendo `DESCONHECIDO` por oito dias sobre
> uma coisa que já tinha sido medida, e `pnpm db:drill:audit` continuou
> concordando com ele porque **só sabia abrir `artifacts/backups`**.
>
> As duas pontas foram corrigidas: os números abaixo são os medidos, e o
> auditor passou a ler as evidências REL-00 versionadas em `docs/releases/`
> (com prazo de validade de 30 dias — ver §1.1).

### RPO — quanto dado se perde

| Escopo                                     | Valor                | Como foi obtido                                                                                                                                                                                                                                                  |
| ------------------------------------------ | -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Backup lógico local (`artifacts/backups/`) | **20 dias — MEDIDO** | Dump mais novo é `restaurant-os-2026-08-09T06-16-44-242Z-70eaede7.dump`; idade calculada por `pnpm db:drill:audit`                                                                                                                                               |
| Backup de **produção**                     | **13,68 h — MEDIDO** | `docs/releases/rel-00-restore-drill-20260821.json`: distância entre o fim do backup (`2026-08-21T06:15:26Z`) e o fim do restore verificado (`2026-08-21T19:56:32Z`). O backup em si foi conferido em `rel-00-backup-verify-2026-08-21.json` (12,66 h, teto 30 h) |
| Cópia fora do provedor                     | **EXISTE — R2**      | `mawall-production/daily/...dump.age` no Cloudflare R2, cifrado com `age` (recipiente `sha256:ca47081342d7b39b875be926`). Fora da Railway, portanto sobrevive à perda da conta do provedor                                                                       |

O RPO local de 20 dias **não é uma política**: é o intervalo desde o último
backup feito à mão nesta máquina. Quem tem política é o de produção — diário,
pelo serviço `db-backup`.

### RTO — quanto tempo até voltar

| Cenário                                               | Valor                                | Como foi obtido                                                                                                                                                                                                      |
| ----------------------------------------------------- | ------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Restore lógico local (dump de 3,5 MB, 178 migrations) | **45.064 ms — MEDIDO em 09/08/2026** | `restaurant-os-2026-08-09T06-16-44-242Z-70eaede7.dump.drill.json`. Validou dinheiro (332 métricas), mas cobre 178 das 232 migrations de hoje                                                                         |
| Restore em **produção**                               | **34.300 ms — MEDIDO em 21/08/2026** | `docs/releases/rel-00-restore-drill-20260821.json`: 34,3 s do início ao veredito, dos quais 26,04 s de dados. 210 migrations, 1.410 entradas no `restore list`, impressão digital financeira batendo em 371 métricas |
| Restore em produção **no schema de hoje**             | **DESCONHECIDO**                     | O ensaio de 21/08 cobriu 210 migrations; a árvore tem 232. As 22 restantes nunca voltaram de um backup — é o que `pnpm db:drill:audit` reprova hoje                                                                  |
| Rollback de **migration**                             | **453 ms — MEDIDO**                  | `artifacts/rollback/migration-rollback-drill-*.json`                                                                                                                                                                 |
| Rollback de **deploy**                                | **DESCONHECIDO**                     | Nunca executado. Exige acesso ao painel/CLI da Railway (§5)                                                                                                                                                          |

### 1.1 Por que a evidência REL-00 tem prazo

`docs/releases/rel-00-restore-drill-20260821.json` vai continuar dizendo
`"status": "VERIFIED"` para sempre — arquivo nenhum sabe que o mundo andou. É
exatamente o defeito que criou este documento, só que uma camada acima: antes
era o `.drill.json` local de 13/07 sustentando um programa sobre 40 migrations;
agora seria um relatório de produção sustentando um programa sobre um schema
que já mudou.

Por isso `scripts/check-recovery-readiness.mjs` aceita a evidência REL-00
**com teto de 30 dias** — o mesmo do drill local, porque a evidência de
produção é mais **forte**, não mais **durável**. Passado o prazo, RPO e RTO de
produção voltam a `DESCONHECIDO` com o motivo escrito, e o auditor volta a
medir a cobertura pelo ensaio local. A regra está provada em
`scripts/tests/recovery-readiness-evidence.test.mjs`, com o relógio injetado —
o vencimento é testado sem esperar 31 dias.

### Reversibilidade das migrations — medido em 08/08/2026

| Medida                                         | Valor                                      |
| ---------------------------------------------- | ------------------------------------------ |
| Migrations no repositório                      | **178**                                    |
| Ações SQL classificadas                        | **1.637**                                  |
| Migrations que voltam por SQL derivado         | **130**                                    |
| Migrations que só voltam por restore           | **48**                                     |
| Ações sem classificação                        | **0**                                      |
| `ADD COLUMN` com `DROP COLUMN` par no rollback | **115 de 115**                             |
| Migrations nunca exercitadas em um restore     | **138** (178 de hoje − 40 do último drill) |

Produzido por `pnpm check:recovery-contract` (roda no CI, e reimprime esses
números a cada execução — se a tabela acima divergir da saída do comando, a
saída do comando é que vale). As 48 irreversíveis são, quase todas, migrations
com `INSERT`/`UPDATE` de backfill: nenhum SQL derivado desfaz uma escrita de
dado.

> **A contagem subiu de 1.469 para 1.637 em 08/08/2026, e isso é um conserto,
> não crescimento.** O Prisma emite rotineiramente
> `ALTER TABLE "X" ADD COLUMN "a" ..., ADD COLUMN "b" ...` como **um** comando,
> e o classificador só enxergava a primeira ação. Resultado medido: **13
> migrations reais** saíam classificadas `REVERSIVEL` com um `.down.sql` que
> derrubava 1 de 12 colunas — e que ainda apagava a linha de
> `_prisma_migrations`, de modo que o `migrate deploy` seguinte reaplicava o
> forward inteiro e estourava com `column already exists` (42701) na segunda
> coluna. Banco em estado de migration falha, com o operador achando que voltou.
> As piores: `20260711123000_delivery_settlement_round_trip` (1 de 12),
> `20260710120000_unify_order_channels` (1 de 9),
> `20260801200000_channel_shipping_external_order` (1 de 9) e
> `20260807220000_order_item_cogs_and_recipe_snapshot` (1 de 5, incluindo a
> coluna de dinheiro `unitCostSnapshotCents`). O corpo do `ALTER TABLE` agora é
> quebrado em uma ação por entrada antes de classificar, e o total de
> `DROP COLUMN` emitidos passou de **65 para 115**. Um teste do corpus conta o
> texto bruto do forward — não o classificador, que concordaria consigo mesmo —
> e reprova se qualquer `ADD COLUMN` ficar sem par.

---

## 2. O que mudou na validação do restore

Até 07/08/2026 o drill comparava **cinco contagens** — tabelas, migrations,
tenants, usuários, eventos. Nenhuma delas é dinheiro. Um restore que devolvesse
todas as linhas com `totalCents` truncado, `paidCents` zerado ou valores
trocados entre duas contas passava com `"result": "passed"`, porque o número de
linhas continuava idêntico.

O veredito agora é **financeiro**, com **tolerância zero**:

- **48 tabelas** e **123 colunas de dinheiro** somadas (medido por
  `pnpm check:recovery-coverage` em 29/09/2026: 119 de centavos e quatro
  **equivalentes a dinheiro** declaradas à mão em
  `MONEY_EQUIVALENT_COLUMNS`: os pontos do clube da Loja App v5 —
  `StoreCustomerAccount.pointsBalance`, `LoyaltyLedgerEntry.deltaPoints` — e a
  nota pública materializada — `BranchSettings.publicRatingSum/Count`),
  comparadas como texto (nunca como número — soma em centavos passa de 2^53 e
  `JSON.parse` perderia precisão em silêncio);
- **recorte por estado** (`status`, `method`, `type`, `kind`, `mode`): contagem
  e soma por bucket, porque "o total bate mas todo `PAID` virou `OPEN`" é um
  restore quebrado com soma intacta;
- **digest md5 linha a linha** sobre (escopo, identidade, centavos): somas iguais
  não provam linhas iguais — trocar `totalCents` entre duas contas do mesmo
  tenant preserva a soma e destrói as duas;
- **presença de tabela** comparada antes das somas, para que uma tabela ausente
  vire divergência numerada em vez de erro de SQL.

O relatório aponta a **primeira divergência com o número da linha**:

```
PRIMEIRA DIVERGENCIA: linha 118 - Bill.sum_totalCents
  origem     : 128450
  restaurado : 128400
  delta      : -50 centavos
```

Ele é gravado ao lado do dump como `<dump>.financial-report.txt`, e o resumo
entra no `.drill.json` (`version: 3`, campo `financialValidation`). Um
`.drill.json` **sem** `financialValidation` é anterior a esta mudança e provou
apenas que as linhas voltaram.

### De onde vem a referência (corrigido em 08/08/2026)

A primeira versão lia a impressão digital da **origem ao vivo, depois** que o
restore terminava. Isso comparava o arquivo — instante T, fixado pelo
`pg_dump --serializable-deferrable` — com o banco de **agora**, T+Δ. Qualquer
escrita na janela (um pedido, um pagamento, um movimento de caixa) mudava
`rows`, `sum_*` e o `digest`, e com tolerância zero o veredito saía
`RESTORE REPROVADO. O backup nao reproduz o dinheiro da origem` para um backup
íntegro. Numa máquina de dev parada isso nunca aparece; num banco com tráfego o
drill reprovaria **sempre**, e a reação previsível a um gate que grita lobo é
desligá-lo.

Hoje:

- `pnpm db:backup` lê a impressão digital **antes e depois** do `pg_dump` e só
  grava a referência no manifesto quando as duas leituras são idênticas — prova
  de que o dinheiro não mudou durante a janela em que o dump escolheu o seu
  instante. Se houve escrita, o manifesto sai com
  `financialReference.status: "instavel"` e **sem** número: a resposta honesta é
  "não sei", nunca um número errado;
- o drill compara o restaurado contra a referência do **manifesto daquele
  dump**, nunca contra uma leitura nova. Isso também transforma o drill num
  detector de bit rot de verdade;
- a leitura financeira **não pode matar o backup**. Antes, um schema local atrás
  do HEAD fazia `pnpm db:backup` sair com erro depois de já ter escrito o
  `.dump`, deixando um arquivo órfão sem manifesto. Agora ela é não-bloqueante e
  a sonda de presença pergunta **colunas** (`information_schema.columns`), não
  tabelas: `BranchSettings` sem `publicOrderMinTotalCents` (que só chega em
  `20260728023003`) ou `OrderItem` sem `unitCostSnapshotCents`
  (`20260807220000`) viram métrica `~ausente~` — divergência numerada — em vez
  de `column ... does not exist`;
- um dump **sem** referência (todos os anteriores a esta mudança) não recebe
  veredito financeiro inventado. O drill exige `--structure-only` para rodar
  assim, grava `result: "estrutura-apenas"` e diz em voz alta que não provou
  dinheiro nenhum.

**A catraca que impede o furo de voltar:** `pnpm check:recovery-coverage` (no
CI) lê o `schema.prisma` e reprova se qualquer coluna `*Cents` estiver fora do
contrato de `scripts/lib/financial-fingerprint.mjs`. Não existe lista de
exceção.

---

## 3. Drill de restore — comando exato

Requer **Docker Desktop ativo** (o script recusa qualquer `DATABASE_URL` que não
seja o Compose local, para nunca tocar em banco externo).

```powershell
cd restaurant-os
pnpm infra:up                 # sobe postgres + redis
pnpm --filter api db:migrate:deploy   # garante as 178 migrations no banco local
pnpm db:backup:drill          # dump novo + restore em banco descartável + validação financeira
```

Para exercitar um dump que já existe:

```powershell
pnpm db:restore:drill artifacts/backups/<dump>.dump
```

Os três dumps que existem hoje nasceram **antes** da impressão digital
financeira, então o manifesto deles não carrega referência e o comando recusa
fingir um veredito de dinheiro. Para exercitá-los mesmo assim, declarando o que
o ensaio prova e o que não prova:

```powershell
pnpm db:restore:drill artifacts/backups/restaurant-os-2026-07-16T04-57-52-423Z-a4c7c8b1.dump --structure-only
```

O `.drill.json` sai com `result: "estrutura-apenas"` e o relatório com
`VEREDITO: INDETERMINADO`. Um dump gerado por `pnpm db:backup` depois de
08/08/2026 dispensa a flag.

Para auditar a validade da evidência **sem Docker**:

```powershell
pnpm db:drill:audit
```

Saída esperada em 29/08/2026 (é o estado real, não uma falha do comando):

```
2b. EVIDENCIA REL-00 DE PRODUCAO (docs/releases)
   restore de producao       : rel-00-restore-drill-20260821.json (7 dias, VALE)
     migrations no restore   : 210
     dinheiro conferido      : SIM (371 metricas)
   verificacao do backup     : rel-00-backup-verify-2026-08-21.json (7 dias, VALE)

2c. COBERTURA DE RESTORE
   evidencia mais forte      : restore de PRODUCAO (rel-00-restore-drill-20260821.json)
   migrations exercitadas    : 210 de 232

VEREDITO: 1 problema(s) de prontidao:
- A evidencia mais forte de restore (restore de PRODUCAO (...)) cobriu 210 migrations
  e o repositorio tem 232. 22 migrations nunca foram exercitadas num restore.
```

> **A única reprovação que resta é verdadeira**: 22 migrations entraram na
> árvore depois do ensaio de 21/08 e nunca voltaram de um backup. Até
> 29/08/2026 o comando reprovava com **54** — o número medido contra o drill
> LOCAL de 09/08, porque ele não sabia abrir `docs/releases/`. Não era uma
> falha de leitura de um número: era o auditor medindo contra a evidência mais
> fraca que tinha em mãos enquanto uma mais forte estava versionada ao lado.

---

## 4. Ensaio de rollback de MIGRATION

### 4.1 Planejar (roda offline, sem banco)

```powershell
pnpm rollback:migration:plan --last=3
# ou: node scripts/rollback-drill.mjs migration plan --name=20260807220000_order_item_cogs_and_recipe_snapshot
```

Gera `artifacts/rollback/<migration>.down.sql` e classifica cada comando:

| Veredito               | Significado                                                                                                     |
| ---------------------- | --------------------------------------------------------------------------------------------------------------- |
| `REVERSIVEL`           | Existe o comando inverso exato; ele é emitido                                                                   |
| `REVERSIVEL_COM_PERDA` | A **forma** volta; o dado escrito na coluna nova depois do deploy morre                                         |
| `IRREVERSIVEL`         | Não há volta por SQL (`UPDATE`/`INSERT`/`DELETE`, `DROP COLUMN`, `ALTER TYPE ... ADD VALUE`). A volta é restore |

O SQL de volta sai em **ordem inversa** do forward e termina apagando a linha de
`_prisma_migrations` — sem isso o banco continuaria afirmando que a migration
está aplicada enquanto o schema dela já não existe.

Exemplo real, medido hoje sobre as 3 últimas migrations:

```
20260807210000_backfill_channel_bill_subtotal      IRREVERSIVEL  (UPDATE "Bill" ...)
20260807220000_order_item_cogs_and_recipe_snapshot REVERSIVEL    (2 reversíveis, 1 com perda)
20260807230000_cash_register_duty_segregation      IRREVERSIVEL  (3 INSERT/UPDATE de permissão)
```

### 4.2 Executar o ensaio (requer PostgreSQL)

```powershell
# 1. banco descartável a partir do dump mais novo
createdb -U restaurant ensaio_rollback_drill
pg_restore -U restaurant -d ensaio_rollback_drill --no-owner --no-acl artifacts/backups/<dump>

# 2. levar o descartável até o schema de hoje
$env:DATABASE_URL = "postgresql://restaurant@127.0.0.1:5432/ensaio_rollback_drill"
pnpm --filter api db:migrate:deploy

# 3. o ensaio cronometrado (desfaz e reaplica — a reaplicação não é opcional)
node scripts/rollback-drill.mjs migration execute `
  --database-url=$env:DATABASE_URL --last=1
```

Duas recusas existem para tornar o comando seguro, e **as duas foram provadas
nesta máquina sem banco nenhum**:

1. o nome do banco precisa terminar em `_rollback_drill` — não há flag para
   desligar isso, então apontá-lo para `restaurant_os` é impossível;
2. uma migration `IRREVERSIVEL` é recusada **antes da primeira conexão**, com o
   banco intocado — um ensaio de três migrations não pode derrubar duas e
   descobrir na terceira que não havia volta.

### O que o ensaio prova (corrigido em 08/08/2026)

A única conferência pós-rollback era
`SELECT count(*) FROM "_prisma_migrations" WHERE migration_name = ...`:
**contabilidade, não schema**. Um down que revertesse 1 de 12 colunas passava,
gravava `"result": "passed"` e um `rtoMs` — porque a linha de contabilidade some
igual nos dois casos. Agora o ensaio tira uma impressão digital do **schema**
(colunas, constraints, índices e valores de enum) em três instantes:

| Instante              | O que precisa ser verdade                           |
| --------------------- | --------------------------------------------------- |
| antes do rollback     | linha de base                                       |
| depois do rollback    | **mudou** — um down que não altera nada desfez nada |
| depois da reaplicação | **idêntico à linha de base**, fato a fato           |

A reaplicação deixou de ser `--reapply` opcional e passou a ser obrigatória
justamente porque é ela que expõe o down incompleto: `ADD COLUMN "a"` passa (foi
dropada) e `ADD COLUMN "b"` estoura com `column already exists` (42701).
`--skip-reapply` não existe, e pedir por ela é erro com essa explicação.

Um plano `IRREVERSIVEL` também deixou de gerar arquivo executável: o
`.down.sql` dele agora é 100% comentário — motivo, comandos bloqueadores e o
caminho de restore. Antes ele saía com os inversos **parciais** que dava para
derivar mais o `DELETE FROM "_prisma_migrations"`; `executable: false` protegia
o `migration execute` e não protegia nada contra alguém rodar o arquivo à mão às
21h de sábado, que é exatamente a hora em que esse arquivo é aberto.

O relatório sai em `artifacts/rollback/migration-rollback-drill-*.json`
(`version: 2`, campo `schemaProof`) com `rtoMs` — que conta só o tempo da
**volta**, não o round-trip, porque quem está no incidente paga o down e não a
reaplicação. `pnpm db:drill:audit` passa a exibi-lo como MEDIDO. Um ensaio que
falha também grava relatório, com `result: "reprovado"` e o motivo.

> **Não executado.** Sem Docker e sem `psql` nesta máquina, o caminho para em
> `spawn psql ENOENT`. O planejamento, as duas recusas de segurança, a
> classificação das 1.637 ações e a completude dos 115 `ADD COLUMN`
> **foram executados e estão provados**. A prova de schema (desfaz → reaplica →
> compara) está escrita e registrada; ela roda no primeiro ensaio com
> PostgreSQL.

---

## 5. Ensaio de rollback de DEPLOY

### 5.1 Planejar

```powershell
pnpm rollback:deploy:plan
# ou com alvo explícito:
node scripts/rollback-drill.mjs deploy plan --current=<sha publicado> --target=<sha alvo>
```

**A pergunta que o plano responde e o painel da Railway não:** existe migration
entre o artefato publicado e o alvo? Se existe, voltar só o container é rodar
**código velho contra schema novo** — não é rollback, é incidente. O plano
compara `services/api/prisma/migrations` entre os dois SHAs e recusa o rollback
de artefato puro quando encontra qualquer uma.

**Quem é o "artefato atual" (corrigido em 08/08/2026).** O padrão era
`git rev-parse HEAD`, e o comando divulgado no runbook usava esse padrão. Mas
durante um incidente produção está **atrás** do HEAD: em 07/08/2026 o admin
servia `9cdca528`, o storefront `0ae13a57` e o HEAD era `5ce6f6e2` — três SHAs,
nenhum igual ao outro. O veredito passava a descrever a janela `HEAD..HEAD~1`,
que só coincide com a real se o artefato publicado for exatamente o HEAD local,
e podia emitir um `LIBERADO` tranquilizador sobre uma janela sem migration
enquanto a janela de verdade tinha duas. Agora o comando **sonda
`/version.json` das origens** e usa o SHA publicado; sem rede, com as origens em
desacordo, ou com o commit publicado ausente do clone, ele **para** e pede
`--current=<sha>` em vez de assumir.

Comportamento medido em 08/08/2026, nos três ramos:

```
(sem --current, origens em desacordo)
  ERRO: As origens de producao servem SHAs DIFERENTES entre si
        (admin=5ce6f6e2... != storefront=0ae13a57...)

--current=0ae13a57 (o SHA que o storefront realmente serve)
  migrations entre : nenhuma
  VEREDITO: ROLLBACK DE ARTEFATO LIBERADO

--current=9831ff69 --target=5630e08b
  migrations entre : 20260807220000_..., 20260807230000_...
  VEREDITO: ROLLBACK DE ARTEFATO PROIBIDO
```

### 5.2 Executar e cronometrar (exige acesso do dono)

```powershell
# ANTES de disparar o rollback — o cronômetro precisa começar antes da corrida:
node scripts/rollback-drill.mjs deploy verify --sha=<sha alvo> --timeout=600000
# em outro terminal / no painel: Railway > serviço > Deployments > <deploy do SHA alvo> > Redeploy
```

O comando recusa medir se as origens **já** servem o SHA alvo (`result:
"ja-publicado"`, `rtoMs: null`). Isso é deliberado: apontado para um SHA já
publicado ele mediria o tempo de uma requisição HTTP — cerca de 1 segundo — e
gravaria isso como "RTO de rollback medido". Um cronômetro que começa depois da
corrida não mede a corrida.

**Serviços que precisam voltar juntos:** `api`, `worker`, `worker-analytics`,
`worker-outbound`, `kafka-consumer`, `web`, `menu`. Rollback parcial deixa duas
versões do mesmo contrato no ar.

### 5.3 Pedido exato ao dono

O que trava não é código: é acesso e autorização.

> **Peço uma janela de 30 minutos, em horário de baixo movimento, para ensaiar o
> rollback de deploy em produção.** O que eu faço: (1) rodo
> `deploy plan` e confirmo que não há migration entre o artefato atual e o
> anterior; (2) inicio `deploy verify --sha=<anterior>`; (3) **você** clica
> `Redeploy` no deployment anterior dos 7 serviços; (4) o cronômetro registra o
> RTO real; (5) **você** clica `Redeploy` no artefato atual para voltar ao
> estado normal e eu meço de novo. Resultado: a última linha DESCONHECIDO da §1
> vira número, e o valor fica em `artifacts/rollback/deploy-rollback-rto-*.json`.
>
> Se a janela não for autorizada, o RTO de rollback de deploy continua
> DESCONHECIDO — e isso precisa estar escrito em qualquer critério de release que
> dependa dele.

Bloqueios relacionados já registrados: `BLK-BACKUP-001` (backup externo/PITR) em
`docs/program/blockers.md`.

---

## 6. O que roda no CI

| Gate                           | O que afirma                                                                                                                                                                                                                                                                                                                             |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm check:recovery-coverage` | Toda coluna `*Cents` do `schema.prisma` está dentro da validação financeira do restore                                                                                                                                                                                                                                                   |
| `pnpm check:recovery-contract` | Testes puros: o comparador reprova 1 centavo de diferença, linhas trocadas com soma intacta, `PAID` virando `OPEN`, tabela ausente, coluna ausente e valores acima de 2^53; o planejador classifica as 1.637 ações das 178 migrations sem nenhum "desconhecido" **e sem nenhum `ADD COLUMN` sem par de `DROP COLUMN`**                   |
| `pnpm check:recovery-drill:pg` | **Executa** o SQL gerado (37 tabelas) contra o `postgres:16-alpine` do job: escreve duas contas do mesmo tenant, troca os `totalCents` e afirma que contagem e somas não mudam enquanto o `digest` muda. Roda dentro de uma transação que termina em `ROLLBACK`, então não deixa resíduo. Exige `RECOVERY_PG_TEST=1` — sem isso é PULADO |

O drill de restore **completo** continua fora do CI: ele precisa de um dump
real, e `artifacts/backups/` é ignorado pelo Git (e contém dado pessoal). Ele é
um procedimento local com evidência versionada em `.drill.json`, auditada por
`pnpm db:drill:audit`. O que entrou no CI foi o SQL que ele executa — que até
08/08/2026 nunca tinha tocado um PostgreSQL, e cujo erro de sintaxe não degrada
nada: derruba `pnpm db:backup` e `pnpm db:restore:drill` por inteiro.

---

## 7. Checklist para fechar as linhas DESCONHECIDO

- [x] **RPO e RTO de produção** — fechados em 21/08/2026 pelo ensaio REL-00
      (13,68 h e 34,3 s, `docs/releases/rel-00-restore-drill-20260821.json`).
      A evidência vale por 30 dias; depois disso volta a DESCONHECIDO sozinha.
- [x] **Cópia fora do provedor** — fechada: R2, cifrada com `age`, escrita pelo
      serviço `db-backup`. O `BLK-BACKUP-001` abaixo nasceu do mundo em que o
      backup dependia do plano da Railway.
- [ ] Repetir o ensaio REL-00 sobre o schema de hoje → fecha as **22
      migrations** que entraram depois de 21/08 e nunca voltaram de um backup.
      É a única reprovação que `pnpm db:drill:audit` ainda emite.
- [ ] Rodar `node scripts/rollback-drill.mjs migration execute ...` → o RTO de
      rollback de migration já está medido (453 ms); falta a prova de schema
      (desfaz, reaplica, compara fato a fato) sobre o schema atual.
- [ ] Obter a janela da §5.3 → preenche RTO de rollback de deploy, a última
      linha DESCONHECIDO da §1.
- [ ] Definir a agenda automática do dump lógico LOCAL → transforma o RPO local
      de "20 dias desde o último backup manual" em política. (O de produção já
      tem agenda diária.)

### 7.1 Atualização de 09–10/10/2026 — schema 296

Produção está no schema 296. O ensaio LOCAL
`node scripts/drill-recovery-schema-local.mjs` (sem Docker, PostgreSQL ≥ 16,
motor real de `services/db-backup` com destino de objetos em disco) fez, no
schema 296: backup antes e depois da migration 296, watchdog, `verify` raso e
profundo, restore `VERIFIED`, API atual e anterior sobre o restaurado, e o
rollback da migration 296 por restore + forward. Os tempos dele são de estação
de desenvolvimento e **não preenchem** nenhuma linha de produção da §1
([evidência](releases/evidence/recovery-schema296-local-2026-10-10.md)).
Desde 10/10 o ensaio também restaura um backup do motor anterior (catálogo
financeiro v1) com o motor atual (v2), e prova que o v2 acusa os pontos do
clube que o v1 não via.

A migration 296 (`20261003120000_loja_r4_agendamento_desligado`) é
`IRREVERSIVEL` para `rollback-drill.mjs` (troca de padrão + `UPDATE`): a volta
dela é restore do backup anterior ou rollback só de artefato — o código
anterior (`93533cfd`, schema 295) leu o banco 296 sem erro no ensaio local.

O roteiro do dono para trocar as linhas de produção por números medidos no 296
está em [`runbooks/blk-backup-001-fechamento.md`](runbooks/blk-backup-001-fechamento.md).
