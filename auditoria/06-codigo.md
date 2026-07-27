# Fase 6 — Qualidade de código e entrega

> Somente leitura. Executei os gates de verdade em vez de inferir do arquivo de workflow.

## Veredito de abertura

**A disciplina de código aqui é de outro patamar.** Números que raramente se veem juntos:

| Métrica | Valor | Comentário |
|---|---:|---|
| Ocorrências de `any` / `as any` / `<any>` | **0** | em 200 mil linhas de TS |
| `@ts-ignore` / `@ts-expect-error` / `@ts-nocheck` | **0** | nenhuma escapatória de tipo |
| `TODO` / `FIXME` / `HACK` / `XXX` reais | **0** | (os 33 matches de "todo" são a palavra portuguesa) |
| `catch {}` vazio | **0** | os 56 `catch {` têm comentário justificando |
| `it.skip` / `it.todo` / `describe.skip` | **0** | nenhum teste desligado |
| `eslint-disable` | **9** em 5 arquivos | |
| Casos de teste na API | **1.322** em 251 specs | |

E, ainda assim, **dois dos dois workflows de CI estão vermelhos em `main`** — verificado por execução,
não por leitura. É esse o achado central desta fase: a engenharia é excelente e o sinal que a protege
está desligado.

---

## Sumário por severidade

| ID | Severidade | Título |
|---|---|---|
| **E1** | 🔴 Crítico | **`restaurant-os-ci` está vermelho em `main`** — o gate de i18n falha |
| **E2** | 🔴 Crítico | **`restaurant-os-security` está vermelho em `main`** — `pnpm audit --audit-level=moderate` falha |
| E3 | 🟠 Alto | ~6.100 LOC de produção sem um único teste, incluindo `roles`, `settings`, `audit` e `reports` |
| E4 | 🟠 Alto | Não existe ambiente de staging; o deploy não é encadeado ao CI |
| E5 | 🟠 Alto | Frontend tem 226 asserções **estáticas de texto-fonte** e **zero teste de comportamento** |
| E6 | 🟡 Médio | 73 funções acima de 80 linhas; a maior tem **481** |
| E7 | 🟡 Médio | Duplicação real: 115 blocos de 15 linhas repetidos entre arquivos |
| E8 | 🟡 Médio | **Nenhum README** na raiz — o excelente guia de setup fica invisível |
| E9 | 🟡 Médio | 46 warnings de lint em orçamento permanente (`exhaustive-deps` 39) |
| E10 | 🔵 Baixo | 35 de 1.322 casos de teste sem assert aparente |
| E11 | 🔵 Baixo | Código morto no workspace: 2 apps scaffold + 5 pacotes vazios + artefato de build versionado |

---

# 🔴 Crítico

## E1 — O CI está vermelho em `main`

**Evidência — por execução, não por leitura.** O workflow roda
`pnpm check:web:quality` ([.github/workflows/ci.yml](.github/workflows/ci.yml), passo *"Enforce
frontend bundle, security and accessibility budgets"*), que encadeia 8 gates:
```
check:web:bundle && :security && :a11y && :design && :tokens && :i18n && :browser && :browser:dark
```
Rodei os 5 que não exigem build/Chromium:

| Gate | Resultado |
|---|---|
| `check:web:tokens` | **PASS** |
| `check:web:a11y` | **PASS** |
| `check:web:design` | **PASS** |
| `check:web:i18n` | ❌ **FAIL** |

Saída do gate que falha:
```
[i18n] 1979 caracteres acentuados hardcoded em 43 arquivos TSX.
[i18n] FALHA — texto hardcoded cresceu
```

Isolei a causa: reverti temporariamente `apps/web/src` para o `HEAD` commitado (via `git stash`,
restaurado em seguida — `git stash list` vazio, confirmado) e o gate **continua falhando**:
```
[i18n] 1440 caracteres acentuados hardcoded em 41 arquivos TSX.
[i18n] FALHA — texto hardcoded cresceu
```
A baseline registra **131 caracteres em 3 arquivos**
([i18n-adoption.json](restaurant-os/scripts/baselines/i18n-adoption.json)). O real são **41
arquivos**. **A falha está no commit, não no trabalho em andamento.**

**Impacto concreto — e é maior que a tradução em si**
`check:web:quality` é uma cadeia com `&&`. O `i18n` está na **6ª posição**, antes de `browser` e
`browser:dark`. Portanto, enquanto o i18n falha, **os dois gates de qualidade de navegador nunca
executam no CI** — os mesmos que fazem 24 checagens de acessibilidade em 24 rotas × 5 viewports × 2
temas (**Fase 5**). O gate mais valioso do frontend está silenciosamente desligado por um gate menor
posicionado antes dele.

Consequência de segunda ordem: um CI cronicamente vermelho perde função. A equipe deixa de olhar, e
todos os outros 23 passos do pipeline — contratos de isolamento multi-tenant, prova de Redpanda com
TLS/SASL, prova de outbox, testes e2e em schema descartável — deixam de comunicar qualquer coisa.

**Correção sugerida**
1. **Hoje**: decidir entre atualizar a baseline (aceitando a dívida explicitamente, com plano datado) ou
   converter os arquivos. O estado atual é a pior das três opções. Atualizar a baseline é `pnpm
   check:web:i18n:update` — e é defensável, desde que registrado.
2. Reordenar `check:web:quality` para que os gates independentes não se cancelem: rodar todos e
   agregar as falhas, em vez de curto-circuitar no primeiro. Uma linha de mudança que devolve os dois
   gates de browser ao pipeline.

## E2 — O workflow de segurança também está vermelho

**Evidência** [security.yml:213-214](.github/workflows/security.yml), job `dependency-audit`:
```yaml
- name: Block moderate-or-higher vulnerabilities in the locked graph
  run: pnpm audit --audit-level=moderate
```
Executei exatamente esse comando na Fase 2. Resultado (preservado em
[auditoria/deps.json](auditoria/deps.json)):
```
{"info":0,"low":0,"moderate":4,"high":5,"critical":0}
```
**5 high + 4 moderate → o passo falha.**

E, como documentei em **B4** da Fase 2, dois dos cinco *high* existem **por causa dos próprios
`overrides` do repositório**, que pinam exatamente a versão vulnerável:

| Override em [pnpm-workspace.yaml](restaurant-os/pnpm-workspace.yaml) | Advisory | Corrigido em |
|---|---|---|
| `js-yaml: 5.2.1` | GHSA-pm4m-ph32-ghv5 (HIGH), vulnerável `<=5.2.1` | `>=5.2.2` |
| `brace-expansion@5.0.6: 5.0.7` | GHSA-mh99-v99m-4gvg (HIGH), vulnerável `<=5.0.7` | `>=5.0.8` |

**Impacto** O `restaurant-os-security` roda em PR, em push para `main`, semanalmente por cron
(`23 4 * * 1`) e sob demanda. Um vermelho crônico neste workflow apaga o sinal de um pipeline que é
genuinamente notável (ver anexo): Semgrep com regras locais provadas por fixture e **sem rede**,
CodeQL, dependency-review, secret-scan sobre o histórico completo, SBOM SPDX e DAST passivo com OWASP
ZAP contra produção. Seis camadas de segurança cujo resultado ninguém lê porque a sétima está
sempre falhando.

**Correção sugerida** Bumpar os dois overrides (`js-yaml: 5.2.2`, `brace-expansion@5.0.6: 5.0.8`) e
`react-router-dom` para `>=7.18.0`. Isso deve zerar os 5 high — e leva minutos. Os moderados restantes
são de tooling; se não houver correção disponível, usar `--audit-level=high` **com** um item de
acompanhamento datado, em vez de deixar o passo vermelho.

---

# 🟠 Alto

## E3 — ~6.100 LOC de produção sem um único teste

**Evidência** Razão spec-LOC / src-LOC por área, medida diretamente:

| Área | src | spec | razão | Avaliação |
|---|---:|---:|---:|---|
| `commercial` | 2.434 | 2.615 | **1,07** | exemplar |
| `webhooks` | 2.165 | 1.440 | 0,67 | forte |
| `auth` | 2.638 | 1.650 | 0,63 | forte |
| `partner-api` | 1.941 | 950 | 0,49 | boa |
| `users` | 1.008 | 486 | 0,48 | boa |
| `bills` | 2.964 | 1.310 | 0,44 | aceitável para dinheiro? |
| `payments` | 761 | 321 | 0,42 | idem |
| `table-sessions` | 2.093 | 870 | 0,42 | |
| `orders` | 3.611 | 1.329 | 0,37 | o caminho mais usado |
| `cash-registers` | 1.686 | 587 | 0,35 | dinheiro |
| `inventory` | 2.377 | 249 | **0,10** | 2.377 linhas, 249 de teste |
| **`roles`** | **417** | **0** | **0,00** | **quem pode fazer o quê** |
| **`settings`** | **366** | **0** | **0,00** | |
| **`audit`** | **162** | **0** | **0,00** | **a trilha usada em incidente** |
| **`reports`** | **1.633** | **0** | **0,00** | dados financeiros |
| **`customers`** | **634** | **0** | **0,00** | dados pessoais |
| **`documents`** | **728** | **0** | **0,00** | comanda, conta, caixa impressos |
| `reservations`, `waitlist`, `tenants`, `branches`, `bar`, `kitchen-stations` | 2.084 | 0 | 0,00 | |

**Total sem cobertura: ~6.100 LOC de produção.**

**Impacto concreto, por ordem de consequência**
1. **`roles` (417 LOC, zero teste)** — é onde vive o modelo de permissões. O `assertPermissionCeiling`
   (Fase 1, um controle de segurança excelente) mora em `users/`, que tem teste; mas a criação e
   edição de papéis, em `roles/`, não tem nenhum. Um refactor que permita criar um papel com
   permissão acima do teto do ator não é pego por nada.
2. **`audit` (162 LOC, zero teste)** — a trilha usada para investigar incidente e para responder a
   pedido de titular (LGPD). Se ela parar de gravar, nada falha visivelmente. E o `AuditLogService` é
   invocado com `.catch(() => {})` em vários pontos (correto para não quebrar o login, mas significa
   que a falha é silenciosa por construção).
3. **`inventory` com razão 0,10** — 2.377 LOC que movimentam saldo de estoque e valor de custo médio,
   com laço aninhado de escrita e invariante de saldo negativo (**P8** da Fase 3), cobertos por 249
   linhas de teste.
4. **`reports` (1.633 LOC, zero teste)** — 19 agregações que produzem os números que o dono usa para
   decidir. Um erro de janela de data ou de filtro não é pego.

**Correção sugerida** Priorizar por consequência, não por tamanho, e por **invariante**, não por
cobertura de linha:
- `roles`: 4 testes — teto de privilégio na criação de papel, escopo de tenant no `findAll`, não
  remover a última permissão de `system.access`, papel de outro tenant é 404.
- `audit`: 2 testes — grava com tenant/branch/ator corretos; falha de gravação não propaga.
- `reports`: 1 teste por aba sobre a janela de data (o bug mais provável).
- `inventory`: teste do laço de consumo com receita de vários ingredientes (também prova **P8**).

## E4 — Não existe staging; o deploy não é encadeado ao CI

**Evidência**
- Busca por `staging|homolog` em `deploy/`, `.github/workflows/`: **zero** em configuração. Nos docs,
  aparece só como estado futuro — [docs/testing-and-ci.md:47](restaurant-os/docs/testing-and-ci.md):
  *"não é evidência de CI remoto, homologação ou produção"*.
- Nenhum job de deploy nos dois workflows. O deploy é acionado pela própria Railway, por
  `watchPatterns` nos 6 `railway.json` mais um marcador de release coordenado
  ([RELEASE_TRIGGER.md](restaurant-os/deploy/railway/RELEASE_TRIGGER.md)).
- O documento de release afirma: *"The marker is a deployment trigger only. It does not bypass CI,
  production preflights, database migrations, readiness checks, or Railway's rollback behavior."*

**Onde a afirmação precisa de qualificação**
As duas metades são verdade separadamente e não se compõem: a Railway **respeita** os preflights de
produção (rodam no `preDeployCommand` **e** no `startCommand` — mecanismo forte, ver anexo) e o
healthcheck. Mas a Railway observa o **branch Git**, não o status do GitHub Actions. Se não houver
regra de proteção de branch exigindo CI verde antes do merge — e isso não é visível no repositório —
então **um commit em `main` com CI vermelho é deployado**. Dado E1 e E2, é exatamente o estado atual:
o CI está vermelho e o produto está no ar.

Não posso verificar branch protection a partir dos arquivos; registro como o item de maior prioridade
na lista "o que não pude verificar".

**Ausência de staging**: as migrações rodam `prisma migrate deploy` diretamente no
`preDeployCommand` de produção, sem passar por um ambiente equivalente antes — e sem backup (**C1** da
Fase 4). As 4 migrações com `DROP COLUMN`/`ALTER TYPE` (**C10** da Fase 4) foram para produção nessas
condições.

**Correção sugerida**
1. Regra de proteção em `main`: exigir `restaurant-os-ci` e `restaurant-os-security` verdes (o que
   torna E1 e E2 bloqueantes de fato — e é por isso que eles vêm primeiro).
2. Um ambiente de staging na Railway apontando para o mesmo commit, com banco próprio. É onde o
   `db:restore:drill` (**C1**) também deve rodar.

## E5 — O frontend tem 226 asserções estáticas e zero teste de comportamento

**Evidência**
- `apps/web` roda `node --test ./src/lib/*.test.mjs`
  ([apps/web/package.json](restaurant-os/apps/web/package.json)) — **44 arquivos, 226 casos**.
- Nenhuma dependência de teste de componente: busca por `testing-library|vitest|@testing-library` em
  `apps/web/package.json` e na raiz → **zero**.
- O que os testes fazem, verificado em
  [golden-money-loop-contract.test.mjs](restaurant-os/apps/web/src/lib/golden-money-loop-contract.test.mjs):
  ```js
  const read = (path) => readFile(new URL(path, import.meta.url), "utf8");
  const [seed, migration, billsController, billsService, cashService, …] = await Promise.all([
    read("../../../../services/api/prisma/seed.ts"),
    read("../components/billing/BillingCenter.tsx"),
    …
  ]);
  ```
  Eles **leem o texto-fonte** e afirmam que certas strings existem.

**Avaliação honesta — há valor real aqui**
Esses contratos travam decisões de arquitetura de forma barata e sem jsdom: que o loop do dinheiro
passa por `lockBillForUpdate`, que o mapa não usa emoji, que o modal restaura foco, que a Sinapse não
importa Three.js. É um uso criativo e legítimo de teste de estrutura. E o comportamento **é** testado
— pelo gate Chromium, que é de verdade.

**A limitação, que é real**
1. Um contrato de string **não pode pegar bug funcional**. Afirmar que `bills.service.ts` contém
   `"lockBillForUpdate"` passa mesmo que o lock esteja no lugar errado.
2. É frágil ao contrário do desejado: renomear uma variável quebra o teste sem mudar comportamento;
   mudar a lógica mantendo o nome não quebra nada.
3. E — o ponto que fecha o círculo — **o gate que testa comportamento de verdade é o que está
   desligado por E1**. Hoje, na prática, o frontend não tem verificação de comportamento no CI.

**Correção sugerida** Consertar E1 primeiro (devolve o comportamento ao pipeline). Depois, para as
regras de negócio puras do frontend que hoje são testadas por string — `waiter/waiter-data.ts`
(resolução de estado da mesa), `kds/kds-model.ts`, `lib/dashboard-route.js`, `offline-queue.ts` — testar
a **função**, não o arquivo. Várias já são módulos puros; é importar e chamar.

---

# 🟡 Médio

## E6 — 73 funções acima de 80 linhas

| Linhas | Função | Local |
|---:|---|---|
| **481** | `send()` | [orders.service.ts:1054](restaurant-os/services/api/src/orders/orders.service.ts) |
| 317 | `executeClaimed()` | [integration-sync.service.ts:404](restaurant-os/services/api/src/integrations/integration-sync.service.ts) |
| 302 | `check()` | [operational-consistency.service.ts:42](restaurant-os/services/api/src/reports/operational-consistency.service.ts) |
| 298 | `merge()` | [table-sessions.service.ts:1308](restaurant-os/services/api/src/table-sessions/table-sessions.service.ts) |
| 279 | `observe()` | [impact-aggregation.service.ts:77](restaurant-os/services/api/src/impact/impact-aggregation.service.ts) |
| 267 | `close()` | [table-sessions.service.ts:574](restaurant-os/services/api/src/table-sessions/table-sessions.service.ts) |
| 249 | `roster()` | [agents.service.ts:73](restaurant-os/services/api/src/core-ai/agents/agents.service.ts) |
| 246 | `resolveDeadLetter()` / `open()` | background-jobs / table-sessions |
| 240 | `cancel()` | [table-sessions.service.ts:842](restaurant-os/services/api/src/table-sessions/table-sessions.service.ts) |
| 228 | `addItem()` | [orders.service.ts:514](restaurant-os/services/api/src/orders/orders.service.ts) |
| 219 | `overview()` | [delivery.service.ts:144](restaurant-os/services/api/src/delivery/delivery.service.ts) |
| 215 | `transfer()` | table-sessions |
| 209 | `close()` | cash-registers |
| … | +60 funções | |

`orders.service.send()` com 481 linhas é o coração operacional do produto: valida, agrupa por praça,
cria tickets, atualiza itens, emite evento, publica no outbox. E é a mesma função que contém os laços
sequenciais de escrita de **P8** (Fase 3) — 40+ queries numa transação com timeout padrão de 5 s.
Tamanho e o bug de performance são o mesmo problema: nada dentro dela é isolável ou testável em
separado.

`table-sessions.service.ts` concentra 5 funções gigantes (`merge` 298, `close` 267, `open` 246,
`cancel` 240, `transfer` 215) = **1.266 das suas 1.746 linhas em 5 funções**.

**Correção sugerida** Não refatorar por métrica. Extrair onde há teste que proteja e onde a Fase 3
pede mudança de qualquer forma: `send()` precisa de escrita em lote (P8) — a extração vem de graça
com a correção de performance, e é o momento certo de escrever o teste que falta.

## E7 — Duplicação entre arquivos: 115 blocos de 15 linhas

Medição: blocos de 15 linhas não triviais (≥300 caracteres, sem imports nem comentários) repetidos
**entre arquivos diferentes**.

| Blocos | Par de arquivos |
|---:|---|
| **22** | `documents/FinalBillDocument.tsx` ↔ `documents/PreBillDocument.tsx` |
| 16 | `database/onda2c-preflight.ts` ↔ `database/onda3-schema-preflight.ts` |
| 14 | `background-jobs-observability.service.ts` ↔ `background-jobs.service.ts` |
| 14 | `reservations/reservations.service.ts` ↔ `waitlist/waitlist.service.ts` |
| 12 | `adapters/ifood.adapter.ts` ↔ `adapters/nuvem-fiscal.adapter.ts` |
| 10 | `redis-realtime-effect.publisher.ts` ↔ `realtime/realtime.service.ts` |
| 8 | `table-action/TableActionDrawer.tsx` ↔ `table-action/TableOperationModal.tsx` |
| 6 | `delivery/CourierOperationsModal.tsx` ↔ `delivery/RoutesDeliveries.tsx` |

Os dois primeiros pares são os mais acionáveis: `PreBillDocument`/`FinalBillDocument` são o mesmo
documento em dois momentos (a pré-conta e a conta final) e compartilham 22 blocos — pede um componente
base com variante. `reservations` ↔ `waitlist` compartilham 14 blocos **e nenhum dos dois tem teste**
(E3): a lógica duplicada de disponibilidade de mesa pode divergir sem ninguém notar.

`onda2c-preflight` ↔ `onda3-schema-preflight` é duplicação deliberada de artefato histórico
(preflights de ondas distintas) — deixar como está é defensável.

## E8 — Nenhum README na raiz

`git ls-files | grep -i readme` retorna **3** arquivos, e nenhum é útil:
- `apps/admin/README.md` e `apps/bar/README.md` — os READMEs padrão do scaffold Vite, de apps mortos (E11);
- `services/api/README.md` — o README padrão do NestJS.

**Não existe README na raiz do repositório nem em `restaurant-os/`.**

Ao mesmo tempo, [docs/desenvolvimento-local.md](restaurant-os/docs/desenvolvimento-local.md) é
**exatamente** o que um dev novo precisa: um comando (`pnpm dev`), com os 7 passos que ele executa
explicados, e a nota de que a chave MFA é gerada sem ser impressa e nunca substitui uma existente. E
`docs/` tem **41 documentos** de altíssima qualidade (runbooks, LGPD, observabilidade, backup, deploy).

**O problema é só descoberta.** Um dev clona o repositório, vê 82 arquivos modificados, 24 logs de
boot na raiz, dois workspaces vazios, e nenhum ponto de entrada. Precisa adivinhar que a resposta está
em `docs/desenvolvimento-local.md`.

**Resposta à pergunta "um dev novo sobe o projeto lendo o README?"** — **Não, porque não há README.
Lendo `docs/desenvolvimento-local.md`, sim, e com folga.** A correção é um README de 20 linhas
apontando para os docs certos.

## E9 — 46 warnings de lint em orçamento permanente
[apps/web/scripts/lint-budget.mjs:8-11](restaurant-os/apps/web/scripts/lint-budget.mjs):
```js
const warningBudgets = Object.freeze({
  'react-hooks/exhaustive-deps': 39,
  'react-refresh/only-export-components': 7,
});
```
O mecanismo é bom: o comentário diz *"Lower a cap in the same change that removes diagnostics; never
raise one to make CI pass"*, e o script valida que a severidade das regras não foi rebaixada
(`requiredRuleLevels`). Isso é melhor que `eslint --max-warnings 0` desligado.

O conteúdo, porém, importa: **39 violações de `exhaustive-deps`** num app cujo estado ao vivo vem de
WebSocket e React Query. `exhaustive-deps` é a regra que pega closure obsoleta em `useEffect` — a
classe de bug que produz "a tela não atualizou" e "o valor antigo foi enviado". Em um PDV, é a classe
de bug mais caras de diagnosticar, porque é intermitente.

**Correção** Não zerar de uma vez. Triar os 39: os que são falso-positivo recebem `eslint-disable-next-line`
**com justificativa** (a base já usa esse padrão, 9 vezes); os demais viram correção. E baixar o teto a
cada um.

## E10 — 35 de 1.322 casos sem assert aparente
2,6%, concentrados em specs de integração:
`integration-connections.service.spec.ts` (6), `background-dead-letter-resolution.redis.integration.spec.ts` (3),
`usage-reservations.service.spec.ts` (2), `onda3-online-migrations.contract.spec.ts` (2), e 11 arquivos
com 1 cada. Em spec de integração é comum o teste ser "não lança" — mas então `expect(...).resolves`
ou `await expect(...).not.toThrow()` deixa a intenção explícita. Baixa prioridade, correção mecânica.

## E11 — Código morto no workspace
Confirmando **Z1**, **Z2**, **Z3** e **Z11** da Fase 0:
- `apps/admin` e `apps/bar`: apenas `App.tsx` + `App.css` + `main.tsx` + `assets/` (scaffold Vite
  intocado), mas com dependências próprias e pesadas — `konva`, `react-konva`, `zustand`,
  `react-hook-form`, `date-fns`, `framer-motion`. Não aparecem em `deploy/railway/`. **Custam tempo de
  `pnpm install`, tempo de `turbo build`/`lint`/`typecheck` no CI, e introduzem 3 dos 9 advisories do
  E2** (`react-router`, `postcss`, `brace-expansion` chegam por eles).
- `packages/ai`, `packages/domain`, `packages/map-engine`, `packages/ui`, `packages/utils`:
  **diretórios vazios** capturados por `packages/*` no `pnpm-workspace.yaml`.
- `restaurant-os/src/` e `restaurant-os/infra/`: **vazios**.
- `apps/web/tsconfig.tsbuildinfo`: artefato de build **rastreado** no Git, com 30 commits. O
  `.gitignore` já ignora `*.tsbuildinfo`, mas o arquivo entrou antes — precisa de `git rm --cached`.
- `restaurant-os/.github/workflows/ci.yml`: duplicata inerte do workflow da raiz (**Z4**). Risco real:
  alguém edita o arquivo errado e acredita ter mudado o CI.

---

# Anexo: o que foi verificado e está correto

## Tipagem — sem escapatórias
**Zero** `any`, `as any`, `<any>`, `@ts-ignore`, `@ts-expect-error`, `@ts-nocheck` em 200 mil linhas.
`typecheck` roda em todos os pacotes no CI (`pnpm typecheck` via turbo). A API usa
`tsc --noEmit -p tsconfig.build.json` e o `pretypecheck` constrói `@restaurant-os/contracts` antes, o
que garante que os tipos compartilhados são os publicados. **É o melhor indicador de tipagem que já
medi numa base deste tamanho.**

## Tratamento de erro — nenhum erro engolido silenciosamente
- `catch {}` verdadeiramente vazio: **0**.
- Os 56 `catch {` têm comentário explicando por que a falha é aceitável. Exemplos:
  `// Preserva a falha original de listen/bootstrap.`
  ([api.bootstrap.ts:126](restaurant-os/services/api/src/api.bootstrap.ts));
  `/* auditoria é best-effort — nunca deve quebrar o fluxo de login */`
  ([auth.service.ts:67-69](restaurant-os/services/api/src/auth/auth.service.ts));
  `// storage cheio/indisponível: preferência vira apenas de sessão.`
  ([AppShell.tsx:246](restaurant-os/apps/web/src/components/layout/AppShell.tsx)).
- **Zero `.stack`** em toda a API → nenhum stack trace vaza para resposta ou log (Fase 2).
- Erros de domínio são classes tipadas com `code` (`INBOX_DELIVERY_INVALID`,
  `KAFKA_INBOX_ATTEMPT_INVALID`, `TenantIsolationViolationError`, `IntegrationAdapterError`), não
  strings.
- Mensagens de erro externas são sanitizadas antes de sair: `sanitizedDebugMessage` redige credenciais
  de URL e tokens hex ([worker.ts:43-51](restaurant-os/services/api/src/worker.ts)).

## Pipeline de CI — 24 passos, e vale enumerar
[.github/workflows/ci.yml](.github/workflows/ci.yml) com Postgres e Redis como *services*, tudo pinado
por SHA de commit da action e imagem por digest:

1. contrato de isolamento multi-tenant (`check:tenant-isolation`)
2. catraca de escopo de tenant por query (`check:tenant-query-scoping`)
3. compatibilidade de runtime do MFA
4. **evals offline versionados da Sinapse** (`eval:ai:offline`)
5. **linguagem científica honesta** (`check:scientific-language` — um gate contra exagero em copy de IA)
6. contrato de deploy Railway
7. **prova do broker Redpanda de produção: imagem, TLS, SASL e ACLs**
8. contrato de operações
9. validação da stack de observabilidade (promtool config + rules + **test rules**, collector,
   alertmanager, tempo, blackbox)
10. lint sem mutação
11. typecheck
12. testes de contrato do frontend
13. testes de contrato do SDK público e da integração canônica
14. build
15. orçamentos de bundle, segurança e acessibilidade *(← bloqueado por **E1**)*
16. preflight de bootstrap Onda 2C + migrations + catálogo estrito + preflight Onda 3
17. sobe Redpanda pinado por digest com dump de log em erro
18. **prova de recuperação do outbox transacional através de Kafka real**
19. **prova de API e worker separados através de Redis**
20. **prova de resolução terminal de DLQ através de Redis e PostgreSQL**
21. testes unitários
22. testes de integração em schema descartável
23. testes e2e em schema descartável

Os passos 7, 18, 19 e 20 são **provas de processo com infraestrutura real** — não mocks. Sobem broker,
Redis e Postgres, exercitam o caminho e verificam o efeito. É a coisa mais rara nesta auditoria: a
maioria dos sistemas testa que o código chama a fila; este testa que o evento chega do outro lado e é
recuperado após falha.

## Pipeline de segurança — 6 camadas
[.github/workflows/security.yml](.github/workflows/security.yml), em PR, push, cron semanal e sob demanda:

| Job | O que faz |
|---|---|
| `semgrep` | SAST com **regras locais**, imagem pinada por digest, e **prova as próprias regras contra fixtures positivo/negativo antes de escanear** — sem rede em runtime |
| `codeql` | CodeQL para JS/TS |
| `dependency-review` | bloqueia vulnerabilidade nova moderate+ no PR |
| `dependency-audit` | `pnpm install --frozen-lockfile --ignore-scripts` + `pnpm audit --audit-level=moderate` *(← **E2**)* |
| `secret-scan` | varre **o histórico completo** e o commit selecionado por credenciais |
| `sbom` | gera SBOM SPDX imutável |
| `dast` | **OWASP ZAP baseline passivo contra a produção** |

Semgrep provar as próprias regras contra fixtures antes de escanear é um nível de rigor que
praticamente não se vê. E um DAST contra produção, em cron semanal, num produto deste porte, é
incomum.

## Testes — volume e disciplina
- **1.322 casos** em **251 specs** na API; **0** `skip`/`todo`.
- Suítes separadas por natureza: `test:unit`, `test:integration` (schema descartável),
  `test:e2e` (schema descartável), `test:kafka-inbox:integration`,
  `test:background-jobs:process`, `test:background-jobs:resolution`, `test:outbox-kafka:process`.
- Guarda contra desastre: `test-database.guard.ts` + `assertIsolatedTestDatabase`
  ([prisma.service.ts:93](restaurant-os/services/api/src/database/prisma.service.ts)) impedem que uma
  suíte aponte para banco de desenvolvimento ou produção — a proteção que evita o incidente clássico
  de "os testes apagaram o banco".
- `--runInBand` nas suítes que tocam banco (evita corrida entre specs).

## Documentação — o oposto do usual
41 documentos em [docs/](restaurant-os/docs), e são documentos **operacionais**, não decorativos:
runbook de execução de ação de IA, resposta a incidentes, backup e restore (com o gate de produção
honesto que virou **C1**), baseline LGPD, observabilidade (local e de homologação), rotação de chave
mestra de segredos, operação de MFA TOTP, matriz de isolamento multi-tenant, fronteira de idempotência
HTTP, retenção e particionamento, deploy Railway, desenvolvimento local, testing-and-ci.

E — o que mais chama atenção — **eles admitem o que não está pronto**. O de backup diz, com data, que
o plano da Railway não oferece PITR e que *"o deploy não pode usar 'backup configurado' como critério
aprovado"*. Existe até um gate de CI (`check:scientific-language`) para impedir linguagem exagerada.
Documentação que declara suas próprias lacunas é mais valiosa que documentação completa e otimista.

## Complexidade — o contraponto
Apesar das 73 funções longas (E6), a modularização é boa: 55 módulos Nest com fronteira clara, política
de lock centralizada em um arquivo ([transaction-locks.ts](restaurant-os/services/api/src/database/transaction-locks.ts))
justamente para *"prevent each service from inventing a subtly different query"*, contratos
compartilhados em `@restaurant-os/contracts`, e núcleos puros separados dos serviços (`cost-guard.ts`
puro vs. `cost-guard.service.ts`, `impact-metrics.ts`, `benchmark.ts`, `brain-flow.ts`). O problema
não é arquitetura — é o tamanho de funções específicas em 4 arquivos.

---

## O que não pude verificar

| Item | Por que | Como verificar |
|---|---|---|
| **Se `main` tem branch protection exigindo CI verde** (E4) | Não é visível no repositório | `gh api repos/:owner/:repo/branches/main/protection` — **o item de maior prioridade desta lista**, porque decide se E1/E2 bloqueiam ou não o deploy |
| Se E1/E2 são conhecidos e aceitos pela equipe | Decisão humana | Ver o último run verde de cada workflow em Actions; perguntar |
| Cobertura de linha real por área | Não rodei `test:cov` (precisa de banco) | `pnpm --filter api test:cov` e ler `coverage/` — mas a razão spec/src de E3 já indica o que importa |
| Se os 35 casos sem assert (E10) realmente não asseguram nada | Heurística; alguns podem depender de "não lançou" | Rodar com `--verbose` e inspecionar; ou `expect.hasAssertions()` global |
| Se os 39 `exhaustive-deps` (E9) esconderam bug real | Exige revisão caso a caso | Triar os 39; priorizar `useEffect` que lê estado de WebSocket ou React Query |
| Se `apps/admin`/`apps/bar` são trabalho futuro parado (E11) | Intenção, não código | Perguntar. Se forem futuro, movê-los para fora do workspace até existirem |
| Quanto do CSS é regra morta (**D12** da Fase 5) | Não medi cobertura em runtime | DevTools Coverage nas 24 rotas do gate Chromium |

---

*Próxima fase: `RELATORIO.md` — relatório executivo e plano de ação.*
