# Entregas V3: revisão das migrations do portal, do recibo e do índice da parada

Quatro migrations novas entraram depois de `b88e662d8533f7a503d4a66a8c8f45eddef02f7a`
(merge base com a main). Nenhuma foi para a main nem para ambiente algum, então
esta revisão (v2) editou os candidatos no lugar e refez a prova sobre os bytes
finais. A política bloqueava **9 instruções em 2 arquivos**; a migration da
coluna e o índice concorrente não geram finding. As 9 receberam exceções exatas
(caminho, regra, hash da instrução e hash do arquivo inteiro) só depois de o SQL
final passar em PostgreSQL privado. As 9 exceções da v1 saíram: nenhuma delas
casava mais com um arquivo existente.

| Migration (SHA-256 do arquivo)                                                                                           | Findings                                                |
| ------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------- |
| `20260927180000_courier_portal_revision` (`d4c1e794538458904a45fa37c785114dc2d0e1badc19f5a6009604e34c0e2ee5`)            | 0 (`create-table` e `add-column`)                       |
| `20260927180100_courier_portal_revision_triggers` (`d4e11ecd75e1a722839e8dd6b557435de14a1e1055f533a5946f24fb551da416`)   | 6 `function-or-procedure` + 1 `do-block`                |
| `20260927200000_recibo_da_corrida` (`b18477040654f93704db14581f3187a08000435cc85d91a8a648d166157e9dc7`)                  | 2 `function-or-procedure` (função `deny_*` e o gatilho) |
| `20260927200100_recibo_da_corrida_codigo_da_parada` (`eba9eb6e657579ff304e2e6dfe584dd43984c1927e06020aa6ef55b27cef4160`) | 0 (`create-index`, um comando só)                       |

Das 9 instruções, só `courier_portal_bump` mudou de bytes (sem `pg_notify`,
hash `2f364f68…`). As outras cinco funções e o bloco `DO` são byte a byte as da
v1; mudaram o caminho e o hash do arquivo que as prende.

O 3.6 (28/09) acrescentou uma quinta migration, revisada no
[adendo do canal](#36-o-aviso-do-canal-do-portal-2809) no fim desta nota.
O 5.5 (28/09) acrescentou os gatilhos da revisão do plano, revisados no
[adendo do replanejamento](#55-o-replanejamento-acorda-o-portal-2809).

## O que mudou desde a v1

- **CHECKs do recibo sem passagem por NULL.** A v1 provou que o PostgreSQL
  aceitava três formas proibidas, porque uma CHECK que dá NULL passa. Agora:
  - `kind_check`: COLLECT, SETTLEMENT e COUNT_CORRECTION exigem
    `"commandId" IS NOT NULL AND "commandId" = "id"`.
  - `count_check`: com contado, esperado e diferença são `IS NOT NULL` e a
    diferença é contado menos esperado. Isso também fecha a forma vizinha da
    v1 (contado com esperado nulo aceitava qualquer diferença).
  - `body_check`: `("body"->>'schema') IS NOT NULL` antes de comparar com `'2'`.

  Os escritores não mudam: COLLECT e SETTLEMENT (`executeCollect`) gravam
  `id = commandId = command.commandId` e esperado numérico (`?? 0`);
  STOP_SETTLEMENT e STOP_CLOSURE (`refreshRunClosureWithin`) levam o
  `idempotencyKeyId` da baixa unitária ou nenhum comando (retorno, baixa paga
  no aplicativo); a contagem carregada vem da cabeça com esperado e diferença.

- **Revisão do portal em duas migrations.** `20260927180000` ficou só com a
  tabela `CourierPortalRevision` e a coluna `DeliveryOrder.attemptNo` e commita
  sozinha; as seis funções e os dez gatilhos foram para
  `20260927180100_courier_portal_revision_triggers`. As duas mantêm o
  `lock_timeout` de 5 s que o repositório usa em 44 migrations.
- **Sem NOTIFY no 3.1.** `courier_portal_bump` só sobe a revisão (mesmo upsert,
  mesmo filtro por `xmin`). O canal chega no 3.6 junto com quem o escuta. A spec
  de integração do portal agora prova, com sentinela, que nenhum aviso sai em
  `courier_portal`.
- **Comentário do `xmin` corrigido** e o deadlock residual documentado na
  própria migration (abaixo).

## A prova

[Recibo final](migration-entregas-v3-local-2026-09-27.json): **30 grupos PASS**
em PostgreSQL **18.4** (binários `@embedded-postgres/linux-x64@18.4.0-beta.17`,
fora do repositório, sob `unshare --user` porque o `postgres` recusa root),
Node v22.23.2, cluster loopback com SCRAM, parado e removido. A
[tentativa 1](migration-entregas-v3-local-2026-09-27-attempt-1.json) é a mesma
prova antes das exceções: também 30 PASS, com os 9 findings ainda bloqueando a
janela. Os 17 grupos anteriores continuaram passando. As duas execuções usam o
commit `c7b106a3` (SQL final) e o mesmo runner.

O schema N-1 não é fixture escrita à mão: é o histórico commitado de 260
migrations anteriores a `20260927180000`, aplicado pelo `prisma migrate deploy`
instalado (checksum de cada linha do ledger igual ao SHA-256 do arquivo) num
banco modelo privado. Cada grupo clona esse banco, grava linhas sintéticas com
as listas de colunas N-1 e executa os bytes originais.

Revisão do portal:

- Aditiva: linhas antigas iguais campo a campo e `attemptNo` 0 nas antigas e
  em escritor N-1. Entre as duas migrations (a janela do deploy), um escritor
  N-1 não sobe nada; depois da segunda, nenhuma linha de revisão é criada.
- Nenhum aviso, nunca: um cliente escuta `courier_portal` durante todos os
  grupos do portal e cada rodada fecha com uma sentinela commitada depois da
  ação; as 79 subidas observadas vieram sem aviso nenhum, e nenhuma função
  instalada contém `notify`.
- Matriz dirigida pelos gatilhos instalados: as 40 + 9 + 4 + 6 + 8 colunas
  observadas (entrega, corrida, conta, ticket, entregador) sobem o entregador
  certo, os dois na troca; as 92 outras colunas, escrita de mesmo valor, GPS,
  presença, rastreio e traço ficam em silêncio.
- Uma revisão por transação (seis escritas em cinco tabelas); rollback e
  savepoint sem revisão; conta de mesa sem nenhuma chamada da função; conta de
  balcão sem entrega chama e sai sem revisão.
- `xmin` depois de `VACUUM (FREEZE)`: o `pageinspect` mostra o xid original
  com os bits de congelamento, e a subida seguinte funciona.
- Reatribuição sobe os dois; duas reatribuições cruzadas commitam com a trava
  mais baixa segurada por um porteiro, sem nenhum dos dois segurar a mais alta.
- Reexecução das duas migrations, arquivo inteiro e instrução a instrução:
  mesmos OIDs e definições.
- Divisão e travas do deploy:
  - A migration da coluna commita sozinha: depois dela o migrador não segura
    trava nenhuma em `DeliveryOrder` e as outras sessões veem a coluna.
  - Com um escritor segurando `Courier`, a migration dos gatilhos espera no
    último gatilho segurando SHARE ROW EXCLUSIVE em `DeliveryOrder`,
    `DeliveryRun`, `Bill` e `PublicOrderTicket`. Leituras dessas tabelas passam
    com `lock_timeout` de 150 ms; uma escrita em `DeliveryOrder` é recusada
    (`55P03`). Depois de 5 s a migration falha com `55P03`, funções e gatilhos
    voltam, coluna e tabela ficam, e a repetição aplica tudo.
  - Com um leitor longo segurando `DeliveryOrder`, a migration da coluna espera
    o ACCESS EXCLUSIVE; leitores novos ficam na fila até o `lock_timeout` de
    5 s, a migration falha e nada muda.
  - `prisma migrate deploy` real com o escritor em `Courier`: o ledger registra
    a coluna como aplicada, a dos gatilhos como falha e para antes do recibo; o
    deploy seguinte recusa até `prisma migrate resolve --rolled-back`, e depois
    dele aplica o resto; um terceiro deploy não muda o ledger.

Recibo da corrida:

- UPDATE, DELETE e TRUNCATE recusados com `55000` mesmo sem linha afetada;
  INSERT livre.
- 26 violações recusadas pela CHECK nomeada, e mais **8 formas com NULL**
  recusadas pela CHECK que as nomeia:
  - `kind_check`: COLLECT, SETTLEMENT e COUNT_CORRECTION sem `commandId`;
  - `count_check`: contado e esperado sem diferença, contado sem esperado com
    diferença, e contado sem esperado nem diferença;
  - `body_check`: objeto sem `schema` e `schema` nulo.
- **12 formas dos escritores aceitas**: COLLECT contado, confirmado, sem espécie
  e pendente; SETTLEMENT carregado e sem espécie; STOP_SETTLEMENT carregado com
  o comando da baixa unitária, NONE e NOT_APPLICABLE sem comando; STOP_CLOSURE
  sem comando e com comando; COUNT_CORRECTION corrigido.
- Unicidade de `seq` e `commandId`; FK recusa corrida de outra loja; RESTRICT
  (`23001`) para corrida com recibo; a cascata de chave da corrida é recusada
  pelo gatilho; fato e revisão revertem juntos; o segundo escritor concorrente
  do mesmo `seq` espera e falha; replay falha fechado (`42701`); falha tardia
  (função homônima pré-existente) reverte coluna, tabela, constraints e índices.
- Na API, `delivery-run-receipt.integration.spec.ts` prova os caminhos reais
  (recolhimento, acerto, STOP_SETTLEMENT pela baixa unitária, STOP_CLOSURE)
  gravando nas CHECKs novas, e as três formas com NULL recusadas por INSERT cru
  com o nome da constraint.

Índice da parada: um comando, recusado em bloco de transação explícito ou
implícito (`25001`); escritas com `lock_timeout` de 150 ms commitam durante o
build (o controle negativo sem `CONCURRENTLY` bloqueia); `bt_index_check` com
`heapallindexed` passa; build interrompido deixa índice inválido, o replay falha
(`42P07`) até o `DROP INDEX CONCURRENTLY`.

Deploy: as quatro migrations passam pelo `prisma migrate deploy` real sobre o
N-1 e o redeploy não muda o ledger. Num banco **vazio**, o histórico inteiro
(264 migrations) é aplicado uma vez, com checksum igual ao arquivo, e o segundo
deploy não muda nada.

## Fronteiras registradas, não aprovadas

- **Deadlock entre eventos separados.** A ordem de chave vale para um evento
  com dois entregadores (reatribuição). Eventos de um entregador cada disparam
  no COMMIT na ordem das escritas: duas transações que escrevem linhas
  diferentes de dois entregadores em ordens opostas podem entrar em deadlock no
  COMMIT. O drill reproduz: uma recebe `40P01` e volta inteira (sem revisão nem
  escrita), a outra commita. O erro chega a quem chamou como qualquer `40P01`.
- **Janela de lock do deploy, agora limitada.** A migration da coluna segura
  ACCESS EXCLUSIVE em `DeliveryOrder` só até o próprio COMMIT; enquanto espera
  essa trava, leitores novos esperam no máximo 5 s. A migration dos gatilhos
  não bloqueia leitura; escritores das tabelas que ela já travou esperam
  enquanto ela espera a próxima, cada espera abaixo de 5 s (no pior caso, os de
  `DeliveryOrder` somam as quatro esperas seguintes). Falhou, o operador marca
  `20260927180100` como revertida (`prisma migrate resolve --rolled-back`) e
  repete; a migration é idempotente.
- **`xmin` e a volta do contador.** A comparação é em 32 bits e a tupla
  congelada guarda o xid original. Só uma linha de revisão que ficou 2^32
  transações sem ser reescrita, e cujo xid original seja exatamente o da
  transação atual, faz essa transação não subir a revisão daquele entregador (o
  evento seguinte sobe).
- **Recibo e `Tenant` (lido, não medido).** A migration do recibo faz
  `ADD COLUMN` em `DeliveryRun` (ACCESS EXCLUSIVE até o COMMIT) antes da FK
  para `Tenant`, que pede SHARE ROW EXCLUSIVE em `Tenant`. Um escritor de
  `Tenant` no meio do deploy faria leituras de `DeliveryRun` esperarem até o
  `lock_timeout` de 5 s. Não foi alterado nesta revisão nem exercitado pelo
  drill.

## Janela e limites

A janela das migrations novas (`b88e662d..`) passa com zero findings. A janela
do manifesto (`1dcb53ba..`) continua com 21: os 20 históricos que dependem da
convergência com `6d720b20` e `20260925140000_operational_snapshot_drop_short_index`
(`drop-index`), que não é deste trabalho e continua bloqueado. A convergência
também exige schema inalterado desde `6d720b20`, o que já não vale; o preflight
integral precisa ser refeito no candidato final.

A prova usa o verificador da working tree sobre SQL commitado. Não executa a
API N-1 nem a N como processo, não mede carga e não substitui as specs de
integração. Nenhuma regra, parser ou política foi alterada; o SQL mudou só
onde descrito acima, antes de qualquer merge ou deploy.

## 3.6: o aviso do canal do portal (28/09)

`20260928090000_courier_portal_notify`
(`9529573e6edb68e19d80e1dab4272e312cbb2fddaeafca14bc9dab3c57461080`) entra
depois das quatro acima e também não foi para a main nem para ambiente algum. É
um `BEGIN ... COMMIT` com o `lock_timeout` de 5 s e três instruções, as três
bloqueadas pela política e agora com exceção exata:

| Instrução                                                                      | Regra                   | SHA-256 da instrução |
| ------------------------------------------------------------------------------ | ----------------------- | -------------------- |
| `CREATE OR REPLACE FUNCTION courier_portal_bump`                               | `function-or-procedure` | `e44461a6…`          |
| `CREATE OR REPLACE FUNCTION courier_link_revoked_notify`                       | `function-or-procedure` | `f305ba5b…`          |
| `DO` que cria os dois gatilhos AFTER por linha em `CourierRunToken` (ausentes) | `do-block`              | `e402a878…`          |

- `courier_portal_bump` é a do 3.1 (mesmo upsert, mesmo filtro por `xmin`) com
  um `pg_notify('courier_portal', tenant:filial:entregador:revisão)` só quando
  a revisão subiu. O aviso é transacional: sai no COMMIT e some no ROLLBACK.
- `courier_link_revoked_notify` só avisa `revoked:<id do link>` quando o link é
  revogado, tem o prazo mexido ou é apagado; não sobe revisão. A desativação do
  entregador já sobe a revisão pelos gatilhos do 3.1 e acorda por esse caminho.
- Só ids e a revisão viajam; nenhum dado de pedido, cliente ou endereço.

[Recibo](migration-entregas-v3-canal-local-2026-09-28.json): **32 grupos PASS**
em PostgreSQL 18.4, mesmo ambiente da prova de 27/09, cluster parado e
removido. A [tentativa 1](migration-entregas-v3-canal-local-2026-09-28-attempt-1.json)
é a mesma prova antes das exceções: 32 PASS e a janela das cinco migrations
bloqueada exatamente pelos três findings acima. As duas usam o commit
`435f7e40` (SQL final) e o mesmo runner (`f0b3feb7…`); só o verificador muda.
Os 30 grupos anteriores continuam passando sobre os mesmos bytes das quatro
migrations de 27/09.

Os dois grupos novos, com um cliente escutando `courier_portal`:

- **Só depois do COMMIT, só ids, nunca no ROLLBACK.** Antes da migration a
  subida é silenciosa; instalar não avisa nem sobe nada. Com o escritor aberto,
  zero avisos; seis escritas numa transação dão um aviso, com a revisão igual à
  commitada. ROLLBACK e savepoint desfeito: zero; savepoint liberado: um.
  Reatribuição avisa os dois entregadores; outra loja leva os próprios ids; o
  escritor N-1 avisa. GPS, presença, rastreio, escrita de mesmo valor, conta de
  mesa e conta de balcão sem entrega ficam em silêncio. Revogação, prazo e
  DELETE do link avisam `revoked:<id>`; ROLLBACK e mesmo valor não; nenhuma
  revisão se move por eles. Os 10 avisos observados têm a forma
  `tenant:filial:entregador:revisão` ou `revoked:<id>`.
- **Reexecução e falha por trava.** Arquivo inteiro e instrução a instrução:
  mesmos OIDs e definições, nenhuma revisão nem aviso. Com um escritor segurando
  `CourierRunToken`, a migration espera só ali (SHARE ROW EXCLUSIVE, nenhuma
  outra tabela do portal travada); leituras passam com `lock_timeout` de
  150 ms, uma escrita nova no link é recusada (`55P03`) e as escritas do portal
  continuam commitando com a subida silenciosa. Em 5 s a migration falha com
  `55P03`, a `courier_portal_bump` volta byte a byte à do 3.1, e a repetição
  aplica.

Na API, `courier-portal-changes.integration.spec.ts` prova o mesmo pelo caminho
real (acorda no COMMIT, não acorda no ROLLBACK, 404 durante a espera quando o
link é revogado ou o entregador desativado).

**Uma execução descartada.** A primeira execução final (32 PASS, janela V3 com
zero findings) terminou `FAILED` só na limpeza: o checkpoint de desligamento
passou do `pg_ctl -t 30` com a máquina carregada. O diretório foi removido à
mão e a prova rodou de novo, sem mudança de código; o recibo acima é a segunda.

Janela: a das migrations novas (`b88e662d..`, agora cinco arquivos) passa com
zero findings; a do manifesto (`1dcb53ba..`) continua com os mesmos 21 de
antes, nenhum deste trabalho. Nenhuma regra, parser ou política foi alterada.

## 4.4: as ocorrências da entrega (28/09)

`20260928140000_ocorrencias_da_entrega`
(`611fa0bd5b85d8934400a675bcde1d46579d7b56e5e6c1174c9275c908d61089`) entra
depois de `20260928120000_declaracao_da_porta` (4.1, sem finding: tabela,
CHECKs e chaves, sem função nem `DO`) e também não foi para a main nem para
ambiente algum. É um `BEGIN ... COMMIT` com o `lock_timeout` de 5 s: as tabelas
`DeliveryIncident` e `DeliveryIncidentEntry` com CHECKs nomeadas guardadas
contra NULL, o índice único parcial de uma ativa por (entrega, tentativa,
tipo), chaves compostas RESTRICT, os gatilhos da revisão do portal na tabela
NOVA e, por último, três colunas nulas sem default na `DeliveryOrder`
(`attemptEndedAt`, `attemptEndedBy`, `attemptEndIncidentId`). Duas instruções
são bloqueadas pela política e agora têm exceção exata:

| Instrução                                                                               | Regra                   | SHA-256 da instrução |
| --------------------------------------------------------------------------------------- | ----------------------- | -------------------- |
| `CREATE OR REPLACE FUNCTION courier_portal_delivery_incident_changed`                   | `function-or-procedure` | `dc38de25…`          |
| `DO` que cria os dois gatilhos de restrição adiados em `DeliveryIncident` (se ausentes) | `do-block`              | `c7d9adda…`          |

- A função só chama `courier_portal_bump` (INSERT) ou `courier_portal_bump_pair`
  (UPDATE) do 3.1/3.6 para o entregador que a ocorrência congelou; não tem
  `notify` próprio — o aviso é o da subida.
- O gatilho de UPDATE observa exatamente as 17 colunas que a vista do portal lê
  da ocorrência (o contrato de inventário da API compara as duas listas).
  `instructionFetchedAt` fica fora de propósito: é a própria leitura do portal
  que o carimba.
- **Fronteira registrada:** o gatilho da `DeliveryOrder` não foi recriado, então
  `attemptEndedAt` sozinho não sobe revisão. Todo escritor dessa coluna escreve,
  na mesma transação, uma coluna observada (a ocorrência resolvida com
  `RETURN_TO_STORE`, o status da entrega). A prova mostra o silêncio da coluna
  isolada; a API prova o caminho real.

[Recibo](migration-entregas-v3-ocorrencias-local-2026-09-28.json): **35 grupos
PASS** em PostgreSQL 18.4, mesmo ambiente das provas anteriores, cluster parado e
removido. A [tentativa 1](migration-entregas-v3-ocorrencias-local-2026-09-28-attempt-1.json)
é a mesma prova antes das exceções: 35 PASS e a janela das sete migrations
bloqueada exatamente pelos dois findings acima. As duas usam o commit
`cb0d0371` (SQL final) e o mesmo runner (`e5f2afaa…`); só o verificador muda.
Os 32 grupos anteriores continuam passando sobre os mesmos bytes das cinco
migrations de 27 e 28/09 (a de 4.1 entra na janela e no deploy, sem finding).

Os três grupos novos:

- **Aditiva, uma revisão no COMMIT, só ids.** Instalar não sobe revisão nem
  avisa; as entregas existentes só ganham as três chaves nulas; o escritor N-1
  da entrega continua gravando. Relato + fio + repetição + escrita observada da
  parada numa transação: zero avisos com o escritor aberto, uma revisão e um
  aviso no COMMIT. ROLLBACK e savepoint desfeito: zero. Cada uma das 17 colunas
  observadas sobe o entregador uma vez (os dois na troca de entregador); 16
  escritas ficam em silêncio (leitura da instrução, autores, texto do relato,
  motivo, ação pedida, severidade, encaminhamento, referência, `updatedAt`,
  mesmo valor, o fio, a ocorrência sem entregador e as colunas da tentativa na
  entrega). Os 5 avisos observados têm a forma `tenant:filial:entregador:revisão`.
- **Reexecução e falha por trava.** O arquivo inteiro de novo falha fechado
  (`42P07` na primeira tabela) e não muda nada; a função e o bloco sozinhos são
  no-op com os mesmos OIDs. Com um escritor segurando uma linha da
  `DeliveryOrder`, a migration espera na primeira chave composta (SHARE ROW
  EXCLUSIVE): leituras passam com `lock_timeout` de 150 ms, uma escrita nova é
  recusada (`55P03`), e em 5 s tudo volta (tabelas, função, gatilhos, colunas).
  Com um leitor longo, a migration espera no primeiro `ADD COLUMN` (ACCESS
  EXCLUSIVE) e leitores novos ficam na fila até o `lock_timeout` de 5 s — a
  mesma fronteira da coluna de 27/09 —; a migration falha e nada muda. A
  repetição aplica nos dois casos.
- **NULL não passa.** Os cinco formatos do caminho de escrita (relato, nível
  corrida, conflito do sistema encaminhado, ciência + instrução + leitura +
  "Entendi", cancelada com a mercadoria na moto) e o fio são aceitos; 8 formas
  inválidas são recusadas pela CHECK que as nomeia; a segunda ativa do mesmo
  tipo na mesma tentativa colide no índice parcial (`23505`); e nenhuma CHECK
  das duas tabelas avalia NULL com qualquer coluna anulada sobre as linhas
  válidas.

Na API, `delivery-incident-table.integration.spec.ts` prova as CHECKs e chaves e
`courier-portal-revision.integration.spec.ts` o inventário da projeção e cada
coluna observada da ocorrência.

Janela: a das migrations novas (`b88e662d..`, agora sete arquivos) passa com
zero findings; a do manifesto (`1dcb53ba..`) continua com os mesmos 21 de
antes, nenhum deste trabalho. Nenhuma regra, parser ou política foi alterada.

## 5.5: o replanejamento acorda o portal (28/09)

`20260928140000_revisao_do_plano_no_portal`
(`dbca4c14f5de6ed941f4df1060bcbac9eb019662a21c418734c365f7dac6bde3`) entra
depois de `20260928100000_plano_da_corrida` (5.2) e
`20260928120000_declaracao_da_porta` (4.1), as duas aditivas e sem finding.
Nenhuma foi para a main nem para ambiente algum. É um `BEGIN ... COMMIT` com o
`lock_timeout` de 5 s e uma instrução bloqueada pela política, agora com
exceção exata:

| Instrução                                                                                 | Regra      | SHA-256 da instrução |
| ----------------------------------------------------------------------------------------- | ---------- | -------------------- |
| `DO` que cria, quando ausentes, os gatilhos adiados em `legPlanRevision` e `planRevision` | `do-block` | `2f8bbd68…`          |

- Os dois gatilhos (`DeliveryOrder_courier_portal_plan_update` e
  `DeliveryRun_courier_portal_plan_update`) são de restrição, adiados, por
  linha, e chamam as funções do 3.1 (`courier_portal_delivery_order_changed`,
  `courier_portal_delivery_run_changed`). Nenhuma função é criada ou trocada.
- Por que gatilhos novos e não a lista dos antigos: trocar a lista é `DROP` +
  `CREATE`, e o `DROP TRIGGER` pede ACCESS EXCLUSIVE (leitura parada durante o
  deploy). Um `CREATE TRIGGER` a mais pede SHARE ROW EXCLUSIVE.

[Recibo](migration-entregas-v3-plano-local-2026-09-28.json): **34 grupos
PASS** em PostgreSQL **18.6** (PGDG, `/usr/lib/postgresql/18/bin`, fora do
repositório, sob `unshare --user --map-user=1000`; o diretório do socket
`/var/run/postgresql` foi liberado para esse usuário só neste container),
Node v22.23.2, cluster loopback com SCRAM, parado e removido. A
[tentativa 1](migration-entregas-v3-plano-local-2026-09-28-attempt-1.json) é a
mesma prova antes da exceção: 34 PASS e a janela V3 (agora oito arquivos)
bloqueada exatamente pelo finding acima. As duas usam o commit `b56734f1` (SQL
final) e o mesmo runner (`36911f52…`); só o verificador muda. Os 32 grupos
anteriores continuam passando sobre os mesmos bytes; o drill passou a listar as
três migrations novas da janela V3 e a contar doze gatilhos do portal depois
do deploy inteiro.

Os dois grupos novos, com um cliente escutando `courier_portal`:

- **Uma subida por replanejamento, nada pelas linhas do plano.** Antes da
  migration, escrever só `legPlanRevision`/`planRevision` não sobe revisão nem
  avisa (o buraco que ela fecha). Instalar não sobe nem avisa. A revisão da
  perna sobe o entregador da parada uma vez; a da corrida, o da corrida. A
  transação de replanejamento (cabeça da corrida e duas pernas) não avisa
  enquanto aberta e avisa uma vez no COMMIT. O despacho, que muda o `status`
  (gatilho do 3.1) e a revisão da perna (gatilho novo) na mesma linha, sobe uma
  vez. ROLLBACK e savepoint desfeito: nada. Em silêncio: escrita de mesmo
  valor, colunas do plano sem a revisão, parada sem entregador, INSERT e
  expiração da prévia, e os carimbos de recebido e ciência do portal (5.7).
  Outra loja leva os próprios ids; os gatilhos do 3.1 seguem iguais.
- **Reexecução e falha por trava.** Arquivo inteiro e instrução a instrução:
  mesmos OIDs e definições de gatilhos e funções, nenhuma revisão nem aviso.
  Com um escritor segurando `DeliveryRun`, o bloco trava `DeliveryOrder` (SHARE
  ROW EXCLUSIVE, concedida) e espera `DeliveryRun`; a leitura das duas passa
  com `lock_timeout` de 150 ms, e uma escrita de parada espera atrás da trava
  já tomada e é recusada pelo próprio `lock_timeout` (`55P03`). Em 5 s a
  migration falha com `55P03`, nenhum gatilho do plano fica de pé, a escrita
  de parada passa, e a repetição aplica.

Na API, `delivery-run-replan.integration.spec.ts` prova o mesmo pelo caminho
real: a aplicação sobe a revisão do portal uma vez (e a prévia, a recusa por
base velha e o rollback forçado, nenhuma). Sem esta migration, três casos
falham (`Expected: 11, Received: 10` no RUN06).

Janela: a das migrations novas (`b88e662d..`, agora oito arquivos) passa com
zero findings; a do manifesto (`1dcb53ba..`) continua com os mesmos 21 de
antes, nenhum deste trabalho. Nenhuma regra, parser ou política foi alterada.

## Junção do 4.4, do 5.5 e da Sinapse (28/09)

As três linhas de migration da V3 (4.4 e 6.5 na branch de integração, o
inc. 5 e o inc. 8 em branches irmãs) foram juntadas por merge. Nenhum SQL mudou
na junção: os arquivos são os bytes que cada prova executou.

- **Ordem.** `20260928100000_plano_da_corrida` (5.2) →
  `20260928120000_declaracao_da_porta` (4.1) e
  `20260928120000_sinapse_chegada_config_da_filial` (8.3) →
  `20260928120100_sinapse_chegada_chave_do_tenant` →
  `20260928130000_sinapse_chegada_capacidade` →
  `20260928140000_ocorrencias_da_entrega` (4.4) →
  `20260928140000_revisao_do_plano_no_portal` (5.5) →
  `20260928140000_sinapse_chegada_qualidade` →
  `20260928150000_sinapse_chegada_roteirizador`. Os três arquivos de
  `140000` saem na ordem do nome (o Prisma ordena o diretório inteiro).
- **Dependências.** A revisão do plano no portal usa as colunas do 5.2 e as
  funções do 3.1; as ocorrências usam `courier_portal_bump`/`_pair` do 3.1/3.6.
  Nenhuma das duas troca função da outra: cada uma cria só os próprios
  gatilhos, e o 4.4 não recria o gatilho da `DeliveryOrder`. As da Sinapse não
  tocam tabela da V3.
- **Exceções.** As três exatas da V3 (duas do 4.4, uma do 5.5) e a da chave do
  tenant da Sinapse (8.3), cada uma com o `statementSha256` e o
  `migrationSha256` que a própria prova registrou: 51 exceções, 26 presas ao
  arquivo inteiro.

Recibos, em PostgreSQL 18.4 (`@embedded-postgres/linux-x64@18.4.0-beta.17`,
fora do repositório, sob `unshare --user --map-user=1000`), Node 22.23.2,
cluster parado e removido nas duas:

| Recibo | Commit | Grupos | Janela V3 | Janela Sinapse | Manifesto |
| --- | --- | --- | --- | --- | --- |
| [junção do inc. 5](migration-entregas-v3-juncao-inc5-local-2026-09-28.json) | `f720ca5b` | **37 PASS** | 9 arquivos, 0 findings | — | os mesmos 21 |
| [junção do inc. 8](migration-entregas-v3-juncao-inc8-local-2026-09-28.json) | `e180b625` | **41 PASS** | 9 arquivos, 0 findings | 5 arquivos, 0 findings | os mesmos 21 |

Os grupos são a soma dos lados: os 32 de antes, os três do 4.4, os dois do
5.5 e os quatro da Sinapse. O deploy do histórico inteiro (274 migrations no
recibo final) aplica cada arquivo uma vez, com o checksum igual ao hash do
arquivo, num banco vazio e sobre o N-1, e o segundo deploy não muda o livro.
Depois do deploy inteiro a revisão do portal tem 7 funções e 14 gatilhos: os
10 do 3.1, os 2 da ocorrência e os 2 do plano.

A janela V3 passou a ser os nove arquivos da V3 (o 4.1 incluído, como nos dois
ramos irmãos) e deixa de fora só os da Sinapse, que têm janela própria. Nenhuma
regra, parser ou política foi alterada.
