# MaWall external watchdog

Cloudflare Worker sem dependencias de runtime para as sondas externas da secao 24. O Cron roda a cada cinco minutos, mas o codigo aplica as cadencias 5/15/60
minutos em KV. `POST /heartbeat`, `POST /alerts` e `GET /metrics` usam o mesmo
Bearer secreto; nenhum receiver aceita texto livre para retransmissao.

O deploy novo e inerte: sem `WATCHDOG_ACTIVATION` ele nao faz fetch, nao le R2 e
nao escreve KV. Configuracao e operacao estao em
`docs/runbooks/observability-watchdog.md`.
