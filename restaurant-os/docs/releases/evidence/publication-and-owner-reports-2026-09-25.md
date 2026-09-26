# 25/09/2026: publicação, relatos do titular e o que falta ler

Registro do dia para o Program Truth. A base é o `main`
`84f29afdae2cfc78e035c2ca3727fd857ba6a8e8`, o merge da #346. Nada aqui foi lido
com acesso à Railway, ao banco de produção ou ao Mercado Pago. O que foi lido de
fora usa só rotas públicas. O que o titular contou é **relato** e está marcado
assim, sem virar prova.

## Merges e publicação

| Hora (UTC)          | Fato                                                                                                                                                                                                                                                       | Fonte                           |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------- |
| antes do merge      | Portão local `pnpm gate:local -- --required`: 53 de 53 etapas verdes em 14,2 min, na árvore combinada `5357a115`. Essa árvore é o `main` `72113d9f` mais #345, #346, #347, #348 e #349, e o portão inclui a integração com Postgres real e 257 migrations. | comentários nas #346 e #349     |
| 14:01:11 a 14:01:39 | #345, #347, #348 e #349 entram no `main`, nessa ordem: `a7cd1a7b`, `6b551303`, `817211e9` e `75b07440`.                                                                                                                                                    | git                             |
| 14:32:04            | #346 entra no `main`: `84f29afd`.                                                                                                                                                                                                                          | git                             |
| a partir de 14:48   | Eventos de deployment da Railway para `84f29afd`.                                                                                                                                                                                                          | eventos de deployment no GitHub |
| 21:04:36            | `/version.json` do painel: commit `75b07440`, build 14:22:20 UTC. A #346 só muda a API (schema, migration e um teste de contrato), então o painel não tinha o que republicar.                                                                              | leitura pública                 |
| 21:04:38            | `/api/health/ready`: HTTP 200, banco conectado, fila e canal de alerta prontos.                                                                                                                                                                            | leitura pública                 |

A árvore de `84f29afd` é a mesma de `5357a115`: as duas têm a tree
`28f55d9feedff74e3ef85cd3534bcbc63eb8e919`. O portão rodou sobre exatamente o
que está no `main`.

**Não prova:** o commit da API em produção, que só aparece na rota autenticada
e não foi lido; CI oficial, que continua indisponível. O portão local não
substitui o gate oficial. Sem promoção, `NO_GO` preservado.

**26/09, relato do dono** ([registro de 26/09](./owner-reports-2026-09-26.md)):
o release `8010f61a` (#358, lote #354–#358) está SUCCESS em API, painel e
quatro workers desde 01:18 UTC de 26/09; `f3e488fe` (#355, só docs) foi
SKIPPED. É relato da sessão local do dono lendo a Railway, sem captura; a
publicação não foi lida pela sessão (`/version.json`, readiness, rota da
frota).

## Banco

- **14:29:52, relato do titular:** o volume do Postgres está em 95%. Ele deu o
  "pode" da #346 com uma condição: não piorar nada no sistema.
- **14:32:04:** a #346 remove, com `DROP INDEX CONCURRENTLY`, o índice curto de
  `OperationalMetricSnapshot`. Ele media 928 MB às 02:52 UTC de 23/09, pelo
  [memorando de capacidade](../postgres-capacidade-decisao-pendente-2026-09-24.md).
  O índice longo tem o curto como prefixo exato, então nenhuma consulta perde
  índice.
- **Não lido pela sessão:** o uso do volume depois do merge. O memorando prevê
  perto de 3.810 MB, cerca de 76%.
- **Captura do titular do painel da Railway, recebida às ~23:18 UTC** (SHA-256
  `a1fb94ef25d9e3d2881981754733f9f53a6732d1ecb5bbbf42af939b15258ad9`; hora da
  captura não lida; deployments a 51–59 min na tela): "postgres-volume is at
  77% capacity", gráfico dos últimos 15 minutos plano a ~3,8 GB de 5,00 GB. É
  leitura de painel num instante, feita pelo titular, não a série de métricas;
  bate com a previsão do memorando. Ritmo de
  crescimento, TTL e dimensionamento continuam pendentes. Detalhes no
  [registro da noite](./owner-reports-evening-2026-09-25.md).

## iFood

A observação completa, com o hash de cada captura, está em
[ifood-portal-observation-2026-09-25.json](ifood-portal-observation-2026-09-25.json).

- **11:29:13:** e-mail "Homologação aprovada" do iFood para o aplicativo
  `mawall-pdv-homologao`, ID `a448a87e-77de-42b8-8be3-4fd2baad0579`, aprovado
  em 22/09/2026: "A partir de agora, você já pode utilizar o aplicativo em
  produção." O Portal mostra o aplicativo como "Parcialmente homologado".
- **13:27:50:** Order e Events estão homologados. Merchant, Catalog, Review,
  Analytics e Shipping mostram "Módulo não homologado".
- **13:33:54, relato do titular:** "e nao tenho merchant id só no app de
  teste!". Ainda não há loja de produção para autorizar.
- **14:29:52, relato do titular:** a etapa B do roteiro das 14:22 UTC foi
  aplicada, com o deploy em andamento. A etapa B é `IFOOD_ORDERS_ENABLED=true` e
  `INTEGRATION_SYNC_ENABLED=true` nos cinco serviços. Sem grant, nada roda.
- **14:36:50, captura do titular da tela de prontidão em produção:** "3 de 19
  verificações atendidas", com a principal pendência sendo "Operação produtiva
  no MaWall", BLOQUEADO. A tela mostra `environment: production`, e
  `productionRuntimeEnabled`, `productionAuthorized` e
  `productionOrdersCapabilityEnabled` estão em `false`. O último só vira `true`
  depois que a API reinicia com a etapa B. Nenhuma leitura foi feita depois
  disso. SHA-256 da captura:
  `85dc87081aaa9b1992ff6ecf8b23198e3563512804a189d79abe11e63e602cdd`.

**Não prova:** nenhuma loja autorizada, nenhum Verificar acesso, nenhum grant e
nenhum pedido real do iFood.

## Mercado Pago

- **14:35:13, relato do titular:** "ESTORNO PIX CONFIRMADO, e testado com
  dinheiro real".
- **Não lido:** o pagamento no PSP e a intenção de estorno no banco. Até a
  noite, o ID do pagamento não tinha sido informado.
- **~23:18 UTC, capturas do titular:** o ID agora é conhecido,
  **180817615060** (Pix, "Transferência bancária", venda R$ 1,00, taxa R$ 0,01,
  reembolso R$ 0,99 mais cancelamento de taxa R$ 0,01, total R$ 0,00; refund
  às 11:34:47 -03:00 pelo relatório de liberações, coerente com o relato das
  14:35:13 UTC). É **prova documental** do painel do PSP, transcrita em
  [mercadopago-pix-refund-owner-observation-2026-09-25.json](./mercadopago-pix-refund-owner-observation-2026-09-25.json);
  o relatório de liberações de setembro/2026 está em
  [mercadopago-released-money-report-transcription-2026-09-25.json](./mercadopago-released-money-report-transcription-2026-09-25.json),
  com o casamento documental do estorno de cartão 180264030918 à leitura de
  23/09. Continua sem GET ao PSP, sem leitura READ ONLY do banco e sem o commit
  da API que processou o estorno. O refund Pix continua sem certificação até
  essa leitura, que agora tem o ID para acontecer.

## Credenciais expostas no chat

- **14:29:52, relato do titular:** o `clientSecret` do aplicativo do iFood, que
  apareceu numa captura, foi trocado. O valor novo não passou pela sessão.
- **14:29:52, relato do titular:** o token do R2 enviado no chat às 10:38:59
  UTC foi apagado.

Nenhum valor de credencial foi registrado aqui.

## O que fecharia cada pendência

| Pendência               | Leitura que fecha                                                                                                                                     |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| Volume depois da #346   | 77% lido pelo titular no painel, captura recebida às ~23:18 UTC (hora da captura não lida; registro da noite); falta a série de métricas para o ritmo |
| Estorno Pix real        | ID conhecido à noite (180817615060); falta o GET ao PSP (`refunded`, `live_mode`) e a intenção `SUCCEEDED`/`REFUNDED` com uma compensação             |
| Loja piloto do iFood    | merchant ID autorizado no Portal e Verificar acesso aprovado no MaWall                                                                                |
| Operação produtiva      | grant válido, conexão ativa e um pedido real controlado aceito, com a comanda impressa                                                                |
| Commit da API publicada | leitura da rota autenticada de identidade da frota                                                                                                    |
