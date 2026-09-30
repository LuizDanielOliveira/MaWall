# 05 — Gates, CI e verificação local (reconhecimento read-only, 29/09/2026)

Branch medida: `feat/loja-app-v5` @ `df8bfda7` (main é `main`). Repo raiz `C:/Users/Luiz/Documents/GitHub/MaWall`; monorepo em `restaurant-os/`. Todos os caminhos abaixo são relativos a `restaurant-os/` salvo quando começam por `.github/` (raiz do repo) ou são absolutos. Nada foi modificado no repositório; nenhum build, `pnpm install` ou serviço foi iniciado. Sujeira atual do working tree: só `?? docs/mockups/loja-app-v5/` (untracked).

Convenção: `arquivo:linha` cita a linha lida. Onde eu não li o código, digo "não verificado".

---

## 0. Estado da máquina agora (medido)

| Item | Valor medido | Fonte |
| --- | --- | --- |
| `node -v` (PATH) | **v24.16.0** (`C:/Program Files/nodejs/node`) | `which -a node` |
| `pnpm -v` | **11.26.0** (`C:/Users/Luiz/AppData/Local/pnpm/bin/pnpm`) | `which pnpm` |
| Node exigido | **22.23.3** exato — `package.json:6-8` (`engines.node`), `gate-local.mjs:1046-1051` (recusa com saída 2 se `process.version !== "v22.23.3"`), `ci.yml:162,187,346,858,940,1023` | leitura |
| Node 22.23.3 portátil | existe em `C:/Users/Luiz/.mawall-toolchain/node-v22.23.3-win-x64/node.exe` (verificado `-v` → v22.23.3); também há 22.23.1 e 22.23.2 na mesma pasta e `SHASUMS256.txt`. Com `PATH="/c/Users/Luiz/.mawall-toolchain/node-v22.23.3-win-x64:$PATH"`, `pnpm exec node --version` devolve `v22.23.3` (é exatamente o que `gate-local.mjs:1065-1076` exige). | probe |
| pnpm engine warning | Todo `pnpm --filter ...` imprime `[WARN] Unsupported engine: wanted {"node":"22.23.3"} (current: v24.16.0)` mas executa. O gate:local NÃO tolera isso. | medição |
| corepack | 0.35.0 | probe |
| git | 2.55.0.windows.5; `core.autocrlf` = **false** (não setado) | probe |
| Docker | Engine 29.5.2 UP. `docker compose ps` em `restaurant-os/`: `restaurant_os_postgres` (postgres:16-alpine, Up 3 days, `127.0.0.1:5432`), `restaurant_os_redis` (redis:7-alpine, Up 3 days, `127.0.0.1:6379`), `restaurant-os-kafka-1` (redpanda v26.1.12 por digest, Up 3 days healthy, `127.0.0.1:9092`) | `docker compose ps` |
| Portas ouvindo | `127.0.0.1:5432` e `127.0.0.1:6379` (PID 24188 = Docker). **Nada** em 3333 (API), 5173 (web dev), 5175 (web-prod), 5176 (menu dev), 4173/4174 (previews) → nenhum dev server rodando. | `netstat -ano` |
| Env vars no shell | `DATABASE_URL`, `TEST_DATABASE_URL`, `REDIS_URL`: **não definidas**. `services/api/.env` **não existe** (só `.env.example`). | probe |
| Prisma client | gerado em `node_modules/.pnpm/@prisma+client@7.10.0_prism_.../node_modules/.prisma/client` (typecheck da API passou, logo o client está atual o bastante) | probe |
| Ferramentas do gate | `shellcheck` presente (WinGet). `actionlint` **ausente** no PATH (o gate baixa a release pinada 1.7.12 com sha256 conferido — `check-workflow-lint.mjs:388-398`). Chrome em `C:/Program Files/Google/Chrome/Application/chrome.exe` e Edge em `C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe` (o gate acha sozinho — `docs/testing-and-ci.md:320-329`). | probe |
| Versões de dependências | Prisma/`@prisma/client` 7.10.0 (`services/api/package.json:94,119`), Jest 30.5.1 (`:147`), TypeScript 5.9.3 (todos), Vite 8.3.0 (`apps/menu/package.json:35`, `apps/web/package.json:62`), ESLint ^10.9.1, pnpm 11.26.0 (`package.json:5` `packageManager`) | leitura |

---

## 1. O que o CI roda (PR, merge queue, push em main)

Workflows REAIS: `C:/Users/Luiz/Documents/GitHub/MaWall/.github/workflows/{ci.yml,security.yml,go-promotion.yml,watchdog-release-tag.yml}`. O `restaurant-os/.github` aninhado é morto (memória). `go-promotion.yml` e `watchdog-release-tag.yml` são `workflow_dispatch` (go-promotion.yml:3-4; watchdog-release-tag.yml:84-86) — não rodam em PR.

Triggers de `ci.yml:33-40` e `security.yml:20,46`: `pull_request: [main]`, `merge_group: checks_requested`, `push: [main]`, `workflow_dispatch`; security.yml ainda tem `schedule` diário (ronda). Concorrência com `cancel-in-progress: true` (`ci.yml:48-50`). `CANDIDATE_SHA` = head do PR / merge_group / `github.sha` (`ci.yml:46`).

Checks obrigatórios (nomes fixos, afirmados pelo autoteste `gate-local.mjs:700-733`): **`Static checks and test suites`** (ci.yml:63) e **`Portable Semgrep SAST`** (security.yml:62). O job `full-quality` chama-se **`Full static, database and integration suite`** (ci.yml:271) e o autoteste exige que ele NÃO tenha `if:` de job (`gate-local.mjs:784-798`) — ou seja, roda em todo PR/merge/push. `docs/testing-and-ci.md:348-356` diz que a proteção de branch deve exigir `Static checks and test suites`. (Memória: proteção de branch está DESLIGADA por decisão do dono — não re-sugerir GitHub Pro; a Railway promove só com check suite verde.)

### 1.1 Job `quality` — "Static checks and test suites" (ci.yml:62-216, teto 40 min)

Roda com serviços `postgres:16-alpine` (user/pass/db `restaurant`/`restaurant`/`restaurant_os_test`) e `redis:7-alpine` (ci.yml:67-89); env `DATABASE_URL`, `TEST_DATABASE_URL` = `postgresql://restaurant:restaurant@127.0.0.1:5432/restaurant_os_test`, `REDIS_URL=redis://127.0.0.1:6379` (ci.yml:91-94). `working-directory: restaurant-os`.

Passos, em ordem:

1. Checkout `fetch-depth: 100` (ci.yml:100-104); materializa a base exata (`git fetch --depth=1 origin $BASE_SHA`) (ci.yml:106-121).
2. **Planner**: `node ./scripts/gate-local.mjs --self-test-plan` e `node ./scripts/gate-local.mjs --plan --event=… --base=… --head=…` (ci.yml:123-136). O planner classifica o diff real (`gate-local.mjs:133-163`): `.md`/`auditoria/`/`.gitattributes`/`.gitignore`/`LICENSE`/`README*` → `none`; `.github/workflows/**`, `restaurant-os/docs/**`, `deploy/railway/**`, `railway.json` → `contract`; **qualquer outro caminho (código, config, binário desconhecido) → `gate`**; documentos executáveis listados em `gateDocumentPaths` (`gate-local.mjs:71-84`) → `gate`. Diff ilegível/vazio → fail-closed `gate` com tudo ligado (`gate-local.mjs:165-179`).
3. Se `workflow_lint`: actionlint **1.7.12** pinado por sha256 `8aca8db9…` baixado e rodado sobre `../.github/workflows/*.yml` (ci.yml:138-156).
4. Se `contract_check` ou `program_truth`: Node 22.23.3 sem pnpm (ci.yml:158-162); `node ./scripts/check-deploy-contract.mjs` (ci.yml:164-166); `materialize-program-truth-baseline.mjs` + `check-program-truth.mjs` só quando `docs/program/**` ou o próprio script mudam (ci.yml:168-174; `gate-local.mjs:196-198`).
5. Se `ci_mode == 'gate'`: pnpm **11.26.0** (`pnpm/action-setup`, ci.yml:176-181); Node 22.23.3 com cache pnpm (ci.yml:183-189); `pnpm install --frozen-lockfile` (ci.yml:191-193); **`pnpm gate:local -- --required --fail-fast`** (ci.yml:195-197) — ver §2.1 para as 53 etapas.
6. Se `ci_mode == 'none'`: passo verde explícito "No product or workflow contract changed" (ci.yml:199-201). Memória: PR só-docs fecha em ~20 s.
7. Resumo no `$GITHUB_STEP_SUMMARY` (ci.yml:203-216).

**Duração**: docs-only ≈ 20 s (memória `ci-green-preconditions`). Código: o teto subiu de 25 → 40 min quando a integração entrou no `--required` em 24/09 (ci.yml:53-61); a integração sozinha mede ~4 min de relógio (82 suítes/642 testes, 211 s de Jest — ci.yml:248-252). Não há número medido do gate inteiro em runner GitHub escrito no arquivo; localmente `gate:local` sem banco tem 51 etapas incluindo build da API, build do web, build do menu e três gates de navegador do salão 3D — estimo 20-30 min em runner; **não verificado**.

### 1.2 Job `full-quality` — "Full static, database and integration suite" (ci.yml:270-832, teto 40 min, roda em TODO PR)

Serviços Postgres 16 + Redis 7 (ci.yml:275-297); env `CI=true`, `DATABASE_URL`/`TEST_DATABASE_URL` idem, `REDPANDA_IMAGE` por digest, monitores de IA desligados (ci.yml:299-309). Passos em ordem (comando exato):

| # | Passo (nome no YAML) | Comando | Linha |
| --- | --- | --- | --- |
| 1 | Checkout `fetch-depth: 100` | — | 316-329 |
| 2 | Install pnpm 11.26.0 / Node 22.23.3 cache pnpm | — | 331-348 |
| 3 | Install immutable dependencies | `pnpm install --frozen-lockfile` | 350-351 |
| 4 | Generate Prisma client | `pnpm --filter api db:generate` | 353-354 |
| 5 | Enforce specs compile | `pnpm check:spec-emit` | 362-363 |
| 6 | Credential-free fixture URLs | `pnpm check:fixture-credentials` | 365-366 |
| 7 | Program truth (**só workflow_dispatch**) | `materialize-program-truth-baseline.mjs` + `pnpm check:program-truth` | 394-398 |
| 8 | Tenant isolation contract | `pnpm check:tenant-isolation` | 400-401 |
| 9 | Tenant query scoping ratchet | `pnpm check:tenant-query-scoping` | 403-404 |
| 10 | MFA runtime | `pnpm check:mfa-runtime` | 406-407 |
| 11 | Sinapse offline evals | `pnpm --filter api eval:ai:offline` | 409-410 |
| 12 | Scientific language | `pnpm check:scientific-language` | 412-413 |
| 13 | Railway deploy contract | `pnpm check:deploy-contract` | 415-416 |
| 14 | Redpanda deploy proof | `pnpm test:redpanda:deploy` | 418-419 |
| 15 | Operations contract | `pnpm check:operations-contract` | 421-422 |
| 16 | Production observability contract | `pnpm check:production-observability` | 424-425 |
| 17 | Backup/restore contracts | `pnpm test:db-backup` | 427-428 |
| 18 | Synthetic monitor | `pnpm test:synthetic-monitor` | 430-431 |
| 19 | External watchdog | `pnpm test:external-watchdog` | 433-434 |
| 20 | Recovery coverage (toda coluna `*Cents` no drill) | `pnpm check:recovery-coverage` | 454-455 |
| 21 | Recovery contract (`scripts/tests/*.test.mjs`, inclui corpus de TODAS as migrations) | `pnpm check:recovery-contract` | 457-458 |
| 22 | Observability stack validate (docker compose + promtool + amtool…) | `pnpm observability:validate` | 460-461 |
| 23 | **Lint** (`NODE_OPTIONS=--max-old-space-size=6144`) | `pnpm lint:check` (= `turbo lint`) | 471-474 |
| 24 | **Typecheck** | `pnpm typecheck` (= `turbo typecheck`) | 476-477 |
| 25 | Frontend contract tests (web) | `node ./scripts/check-frontend-contracts.mjs --app=web` | 479-480 |
| 26 | **Public storefront (apps/menu) contract tests** | `node ./scripts/check-frontend-contracts.mjs --app=menu` | 490-491 |
| 27 | **Public storefront isolation** | `pnpm check:public-store-isolation` | 493-494 |
| 28 | SDK/contracts tests | `pnpm --filter @restaurant-os/contracts test` + `api-client` + `offline-sync` | 496-500 |
| 29 | Desktop (Electron simulado) | `pnpm --filter @restaurant-os/desktop --fail-if-no-match test` | 507-508 |
| 30 | **Build** | `pnpm build` (= `turbo build`) | 510-511 |
| 31 | Provision Firefox (reprova se não achar Gecko) | bash | 550-576 |
| 32 | Non-sharded frontend quality gates | `node ./scripts/check-web-quality.mjs --only=bundle,security,secrets,release-identity,a11y,design,tokens,i18n,platform-console,integration-budget,journey,firefox` | 581-584 |
| 33 | **Menu browser gate — perfil beta** (`CHROME_BIN=/usr/bin/google-chrome`) | `node ./scripts/check-menu-browser-quality.mjs --report=artifacts/menu-browser-quality/beta-<sha>.json` | 628-635 |
| 34 | **Menu browser gate — pagamento online + link público** (roda mesmo se o 33 reprovar) | `node ./scripts/check-menu-browser-quality.mjs --include-conditional-online-payment --include-conditional-public-link --report=artifacts/menu-browser-quality/online-payment-<sha>.json` | 640-649 |
| 35 | Upload dos relatórios (`always()`, 7 dias) | actions/upload-artifact | 651-658 |
| 36 | Published SHA probe (**só dispatch**, informativo) | `pnpm check:published-sha` | 703-709 |
| 37 | Onda 2C bootstrap + **migrations reais** + catálogo estrito | `pnpm --filter api db:preflight:onda2c:pre`; `db:migrate:deploy`; `db:preflight:onda2c:strict`; `db:preflight:onda3:strict` | 711-716 |
| 38 | Financial fingerprint SQL em Postgres (`RECOVERY_PG_TEST=1`) | `pnpm check:recovery-drill:pg` | 728-733 |
| 39 | Start Redpanda pinado (docker run) | bash | 735-774 |
| 40 | Outbox via Kafka | `pnpm test:outbox-kafka:process` | 776-781 |
| 41 | Stop Redpanda (`always()`) | — | 783-788 |
| 42 | API + worker via Redis | `pnpm --filter api test:background-jobs:process` | 801-805 |
| 43 | DLQ terminal resolution | `pnpm --filter api test:background-jobs:resolution` | 807-810 |
| 44 | Quote-quota através de instâncias | `pnpm --filter api test:quote-quota:redis` | 817-820 |
| 45 | **Unit tests** | `pnpm test:unit` (= `pnpm --filter api test:unit` = `jest --config ./test/jest-unit.json --runInBand`) | 822-823 |
| 46 | **Integration** (schema descartável) | `pnpm test:integration` | 825-826 |
| 47 | **E2E** | `pnpm test:e2e` | 828-829 |
| 48 | Kafka inbox integration | `pnpm --filter api test:kafka-inbox:integration` | 831-832 |

Durações medidas citadas no próprio YAML: integração ~4 min de relógio (ci.yml:248-252); menu browser beta **355 s** e pagamento online **327 s** (~11,5 min somados, pior caso medido em 02/09) (ci.yml:619-627); Firefox smoke 29,3 s (ci.yml:539-543); `api#lint` estourou 2 GB de heap → 6144 MB (ci.yml:463-470). Custo total do job "DESCONHECIDO até a primeira execução verde" segundo o próprio arquivo (ci.yml:241-246) — teto 40 min.

### 1.3 Jobs sob demanda (dispatch ou PR com marcador `<!-- mawall-full-ci -->` no corpo)

`browser-quality-build` (ci.yml:834-915, `needs: full-quality`, constrói `apps/web` com `APP_GIT_SHA` + `RELEASE_CANDIDATE=true`, publica dist e bundle do Chrome), `browser-quality-shard` (ci.yml:917-1003, matriz `theme: [light, dark] × shard: [1..4]`, 25 min cada, `check-web-browser-quality.mjs --theme= --shard=N/4 --evidence-dir=… --run-id=… --progress`), `browser-quality-aggregate` (ci.yml:1005-1071, `aggregate-web-browser-quality-evidence.mjs`, 370 casos). **Isto é o gate de navegador do ADMIN (`apps/web`) — não roda automaticamente em PR.** Para mudança de layout no admin (a aba de Configurações redesenhada) o marcador no corpo do PR é a forma de obter evidência same-SHA.

### 1.4 `security.yml` — "Portable Semgrep SAST" (security.yml:61-366, 20 min)

Mesmo planner (security.yml:74-88). Passos condicionais:
- `semgrep == 'true'` (qualquer `.js/.ts/.tsx/.mjs/.cjs…` mudou — `gate-local.mjs:66-69`): Semgrep OSS **1.162.0** por digest OCI, sem rede, somente as regras locais `.github/security/semgrep.yml`; antes de varrer o produto, a fixture positiva TEM que acionar todas as regras e a negativa passar limpa (security.yml:90-~280). Regras (ids em `.github/security/semgrep.yml:2,16,33,47,66,83`): `mawall.javascript.no-dynamic-code-evaluation` (eval/new Function), `mawall.web.no-untrusted-html-sinks` (innerHTML/document.write), `mawall.react.no-dangerously-set-inner-html`, `mawall.node.no-disabled-tls-verification`, `mawall.node.no-child-process-shell`, `mawall.node.no-child-process-exec`. **Implicação direta para o redesenho: nenhum `dangerouslySetInnerHTML` no storefront nem no admin; JSON-LD/HTML no `<head>` da loja já é feito pelo servidor (`serve.mjs`) e não pelo React.**
- `dependencies == 'true'` (lockfile/`package.json`/`patches/`): `dependency-review-action` (PR público ou `GH_CODE_SECURITY_ENABLED=true`) ou fallback `pnpm install --frozen-lockfile --ignore-scripts && pnpm audit --audit-level=moderate` (security.yml:284-312).
- `secret_scan == 'true'` (sempre em PR/push/merge_group): TruffleHog **3.95.2** sobre `--since-commit $BASE_SHA --branch $HEAD_SHA --results=verified,unknown --fail` (security.yml:314-355). Atenção: URL de banco com senha em fixture reprova aqui (o gate local tem ratchet exato de 7 achados legados — `gate-local.mjs:87-98,1152-1163`).
- Só dispatch/schedule/marcador: `codeql` (:369), `semgrep-registry` (:440), `dependency-audit` (:538), `secret-scan` (:578), `sbom` (:609); `dast-baseline` (ZAP passivo contra produção) só dispatch (:659-661).

### 1.5 Push em `main`

Idêntico ao PR (mesmos triggers; o planner usa `github.event.before` como base — ci.yml:110,128). Não há job extra em push. Deploy: Railway auto-deploya de `main` com `checkSuites: true` (comentário em `services/api/scripts/lint-budget.mjs` cabeçalho; memória `railway-deploy-gates`).

---

## 2. Receita local para provar uma mudança antes do PR

### 2.1 `pnpm gate:local` — as etapas exatas (`scripts/gate-local.mjs:1107-1462`)

Pré-condições (o script recusa com saída 2, sem rodar nada): Node **v22.23.3** exato (`:1046-1051`), `pnpm --version` = **11.26.0** (`:1053-1064`), `pnpm exec node --version` = v22.23.3 (`:1065-1076`). Timeout por etapa `GATE_LOCAL_STEP_TIMEOUT_MS` (default 15 min, `:1082-1084`); timeout/sinal = **INDETERMINADO**, não reprovação (`:1529-1541`). Flags: `--required` (modo do CI: gate + integração + conta nova), `--com-banco` (mesmas duas etapas de banco), `--fail-fast` (`:1079-1081`). `--required`/`--com-banco` exigem `TEST_DATABASE_URL` e `REDIS_URL` ANTES da primeira etapa (`:1464-1489`).

Ordem das etapas (nome → comando; `cwd` = `restaurant-os/`):

1. autoteste do roteador → `node ./scripts/gate-local.mjs --self-test-plan` (:1108-1112)
2. build dos pacotes compartilhados → `pnpm run build:packages` (= `pnpm -r --filter "./packages/*" run build`) (:1121-1124)
3. contrato de deploy → `node ./scripts/check-deploy-contract.mjs` (:1125-1129)
4. capacidade de release declarada → `node ./scripts/check-release-capability-inventory.mjs` (:1143-1146)
5. specs compilam → `node ./scripts/check-spec-emit.mjs` (:1147-1151)
6. credenciais de fixture (ratchet exato de 7 hashes) → `pnpm check:fixture-credentials` com `knownFailure` (:1152-1163)
7. isolamento estrutural de tenant → `node ./scripts/check-tenant-isolation.mjs` (:1164-1168)
8. escopo de tenant → `node ./scripts/check-tenant-query-scoping.mjs` (:1169-1173)
9. specs de integração registrados → `node ./scripts/check-integration-specs-registered.mjs` (:1174-1178)
10. catálogo de ajuda → `node ./scripts/check-help-catalog.mjs` (:1179-1183)
11. lint de workflows (actionlint + shellcheck) → `node ./scripts/check-workflow-lint.mjs` (:1184-1188)
12. blocker registry → `node ./scripts/check-wall-blocker-registry.mjs` (:1189-1193)
13. goldens de IA → `node ./services/api/scripts/check-provider-goldens.mjs` (:1194-1198)
14. MFA → `pnpm check:mfa-runtime` (:1199-1203)
15. linguagem científica → `pnpm check:scientific-language` (:1204-1208)
16. eval IA offline → `pnpm --filter api --fail-if-no-match eval:ai:offline` (:1209-1213)
17. contrato operacional → `pnpm check:operations-contract` (:1214-1218)
18. observabilidade de produção → `pnpm check:production-observability` (:1219-1223)
19. backup/restore → `pnpm test:db-backup` (:1224-1228)
20. monitor sintético → `pnpm test:synthetic-monitor` (:1229-1233)
21. watchdog externo → `pnpm test:external-watchdog` (:1234-1238)
22. contratos de recovery/release → `node --test scripts/tests/*.test.mjs` (:1239-1243) — inclui `migration-corpus.test.mjs` (toda migration classificada), `menu-browser-quality-baseline.test.mjs`, `token-adoption-eol.test.mjs`, etc.
23. cobertura financeira do recovery (ratchet: 1 coluna `BranchSettings.publicOrderCardMinInstallmentCents` fora do drill) → `pnpm check:recovery-coverage` (:1244-1255)
24-28. `pnpm --filter @restaurant-os/{contracts,api-client,help-catalog,money-core,offline-sync} --fail-if-no-match test` (:1256-1280)
29. desktop → `pnpm --filter @restaurant-os/desktop --fail-if-no-match test` (:1288-1291)
30. Prisma client → `pnpm --filter api --fail-if-no-match db:generate` com `DATABASE_URL` = env ou `postgresql://localhost:5432/mawall_gate` (só sintático) (:1292-1303)
31. build da API (typecheck do back) → `pnpm --filter api --fail-if-no-match build` (:1304-1308)
32. unitários da API → `node ./node_modules/jest/bin/jest.js --config ./test/jest-unit.json --runInBand` com `cwd: ./services/api` (:1309-1319)
33. orçamento de lint da API → `pnpm --filter api --fail-if-no-match lint` (:1330-1334)
34. typecheck do front → `pnpm --filter web --fail-if-no-match typecheck` (:1335-1339)
35. orçamento de lint do front → `pnpm --filter web --fail-if-no-match lint` (:1340-1344)
36. build do front → `node ./scripts/check-frontend-contracts.mjs --app=web --build-only` (:1345-1349)
37. contratos do front → `--app=web --test-only` (:1350-1354)
38-40. salão 3D: `check-salon-studio-bundle.mjs`, `check-salon-studio-runtime.mjs`, `check-salon-studio-console.mjs` (WebGL real; precisa Chrome/Edge — `CHROME_BIN` opcional no Windows) (:1365-1379)
41. adoção de i18n → `node ./scripts/check-i18n-adoption.mjs` (:1380-1384)
42. adoção de tokens → `node ./scripts/check-token-adoption.mjs` (:1385-1389)
43. contrato de design → `node ./scripts/check-web-design-contract.mjs` (:1390-1394)
44. contrato de acessibilidade → `node ./scripts/check-web-accessibility-contract.mjs` (:1395-1399)
45. segurança do front → `node ./scripts/check-web-security-baseline.mjs` (:1400-1404)
46. **build da vitrine pública** → `node ./scripts/check-frontend-contracts.mjs --app=menu --build-only` (:1405-1409)
47. **contratos da vitrine pública** → `--app=menu --test-only` (:1410-1414)
48. **isolamento da vitrine pública** → `node ./scripts/check-public-store-isolation.mjs` (:1415-1419)
49. console de plataforma → `node ./scripts/check-platform-console-quality.mjs` (:1420-1424)
50. orçamento do bundle do painel → `node ./scripts/check-web-bundle-budget.mjs` (:1425-1429)
51. exposição de segredo no front (lê `apps/menu/dist` E `apps/web/dist`, fail-closed se faltar um) → `node ./scripts/check-frontend-secret-exposure.mjs` (:1430-1437); a ordem 46 < 51 é afirmada por `assertFreshFrontendBundleStages` (:371-412, :1440)
52. (`--required`/`--com-banco`) integração → `pnpm --filter api --fail-if-no-match test:integration`, exige `TEST_DATABASE_URL` (:1450-1455)
53. (`--required`/`--com-banco`) conta nova → `pnpm test:fresh-account:gate`, exige `TEST_DATABASE_URL` + `REDIS_URL` (:1456-1461)

O gate NÃO roda: E2E, Kafka/Redpanda, provas de processo Redis, browser matrix do admin, **nem o gate de navegador do menu** (`gate-local.mjs:20-29,1576-1581`). Ele imprime "Layout exige a matriz de navegador no container Linux" no fim (:1576-1578).

### 2.2 Receita completa (PowerShell; ver §4 sobre Git Bash)

```powershell
# 0) Toolchain exata na frente do PATH (o gate recusa Node 24)
$env:Path = "C:\Users\Luiz\.mawall-toolchain\node-v22.23.3-win-x64;" + $env:Path
node -v      # v22.23.3
pnpm -v      # 11.26.0
Set-Location C:\Users\Luiz\Documents\GitHub\MaWall\restaurant-os

# 1) Infra (já está UP hoje; não derruba volumes)
pnpm infra:status          # docker compose ps
pnpm infra:up              # docker compose up -d postgres redis

# 2) Variáveis para as etapas de banco (docs/testing-and-ci.md:219-227)
$env:TEST_DATABASE_URL = "postgresql://restaurant:restaurant@127.0.0.1:5432/restaurant_os"
$env:REDIS_URL         = "redis://127.0.0.1:6379"
$env:CHROME_BIN        = "C:\Program Files\Google\Chrome\Application\chrome.exe"   # opcional (etapa 40 acha sozinho)

# 3) Rápido, enquanto itera (sem banco):
pnpm gate:local

# 4) Modo do CI antes de abrir o PR (gate + integração + conta nova):
pnpm gate:local -- --required --fail-fast
```

Comandos pontuais (todos `cwd = restaurant-os/`):

| Alvo | Comando | Fonte |
| --- | --- | --- |
| API unit — tudo | `pnpm --filter api test` (= `jest --config ./test/jest-unit.json --runInBand`) | `services/api/package.json` scripts `test`/`test:unit` |
| API unit — **uma pasta** | `pnpm --filter api exec jest --config ./test/jest-unit.json --runInBand src/public-store` (o `rootDir` do config é `../src`, `testRegex .*\.spec\.ts$`, ignora `*.integration.spec.ts` e 6 projections — `services/api/test/jest-unit.json`) ou `pnpm --filter api exec jest --config ./test/jest-unit.json --runInBand --testPathPatterns branch-settings` | leitura do config; **a forma exata com Jest 30 (`--testPathPatterns` plural) não foi executada aqui** |
| API integração — tudo | `pnpm --filter api test:integration` (= `pretest:db-suite` registra specs → `node ./test/run-db-suite.mjs ./test/jest-integration.json`; cria schema `mawall_test_<uuid>`, aplica todas as migrations, roda, `DROP SCHEMA CASCADE`) | `services/api/package.json`; `docs/testing-and-ci.md:49-56` |
| API integração — um spec | `pnpm --filter api test:integration -- <args do jest>` — `run-db-suite.mjs` aceita `jestArguments` após o config (`services/api/test/run-db-suite.mjs:57-61`); **o formato exato do passthrough não foi testado**. Regra dura: um spec novo `*.integration.spec.ts` TEM que entrar em `services/api/test/jest-integration.json` `testMatch` (lista manual) senão `check-integration-specs-registered.mjs` reprova (etapa 9) e o `pretest:db-suite` também. Testes com banco NUNCA usam `DATABASE_URL` (`docs/testing-and-ci.md:3-11`). | |
| API typecheck | `pnpm --filter api typecheck` (= `tsc --noEmit -p tsconfig.build.json`; specs, `src/journey`, `src/testing` ficam FORA — `services/api/tsconfig.build.json`) | medido, §5 |
| API lint (orçamento) | `pnpm --filter api lint` (= `node --max-old-space-size=4096 ./scripts/lint-budget.mjs`) | `services/api/package.json` |
| Menu typecheck / test | `pnpm --filter @restaurant-os/menu typecheck` (`tsc --noEmit`, `src` só, testes excluídos — `apps/menu/tsconfig.json`); `pnpm --filter @restaurant-os/menu test` (= `node --test ./src/*.test.ts ./src/state/*.test.ts ./src/courier/*.test.ts ./*.test.mjs`) | medido, §5 |
| Menu — um arquivo | `cd apps/menu; node --test src/state/cart.test.ts` (imports com extensão `.ts` explícita são obrigatórios — `apps/menu/tsconfig.json` comentário `allowImportingTsExtensions`) | leitura |
| Menu — testes que leem o `dist/` | `performance-budget.test.mjs`, `head-hints.test.mjs`, `storefront-meta.test.mjs`, `serve-assets.test.mjs`, `courier-bundle.test.mjs` etc. leem `apps/menu/dist`; o gate roda com `MENU_ARTIFACT_REQUIRED=1` (`check-frontend-contracts.mjs:47-49`) — rode `node ./scripts/check-frontend-contracts.mjs --app=menu` para build hermético + testes | leitura |
| Web typecheck / lint / test | `pnpm --filter @restaurant-os/web typecheck` (`tsc --noEmit`); `lint` (`node ./scripts/lint-budget.mjs`); `test` (`node --test ./src/lib/*.test.mjs`, ~430 arquivos) | `apps/web/package.json` |
| Web — um contrato | `cd apps/web; node --test src/lib/settings-center-contract.test.mjs` | leitura |
| Gates de front do admin (sem navegador) | `pnpm check:web:quality` ou subconjunto `node ./scripts/check-web-quality.mjs --only=bundle,security,secrets,a11y,design,tokens,i18n` (`check-web-quality.mjs:223-228`) | leitura |
| Gate de navegador do MENU (local) | `pnpm check:menu:browser` (perfil beta) / `node ./scripts/check-menu-browser-quality.mjs --include-conditional-online-payment --include-conditional-public-link` — **rodar por PowerShell, sem screenshot** (`check-menu-browser-quality.mjs:93-108`) | leitura |
| Gate de navegador do WEB (local, informativo no Windows) | `pnpm check:web:browser` / `pnpm check:web:browser:dark` — baseline é do Linux; no Windows FALHA por geometria de fonte, por desenho (`record-browser-baseline.mjs:5-13`) | leitura |
| Tudo estático como o CI (sem gate:local) | `pnpm ci:static` (`check:tenant-isolation && check:tenant-query-scoping && check:mfa-runtime && check:scientific-language && check:deploy-contract && check:operations-contract && check:recovery-coverage && check:recovery-contract && lint:check && typecheck && build && test:unit`) | `package.json` scripts |

### 2.3 Como rebasear catracas legitimamente

| Catraca | Baseline | Comando de aperto (só melhora) | Regressão intencional |
| --- | --- | --- | --- |
| Escopo de tenant (queries Prisma sem `tenantId`) | `scripts/baselines/tenant-query-scoping.json` (70 arquivos, **346** violações herdadas; `files: {path: count}`) | `pnpm check:tenant-query-scoping:update` (`--update-baseline`) | `--update-baseline --allow-regression` (`check-tenant-query-scoping.mjs:181-190`). **Arquivo NOVO com query sem tenantId reprova sempre** (`:157-160`). |
| i18n do admin (acentos em TSX fora de `src/i18n/`, `jsxText`, `propText`) | `scripts/baselines/i18n-adoption.json` (`total: 1411`, por arquivo; `jsxText.total 17`) | `pnpm check:web:i18n:update` | `pnpm check:web:i18n:rebaseline` (= `--update-baseline --allow-regression`) |
| Tokens V2 (`legacyVarRefs`, `tsxHexLiterals` por área; substrato legado em bytes LF-normalizados ±1 KiB) | `scripts/baselines/token-adoption.json` | `pnpm check:web:tokens:update` | `--allow-regression` (`check-token-adoption.mjs:294-300`). **Área nova nasce com zero legado** (regra 2). |
| Menu browser (passos/campos/abandono por percurso × viewport + `pub03Performance`) | `scripts/baselines/menu-browser-quality.json` (`version 2`; `entries` = 24 chaves `desktop:*`/`mobile:*` para 13 percursos: `pickup-simple, delivery-simple, modifier-item, cart-eight-items, fix-quantity-from-checkout, pix-online, card-online, coupon-applied, coupon-refused, voucher-on-delivery, courier-portal, courier-portal-dark, delivery-pin-adjust`; `pub03Performance` = 14 cenários) | `pnpm check:menu:browser:update` (`updateCommand` no próprio JSON). Regravação preserva percursos condicionais não pedidos (`mergeBaselineEntries`, `check-menu-browser-quality.mjs:6236-6260`); para regravar os condicionais passe `--include-conditional-*` junto. Sem `--allow-regression` — a catraca "reprova o que piora, avisa o que melhora" (cabeçalho :36-45). | Não há flag de regressão lida por mim; **um redesenho que muda passos/campos exige regravar a baseline no MESMO PR** e o CI compara em runner Linux — o número medido aqui pode divergir. |
| Web browser (admin, 370 casos, 2 temas) | `scripts/baselines/web-browser-quality.json` + `.dark.json` (3,4 MB cada) | **`pnpm check:web:browser:rebaseline`** = `node scripts/record-browser-baseline.mjs` — constrói imagem `mawall-gate:latest` de `scripts/Dockerfile.browser-gate` (`node:22.23.3-bookworm-slim@sha256:…` + Chrome), monta o repo em `/repo` e grava DENTRO do container; flags `--sem-build`, `--sem-verify`. Exige Docker Desktop e PowerShell (`record-browser-baseline.mjs:14-33,71-73`). | `pnpm check:web:browser:update` (Windows) gera baseline que o CI rejeita — não usar. |
| Lint budget do web | `apps/web/scripts/lint-budget.mjs:8-10` `warningBudgets = { 'react-hooks/exhaustive-deps': 39 }` (o doc `docs/frontend-lint-budget.md:24-25` ainda cita `react-refresh/only-export-components: 7`, mas no script essa regra é `error` (`:19-24`) → **doc desatualizado**) | editar o número para baixo no mesmo PR | Nunca subir (doc :27-30) |
| Lint budget da API | `services/api/scripts/lint-budget.mjs:115-165` `ruleBudgets`: `no-unsafe-argument 112`, `no-unsafe-member-access 240`, `require-await 294`, `no-unsafe-assignment 161`, `no-unsafe-call 29`, `no-unsafe-return 38`, `no-base-to-string 21`, `unbound-method 0`, `no-unused-vars 1`, `no-floating-promises 0`, `only-throw-error 0`, `no-control-regex 1`. `tetosDeliberados` (`:106-113`) = `unbound-method, no-unused-vars, no-floating-promises, only-throw-error, no-unsafe-call, no-control-regex` — **nunca sobem, nem com flag**. | `node scripts/lint-budget.mjs --update-baseline` (só aperta) | `--update-baseline --permitir-subida --motivo "≥20 chars"` carimba data+motivo no arquivo (`:51-68`); recusado para tetos deliberados. |
| Fixture credentials | 7 hashes em `gate-local.mjs:90-98` | — | Qualquer 8ª URL com senha em arquivo versionado reprova o gate e o TruffleHog. |
| Bundle do menu | `apps/menu/performance-budget.test.mjs:63-68` `LIMITS = { entryJs: 112 KiB, totalJs: 152 KiB, css: 72 KiB, fonts: 120 KiB }` (brotli q11; entrada = chunk `index-*`) | — | Só por decisão do dono por escrito (histórico em :43-62). |
| Bundle do web | `docs/frontend-quality-gates.md:14-24`: entrada JS 165 KiB, CSS global 100 KiB, maior rota lazy 70 KiB, chunk Three.js 195 KiB, entrada+CSS+dashboard 300 KiB (gzip; `check-web-bundle-budget.mjs` mede o fecho de imports estáticos do `index-*.js` desde o Vite 8 — `:139-151`) | — | "Aumentar exige justificativa de arquitetura" |

---

## 3. Prisma: receita de migration e convenções

- Prisma **7.10.0**; config em `services/api/prisma.config.ts` (`schema: 'prisma/schema.prisma'`, `migrations.path: 'prisma/migrations'`, `seed: 'tsx prisma/seed.ts'`, `datasource.url: env('DATABASE_URL')`, `shadowDatabaseUrl` opcional). `migration_lock.toml` = `provider = "postgresql"`.
- **278** pastas de migration. Nome = `YYYYMMDDHHMMSS_snake_case_em_portugues` (regex do corpus `^\d{14}_` — `scripts/tests/migration-corpus.test.mjs:36`). Últimas 8: `20260928140000_ocorrencias_da_entrega`, `20260928140000_revisao_do_plano_no_portal`, `20260928140000_sinapse_chegada_qualidade`, `20260928150000_sinapse_chegada_roteirizador`, `20260928160000_sinapse_chegada_plano_aplicado`, `20260928170000_sinapse_chegada_resultado`, `20260929010000_provider_command_journal_sequence`, `20260929020000_payment_settlement_reconciliation`. Repare que **três pastas compartilham o timestamp `20260928140000`** e o Prisma ordena lexicograficamente pelo nome inteiro — o timestamp é "hora redonda" escolhida à mão, não `prisma migrate dev`.
- **Como as migrations são criadas**: não há um único uso de `prisma migrate dev` em `package.json`, scripts ou docs (grep em `docs/*.md`, `docs/runbooks`, `scripts/*.mjs`, `services/api/package.json` — só `migrate resolve` em `docs/background-jobs-operacao.md:1157` e `docs/onda3-schema-rollout.md:101`). O SQL é **escrito à mão** na pasta, com o `schema.prisma` editado em paralelo (ver `20260929020000_payment_settlement_reconciliation/migration.sql` vs `schema.prisma:4629-4659`). Scripts disponíveis: `db:generate` = `prisma generate`; `db:migrate:deploy` = `prisma migrate deploy`; raiz `pnpm db:prepare` = generate + deploy. `prisma generate` **precisa de `DATABASE_URL` definido** mesmo sem conectar (Prisma 7 lê a config) — o gate injeta `postgresql://localhost:5432/mawall_gate` (`gate-local.mjs:1296-1302`).
- **Padrão do SQL** (o mais recente, `20260929020000_…/migration.sql`): `BEGIN; SET LOCAL lock_timeout = '5s'; SET LOCAL statement_timeout = '60s';` … `COMMIT;`; comentário de cabeçalho explicando o desenho, "sem enum e sem trigger de propósito" (para o planejador de rollback classificar tudo como reversível); toda tabela tenant-scoped tem `"tenantId" TEXT NOT NULL, "branchId" TEXT NOT NULL`; **FK composta** `FOREIGN KEY ("tenantId","branchId") REFERENCES "Branch"("tenantId","id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;` seguida de `ALTER TABLE … VALIDATE CONSTRAINT …;`; **`@@unique([tenantId, branchId, id])`** (índice `..._tenantId_branchId_id_key`) para permitir FKs compostas de filhos; FKs filho→pai também compostas `("tenantId","branchId","importId") REFERENCES … ("tenantId","branchId","id")`; **CHECKs nomeadas `<Tabela>_<assunto>_check`** com vocabulário fechado (`"matchStatus" IN (...)`), regex (`~ '^[0-9a-f]{64}$'`), faixas (`BETWEEN 1 AND 50`) e a regra escrita nas migrations de 28/09: "**NULL NÃO PASSA nas CHECKs**" — toda comparação com coluna anulável leva `IS NULL OR` explícito (`20260928120000_declaracao_da_porta/migration.sql:70-88`, `20260928160000_…plano_aplicado:20-29`). Em tabela quente, CHECK entra `NOT VALID` + `VALIDATE` separado (`20260928130000_sinapse_chegada_capacidade:23-29`); em tabela nova pode ir inline no `CREATE TABLE`. Índices operacionais sempre prefixados por `("tenantId","branchId", …)`.
- **Gates que uma migration precisa passar**: (a) `check-tenant-isolation.mjs` — lê `schema.prisma`, `tenant-isolation.contract.json` (`version 14`; `scopeClasses: global | tenant | branchRequired | branchOptional`; `criticalRelations`; `requiredValidatedConstraints`) e a pasta de migrations; **todo modelo novo tem que ser classificado no contrato** (`checkScopeInventory`, `:496`) e constraints críticas têm que ter `VALIDATE CONSTRAINT` em migration (`checkMigrationValidationContract`, `:501`); (b) `check-tenant-query-scoping.mjs` — modelos das classes `tenant`, `branchRequired`, `branchOptional` (`:33`) exigem `tenantId` no texto dos args de `findMany/findFirst/…/count/aggregate/groupBy` sobre receptores `/(prisma|tx|client|database|db)/i` (`:36-58`); arquivo novo com violação reprova; (c) `check-public-store-isolation.mjs` — em `services/api/src/public-store/**` é **zero** dívida: `tenantId` E `branchId` dentro de `where`/`data`, **nenhum `include:`/`select:` de relação**, varredura global só na `GLOBAL_SWEEP_ALLOWLIST` (`:96-113`, hoje só `public-order-expiry.service.ts`); (d) `scripts/tests/migration-corpus.test.mjs` — todo comando SQL de toda migration tem que cair numa regra conhecida do planejador `scripts/lib/migration-rollback.mjs` (vereditos `REVERSIVEL`, `REVERSIVEL_COM_PERDA`, `IRREVERSIVEL`, `SEM_EFEITO`); `ALTER TABLE` multi-ação é quebrado por ação (`:33-52`); `ALTER TYPE … ADD VALUE`, `DROP COLUMN`, `DELETE` são irreversíveis — evite enum novo, prefira `TEXT` + CHECK como a migration de 29/09 fez; (e) `check-recovery-coverage` — toda coluna `*Cents` nova tem que entrar no fingerprint financeiro do restore (`ci.yml:441-446`); hoje a única fora é `BranchSettings.publicOrderCardMinInstallmentCents` (ratchet em `gate-local.mjs:1248-1254`) — **uma coluna `*Cents` nova em `BranchSettings` para a loja quebra o gate a menos que entre no drill**; (f) `schema-identity.mjs` calcula fingerprint LF-normalizado das migrations + `schema.prisma` (`:1-40`), e `.gitattributes` da raiz pina `restaurant-os/services/api/prisma/migrations/**/migration.sql text eol=lf`.
- **Rollout**: migrations são aditivas; rollback operacional = voltar binário/flags mantendo o schema; nunca remover coluna/enum/tabela/constraint no rollback (`docs/onda3-schema-rollout.md:110-116`); não editar migration já aplicada; `prisma migrate resolve` só depois de verificar o catálogo (`:97-103`). O CI aplica todas as migrations num Postgres limpo (`ci.yml:711-716`) e toda suíte de integração reaplica as 278 num schema descartável.
- **Seeds**: `services/api/prisma/seed.ts` (tenant `demo`/filial `matriz`, `admin@demo.com`; **dry-run por padrão, exige `--execute`**; gate de host local — `:19-47`); `seed-delivery.ts`, `seed-floor-demo.ts` (`--reset`), `seed-documents-permissions.ts`; scripts `seed:demo`, `seed:delivery`, `seed:floor-demo`, `seed:floor-reset`. Bootstrap local: `pnpm dev` → `scripts/dev-entry.mjs` → `dev:workspace` = `dev:bootstrap && turbo dev`; `dev-bootstrap.mjs` valida `DATABASE_URL` local (`localhost:5432/restaurant_os`, user `restaurant`), gera `MFA_ENCRYPTION_KEY` e `SECRETS_MASTER_KEY` no `services/api/.env` se ausentes (`:32-44`), sobe postgres+redis, gera client, aplica migrations (`docs/desenvolvimento-local.md:3-25`); `pnpm dev:bootstrap:seed-empty` só semeia se a tabela `Tenant` estiver vazia (`:49-53`). **Hoje `services/api/.env` não existe** — `pnpm dev` vai falhar na validação até criá-lo a partir de `.env.example`.

---

## 4. Gotchas de Windows documentados

1. **Node pinado 22.23.3 vs instalado 24.16.0.** `gate:local` recusa (saída 2) antes de qualquer etapa (`gate-local.mjs:1046-1076`); `pnpm --filter` roda com WARN. Use o portátil `C:\Users\Luiz\.mawall-toolchain\node-v22.23.3-win-x64` na frente do PATH (verificado). `check-deploy-contract.mjs` reprova divergência entre `engines`, workflows e imagens Docker (`ci.yml:340-346`); `scripts/Dockerfile.browser-gate` pina `node:22.23.3-bookworm-slim@sha256:…`.
2. **CRLF.** `.gitattributes` da raiz: `* text=auto`, `*.ps1/*.bat/*.cmd eol=crlf`, e pinos `eol=lf` para `migrations/**/migration.sql`, evidências JSON de release, `restaurant-os/apps/menu/vite.config.ts` e `restaurant-os/scripts/lib/hermetic-vite-build.mjs` (o teste `card-tokenization.test.ts` compara a CSP byte a byte com esses dois — comentário no `.gitattributes`). `core.autocrlf` aqui é `false`, bom. Gates que normalizam LF: `check-token-adoption.mjs` (`substrateBytesUnit: lf-normalized`, `:85-96`), `schema-identity.mjs`, `check-program-truth.mjs:255`. Memória `crlf-quebra-catraca-de-bytes`: `stash`/`checkout`/`worktree` no Windows converte e reprova gates de bytes sem linha nova.
3. **PowerShell, nunca Git Bash, para gates de navegador e catracas de bytes**: `docs/plano-loja-publica-confiavel.md:56-58,1220-1222`; `check-menu-browser-quality.mjs:93-100`; `record-browser-baseline.mjs:14-24` (o `bash` do PATH é o do WSL; `docker` não existe lá). Memória `browser-gate-determinism`: Git Bash dava reprovação por sorteio. Nesta sessão os comandos de medição rodaram via Bash tool (Git Bash) — funcionaram para typecheck/test puros; **não** rode `check-*browser*` nem `rebaseline` por Git Bash.
4. **Sem screenshot no gate do menu** — captura de preview trava nesta máquina; toda evidência é DOM/CSS via CDP (`check-menu-browser-quality.mjs:101-108`; memória `preview-screenshot-socket`).
5. **Baseline do browser do web só vale gravada no container Linux** (`record-browser-baseline.mjs:5-13`); no Windows `pnpm check:web:browser` FALHA por geometria de fonte, por desenho.
6. **`pnpm.cmd` exige `shell: true` no Windows** (CVE-2024-27980); `node` recebe argv cru — padrão em `gate-local.mjs:47-50,1511-1513`, `record-browser-baseline.mjs:57-66`, `check-frontend-contracts.mjs:33`.
7. **Junctions**: usadas pelos drills (`drill-migration-convergence-local.mjs:185,233,304`, `drill-artifact-rollback-local.mjs:387,396`, `build-recovery-artifact.mjs:62`) para reaproveitar `node_modules` pinado. Memória `rodar-gates-em-worktree`: worktree sem `node_modules` — junction resolve, mas `pnpm` lá dentro APAGA o install real; memória `pnpm-workspace-repair-windows` tem a receita de reparo.
8. **Caminho com espaço/percent-encoding**: gates decodificam `URL#pathname` (`check-spec-emit.mjs:27-32`, `check-tenant-query-scoping.mjs:21-23`, `check-i18n-adoption.mjs:625-628`).
9. **`pnpm --filter <pacote>` com `verify-deps-before-run`**: cada `pnpm --filter ... <script>` imprimiu "Lockfile is up to date… Already up to date / Done in 2.1s" — pnpm 11 confere deps antes de rodar (não modificou nada; `.npmrc` não existe na raiz nem em `restaurant-os/`, então é default do pnpm 11 — **não verificado** de onde vem a config).
10. **`--fail-if-no-match` obrigatório** em toda etapa com `--filter` (pnpm 11 sai 0 quando nada casa — `gate-local.mjs:1101-1105`); a etapa do desktop é presa por `scripts/tests/gate-local-desktop-stage.test.mjs`.
11. **actionlint** não está no PATH; a etapa 11 baixa `windows_amd64` com sha256 pinado em `scripts/lib/actionlint-asset.mjs` e extrai via `strict-zip.mjs` (`docs/testing-and-ci.md:284-334`); `shellcheck` existe (WinGet). `ACTIONLINT_BIN` inválido reprova sem fallback.
12. **Docker Desktop cai sob carga** e só volta com elevação (memória `roteiro-conclusao-26-09`); 9 agentes paralelos matam o app (memória `workflow-derruba-o-app`) — lotes de 3.
13. **Flutuação por contenção**: etapas do gate podem sair `INDETERMINADO` por timeout (15 min default) — rodar sozinhas antes de acreditar num vermelho (`gate-local.mjs:1529-1541`).

---

## 5. Baseline medida nesta branch (Node v24.16.0 no PATH, pnpm 11.26.0; comandos via Bash tool, um por vez)

| Comando | Resultado | Duração de relógio | Observação |
| --- | --- | --- | --- |
| `pnpm --filter @restaurant-os/menu typecheck` | **PASS** (exit 0) | **10 s** | `tsc --noEmit`; WARN de engine |
| `pnpm --filter @restaurant-os/menu test` | **PASS** — `tests 1042, pass 1042, fail 0, skipped 0` | **40 s** (`duration_ms 37505`) | `node --test` sobre 93 arquivos (`src/*.test.ts`, `src/state/*.test.ts`, `src/courier/*.test.ts`, `*.test.mjs`); testes que precisam de `dist/` pularam/adaptaram sem `MENU_ARTIFACT_REQUIRED` (o log mostra `healthz do storefront responde 503 sem manifesto legivel`) — **com `--app=menu` do gate o dist é obrigatório** |
| `pnpm --filter api typecheck` | **PASS** (exit 0) | **59 s** | `tsc --noEmit -p tsconfig.build.json`; client Prisma já gerado |
| `pnpm --filter @restaurant-os/web typecheck` | **PASS** (exit 0) | **59 s** | `tsc --noEmit` |

Não medido (por instrução read-only / custo): `pnpm gate:local` (recusaria no Node 24 de qualquer forma), lint budgets, builds, testes do web (`node --test ./src/lib/*.test.mjs`, ~430 arquivos), unitários da API, integração (precisa `TEST_DATABASE_URL`; Postgres está UP em 5432 e o banco `restaurant_os` do compose serve — receita em `docs/testing-and-ci.md:219-227`), gate de navegador do menu.

---

## 6. Constraints que MAIS importam para o redesenho (Loja App v5 + aba "Loja pública/online")

**Storefront (`apps/menu`)**
- Testes de contrato que leem FONTE por regex e vão quebrar ao renomear/mover componentes: `apps/menu/pub03-contract.test.mjs` (exige em `src/components/Sheet.tsx` `role="dialog"`, `aria-modal="true"`, `sibling.inert = true`, `focusin`, Escape/Tab, `opener.focus({ preventScroll: true })`; em `src/screens/FulfillmentPicker.tsx` e `src/components/PaymentSelector.tsx` `<fieldset>/<legend>/type="radio"` nativos, sem `role="radio"`/`aria-pressed`; movimento reduzido em `shop-accessibility.css` + `state/motion.ts`), `css-cascade.test.mjs` (**toda folha da loja dentro de `@layer` declarado uma vez em `shop-tokens.css`; nenhum `font-size` literal fora de `shop-tokens.css`**), `head-hints.test.mjs`, `storefront-meta.test.mjs`, `performance-budget.test.mjs` (112/152/72/120 KiB brotli; **terceira família de fonte proibida**), `dictionary-keys.test.mjs` (dicionários `t`/`ct` em `src/strings.ts`/`src/courier/strings.ts` são renomeados no build por símbolo — acesso só por `obj.chave` estática ou a chave vira "dado"), `3ds-challenge-origin.test.mjs`, `pix-resume-contract.test.mjs`, `order-transaction-contract.test.mjs`, `public-response-schemas.test.mjs`, `error-boundary-contract.test.mjs`, `rum.test.mjs`, `telemetry.test.mjs`, `serve-assets.test.mjs`, `client-error-telemetry.test.mjs`, `money-core-build-contract.test.mjs`, `courier-*.test.mjs`. Mais ~75 `*.test.ts`/`*.behavior.test.ts` em `src/`, `src/state/`, `src/courier/`.
- `check-menu-browser-quality.mjs` (6.600+ linhas) toca a tela REAL por coordenadas e dublê de `/public/v1/*`; conta passos/campos/abandonos; PUB-03 (LCP/INP/CLS, teclado, forced-colors, texto 200 %, 320 px); `PUB03_INP_RUNS = 3` mediana. Ele cita seletores/telas do storefront atual (`App.tsx`, `CheckoutScreen.tsx`, `DoneScreen.tsx`, `AddressStep.tsx`) — **o redesenho vai exigir revisar o harness e regravar a baseline; sem isso o passo 33/34 do `full-quality` fica vermelho em todo PR.**
- CSP da loja em `apps/menu/vite.config.ts:450-516` (`script-src 'self' ${CARD_SDK_ORIGIN}`, `img-src 'self' data: https:`, `connect-src` API + provedor); `serve.mjs` costura nonce reconhecendo o `script-src` do build (`:497`); arquivo pinado `eol=lf`. Nenhum script inline/CDN novo (fontes self-hosted, sem Google Fonts — `head-hints.test.mjs`). `VITE_MAPBOX_PUBLIC_TOKEN` só `pk.` (`:175-178`); `MENU_PUBLIC_CONFIG_KEYS = ['VITE_API_URL','VITE_MAPBOX_PUBLIC_TOKEN','VITE_RUM_SAMPLE_RATE']` (`public-config-fingerprint.mjs:37-43`) — chave pública nova muda o carimbo hermético `rel00-beta-v1` (`vite.config.ts:57`).
- Backend: `services/api/src/public-store/**` tem catraca ZERO (`check-public-store-isolation.mjs`); `PublicOrderTicket` é a única escrita anônima (memória); rota nova pública exige `@PublicRoute(motivo)` + inventário (memória `route-auth-fail-closed`); Semgrep proíbe `dangerouslySetInnerHTML`.
- Login por WhatsApp OTP, cupons de boas-vindas, avaliações, contas: **não existe capability medida aqui** — fora deste subsistema; só registro que qualquer coluna `*Cents` nova entra no `check-recovery-coverage` e qualquer modelo novo entra em `tenant-isolation.contract.json`.

**Admin (`apps/web`) — aba Configurações → Loja pública**
- Arquivos hoje: `apps/web/src/components/settings/StorefrontPanel.tsx`, `StorefrontIdentityBlock.tsx`, `StorefrontHoursBlock.tsx`, `StorefrontDefenseBlock.tsx`, `CouponsBlock.tsx`, `PaymentAccountPanel.tsx`, `storefront-panel.css`, `settings.config.ts`; locale lazy `apps/web/src/i18n/locales/parts/pt-BR.settings.ts` + `en-US.settings.ts` (paridade pt-BR/en-US é afirmada por `apps/web/src/lib/settings-i18n-contract.test.mjs` sobre `settingGroups` — chave ausente imprime a própria chave, `returnNull: false`); contratos que citam storefront: `storefront-hours-contract`, `storefront-queue-decision-contract`, `storefront-remote-authority-contract`, `storefront-inbox-quiet.behavior`, `coupon-admin-ui`, `payment-account-panel-contract`, `settings-center-contract`, `settings-draft-session`, `settings-cross-rules`, `i18n-jsx-text-contract`, `i18n-raw-text-contract`.
- Catracas que mordem UI nova no admin: i18n (nenhum texto pt-BR cru em TSX fora de `src/i18n/` — acentos, `jsxText`, `propText`), tokens (`var(--ros-*)`; zero hex em TSX; substrato legado não cresce), design contract (`check-web-design-contract.mjs:45-71`: lista FIXA de CSS onde **gradiente é proibido**; `storefront-panel.css` **não está** na lista hoje, `settlement-reconciliation-panel.css` está (`:55`) — folha nova deve ser adicionada no mesmo PR), a11y (`check-web-accessibility-contract.mjs` mira reports/impact/index.html — não a aba de settings), bundle budgets (§2.3), lint budget `exhaustive-deps ≤ 39`, `only-export-components` = erro. Gate de navegador do admin (370 casos) só com marcador `<!-- mawall-full-ci -->` no corpo do PR; baseline só regravável no container.
- `check-help-catalog.mjs` deriva de `apps/web/src/lib/dashboard-route.js`: **tela/aba nova sem entrada no catálogo de ajuda reprova** (`:60-68`).

---

## 7. Lacunas e não verificados

- Não executei `pnpm gate:local` (Node 24 no PATH; read-only). A lista de etapas vem da leitura integral de `gate-local.mjs` (1582 linhas).
- Duração real do job `quality` em código e do `full-quality` inteiro no runner: não está escrita em lugar nenhum; só componentes (integração ~4 min, menu browser ~11,5 min).
- Sintaxe exata do passthrough de args para `run-db-suite.mjs` e do filtro por pasta no Jest 30 (`--testPathPatterns`): não executado.
- Origem do "Lockfile is up to date" em `pnpm --filter … run`: não achei `.npmrc`; suponho default do pnpm 11 (`verify-deps-before-run`).
- `docs/frontend-lint-budget.md:24-25` diverge do script (`only-export-components` já é erro, budget removido).
- `.claude/launch.json` (em `restaurant-os/.claude/launch.json`) define `api` (3333, `pnpm --filter api start:dev`), `web` (5173), `web-prod` (5175, `vite preview --strictPort`), `menu` (5176). Nenhum está rodando; `services/api/.env` não existe, então `api` não sobe sem antes criar o `.env` (o bootstrap gera as chaves AES mas exige `DATABASE_URL` já escrita).
