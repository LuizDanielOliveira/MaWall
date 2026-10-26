# Como mudar a `main` do MaWall (sem GitHub Actions)

Desde 09/10/2026 o projeto funciona **sem GitHub Actions**, por decisão do
dono: [`restaurant-os/docs/releases/ci-local-decisao-do-dono-2026-10-09.md`](restaurant-os/docs/releases/ci-local-decisao-do-dono-2026-10-09.md)
(o que a atestação local cobre e, principalmente, o que **não** cobre).

A regra é uma só: **nada chega à `main` sem atestação do gate local.** A
Railway publica a `main` a cada push, então a regra da `main` é a regra da
produção. Os workflows em `.github/workflows/` ficam no repositório como
especificação do CI antigo; nenhum deles roda.

## Uma vez por clone

```bash
cd restaurant-os
pnpm install --frozen-lockfile
pnpm hooks:install          # core.hooksPath=.githooks (pre-push que guarda a main)
pnpm hooks:install -- --check
```

Node **22.23.4** e pnpm **11.26.0** exatos (os do `restaurant-os/package.json`);
a atestação recusa outra versão.

O Node 22.23.4 é a [release de segurança de 21/10/2026](https://nodejs.org/en/blog/release/v22.23.4).
Ao instalar um binário portátil, confira o SHA-256 do arquivo com o
`SHASUMS256.txt` publicado em `https://nodejs.org/dist/v22.23.4/`; não execute
downloads cuja verificação falhou. Os Dockerfiles fixam a imagem oficial por digest.

Para preparar o desenvolvimento, copie os três `.env.example` para `.env`
em `services/api`, `apps/web` e `apps/menu`, configure segredos JWT distintos e
execute `pnpm dev:doctor`. O diagnóstico valida o schema real da API e imprime
somente os nomes dos campos inválidos; uma variável opcional vazia que o schema
recuse deve ser removida, sem inventar credenciais de serviços externos.

No Windows, `pnpm local:up` prepara a infraestrutura e inicia API, worker,
painel e cardápio. `pnpm local:status` verifica a sessão e `pnpm local:stop`
encerra somente seus aplicativos, preservando PostgreSQL, Redis e volumes.
O launcher prende a API e os frontends ao loopback e separa o producer da API
do único worker local. A prontidão depende da conclusão real dos jobs; um banco
retomado após dias parado pode precisar recuperar suas tarefas agendadas.

O bootstrap aceita somente `NODE_ENV=development` e o banco/Redis locais do
Compose. Ele verifica o ambiente **efetivo**, incluindo variáveis herdadas do
terminal, antes de gerar chaves, subir serviços ou aplicar migrations. Remova
overrides de outra sessão, especialmente `DATABASE_URL` e `SHADOW_DATABASE_URL`.
Não remova volumes para resolver erro de inicialização. O seed é separado,
opcional e recusado quando existe qualquer tenant.

## Protocolo: branch → PR → atestação → merge

1. **Branch** a partir da `main` atualizada:
   `git fetch origin && git switch -c minha-mudanca origin/main`.
2. Trabalhe e commite. `[skip ci]` não tem efeito nenhum aqui.
3. **Atualize com a `main` antes de atestar**:
   `git fetch origin && git merge origin/main` (ou rebase). A atestação vale
   para a árvore exata; se a `main` andar depois, o merge combina árvores e a
   atestação deixa de valer.
4. **Suba Postgres e Redis locais** (`pnpm infra:up`) e defina
   `TEST_DATABASE_URL` e `REDIS_URL` (formato em
   `restaurant-os/services/api/.env.example`). Os valores nunca vão para a
   atestação.
5. **Ateste**, com a árvore limpa (nada modificado, nada em stage, nenhum
   arquivo solto fora do `.gitignore`):

   ```bash
   cd restaurant-os
   pnpm gate:attest -- --commit
   ```

   Roda `pnpm install --frozen-lockfile`, as 53 etapas de
   `gate:local -- --required` e as faixas de segurança (Semgrep, varredura de
   segredo, `pnpm audit` quando o diff toca dependência, Program Truth quando
   toca `docs/program/`). Semgrep e TruffleHog exigem **Docker**. Leva cerca de
   35 min. Se passar, grava `docs/releases/evidence/gate/<data>-<sha>.json` e
   (com `--commit`) commita só esse arquivo. Se falhar, nada entra na árvore; a
   atestação FAIL e o log ficam em `restaurant-os/artifacts/gate-attest/<sha>/`.

6. **Confira** e abra a PR:

   ```bash
   pnpm gate:verify-attestation HEAD
   git push -u origin minha-mudanca
   ```

7. **Merge** pela PR com **"Create a merge commit"** ou **"Squash and merge"**,
   e só com a branch em dia com a `main` (se o GitHub mostrar "This branch is
   out-of-date", volte ao passo 3). Nunca "Rebase and merge": os commits
   intermediários entrariam na `main` sem atestação.
   Merge local também vale: `git switch main && git pull --ff-only &&
git merge --no-ff minha-mudanca && git push` — o `pre-push` verifica.
8. **Audite** depois do merge: `pnpm gate:audit-main` precisa terminar com 0
   (`SEM_ATESTACAO 0`, `ATESTADO_DEPOIS 0`).

O `pre-push` recusa, para `main`: commit novo sem atestação válida, push não
fast-forward, apagar a `main` e merge invertido (feature como primeiro pai).
Push para qualquer outra branch passa direto.

## Emergência

Não existe atalho oficial. `git push --no-verify` pula o hook, mas o commit
aparece como `SEM_ATESTACAO` em `pnpm gate:audit-main` para sempre — ou como
`ATESTADO_DEPOIS` quando for atestado em seguida (atestar o mesmo estado e
commitar só a atestação: o sujeito é o mesmo). Só o dono decide usar isso, e o
motivo vai na mensagem do commit.

## Depois do merge (deploy)

A Railway publica a `main`. A re-etiquetagem do vigia externo, que era o
workflow `watchdog-release-tag.yml`, agora é manual, com o SHA publicado e
credenciais Cloudflare do dono no ambiente:

```bash
cd restaurant-os/services/external-watchdog
GITHUB_OUTPUT=/caminho/fora/do/repo/roster.out RELEASE_SHA=<sha publicado> node ./scripts/emit-release-roster.mjs
# roster.out traz as linhas roster=<linha> e tag=<sha>
pnpm exec wrangler deploy --tag <sha publicado> --var "WATCHDOG_RELEASE_ROSTER:<linha>"
curl -o /dev/null -w '%{http_code}\n' https://mawall-external-watchdog.tisoudrop.workers.dev/   # 404 = aceito
```

Nunca re-etiquete para um commit anterior ao `HEAD` publicado da `main`.

## Segurança periódica

A ronda diária do `security.yml` acabou. Rode `pnpm security:local -- --todas`
(Docker e rede para o `pnpm audit`) numa cadência fixa, por exemplo semanal.
CodeQL não tem equivalente local.

## Configurações do GitHub (só o dono)

Nenhuma delas pode ser feita por código; todas pedem a conta do dono.

1. **Desligar o Actions** (para o ruído de `startup_failure`, inclusive os runs
   do Dependabot): _Settings → Actions → General → Actions permissions →
   **Disable actions** → Save_.
2. **Ruleset da `main`**: _Settings → Rules → Rulesets → New ruleset → New
   branch ruleset_:
   - _Ruleset name_: `main-sem-actions`; _Enforcement status_: **Active**;
     _Bypass list_: vazia;
   - _Target branches → Add target → Include default branch_;
   - marcar **Restrict deletions**, **Block force pushes** e **Require a pull
     request before merging** (_Required approvals_: 0 — não há segunda
     identidade revisora, decisão de 21/08; _Allowed merge methods_: Merge e
     Squash);
   - **não** marcar _Require status checks to pass_: sem Actions nenhum check
     chega e todo merge ficaria preso;
   - _Create_.

   Se ainda existir a ruleset antiga `main-required-gates` (`21083236`), que
   exige os contextos `Static checks and test suites` e `Portable Semgrep
SAST`, tire esses dois checks dela ou desative-a — eles nunca mais vão
   chegar. Em repositório **privado** de conta pessoal, o GitHub só aplica
   rulesets e proteção de branch em plano pago; no plano gratuito a ruleset é
   salva mas não bloqueia nada. Sem ela, a barreira é o `pre-push` (cliente) e
   a auditoria (depois do fato) — escolha do dono, registrada na decisão.

3. **Métodos de merge**: _Settings → General → Pull Requests_: manter **Allow
   merge commits** e/ou **Allow squash merging**, **desmarcar Allow rebase
   merging**, marcar **Always suggest updating pull request branches**.
4. **Railway**: se algum serviço estiver configurado para esperar CI/check
   suite do GitHub antes de publicar, confira — com o Actions desligado não
   haverá check suite.
