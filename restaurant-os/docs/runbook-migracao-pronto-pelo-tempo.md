# Runbook — migrações do "pronto pelo tempo"

> Vale para as duas migrações de 15/11/2026:
>
> - `20261115120000_pronto_pelo_tempo_filial` (`BranchSettings`: `readyAuthority`, `readyClockCounter`, `readyOverdueAlert`);
> - `20261115120100_pronto_pelo_tempo_comanda` (`KitchenTicket`: `readyDueAt`, `readyDeadlineAt`, `readyHow`, `readyById`, `readySnoozedAt`, `readySnoozedFromAt`).
>
> **Tudo aqui que toca o banco de produção exige ordem expressa do dono.** O merge na `main` já é essa ordem para a migração em si: qualquer publicação da API depois do merge roda `prisma migrate deploy` no preDeploy (`deploy/railway/api/railway.json`), inclusive a publicação de outra sessão.

## 1. Como as migrações se comportam

- **Uma tabela por arquivo.** A trava de uma nunca segura a outra.
- **Um `ALTER TABLE` por arquivo**, que pede `ACCESS EXCLUSIVE` uma vez por tentativa.
- **A trava se repete.** Cada tentativa espera no máximo 2 s (`lock_timeout`). Sem a trava, desiste (`lock_not_available`, numa subtransação), espera 1 s e tenta de novo. O KDS pode ficar preso por até 2 s numa tentativa, nunca por 60 s seguidos.
- **Falha limpa.** Depois de 20 tentativas (cerca de 60 s), a migração levanta `pronto_pelo_tempo: <Tabela> ocupada em 20 tentativas` e a transação inteira é desfeita: **nenhuma coluna fica aplicada**.
- **Sem `BEGIN`/`COMMIT` explícitos, de propósito.** O `prisma migrate deploy` manda o arquivo inteiro numa consulta só, e o Postgres roda uma consulta com vários comandos como **uma** transação implícita: tudo ou nada, e o `SET LOCAL` vale até o fim dela. Com `BEGIN` explícito (o molde `20261110180200_ajustes_do_pedido_portal` tem), o `RAISE` deixa a conexão do Prisma num bloco abortado, porque o `COMMIT` vinha na mesma consulta e é descartado. O Prisma então falha ao gravar o log da migração e mostra `current transaction is aborted, commands ignored until end of transaction block` no lugar da mensagem, e `_prisma_migrations.logs` fica nulo. Isso foi medido no ensaio K9 de 15/11 e corrigido antes do merge.
- **Sem VALIDATE.** A CHECK da comanda (`KitchenTicket_readyClock_check`) nasce `NOT VALID`: toda linha antiga tem as seis colunas nulas e satisfaz a regra, e toda escrita nova já é conferida. As duas CHECKs da filial nascem validadas (a tabela tem uma linha por filial).
- **Aditivas.** Nenhuma linha é reescrita. O binário antigo ignora as colunas, então voltar o binário é seguro.

## 2. Ordem em produção

1. A API publica: o preDeploy roda `prisma migrate deploy` **antes** do binário novo subir.
2. Os workers esperam a barreira (`db:preflight:onda3:wait`), que agora exige as duas migrações com o checksum exato e as nove colunas (`services/api/src/database/onda3-schema-preflight.ts`).
3. API e workers rodam `db:preflight:onda3:strict` a cada partida.

## 3. Sinais de que a migração falhou

- O deploy da API falha no preDeploy. O log do `prisma migrate deploy` mostra isto (medido no ensaio K9 de 15/11; na filial, o nome e a tabela mudam):
  ```
  Applying migration `20261115120100_pronto_pelo_tempo_comanda`
  Error: P3018

  A migration failed to apply. New migrations cannot be applied before the error is recovered from. ...

  Migration name: 20261115120100_pronto_pelo_tempo_comanda

  Database error code: P0001

  Database error:
  ERROR: pronto_pelo_tempo: KitchenTicket ocupada em 20 tentativas
  ```
  A mesma mensagem fica na coluna `logs` da linha da migração em `_prisma_migrations`.
- O binário antigo **continua servindo**: o preDeploy falhou antes da partida do novo.
- **O perigo:** `_prisma_migrations` fica com a linha da migração sem `finished_at` e sem `rolled_back_at`. Até o passo 4.2, **qualquer reinício** da API ou de um worker (mesmo do binário antigo) reprova no `onda3:strict` com `migration.unresolved`. Por isso este runbook é obrigatório e o passo 4.2 é feito logo.

## 4. O que fazer (com ordem do dono)

### 4.1 Confirmar a falha e que nada foi aplicado

```sql
SELECT migration_name, started_at, finished_at, rolled_back_at, applied_steps_count,
       left(logs, 400) AS logs
FROM "_prisma_migrations"
WHERE migration_name LIKE '20261115120%'
ORDER BY migration_name;

SELECT table_name, column_name
FROM information_schema.columns
WHERE table_schema = current_schema()
  AND table_name IN ('BranchSettings', 'KitchenTicket')
  AND column_name IN (
    'readyAuthority', 'readyClockCounter', 'readyOverdueAlert',
    'readyDueAt', 'readyDeadlineAt', 'readyHow', 'readyById',
    'readySnoozedAt', 'readySnoozedFromAt'
  )
ORDER BY table_name, column_name;
```

Esperado na falha da comanda: a linha `20261115120100_pronto_pelo_tempo_comanda` com `finished_at` nulo e a mensagem `pronto_pelo_tempo: KitchenTicket ocupada em 20 tentativas` em `logs`, e **nenhuma** coluna `ready*` em `KitchenTicket`. Se a da filial passou antes, as três colunas de `BranchSettings` existem e a linha `20261115120000_…` está concluída; isso é normal e não muda nada.

Se aparecer coluna da tabela cuja migração falhou, **pare**: a transação não foi desfeita como o desenho diz. Não marque nada e chame quem escreveu a migração.

### 4.2 Marcar a migração como desfeita

A transação foi desfeita, então marcar como desfeita é a verdade:

```bash
pnpm --filter api exec prisma migrate resolve --rolled-back 20261115120100_pronto_pelo_tempo_comanda
```

(Troque pelo nome da filial se foi ela que falhou.) Rode com a `DATABASE_URL` do banco de produção, pela receita de acesso da casa. Não use `--applied` e não apague a linha de `_prisma_migrations` à mão.

Depois, `db:preflight:onda3:strict` volta a passar para o binário antigo (as duas migrações novas só são exigidas pelo binário novo).

### 4.3 Medir quem segurava a tabela

```sql
SELECT pid, state, xact_start, now() - xact_start AS duracao,
       wait_event_type, wait_event, left(query, 160) AS consulta
FROM pg_stat_activity
WHERE datname = current_database() AND xact_start IS NOT NULL
ORDER BY xact_start;

SELECT l.pid, c.relname, l.mode, l.granted
FROM pg_locks l
JOIN pg_class c ON c.oid = l.relation
WHERE c.relname IN ('KitchenTicket', 'BranchSettings')
ORDER BY c.relname, l.granted DESC, l.pid;
```

Anote a transação longa (quem, quanto tempo, que consulta). Não derrube processo de outro serviço sem ordem do dono.

### 4.4 Republicar num momento calmo

Fora do pico da cozinha, publique a API de novo. O `prisma migrate deploy` repete só a migração desfeita. Depois:

1. `db:preflight:onda3:strict` com `ready=true` no log da API;
2. as nove colunas da consulta de 4.1 presentes;
3. as CHECKs:

```sql
SELECT conname, convalidated
FROM pg_constraint
WHERE conname IN (
  'BranchSettings_readyAuthority_check',
  'BranchSettings_readyOverdueAlert_check',
  'KitchenTicket_readyClock_check'
)
ORDER BY conname;
```

Esperado: as duas da filial com `convalidated = true` e a da comanda com `false`.

## 5. Volta

A volta normal é **não voltar o banco**: o binário antigo ignora as colunas novas. Se for preciso tirar as colunas (só com um binário que não as lê, e com ordem do dono), o SQL está no comentário `VOLTA MANUAL` de cada `migration.sql`. Nesse caso, a linha de `_prisma_migrations` precisa ser tratada junto; prefira o caminho de restore de `docs/backup-e-restore.md`.

## 6. Ensaio local da trava (K9)

No Postgres local, num banco descartável migrado até `20261113120000`:

**Conte o tempo da trava a partir da primeira espera do `ALTER`, não da tomada da trava.** O `prisma migrate deploy` leva de 3 a 5 s para partir e chegar ao `ALTER`. Em 15/11, a espera do `ALTER` apareceu de 3,0 a 4,5 s depois da trava, e um deploy sem nada pendente levou 5,1 s. Com 5 s contados do `LOCK`, a trava acaba antes de o `ALTER` pedir a sua, a migração passa de primeira (0,14 s) e a repetição não é exercitada. Foi o que aconteceu no primeiro ensaio de 15/11.

1. Numa sessão `psql` (com `-v segundos=5` no primeiro ensaio e `-v segundos=70` no segundo), abra a trava, espere o `ALTER` pedir a dele e só então conte:
   ```sql
   BEGIN;
   LOCK TABLE "KitchenTicket" IN ACCESS SHARE MODE;
   DO $segura$
   DECLARE i integer := 0;
   BEGIN
     LOOP
       EXIT WHEN EXISTS (
         SELECT 1 FROM pg_locks
         WHERE relation = '"KitchenTicket"'::regclass AND NOT granted
       );
       i := i + 1;
       IF i > 1200 THEN RAISE EXCEPTION 'nenhuma sessao pediu a trava em 60 s'; END IF;
       PERFORM pg_sleep(0.05);
     END LOOP;
     RAISE NOTICE 'ALTER esperando a trava desde %', clock_timestamp();
   END
   $segura$;
   SELECT pg_sleep(:segundos);
   COMMIT;
   ```
   Para ensaiar a filial, troque `KitchenTicket` por `BranchSettings` nos dois lugares.
2. Assim que a trava for pega, rode `prisma migrate deploy` no mesmo banco, em outra sessão.
3. **Com 5 s:** a migração repete e passa. `_prisma_migrations` mostra a linha concluída depois de cerca de 6 s: duas tentativas recusadas pelo `lock_timeout` de 2 s, cada uma seguida de 1 s de espera, e a terceira consegue a trava.
4. **Com 70 s:** a migração falha depois de cerca de 60 s, com a saída mostrada na seção 3. Depois:
   - `_prisma_migrations` mostra a linha sem `finished_at`, com a mensagem em `logs`;
   - `db:preflight:onda3:strict` reprova com `migration.unresolved`;
   - o `migrate resolve --rolled-back` do passo 4.2 resolve;
   - um novo `migrate deploy` aplica.

Anote no relatório os tempos medidos e o `SHOW deadlock_timeout` do banco.
