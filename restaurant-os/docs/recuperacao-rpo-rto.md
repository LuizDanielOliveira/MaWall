# Recuperação: RPO, RTO e ensaios de rollback

> **Regra deste documento:** nenhum número aqui é estimativa. Cada linha é
> **MEDIDO** (com a data, o comando e o artefato que a produziu) ou
> **DESCONHECIDO** (com o motivo exato e o que falta para medir). Um RTO
> estimado vira promessa durante um incidente, e promessa quebrada em incidente
> custa mais que não ter número nenhum.

Última auditoria automática: rode `pnpm db:drill:audit` — ele recalcula tudo o
que está nas tabelas abaixo a partir dos artefatos reais e falha quando a
evidência vence.

---

## 1. Estado medido em 08/08/2026

### RPO — quanto dado se perde

| Escopo                                     | Valor                | Como foi obtido                                                                                                                                                                                                         |
| ------------------------------------------ | -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Backup lógico local (`artifacts/backups/`) | **22 dias — MEDIDO** | Dump mais novo é `restaurant-os-2026-07-16T04-57-52-423Z-a4c7c8b1.dump`; idade calculada por `pnpm db:drill:audit`                                                                                                      |
| Backup de **produção**                     | **DESCONHECIDO**     | Não existe nenhum dump de produção. Backup e PITR da Railway exigem plano Pro; verificado em 14/07/2026 (`docs/backup-e-restore.md`). Sem plano contratado não há agenda, não há retenção e não há ponto de recuperação |
| Cópia fora do provedor                     | **INEXISTENTE**      | Nenhum destino externo com versionamento/object lock configurado                                                                                                                                                        |

O RPO local de 22 dias **não é uma política**: é o intervalo desde o último
backup feito à mão. Não há agenda automática em lugar nenhum.

### RTO — quanto tempo até voltar

| Cenário                                              | Valor                               | Como foi obtido                                                                                                                                          |
| ---------------------------------------------------- | ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Restore lógico local (dump de 3,5 MB, 40 migrations) | **8.494 ms — MEDIDO em 13/07/2026** | `restaurant-os-2026-07-13T07-49-20-189Z-8f73ddd2.dump.drill.json`. **Evidência vencida**: cobre 40 das 178 migrations de hoje e validou apenas contagens |
| Restore lógico local no schema de hoje               | **DESCONHECIDO**                    | Docker Desktop desligado nesta máquina; o drill não roda sem PostgreSQL. Comando pronto na §3                                                            |
| Restore em **produção**                              | **DESCONHECIDO**                    | Nunca exercitado. Exige janela autorizada e ambiente isolado                                                                                             |
| Rollback de **migration**                            | **DESCONHECIDO**                    | Nunca executado. O _plano_ é gerado e testado (§4); a execução exige PostgreSQL                                                                          |
| Rollback de **deploy**                               | **DESCONHECIDO**                    | Nunca executado. Exige acesso ao painel/CLI da Railway (§5)                                                                                              |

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

- **37 tabelas** e **72 colunas de centavos** somadas, comparadas como texto
  (nunca como número — soma em centavos passa de 2^53 e `JSON.parse` perderia
  precisão em silêncio);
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

Saída esperada hoje (é o estado real, não uma falha do comando):

```
- O dump mais novo (...2026-07-16...) NAO tem .drill.json: ele nunca foi restaurado nem verificado.
- O drill cobriu 40 migrations e o repositorio tem 178. 138 migrations nunca foram exercitadas num restore.
- ...drill.json e um relatorio v1: ele comparou CONTAGENS, nunca somas de dinheiro.
- O manifesto de ...2026-07-16... nao carrega impressao digital financeira (ausente):
  nenhum drill sobre este dump consegue afirmar quanto dinheiro ele deveria conter.
```

> **Não executado nesta máquina.** Docker Desktop está desligado e não há
> binários `psql`/`pg_dump` no PATH. O drill de restore com validação financeira
> **não foi rodado**; o que foi provado é o comparador (32 testes puros, §6) e a
> auditoria de frescor. O primeiro `pnpm db:backup:drill` com Docker ligado
> preenche as duas linhas DESCONHECIDO da §1.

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
> estado normal e eu meço de novo. Resultado: as duas linhas DESCONHECIDO da §1
> viram número, e o valor fica em `artifacts/rollback/deploy-rollback-rto-*.json`.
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

- [ ] Ligar o Docker Desktop e rodar `pnpm db:backup:drill` → preenche RTO de
      restore local no schema de 178 migrations, com validação financeira.
- [ ] Rodar `node scripts/rollback-drill.mjs migration execute ...` → preenche
      RTO de rollback de migration e produz a prova de schema (desfaz, reaplica,
      compara fato a fato).
- [ ] Obter a janela da §5.3 → preenche RTO de rollback de deploy.
- [ ] Contratar destino de backup externo/PITR (`BLK-BACKUP-001`) → transforma o
      RPO de produção de DESCONHECIDO em um número com agenda.
- [ ] Definir a agenda automática do dump lógico → transforma o RPO local de "22
      dias desde o último backup manual" em política.
