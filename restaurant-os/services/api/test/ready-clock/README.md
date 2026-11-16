# Conta de teste local do pronto pelo tempo

Arnês versionado da prova ponta a ponta do "pronto pelo tempo" (plano-final.md, seção 4).
Tudo roda **na máquina**: banco `mawall_pronto` no Postgres do Docker, Redis no índice 7, API compilada na porta 3433, painel estático na 5273, iFood falso na 3999 e 99Food falsa na 3998.

**Nunca toca:** o banco de produção, o banco de dev do dono, as portas 3333 e 5173, nem `services/api/.env` (a subida recusa se ele existir).

## Arquivos

| Arquivo | O que faz |
|---|---|
| `fake-parceiros.cjs` | iFood e 99Food falsos num processo só, com diário (`/_sim/log`) e controle (`/_sim/*`) |
| `preload-parceiros.cjs` | carregado com `--require` na API: troca, no fio, `https://merchant-api.ifood.com.br` e `https://openapi.didi-food.com` pelos falsos (as URLs base são constantes no código, não variável de ambiente) |
| `reset.mjs` | DROP/CREATE do `mawall_pronto`, `prisma migrate deploy`, barreira onda3 strict, seed, FLUSHDB do índice 7, `conta.json` novo |
| `subir.mjs` | supervisor: falsos, API (`NODE_ENV=production`), painel estático com proxy e controle na 3434 |
| `montar-conta.mjs` | monta a "Conta Teste Pronto" pelas rotas reais; exporta o cliente HTTP, as sessões e o TOTP |
| `cenarios-http.mjs` | os casos `[H]` da matriz (A, C, D, F, G, H, I, J, K, M e o B15), cada um com o ID da matriz |
| `relatorio.mjs` | biblioteca do relatório (JSON por caso, com o número medido) e leitor de linha de comando |
| `cenarios-tela.cjs` | roteiro de tela (Playwright), da próxima onda |

## Antes de rodar

1. **Node 22.23.4**, sempre:
   ```bash
   export PATH=/c/Users/Luiz/.mawall-toolchain/node-v22.23.4-win-x64:$PATH
   node --version   # v22.23.4 (todo script recusa outra versão)
   ```
2. **Commit livre** de pelo menos 3 GB (o pico é de cerca de 1,5 GB) e nada pesado junto:
   ```bash
   powershell -NoProfile -Command "[int]((Get-CimInstance Win32_OperatingSystem).FreeVirtualMemory/1024)"
   ```
3. **Builds**, um de cada vez, sem mexer no fonte com algo na fila:
   - API: `nest build` em `services/api` (gera `dist/main.js`, que a subida usa e que a barreira onda3 do reset roda);
   - painel: `vite build` em `apps/web` **sem** `VITE_API_URL`. O build de produção chama `${window.location.origin}/api` (`apps/web/src/lib/config.ts`) e o painel estático da 5273 faz proxy de `/api` e `/socket.io` para a 3433. Um build com `VITE_API_URL=http://localhost:3433/api` também funciona (a API libera o CORS da 5273).
4. **Senha do Postgres local** no ambiente (nunca no fonte): `MAWALL_PRONTO_PG_SENHA`, ou `TEST_DATABASE_URL` com a senha.

## Ordem

```bash
cd services/api
node test/ready-clock/reset.mjs                      # 3 a 5 min
node test/ready-clock/subir.mjs                      # fica em primeiro plano (rode em segundo plano)
node test/ready-clock/montar-conta.mjs               # cerca de 2 min
node test/ready-clock/cenarios-http.mjs              # 20 a 30 min
node test/ready-clock/relatorio.mjs                  # tabela do último relatório
node test/ready-clock/subir.mjs --parar              # derruba tudo e limpa o índice 7
```

Ou, de uma vez (reset, subida, montagem, roteiro e parada):

```bash
pnpm -s test:ready-clock:process
```

Opções do roteiro: `--so=A3,C1,F4`, `--grupos=A,C`, `--paralelo=4`, `--g1-minutos=3`, `--sem-exclusivos`, `--lista`.

## Variáveis de ambiente

| Variável | Padrão | Uso |
|---|---|---|
| `MAWALL_PRONTO_PG_SENHA` | senha de `TEST_DATABASE_URL` | senha do Postgres local (obrigatória por uma das duas) |
| `MAWALL_PRONTO_PG_USUARIO` | `restaurant` | usuário do Postgres |
| `MAWALL_PRONTO_PG_HOST` / `_PORTA` | `127.0.0.1` / `5432` | só host local é aceito |
| `MAWALL_PRONTO_BANCO` | `mawall_pronto` | precisa começar com `mawall_pronto` |
| `MAWALL_PRONTO_CONTAINER` | `restaurant_os_postgres` | container do `docker exec psql` |
| `MAWALL_PRONTO_REDIS_URL` | `redis://127.0.0.1:6379/7` | só host local |
| `MAWALL_PRONTO_REDIS_INDICE` | `7` | nunca o 0 |
| `MAWALL_PRONTO_DIR` | `%LOCALAPPDATA%/mawall-pronto` | onde moram `conta.json`, logs e relatórios |
| `MAWALL_PRONTO_ADMIN_SENHA` | a do seed demo | senha do `admin@demo.com` |
| `MAWALL_PRONTO_ENV_EXTRA` | — | JSON que sobrescreve chaves da API para depurar (nunca `DATABASE_URL`, `REDIS_URL`, `PORT`, `NODE_ENV`) |

### Ambiente da API (`subir.mjs`, `ambienteDaApi`)

Montado do zero (só o básico do Windows é herdado), com `NODE_ENV=production`:

- **Processo:** `PORT=3433`, `LISTEN_HOST=127.0.0.1`, `TENANT_GUARD_MODE=enforce`, `BACKGROUND_JOBS_MODE=queue`, `BACKGROUND_JOBS_ROLE=all`, `BACKGROUND_JOBS_TOPOLOGY=legacy`, `BACKGROUND_JOBS_CONCURRENCY=4`, `BACKGROUND_JOBS_QUEUE_PREFIX=mawall-pronto`, `KAFKA_ENABLED=false`, `DATABASE_URL` e `REDIS_URL` (índice 7) do `conta.json`.
- **iFood** (achadas por grep de `NODE_ENV === 'production'` em `integrations/`, `webhooks/` e `config/`): `INTEGRATION_SYNC_ENABLED=true`, `INTEGRATION_SYNC_INTERVAL_MS=1000`, `IFOOD_ORDERS_ENABLED=true` (o que abre o iFood em produção, junto do grant), `IFOOD_PRODUCTION_GRANT_KEY` (32 bytes em base64), `IFOOD_PLATFORM_CLIENT_ID` e `IFOOD_PLATFORM_CLIENT_SECRET` (a conexão gerenciada usa as credenciais da plataforma), `IFOOD_WEBHOOK_ENABLED=false`. `INTEGRATION_WRITES_ENABLED=true` e `IFOOD_ENABLED=true` vão no ambiente, mas a parede INT-01 os desliga em produção (`config/release-capabilities.ts`). `IFOOD_MANAGEMENT_ENABLED=false`: o grant da conta é só de ORDERS.
- **99Food:** `NINETYNINE_FOOD_ENABLED`, `NINETYNINE_FOOD_PRODUCTION_ENABLED`, `NINETYNINE_FOOD_WEBHOOK_ENABLED` e `NINETYNINE_FOOD_ORDER_SALE_ENABLED` (todas `true`), `NINETYNINE_FOOD_APP_ID` (dígitos) e `NINETYNINE_FOOD_APP_SECRET` (assina o webhook).
- **Loja e entregas:** `DELIVERY_ENABLED`, `PUBLIC_STORE_ENABLED`, `PUBLIC_STOREFRONT`, `PUBLIC_PICKUP`, `PUBLIC_DELIVERY` (`true`), `PUBLIC_STORE_TOKEN_SECRET`, `PUBLIC_STORE_IP_HASH_SALT`, `TRUST_PROXY=127.0.0.1/32`.
- **Vigias:** `READY_OVERDUE_SCAN_ENABLED=true` com `READY_OVERDUE_SCAN_INTERVAL_MS=10000` (o piso do schema; 5 s reprovaria o boot), `ALERTS_ENGINE_ENABLED=true` (10 s), `DEADLINE_MONITOR_ENABLED=true`, `PROJECTIONS_SCHEDULER_ENABLED=true`, `PUBLIC_ORDER_EXPIRY_ENABLED=true`, `OUTBOX_RELAY_ENABLED=false`, `WEBHOOKS_ENABLED=false`.
- **Sinapse e análise desligadas:** monitores de carga, padrão, desfecho, consolidação e iniciativa, `AI_MODE=off`, `AUTOPILOT_ENABLED=false`, `OTEL_ENABLED=false`, `METRICS_ENABLED=false`, `HTTP_ACCESS_LOG_ENABLED=false`, `MAIL_ENABLED=false`.
- **Segredos aleatórios** (gerados pelo reset, guardados no `conta.json`): `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `MFA_ENCRYPTION_KEY`, `SECRETS_MASTER_KEY`. `JWT_ACCESS_EXPIRES_IN=8h` e `MFA_STEP_UP_TTL_SECONDS=900` (o teto do schema).
- **Navegador:** `CORS_ORIGIN=http://localhost:5273,http://127.0.0.1:5273`, `FRONTEND_URL=http://localhost:5273`, `SUPER_ADMIN_EMAILS=admin@demo.com`.
- **Falsos:** `MAWALL_FAKE_IFOOD_URL=http://127.0.0.1:3999` e `MAWALL_FAKE_99FOOD_URL=http://127.0.0.1:3998`, lidos pelo preload.

## O `conta.json`

Mora em `%LOCALAPPDATA%/mawall-pronto/conta.json`, **fora do repositório e fora do chat**. O `reset.mjs` cria; a `subir.mjs` completa URLs e logs; a `montar-conta.mjs` completa a conta. O roteiro de tela (`cenarios-tela.cjs`) lê o mesmo arquivo.

```jsonc
{
  "versao": 1,
  "banco": { "nome": "mawall_pronto", "url": "<URL do Postgres local COM a senha>", "container": "restaurant_os_postgres" },
  "redis": { "url": "redis://127.0.0.1:6379/7", "indice": 7, "prefixo": "mawall-pronto" },
  "segredos": { "JWT_ACCESS_SECRET": "...", "MFA_ENCRYPTION_KEY": "...", "IFOOD_PRODUCTION_GRANT_KEY": "...", "NINETYNINE_FOOD_APP_SECRET": "...", "...": "..." },
  "apiUrl": "http://127.0.0.1:3433/api",
  "painelUrl": "http://localhost:5273",
  "controleUrl": "http://127.0.0.1:3434",
  "logs": { "pasta": "...", "api": ".../api.log", "fake": ".../fake-parceiros.log", "painel": "..." },
  "parceiros": {
    "ifood": { "url": "http://127.0.0.1:3999", "merchantIdMarcaA": "<uuid>" },
    "noventaENove": { "url": "http://127.0.0.1:3998" }
  },
  "plataforma": { "email": "admin@demo.com", "totpSegredo": "<base32>", "codigosRecuperacao": ["..."] },
  "tenantId": "<id da Conta Teste Pronto>",
  "branchId": "<id da filial Matriz>",
  "tenant2Id": "<id da Conta Teste Pronto Dois>",
  "branch2Id": "<filial SEM linha de BranchSettings (A29)>",
  "usuarios": {
    "dono":      { "email": "...", "senha": "...", "userId": "...", "totpSegredo": "<base32>", "codigosRecuperacao": ["..."] },
    "gerente":   { "email": "gerente@conta-teste-pronto.test",   "senha": "...", "userId": "...", "cargos": ["manager"] },
    "cozinha":   { "email": "cozinha@conta-teste-pronto.test",   "senha": "...", "userId": "...", "cargos": ["kitchen"] },
    "bar":       { "email": "bar@conta-teste-pronto.test",       "senha": "...", "userId": "...", "cargos": ["bar"] },
    "garcom":    { "email": "garcom@conta-teste-pronto.test",    "senha": "...", "userId": "...", "cargos": ["waiter"] },
    "caixa":     { "email": "caixa@conta-teste-pronto.test",     "senha": "...", "userId": "...", "cargos": ["cashier"] },
    "caixaTudo": { "email": "caixatudo@conta-teste-pronto.test", "senha": "...", "userId": "...", "cargos": ["<id do cargo Caixa da Tela de Tudo>"] },
    "dono2":     { "email": "...", "senha": "...", "userId": "..." }
  },
  "cargos": { "caixaTudo": "<roleId>" },
  "estacoes": { "cozinha": "<id>", "bar": "<id>" },
  "marcas": { "A": { "id": "...", "nome": "Marca A" }, "B": { "id": "...", "nome": "Marca B" } },
  "loja": { "slug": "...", "prepMin": 40, "prepMax": 60, "entregaExtra": 15 },
  "produtos": {
    "pizzaCalabresa": { "id": "...", "nome": "Pizza Calabresa", "precoCentavos": 4800, "estacao": "cozinha", "insumo": { "id": "...", "porUnidade": 1 } },
    "xBurger": { "id": "...", "precoCentavos": 3200, "estacao": "cozinha", "complementoObrigatorio": { "grupoId": "...", "opcoes": [{ "id": "...", "nome": "Ao ponto" }, { "id": "...", "nome": "Bem passado" }] } },
    "xSalada": {}, "batata": {}, "pudim": {},
    "cocaColaLata": { "estacao": "bar", "preparoMinutos": 0 },
    "sucoDeCaju": { "estacao": "bar", "preparoMinutos": 4 },
    "taxaEmbalagem": { "tipo": "SERVICE", "estacao": null }
  },
  "produtos2": { "pizzaCalabresa": { "id": "..." } },
  "vinculos": {
    "ifood": { "publicId": "...", "connectionId": "...", "executionRevision": 1, "merchantId": "<uuid>", "marca": "A", "grantId": "..." },
    "noventaENove": { "publicId": "...", "connectionId": "...", "appShopId": "mw-<brandId>", "marca": "B", "ativacao": "rota|sql" }
  },
  "motoboys": { "zeca": { "id": "...", "nome": "Zeca" }, "joao": { "id": "...", "nome": "Joao" } },
  "configuracaoInicial": { "readyAuthority": "TIME_CONFIRM", "readyClockCounter": false, "readyOverdueAlert": "AT_DEADLINE", "stockConsumptionTiming": "ON_ITEM_READY", "enableOperationalAlerts": true },
  "atalhos": [{ "o_que": "...", "porque": "...", "escopo": {} }],
  "variantes": { "alertasDesligados": "...", "alertasLigados": "..." },
  "montadaEm": "..."
}
```

### Atalhos de montagem (gravados em `atalhos`)

- `IntegrationMapping` por produto nas duas conexões, por SQL: as rotas de mapeamento exigem `INTEGRATION_WRITES_ENABLED`, que a parede INT-01 desliga em produção.
- A conexão da 99Food sai de DRAFT por SQL quando o "Verificar acesso" recusa: em produção `test()` recusa todo provedor que não seja o iFood, e não há outra rota que ative a 99Food (**achado**, marcado com `achado: true`).
- A "segunda filial sem linha de BranchSettings" (A29) é uma **segunda conta**: não há rota que crie filial. A linha da provisão é apagada por SQL com `tenantId` e `branchId`.

## API de controle dos falsos (`/_sim/*`)

As rotas `/_sim/*` respondem nas **duas** portas (3999 e 3998), com o mesmo estado, e ficam **fora** da exigência de token e das falhas injetadas.

| Rota | Corpo | Faz |
|---|---|---|
| `GET /_sim/saude` | — | `{ ok: true }` |
| `GET /_sim/estado` | — | `eventosPendentes` (iFood, sem ack), por merchant, pedidos, lojas, falhas ativas |
| `GET /_sim/log?parceiro=&pedido=&caminho=&tipo=&desde=` | — | diário: cada chamada (`tipo` ausente), evento do iFood (`tipo: 'evento'`) e webhook da 99Food (`tipo: 'webhook'`) com `seq`, `at`, `metodo`, `caminho`, `pedido`, `status`, `corpo` |
| `POST /_sim/reset` | — | apaga pedidos, eventos, diário e falhas (mantém merchants e lojas) |
| `POST /_sim/falha` | `{ parceiro: 'ifood'\|'99food', caminho, metodo?, status?, vezes, atrasoMs?, corpo? }` | injeta falha (substring do caminho ou `/regex/`); `DELETE /_sim/falha` limpa |
| `POST /_sim/ifood/merchants` | `{ id, nome }` | cadastra loja no iFood falso (o "Verificar acesso" lista) |
| `POST /_sim/ifood/orders` | `{ merchantId, tipo, itens: [{ externalCode, nome, quantidade, precoCentavos }], cliente?, agendado?, aceitoPeloParceiro? }` | cria pedido e emite `PLC` (e `CFM` com `aceitoPeloParceiro`); `tipo`: `ENTREGA_IFOOD`, `ENTREGA_LOJA`, `RETIRADA`, `SALAO`, `AGENDADO`; `agendado: { tipo: 'TAKEOUT'\|'DELIVERY', entregaEm, preparoEm, comPreparo }` (`comPreparo: false` = sem `preparationStartDateTime`) |
| `GET /_sim/ifood/orders/:id` | — | o pedido como o falso o guarda |
| `POST /_sim/ifood/{can,dsp,con,rtp,cfm}/:id` | `{ origem?, codigo? }` | evento "por fora" (o `rtp` é o F13; o `can` vira CANCELLED) |
| `POST /_sim/ifood/consumer-cancel/:id` | `{ motivo?, codigo?, estagio?, expiraEmMs? }` | `CONSUMER_CANCELLATION_REQUESTED` (cliente pediu cancelamento) |
| `POST /_sim/ifood/dispute/:id` | `{ acao?, mensagem? }` | `HANDSHAKE_DISPUTE` |
| `POST /_sim/ifood/recusar-cancelamento/:id` | — | o próximo `requestCancellation` responde 202 e emite `CANCELLATION_REQUEST_FAILED` |
| `POST /_sim/ifood/eventos` | `{ orderId, code, fullCode?, metadata? }` | evento manual |
| `POST /_sim/99food/lojas` | `{ appShopId }` | cadastra a loja (`mw-<brandId>`) |
| `POST /_sim/99food/orders` | `{ appShopId, tipo, itens: [{ appItemId, nome, quantidade, precoCentavos }], cliente? }` | cria o pedido e manda o `orderNew` ASSINADO para a API; `tipo`: `RETIRADA` (delivery_type 0), `ENTREGA_99` (1), `ENTREGA_LOJA` (2). Devolve `{ orderId, webhook: { status, resposta } }` |
| `POST /_sim/99food/{cancel,finish,ready,confirm,cancel-apply,refund-apply}/:id` | `{ applyId?, motivo? }` | evento da 99Food assinado (o `cancel-apply` é o cliente pedindo cancelamento) |
| `POST /_sim/99food/webhook` | `{ appShopId, type, data, assinatura: 'certa'\|'errada'\|'ausente' }` | webhook manual |
| `POST /_sim/99food/webhook-assinatura-errada/:id` | `{ assinatura?: 'ausente' }` | M7: manda o evento com MD5 errado (ou sem cabeçalho) e devolve o status que a API respondeu |

**Comportamento dos falsos que os casos usam:**
- iFood: `confirm` emite `CFM`, `readyToPickup` emite `RTP`, `dispatch` emite `DSP`, `requestCancellation` emite `CAN` (ou `CANCELLATION_REQUEST_FAILED`), `acceptCancellation`/`denyCancellation` emitem `CONSUMER_CANCELLATION_ACCEPTED` + `CAN` / `CONSUMER_CANCELLATION_DENIED`. Ação em pedido cancelado responde **400 sem evento**. Eventos com resolução de **segundo**; dois eventos do mesmo pedido nunca empatam no segundo. `cancellationReasons` devolve a lista `{ cancelCodeId, description }`.
- 99Food: respostas `{ errno, errmsg, data }` (HTTP 200 também na recusa); `confirm`, `cancel`, `ready`, `delivered` e `apply/cancel` (com `agree: true`) mandam o eco assinado (`orderConfirm`, `orderCancel`, `orderReady`, `orderFinish`) 300 ms depois; `cancel` só aceita os `reason_id` da lista da 99Food; ação em pedido cancelado ou concluído dá `errno 30001`; o `order_id` tem 19 dígitos (fora da faixa segura do `Number`).

## O controle da subida (3434)

- `GET /estado`: pids, reinícios e caminhos dos logs.
- `POST /api/reiniciar`: derruba e sobe a API (caso K4).
- `POST /parar`: derruba tudo e limpa o índice 7 do Redis (sem `--manter-redis`).

## O relatório

`%LOCALAPPDATA%/mawall-pronto/relatorios/<rodada>/relatorio.json` (e o último em `%LOCALAPPDATA%/mawall-pronto/relatorio.json`). Por caso: `id` da matriz, `status` (`passou`, `falhou`, `bloqueado`, `pulado`), `medidas` (o número medido), `afirmacoes` (`nome`, `ok`, `esperado`, `medido`), `viagens` (cada viagem no tempo, com delta e tabelas), `semViagem`, `pedidos`, `http` (chamadas e 5xx) e `erro`. Caso sem afirmação não passa. As conferências globais da seção 4.4 vão em `globais`.

## O que conta como erro

Tudo da seção 4.4 do plano. O roteiro HTTP confere sozinho:
- 5xx em qualquer chamada (por caso e na rodada);
- `READY_TO_PICKUP` ou `/order/ready` com cancelamento aberto (C18, F16, F19);
- aviso aberto de pedido que não está mais vencido depois de 2 tiques;
- `DEADLINE_BREACHED` ou `KITCHEN_TICKET_LATE` em pedido do relógio;
- `ACCEPT_ORDER`/`DISPATCH_ORDER` duplicado no diário;
- `40P01`, `SYSTEM_SCOPE_SUBJECT_NOT_ALLOWLISTED` ou linha de erro nova no log da API (fora o VAPID conhecido);
- job na fila de mortos (`mawall-pronto:*:failed`);
- URL com senha em arquivo versionado (`scripts/check-fixture-credentials.mjs`);
- recusa com código diferente do esperado; diferença maior que 1 s entre o prazo calculado e o gravado.

Chave crua de i18n na tela e recusa da 99Food sem código na folha são do roteiro de tela.
