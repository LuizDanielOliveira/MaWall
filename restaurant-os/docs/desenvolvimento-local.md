# Desenvolvimento local

## Comando unico

Com o Docker Desktop aberto e `services/api/.env` configurado para o banco
local do `docker-compose.yml`, execute na raiz de `restaurant-os`:

```powershell
pnpm dev
```

Esse comando:

1. valida que a `DATABASE_URL` aponta para o PostgreSQL local esperado;
2. cria, se ausente, uma chave MFA aleatoria no `.env` local ignorado pelo Git;
3. verifica se Docker Engine e Docker Compose estao disponiveis;
4. sobe PostgreSQL e Redis preservando os volumes existentes;
5. aguarda os dois servicos aceitarem conexoes;
6. gera o Prisma Client e aplica migrations pendentes;
7. inicia os aplicativos em modo de desenvolvimento.

O bootstrap nunca imprime a chave MFA e nunca substitui uma chave existente.
Se houver um valor malformado, ele falha fechado. A geracao automatica ocorre
somente com `NODE_ENV=development`; producao exige uma chave entregue pelo
gestor de segredos, conforme `docs/mfa-totp-operacao.md`.

O comando padrao `pnpm dev` passa obrigatoriamente pelo bootstrap para impedir
que a API seja iniciada por engano sem PostgreSQL. `pnpm dev:ready` permanece
como alias de compatibilidade para o mesmo fluxo seguro.

Para apenas preparar a infraestrutura e o banco, sem iniciar a API ou os
frontends:

```powershell
pnpm dev:bootstrap
```

Depois disso, caso queira iniciar apenas os aplicativos sem repetir a
preparacao, use conscientemente:

```powershell
pnpm dev:apps
```

Em um banco local realmente vazio, o seed demo pode ser solicitado
explicitamente:

```powershell
pnpm dev:bootstrap:seed-empty
```

Esse comando consulta a tabela `Tenant` antes do seed. Se houver qualquer
tenant, ele recusa a operacao sem modificar dados. O bootstrap nunca executa
reset, `DROP`, `docker compose down -v` ou remocao de volumes.

## Operacao da infraestrutura

```powershell
pnpm infra:status
pnpm infra:up
pnpm infra:down
```

`infra:down` usa `docker compose stop`; os dados de PostgreSQL e Redis ficam nos
volumes nomeados. Depois de iniciar a API, confirme a conexao real com o banco
em `http://localhost:3333/api/health/ready`.

Se o bootstrap informar que o Docker Engine esta inativo, abra o Docker
Desktop, aguarde a inicializacao e execute o comando novamente.
