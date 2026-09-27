# Entregas V3: revisão das migrations do portal, do recibo e do índice da parada

Três migrations novas entraram depois de `b88e662d8533f7a503d4a66a8c8f45eddef02f7a`
(merge base com a main). A política bloqueava **9 instruções em 2 arquivos**; o
índice concorrente não gera finding. As 9 receberam exceções exatas
(caminho, regra, hash da instrução e hash do arquivo inteiro) só depois de o
SQL original passar em PostgreSQL privado.

| Migration (SHA-256 do arquivo)                                                                                           | Findings                                                |
| ------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------- |
| `20260927180000_courier_portal_revision` (`ded089570c9bc5928a12433ab5c7e6ea4e8d985b0c360a1ea538c5de2ea01a57`)            | 6 `function-or-procedure` + 1 `do-block`                |
| `20260927200000_recibo_da_corrida` (`efe6a1a3bbd3fa25cca52cc13f4240e021e378cd51f399adaa9770d8255483af`)                  | 2 `function-or-procedure` (função `deny_*` e o gatilho) |
| `20260927200100_recibo_da_corrida_codigo_da_parada` (`eba9eb6e657579ff304e2e6dfe584dd43984c1927e06020aa6ef55b27cef4160`) | 0 (`create-index`, um comando só)                       |

## A prova

[Recibo final](migration-entregas-v3-local-2026-09-27.json): **28 grupos PASS**
em PostgreSQL **18.4** (binários `@embedded-postgres/linux-x64@18.4.0-beta.17`,
fora do repositório), Node v22.23.2, cluster loopback com SCRAM, parado e
removido. A [tentativa 1](migration-entregas-v3-local-2026-09-27-attempt-1.json)
é a mesma prova antes das exceções: também 28 PASS, com os 9 findings ainda
bloqueando. Os 17 grupos anteriores continuaram passando no 18.4.

O schema N-1 não é fixture escrita à mão: é o histórico commitado de 260
migrations anteriores a `20260927180000`, aplicado pelo `prisma migrate deploy`
instalado (checksum de cada linha do ledger igual ao SHA-256 do arquivo) num
banco modelo privado. Cada grupo clona esse banco, grava linhas sintéticas com
as listas de colunas N-1 e executa os bytes originais.

Revisão do portal:

- Aditiva: linhas antigas iguais campo a campo, `attemptNo` 0 nas antigas e em
  escritor N-1, nenhuma linha de revisão nem NOTIFY criados pela migration.
- Matriz dirigida pelos gatilhos instalados: as 40 + 9 + 4 + 6 + 8 colunas
  observadas (entrega, corrida, conta, ticket, entregador) sobem o entregador
  certo, os dois na troca; as 92 outras colunas, escrita de mesmo valor, GPS,
  presença, rastreio e traço ficam em silêncio.
- Uma revisão por transação (seis escritas em cinco tabelas), rollback e
  savepoint sem revisão nem NOTIFY (escuta em outra conexão com sentinela).
- Conta de mesa: zero chamadas da função (o `WHEN` filtra); conta de balcão sem
  entrega chama e sai sem revisão.
- Reatribuição sobe os dois; duas reatribuições cruzadas commitam com a trava
  mais baixa segurada por um porteiro, sem nenhum dos dois segurar a mais alta.
- Reexecução do arquivo inteiro e instrução a instrução: mesmos OIDs e
  definições. Falha por `lock_timeout` no último gatilho (escritor segurando
  `Courier`) reverte tabela, coluna, seis funções e gatilhos.

Recibo da corrida: UPDATE, DELETE e TRUNCATE recusados com `55000` mesmo sem
linha afetada, INSERT livre; 26 violações recusadas pela CHECK nomeada;
unicidade de `seq` e `commandId`; FK recusa corrida de outra loja; RESTRICT
(`23001`) para corrida com recibo; a cascata de chave da corrida é recusada pelo
gatilho; fato e revisão revertem juntos; o segundo escritor concorrente do mesmo
`seq` espera e falha; replay falha fechado (`42701`); falha tardia (função
homônima pré-existente) reverte coluna, tabela, constraints e índices.

Índice da parada: um comando, recusado em bloco de transação explícito ou
implícito (`25001`); escritas com `lock_timeout` de 150 ms commitam durante o
build (o controle negativo sem `CONCURRENTLY` bloqueia); `bt_index_check` com
`heapallindexed` passa; build interrompido deixa índice inválido, o replay falha
(`42P07`) até o `DROP INDEX CONCURRENTLY`. As três migrations passam pelo
`prisma migrate deploy` real e o redeploy não muda o ledger.

## Fronteiras registradas, não aprovadas

- **Deadlock entre eventos separados.** A ordenação por chave vale para um
  evento com dois entregadores. Duas transações que tocam entregadores
  diferentes em linhas diferentes, em ordens opostas, podem entrar em deadlock
  no COMMIT: uma recebe `40P01` e reverte inteira (sem revisão, NOTIFY nem
  escrita), a outra commita.
- **Janela de lock do deploy.** `ADD COLUMN` segura ACCESS EXCLUSIVE em
  `DeliveryOrder` até o COMMIT; enquanto um gatilho espera lock em outra
  tabela, até leituras de `DeliveryOrder` esperam (limite de 5 s por lock).
- **CHECKs do recibo com NULL.** PostgreSQL aceitou: `COLLECT` com `commandId`
  nulo, contagem com esperado e contado sem `differenceCents`, e `body` objeto
  sem a chave `schema`. Os escritores atuais não gravam essas formas, mas a
  tabela é só de acréscimo: endurecer depois de haver linhas exige migration
  nova. Nenhuma exceção cobre essas CHECKs.
- **Comentário do `xmin`.** A migration diz que tupla congelada devolve `xmin`
  2; no PostgreSQL 18 ela mantém o xid bruto (só os bits de congelamento
  mudam). A comparação só erraria depois de uma volta completa de 2^32 xids
  caindo exatamente nesse valor, e o efeito seria uma revisão a menos.
- O `pg_notify` serializa o commit das transações que notificam; hoje nenhum
  processo da aplicação escuta `courier_portal`.

## Janela e limites

A janela das migrations novas (`b88e662d..`) passa com zero findings. A janela
do manifesto (`1dcb53ba..`) continua com 21: os 20 históricos que dependem da
convergência com `6d720b20` e `20260925140000_operational_snapshot_drop_short_index`
(`drop-index`), que não é deste trabalho e continua bloqueado. A convergência
também exige schema inalterado desde `6d720b20`, o que já não vale; o preflight
integral precisa ser refeito no candidato final.

A prova usa o verificador da working tree sobre SQL commitado. Não executa a
API N-1 nem a N, não mede carga e não substitui as specs de integração das
migrations. Nenhum SQL de migration, regra, parser ou política foi alterado.
