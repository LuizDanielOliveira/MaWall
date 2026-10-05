# Producao apos PR418: 2026-10-04 21:10 BRT

Somente leitura leve de rede, sem browser, teste, build, deploy, Wrangler, R2,
Action, tag ou escrita externa. Projeto Railway explicito
`e479532f-934b-48c4-a03b-e4fb52b685e2`, ambiente production, CLI oficial
`C:/Users/Luiz/AppData/Roaming/npm/railway.cmd`.
SHA do merge informado pela coordenacao e confirmado nas entradas Railway:
**8ccb11950948ded585c6463a39f7394ba26ed386**.

## Railway terminal 7/7

Sete `deployment list --limit20 --json`, exit0, 20 entradas por servico,
requisicoes21:10:02.046-02.170 BRT, respostas21:10:03.874-04.924 BRT
(00:10:02-04 UTC em05/10).
Nos sete a entrada MAIS RECENTE ja e **SKIPPED no merge8ccb**, motivo literal
`No changes to watched files`, criada entre00:08:23.625Z e00:08:24.322Z.
Ultimo SUCCESS efetivo nos sete permanece
**d706326356b77591fa6f98be336cec7a7c2583ff**.
Nenhum BUILDING/DEPLOYING/INITIALIZING/WAITING/QUEUED nas listas retornadas.
Isto confirma a classificacao observada Desktop/docs; SKIPPED nao muda o
codigo publicado para8ccb.

| Servico | Ultimo SKIPPED8ccb id | SUCCESS efetivo d706 id |
|---|---|---|
| MaWall | 6b5d6688-20e0-4f05-8d6d-07fd76c496b5 | dc2b528f-d79b-43f6-a229-a2a826e65369 |
| storefront | 6c867270-a7fd-402b-896b-216899f375b2 | 3c15173b-5d30-419e-90e5-6e3f57bf00e2 |
| intelligent-charm/API | 80f6d542-81be-42be-9cfa-94409f1c3546 | 2390c0b0-b8d8-45e8-b8df-450db16b5be3 |
| restaurant-os-worker | 63030aea-9fc6-447e-922f-7f31094de195 | 9871d6f0-e3de-4a3d-b3c8-7d9bab3e4fe6 |
| restaurant-os-worker-outbound | efa8d449-8f00-446f-aef6-acb13335e938 | f155a745-7ea7-49af-8669-f1fc1e4b4293 |
| restaurant-os-worker-analytics | 6cc71416-3bcf-4434-8d43-143e28f1a50d | 862e09fb-77b0-49c4-846f-298974fd759d |
| restaurant-os-kafka-consumer | 50b8caab-7fb0-4c1a-a690-aca83fa57d3d | 9a801d94-e129-42c7-b155-376955948f52 |

## Publico e Actions apos merge

- Painel `https://restaurant-os.up.railway.app/version.json`: HTTP200,
  leitura21:10:26.578-26.942 BRT, service restaurant-os-web,
  commit d706326356b77591fa6f98be336cec7a7c2583ff, builtAt17:31:27.098Z.
- Loja `https://pedir.mawall.com.br/version.json`: HTTP200,
  leitura21:10:26.955-27.285 BRT, service restaurant-os-menu,
  mesmo commit, builtAt17:26:44.447Z.
- API `https://intelligent-charm-production-277c.up.railway.app/api/health/ready`:
  HTTP200, leitura21:10:27.286-27.521 BRT, statusok/databaseconnected,
  databaseup2.56ms, backgroundJobsup/queue/roleapi/producerup,
  alertChannelup/PRONTO/missing vazio; corpo timestamp
  **2026-10-05T00:10:27.270Z**. Readiness nao apresenta SHA; o SHA da API acima
  vem da Railway.
- Actions MaWall: tres GETs exit0, 21:10:26.578-27.856 BRT;
  **enabled=false, queued=0, in_progress=0**.
- Actions siteMaWall: tres GETs exit0, 21:10:27.867-29.205 BRT;
  **enabled=false, queued=0, in_progress=0**.

## Canario recebido: ainda anterior ao merge

CLI logs synthetic-monitor --lines3 --json, exit0, leitura21:10:26.615-29.504 BRT.
Ultimo completed estruturado retornado: **HEALTHY**, durationMs1739,
recoveredfalse, evento **2026-10-05T00:03:05.096686857Z =21:03:05.096 BRT**,
observedAt **2026-10-05T00:02:58.917Z**.
Esse evento precede as entradas do merge00:08:23Z; nao prova um ciclo canario
novo apos o merge. E apenas o ultimo ciclo recebido, cerca de7min24s antes
da leitura. As outras duas linhas nao foram classificadas por este parser.
Nao disparei ciclo, nao alterei pagamentos nem admission/provider.

Roster canonico e versao/tag do watchdog foram tratados pela coordenacao;
esta auditoria nao executou Wrangler nem verificou a versao/tag independentemente.
Convergencia terminal8ccb + HTTP200 D706 nao e passe de desempenho no Mac nem
prova de instalacao/impressao/pagamento. A rodada de otimizacao continua com as
metas originais e evidencias separadas do release Desktop.
