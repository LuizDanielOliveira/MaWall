# `api-homologacao` — o ambiente onde a homologação do iFood pode rodar

> Escrito em 09/09/2026, quando a conta Profissional (CNPJ do MaWall) foi criada
> e o app `MaWall PDV — Homologação` foi cadastrado no Portal.

## Por que este serviço existe

A homologação do iFood **não pode rodar contra produção**. Não é cautela: é o
código.

```
services/api/src/config/release-capabilities.ts:178-179
  IFOOD_ENABLED: 'INT_01_NOT_CERTIFIED'
  INTEGRATION_WRITES_ENABLED: 'INT_01_NOT_CERTIFIED'
```

Em `NODE_ENV=production` as duas capacidades resolvem `false`
(`release-capabilities.ts:388`) e **não existe poller**. O wizard do Portal
geraria pedidos de teste e não teria com quem falar.

A saída é um serviço com `NODE_ENV` ≠ production. Mas `NODE_ENV` só aceita
`development | test | production` (`env.schema.ts:120`) — **não existe
`staging`** — e o `startCommand` da API roda `deploy:preflight:api`, que
reprova qualquer `NODE_ENV` ≠ production (`production-deploy-preflight.ts:54`).

Então este serviço roda como `development` e **pula o preflight de produção**.
Pular aquele preflight é o tipo de atalho que um dia recebe a `DATABASE_URL`
errada num copiar-e-colar. O preço de pular é
`services/api/src/config/homologation-deploy-preflight.ts`: em vez de provar
"isto é produção", ele prova o **inverso**, e recusa o boot quando a prova
falha.

## Variáveis obrigatórias

O preflight recusa o boot sem estas. Não são sugestão — cada uma fecha um
caminho de dano real (o arquivo do preflight explica cada um):

| Variável | Valor | Por quê |
| --- | --- | --- |
| `HOMOLOGATION_SANDBOX` | `true` | Intenção explícita. Não existe em produção, então ninguém chega aqui copiando o env de lá. |
| `NODE_ENV` | `development` | Sem isso as capacidades do iFood resolvem `false` e não há poller. |
| `DATABASE_URL` | banco **próprio**, com `homolog`/`sandbox`/`staging` **no nome do banco** | Colar a URL de produção aqui não boota. Pedido de teste do iFood gravado no banco da loja real fica misturado com dinheiro, comanda e estoque de verdade. |
| `IFOOD_ENABLED` | `true` | É o motivo do serviço existir. |
| `INTEGRATION_WRITES_ENABLED` | `true` | Sem escrita não há confirmar/despachar/cancelar. |
| `INTEGRATION_SYNC_ENABLED` | `true` ou `auto` | Sem sync não há polling. |
| `BACKGROUND_JOBS_MODE` | `queue` | `inline` **não arma** o scheduler de integração. |
| `BACKGROUND_JOBS_ROLE` | `all` (ou `api`) | Papel que arma o poller. |

E estas precisam continuar **desligadas** (o preflight recusa se ligadas):

| Variável | Por quê |
| --- | --- |
| `PUBLIC_PIX_ONLINE`, `PUBLIC_CARD_ONLINE` | Credencial de produção do Mercado Pago **transaciona** — não há portão de sandbox nesse trilho. Um ensaio nunca pode cobrar ninguém. |
| `MAIL_ENABLED` | Manda e-mail de verdade para endereço de verdade. |
| `SELF_SIGNUP_ENABLED` | Aceita cadastro de estranho. |

## Como criar o serviço na Railway

1. Serviço novo no mesmo projeto, apontando para este repositório, com
   **Config-as-code** em `restaurant-os/deploy/railway/api-homologacao/railway.json`.
2. **Postgres próprio.** Nomeie o banco com `homologacao` — o preflight exige a
   marca no nome, e essa exigência é o que impede o serviço de subir contra o
   banco de produção.
3. Copie do serviço de API as variáveis de infraestrutura que não são segredo
   de produção (`JWT_*`, `MFA_ENCRYPTION_KEY*`, `REDIS_URL` próprio) e escreva
   as da tabela acima. **Não** copie credencial de pagamento.
4. O primeiro deploy roda `db:migrate:deploy` no banco novo.

## O que este serviço NÃO é

Não é um "meio-termo" entre desenvolvimento e produção: é um ambiente de
**desenvolvimento hospedado**, com as paredes de produção desligadas por
definição. Nada de dado real entra aqui, e nada que sai daqui prova coisa
alguma sobre produção.
