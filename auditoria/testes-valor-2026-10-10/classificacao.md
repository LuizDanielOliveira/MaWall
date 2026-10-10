# Valor dos testes — classificação (item 12, fase 1: só análise)

Data: 2026-10-10. Base medida: `HEAD 17796c58` (branch de trabalho isolada; **nenhum teste foi apagado ou alterado**).
Arquivos irmãos: [`inventario.json`](inventario.json) (um registro por arquivo de teste), [`mutacao.md`](mutacao.md) (mutantes e matriz de mortes), [`plano-remocao.md`](plano-remocao.md) (fases, ganho esperado, risco e acoplamentos com o gate).

## 1. Resumo

| | arquivos | linhas | casos executados |
|---|---:|---:|---:|
| Todos os arquivos de teste versionados | 1.751 | 625.494 | — |
| `apps/web` + `apps/menu` | 665 | 187.326 | 5.799 |
| `services/api` (unit + banco) | 904 | 385.267 | 10.688 unit (+ banco) |
| Outros (scripts, desktop, pacotes, serviços) | 144 | 50.529 | — |
| `auditoria/` (evidência de execuções antigas; nenhum runner) | 38 | 2.372 | 0 |
| — dos quais fora de qualquer runner, somando as linhas acima: 38 de `auditoria/`, 1 de `restaurant-os/docs/reviews/` e 5 órfãos de produto | 44 | 3.310 | 0 |

Classificação final (critério na §3; cada arquivo tem `class`, `kind`, `why`, `verdict` no JSON):

| classe | arquivos | linhas | o que significa |
|---|---:|---:|---|
| **A** executa comportamento | 1.547 | 588.234 | renderiza/chama código real ou toca Postgres/Redis |
| **B** contrato textual com invariante real | 60 | 15.870 | medido (contraste WCAG, cascata CSS, bytes), regra global de árvore, governança do gate, congelamento por hash |
| **C** contrato textual que fixa a forma do código | 100 | 18.080 | não executa nenhuma função de produto e afirma regex/substring da fonte |
| **D** só-mock tautológico | 0 arquivos inteiros (ver §8) | — | a tautologia existe em casos isolados, não em arquivos |
| **E** morto/redundante | 44 arquivos (+ casos redundantes, §9) | 3.310 | nenhum runner os executa |

Conclusões que os números sustentam:

1. **O problema é localizado, não generalizado.** Em `apps/web`+`apps/menu`, 196 dos 665 arquivos não executam *nenhuma* função de produto (medido por cobertura V8 por arquivo, §2). Desses, 41 guardam invariantes reais (B) e 63 fazem execução indireta (motor CSS, compilação em teste); **92 são contratos textuais puros que fixam forma (C)**. Na API, contratos textuais são raros (8 arquivos). O resto é teste de comportamento.
2. **Os contratos C custam manutenção, não tempo de CI.** Somam 22,8 s de 1.346 s (1,7%) do tempo por arquivo do front; a média é 0,25 s/arquivo contra 2,4 s/arquivo dos testes de comportamento. Remover todos os C economiza pouco tempo; o ganho real é deixar de editar teste a cada refatoração e deixar de ter vermelho falso.
3. **Eles quebram com refatoração inofensiva — e isso está acontecendo agora.** Em `HEAD` o gate requerido está **vermelho** em 8 arquivos/14 casos, todos de contrato textual, regra global de CSS ou catraca; nenhum aponta bug de runtime (§5). Os C são editados 1,89 vez/arquivo (10,1 por mil linhas) contra 0,84 (3,7/kloc) dos testes que só executam; 11% das edições de C são "re-fixação" (trocar a regex para a nova grafia, sem caso novo) contra 2% nos testes de comportamento (§6). Nas três refatorações inofensivas que apliquei, o contrato quebrou; nos três bugs reais equivalentes, passou (§7).
4. **A justificativa original deixou de valer.** O próprio repositório registra: "o contrato é textual porque o repositório não monta componente em teste" (`sinapse-chat-css-contract.test.mjs`, criado em 02/09). O harness que monta componente React com jsdom (`test-support/component-harness.mjs`) entrou em 05/09. Antes dele nasceram 66 dos 92 C; depois, o time já passou a escrever comportamento (370 arquivos A novos contra 26 C).
5. **Mock tautológico não é o problema da API; lacuna é.** Só 24 dos 741 specs unitários têm alguma asserção que ecoa o valor do mock, e em nenhum ela domina o arquivo. A mutação ([`mutacao.md`](mutacao.md)) matou 24 de 35 mutantes; os 11 sobreviventes são defeitos reais que **nenhum** teste pega (estorno duplo, subtotal do pedido sem quantidade, fronteira "pago exato", carrinho com 200 unidades, botão de pagar parte já quitada…). Nenhum mutante foi morto só por contrato textual C; 3 só pela integração com Postgres. Ou seja: o que falta é teste de comportamento nas áreas críticas, e o que sobra é texto fixado.

## 2. Método

Tudo é reprodutível a partir do `HEAD` acima; os números de tempo foram medidos numa máquina compartilhada com carga 2–10 em 4 CPUs (valem como **proporção**, não como absoluto).

1. **Inventário.** `git ls-files` com `*.test.{mjs,cjs,ts}`, `*.spec.ts`, `*.e2e-spec.ts`: 1.751 arquivos. Para cada um: runner real (lido de `jest-*.json`, `package.json`, `scripts/gate-local.mjs`, `check-frontend-contracts.mjs`, `release-verify.mjs`), etapa do gate que o executa, linhas, casos (estáticos e executados).
2. **Execução e tempo.**
   - `web` e `menu`: suíte inteira do jeito do gate (`check-frontend-contracts.mjs --build-only/--test-only`; web 4.321 casos em 295 s, menu 1.478 em 81 s) **e** cada arquivo isolado num `node --test` próprio com repórter JSON (tempo de parede por arquivo, resultado por caso).
   - API unit: `jest --config test/jest-unit.json --json` (741 suítes, 10.688 casos, 92 s com 2 workers; todos verdes, nenhum `skip`).
   - Integração (Postgres real): suíte inteira do `jest-integration.json` (145 suítes, 1.187 casos, todos verdes, 635 s somados) e a e2e (13 suítes, todas verdes), em bancos descartáveis `mawall_test_tc_tv12_*` — o `assertIsolatedTestDatabase` do repositório exige o prefixo `mawall_test_` e vários specs exigem `schema=public`, então o `tc_` da convenção da máquina vem logo depois do prefixo obrigatório. Banco migrado uma vez e clonado por `CREATE DATABASE … TEMPLATE` para cada rodada; todos apagados no fim. (Uma primeira tentativa com schema separado num banco `tc_*` deu 48 suítes vermelhas por ambiente e foi descartada.)
   - `scripts/tests` e `apps/desktop`: tempo medido no passe de cobertura (superestimado; marcado `runtimeMeasuredWithCoverage` no JSON).
3. **Executa ou só lê? (o critério decisivo).** Cada arquivo de `web`, `menu`, `scripts/tests` e `apps/desktop` rodou de novo, isolado, com `NODE_V8_COVERAGE` e um pré-carregamento que intercepta `fs.readFile*`. Do resultado saem, por arquivo: `execFns` (funções de produto realmente executadas — o topo de módulo não conta, então importar um catálogo de i18n não vira "execução"), `execFiles`, e `textFiles` (fontes de produto lidas como texto **sem** passar pelo carregador do harness). Isso substitui a suspeita por medida: um arquivo com `execFns = 0` não roda nenhuma linha de função do produto.
4. **Divisão por caso de teste.** Análise estática de cada `test()/it()`: o corpo usa a variável lida como texto, o símbolo importado do produto, ou os dois. Usada para medir a parte textual dos arquivos mistos.
5. **B ou C.** Para os arquivos sem execução: B quando há sinal decisivo de invariante — mede uma grandeza (contraste WCAG/luminância, bytes, cascata CSS avaliada por motor), varre a árvore inteira com uma regra global, confere paridade entre idiomas, governa o próprio gate/workflow, ou congela bytes por SHA-256 —; senão C. Pesam contra: regex com forma de código (JSX, nome de variável local, chamada), recorte da fonte entre marcadores, regex sobre prosa de comentário.
6. **Validação manual.** Duas amostras determinísticas (a cada n-ésimo arquivo, ordem alfabética) lidas por inteiro: 25 arquivos C e 11 B. Concordância ≈ 80% em C e ≈ 82% em B. Os erros em C foram 3 arquivos que deveriam ser B (paridade de tokens, AST do TypeScript) e 2 que executavam código e foram corrigidos pela regra "arquivo que executa qualquer produto é A". **Por isso o plano exige leitura humana de cada arquivo antes de apagar** (ver `plano-remocao.md`).
7. **História (git).** 1.369 commits (`--no-merges`, renomeações seguidas). Para cada arquivo: commits, criação, modificações, modificações junto com a fonte que ele referencia, modificações só de teste, e o **tipo de cada edição** (diff `-U0`): *re-fixação* (só linhas de asserção trocadas, nenhum caso novo), *extensão* (casos novos), *poda*, *misto*.
8. **Mutação** nas áreas críticas — método e matriz em [`mutacao.md`](mutacao.md).
9. **Prova de fragilidade** (item 3c): edições reais aplicadas na árvore, teste executado, edição desfeita — §7.

## 3. Definições usadas

- **A — executa comportamento.** `kind` diz como: `execucao` (importa/monta e chama), `misto-execucao` (executa e também lê alguma fonte como texto, minoria dos casos), `misto-texto` (a maioria dos casos é textual, mas o arquivo executa produto — mantido como A por conservadorismo; só os casos textuais são candidatos), `execucao-de-motor` (compila a fonte num helper e executa), `execucao-por-recorte` (recorta trecho do `.tsx`, transpila e executa — executa de verdade, mas quebra com refatoração), `db` (Postgres/Redis reais).
- **B — contrato textual com invariante difícil de expressar de outro jeito.** Subtipos em `signals.textSubclass`: `B-medido`, `B-regra-global`, `B-i18n`, `B-proibicao-seguranca`, `B-congelamento-por-hash`, `B-pontuacao`.
- **C — contrato textual que fixa forma.** `C-fixa-forma-do-codigo` (≥ 40% das regex têm forma de JSX/chamada/nome local) ou `C-fixa-texto`.
- **D — mock tautológico.** Afirma que o mock foi chamado/devolveu o que o próprio teste configurou. Decidido por mutação nas áreas críticas e por leitura (§8).
- **E — morto/redundante.** Nenhum runner executa; todos os casos pulados (nenhum encontrado); casos duplicados (§9).

## 4. Contagens por grupo e por área

Arquivos / linhas (ver `inventario.json` para o detalhe por arquivo):

| grupo | A | B | C | E | total | linhas | casos | tempo somado por arquivo |
|---|---|---|---|---|---:|---:|---:|---:|
| web | 387 / 117.895 | 37 / 10.568 | 86 / 16.778 | 1 / 37 | 511 | 145.278 | 4.321 | 1.072 s |
| menu | 144 / 39.595 | 4 / 2.021 | 6 / 432 | 0 | 154 | 42.048 | 1.478 | 274 s |
| api-unit | 733 / 260.639 | 5 / 1.294 | 3 / 225 | 2 / 440 | 743 | 262.598 | 10.688 | 176 s |
| api-db (integração/e2e/Redis) | 161 / 122.669 | 0 | 0 | 0 | 161 | 122.669 | 1.187 (integração) | 635 s (integração) |
| scripts (`scripts/tests` + `scripts/lib`) | 69 / 27.101 | 12 / 1.860 | 1 / 45 | 2 / 278 | 84 | 29.284 | — | 45 s (com cobertura) |
| desktop | 13 / 3.492 | 2 / 127 | 3 / 398 | 0 | 18 | 4.017 | — | 4 s (com cobertura) |
| outros (db-backup, watchdog, pacotes) | 40 / 16.843 | 0 | 1 / 202 | 1 / 183 | 42 | 17.228 | — | — |
| auditoria/docs | 0 | 0 | 0 | 38 / 2.372 | 38 | 2.372 | 0 | 0 |

(Os números de B/C de web e menu incluem os arquivos já reclassificados após a validação manual; os totais da tabela do §1 são os mesmos.)

Áreas críticas (por pasta na API e por nome no front):

| área | A | B | C | E |
|---|---:|---:|---:|---:|
| pagamentos/estornos | 138 | 2 | 15 | 0 |
| pedidos | 110 | 0 | 5 | 0 |
| auth/tenant | 117 | 1 | 9 | 1 |
| contas/caixa | 61 | 2 | 4 | 0 |

Custo por classe no front (web+menu):

| classe | arquivos | casos | tempo somado | média por arquivo |
|---|---:|---:|---:|---:|
| A | 531 | 4.794 | 1.288,8 s | 2,4 s |
| B | 41 | 422 | 34,5 s | 0,84 s |
| C | 92 | 583 | 22,8 s | 0,25 s |

## 5. O gate está vermelho em `HEAD` — e só por contrato textual/catraca

Medido isolando cada arquivo (a falha de `delivery-run-dock.behavior` que apareceu na suíte inteira **não** reproduz isolada: é intermitente sob carga, não regressão).

| arquivo | classe | casos | causa |
|---|---|---:|---|
| `apps/web/src/lib/platform-provisioning-contract.test.mjs` | A (misto) | 2 | o PR #420 (Beta.8) trocou `tenantsQuery.isLoading ?`/`isError ?` por `tenantsRead.loading ?`/`failed ?`. A ordem carregando → erro → vazio, que é o invariante, **continua idêntica**. Além disso o marcador de fim do recorte (`ranking.map((c) => (`) não existe desde 30/08 (`12ae1f91`): o `slice` virou "até o fim do arquivo" e o contrato passou um mês afirmando sobre um trecho que não era o que dizia. |
| `apps/web/src/lib/entregas-nao-falham-em-silencio.contract.test.mjs` | C | 2 | o #420 trocou `useDeliveryClock(clock, true)` por `projectLiveClock(clock, …)` na linha pendente — otimização para não re-renderizar a cada segundo. A espera continua vindo de `placedAt` (o próprio comentário do código diz isso); a regex não acha mais o nome antigo. |
| `apps/web/src/lib/shell-auth-visual-contract.test.mjs` | C | 2 | redesenho do Login V5 (`7f3fc8c4`, `4fe796a9`) trocou o CSS; a regex procura `height: 100dvh`. |
| `apps/web/src/lib/css-style-cost-contract.test.mjs` | B | 4 | `login.css` novo usa `::selection` e `*` escopados — regra global de custo de estilo (lint de CSS). |
| `apps/web/src/lib/panel-typography-rem-contract.test.mjs` | B | 1 | `login.css` fixa `font-size` em px — regra real de acessibilidade (zoom de fonte). |
| `apps/web/src/lib/dead-stylesheet-contract.test.mjs` | B | 1 | `platform-console-contrast.test.mjs` passou a medir uma folha (`auth/must-change-password.css`) que o app não importa mais: um contrato de contratos. |
| `apps/web/src/lib/servidor-pronto-tela-faltando.test.mjs` | A (misto) | 1 | `SetPasswordPage.tsx` passou a montar fora do escopo de tokens (efeito do Login V5). |
| `scripts/tests/token-adoption-eol.test.mjs` | A | 1 | a baseline de bytes de CSS (407.398) não bate com a árvore (404.746) depois do Login V5: catraca a re-ancorar. |

Leitura: das 14 falhas, 4 vêm de refatorações sem mudança de comportamento (texto fixado pegando grafia: `platform-provisioning` e `entregas-nao-falham`), 6 são regras globais de CSS/acessibilidade que fazem o que prometem (B) e 4 são efeito do redesenho do login sobre contratos textuais, mistos e catracas. **Nenhuma** delas é um bug de dinheiro, pedido, autenticação ou tenant. O commit do Login V5 ainda editou 5 contratos para acompanhar o redesenho (`auth-error-message`, `login-ilustracao-cabe-na-tela.contract`, `platform-credential-handoff-ui`, `privileged-password-policy`, `shell-auth-visual-contract`) e deixou estes vermelhos.

## 6. Evidência de história (git)

Por classe, só arquivos de `web`+`menu` (o diff de cada edição foi classificado):

| classe / tipo | arquivos | edições por arquivo | edições por mil linhas | % de edições que são re-fixação |
|---|---:|---:|---:|---:|
| A / só executa (`execucao`) | 189 | 0,84 | 3,73 | 2% |
| A / `misto-execucao` | 252 | 1,63 | 4,64 | 8% |
| A / `misto-texto` | 27 | 3,04 | 8,02 | 12% |
| A / `execucao-de-motor` | 61 | 1,00 | 3,74 | 8% |
| B | 41 | 2,10 | 6,83 | 19% |
| **C** | **92** | **1,89** | **10,11** | **11%** |
| API unit (referência) | 743 | 2,13 | 6,02 | 2% |
| API banco (referência) | 161 | 2,31 | 3,03 | 1% |

(B também é re-fixado com frequência: as regras globais de CSS/i18n acompanham cada folha nova — é o custo de manter regra de lint como teste, e o motivo da fase 4 do plano.)

Em 148 das 177 modificações de arquivos C, o mesmo commit alterou a fonte que o contrato lê: o teste foi editado **junto** com o código, não antes dele (não há como um texto fixado "pegar" a mudança que o próprio commit acompanha). Dois exemplos de re-fixação pura:

- `4a99be45` (feat storefront): passar `AbortSignal` a quatro funções de `api.ts` obrigou reescrever **cinco** regex de `storefront-hours-contract.test.mjs` (`/openingHours\(token: string\) \{…\{ token \},/` virou `/openingHours\(\s*token: string,\s*signal\?: AbortSignal,?\s*\) …\{ token, signal \},/`). Nenhum caso novo; o comportamento testado é o mesmo.
- `172dd0d8` (Entregas V3): acrescentar `!d.attemptEndedAt` à guarda de baixa obrigou reescrever a regex que fixava a expressão booleana inteira em `operational-rbac-contract.test.mjs`.

Limite honesto: o git não diz quando um teste *pegou* uma regressão (a falha vive no CI, não no histórico). A pergunta "este teste já pegou bug?" é respondida indiretamente pela mutação.

## 7. Prova de fragilidade dos contratos C (item 3c)

Cada edição foi aplicada na árvore, os testes foram executados e a edição foi desfeita (conferido com `git status` limpo). "Testes executados" = todo arquivo do web que, no passe de cobertura, executou ou leu como texto o arquivo editado, ou cita o nome dele — inclusive os testes de comportamento que montam a tela. `dead-stylesheet-contract` aparece vermelho em todas as rodadas porque já está vermelho em `HEAD` (§5) e foi descontado.

| # | contrato C | edição | tipo | testes executados | reprovaram |
|---|---|---|---|---:|---|
| 1a | `apps/web/src/lib/waiter-checkout-safety-contract.test.mjs` | renomear o parâmetro `request` → `splitRequest` no `mutationFn` de `splitBill` (`WaiterCheckout.tsx`, 3 linhas) | refatoração inofensiva | 24 | **2 casos** do contrato: `The input did not match the regular expression /api\.splitBill\(token \?\? "", bill\.id, request\)/` e `/if \(demoMode\)[\s\S]*?demoSplitBill\(bill, request\)/` |
| 1b | idem | `hasPaymentHistory`: `bill.paidCents > 0 \|\| payments.length > 0 \|\| …` vira `&&` — a divisão da conta continua liberada depois de um pagamento parcial | **bug real de dinheiro** | 24 | **nenhum** — a regex `/bill\.paidCents > 0[\s\S]*?bill\.payments\?\.length[\s\S]*?split\.payments\?\.length/` continua casando; o teste de comportamento do checkout que monta a tela (`waiter-checkout-receipt.behavior`) não cobre a trava |
| 2a | `apps/web/src/lib/refund-provider-contract.test.mjs` | corrigir a acentuação da mensagem do servidor: `'…estorno total da cobranca.'` → `'…da cobrança.'` (`refund-intent.service.ts`) | refatoração inofensiva (texto ao usuário) | 1 web + 136 specs da API relacionados | **1 caso** do contrato (`/O piloto aceita somente estorno total da cobranca\./`); os 136 specs da API relacionados pelo import passam. (O congelamento `services/api/src/public-store/payment-rail-freeze.spec.ts`, B, hasheia a pasta `payments/` inteira e reprova esta edição e a 2b — por desenho, sem distinguir refatoração de bug.) |
| 2b | idem | `if (requestedAmount !== preflight.amountCents)` → `>`: o piloto passa a aceitar estorno **parcial** | **bug real de dinheiro** | 1 web + 136 specs da API | **nenhum**: o contrato só confere que a frase existe; nenhum spec unitário relacionado prova a recusa (medido também como mutante P3: além do congelamento por hash, só `pix-charge-lifecycle.integration.spec.ts` — Postgres real — pegou) |
| 3a | `apps/web/src/lib/kds-undo-contract.test.mjs` | renomear o ref `pendingCount` → `pendingCountRef` em `KdsSection.tsx` (convenção de nome de ref) | refatoração inofensiva | 22 | **1 caso** do contrato (`/pendingCount\.current > 0/`) |
| 3b | idem | apagar `event.preventDefault(); event.returnValue = "";` do `beforeunload` do KDS integrado — a página sai em silêncio com conclusão pendente | **bug real de pedido** | 22 (5 de comportamento: `kds-focus`, `kds-card-props`, `section-portal-retention`, `dashboard-kept-scope`, `orders-reactivation-period`) | **nenhum**: o contrato só confere que `addEventListener("beforeunload"` e `pendingCount.current > 0` existem |

O padrão é o mesmo nos três: o contrato reprova quando muda a **grafia** e passa quando muda o **comportamento**. Ele fixa nomes e a presença de trechos, não o resultado. Os três casos "b" são exatamente os defeitos que os comentários desses contratos dizem estar protegendo.

## 8. Classe D (mock tautológico)

**Nenhum arquivo inteiro é D.** A evidência:

- **Estática.** Procurei, em todos os specs, o padrão `mockResolvedValue(X)` / `mockReturnValue(X)` seguido de `expect(…).toBe/toEqual(X)` com o mesmo identificador (o teste afirma o que ele mesmo configurou). Aparece em 24 dos 741 specs unitários, sempre como minoria das asserções do arquivo. Exemplo puro de caso tautológico: `services/api/src/integrations/integrations-connection-test.controller.spec.ts`, caso "returns the health result of a successful check as-is" (o mock devolve `health`, o teste afirma que o controller devolveu `health`); no mesmo arquivo, o caso vizinho prova algo real (o tenant/filial vêm do JWT). Arquivos com muitos mocks e maioria de `toHaveBeenCalledWith` (51 arquivos, ≥ 10 mocks e ≥ 50% das asserções de chamada) foram lidos por amostragem: em geral testam lógica de interação (debounce, ordem de efeitos, filtro de `tenantId` na consulta), não ecoam o mock.
- **Mutação, no módulo dono.** Para cada mutante da API, o spec com o mesmo nome do arquivo mutado (o "teste unitário daquele módulo"):

| spec do módulo | mutantes do próprio módulo | mortos | perfil |
|---|---|---|---|
| `bills/received-payment.spec.ts` | B1, B2 | 2/2 | função pura, 0 mocks |
| `bills/bill-payment-authority.spec.ts` | B3 | 1/1 | 0 mocks |
| `bills/bill-financial-floor.spec.ts` | B4 | 0/1 | 2 asserções; não testa a fronteira de 1 centavo |
| `bills/bills.service.spec.ts` | B5 | 0/1 | 1.877 linhas, 142 mocks; não testa o segundo estorno |
| `cash-registers/cash-authority.spec.ts` | C1 | 1/1 | 0 mocks |
| `cash-registers/cash-registers.service.spec.ts` | C3, C4, C5, C6 | 2/4 | 31 mocks; C3 e C5 só a integração pegou |
| `orders/orders.service.spec.ts` | O1, O2, O3, O4 | 0/4 | 1.663 linhas, 126 mocks; testa outros fluxos (rascunho, listagem, `addItems`) |
| `orders/modifier-selection.spec.ts` | O5, O6 | 2/2 | 0 mocks |
| `payments/payment-charges.service.spec.ts` | P1, P2 | 1/2 | 18 mocks |
| `payments/refund-intent.service.spec.ts` | P3 | 0/1 | 25 mocks; não testa estorno parcial |
| `auth/guards/permission.guard.spec.ts` | A2, A3 | 0/2 | 62 linhas, 2 casos; não testa `authVersion` nem várias permissões |
| `database/tenant-guard.extension.spec.ts` | T1, T2, T3 | 3/3 | 53 mocks, mas cada caso mira uma regra |

O padrão é nítido: **specs de função pura sem mock mataram 6 dos 7 mutantes do seu módulo (escapou a fronteira de 1 centavo, que não tem caso); os specs de serviço com 100+ mocks (`bills.service`, `orders.service`) mataram 0 de 5.** Isso não prova tautologia (eles testam outras funções do mesmo serviço), mas mostra onde está o risco: confiança dada por um arquivo grande que não cobre a regra de dinheiro. A resposta não é remover esses specs, e sim escrever o caso que falta (ou movê-lo para a integração). A lista completa de arquivos que rodaram contra mutantes da própria área sem matar nenhum (135, a maioria de `public-store`, que exercita outro caminho de pedido) está em `mutacao.md`.

## 9. Mortos e redundantes (E)

**Fora de qualquer runner (44 arquivos, 3.310 linhas):**

- 38 em `auditoria/loja-app-v5/**` e 1 em `restaurant-os/docs/reviews/**`: evidência de execuções passadas (ferramentas de release das ondas), não teste de produto. Não rodam em lugar nenhum e não devem contar como cobertura.
- 5 órfãos dentro do produto, que testam código **vivo** e nunca rodam:
  - `restaurant-os/apps/web/src/components/integrations/legacy-cursor-page.test.mjs` — testa `normalizeLegacyCursorPage`, usado por `IntegrationManagementCenter.tsx`; o glob do web é `./src/lib/*.test.mjs`, então o arquivo nunca entrou.
  - `restaurant-os/services/api/test/atomic-jest-reporter.test.mjs` e `db-suite-runtime.test.mjs` — testam o executor da suíte de banco (o mesmo que protege a integração). Nenhum script os chama.
  - `restaurant-os/scripts/lib/bench-report.test.mjs`, `heap-snapshot-summary.test.mjs` — `check:recovery-contract` só olha `scripts/tests/*.test.mjs`.
  Decisão recomendada: **ligar** os três primeiros ao gate (custo ~1 s, protegem código vivo) e apagar ou ligar os dois de `scripts/lib`. Fora do gate mas vivo (não é E): `apps/web/src/lib/testing/delivery-fixtures.test.mjs` roda em `bench:delivery:fixtures`. Ninguém foi pulado: nenhum arquivo tem todos os casos em `skip`/`todo` (web, menu e API unit medidos).

**Casos redundantes dentro de arquivos vivos:**

- **Paridade de catálogos.** 100 casos em 58 arquivos do web afirmam que "a chave nova existe nos DOIS catálogos". O `en-US.ts` é tipado como `TranslationResource = typeof ptBR`, então o `typecheck do front` (etapa do gate) já reprova chave faltando ou sobrando no núcleo; e `catalog-core-parts-contract.test.mjs` (B) confere "cada parte existe nos dois idiomas com as mesmas chaves". Restam 9 das 26 partes `en-US.*.ts` sem tipo: tipá-las torna esses 100 casos redundantes por construção.
- **Asserções repetidas.** 112 regex (≥ 25 caracteres) aparecem idênticas em 2+ arquivos (114 arquivos envolvidos; o maior, `entregas-nao-falham-em-silencio.contract`, repete 9); 31 títulos de teste se repetem entre arquivos do mesmo app (ex.: "toda superfície com brasa tem a regra que a acende, e vice-versa" em 4 arquivos; "AA nos dois temas" em 3 medidores de contraste com o mesmo medidor copiado).

## 10. Candidatos à remoção (C), com justificativa

`verdict` no JSON separa quatro destinos. Os 100 arquivos C:

| destino | arquivos | linhas | casos | tempo somado |
|---|---:|---:|---:|---:|
| remover — a fonte que ele lê já é executada por testes A | 16 | 4.374 | 121 | 4,1 s |
| remover ou converter (avaliar; área não crítica) | 22 | 3.437 | 107 | 4,7 s |
| **converter** em teste de comportamento antes de remover (dinheiro, pedido, auth/tenant, segurança) | 61 | 10.067 | 363 | 14,8 s |
| manter até desacoplar (`services/db-backup/test/deployment-contract.test.mjs`, lista explícita de `test:db-backup`/`release-verify`) | 1 | 202 | — | — |

Principais candidatos à **remoção direta** (fase 1 do plano), ordenados por custo de manutenção:

| arquivo | linhas | casos | edições | por quê |
|---|---:|---:|---:|---|
| `apps/web/src/lib/entregas-nao-falham-em-silencio.contract.test.mjs` | 2.593 | 66 | 25 | 337 regex, 260 com forma de código; vermelho em `HEAD` por renomeação de hook; 14 das 26 fontes que lê já são executadas por testes A; o mais editado de todos |
| `apps/web/src/lib/storefront-hours-contract.test.mjs` | 268 | 9 | 3 | fixa assinaturas de `api.ts` (re-fixado inteiro em `4a99be45`); `storefront-*.behavior` executa as mesmas fontes |
| `apps/web/src/lib/floor-control-accessibility.test.mjs` | 220 | 6 | 4 | fixa `role=`/`aria-checked={…}` no JSX; o comportamento de foco/teclado se prova montando (harness) |
| `apps/web/src/lib/o-degrau-de-cima-nao-tapa-a-banda.contract.test.mjs` | 227 | 5 | 0 | fixa posições de CSS por recorte; sem medida |
| `apps/web/src/lib/http-error-boundary-contract.test.mjs` | 54 | 3 | 2 | 4 das 6 fontes já executadas por testes A |
| `apps/web/src/lib/honest-error-surfaces-contract.test.mjs` | 88 | 4 | 0 | 6 das 8 fontes já executadas por testes A |
| `apps/web/src/lib/modifier-pause-contract.test.mjs` | 83 | 4 | 0 | fixa `className="modifier-option-open"` |
| `apps/web/src/lib/fast-refresh-lint-contract.test.mjs` | 72 | 2 | 0 | o `orcamento de lint do front` já exige `react-refresh/only-export-components` em nível 2 |
| `apps/web/src/lib/a-barra-tem-um-dono-so.contract.test.mjs` | 103 | 4 | 0 | fontes já executadas por testes A |
| `apps/web/src/lib/floor-map-performance-contract.test.mjs` | 70 | 4 | 1 | fixa forma de memoização; desempenho se mede com contador de render (`testing/render-counter.mjs` já existe) |
| `apps/web/src/lib/delivery-map-loading.test.mjs` | 83 | 2 | 1 | fonte já executada por teste A |
| `apps/web/src/lib/integration-provider-capability-contract.test.mjs` | 127 | 4 | 1 | fonte já executada por teste A |
| `apps/web/src/lib/o-valor-do-recolher-e-final.contract.test.mjs` | 51 | 3 | 0 | fonte já executada por teste A |
| `apps/menu/error-boundary-contract.test.mjs` | 40 | 2 | 0 | fonte já executada por teste A do menu |
| `apps/menu/src/first-paint.behavior.test.ts` | 83 | 3 | 1 | apesar do nome, não executa produto: só regex |
| `apps/desktop/test/package.test.cjs` | 212 | — | 7 | regex sobre `package.json`/scripts de empacotamento; 3 re-fixações |

Os 22 "avaliar" (lista completa no JSON) incluem `sinapse-command-center-contract` (507 l), `ui-accessibility-contract` (227 l, 57 regex, 36 com forma de código), `print-theme-contract`, `boot-shell-experience-contract`, `production-motion-performance`, `legacy-dialogs-contract`, `salao-3d-desempenho-e-tema.contract`, `alerts-bell-motion-contract`, `waiter-legibility-contract`, `floor-map-concurrency-contract`, `uma-coluna-de-estado-so.contract`, `a-pilula-tem-um-dono-so.contract`, `waiter-floor-visibility-contract`, `floor-object-types`, `mesas-diretorio-rola.contract`, `entregas-memo-estavel.contract`, `ai-mode-ceiling-contract`, `smoothness-tab-close`, `release.test.cjs` (desktop), `operational-snapshot-short-index.contract.spec.ts` e `impact-rollup-contract.spec.ts` (API).

## 11. A CONVERTER (não remover sem substituto)

São C porque não executam nada, mas guardam regras de negócio que valem um teste de comportamento. Os de maior valor (lista completa: `verdict = converter-em-teste-de-comportamento`):

| arquivo | invariante que precisa sobreviver | como provar por comportamento |
|---|---|---|
| `apps/web/src/lib/waiter-checkout-safety-contract.test.mjs` | divisão trava depois de qualquer pagamento; demo não chama mutação real | montar `WaiterCheckout` no harness com conta paga parcialmente e afirmar o botão/erro (§7 mostra que a regex não pega `||`→`&&`) |
| `apps/web/src/lib/refund-provider-contract.test.mjs` | front e servidor concordam em provedores/estados estornáveis; piloto só estorna total | constante compartilhada em `packages/contracts` + spec do `refund-intent.service` (§7) |
| `apps/web/src/lib/kds-undo-contract.test.mjs` | saída protegida com ação pendente no KDS integrado | montar `KdsSection`, disparar `beforeunload` e afirmar `defaultPrevented` (§7) |
| `apps/menu/order-transaction-contract.test.mjs` | o marco durável da tentativa é gravado antes de qualquer byte de rede | harness com `api.placeOrderSnapshot` espionado e `writeOrderTransaction` falhando |
| `apps/menu/pix-resume-contract.test.mjs` | o QR do servidor sobrescreve a memória da aba | montar a tela com sessão antiga e resposta nova |
| `apps/web/src/lib/cash-blind-count-contract.test.mjs` | o esperado da gaveta só aparece depois de revelar | montar a contagem cega e procurar o valor no DOM antes/depois |
| `apps/web/src/lib/identity-action-security-contract.test.mjs` | link de identidade consumido do fragmento e apagado da URL; sem referrer | montar `SetPasswordPage` em jsdom e afirmar `history.replaceState` / meta referrer |
| `apps/web/src/lib/settlement-reconciliation-panel-contract.test.mjs`, `point-terminal-panel-contract.test.mjs`, `point-terminal-unpair-contract.test.mjs`, `payment-account-panel-contract.test.mjs`, `estorno-morto-tem-botao.test.mjs`, `trilho-de-pagamento.contract.test.mjs`, `overview-payment-methods-contract.test.mjs`, `reports-payment-methods-contract.test.mjs`, `table-payment-method-labels.test.mjs` | regras de dinheiro na UI | harness + fixtures de `api` (padrão de `cash-receipts.behavior.test.mjs`) |
| `apps/web/src/lib/operational-rbac-contract.test.mjs`, `floor-map-authority-ui-contract.test.mjs`, `waiter-amount-authority-contract.test.mjs`, `support-session-contract.test.mjs`, `mfa-panel-contract.test.mjs`, `shell-auth-visual-contract.test.mjs` | autoridade/sessão | testar `section-access.js`/`waiter-app-access.js` (já executáveis) e montar o painel |
| `apps/web/src/lib/order-alarm-contract.test.mjs`, `pedidos-cabe-no-dedo.contract.test.mjs`, `orders-screen-floors-contract.test.mjs` | pedidos | harness |

E 29 arquivos A `misto-texto` (10.481 linhas, 305 casos) — os casos que executam ficam; os casos textuais seguem a mesma regra (ex.: `conta-o-que-falta-entrar.contract.test.mjs` tem 345 regex ao lado de testes reais de `bill-queue.ts`).

## 12. A MANTER, e por quê

1. **Toda a integração/e2e com banco real (161 arquivos, A/db).** São os únicos que provam concorrência, `CHECK`/trigger, isolamento de tenant e idempotência no Postgres; a mutação mostra o que só eles pegam (ver `mutacao.md`).
2. **Os 60 B.** Subtipos e exemplos:
   - `B-medido` (16): `accent-ink-contrast`, `catalog-publication-contrast`, `personal-data-contrast`, `platform-console-contrast`, `waiter-counter-contrast` (contraste WCAG calculado sobre os tokens); `o-foco-e-um-anel-so-em-pedidos-vender-e-conta.contract`, `rightmost-bucket.behavior`, `pure-tag-buckets.behavior` (cascata/seletor avaliados); `panel-entry-css-contract` (bytes); `touch-targets-contract` (alvo de toque).
   - `B-regra-global` (31): `api-routes-exist-contract` (toda rota do cliente existe num controller), `catalog-core-parts-contract`, `panel-typography-rem-contract`, `ios-zoom-on-focus-contract`, `react-router-exposure-contract`, `dead-stylesheet-contract`, `css-style-cost-contract`, `bill-close-single-writer.spec.ts`, `onda3-online-migrations.contract.spec.ts`, `delivery-v3-dispatched-readers`, `release-capability-inventory`. 28 deles são candidatos a virar regra de lint (ESLint/stylelint) — manter a proteção, mudar o veículo.
   - Governança do gate (`B-pontuacao`/`texto-config`): `gate-local-*`, `ci-release-coverage`, `go-promotion-*`, `watchdog-release-tag-workflow`, `rollback-deploy-guidance`, `gate-local-api-lint-contract`, `firefox-smoke-contract`. Protegem o oráculo; não tocar sem trocar o oráculo junto.
   - `B-congelamento-por-hash` (3): `services/api/src/public-store/payment-rail-freeze.spec.ts`, `apps/menu/payment-rail-freeze.test.mjs`, `scripts/tests/go-promotion-producer-workflows.test.mjs` — quebram com qualquer mudança **por desenho**; têm data de validade (fim da campanha), não valor permanente.
3. **Os 31 arquivos que mataram mutantes** (lista em `mutacao.md`), em especial os que pegaram defeito que nenhum outro pegou: `salon-journey.integration.spec.ts` (C3), `cash-adjustment-signed-amount.integration.spec.ts` (C5), `order-cancel-active-charge.integration.spec.ts` (O3), `pix-charge-lifecycle.integration.spec.ts` (P3), `checkout-rules.test.ts` (M1–M3), `cash-receipts.behavior.test.mjs` (W1), `modifier-selection.spec.ts` (O5, O6), `tenant-guard.extension.spec.ts` + `tenant-guard.integration.spec.ts` (T1–T3).
4. **Todo arquivo com `hardReference`** no JSON (185 arquivos — 145 pela lista manual `testMatch` da integração e 40 por outras referências: listas explícitas de `test:db-backup`, `release-verify.mjs`, `drill-migration-convergence-local.mjs`, testes lidos por outros testes) até a referência ser trocada no mesmo commit.

## 13. Acoplamento com o gate (resumo; detalhe no plano)

| etapa de `gate:local -- --required` | runner / seleção | arquivos | A/B/C/D/E | o que quebra se apagar |
|---|---|---:|---|---|
| contratos do front | `apps/web` `node --test ./src/lib/*.test.mjs` (glob) | 509 | 386/37/86/0/0 | nada no gate (glob); ver referências cruzadas no plano |
| contratos da vitrine pública | `apps/menu` 4 globs | 154 | 144/4/6/0/0 | `apps/menu/performance-budget.test.mjs` é chamado por nome em `release-verify.mjs` |
| unitários da API | `jest-unit.json` (regex + `testPathIgnorePatterns` de 6 projeções) | 741 | 733/5/3/0/0 | `check-integration-specs-registered` exige que todo `*.spec.ts` esteja em alguma suíte viva; `check-spec-emit` compila todos |
| integração (Postgres real) | `jest-integration.json` — **lista manual** `testMatch` | 145 | 145/0/0/0/0 | apagar o arquivo sem tirar do `testMatch` reprova `check-integration-specs-registered` |
| contratos de recovery/release | `node --test scripts/tests/*.test.mjs` | 81 | 68/12/1/0/0 | `delivery-evidence-clock.test.mjs` lê 3 testes do web por caminho |
| contratos de backup e restore | lista explícita em `test:db-backup` | 11 | 10/0/1/0/0 | lista em `package.json` + `release-verify.mjs` + `release-verifier-coverage.test.mjs` |
| contrato do watchdog externo | `run-unit-tests.mjs` (todos `*.test.mjs` não-runtime) + vitest | 19 | 19/0/0/0/0 | lista em `release-verify.mjs` + `release-verifier-coverage.test.mjs` |
| contrato do monitor sintético | 1 arquivo | 1 | 1/0/0/0/0 | `release-verify.mjs` |
| app desktop | `node --test test/*.test.cjs` | 18 | 13/2/3/0/0 | `gate-local-desktop-stage.test.mjs` exige ≥ 1 arquivo |
| pacotes (contracts, api-client, help-catalog, money-core, offline-sync) | por pacote | 8 | 8/0/0/0/0 | scripts `test` dos pacotes citam arquivos por nome |
| só CI (`full-quality`): e2e, Kafka inbox, DLQ (Redis), quota (Redis) | listas próprias | 17 | 17/0/0/0/0 | `run-db-suite.mjs` só aceita as configs conhecidas |

Orçamentos de lint (`services/api/scripts/lint-budget.mjs`, `apps/web/scripts/lint-budget.mjs`) contam diagnósticos **inclusive em teste** e são tetos (`count ≤ limite`): apagar teste não quebra, mas libera folga silenciosa — o plano manda baixar o teto no mesmo PR.

## 14. Limites desta análise

- A classificação B/C é heurística com ≈ 80% de concordância numa amostra lida; erro mais perigoso é um B classificado como C. Nenhuma remoção deve ser automática.
- Cobertura V8 não enxerga código executado via `data:` URL ou `vm` sem `filename`; esses casos foram tratados por detecção estática (`execucao-por-recorte`, `execucao-de-motor`).
- Tempo medido sob carga de outras sessões: use as proporções.
- A mutação cobre 35 mutantes em 29 funções de 4 áreas, não o sistema; um teste que não matou nenhum mutante desta amostra pode matar outro defeito.
