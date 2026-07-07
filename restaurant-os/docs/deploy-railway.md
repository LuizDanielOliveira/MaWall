# Deploy Railway

Este projeto deve ser publicado como dois servicos no Railway:

- API: root directory `restaurant-os/services/api`
- Web: root directory `restaurant-os/apps/web`

O valor real de `ANTHROPIC_API_KEY` nunca deve ir para o Git. Cole a chave no
painel do Railway, no servico da API, em `Variables` -> `RAW Editor`. Se
possivel, marque como variavel selada.

## API

O servico da API tem `services/api/railway.json` com:

- build: `pnpm build`
- pre-deploy: `pnpm db:migrate:deploy`
- start: `pnpm start:prod`
- healthcheck: `/api/health`

Variaveis para colar no RAW Editor do servico da API:

```dotenv
NODE_ENV=production
DATABASE_URL=${{Postgres.DATABASE_URL}}
DATABASE_POOL_SIZE=10

JWT_ACCESS_SECRET=<gere-um-segredo-com-32+-caracteres>
JWT_REFRESH_SECRET=<gere-outro-segredo-com-32+-caracteres>
JWT_ACCESS_EXPIRES_IN=15m
JWT_REFRESH_EXPIRES_IN=7d

CORS_ORIGIN=https://<seu-web>.up.railway.app
FRONTEND_URL=https://<seu-web>.up.railway.app
TRUST_PROXY=true
AUTH_COOKIE_SAME_SITE=none
AUTH_COOKIE_PARTITIONED=true

ANTHROPIC_API_KEY=<cole-a-chave-real-da-anthropic-aqui>
ANTHROPIC_MODEL=claude-sonnet-5
EVIDENCE_CACHE_TTL_MS=180000

PROJECTIONS_SCHEDULER_ENABLED=auto
PROJECTIONS_SCHEDULER_INTERVAL_MS=2000
DEADLINE_MONITOR_ENABLED=auto
DEADLINE_MONITOR_INTERVAL_MS=5000
LOAD_MONITOR_ENABLED=auto
LOAD_MONITOR_INTERVAL_MS=15000

PATTERN_MONITOR_ENABLED=auto
PATTERN_MONITOR_INTERVAL_MS=1800000
OUTCOME_MONITOR_ENABLED=auto
OUTCOME_MONITOR_INTERVAL_MS=300000
CONSOLIDATION_MONITOR_ENABLED=auto
CONSOLIDATION_INTERVAL_MS=21600000
INITIATIVE_MONITOR_ENABLED=auto
INITIATIVE_INTERVAL_MS=600000
AUTOPILOT_ENABLED=true
```

Se usar Redis no Railway, adicione tambem:

```dotenv
REDIS_URL=${{Redis.REDIS_URL}}
REALTIME_REDIS_ADAPTER_ENABLED=auto
```

Se o nome do servico Postgres/Redis for diferente, ajuste `Postgres` ou `Redis`
para o nome real do servico no Railway.

## Web

Variaveis para colar no RAW Editor do servico web:

```dotenv
VITE_API_URL=https://<seu-api>.up.railway.app/api
VITE_REALTIME_URL=https://<seu-api>.up.railway.app/realtime
```

Depois de alterar variaveis no Railway, aplique o deploy das mudancas staged do
ambiente.
