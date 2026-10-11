# GO: tudo o que a sessão local fez (10 e 11/10/2026)

Este documento é para quem vai **avaliar o GO sem ter estado na sessão**: outra
sessão do Claude Code, ou o dono mais tarde. Ele lista tudo o que a sessão
local fez na máquina do dono entre 10:08 de 10/10 e 21:40 de 10/10 (BRT; 13:08
de 10/10 a 00:40 de 11/10 em UTC), o que provou, o que escreveu em produção, o
que deixou por fazer e onde ela mesma errou.

A sessão partiu da passagem `auditoria/CONTINUAR-SESSAO-LOCAL-2026-10-10.md`,
escrita pela sessão da nuvem. As §6 e §7 daquele arquivo são o diário do dia;
este aqui é o fechamento.

## Como conferir sem acreditar em mim

```bash
git fetch origin
bash auditoria/go-sessao-local-2026-10-10/conferir.sh
```

O script não toca a produção e não usa credencial: confere, a partir do Git e
dos arquivos versionados, 32 afirmações deste documento (histórico da `main`,
atestação, convergência do rollback, anotações do Semgrep, linha de base,
guarda de dependências, recibos). Checagem que não pode rodar sai `PULADA`,
nunca `OK`. O que só a produção prova está na §4, com o recibo de cada leitura.

Na primeira vez que rodou, na ponta da `main` logo depois do merge, o script
reprovou em duas checagens. As duas eram defeitos reais e estão na §8.

## 1. Resultado

| O que                         | Estado                                                                                              |
| ----------------------------- | --------------------------------------------------------------------------------------------------- |
| PR #427 (só dependências)     | mesclada em 10/10 21:06 UTC, `00403de6`. 7 serviços em `SUCCESS`.                                   |
| PR #422 (o GO)                | mesclada em 11/10 00:05 UTC, `d6a68ddf`. 9 serviços em `SUCCESS` entre 00:10 e 00:20 UTC.            |
| Atestação do gate             | `PASS` em `15e0a106` (53/53 e as quatro faixas). A `main` consta `ATESTADO 1, SEM_ATESTACAO 0`.      |
| Produção depois do GO         | API em `d6a68ddf`, 298 migrations aplicadas, nenhuma falhada. Smoke `PASS` em API, painel e loja.    |
| Frota                         | coerente às 00:22 UTC de 11/10: `ok: true`, sem divergência de capacidade (§4.6).                    |
| Flags `PUBLIC_*`              | as quatro em `true` na API e nos quatro workers (antes: `false` nos workers).                        |
| Vigia externo                 | código novo publicado e etiquetado em `d6a68ddf`; a raiz responde 404, que é a etiqueta aceita.      |
| Alertas de dependência        | 22 antes (3 críticos), 0 depois.                                                                    |
| Estornos mortos               | lidos, nenhum com dinheiro devido. **Nada foi conciliado nem encerrado** (fase C, do dono).          |
| Ensaio de rollback (fase E)   | **não feito**.                                                                                      |
| Três backups no schema 298    | **não existem ainda**: o terceiro sai em 13/10.                                                     |

O GO foi publicado **antes** da prova dos três backups no schema novo, por
decisão do dono (§5). A PR não muda o schema.

## 2. Linha do tempo

Horas em UTC; BRT é UTC menos 3.

| Hora (UTC)     | O que aconteceu                                                                                                          |
| -------------- | ------------------------------------------------------------------------------------------------------------------------ |
| 10/10 13:08    | Início. PR #422 em conflito com a `main`, que tinha andado 4 commits (#423 a #426). Docker desligado; Node do sistema 24. |
| 13:18          | Junção com a `main` `51edf937` (`d329e33b`). Program Truth reprojetado.                                                   |
| 13:21          | Primeira tentativa do gate: congela na etapa 11 (`actionlint` nativo do Windows). Interrompida.                           |
| 13:29 a 14:15  | Gate, rodada 1 (`6f0fb349`): 48/53. Semgrep 15 achados, auditoria 22 alertas.                                             |
| 14:29          | Cinco commits de correção.                                                                                               |
| 14:30 a 15:09  | Gate, rodada 2 (`1458023e`): 52/53. Auditoria passa.                                                                     |
| 15:13 a 16:27  | Matriz de navegador, 1ª execução: 356 falhas (build com o `.env.local` da máquina).                                      |
| 16:31 a 16:51  | Matriz de navegador, 2ª execução, build limpo: 8 falhas.                                                                 |
| 16:55 a 17:35  | Gate, rodada 3 (`84762f33`): 53/53. Só o Semgrep separa da atestação.                                                    |
| 18:04          | Dono autoriza ler a produção. Primeira leitura: API em `51edf937`, 298 migrations.                                       |
| 18:08 a 18:17  | Faixas de segurança com as 14 anotações do Semgrep: todas `PASS`.                                                        |
| 18:2x          | Linha de base de `/login` regravada nos dois temas.                                                                      |
| 18:28 a 18:49  | Matriz de navegador, 3ª execução: `PASS` nos dois temas.                                                                 |
| 18:49          | Manifestos dos três últimos backups lidos.                                                                               |
| 18:52          | Estornos mortos e Pix real lidos.                                                                                        |
| 20:16 a 20:36  | Flags `PUBLIC_*` para `true` nos quatro workers, um por vez no começo.                                                   |
| 20:17 a 20:55  | Gate no ramo das dependências: 46/53; as 7 vermelhas idênticas na `main` pura.                                           |
| 21:06          | **Merge da PR #427.** Deploys entre 21:11 e 21:23. Vigia re-etiquetado às 21:23.                                         |
| 21:17 a 21:19  | Ensaio de convergência contra `00403de6`: 7/7.                                                                           |
| 21:26          | Inventário autenticado da Railway. Program Truth reprojetado.                                                            |
| 21:28 a 22:09  | **Atestação formal** em `15e0a106`: `PASS`. Commitada à mão às 22:10 (§8).                                               |
| 23:59          | Dono pergunta o que falta. Previsão de pré-deploy e leitura de movimento.                                                |
| 11/10 00:04    | Vigia externo publicado com o código novo, ainda etiquetado em `00403de6`.                                               |
| 00:05          | **Merge da PR #422.** Deploys entre 00:10 e 00:20.                                                                       |
| 00:18          | Vigia re-etiquetado para `d6a68ddf`.                                                                                     |
| 00:20          | Smoke `PASS`. Identidade e livro de migrations `PASS`.                                                                   |

## 3. Tudo o que foi ESCRITO em produção

Lista completa. Cada item teve autorização específica do dono no chat (§5).
Não houve nenhuma escrita no banco de dados e nenhuma chamada de escrita ao
Mercado Pago.

| #   | Quando (UTC)         | Onde        | O que                                                                                                    | Como conferir                                                             |
| --- | -------------------- | ----------- | -------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| 1   | 10/10 20:16:28       | Railway     | `PUBLIC_DELIVERY`, `PUBLIC_ADDRESS_MAP`, `PUBLIC_CARD_ONLINE`, `PUBLIC_PIX_ONLINE` = `true` em `restaurant-os-worker-analytics`. Deploy `200bf902`. | `capacidades-publicas-alinhadas-2026-10-10.md`                            |
| 2   | 10/10 20:25:07       | Railway     | As mesmas quatro em `restaurant-os-kafka-consumer`. Deploy `ce61a0e5`.                                    | idem                                                                      |
| 3   | 10/10 20:25:14       | Railway     | As mesmas quatro em `restaurant-os-worker-outbound`. Deploy `7e14f701`.                                   | idem                                                                      |
| 4   | 10/10 20:31:54       | Railway     | As mesmas quatro em `restaurant-os-worker`. Deploy `040e612a`.                                            | idem                                                                      |
| 5   | 10/10 21:06:02       | GitHub      | Squash da PR #427 na `main` (`00403de6`). A Railway republicou API, kafka-consumer, 3 workers, painel e loja. | `git show 00403de6`; §4.4                                                 |
| 6   | 10/10 21:23:25       | Cloudflare  | `wrangler deploy` do vigia externo com etiqueta `00403de6` e o roster do release. Versão `3f7da329`.      | raiz do Worker responde 404                                               |
| 7   | 11/10 00:04:30       | Cloudflare  | `wrangler deploy` do vigia a partir da branch do GO (leitor que aceita catálogo de backup v1 e v2), ainda com etiqueta `00403de6`. Versão `4d5a2bb4`. | idem                                                                      |
| 8   | 11/10 00:05:01       | GitHub      | Squash da PR #422 na `main` (`d6a68ddf`). A Railway republicou os 7 serviços de aplicação, `mawall-backup` e `db-backup-watchdog`. | `git show d6a68ddf`; §4.6                                                 |
| 9   | 11/10 00:18:28       | Cloudflare  | `wrangler deploy` do vigia com etiqueta `d6a68ddf` e o roster novo. Versão `a75118ab`.                    | raiz do Worker responde 404                                               |

Também escritos, fora da produção: 30 commits na branch do GO, 2 no ramo das
dependências, a descrição das PRs #422 e #427, e pushes dessas duas branches.

## 4. Tudo o que foi LIDO de produção

Só leitura. Os segredos (token de métricas, URL do banco, chave mestra) foram
carregados da Railway para a memória do processo que leu e não foram
impressos nem gravados. Os scripts exatos estão em
`auditoria/go-sessao-local-2026-10-10/ferramentas/`.

### 4.1 Identidade da API e livro de migrations

Recibo: `restaurant-os/docs/releases/evidence/producao-identidade-ledger-2026-10-10.md`.

| Hora (UTC)  | `commit` servido | Migrations aplicadas | Observação                                                   |
| ----------- | ---------------- | -------------------- | ------------------------------------------------------------ |
| 10/10 18:04 | `51edf937`       | 298                  | o roteiro ainda esperava `d7063263` e 296: reprovou na comparação |
| 10/10 18:29 | `51edf937`       | 298                  | roteiro corrigido: `PASS`                                    |
| 10/10 21:25 | `00403de6`       | 298                  | depois da #427: `PASS`                                       |
| 11/10 00:20 | `d6a68ddf`       | 298                  | depois do GO: `PASS`                                         |

Em todas: head `20261010120000_ia_acoes_confirmadas_no_chat`, fingerprint
`sha256:798d1f8f9c824760`, 0 migrations falhadas sem resolução, 0 nomes sem
aplicação. Há 2 linhas revertidas históricas (julho e agosto), reaplicadas.

### 4.2 Estornos e Pix real

Recibo: `refund-deadletter-leitura-producao-2026-10-10.md` (ids em SHA-256).
A ferramenta registrou métodos `["GET"]` no provedor e 0 escritas; a sessão do
banco foi aberta com `default_transaction_read_only=on`.

- 9 estornos em `DEAD_LETTER`, todos com cobrança `EXPIRED`, nunca paga.
- 8 de produção encerráveis pela declaração do titular; 1 de sandbox
  conciliável pela prova do provedor.
- Pix real 180817615060: `CONFIRMED_REFUNDED_ONCE`.

### 4.3 Backups

Recibo: `recovery-backups-readonly-2026-10-10T18-49-44-502Z.json`. Os três
manifestos conferem; schemas 296 (08/10), 296 (09/10) e 297 (10/10).

### 4.4 Railway

- Variáveis: valores das quatro flags e dos pré-requisitos nos cinco serviços;
  `SUPER_ADMIN_EMAILS` (só se ainda é `admin@demo.com`: **é**); nomes das
  variáveis de chave da API (a produção não define
  `SECRETS_MASTER_KEY_VERSION`; vale o padrão 1).
- Deployments de cada serviço, antes e depois de cada troca.
- Inventário autenticado (`railway-inventory-00403de6-2026-10-10.json`,
  capturado às 21:26:35 UTC): `AUTHENTICATED_PARTIAL`, 8 findings conhecidos.

Deploys da #427, todos em `00403de6`: API 21:11:16, worker-outbound 21:12:22,
kafka-consumer 21:12:47, loja 21:17:56, worker 21:19:08, painel 21:21:53,
worker-analytics 21:23:19.

### 4.5 Antes de publicar o GO

- **Previsão do pré-deploy:** o `production-deploy-preflight` do build do
  candidato, rodado localmente contra as variáveis reais de cada serviço,
  respondeu `PRODUCTION_DEPLOY_PREFLIGHT_OK` para API, os três workers e o
  consumidor.
- **Movimento:** nas 24 h anteriores, 0 pedidos internos e 0 contas de mesa;
  96 pedidos do link, que são o robô sintético (4 por hora). Em 7 dias: 13
  pedidos internos em 2 contas.
- **Vigia externo (KV):** `backup-r2`, `api-version`, `admin-version`,
  `menu-version`, `api-fleet` e o homem-morto do sintético em `OK`.

### 4.6 Depois de publicar o GO

Deploys, todos em `d6a68ddf` e `SUCCESS`: kafka-consumer 00:10:23, painel
00:11:01, loja 00:14:03, worker 00:14:29, API 00:16:22, `mawall-backup`
00:18:10, worker-analytics 00:19:22, worker-outbound 00:20:09,
`db-backup-watchdog` 00:20:10. O `synthetic-monitor` saiu `SKIPPED`, como
deve: nada dele mudou.

- Smoke (`release-smoke.mjs`, 00:20:19): `PASS` em API, painel e loja no SHA
  esperado. Frota, sintético e navegador saem `PENDING` nesse runner, por
  desenho.
- Identidade e livro: §4.1, última linha.
- Frota (`/api/health/fleet`, etapa `frota` do roteiro): às 00:20:45, 00:21:15
  e 00:21:46 respondeu `ok: false` com um único problema, `commit-drift`:
  instâncias antigas (`00403de6`) de `worker-analytics` e `worker-outbound`
  ainda tinham batimento registrado ao lado das novas. Às **00:22:17** passou:
  HTTP 200, `ok: true`, `capabilityDrift: []`, `problems: []`. Em nenhuma
  leitura houve divergência de capacidade.
- Vigia externo, lido no KV às 00:23: `api-version` saudável em `d6a68ddf`.
  Três checks registraram **uma** falha cada durante o rollout e ainda não
  tinham sido sondados de novo: `admin-version` e `menu-version`
  (`RELEASE_IDENTITY_DIVERGED` às 00:15:58, quando painel e loja já serviam
  `d6a68ddf` e o vigia ainda estava etiquetado em `00403de6`; a etiqueta nova
  entrou às 00:18:28) e `api-fleet` (`HTTP_UNAVAILABLE` às 00:20:55, o 503 do
  `commit-drift` acima). As três fecharam sozinhas na sondagem seguinte:
  `api-fleet` saudável às 00:25:54, `admin-version` e `menu-version` às
  00:30:52. Às 00:32 os cinco checks lidos estavam `healthy/OK`. É provável
  que o Discord do dono tenha recebido esses avisos entre 00:16 e 00:31.

## 5. Decisões do dono, com as palavras dele

Todas no chat da sessão local.

| Assunto                              | O que o dono disse                                                                                   | O que foi feito                                                              |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| Semgrep (14 achados)                 | "faça o melhor possível, o motion do login não mexa, se for mexer apenas melhore"                     | anotações só com comentários; nenhuma linha de código do motion mudou        |
| Linha de base de `/login`            | "sim, autorizo regravar nos 2 temas"                                                                  | regravada só essa rota, nos dois temas                                       |
| Ler a produção                       | "sim autorizo você ler a produção e pegar o que precisa"                                              | leituras da §4                                                               |
| Como publicar, com a colisão da §8.9 | escolheu **"Dependências primeiro"** entre três saídas                                                | PR #427 antes da #422                                                        |
| Flags dos workers                    | escolheu **"Agora"**                                                                                  | itens 1 a 4 da §3                                                            |
| Merge da #427                        | escolheu **"Agora"** (a recomendação era a manhã seguinte)                                            | item 5 da §3                                                                 |
| Merge da #422                        | escolheu **"Agora"**, depois de ver a previsão de pré-deploy e o movimento                            | itens 7 a 9 da §3                                                            |

Decisões que a sessão tomou sozinha e que o dono pode reverter:

- **`sprintf-js` sem correção disponível:** em vez de mandar a auditoria
  ignorar o alerta, a dependência opcional `global-agent` do `@electron/get`
  saiu da árvore (`ignoredOptionalDependencies`). Ela só serve para baixar o
  Electron atrás de proxy.
- **`@opentelemetry/instrumentation-pg` `^0.73.0`:** subiu só esse pacote, não a
  família inteira do OpenTelemetry.
- **Falso positivo do Semgrep:** a prop local `shell` de um teste virou
  `shellLayer`, sem supressão.
- **Squash no merge das duas PRs.** Foi o hábito do repositório, mas teve
  custo: ver §8.11.
- **Publicar o vigia externo antes do merge do GO**, como o runbook de backup
  pede (leitores antes de escritores).

## 6. O que entrou no código

### 6.1 PR #427, `00403de6` (só dependências)

- Overrides comentados no `pnpm-workspace.yaml`: `proxy-addr` 2.0.8,
  `handlebars` 4.7.10, `brace-expansion` 1.1.21 / 2.1.7 / 5.0.12, `engine.io`
  6.6.11, `@grpc/grpc-js` 1.14.6, `http-cache-semantics` 4.3.0,
  `source-map-js` 1.2.2, `sharp` 0.35.5, `js-yaml` 5.4.3, `fast-uri` 3.1.8.
- `@opentelemetry/instrumentation-pg` `^0.73.0`; `ignoredOptionalDependencies`.
- `scripts/check-brace-expansion-safety.mjs` e o teste dele (12 casos): a
  guarda que o `pnpm-workspace.yaml` citava desde 02/08 e nunca tinha existido.

### 6.2 PR #422, `d6a68ddf` (o GO): os 30 commits da sessão local

Sobre os 70 commits da sessão da nuvem (itens 2 a 12), a sessão local
acrescentou, em ordem:

| Commit     | O que                                                                                                  |
| ---------- | ------------------------------------------------------------------------------------------------------ |
| `d329e33b` | Junção com a `main` `51edf937`. Conflitos: `login.css` e os três documentos do Program Truth.           |
| `6f0fb349` | Program Truth reprojetado.                                                                             |
| `a247aba3` | Chave `common.cancel` duplicada pela junção (derrubava typecheck, build e contratos do painel).        |
| `e2c81498` | `schemaActual` do manifesto no schema 298; teste do `inventory-binding` que só falhava no Windows.     |
| `5f88ff04` | Prop local de teste `shell` vira `shellLayer` (falso positivo do Semgrep).                             |
| `f75f92ef` | As correções de dependência (as mesmas da #427).                                                       |
| `1458023e` | Roteiro: URL do banco fora do log, `psql` pelo Docker, projeto e ambiente da Railway explícitos, lint de workflows pelo Docker no Windows. |
| `46e10a4a` | Limpeza de pasta temporária com novas tentativas (oscilação `ENOTEMPTY` no Windows).                   |
| `77d7a37b` | Etapa `navegador` faz o build sem o `.env.local` da máquina.                                           |
| `84762f33` | Diário (§6 da passagem).                                                                               |
| `87ba8c13` | Diário: rodada 3 do gate.                                                                              |
| `6b8012c3` | Guarda do `brace-expansion`.                                                                           |
| `fbe38c00` | As 14 anotações do Semgrep, só comentários.                                                            |
| `63d56af6` | Linha de base de `/login` nos dois temas.                                                              |
| `8b518434` | Roteiro ancorado na produção lida; checagem do livro de migrations corrigida.                          |
| `0f1b2158` | Diário (§7 da passagem).                                                                               |
| `a3a9f4bd` | Recibo dos manifestos de backup.                                                                       |
| `1cd0856b` | Recibo dos estornos e do Pix real.                                                                     |
| `83632b75` | Junção com a `main` `00403de6`.                                                                        |
| `8d77580b` | Recibo das flags.                                                                                      |
| `8fde339c` | Ensaio de convergência aponta para `00403de6` e 298.                                                   |
| `1034ab12` | Reancoragem: base, alvo de rollback, recibo novo, testes e `PRODUCAO`.                                 |
| `3b7716df` | Inventário autenticado e manifesto religado.                                                           |
| `74b39ba8` | Program Truth reprojetado.                                                                             |
| `15e0a106` | Diário: noite de 10/10. **Este é o commit atestado.**                                                  |
| `4ef2c0cb` | O arquivo de atestação, e só ele.                                                                      |

O squash `d6a68ddf` tem exatamente a árvore de `4ef2c0cb`
(`git diff d6a68ddf 4ef2c0cb` vazio, conferido no momento do merge).

### 6.3 Depois do GO, neste ramo (`relatorio/go-sessao-local-2026-10-10`)

Ainda **não** está na `main`. Ver §9.

- `20e4e77c`: teste que só reprovava na ponta da `main` (§8.12).
- `2a2cf167`: `gate:attest --commit` (§8.10).
- `dcaba2cc`: Program Truth reancorado em `d6a68ddf` (§8.11).
- `PRODUCAO` do roteiro em `d6a68ddf`; este relatório e o pacote de conferência.

## 7. Verificações

### 7.1 Gate e faixas de segurança

Dados brutos em `auditoria/go-sessao-local-2026-10-10/rodadas-do-gate.json`,
extraídos dos arquivos de atestação.

| Rodada     | Commit     | Etapas | Semgrep     | Dependências | Segredo | Program Truth | Resultado |
| ---------- | ---------- | ------ | ----------- | ------------ | ------- | ------------- | --------- |
| 1          | `6f0fb349` | 48/53  | FAIL (15)   | FAIL (22)    | PASS    | PASS          | FAIL      |
| 2          | `1458023e` | 52/53  | FAIL (14)   | PASS         | PASS    | PASS          | FAIL      |
| 3          | `84762f33` | 53/53  | FAIL (14)   | PASS         | PASS    | PASS          | FAIL      |
| Atestação  | `15e0a106` | 53/53  | PASS        | PASS         | PASS    | PASS          | **PASS**  |

Windows 11, Node 22.23.3, pnpm 11.26.0, Postgres 16 e Redis 7 reais em Docker,
entre 32 e 37 minutos por rodada. CodeQL não tem equivalente local e sai
`SEM_EQUIVALENTE_LOCAL`, nunca `PASS`.

No ramo das dependências (a `main` de então mais as correções): 46/53. As 7
etapas vermelhas (22, 35, 37, 41, 42, 43 e 50) foram rodadas também na `main`
pura e falham de forma idêntica: o mesmo teste na 22, os mesmos 13 contratos
na 37, os mesmos números nas outras. Eram a dívida de frontend que a #422
corrige.

### 7.2 Matriz de navegador (container Linux, imagem `mawall-gate`)

| Execução | Build                       | Resultado                                                                 |
| -------- | --------------------------- | ------------------------------------------------------------------------- |
| 1        | com o `.env.local` da máquina | 356 falhas: toda tela no login, `ERR_CONNECTION_REFUSED`                |
| 2        | limpo                       | 8 falhas: 7 da linha de base de `/login`, 1 CLS em `/app/billing` (escuro) |
| 3        | limpo, linha de base nova   | **`PASS` nos dois temas**, zero falhas                                    |

O CLS de `/app/billing` no tamanho `compact` (0,1925 contra teto 0,1) é
intermitente: repetido isolado 12 vezes no tema escuro, passou 11 e falhou 1,
com o mesmo valor. Sem causa conhecida.

### 7.3 Convergência do rollback

Recibo `migration-convergence-00403de6-2026-10-10.json`, sha256
`4f5cbad7…6d17`: 7/7 grupos `PASS`, PostgreSQL 16.14, 21:17:52 a 21:19:14 UTC.
Rodou num container Linux (esta máquina não tem binários do PostgreSQL); a
imagem e o roteiro estão em `ferramentas/Dockerfile.ensaio-convergencia` e
`ferramentas/rodar-ensaio-convergencia.sh`.

### 7.4 Preflight

- A fase `versioned-candidate-manifest` passou em `74b39ba8`, chamada
  diretamente e declarando a branch como `main`.
- O `release:preflight` inteiro **não foi rodado na `main`**, e o
  `release:verify` (a bateria de horas) **não foi rodado**. Ver §9.

### 7.5 Auditoria da `main`

`gate:audit-main` às 00:07 UTC de 11/10: `ATESTADO 1, ATESTADO_DEPOIS 0,
SEM_ATESTACAO 0`.

### 7.6 Atestação deste ramo (PR #428)

Primeira rodada, de 00:32 a 01:20 UTC de 11/10, em `4870c3df`: **`FAIL`, nada
mesclado.** O gate deu 53/53, Program Truth e varredura de segredo `PASS`, e a
faixa do Semgrep saiu com zero achados e um erro: `Timeout` da regra
`no-dynamic-code-evaluation` em `restaurant-os/apps/web/src/lib/api.ts`. Com
`--strict` isso é saída 2.

O que foi medido sobre essa falha:

- `api.ts` tem 14.698 linhas e é idêntico ao da `main`, assim como as regras
  (`git diff d6a68ddf 4870c3df` vazio nos dois).
- Nas outras quatro passagens do Semgrep de 10/10 esse arquivo não estourou. O
  tempo de análise delas ficou entre 218 e 248 s; nesta, 270 s.
- Sozinho e com a máquina quieta, o Semgrep analisa `api.ts` com as mesmas
  regras em 1,13 a 1,18 s (três rodadas, às 01:26 UTC), contra o limite padrão
  de 5 s por regra. O arquivo não está perto do limite.
- Às 01:22 UTC outra sessão do Claude nesta máquina iniciou um benchmark de
  tela com Chrome. A carga dela durante a faixa (01:12 a 01:19) não foi
  medida, então máquina ocupada é a causa provável, não a provada.

Nada foi alterado no código, nas regras nem no tempo limite do Semgrep por
causa disso. A atestação que vale é o arquivo em
`restaurant-os/docs/releases/evidence/gate/` cujo nome termina no SHA do commit
anterior ao do topo deste ramo; sem esse arquivo, o ramo não foi atestado.

## 8. Defeitos encontrados

| #   | Onde                                   | O que era                                                                                                    | O que foi feito                                             |
| --- | -------------------------------------- | ------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------- |
| 1   | Premissa do roteiro                    | Supunha a produção em `d7063263` com 296 migrations. Ela estava em `51edf937` com 298.                        | lido, reancorado duas vezes, com recibo                     |
| 2   | Roteiro, `producao-migrations`         | Passava a URL do banco ao `psql` como argumento e gravava a linha no log: **a senha do banco iria para o log.** | conexão só por variáveis `PG*`; teste                       |
| 3   | Roteiro, `producao-migrations`         | Esperava 0 linhas "pendentes ou revertidas"; a produção tem 2 revertidas históricas. Nunca passaria.          | conta só o que trava um deploy                              |
| 4   | Roteiro, `backups-check`               | Lia pelo `railway link` da pasta, que aponta para `homologacao`.                                             | projeto e ambiente explícitos                               |
| 5   | Roteiro, `navegador`                   | Build do painel herdava o `.env.local` da máquina.                                                           | build com as chaves públicas vazias                         |
| 6   | Roteiro, `inventario`                  | Nome da evidência com `d7063263` fixo.                                                                       | usa o SHA de `PRODUCAO`                                     |
| 7   | Roteiro, ordem                         | Atestava na fase A e commitava inventário e Program Truth depois, o que invalida a atestação.                | atestação por último; documentado                           |
| 8   | `pnpm-workspace.yaml`                  | Citava uma guarda do `brace-expansion` que nunca existiu.                                                    | guarda e teste criados                                      |
| 9   | Regras do processo                     | A atestação exige o lockfile corrigido; a convergência exige o lockfile igual ao da produção. Colidem.       | dono escolheu publicar as dependências antes                |
| 10  | `gate-attest.mjs`, `--commit`          | Chamava o git de `restaurant-os/` com caminho relativo à raiz: a atestação `PASS` ficou sem commit.           | commitada à mão; correção com teste em `2a2cf167` (pós-GO)  |
| 11  | Program Truth depois do squash         | Ancorado num commit da branch, que o squash tira da linhagem da `main`. `check-program-truth` reprova na `main`. | reancorado em `dcaba2cc` (pós-GO)                           |
| 12  | `release-rehearsal.test.mjs`           | Forjava a base com `HEAD^`; na ponta da `main`, `HEAD^` é a base real. 914/915 só em `d6a68ddf`.             | corrigido em `20e4e77c` (pós-GO)                            |
| 13  | Junção com a `main`                    | `common.cancel` criada pelos dois lados, sem conflito de texto.                                              | uma removida                                                |
| 14  | `release-candidate.test.mjs`           | `URL.pathname` vira `/C:/…` no Windows.                                                                      | `fileURLToPath`                                             |
| 15  | `atomic-jest-reporter.test.mjs`        | `ENOTEMPTY` ao limpar pasta temporária no Windows.                                                           | novas tentativas, como nos testes do desktop                |
| 16  | Linha de base de `/login`              | Era de 03/10, anterior ao Login V5.                                                                          | regravada com autorização                                   |
| 17  | Runbook de estornos                    | Listava 10 mortos e 6 para a declaração; são 9 e 8.                                                          | nota datada e recibo                                        |

Os itens 10, 11 e 12 são consequência direta de escolhas desta sessão ou só
apareceram depois do merge. **Hoje a `main` (`d6a68ddf`) reprova
`check-program-truth` e um teste da etapa de contratos.** Não afeta a
produção, mas o próximo gate rodado exatamente na ponta da `main` sai
vermelho até o ramo deste relatório entrar.

## 9. O que NÃO foi feito

| Item                                       | Por quê                                                                                         | Quem                 |
| ------------------------------------------ | ----------------------------------------------------------------------------------------------- | -------------------- |
| Mesclar as correções pós-GO (§6.3)         | Precisa de atestação própria (cerca de 45 min) e do sim do dono.                                 | sessão local + dono  |
| `release:preflight` inteiro e `release:verify` | O preflight só roda na `main`; hoje pararia em `program-truth` (§8.11). A bateria leva horas. | próxima sessão       |
| Fase C: encerrar os 8 estornos             | Precisa da declaração assinada pelo dono. Rascunho em `restaurant-os/artifacts/sessao-local/`.  | dono                 |
| Fase C: conciliar o estorno de sandbox     | Escrita no banco de produção; pede confirmação.                                                 | dono                 |
| Fase C: prévia da conciliação D+1          | Falta o CSV de liberações do Mercado Pago.                                                      | dono                 |
| Fase E: ensaio de rollback                 | Operação em produção, numa janela combinada.                                                    | dono                 |
| Três backups no schema 298 e restore       | O terceiro backup sai em 13/10; o restore usa a chave do dono.                                  | calendário e dono    |
| `backups-check` (verify do último backup)  | Não rodado: só faz sentido com o backup no schema 298.                                          | próxima sessão       |
| Volume desanexado `postgres-volume-gYAq`   | Decisão de apagar ou manter.                                                                    | dono                 |
| `SUPER_ADMIN_EMAILS`                       | Continua `admin@demo.com` em produção (lido em 10/10).                                          | dono                 |
| Causa do CLS intermitente (§7.2)           | Não investigada.                                                                                | próxima sessão       |
| Primeiro backup com catálogo v2            | Sai no cron de 06:15 UTC de 11/10; conferir que o `backup-r2` do vigia segue verde.             | próxima sessão       |

## 10. Ressalvas para quem avalia

- **O GO foi publicado sem os três backups no schema atual.** O último backup
  é de 10/10 06:18 UTC, no schema 297. Um restore dele precisaria aplicar uma
  migration aditiva.
- **A prova de convergência vale para `00403de6`**, que é o alvo de rollback
  do GO. Um rollback para antes disso não foi ensaiado.
- **As 14 anotações do Semgrep são supressões.** O motivo está ao lado de cada
  uma; a regra continua valendo para código novo.
- **O classificador de segurança da sessão negou duas ações** antes das
  respostas específicas do dono: ler segredo da Railway e acrescentar
  `nosemgrep`. Seis anotações chegaram a ser aplicadas no `player.ts` antes da
  segunda negativa e foram desfeitas; só voltaram depois da decisão do dono.
- **Uma falha do gate foi causada pela própria sessão:** na rodada 1, a etapa
  21 caiu porque eu rodava outros comandos em paralelo. Isolado, o teste
  passou 12 de 12.
- **Recomendei publicar a #427 só na manhã seguinte e o dono escolheu
  publicar na hora.** Para a #422 medi o movimento antes (zero pedidos em 24 h)
  e passei a recomendar publicar.
- **Os números de 10/10 são desta máquina** (Windows). A sessão da nuvem mediu
  53/53 em Linux no commit `94d2dfd3`, antes da junção com a `main`.

## 11. Arquivos deste pacote

| Arquivo                                                           | O que é                                                                    |
| ----------------------------------------------------------------- | -------------------------------------------------------------------------- |
| `auditoria/GO-SESSAO-LOCAL-2026-10-10.md`                         | este documento                                                             |
| `auditoria/go-sessao-local-2026-10-10/conferir.sh`                | conferência independente, sem produção                                     |
| `auditoria/go-sessao-local-2026-10-10/rodadas-do-gate.json`       | as quatro atestações, resumidas                                            |
| `auditoria/go-sessao-local-2026-10-10/resumo-roteiro.json`        | saída de `sessao-local-go.mjs --resumo`, gerada às 00:23 UTC de 11/10      |
| `auditoria/go-sessao-local-2026-10-10/ferramentas/`               | os scripts exatos usados nas leituras de produção e no ensaio              |
| `auditoria/CONTINUAR-SESSAO-LOCAL-2026-10-10.md`, §6 e §7         | o diário do dia (já na `main`)                                             |
| `restaurant-os/docs/releases/evidence/*2026-10-10*`               | os recibos (já na `main`)                                                  |

No resumo do roteiro a etapa `gate` aparece `FAIL`: é o defeito da §8.10. A
atestação que ela gerou é `PASS`; o que falhou foi o commit automático do
arquivo. A etapa `backups-manifestos` aparece `FAIL` porque os backups ainda
não estão no schema 298, como esperado. `publicar` é uma etapa manual e fica
`NAO_RODADA` no roteiro mesmo tendo sido feita (§3).

Os scripts de `ferramentas/` rodaram a partir de
`restaurant-os/artifacts/sessao-local/`, que fica fora do Git; os caminhos
relativos dentro deles são daquela pasta. Nenhum deles contém segredo: todos
carregam os valores da Railway em tempo de execução.
