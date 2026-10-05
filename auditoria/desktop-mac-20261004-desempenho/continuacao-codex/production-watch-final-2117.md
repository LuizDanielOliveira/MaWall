# Producao: leitura final 2026-10-04 21:17 BRT

Somente leitura de rede e este recibo local. Sem browser/teste/build/deploy/
Wrangler/R2/Action/tag. Projeto Railway explicito
`e479532f-934b-48c4-a03b-e4fb52b685e2`, production, CLI oficial Railway.

## Railway, 21:17:24-26 BRT / 00:17:24-26 UTC de05/10

Sete comandos deployment list, --limit20, --json, todos exit0 e20 entradas.
Ultima entrada de TODOS os sete: **SKIPPED no merge
8ccb11950948ded585c6463a39f7394ba26ed386**, `No changes to watched files`.
Ultimo SUCCESS efetivo de TODOS: **d706326356b77591fa6f98be336cec7a7c2583ff**.
Nenhum BUILDING/DEPLOYING/INITIALIZING/WAITING/QUEUED nas listas retornadas.

| Servico | Ultimo SKIPPED8ccb id | SUCCESS efetivo d706 id |
|---|---|---|
| MaWall | 6b5d6688-20e0-4f05-8d6d-07fd76c496b5 | dc2b528f-d79b-43f6-a229-a2a826e65369 |
| storefront | 6c867270-a7fd-402b-896b-216899f375b2 | 3c15173b-5d30-419e-90e5-6e3f57bf00e2 |
| intelligent-charm/API | 80f6d542-81be-42be-9cfa-94409f1c3546 | 2390c0b0-b8d8-45e8-b8df-450db16b5be3 |
| restaurant-os-worker | 63030aea-9fc6-447e-922f-7f31094de195 | 9871d6f0-e3de-4a3d-b3c8-7d9bab3e4fe6 |
| restaurant-os-worker-outbound | efa8d449-8f00-446f-aef6-acb13335e938 | f155a745-7ea7-49af-8669-f1fc1e4b4293 |
| restaurant-os-worker-analytics | 6cc71416-3bcf-4434-8d43-143e28f1a50d | 862e09fb-77b0-49c4-846f-298974fd759d |
| restaurant-os-kafka-consumer | 50b8caab-7fb0-4c1a-a690-aca83fa57d3d | 9a801d94-e129-42c7-b155-376955948f52 |

## Publico e Actions apos os merges

- Painel version.json, GET21:17:24.493-24.907 BRT: HTTP200,
  restaurant-os-web, commit D706 completo acima, builtAt17:31:27.098Z.
  URL: https://restaurant-os.up.railway.app/version.json
- Loja version.json, GET21:17:24.931-25.187 BRT: HTTP200,
  restaurant-os-menu, commit D706, builtAt17:26:44.447Z.
  URL: https://pedir.mawall.com.br/version.json
- API ready, GET21:17:25.188-25.442 BRT: HTTP200/statusok,
  databaseconnected/up3.64ms, backgroundJobsup/queue/roleapi/producerup,
  alertChannelup/PRONTO/missing vazio. Timestamp do corpo
  **2026-10-05T00:17:25.179Z**, separado do relogio da leitura.
  URL: https://intelligent-charm-production-277c.up.railway.app/api/health/ready
  Esse endpoint nao informa SHA; SHA da API vem da Railway.
- Actions MaWall relidas21:13:59.308-21:14:00.547 BRT e siteMaWall
  21:14:00.563-01.818 BRT, depois do merge do site informado pela coordenacao:
  **enabled=false, queued=0, in_progress=0** em ambos, seis GETs exit0.

## Canario: horarios de consulta distintos do evento

GET de logs synthetic-monitor, --lines3 --json, projeto/ambiente explicitos:
consultas21:15:26-29 e21:17:24-27 BRT, exit0. Em AMBAS, ultimo completed
estruturado recebido continuava **HEALTHY**, durationMs1739, recoveredfalse,
evento **2026-10-05T00:03:05.096686857Z**, observedAt00:02:58.917Z.
Esse evento e anterior ao merge00:08:23Z e ao deploy watchdog00:09 informado
pela coordenacao. Nao e prova de canario novo apos merge/tag. Duas outras
linhas de cada retorno nao foram classificadas pelo parser; nao contei ciclos
extras nem disparei monitor. Watchdog/tag foram verificados pelo autor principal.

Convergencia SKIPPED8ccb + codigo D706 publicado e o resultado observado para
esta release Desktop/docs. Nao representa publicacao da rodada de desempenho,
validacao do Mac real, impressao, pagamento ou instalacao em dispositivo.
