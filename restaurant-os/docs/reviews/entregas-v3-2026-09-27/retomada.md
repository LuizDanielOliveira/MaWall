# Entregas V3 — retomada

Como continuar este trabalho de onde parou, sem depender da conversa que o
produziu. Atualize a cada incremento: SHA, o que entrou, o que falta e o
próximo passo executável.

## Estado

- **Branch de trabalho:** `permis/gracious-albattani-ej9gob`.
- **Mergeado na `main`:**
  - PR #376: doca reorganizada, `93831da`.
  - PR #377: varreduras de progresso justas mais a base da V3 (roteiro,
    matriz e validador), `93616ec`.
- **Branch reiniciada da `main`:** depois de cada squash, a branch recomeça da
  `main` e um merge `-s ours` junta a ponta antiga sem mudar a árvore. O push
  seguinte é normal; nunca use force-push.

| Incremento | Estado |
| --- | --- |
| 1 | Matriz, rastreabilidade gerada, referência visual e de peso, achados reproduzidos (SYN01/02 e PHY01 vermelhos). Registro em [`execucao.md`](execucao.md). |
| 2 a 6 e 8 | Integrados na branch de integração, cada um com a sua seção em `execucao.md`; o que ficou parcial está na matriz. O último gate completo registrado lá é o da junção da Sinapse (`b17226d6`, 53 etapas). |
| 7 | Otimização e refinamento visual: em frentes paralelas; ver `execucao.md` e `performance.md` quando entrarem. |
| 9 | Compatibilidade, recuperação e rollout: worktree `worktree-agent-a508ebc045bbb4c24`, a partir de `579a96fd`, sem push nem merge. Seção "Incremento 9" em `execucao.md`; procedimento de rollback em [`rollout.md`](rollout.md). |

O estado de cada requisito vive em `criterios.json` (quem integra atualiza) e
na rastreabilidade gerada. Os projetos detalhados estão em `projetos/`.

### Incremento 9, em uma tela

- **Correção de produção:** portal antigo numa saída seguinte da mesma
  entrega recebe 409 `COURIER_CLIENT_OUTDATED` antes do recibo velho
  (V3-MIG01). Antes, o kernel devolvia o recibo da tentativa 1 e o gesto
  sumia.
- **Provas novas, sem mudar produção:**
  - V2-C11 e V2-C05 em Postgres;
  - V3-RUN07 na integração;
  - FIN01, RUN02, MIG01, MIG02 e F01 no e2e de rollout, com o portal real
    em jsdom;
  - SYN10, SYN11 e MIG05 no e2e de consumidores, pelo socket de verdade.
- **Validador:** fonte externa só aprova com evidência no ambiente dela
  (V3-MIG06).
- **Rollback de código com fatos da V3 (V3-MIG04):** o ensaio
  `scripts/drill-delivery-v3-code-rollback.mjs` e o censo
  `delivery:rollback-census`, com o procedimento em `rollout.md`.
- **Para quem integra:**
  - decidir a anotação `external` na matriz. Com ela, V3-AI01, V3-AI02 e
    V2-C11 reprovam enquanto não houver evidência do provedor;
  - a reconciliação do V2-C11 com o parceiro real continua bloqueada pelo
    sandbox do iFood Sob Demanda.

## Ambiente local que funciona

```bash
# Node exigido pelo gate:local
export PATH=<node-22.23.2>/bin:$PATH
export TEST_DATABASE_URL=postgresql://restaurant:restaurant@127.0.0.1:5432/restaurant_os_test
export REDIS_URL=redis://127.0.0.1:6379
pg_isready -h 127.0.0.1 -q || service postgresql start
redis-cli ping >/dev/null 2>&1 || redis-server --daemonize yes
# Se o Postgres voltar sem o papel de teste:
#   CREATE ROLE restaurant LOGIN SUPERUSER PASSWORD 'restaurant';
#   CREATE DATABASE restaurant_os_test OWNER restaurant;
```

### Máquina nova (sessão paralela na nuvem)

Receita testada nesta execução. Rode a partir de `restaurant-os/`:

```bash
# Node exato do engines (22.23.2), conferido pelo SHASUMS oficial
mkdir -p ~/node22232 && cd ~/node22232 \
  && curl -sS -O https://nodejs.org/dist/v22.23.2/node-v22.23.2-linux-x64.tar.xz \
  && curl -sS -O https://nodejs.org/dist/v22.23.2/SHASUMS256.txt \
  && grep ' node-v22.23.2-linux-x64.tar.xz$' SHASUMS256.txt | sha256sum -c - \
  && tar -xJf node-v22.23.2-linux-x64.tar.xz && cd -
export PATH=~/node22232/node-v22.23.2-linux-x64/bin:$PATH
pnpm install --offline --frozen-lockfile || pnpm install --frozen-lockfile   # nunca muda o lockfile
node scripts/build-injected-deps.mjs            # pacotes do workspace (o orçamento de lint depende deles)
DATABASE_URL=postgresql://x:x@127.0.0.1:5432/x pnpm --filter api exec prisma generate
```

Para a revisão de migração em PostgreSQL 18 (`scripts/drill-migration-review-local.mjs`):
- Os binários vêm de `npm pack @embedded-postgres/linux-x64@18.4.0-beta.17`,
  extraídos fora do repositório. Isso não cria dependência no projeto.
- Rode como usuário comum, porque o Postgres recusa root:
  `unshare --user --map-user=1000 …`.

## Comandos reais de validação

| O quê | Comando (a partir de `restaurant-os/`) |
| --- | --- |
| Gate completo | `pnpm gate:local -- --required --fail-fast` (cerca de 18 min, 53 etapas) |
| API, unitários | `cd services/api && npx jest --config ./test/jest-unit.json` |
| API, integração | `cd services/api && pnpm test:integration [padrão]`. Um spec novo precisa estar em `test/jest-integration.json`. |
| API, typecheck | `cd services/api && npx tsc --noEmit -p tsconfig.build.json` |
| API, orçamento de lint | `cd services/api && node --max-old-space-size=4096 ./scripts/lint-budget.mjs`. Só pode baixar: `--update-baseline` aperta, e nunca se usa `--permitir-subida`. |
| Portal | `pnpm --filter @restaurant-os/menu test`, `… typecheck`, `… build` |
| Painel | `cd apps/web && node --test ./src/lib/*.test.mjs`; o orçamento de peso roda dentro do gate |
| Matriz V3 | `node scripts/check-delivery-v3-criteria.mjs` (consistência), `--write-trace` (gera a rastreabilidade), `--gate` (reprova enquanto houver requisito sem aprovação) |
| Capturas do portal | `pnpm --filter @restaurant-os/menu build && node scripts/capture-courier-portal.mjs --out=<dir>` |
| Capturas da central | `pnpm --filter web build && node scripts/capture-delivery-evidence.mjs --out=<dir>` |
| API, e2e | `cd services/api && pnpm test:e2e [padrão]`; o rollout e os consumidores estão em `test/delivery-v3-rollout.e2e-spec.ts` e `test/delivery-v3-consumers.e2e-spec.ts` |
| Censo antes do rollback | `pnpm --filter api delivery:rollback-census --tenant=<id>`: só leitura; sai 0 (GO) ou 2 (NO_GO) |
| Ensaio do rollback de código | `TEST_DATABASE_URL=… node scripts/drill-delivery-v3-code-rollback.mjs --target=93616ec7 --workdir=<fora do repo> --report=<json> [--reuse]` (cerca de 80 s de suítes com `--reuse`; a primeira vez extrai e instala o alvo) |

## Regras que continuam valendo

- **Nunca, para ficar verde:**
  - pular, desativar ou enfraquecer teste;
  - aumentar timeout, orçamento ou meta;
  - usar force-push ou `reset --hard`.
- **Sem autorização específica:**
  - deploy;
  - migração em produção;
  - cobrança, estorno ou contratação de logística externa.
- **Merge:** autorizado pelo dono quando a tarefa estiver validada (gate verde).
- **Não pode aparecer em relatórios:** segredos, tokens de portal, dados de
  clientes nem URLs assinadas.
- **Guards e JWT:** nenhum JWT de administrador fabricado, nenhum guard
  afrouxado.
- **Folga da rota de entregas:** 0,75 KiB. Toda mudança de UI da central
  precisa compensar o peso que acrescenta.
  - Composição medida em 27/09 (brotli q9, fecho a partir de
    `RoutesDeliveries` + Leaflet): 241,81 KiB em 62 chunks. Os maiores são o
    runtime do React (49,66), o núcleo compartilhado do painel `web-*` com
    roteador e tempo real (46,63), Leaflet (46,27), `RoutesDeliveries`
    (22,13), i18next (12,91) e o cliente da API (12,00).
  - Os dois maiores são comuns a todas as rotas; não há o que tirar deles só
    para a central.
  - UI nova da V3 na central (recibo, ocorrência, prévia de replanejamento)
    entra como painel buscado por `import()` no clique. O modelo do orçamento
    e o navegador não contam esses painéis na primeira carga.
  - Nada novo pode entrar como import estático de `RoutesDeliveries`.

## Rollback da V3

O schema da V3 é aditivo e **fica**; o rollback é do código. O procedimento
inteiro, com o censo, a drenagem, o ensaio e o roll-forward, está em
[`rollout.md`](rollout.md). Em resumo:

1. `delivery:rollback-census` com `GO` em todo tenant com entregas. O
   `NO_GO` se drena com a V3 no ar.
2. O ensaio do código-alvo sobre o schema atual, com veredito
   `CODIGO_N1_COMPATIVEL_COM_SCHEMA_N`.
3. Trocar só o código; os entregadores recarregam o portal.

Rollback em produção continua proibido pela regra geral de release, em toda
janela com migração, até o dono abrir a exceção.

## Próximo passo executável

1. Integrar os commits do incremento 9 (`acdb855c` a `52dc1372`, mais o de
   documentos) na branch de integração e rodar o gate completo.
2. Decidir a anotação `external` em `criterios.json`: V3-AI01 e AI02 com
   `mapbox-matrix`, V2-C11 com `ifood-sob-demanda-sandbox`, V3-UX03 com
   `aparelho-fisico`, V2-P37 com `mapbox-gl-gpu`. Depois, atualizar o estado
   dos requisitos do incremento 9 com as evidências da seção dele em
   `execucao.md`.
3. Com a credencial de sandbox do iFood Sob Demanda, fechar a reconciliação
   do V2-C11 com o parceiro real.
