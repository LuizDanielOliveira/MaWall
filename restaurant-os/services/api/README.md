# API MaWall / Restaurant OS

Backend NestJS do MaWall, com PostgreSQL/Prisma, Redis, filas de trabalho e
processos separados de API, workers e consumidor Kafka. O contrato de tenant,
autorização, comandos idempotentes e transações financeiras é autoritativo no
servidor.

## Ambiente local

Use as versões exatas de Node e pnpm declaradas em
[`../../package.json`](../../package.json). Comandos abaixo partem de
`restaurant-os`, na raiz do workspace pnpm:

```sh
pnpm install --frozen-lockfile
pnpm dev:doctor
pnpm dev:bootstrap
pnpm --filter api start:dev
```

`dev:doctor` é diagnóstico somente leitura: verifica versões, dependências,
formato das chaves, Docker e portas locais. Não cria `.env`, não migra banco,
não imprime segredos e não conecta a bancos remotos. `dev:bootstrap` é o passo
separado que prepara o ambiente local; leia suas mensagens e
[`../../docs/README.md`](../../docs/README.md) antes de executá-lo.

Para uma infraestrutura local já provisionada, use `pnpm db:prepare` somente
com `DATABASE_URL` do banco de desenvolvimento pretendido. Nunca use a URL de
produção para preparação, seeds ou testes. A configuração documentada está em
[`.env.example`](.env.example); segredos reais ficam fora do Git.

## Desenvolvimento e validação

```sh
pnpm --filter api build
pnpm --filter api typecheck
pnpm --filter api lint
pnpm --filter api test:unit
```

Integração usa `TEST_DATABASE_URL` local explicitamente configurada; nunca
recorre a `DATABASE_URL`. O runner cria um banco descartável, aplica migrations,
executa a suíte e remove esse banco. A credencial de teste precisa poder criar
bancos. `TEST_REDIS_URL` local é necessário nas suítes Redis.

```sh
pnpm --filter api test:integration
pnpm --filter api test:money01:postgres
pnpm --filter api test:quote-quota:redis
pnpm --filter api eval:ai:offline
```

Não substitua falha de infraestrutura por PASS. Testes offline não fazem
chamadas pagas; os comandos `ai:claude:*` são avaliações com provider real e
exigem dados, ambiente e orçamento apropriados.

## Processos e publicação

`start:prod` inicia HTTP; `start:worker:*` seleciona a função da fila;
`start:worker:kafka-consumer` inicia o consumidor. Cada serviço tem manifesto
próprio em [`../../deploy/railway`](../../deploy/railway). Preflight, migrations,
readiness e drenagem seguem esses manifests, não um deploy genérico Nest/Mau.

A política atual usa o gate local, sem disparar GitHub Actions. Siga
[`../../../CONTRIBUTING.md`](../../../CONTRIBUTING.md), ateste o código final e
consulte [`../../docs/deploy-railway.md`](../../docs/deploy-railway.md).

Pontos de atenção nesta evolução:

- [Geração de sessões](src/auth/SESSION-GENERATION.md): atualização coordenada e
  reautenticação das sessões legadas; não misturar emissores antigos e novos.
- [Rotação de chave mestra](../../docs/secrets-master-key-rotation.md): inventário
  executável, rewrap e gate de drenagem global antes da retirada da chave.
- Projeções históricas com reparo pendente precisam de reconstrução controlada;
  uma correção de entrega futura não certifica o passado automaticamente.
