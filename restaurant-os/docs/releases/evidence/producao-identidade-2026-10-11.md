# O que a produção serve em 11/10/2026: identidade da API, frota e vigia

Leituras feitas na máquina do dono, só de leitura, com a autorização dele dada
no chat da sessão local em 11/10/2026. Nenhum segredo está neste arquivo: o
token ficou na memória do processo que leu. Horas em UTC.

Em 11/10 a `main` recebeu duas publicações depois do GO de 10/10:

| PR   | O que é                           | Commit da `main`                           | Merge    |
| ---- | --------------------------------- | ------------------------------------------ | -------- |
| #431 | GO formal sem GitHub Actions (W1) | `2152bf3ec2a6ee56ed3ecd0fa21542f0e379a88e` | 16:00:12 |
| #430 | Sinapse nova                      | `8c09488981bf32078c2aa7e385131346edd3fbd3` | 20:20:03 |

Nenhuma das duas traz migration: `git diff 2c9b7a6f 8c094889 --
services/api/prisma` é vazio.

## Depois da PR #430 (estado atual)

### Railway

| Serviço                                                    | Deployment de `8c094889`                     |
| ---------------------------------------------------------- | -------------------------------------------- |
| API (`intelligent-charm`)                                  | `SUCCESS`                                    |
| Painel (`MaWall`)                                          | `SUCCESS`                                    |
| `restaurant-os-worker`, `-analytics`, `-outbound`          | `SUCCESS` (o último às 20:34:23)             |
| `restaurant-os-kafka-consumer`                             | `SUCCESS`                                    |
| Loja (`storefront`)                                        | `SKIPPED`: a PR não toca as entradas da loja |
| `mawall-backup`, `db-backup-watchdog`, `synthetic-monitor` | `SKIPPED`                                    |

A loja não foi republicada e continua servindo `2152bf3e`. É o esperado, e é o
que a lista de versões do vigia declara.

### CHECK-PROD-API-IDENTITY

`GET https://intelligent-charm-production-277c.up.railway.app/api/health/version`
com o `METRICS_TOKEN` do serviço da API, às 20:36:59 e às 20:37:25 (HTTP 200):

| Campo               | Valor                                         |
| ------------------- | --------------------------------------------- |
| `commit`            | `8c09488981bf32078c2aa7e385131346edd3fbd3`    |
| `migrationHead`     | `20261010120000_ia_acoes_confirmadas_no_chat` |
| `schemaFingerprint` | `sha256:798d1f8f9c824760`                     |

A primeira leitura reprovou só na comparação com o `PRODUCAO.sha` antigo do
roteiro (`d6a68ddf`). Com `PRODUCAO.sha` em `8c094889`, a etapa
`producao-identidade` passa. É a identidade do build que a API serve, não o
banco: o livro de migrations não foi relido nesta rodada.

### Frota

`GET /api/health/fleet` às 20:36:11 (HTTP 200): `ok: true`, `capabilityDrift`
vazio, sem problemas. Cinco membros, todos em `8c094889`: `api`,
`kafka-consumer`, `worker-analytics`, `worker-critical` e `worker-outbound`.

Nas três leituras anteriores (20:34:39, 20:35:10 e 20:35:40) a frota ainda
tinha um membro antigo em `2152bf3e` (`commit-drift`). Sumiu sozinho.

### Painel e loja

| Superfície | `/version.json`                                             |
| ---------- | ----------------------------------------------------------- |
| Painel     | `restaurant-os-web`, `8c094889`, build de 20:22:52          |
| Loja       | `restaurant-os-menu`, `2152bf3e`, build de 16:10:29 (11/10) |

### Vigia externo

Re-etiquetado às 20:36, com o "sim" do dono no chat, pelo procedimento de
`CONTRIBUTING.md` ("Depois do merge"). Versão do Worker
`15f64e2e-db49-4c9e-9fea-a9ad5c1a262e`, etiqueta `8c094889`; a raiz responde
404, que é a etiqueta aceita. O código do vigia não mudou em nenhuma das duas
PRs.

Lista de versões publicada (`WATCHDOG_RELEASE_ROSTER`):

| Serviço              | Versão esperada |
| -------------------- | --------------- |
| `restaurant-os-api`  | `8c094889`      |
| `restaurant-os-web`  | `8c094889`      |
| `restaurant-os-menu` | `2152bf3e`      |

O vigia registrou a lista nova às 20:40:00 (`release:production:first-seen`).
Leitura do KV às 20:46: os 13 checks em `OK`, com `api-version` e `api-fleet`
vistos às 20:40:00 e `admin-version` e `admin-health` às 20:45:00.

Entre a API passar a servir `8c094889` (por volta de 20:22) e a re-etiqueta
(20:36), o vigia comparou a API contra a etiqueta antiga. O estado do KV não
guarda o histórico de alertas, só que a última mensagem ao Discord foi
entregue às 20:40:00. É a mesma fresta medida mais cedo, na #431.

## Depois da PR #431 (mais cedo, no mesmo dia)

| Checagem                | Resultado                                                                                                         |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Railway                 | os 7 serviços (API, 3 workers, consumidor Kafka, painel e loja) em `SUCCESS` em `2152bf3e`; o último às 16:14:30  |
| CHECK-PROD-API-IDENTITY | às 16:12:12: `commit` `2152bf3e…`, mesmo `migrationHead` e mesmo `schemaFingerprint`                              |
| Frota                   | às 16:16:02: `ok: true`, sem `capability-drift`, 5 membros em `2152bf3e`                                          |
| Painel e loja           | os dois `/version.json` em `2152bf3e`                                                                             |
| Vigia externo           | re-etiquetado às 16:17 (versão `0b6e0db1`); alertou divergência da API às 16:16:03; os 13 checks em `OK` às 16:30 |

## O que isto muda

- `PRODUCAO.sha` no roteiro passa de `d6a68ddf` para `8c094889`. O head, a
  contagem (298) e o `schemaFingerprint` não mudam.
- A base da política de migrations e o alvo de rollback do manifesto **não
  foram mexidos** aqui: eles andam com a prova de convergência e com o
  inventário, que são do dia da captura.
- Nenhuma prova do GO foi registrada com `--registrar` nestas leituras.
