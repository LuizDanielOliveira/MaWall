# 29/09/2026, sessão local: análise por leitura de código da faixa 6dfcae92 → 9373a79c (PRs #375–#395)

Registro para o Program Truth. A base é o `main`
`9373a79cf9d19d72651df1917e513be1ea02b870`, o merge da #395. A faixa analisada
começa em `6dfcae9271d515e532e73ec30d98add7d90fc4b2` (merge da #365), a âncora
do [registro da sessão local de 26/09](./owner-reports-2026-09-26-sessao-local.md),
e cobre os 19 commits que a `main` recebeu em 27 e 28/09.

**Fonte:** sessão local do MaWall em 29/09/2026, na máquina Windows do dono,
lendo a faixa com `git log`, `git show` e `git merge-tree` num worktree LF
criado de `9373a79c`. Isto é uma **análise por leitura de código**, não relato
do dono nem leitura de produção: nenhum comando rodou contra a Railway, nenhum
teste foi executado por esta análise e nenhum valor de variável foi lido. Cada
achado traz arquivo e linha na árvore de `9373a79c` (caminhos relativos a
`restaurant-os/`) e foi conferido pela sessão antes de entrar aqui; os achados
apontados por leitores auxiliares que não fecharam na conferência ficaram de
fora. A tabela de rebase foi lida às 23:56 de 28/09 (-03:00), quando a API do
GitHub dizia #373 e #374 CONFLICTING e as outras sete MERGEABLE; entre 23:35 e
00:03 de 29/09, D2, D3, D4 e D1 mesclaram `origin/main` (`4869ee1e`,
`c0ce0eef`, `9a18557b`, `85e3b9d7`) e, na releitura desta sessão em 29/09,
`git merge-tree` contra `9373a79c` fecha limpo para as quatro e o GitHub mostra
as nove MERGEABLE (#396 em rascunho no mesmo branch da faixa fica fora da
rodada). Nenhum segredo, e-mail ou dado pessoal aparece aqui.
Nenhum blocker muda de estado por este documento; o que ele faz é reancorar o
Program Truth em `9373a79c` e registrar, por blocker, o que a faixa mudou.

## O que entrou, por tema (19 commits, 27–28/09)

- **Migrations: 258 → 276** (18 novas), head por nome
  `20260928170000_sinapse_chegada_resultado`. Todas aditivas, exceto uma (ver
  achado 2).
- **Entregas V2/V3, núcleo:** #375 `DeliveryRun`, Recolher e Sinapse Chegada em
  OBSERVE; #376 doca da Central; #379 e #380 Recolher e o "Entreguei" do portal
  concluindo pedido, cozinha e estoque; #384 uma corrida física por entregador
  (dois 409 novos no despacho); #386 ocorrências, custódia de pagamento duplo e
  correção do recibo; #387 e #391 replanejamento, Sinapse (config por filial,
  qualidade, matriz Mapbox paga, "Despachar esta corrida", resultados); #390
  ocorrências na Central e correção de destino.
- **Portal do entregador:** #378; #381 (revisão no servidor, dez gatilhos
  adiados); #385 (long-poll via `LISTEN`, declaração da porta); #389 (ganhos e
  recibo); #392 (acessibilidade).
- **Canal iFood:** #377, eleição justa por conexão, erro por item e recuo
  exponencial nas três varreduras de progresso.
- **Loja pública:** #394 BrasilAPI como segunda base de CEP; #395 alerta "link
  não localiza endereço".
- **Qualidade e rollout:** #393 (compatibilidade N-1, censo de rollback, ensaio
  de rollback de código); #388 (só docs).

## Achados confirmados por leitura, com arquivo e linha

1. **O manifesto beta mente e nada acusa.**
   [`docs/releases/rel-00-beta-candidate.json`](../rel-00-beta-candidate.json)
   linhas 14 e 17 dizem `20260923150000_ifood_orders_production_grants` e
   `migrationCount: 256`; a pasta `services/api/prisma/migrations` tem 276
   diretórios e o último por nome é `20260928170000_sinapse_chegada_resultado`.
   `scripts/lib/release-candidate.mjs:1040-1046` só valida o formato do head por
   regex, não o compara com a pasta. A #368 (A3) regrava o manifesto pelo
   tooling, mas grava `20260926120000`/258, já obsoleto.
2. **Uma migration irreversível.**
   `services/api/prisma/migrations/20260928120100_sinapse_chegada_chave_do_tenant/migration.sql:11`
   faz `ALTER TYPE "TenantFeatureFlagKey" ADD VALUE`; o próprio arquivo (linha 8) diz que "a volta é restore, não rollback". As outras 17 são aditivas.
3. **O motor de alertas passou a escrever negócio.**
   `services/api/src/operational-alerts/alerts-engine.service.ts:2595` e
   `:2605` chamam `openDoorConflictWithin` e `settlePaidPaymentIncidentWithin`
   (fecham conflito de pagamento na porta e ocorrência quitada); o arquivo
   importa seis módulos de `../delivery/` (linhas 46–64 e 116). Na varredura
   por filial, `checkIfoodGrantExpiry` roda na linha 517 e os três detectores
   novos de entrega nas linhas 540–542; o `catch` por filial (linhas 545–563)
   marca `failed` e abandona o claim se qualquer detector novo lançar.
4. **Dado pessoal em tabela que o banco recusa apagar.**
   `services/api/prisma/schema.prisma:3633` `DeliveryRunReceiptRevision.countReason`
   (texto livre do operador, "pode nomear alguém"); gatilho
   `DeliveryRunReceiptRevision_append_only` BEFORE UPDATE, DELETE ou TRUNCATE
   (`20260927200000_recibo_da_corrida/migration.sql:201-202`);
   `services/api/src/tenants/tenant-lifecycle.service.ts:241` põe a tabela em
   RESTRICT no encerramento do tenant;
   `services/api/src/data-retention/retention-policy.ts:347-353` a classifica
   `AUDIT`, `ARCHIVE_ONLY`, 1.825 dias. Está declarado no
   [inventário LGPD](../../lgpd-inventario-dados-pessoais.md) (linha 216); cabe
   ao dono aceitar por escrito ou pedir redação na escrita.
5. **Regra de dinheiro invertida no portal (FIN07).** `0ddce3cc` (#389) remove
   `settledAt: { not: null }` dos filtros de histórico e ganho em
   `services/api/src/delivery/courier-link.service.ts` (o comentário novo está
   em :862-864; o apagado dizia "briga marcada no fim do dia"). É decisão de
   produto com teste, e precisa de ratificação do dono.
6. **Endereço do cliente no fio da ocorrência.** `172dd0d8` (#390),
   `services/api/src/delivery/delivery-incident.service.ts:142`: a correção de
   destino (`correctDestination`, :571) grava "Antes:/Depois:" com rua,
   bairro e coordenadas em `DeliveryIncidentEntry.body`. Inventariado (linha
   219 do inventário), 90 dias depois de encerrada.
7. **CEP a um terceiro novo, sem inventário.**
   `services/api/src/public-store/brazilian-address.ts:193` chama
   `brasilapi.com.br` (o ViaCEP está em :159); a seção 6 do
   [inventário LGPD](../../lgpd-inventario-dados-pessoais.md) (linha 324) lista
   só a Mapbox entre os destinos de endereço, e o arquivo não menciona ViaCEP
   nem BrasilAPI. A PR #394 declara que o `gate:local` completo não rodou nela
   (coberto depois pelo #395).
8. **Contrato de tipos furado.**
   `services/api/src/integrations/channel-logistics-reporter.service.ts:141-142`
   faz `'channel-logistics-reporter' as BackgroundJobName`; o nome não existe
   no union de `services/api/src/background-jobs/background-jobs.types.ts:25-41`.
9. **Gatilhos adiados em `Bill` no commit de todo pedido iFood.**
   `20260927180100_courier_portal_revision_triggers/migration.sql:346-348` cria
   `Bill_courier_portal_insert` AFTER INSERT, DEFERRABLE INITIALLY DEFERRED;
   `services/api/src/integrations/channel-bill.ts:232-233` é o
   `tx.bill.create` que o dispara. A própria migration admite (linhas 34–41)
   um deadlock 40P01 residual no COMMIT entre dois entregadores; não há retry
   provado para esse caso.
10. **Carimbos de migration repetidos.** `20260928120000` aparece duas vezes e
    `20260928140000` três; o repositório já tinha `20260713170000`,
    `20260829180000` e `20260902120000` duplicados. A ordem por nome resolve,
    mas "head = último por nome" fica frágil.
11. **Tipos apagados do cliente do painel.** `3686ae72` (#385) removeu de
    `apps/web/src/lib/api.ts` os tipos `DeliveryRunReceipt*` e
    `api.deliveryRunReceipt`; nenhuma das nove branches da rodada os usa.

Também lido: `20260927200100_recibo_da_corrida_codigo_da_parada/migration.sql:12`
é `CREATE INDEX CONCURRENTLY` sem `IF NOT EXISTS`, então um build interrompido
no meio exige DROP manual e `migrate resolve`.

Verificado e **ausente** em toda a faixa: teste pulado ou afrouxado, teto de
bundle subido, rota sem guarda, catraca de tenant contornada, segredo.
`services/api/scripts/lint-budget.mjs` **desceu** sete tetos na #377
(`no-unsafe-argument` 113 → 112, `no-unsafe-member-access` 245 → 240,
`require-await` 299 → 294, `no-unsafe-assignment` 162 → 161, `no-unsafe-call`
30 → 29, `no-unsafe-return` 41 → 38, `no-base-to-string` 22 → 21); isso aperta
D1 e D3.

## O que cada branch da rodada de 26/09 precisa refazer

Leitura de 28/09 às 23:56, conferida por `git merge-tree` de cada branch contra
`9373a79c` antes dos merges da madrugada; o parágrafo depois da tabela diz o
que já foi feito até a releitura de 29/09.

| Branch (PR)                               | Conflito textual                                                                                                                                                                                                                                                                                      | Mudança semântica a absorver                                                                                                                                                                 | Migration a renumerar                                                                                                                                                           | Provas a repetir                                                            |
| ----------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| **D1** `mp-conciliacao-d1` (#374)         | **Três arquivos:** `SettingsCenter.tsx:80-114` (lazy `SinapseArrivalPanel` da main × `SettlementReconciliationPanel` de D1; manter os dois), `check-web-design-contract.mjs:52-61` (manter as duas folhas), `http-idempotency-route-inventory.spec.ts` (D1 295/245 × main 316/266 → 317/267 + sha256) | `tenant-isolation.contract.json` v14 continua válido (main em 13), mas regerar sobre a ponta; `prisma generate`; `apiFetch` agora exportado; lint-budget mais apertado                       | **Sim:** `20260926180000` ordena antes de 16 já aplicadas → carimbo acima de `20260928170000`                                                                                   | drill de migration, integração Postgres, `gate:local`                       |
| **D3** `grant-stale-alerta` (#373)        | **Um bloco:** construtor de `alerts-engine.service.ts` (`realtime` da main × `secrets` de D3; manter ambos); `ifood-grant-stale-alerts.spec.ts:113-127` constrói por posição (9.º argumento) → ajustar a posição ou acrescentar `undefined`                                                           | O motor agora escreve negócio e roda três detectores novos depois de `checkIfoodGrantExpiry`; D3 não mede o `deferred` do #377                                                               | Não                                                                                                                                                                             | `alerts-engine.service.spec`, `alerts-engine.integration.spec`, lint-budget |
| **D4** `drain-sequencia` (#371)           | Nenhum                                                                                                                                                                                                                                                                                                | Nenhuma: `integration-sync.service.ts` intocado; o #377 remove a fragilidade do teste de "mesmo instante"                                                                                    | **Sim:** `20260926150000` colide de prefixo com `delivery_run_e_recolhimento` e fica atrás de 17 aplicadas; o BIGSERIAL reescreve `ProviderCommandJournal` sob ACCESS EXCLUSIVE | `prisma generate`, `ifood-polling-pilot.integration`, drill                 |
| **A3** `manifesto-migration-head` (#368)  | Nenhum                                                                                                                                                                                                                                                                                                | **Obsoleta:** grava `20260926120000`/258; a verdade é `20260928170000`/276 (278 depois de D1 e D4) e os dois fingerprints mudaram                                                            | n/a                                                                                                                                                                             | re-medir sobre a main final; mesclar **por último**                         |
| **B9** `registro-26-09-sessao` (#372)     | Nenhum                                                                                                                                                                                                                                                                                                | Ancorava `6dfcae92` (19 commits atrás; teto 25 em `check-program-truth.mjs:175`, sete dias em :178): passava em 29/09 e expiraria por volta de 03/10. Este registro a reancora em `9373a79c` | n/a                                                                                                                                                                             | `check-program-truth`, projetor e testes do projetor                        |
| **D2** `rotulo-provedor-salao` (#366)     | Nenhum                                                                                                                                                                                                                                                                                                | Nenhuma (`floor.hero` continua no núcleo i18n)                                                                                                                                               | n/a                                                                                                                                                                             | typecheck                                                                   |
| **D5** `painel-autoridade-chunk` (#369)   | Nenhum                                                                                                                                                                                                                                                                                                | `LAZY_ONLY_BY_SECTION` do budget mudou três vezes na faixa                                                                                                                                   | n/a                                                                                                                                                                             | `check-web-bundle-budget.mjs` na main nova                                  |
| **D7** `prettier-arquivos-antigos` (#367) | Nenhum                                                                                                                                                                                                                                                                                                | `.prettierignore` ganhou `rastreabilidade.md` (gerado, testado byte a byte)                                                                                                                  | n/a                                                                                                                                                                             | `prettier --check`                                                          |
| **D9** `desktop-testes-rm-retries` (#370) | Nenhum                                                                                                                                                                                                                                                                                                | Nenhuma                                                                                                                                                                                      | n/a                                                                                                                                                                             | testes do desktop                                                           |

Estado na releitura de 29/09: D1 mesclou a main em `85e3b9d7` (00:02) com a
migration renumerada para `20260929020000_payment_settlement_reconciliation`;
D4 em `9a18557b` (00:00) com `20260929010000_provider_command_journal_sequence`;
D3 em `c0ce0eef` (00:00), construtor com `realtime` e `secrets`; D2 em
`4869ee1e` (23:35 de 28/09). A3, D5, D7 e D9 continuam sobre `6dfcae92`. As
provas da última coluna não foram verificadas por esta análise.

Ordem sugerida: D2, D7, D9, D5 → D4 (renumerada) → D3 → D1 (renumerada) → B9 →
A3 (re-medida por último). Cada uma com `gate:local` verde no rebase; nada pula
teste.

## Impacto no piloto do iFood

- **Polling e drain** (`services/api/src/integrations/integration-sync.service.ts`):
  intocados nos 19 commits.
- **#377 nas varreduras de progresso**
  (`services/api/src/integrations/channel-order-progress.service.ts`):
  positivo. Uma loja com acúmulo não ocupa as 50 vagas da rodada (o caso que a
  suíte de integração mediu em 27/09: 300 entregas da logística reversa na
  frente do pedido do piloto), e erro por vínculo não aborta a rodada. Atenção
  operacional: vínculo recusado por `mayProcessOrder` (:523, só em produção)
  recua de 1 para até 30 min em memória (`SWEEP_RETRY_BASE_MS` e
  `SWEEP_RETRY_MAX_MS`, :98-99). Depois de corrigir o grant, pedidos **já
  recusados** podem levar até 30 min para reportar; os novos entram na próxima
  rodada. Não há métrica de `deferred`.
- **#375, reporter de logística reversa**
  (`channel-logistics-reporter.service.ts`): checkpoint durável com
  `REPORT_MAX_AGE_MS = 24 h` (:108), então o primeiro tick depois do deploy relê
  até 24 h (dedupe pelo diário); `REPORT_ARRIVED_AT_ORIGIN` passou a ser
  condicional ("se o entregador estava na loja", :33), ou seja, o contrato com
  o parceiro mudou de propósito.
- **Motor de alertas:** o grant é checado antes dos detectores novos (:517
  contra :540–542); uma falha persistente neles marca a filial `failed` a cada
  minuto, sem apagar alertas de canal. D3 entra exatamente nesse motor.
- **Banco:** gatilhos adiados em `Bill` no commit de cada pedido iFood (achado
  9); 18 migrations no auto-deploy da API, uma irreversível e uma com
  `CREATE INDEX CONCURRENTLY` sem `IF NOT EXISTS`. Pela ordem permanente do
  dono, conferir na Railway se a API já convergiu em `9373a79c` antes de
  qualquer merge novo; esta análise não fez essa leitura.

## Program Truth: o que muda no source

- Uma linha de evidência em `9373a79cf9d19d72651df1917e513be1ea02b870`
  apontando para este documento, rotulada como leitura de código.
- Observação "29/09 (leitura da sessão local)" em `BLK-PRIVACY-001` (CEP à
  BrasilAPI sem inventário; texto livre da V3 em tabela append-only),
  `BLK-RELEASE-SCOPE-001` (manifesto beta com head e contagem obsoletos; a
  #368 recalcula pelo tooling e precisa ser re-medida por último),
  `BLK-IFOOD-001` (varreduras de progresso, motor de alertas escrevendo
  negócio, gatilhos adiados em `Bill`) e `BLK-PIX-001` (nada na faixa toca o
  trilho Pix; D1, a conciliação D+1, precisou mesclar a main e renumerar a
  migration, e as provas dela precisam repetir sobre a ponta).
- Nenhum `resolution`, `candidateState`, `publicGate` ou `promotionEligible`
  muda: `NO_GO` preservado. O `baseline_sha` dos três markdown derivados passa
  de `6dfcae92` para `9373a79c` pelo projetor.

## O que fecharia cada achado

| Achado                                              | O que fecha                                                                                                                                                        |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1. Manifesto beta obsoleto                          | #368 re-medida sobre a main final (head `20260928170000`, 276 ou 278) e uma checagem em `release-candidate.mjs` que compare o head declarado com a pasta           |
| 2. Migration irreversível                           | aceite escrito do dono de que a volta é restore, registrado no censo de rollback do #393                                                                           |
| 3. Motor de alertas escrevendo negócio              | teste que prova que um detector novo lançando não abandona o claim antes de `checkIfoodGrantExpiry`, ou separação dos detectores de entrega numa varredura própria |
| 4. `countReason` em tabela append-only              | aceite do dono por escrito no inventário LGPD, ou redação na escrita                                                                                               |
| 5. FIN07 (`settledAt` fora do histórico e do ganho) | ratificação do dono, registrada no documento V3                                                                                                                    |
| 6. Endereço no fio da ocorrência                    | já inventariado; purga de 90 dias observada em produção                                                                                                            |
| 7. CEP à BrasilAPI                                  | ViaCEP e BrasilAPI na seção 6 do inventário LGPD, com o que sai (só o CEP) e o estado                                                                              |
| 8. `as BackgroundJobName`                           | nome no union de `background-jobs.types.ts` e o cast removido                                                                                                      |
| 9. Deadlock 40P01 no commit do pedido iFood         | retry provado no caminho do pedido de canal, ou prova de que o pedido de canal nunca cruza dois entregadores na mesma transação                                    |
| 10. Carimbos repetidos                              | lint de migrations que reprova carimbo duplicado                                                                                                                   |
| 11. Tipos apagados de `api.ts`                      | nada a fazer; só não os reintroduzir nas branches                                                                                                                  |
