# MaWall external watchdog

Cloudflare Worker sem dependencias de runtime para as sondas externas da secao 24. O Cron roda a cada cinco minutos, mas o codigo aplica as cadencias 5/15/60
minutos em KV. `POST /heartbeat`, `POST /alerts` e `GET /metrics` usam o mesmo
Bearer secreto; nenhum receiver aceita texto livre para retransmissao.

O deploy novo e inerte: sem `WATCHDOG_ACTIVATION` ele nao faz fetch, nao le R2 e
nao escreve KV. Configuracao e operacao estao em
`docs/runbooks/observability-watchdog.md`.

Tres regras que o codigo aqui defende, cada uma paga com um defeito real:

1. **Nada de `redirect: "error"`.** O runtime de Workers recusa essa opcao com
   `TypeError` antes de abrir conexao, e em Node ela e valida — ou seja, a suite
   fica verde enquanto producao fica cega. `REDIRECT_MODE` em `src/alerts.mjs` e
   a unica fonte, e `test/delivery.test.mjs` reprova qualquer reintroducao.
2. **O Cron nao pode morrer calado.** `scheduled()` chama `runScheduledSafely`;
   erro de configuracao vira log, `cron:<ambiente>:last-error` em KV e alerta.
3. **Fonte que nunca existiu nao grita.** O dead-man so cobra quem ja bateu
   ponto ou quem foi declarado em `WATCHDOG_DEADMAN_SOURCES`.

O texto que chega ao dono vive so em `src/message.mjs`, em portugues e na ordem
"o que quebrou, desde quando, o que fazer" — o detalhe tecnico fica por ultimo.
