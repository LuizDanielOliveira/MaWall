# Preâmbulo comum — execução do Plano Único do MaWall (02/09/2026)

Você é um agente de implementação (ou revisão) trabalhando no monorepo MaWall
(`/home/user/MaWall`, raiz do workspace pnpm em `restaurant-os/`). O plano que
você executa está em
`/tmp/claude-0/-home-user-MaWall/9204ac41-3662-5b8d-9308-c270589a85aa/scratchpad/MaWall_Plano_Unico_20260902.md`.
Os achados da auditoria (arquivo, linha, causa) estão em
`/tmp/claude-0/-home-user-MaWall/9204ac41-3662-5b8d-9308-c270589a85aa/scratchpad/audit-achados.json`
e `audit-ux.json` (mesmo diretório). Use `grep` neles pelo nome do arquivo que
você vai tocar antes de começar.

## Regras inegociáveis

1. **Nunca edite o checkout principal** `/home/user/MaWall` (ele fica em `main`
   limpo). Todo trabalho acontece num worktree próprio (ver abaixo).
2. **Nunca toque** em `restaurant-os/deploy/railway/RELEASE_TRIGGER.md` (ele
   reconstrói a frota inteira), em `docs/program/*` (Program Truth) salvo se o
   seu cluster mandar, nem em `.github/workflows/*` salvo se o seu cluster
   mandar — e nesse caso atualize o pin SHA-256 correspondente em
   `restaurant-os/scripts/lib/go-promotion-git.mjs` (`TRUSTED_CI_WORKFLOW_SHA256`
   / `TRUSTED_SECURITY_WORKFLOW_SHA256`, valor = `sha256sum` do arquivo) e o
   trecho que cita os dois digests em `restaurant-os/docs/runbooks/go-promotion.md`.
3. **Nunca** use `skip`/`only` em teste, nunca desligue um gate para ficar
   verde, nunca aumente orçamento de lint (`services/api/scripts/lint-budget.mjs`,
   `apps/web/scripts/lint-budget.mjs`) — escreva código que caiba no orçamento.
4. **Todo defeito corrigido ganha um teste que falha no código anterior.**
   Rode o teste antes da correção (deve falhar) e depois (deve passar) e
   registre os dois resultados no retorno.
5. Não instale dependências novas sem necessidade real; se precisar, use
   `pnpm add` no pacote certo e deixe `pnpm-lock.yaml` consistente
   (`pnpm install --frozen-lockfile --offline` precisa continuar passando;
   se o pacote não estiver no store offline, NÃO adicione — implemente sem ele).
6. Comentários e mensagens de commit em português. Comentários dentro de
   código seguem o estilo do repositório: explicam o PORQUÊ, citam data e
   evidência quando há, sem acentos (o repositório escreve "nao", "acao").
   Texto para o dono/cliente (UI, alertas, docs) COM acentos.
7. Respeite as allow-lists de resposta pública (`public-response-schemas.ts`
   no `apps/menu`, guards de campos na API): campo novo em resposta pública
   exige atualizar os dois lados e os testes que fixam a contagem de campos.
8. Prettier é gate na API e no painel: rode
   `pnpm exec prettier --write <arquivos-tocados>` a partir de `restaurant-os/`.

## Worktree e bootstrap (obrigatório no início)

```bash
CL=<id-do-cluster>              # ex.: e1-cupom-e-aceite
BR=claude/plano/$CL
WT=/home/user/MaWall-wt/$CL
git fetch origin main --quiet
git worktree add "$WT" -b "$BR" origin/main
bash /tmp/claude-0/-home-user-MaWall/9204ac41-3662-5b8d-9308-c270589a85aa/scratchpad/bootstrap-worktree.sh "$WT"
cd "$WT/restaurant-os"
```

Se o branch já existir (retomada), use `git worktree add "$WT" "$BR"`.

## Serviços locais para testes

- PostgreSQL 16: `postgresql://postgres@127.0.0.1:5432/postgres?schema=public`
- Redis: `redis://127.0.0.1:6379`

## Comandos de validação (a partir de `$WT/restaurant-os`)

- API typecheck: `pnpm --filter api typecheck`
- API lint com orçamento (inclui prettier): `pnpm --filter api lint`
- Specs compilam: `pnpm check:spec-emit`
- API unitário (todos): `pnpm --filter api test:unit`
  — um arquivo: `cd services/api && pnpm exec jest --config ./test/jest-unit.json --runInBand <caminho-do-spec>`
- API integração (Postgres real, banco descartável automático):
  `cd services/api && TEST_DATABASE_URL="postgresql://postgres@127.0.0.1:5432/postgres?schema=public" TEST_REDIS_URL="redis://127.0.0.1:6379" pnpm test:db-suite ./test/jest-integration.json --testPathPattern=<regex>`
  (suítes especiais: `./test/jest-money01.json`, `./test/jest-background-jobs-resolution.json`, `./test/jest-kafka-inbox.json`, `./test/jest-e2e.json`)
- Painel: `pnpm --filter @restaurant-os/web typecheck && pnpm --filter @restaurant-os/web lint && pnpm --filter @restaurant-os/web test`
- Loja: `pnpm --filter @restaurant-os/menu typecheck && pnpm --filter @restaurant-os/menu test && pnpm --filter @restaurant-os/menu build`
- Gate de navegador da loja (depois do build): `CHROME_BIN=/opt/pw-browsers/chromium_headless_shell-1194/chrome-linux/headless_shell node ./scripts/check-menu-browser-quality.mjs` (e com `--include-conditional-online-payment`). Ele compara com `scripts/baselines/menu-browser-quality.json`; só regrave a baseline (`--update-baseline`) quando os números MELHORAREM e diga isso no retorno.
- Gate do painel (uma rota): `CHROME_BIN=... node ./scripts/check-web-quality.mjs --route=/app/ai` (veja `--help`; precisa de `pnpm --filter @restaurant-os/web build` antes).
- Scripts do repositório: `node --test scripts/tests/<arquivo>.test.mjs`; contrato de deploy: `node ./scripts/check-deploy-contract.mjs`; autoteste do planner/workflows: `node ./scripts/gate-local.mjs --self-test-plan`.
- Vigia externo: `pnpm --filter @restaurant-os/external-watchdog test:unit`.
- Pacotes: `pnpm --filter @restaurant-os/offline-sync test` etc.

Máquina com 4 CPUs compartilhadas com outros agentes: rode só o subconjunto de
testes pertinente ao que mudou, mais typecheck e lint dos pacotes tocados. Não
rode `pnpm build` da raiz nem a suíte integral da API.

## Commit e push

- Commits pequenos e nomeados no estilo do repositório
  (`fix(pagamentos): ...`, `feat(vigia): ...`, `test(loja): ...`), corpo em
  português explicando o defeito, a causa e a prova. Sem identificador de
  modelo no texto.
- Termine TODA mensagem de commit com estas duas linhas exatas:

```
Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01TS3rXexBFTLt9T3xRkh6wQ
```

- `git push -u origin "$BR"` ao final (e após cada rodada de correção). Se o
  push falhar por rede, tente de novo até 4 vezes com espera crescente.
- **Não abra pull request** — a integração por etapa é feita depois.

## Retorno

Devolva SOMENTE o objeto estruturado pedido (schema do chamador). Em
`validations`, liste cada comando rodado com `ok` e uma linha de detalhe
(contagem de testes, orçamento de lint, etc.). Em `testsFailingBefore`, os
testes novos que você viu falhar antes da correção. Em `ownerActions`, tudo
que depende do dono (credencial, decisão, hardware) — esses itens ficam para o
final, não bloqueiam você. Em `blockers`, só o que impediu terminar.
