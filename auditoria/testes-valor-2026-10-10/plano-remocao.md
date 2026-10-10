# Plano de remoção em fases (proposta — nada foi removido)

Base: [`classificacao.md`](classificacao.md), [`mutacao.md`](mutacao.md) e o campo `verdict` de cada arquivo em [`inventario.json`](inventario.json). Regras do repositório que este plano respeita: testes/oráculos são protegidos, nenhuma proteção sai em silêncio, e `pnpm gate:local -- --required` precisa continuar significando a mesma coisa (mesmas etapas, mesmas catracas).

## Regras que valem para todas as fases

1. **Gate verde antes de começar.** Em `HEAD 17796c58` o gate requerido está vermelho em 8 arquivos (§5 da classificação). Remover teste com o gate vermelho impede distinguir "a remoção quebrou" de "já estava quebrado". Fase 0 resolve isso primeiro.
2. **Um PR por fase (ou por área dentro da fase), com a lista nominal de arquivos e o motivo de cada um** copiado do `inventario.json` (`why`, `verdict`). Nada de remoção por glob.
3. **Leitura humana obrigatória de cada arquivo C antes de apagar.** A classificação tem ≈ 80% de concordância numa amostra; o erro perigoso é um B classificado como C.
4. **Converter antes de remover nas áreas críticas** (dinheiro, pedidos, auth/tenant, contas/caixa): o teste de comportamento novo precisa **matar um mutante feito à mão** na regra que o contrato textual guardava (método de `mutacao.md`), e só então o contrato sai.
5. **Toda remoção baixa as catracas no mesmo PR**: `services/api/scripts/lint-budget.mjs` e `apps/web/scripts/lint-budget.mjs` contam diagnósticos também em teste e são tetos (`count ≤ limite`); remover teste libera folga que outro código pode gastar em silêncio. O script imprime "abaixo do teto — abaixe o teto": seguir.
6. **Nunca nesta campanha:** integração/e2e com banco real (161 arquivos), arquivos com `hardReference` sem trocar a referência no mesmo commit, B de governança do gate, e os três congelamentos por hash enquanto a campanha Loja App v5 estiver aberta.

## Fases

| fase | o quê | arquivos | linhas | casos | tempo de teste por arquivo (soma) | risco |
|---|---|---:|---:|---:|---:|---|
| 0 | higiene: gate verde, ligar órfãos vivos, tipar catálogos | +3 ligados; 0 removidos (opcional −39 de auditoria/docs) | (opcional −2.555) | +≈20 | +≈1 s | muito baixo |
| 1 | remover C não críticos cuja fonte já é executada por A, e os "avaliar" confirmados na leitura | até −38 | até −7.811 | até −228 | −8,8 s | baixo |
| 2 | converter C críticos em teste de comportamento, depois remover | −61 texto, +≈25–35 comportamento | −10.067 / +≈5–7 mil | −363 / +≈150 | +30 a +60 s | médio |
| 3 | podar casos textuais de arquivos mistos e casos redundantes | 0 arquivos (casos) | ≈ −4 a −6 mil | ≈ −305 textuais, −100 de paridade de catálogo | −5 a −10 s | baixo-médio |
| 4 | regras globais B "tipo lint" viram regras de ESLint/stylelint (opcional) | até −28 | até −6.458 | −156 | −15 s | médio |
| 5 | API unit: nada a remover; acrescentar os casos que a mutação mostrou faltar | 0 removidos; +≈ 8 casos | +≈ 300 | +≈ 8 | +≈ 5 s | baixo (só acrescenta) |

Totais se as fases 1–3 forem feitas: cerca de **−99 arquivos de teste de texto** (mais ≈ 30 de comportamento novos), **≈ −15 a −20 mil linhas líquidas** (≈ 10% das 187 mil linhas de teste do front), **≈ −800 a −900 casos textuais** e **tempo de CI praticamente igual** (os contratos textuais custam 0,25 s/arquivo; os testes de comportamento que entram custam ≈ 2,4 s/arquivo). O ganho é de manutenção e de sinal: os C são editados 2,7× mais por mil linhas que os testes que só executam (10,1 contra 3,7), 11% das edições deles são só re-fixação de regex, e 4 das 14 falhas atuais do gate (em contratos textuais puros) não têm bug nenhum por trás.

### Fase 0 — higiene (pré-requisito)

- Deixar o gate verde em `HEAD`: as 14 falhas listadas na §5 da classificação. As de regra B (`css-style-cost`, `panel-typography-rem`, `dead-stylesheet`) apontam ajustes reais no `login.css`/folhas; as de C (`entregas-nao-falham-em-silencio`, `shell-auth-visual-contract`) e as mistas (`platform-provisioning-contract`, `servidor-pronto-tela-faltando`) são candidatas a sair na fase 1/2 em vez de serem re-fixadas; `token-adoption-eol` pede re-ancorar a baseline (`check:web:tokens:update`) com a justificativa do Login V5.
- Ligar ao gate os órfãos que testam código vivo: `apps/web/src/components/integrations/legacy-cursor-page.test.mjs` (mover para `src/lib/` ou ampliar o glob), `services/api/test/atomic-jest-reporter.test.mjs` e `services/api/test/db-suite-runtime.test.mjs` (o executor que protege a integração). Os dois de `scripts/lib/` (`bench-report`, `heap-snapshot-summary`) — ligar ou apagar.
- Tipar as 9 partes `en-US.*.ts` que ainda não usam o tipo da parte pt-BR. Depois disso, os 100 casos "a chave existe nos DOIS catálogos" (58 arquivos) passam a ser redundantes com o `typecheck do front`.
- Opcional: tirar os 38 `*.test.cjs` de `auditoria/loja-app-v5/**` e o de `restaurant-os/docs/reviews/**` da contagem de testes (são evidência, não rodam). Apagar evidência de auditoria é decisão do dono, não deste plano.

### Fase 1 — remover C não críticos (baixo risco)

Lista: `verdict = "remover (fonte ja executada por testes A)"` (16 arquivos) e, após leitura, os 22 `remover-ou-converter (avaliar)`. Os principais estão na §10 da classificação. Para cada arquivo, o `inventario.json` traz em `duplication` quantas das fontes que ele lê já são executadas por testes A, e em `signals.textFiles` quais são.

Acoplamentos a conferir neste lote:

| arquivo | onde mais aparece | o que fazer |
|---|---|---|
| `apps/desktop/test/package.test.cjs` | etapa "app desktop" | o glob `test/*.test.cjs` continua com 17 arquivos; `gate-local-desktop-stage.test.mjs` exige ≥ 1 — ok |
| `services/api/src/database/operational-snapshot-short-index.contract.spec.ts`, `services/api/src/impact/impact-rollup-contract.spec.ts` | `jest-unit.json` (regex), `check-spec-emit` | nada a editar; não estão em `testMatch` |
| `scripts/tests/smoothness-tab-close.test.mjs` | `check:recovery-contract` (glob) | nada a editar |
| qualquer arquivo de `apps/web/src/lib` | glob `./src/lib/*.test.mjs` | conferir `rg <nome>` no repositório: `dead-stylesheet-contract` varre os contratos; comentários de `check-web-bundle-budget.mjs`, `check-token-adoption.mjs`, `check-web-quality.mjs` citam arquivos por nome (só documentação, atualizar o texto) |

Ganho: até 38 arquivos, 7.811 linhas, 228 casos, ≈ 8,8 s de tempo somado por arquivo. Risco: perder uma checagem fixa que nenhum teste A reproduz; mitigado pela leitura e pela lista de fontes já executadas.

### Fase 2 — converter os C críticos (médio risco)

Lista: `verdict = "converter-em-teste-de-comportamento"` (61 arquivos, 10.067 linhas, 363 casos), por área: pagamentos/estornos 15, auth/tenant 9, pedidos 5, contas/caixa 4 (por pasta/nome) e o resto por tema de dinheiro/segurança no título. Tabela de invariantes e da forma de prová-los na §11 da classificação.

Procedimento por arquivo (ou por tela, agrupando):

1. Escrever o teste de comportamento com `test-support/component-harness.mjs` (React real + jsdom), ou chamando o módulo puro; para regra que cruza front e servidor (estornáveis, rotas, permissões), mover a constante para `packages/contracts` e testar os dois lados contra ela.
2. Fazer à mão o mutante da regra (inverter condição, trocar fronteira) e mostrar que o teste novo reprova e o contrato antigo não (ou também reprova — então tanto faz qual fica, e fica o de comportamento).
3. Remover o contrato textual no mesmo PR.

Ganho: −61 arquivos de texto, +≈ 25–35 de comportamento (uma tela costuma concentrar 2–3 contratos), saldo de linhas negativo, tempo +30 a +60 s. Risco: médio — reescrever é onde se perde proteção sem perceber; a exigência do mutante morto é o que segura.

### Fase 3 — casos, não arquivos (baixo-médio risco)

- 29 arquivos A `misto-texto` (10.481 linhas, 305 casos): manter os casos que executam, aplicar fase 1/2 aos casos textuais.
- 100 casos de paridade de catálogo em 58 arquivos: remover depois da tipagem da fase 0 (o typecheck do front cobre por construção).
- 112 regex repetidas em 114 arquivos e 31 títulos repetidos: manter uma ocorrência; os três medidores de contraste WCAG copiados (`catalog-publication-contrast`, `personal-data-contrast`, `platform-console-contrast`) viram um helper só.
- 3 `execucao-por-recorte` (`apps/desktop/test/preload.test.cjs`, `orders-period-range.behavior`, `rail-tooltip-contract`): trocar o recorte textual por import real — ganham robustez sem perder o que provam.

### Fase 4 — regras globais viram lint (opcional)

28 B `regra-global` marcados "candidata a virar regra de lint" (6.458 linhas, 156 casos). A proteção continua; muda o veículo (ESLint/stylelint com regra local, rodando na etapa de lint que já existe). Condição: a regra nova reprova no mesmo fixture em que o teste reprova hoje (ex.: `panel-typography-rem-contract` reprova o `login.css` atual — a regra de stylelint precisa reprovar também). Risco médio: equivalência de regra; só vale se reduzir manutenção real.

### Fase 5 — API unit: nada a remover, lacunas a fechar

A mutação não sustenta remoção na API: nenhum spec é tautológico como arquivo (ver §8 da classificação), os specs de função pura mataram 6 de 7 mutantes do próprio módulo, e quatro defeitos de dinheiro só foram pegos pela integração com Postgres. O que a mutação mostrou foi **falta** de caso. Recomendação, em ordem:

1. Escrever os casos dos sobreviventes de prioridade alta (`mutacao.md`): segundo estorno acima do saldo (B5, `bills.service`), subtotal do pedido direto com quantidade > 1 (O1, `orders.service.create`), conta paga exatamente vira `PAID` (O2, `recalculateBill`), e no front o saldo da mesa após pagamento parcial (W2) e o botão de parte já quitada (W4). Cada caso entra junto com o mutante que ele mata.
2. Casos de fronteira de média prioridade: piso de 1 centavo (B4), custódia zero (C2), teto de 20 unidades do carrinho (M4).
3. Não apagar `orders.service.spec.ts` (1.663 linhas, 126 mocks) nem `bills.service.spec.ts` (1.877 linhas, 142 mocks) por terem matado 0 dos mutantes do próprio módulo: eles afirmam outros fluxos dos mesmos serviços. Se um dia forem enxugados, o critério é o mesmo deste plano — mutante feito à mão, morto pelo substituto, antes de sair.
4. Os 135 arquivos que não mataram mutante da própria área **não** são lista de remoção (a amostra cobre 29 funções); o campo `mutation` do JSON serve para cruzar com futuras rodadas.

Ganho: nenhum arquivo a menos; ≈ 8 casos a mais nas áreas onde hoje um defeito de dinheiro passa sem nenhum teste vermelho.

## O que NÃO entra em fase nenhuma

- Integração/e2e/Redis/Kafka (161 arquivos): carregam os invariantes de dinheiro e concorrência; a mutação mostra defeitos que só eles pegam.
- `hardReference` (185 arquivos, ver JSON): 145 pela lista manual de `jest-integration.json`; 11 `services/db-backup/test/*` (lista em `package.json` `test:db-backup`, `release-verify.mjs` e `scripts/tests/release-verifier-coverage.test.mjs`); 14 `services/external-watchdog/test/*` e 1 `services/synthetic-monitor/test/*` (lista em `release-verify.mjs`); `apps/menu/performance-budget.test.mjs` (chamado por nome em `release-verify.mjs`); 3 testes do web lidos por `scripts/tests/delivery-evidence-clock.test.mjs`; `apps/web/src/lib/leaflet-engine-lifecycle.test.mjs` (fixture de `leaflet-owned-scroll-cleanup.behavior`); 7 specs unitários da API executados por nome em `scripts/drill-migration-convergence-local.mjs`; `scripts/tests/observability-drill.test.mjs` (`release-verify.mjs` e `test:observability:drill`); `apps/web/src/lib/testing/delivery-fixtures.test.mjs` (`bench:delivery:fixtures`).
- Testes de governança do gate (`scripts/tests/gate-local-*`, `ci-release-coverage`, `go-promotion-*`, `watchdog-release-tag-workflow`, `apps/web/src/lib/gate-local-api-lint-contract`): são o oráculo do oráculo.

## Mapa etapa do gate → testes (para não quebrar a lista de etapas nem as catracas)

| etapa (`scripts/gate-local.mjs`) | seleção | como a remoção afeta |
|---|---|---|
| autoteste do roteador e dos workflows | `gate-local.mjs --self-test-plan` | não executa teste de arquivo; afirma `ci.yml` (`run: pnpm test:integration`, `test:e2e`, `check:recovery-contract`, passo do desktop) — não remover esses comandos |
| specs compilam para JavaScript válido | `check-spec-emit.mjs` (`git ls-files *.spec.ts *.e2e-spec.ts`) | só fica mais rápido |
| specs de integração registrados | `check-integration-specs-registered.mjs` | todo `*.spec.ts` precisa estar numa suíte viva; toda entrada de `testMatch` precisa existir; toda `jest-*.json` precisa ser chamada por script — apagar spec de integração exige tirar do `testMatch` no mesmo commit |
| contratos de backup e restore | lista explícita `test:db-backup` | editar `package.json`, `release-verify.mjs` e `release-verifier-coverage.test.mjs` juntos |
| contrato do monitor sintético / watchdog externo | `run-unit-tests.mjs` (glob) + vitest + lista em `release-verify.mjs` | idem |
| contratos de recovery/release | `node --test scripts/tests/*.test.mjs` | glob; mas `delivery-evidence-clock.test.mjs` lê 3 testes do web por caminho |
| contratos canônicos / SDK / catálogo / núcleo monetário / offline | scripts `test` de cada pacote, com nomes de arquivo | editar o script do pacote junto |
| app desktop | `node --test test/*.test.cjs` + `--fail-if-no-match` | `gate-local-desktop-stage.test.mjs` exige ≥ 1 arquivo |
| unitários da API | `jest-unit.json`: regex `.spec.ts`, ignora `.integration.spec.ts` e 6 projeções por nome | apagar uma projeção exige tirar do `testPathIgnorePatterns` e do `testMatch` da integração |
| orçamento de lint da API / do front | `lint-budget.mjs` (tetos, incluem testes) | baixar o teto no mesmo PR |
| contratos do front / da vitrine pública | `check-frontend-contracts.mjs --test-only` lê o script `test` do pacote (precisa começar com `node --test `) | globs; o comando não pode mudar de forma |
| adoção de tokens / i18n | baselines em `scripts/baselines` | não contam testes |
| integração (Postgres real) `[--required]` | `jest-integration.json` lista manual | fora do plano |
| conta nova ponta a ponta `[--required]` | `fresh-account-process-proof.mjs` | fora do plano |
| CI `full-quality` (fora do gate local) | e2e, Kafka inbox, DLQ, quota (Redis) | fora do plano |
