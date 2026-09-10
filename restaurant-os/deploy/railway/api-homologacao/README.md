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
2. **Postgres próprio, com o BANCO nomeado — não só o serviço.** O preflight lê
   o nome do banco no caminho da `DATABASE_URL` (o trecho depois da autoridade,
   `homologation-deploy-preflight.ts:174`) e exige `homolog`, `sandbox` ou
   `staging` nele. Essa exigência é o que impede o serviço de subir contra o
   banco de produção.

   **A Railway cria o banco chamado `railway`, e isso NÃO passa.** Depois que o
   Postgres subir, crie o banco e aponte a URL para ele:

   ```sql
   CREATE DATABASE homologacao;
   ```

   ```
   DATABASE_URL=postgresql://${{postgres-homologacao.PGUSER}}:${{postgres-homologacao.PGPASSWORD}}@${{postgres-homologacao.RAILWAY_PRIVATE_DOMAIN}}:5432/homologacao
   ```

   A referência `${{...}}` evita copiar senha para qualquer lugar, e o
   `/homologacao` no fim é o que o preflight aceita. Renomear o SERVIÇO para
   `postgres-homologacao` não basta sozinho: o que conta é o nome do banco.
3. **Gere segredos PRÓPRIOS — não copie os da produção.** Esta instrução
   mandava copiar `JWT_*` e `MFA_ENCRYPTION_KEY*` do serviço de produção, e
   isso estava errado: com o mesmo `JWT_ACCESS_SECRET`, um token emitido AQUI
   é aceito **lá**. Um ambiente com as paredes desligadas por definição vira
   porta lateral para o sistema real. Gere no seu terminal:

   ```bash
   node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"  # JWT_ACCESS_SECRET
   node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"  # JWT_REFRESH_SECRET
   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"  # MFA_ENCRYPTION_KEY (32 bytes exatos)
   ```

   `REDIS_URL` também é próprio, e por outro motivo: não achei prefixo de fila
   que separe ambientes, então job de ensaio compartilhando o Redis de produção
   cai nas mesmas filas. Um Redis separado elimina a dúvida.

   **Não** copie credencial de pagamento.
4. O primeiro deploy roda `db:migrate:deploy` no banco novo.

## O que este serviço NÃO é

Não é um "meio-termo" entre desenvolvimento e produção: é um ambiente de
**desenvolvimento hospedado**, com as paredes de produção desligadas por
definição. Nada de dado real entra aqui, e nada que sai daqui prova coisa
alguma sobre produção.
