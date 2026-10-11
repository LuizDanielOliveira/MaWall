# Mutação nas áreas críticas (item 3b)

Data: 2026-10-10, `HEAD 17796c58`. Complementa [`classificacao.md`](classificacao.md); a matriz completa (mutante × arquivo de teste, com os casos que reprovaram) foi resumida aqui e o veredito por arquivo está em [`inventario.json`](inventario.json) no campo `mutation` (`ran` = de quantos mutantes o arquivo participou, `killed` = quais matou).

## Método

- **Ferramenta.** Não há Stryker nem outra ferramenta de mutação nas dependências (`package.json` de todos os pacotes conferidos). Usei mutantes **feitos à mão**, um por vez, sempre do mesmo jeito: troca exata de um trecho único (âncora conferida por linha), execução dos testes, restauração do arquivo e conferência com `git diff --quiet` antes do próximo. Uma rodada e2e interrompida à mão (ambiente errado) deixou o mutante A3 aplicado; ele foi restaurado com `git checkout` do arquivo, conferido, e a rodada refeita. A árvore terminou limpa.
- **Escolha dos mutantes.** 35 mutantes em 29 funções que decidem dinheiro, pedido, autoridade ou tenant: inversões de condição, fronteiras (`<`→`<=`, `>=`→`>`), sinais trocados, termo removido de uma soma, permissão trocada, filtro de tenant removido. Cada um corresponde a um defeito plausível — vários repetem bugs que os comentários do próprio código dizem já ter acontecido (ajuste jogado fora no recálculo do caixa, cobrança DISPUTED fora da trava do cancelamento, QR emitido acima do saldo, prova de step-up sem prazo).
- **Quais testes rodam contra cada mutante.**
  - API unit: todo spec cujo grafo de import alcança o arquivo mutado (`jest --findRelatedTests`) **mais** todo spec que lê o arquivo como texto (`readFileSync`). Um teste fora desse conjunto não tem como matar o mutante.
  - Integração (Postgres real, banco `mawall_test_tc_tv12_*` clonado de um template migrado — o prefixo `mawall_test_` é exigido pelo guard de banco de teste do próprio repositório): os specs relacionados pelo grafo de import **dentro das pastas da área** (bills/cash-registers/orders/payments/journey para contas e pedidos; payments/bills/public-store para pagamentos; auth/users/tenants para autoridade; database/tenants/users para o guard de tenant).
  - Front (`web`/`menu`): todo arquivo de teste do app que, no passe de cobertura, **executou** uma função do arquivo mutado ou o **leu como texto**, ou cita o nome dele. Assim contratos textuais e testes de comportamento concorrem nas mesmas condições.
- **Morte.** Um arquivo de teste "mata" um mutante quando passa na linha de base (`HEAD` sem mutação) e reprova com o mutante. Arquivos vermelhos na linha de base não contam.
- **Limites.** O gate também tem `typecheck`; nenhum mutante aqui muda tipo, então todos passariam no typecheck. Os mutantes de front não foram reconstruídos no `dist` (testes que só leem o bundle não os veem). A suíte e2e (só de CI) entrou apenas para os dois mutantes do `PermissionGuard` (A2, A3), que nenhum spec unitário ou de integração da área exercita; os demais mutantes não rodaram contra a e2e.

## Mutantes

35 mutantes em 29 funções. "Testes rodados" conta só arquivos verdes na linha de base. Morte por `payment-rail-freeze` (B, hash) é anotada mas não é prova de comportamento.

| id | área | arquivo | mutação | testes rodados (unit/int/front/e2e) | morto? | quem matou |
|---|---|---|---|---|---|---|
| B1 | contas/caixa | `bills/received-payment.ts` | PENDING passa a contar como dinheiro recebido | 161/19/0/0 | sim | `payment-charges.service.spec.ts` (unit, A), `cash-wallet.service.spec.ts` (unit, A), `received-payment.spec.ts` (unit, A), `bill-split-resume.integration.spec.ts` (int, A/db) |
| B2 | contas/caixa | `bills/received-payment.ts` | parte da divisao paga exatamente nao fica quitada (fronteira) | 161/19/0/0 | sim | `received-payment.spec.ts` (unit, A), `bill-split-resume.integration.spec.ts` (int, A/db) |
| B3 | auth/tenant | `bills/bill-payment-authority.ts` | cortesia deixa de exigir permissao propria (escalada) | 13/3/0/0 | sim | `bill-payment-authority.spec.ts` (unit, A), `journey-matrix.integration.spec.ts` (int, A/db) |
| B4 | contas/caixa | `bills/bill-financial-floor.ts` | piso total>=pago aceita 1 centavo abaixo | 163/17/0/0 | **não** | **ninguém** |
| B5 | pagamentos/estornos | `bills/bills.service.ts` | estorno ignora estornos anteriores (estorno duplo) | 159/16/0/0 | **não** | **ninguém** |
| C1 | auth/tenant | `cash-registers/cash-authority.ts` | saida de caixa exige so manage (escalada) | 12/3/0/0 | sim | `role-negative-authority.spec.ts` (unit, A), `cash-authority.spec.ts` (unit, A) |
| C2 | contas/caixa | `cash-registers/cash-custody.ts` | custodia aceita valor zero | 132/3/0/0 | **não** | **ninguém** |
| C3 | contas/caixa | `cash-registers/cash-registers.service.ts` | esperado do fechamento soma sangria em vez de subtrair | 17/7/0/0 | sim | `salon-journey.integration.spec.ts` (int, A/db) |
| C4 | contas/caixa | `cash-registers/cash-registers.service.ts` | resumo do caixa soma sangria em vez de subtrair | 17/7/0/0 | sim | `cash-registers.service.spec.ts` (unit, A), `cash-register-command.integration.spec.ts` (int, A/db) |
| C5 | contas/caixa | `cash-registers/cash-registers.service.ts` | recalculo de caixa fechado inverte sinal do ajuste | 17/7/0/0 | sim | `cash-adjustment-signed-amount.integration.spec.ts` (int, A/db) |
| C6 | contas/caixa | `cash-registers/cash-registers.service.ts` | fechar caixa com 1 conta pendente passa | 17/7/0/0 | sim | `cash-registers.service.spec.ts` (unit, A) |
| O1 | pedidos | `orders/orders.service.ts` | subtotal do pedido ignora quantidade | 47/8/0/0 | **não** | **ninguém** |
| O2 | pedidos | `orders/orders.service.ts` | conta paga exatamente fica PARTIALLY_PAID (fronteira) | 47/8/0/0 | **não** | **ninguém** |
| O3 | pedidos | `orders/orders.service.ts` | cancelamento ignora cobranca DISPUTED | 47/8/0/0 | sim | `order-cancel-active-charge.integration.spec.ts` (int, A/db) |
| O4 | pedidos | `orders/orders.service.ts` | busca de cobranca ativa no cancelamento sem tenantId | 47/8/0/0 | **não** | **ninguém** |
| O5 | pedidos | `orders/modifier-selection.ts` | meia-a-meia cobra a metade mais barata | 113/8/0/0 | sim | `builder-pricing.spec.ts` (unit, A), `modifier-selection.spec.ts` (unit, A) |
| O6 | pedidos | `orders/modifier-selection.ts` | grupo obrigatorio com minSelected 0 aceita nenhuma escolha | 113/8/0/0 | sim | `modifier-selection.spec.ts` (unit, A) |
| P1 | pagamentos/estornos | `payments/payment-charges.service.ts` | provedor pagou menos que o cobrado e passa | 110/15/0/0 | sim | `card-charge-lifecycle.spec.ts` (unit, A), `payment-rail-freeze.spec.ts` (unit, B), `pix-online-webhook.integration.spec.ts` (int, A/db) |
| P2 | pagamentos/estornos | `payments/payment-charges.service.ts` | QR cobra mais que o saldo da conta | 110/15/0/0 | sim | `payment-rail-freeze.spec.ts` (unit, B), `payment-charges.service.spec.ts` (unit, A) |
| P3 | pagamentos/estornos | `payments/refund-intent.service.ts` | estorno integrado aceita valor PARCIAL no piloto que so admite total | 138/17/0/0 | sim | `payment-rail-freeze.spec.ts` (unit, B), `pix-charge-lifecycle.integration.spec.ts` (int, A/db) |
| A1 | auth/tenant | `auth/account-lockout.ts` | bloqueio de conta uma tentativa depois (fronteira) | 71/1/0/0 | sim | `auth.service.lockout.spec.ts` (unit, A), `mfa.service.attempts.spec.ts` (unit, A) |
| A2 | auth/tenant | `guards/permission.guard.ts` | sessao revogada (authVersion) continua valendo | 57/0/0/13 | **não** | **ninguém** |
| A3 | auth/tenant | `guards/permission.guard.ts` | basta UMA das permissoes exigidas | 57/0/0/13 | sim | `delivery-run-receipt.e2e-spec.ts` (e2e, A/db), `sinapse-plan-dispatch.e2e-spec.ts` (e2e, A/db) |
| A4 | auth/tenant | `auth/step-up-proof.ts` | prova de step-up MFA nunca expira | 36/0/0/0 | sim | `step-up.guard.spec.ts` (unit, A), `financial-step-up-policy.service.spec.ts` (unit, A) |
| T1 | auth/tenant | `database/tenant-guard.extension.ts` | tenantId estrangeiro aninhado escapa da deteccao | 438/12/0/0 | sim | `tenant-guard.extension.spec.ts` (unit, A), `tenant-guard.integration.spec.ts` (int, A/db) |
| T2 | auth/tenant | `database/tenant-guard.extension.ts` | primeiro tenantId explicito nao e conferido | 438/12/0/0 | sim | `tenant-guard.extension.spec.ts` (unit, A), `tenant-guard.adapter-proof.spec.ts` (unit, A), `tenant-guard.integration.spec.ts` (int, A/db) |
| T3 | auth/tenant | `database/tenant-guard.extension.ts` | escrita em conjunto (updateMany/deleteMany) sem escopo de tenant | 438/12/0/0 | sim | `tenant-guard.extension.spec.ts` (unit, A), `tenant-guard.adapter-proof.spec.ts` (unit, A), `tenant-guard.integration.spec.ts` (int, A/db) |
| W1 | contas/caixa | `cash/cash-receipts.ts` | total de cartoes do caixa ignora cartao online | 0/0/16/0 | sim | `cash-receipts.behavior.test.mjs` (front, A) |
| W2 | contas/caixa | `table-action/table-action.utils.ts` | saldo da mesa ignora o que ja foi pago | 0/0/13/0 | **não** | **ninguém** |
| W3 | pedidos | `table-action/table-action.utils.ts` | total do pedido na mesa ignora quantidade (fallback) | 0/0/13/0 | **não** | **ninguém** |
| W4 | pagamentos/estornos | `table-action/PaymentPanel.tsx` | botao de pagar parte ja quitada fica habilitado | 0/0/19/0 | **não** | **ninguém** |
| M1 | pagamentos/estornos | `state/checkout-rules.ts` | troco: valor exato entregue e recusado (fronteira) | 0/0/9/0 | sim | `checkout-rules.test.ts` (front, A), `payment-rail-freeze.test.mjs` (front, B) |
| M2 | pagamentos/estornos | `state/checkout-rules.ts` | limite de troco 10x maior | 0/0/9/0 | sim | `checkout-rules.test.ts` (front, A), `payment-rail-freeze.test.mjs` (front, B) |
| M3 | pagamentos/estornos | `state/checkout-rules.ts` | limite de troco de retirada e entrega trocados | 0/0/9/0 | sim | `checkout-rules.test.ts` (front, A), `payment-rail-freeze.test.mjs` (front, B) |
| M4 | pedidos | `state/cart.ts` | carrinho aceita 200 unidades por linha | 0/0/62/0 | **não** | **ninguém** |

## Resultado

**24 de 35 mutantes mortos (69%).** Linhas de base: API unit 741/741 verdes, integração 145/145, e2e 13/13, menu 154/154; no web os 7 arquivos vermelhos em `HEAD` (§5 da classificação) foram descontados.

### Quem mata (um mutante pode ser morto por mais de um tipo de teste)

| tipo de teste | mutantes mortos | quais |
|---|---:|---|
| API unit (A) | 15 | B1, B2, B3, C1, C4, C6, O5, O6, P1, P2, A1, A4, T1, T2, T3 |
| integração com Postgres (A/db) | 12 | B1, B2, B3, C3, C4, C5, O3, P1, P3, T1, T2, T3 |
| e2e HTTP (A/db) | 1 | A3 |
| front, comportamento (A) | 4 | W1, M1, M2, M3 |
| congelamento por hash (B) | 6 | P1, P2, P3 (API), M1, M2, M3 (menu) — reprova **qualquer** mudança nos arquivos congelados, inclusive refatoração |
| contrato textual C | **0** | — |

- **Só a integração pegou:** C3 (esperado do fechamento soma a sangria — `salon-journey.integration`), C5 (recálculo do caixa fechado inverte o ajuste — `cash-adjustment-signed-amount.integration`), O3 (cancelamento ignora cobrança DISPUTED — `order-cancel-active-charge.integration`). E P3 (estorno parcial) só foi pego, fora do hash, por `pix-charge-lifecycle.integration`. São quatro defeitos de dinheiro que nenhum teste unitário com mock pegou.
- **Nenhum mutante foi morto só por contrato textual C.** Apenas 5 arquivos C chegaram a ler um arquivo mutado (os mutantes estão em módulos de regra, e os C leem sobretudo `.tsx`); a evidência direta sobre os C é a §7 da classificação (3 refatorações inofensivas quebram, 3 bugs reais passam).

### Taxa de morte por tipo de arquivo

| tipo | arquivos que rodaram contra ≥ 1 mutante | mataram ≥ 1 | execuções (arquivo × mutante) | mortes |
|---|---:|---:|---:|---:|
| API unit (A) | 455 | 16 | 3.169 | 23 |
| integração/e2e (A/db) | 57 | 11 | 266 | 14 |
| front comportamento (A) | 69 | 2 | 99 | 4 |
| B (API e front) | 15 | 2 | 53 | 6 |
| C (front) | 5 | 0 | 5 | 0 |

A taxa baixa da API unit vem da seleção: "relacionado pelo grafo de import" inclui centenas de specs que só importam o módulo de passagem (o guard de tenant é importado por 438 specs). O número que importa é o do módulo dono (tabela abaixo).

### O spec do próprio módulo mata os mutantes do módulo?

| spec do módulo | mutantes do módulo | mortos | perfil |
|---|---|---|---|
| `bills/received-payment.spec.ts` | B1, B2 | 2/2 | função pura, 0 mocks |
| `bills/bill-payment-authority.spec.ts` | B3 | 1/1 | 0 mocks |
| `bills/bill-financial-floor.spec.ts` | B4 | 0/1 | 2 asserções, sem a fronteira de 1 centavo |
| `bills/bills.service.spec.ts` | B5 | 0/1 | 1.877 linhas, 142 mocks |
| `cash-registers/cash-authority.spec.ts` | C1 | 1/1 | 0 mocks |
| `cash-registers/cash-registers.service.spec.ts` | C3–C6 | 2/4 | 31 mocks |
| `orders/orders.service.spec.ts` | O1–O4 | 0/4 | 1.663 linhas, 126 mocks |
| `orders/modifier-selection.spec.ts` | O5, O6 | 2/2 | 0 mocks |
| `payments/payment-charges.service.spec.ts` | P1, P2 | 1/2 | 18 mocks |
| `payments/refund-intent.service.spec.ts` | P3 | 0/1 | 25 mocks |
| `auth/guards/permission.guard.spec.ts` | A2, A3 | 0/2 | 2 casos |
| `database/tenant-guard.extension.spec.ts` | T1–T3 | 3/3 | 53 mocks, um caso por regra |

Specs de função pura sem mock: 6 de 7 mutantes do próprio módulo (o que escapou é a fronteira de 1 centavo, sem caso). Specs de serviço com 100+ mocks (`bills.service`, `orders.service`): 0 de 5. Lendo os specs que não mataram, nenhum é tautológico (afirmam fluxos reais de outras funções do serviço); o que falta é o **caso** da regra de dinheiro.

### Os 11 sobreviventes — defeitos que hoje nenhum teste pega

| id | defeito | por que ninguém pegou | prioridade |
|---|---|---|---|
| B5 | estorno ignora estornos anteriores (permite estorno duplo) | `cash-wallet-settlement.integration` testa estorno **maior que o pagamento**, não o segundo estorno que soma acima do saldo; `bills.service.spec` não cobre | **alta (dinheiro)** |
| O1 | subtotal do pedido direto ignora a quantidade | os casos de `orders.service.spec` cobrem `addItems`/rascunho; `create` não tem caso com quantidade > 1 afirmando subtotal | **alta (dinheiro)** |
| O2 | conta paga exatamente fica `PARTIALLY_PAID` | nenhuma fronteira `paid == total` em `recalculateBill` | alta |
| W4 | botão de pagar parte já quitada fica habilitado (`PaymentPanel.tsx`) | 19 arquivos web tocam o painel; nenhum monta a divisão com parte paga | alta |
| W2 | saldo da mesa ignora o que já foi pago (`getRemainingCents`) | 13 arquivos tocam `table-action.utils.ts`; nenhum afirma o saldo depois de pagamento parcial | alta |
| B4 | piso "total ≥ pago" aceita 1 centavo abaixo | `bill-financial-floor.spec` tem 2 asserções, nenhuma na fronteira | média |
| C2 | custódia aceita valor zero | sem caso de zero | média |
| M4 | carrinho aceita 200 unidades por linha (limite é 20) | 62 arquivos do menu tocam `cart.ts`; nenhum testa o teto | média |
| W3 | total do pedido na mesa ignora quantidade quando `totalCents` falta | ramo de fallback que os fixtures nunca exercitam — quase equivalente | baixa |
| O4 | busca de cobrança ativa no cancelamento sem `tenantId` | mascarado por defesa em profundidade: ids são UUID e a extensão de tenant (`withTenantScopedWhere`) já escopa a consulta — equivalente no sistema | baixa |
| A2 | `PermissionGuard` deixa de conferir `authVersion` | `JwtAuthGuard` já compara `payload.authVersion === authUser.authVersion` (`jwt-auth.guard.ts:218`); a e2e confirma que nada muda no HTTP — redundância, não lacuna | baixa |

Os 5 primeiros são os candidatos naturais aos testes de comportamento da fase 2 do plano: cada contrato textual convertido deve vir com o mutante correspondente morto.

### Arquivos que mataram mutantes (31)

Manter. Ordenados por mortes: `services/api/src/database/tenant-guard.extension.spec.ts` (T1–T3), `services/api/src/database/tenant-guard.integration.spec.ts` (T1–T3), `services/api/src/public-store/payment-rail-freeze.spec.ts` (P1–P3, por hash), `apps/menu/src/state/checkout-rules.test.ts` (M1–M3), `apps/menu/payment-rail-freeze.test.mjs` (M1–M3, por hash), `services/api/src/payments/payment-charges.service.spec.ts` (B1, P2), `services/api/src/bills/received-payment.spec.ts` (B1, B2), `services/api/src/bills/bill-split-resume.integration.spec.ts` (B1, B2), `services/api/src/cash-registers/cash-registers.service.spec.ts` (C4, C6), `services/api/src/orders/modifier-selection.spec.ts` (O5, O6), `services/api/src/database/tenant-guard.adapter-proof.spec.ts` (T2, T3), `services/api/test/delivery-run-receipt.e2e-spec.ts` e `services/api/test/sinapse-plan-dispatch.e2e-spec.ts` (A3), `services/api/src/auth/role-negative-authority.spec.ts` e `services/api/src/cash-registers/cash-authority.spec.ts` (C1), `services/api/src/bills/bill-payment-authority.spec.ts` e `services/api/src/journey/journey-matrix.integration.spec.ts` (B3), `services/api/src/cash-registers/cash-wallet.service.spec.ts` (B1), `services/api/src/payments/card-charge-lifecycle.spec.ts` e `services/api/src/payments/pix-online-webhook.integration.spec.ts` (P1), `services/api/src/payments/pix-charge-lifecycle.integration.spec.ts` (P3), `services/api/src/journey/salon-journey.integration.spec.ts` (C3), `services/api/src/cash-registers/cash-adjustment-signed-amount.integration.spec.ts` (C5), `services/api/src/cash-registers/cash-register-command.integration.spec.ts` (C4), `services/api/src/orders/builder-pricing.spec.ts` (O5), `services/api/src/orders/order-cancel-active-charge.integration.spec.ts` (O3), `services/api/src/auth/auth.service.lockout.spec.ts` e `services/api/src/auth/mfa.service.attempts.spec.ts` (A1), `services/api/src/auth/guards/step-up.guard.spec.ts` e `services/api/src/auth/financial-step-up-policy.service.spec.ts` (A4), `apps/web/src/lib/cash-receipts.behavior.test.mjs` (W1).

### Arquivos que não mataram nenhum mutante da própria área (135) — não são candidatos automáticos

135 arquivos de área crítica rodaram contra ≥ 1 mutante da sua área e não mataram nenhum. A distribuição explica por quê: 23 em `services/api/src/payments` e 29 em `services/api/src/public-store` (fluxo de pedido/pagamento do link público, outro caminho de código), 17 em `services/api/src/auth` (inventário de rotas, superfície de step-up — testes que importam o guard mas afirmam outra coisa), 21 de integração (`orders/order-cancel-*`, `payments/terminal-charge-lifecycle`, `cash-wallet-*`, `users/*`) que cobrem outras regras dos mesmos serviços, e 12 do front. Com 35 mutantes em 29 funções, "não matou nenhum" quer dizer "não exercita estas 29 funções", não "não vale nada". O campo `mutation` de cada arquivo no `inventario.json` traz `ran` e `killed` para quem quiser cruzar com a classificação; a remoção de um teste A não deve se apoiar só nisto.

### Reprodução

1. Banco de modelo: `CREATE DATABASE mawall_test_tc_tv12_template` + `prisma migrate deploy` com `DATABASE_URL=postgresql://…/mawall_test_tc_tv12_template?schema=public`.
2. Por mutante: trocar o trecho (âncora única, conferida por linha), `jest --config test/jest-unit.json --json --testPathPatterns <specs>`; `CREATE DATABASE mawall_test_tc_tv12_run_<id> TEMPLATE …` e `jest --config test/jest-integration.json --runInBand --forceExit --json --testPathPatterns <specs>` com as mesmas variáveis que `test/run-db-suite.mjs` define (`TEST_DATABASE_NAME`, `DB_SUITE_DATABASE_NAME`, monitores desligados, `REDIS_URL` vazio, sem `REDIS_HOST/PORT`); restaurar e conferir `git diff --quiet`.
3. Front: `node --test` por arquivo nos arquivos de `web`/`menu` que executaram, leram ou citam o arquivo mutado (lista tirada do passe de cobertura).
4. e2e (só A2/A3): `jest --config test/jest-e2e.json --runInBand --forceExit` com `SUPER_ADMIN_EMAILS=superadmin.e2e@mawall.invalid`.

Todos os bancos `mawall_test_tc_tv12_*` foram apagados no fim; a árvore terminou sem diferença (`git status` limpo fora de `auditoria/testes-valor-2026-10-10/`).

