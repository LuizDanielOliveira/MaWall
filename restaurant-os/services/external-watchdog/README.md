# MaWall external watchdog

Cloudflare Worker com uma unica dependencia de runtime (`aws4fetch`, fixada) para
assinar leituras S3 do R2. O Cron roda a cada cinco minutos, mas o codigo aplica as cadencias 5/15/60
minutos em KV. O heartbeat synthetic canonico fica em Durable Object com SQLite;
o estado dos probes e do Alertmanager continua em KV. `POST /heartbeat`,
`POST /alerts` e `GET /metrics` usam o mesmo Bearer secreto; nenhum receiver
aceita texto livre para retransmissao.

O deploy novo e inerte: sem `WATCHDOG_ACTIVATION` ele nao faz fetch, nao le R2 e
nao escreve KV. Configuracao e operacao estao em
`docs/runbooks/observability-watchdog.md`.

Quatro regras que o codigo aqui defende, cada uma paga com um defeito real:

1. **Nada de `redirect: "error"`.** O runtime de Workers recusa essa opcao com
   `TypeError` antes de abrir conexao, e em Node ela e valida — ou seja, a suite
   fica verde enquanto producao fica cega. `REDIRECT_MODE` em `src/alerts.mjs` e
   a unica fonte, e `test/delivery.test.mjs` reprova qualquer reintroducao.
2. **O Cron nao pode morrer calado.** `scheduled()` chama `runScheduledSafely`;
   erro de configuracao vira log, `cron:<ambiente>:last-error` em KV e alerta.
3. **Fonte que nunca existiu nao grita.** O dead-man so cobra quem ja bateu
   ponto ou quem foi declarado em `WATCHDOG_DEADMAN_SOURCES`.
4. **Um verde pertence a um release.** O tag SHA-40 da version metadata e o
   candidato esperado; API, admin, menu, synthetic e backup que publiquem outro
   SHA falham como `RELEASE_IDENTITY_DIVERGED` na primeira observacao.
5. **Ler backup nao concede apagar backup.** Nao existe binding R2 nativo. O
   adapter S3 aceita apenas token `Object Read Only`, prefixo diario canônico e
   as operacoes `list/get/head`; corpo, XML, redirect e chave sao limitados e
   validados antes do uso. Assinatura, fetch e body compartilham um prazo de 4
   segundos, e paginacao sem pagina terminal nunca produz verde.

O Wrangler fica fixado neste workspace. `pnpm --filter
@restaurant-os/external-watchdog check:config` executa um `deploy --dry-run`
local, sem credenciais nem telemetria; o gate raiz `test:external-watchdog`
executa esse dry-run antes da suíte. Um deploy real deve receber
`--tag <git-sha-completo>`; sem esse tag a ativacao falha fechada.

A ordenação do heartbeat synthetic é
`SERIALIZED_DURABLE_OBJECT_SQLITE_V1`. Cada ambiente usa exatamente um objeto
nomeado `<environment>:synthetic-monitor`: chamadas RPC concorrentes desse fluxo
são serializadas no mesmo objeto e o estado canônico é gravado em SQLite antes
da resposta. Staging e production não bloqueiam uma à outra; probes,
Alertmanager e outros fluxos tampouco passam por esse singleton. A suite de
runtime cobre concorrência, retry idêntico, conflito, regressão, persistência
após eviction, binding e migração SQLite.

O texto que chega ao dono vive so em `src/message.mjs`, em portugues e na ordem
"o que quebrou, desde quando, o que fazer" — o detalhe tecnico fica por ultimo.
