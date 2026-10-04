# Correções da Loja App v5 (02 e 03/10/2026): índice da pasta

Esta pasta guarda os relatórios, os recibos, as revisões e o design da campanha de correções que nasceu
da análise de 01/10. As ondas R0, R1+R2, R3 e R4 estão na `main` e em produção desde 03/10, e o app do
Mac veio logo depois. A onda curta de fechamento, **R5, está em andamento** (seção "Fechamento e R5").

- **Estado medido e o que falta:** topo de [../CONTINUAR-LOJA-APP-V5.md](../CONTINUAR-LOJA-APP-V5.md).
- **Decisões do dono:** o topo do CONTINUAR e o fim de [../09-plan-v1.md](../09-plan-v1.md) (seção "Decisões supervenientes").
- **Convenções:** todo texto em LF. Os recibos `.txt` são a saída crua do comando, quase sempre com `exit=`
  e o horário de Brasília no fim. Os `.json` são o relatório da própria ferramenta.

## Relatórios, em ordem (um por linha)

### Ponto de partida: a análise de 01/10

- [RELATORIO-ANALISE-MAIN-2026-10-01.md](../analise-20261001/RELATORIO-ANALISE-MAIN-2026-10-01.md): análise da `main` que o Codex mesclou (#399–#409). Achados X1–X24 e m1–m40, decisões Rel. D1–D12 e plano (§9).
- Anexos da análise, na mesma pasta: [A](../analise-20261001/A-pagamento.md) pagamento, [B](../analise-20261001/B-backend-seguranca.md) backend e segurança, [C](../analise-20261001/C-fidelidade-loja.md) fidelidade da loja, [D](../analise-20261001/D-engenharia-loja.md) engenharia da loja, [E](../analise-20261001/E-aba-loja-publica.md) aba Loja pública, [F](../analise-20261001/F-origem-processo.md) origem e processo, [V loja](../analise-20261001/V-loja-admin.md) e [V pagamento](../analise-20261001/V-pagamento-backend-processo.md) (verificações adversariais).

### R0: PR #410, `1e567491`, 02/10 07:05 UTC

- [r0-gate.md](r0-gate.md): integrador, 1ª prova. Vermelho por dois itens que dependiam de decisão; nenhum defeito de código da onda.
- [r0-review-security.md](r0-review-security.md): revisão de segurança. 2 major e 12 minor (IP real, ponte assinada, `TRUST_PROXY`, admissão do canário).
- [r0-review-payment.md](r0-review-payment.md): revisão de pagamento. Aprovado, com F1–F5.
- [r0-review-ux.md](r0-review-ux.md): revisão de UX do cupom. 4 major e 12 minor; sondas em `ux-probe/`.
- [r0-final.md](r0-final.md): **relatório final da R0**. Cupom do cliente novo provado (8/8), correções das 3 revisões, teto do JS (D7) e ordem das variáveis na Railway.
- [aviso-privacidade-v2026-10-02.md](aviso-privacidade-v2026-10-02.md): texto do aviso de privacidade versão `2026-10-02` (Rel. D2), redigido na R0 e implementado na R1.

### R1+R2: PR #411, `8a4c7355`, 03/10 03:22 UTC

- [design-aba/00-brief.md](design-aba/00-brief.md): brief de design da aba nova e inventário dos campos que não podem sumir (feito em paralelo à R0).
- [design-aba/judge-craft.md](design-aba/judge-craft.md): juiz de acabamento dos 3 protótipos. Vencedor: P2 "Cockpit".
- [design-aba/judge-owner.md](design-aba/judge-owner.md): juiz com a lente do dono. Vencedor: P3 "Monte sua loja".
- [design-aba/final/SPEC.md](design-aba/final/SPEC.md): **lei da R2**. Esqueleto do P2, linguagem do P3 e prévia do P1.
- [design-aba/final/index.html](design-aba/final/index.html): **lei visual da R2**, o protótipo final navegável (abre sem servidor).
- [r2-A-handoff.md](r2-A-handoff.md): R2, onda 0, agente A. Fundação da aba (casca, 7 destinos, paginador apagado).
- [r2-A2-handoff.md](r2-A2-handoff.md): R2, onda 1, agente A. Início, primeira vez, índice, celular e o caso `settings-storefront` do gate.
- [r2-B-handoff.md](r2-B-handoff.md): R2, onda 1, agente B. Aparência, Cardápio, Pedidos e entrega, Pagamentos, Avançado.
- [r2-C-handoff.md](r2-C-handoff.md): R2, onda 1, agente C. Clientes e promoções e a prévia de 15 telas.
- [r1r2-gate.md](r1r2-gate.md): integrador da R1+R2. Vermelho só pelo teto do JS (793 B acima); bancada desenho × real com 32 estados.
- [r1r2-review-security.md](r1r2-review-security.md): revisão de segurança. 1 bloqueador ("Excluir minha conta" alcançava pedidos de terceiros pelo telefone).
- [r1r2-review-payment.md](r1r2-review-payment.md): revisão de pagamento. Aprovado, com 1 major de painel e 6 minor.
- [r1r2-review-fidelity.md](r1r2-review-fidelity.md): fidelidade e UX da aba. 1 bloqueador (cartão do quadro só abria pelo título) e 5 major.
- [r1r2-review-store-ux.md](r1r2-review-store-ux.md): UX da loja do cliente. Sem bloqueador, 7 major.
- [r1r2-final.md](r1r2-final.md): **relatório final da R1+R2**. Correções das 4 revisões, gate 53/53, o que a Railway precisava e o que ficou com o dono (§6).

### R3: PR #412, `93533cfd`, 03/10 10:39 UTC

- [r3-plan.md](r3-plan.md): plano da R3 (02/10), com a matriz de cobertura dos achados (§5.2) e o adendo das decisões do dono e do P0 do cartão.
- [r3-polish.md](r3-polish.md): "no máximo duas linhas, botão sem aperto", os 4 estados que o dono fotografou, antes e depois.
- [admin-sinapse-off.md](admin-sinapse-off.md): painel. Botão flutuante "Pergunte à Sinapse" desligado e paginador da prévia centrado.
- [r3-gate.md](r3-gate.md): integrador da R3. Gate 53/53, INP do checkout de 248–272 ms para 32–56 ms, bancada contra a lei.
- [r3-review-payment.md](r3-review-payment.md): revisão de pagamento. Aprovado, 4 minor.
- [r3-review-ux.md](r3-review-ux.md): revisão de desenho e UX. 1 bloqueador (recusa do emissor em 3–4 linhas).
- [r3-review-engineering.md](r3-review-engineering.md): revisão de engenharia e segurança. Sem bloqueador.
- [r3-final.md](r3-final.md): **relatório final da R3**. Correções das revisões, bytes, provas e o que ficou para a R4 e para o dono.
- [r3-review-payment-final.md](r3-review-payment-final.md): revisão final de pagamento. Aprovado com 4 notas, nenhuma toca dinheiro.

### R4: PR #413, `215a0044`, 03/10 21:47 UTC

- [r4-review-ux.md](r4-review-ux.md): revisão de UX do código dos agentes. 4 major e 9 minor (Clube padrão em 3 linhas, rodapé do cartão recusado).
- [r4-review-payment.md](r4-review-payment.md): revisão de pagamento dos agentes. Aprovado com 6 notas.
- [r4-gate.md](r4-gate.md): integrador da R4. k2 de ponta a ponta, gate de operações no celular consertado, pinos para revisão.
- [r4-final.md](r4-final.md): **relatório final da R4**. Correções, prova final (53/53), JS 246.220 B contra o teto de 246.246, migração do agendamento.
- [r4-final-diff-checkout-e-cartao.diff](r4-final-diff-checkout-e-cartao.diff): o diff do checkout e do cartão entregue à revisão final de pagamento.
- [r4-review-payment-final.md](r4-review-payment-final.md): revisão final de pagamento. Aprovado com 5 notas, 0 bloqueador.
- [r4-admin-regressoes/index.html](r4-admin-regressoes/index.html): pacote "Para você decidir" com as 4 mudanças do painel. O dono respondeu "Aceito as 4".
- [r4-baseline-painel.md](r4-baseline-painel.md): baseline estrutural do painel regravada no contêiner Linux. Gate do painel com 0 regressão nos dois temas.

### App do Mac: PR #414, `c5dbbc63`, 03/10 21:51 UTC, e a /baixar (siteMaWall PR #2)

- [port.md](../../desktop-mac-20261003/port.md): porte do app desktop para o Mac (menus, Dock, impressão pelo CUPS). 115/115 testes, 22/22 mutações.
- [build.md](../../desktop-mac-20261003/build.md): build no Docker Linux, assinatura ad-hoc, publicação no R2 (links, bytes e SHA-256).
- [site.md](../../desktop-mac-20261003/site.md): página /baixar para Windows e Mac no repositório `siteMaWall`.
- [verify.md](../../desktop-mac-20261003/verify.md): verificação independente. Verde, com 3 correções de texto feitas antes do commit.

### Fechamento e R5 (03/10, R5 em andamento)

- [../FECHAMENTO-2026-10-03.md](../FECHAMENTO-2026-10-03.md): verificação final independente. Produção e downloads verdes, VERMELHO só pelos defeitos A1–A5 da galeria final.
- [../galeria-final/RELATORIO.md](../galeria-final/RELATORIO.md): galeria DoD20, 70 fotos. Achou A1–A5 em `c5dbbc63`; refeita inteira na árvore da R5, com os achados fechados (fotos de antes em `../galeria-final/antes-r5/`).
- [r5-repositorio.md](r5-repositorio.md): parte de repositório da R5. Recibos de #401–#409 versionados, lockfile do build do Mac, correções de documentação e chaves `storefrontV5` sem uso.
- [r5-loja.md](r5-loja.md): parte da loja da R5. A1–A5, 1j e 1y com antes e depois, a borda do cartão salvo, a guarda das duas linhas nas telas novas e o `delivery-pin-adjust` medido com o token.
- [r5-gate.md](r5-gate.md): integração da R5. Revisão de pagamento do diff do cartão salvo, repino da impressão da CSS medida, galeria DoD20 refeita na árvore da R5 e a prova única (`gate:local --required`, loja, painel no contêiner Linux, monitor sintético).
- [r5-review-payment.md](r5-review-payment.md) e [r5-review-ux.md](r5-review-ux.md): revisões independentes da R5. Pagamento aprova com notas; UX aprova com correções (2 maiores: Cupons a 200% e a linha "Cartão pronto para confirmar" com 3 linhas a 360 px).
- [r5-final.md](r5-final.md): fixer da R5. Os 2 maiores e os menores seguros da revisão de UX, o título neutro do expirado (N1 da revisão de pagamento), as guardas novas do gate, a galeria refeita e a prova final.

## Recibos e pastas (uma linha por família)

| Família | O que é |
| --- | --- |
| `r0-gate-*` | Rodada do integrador da R0 (02/10, ~00:00–02:00 de Brasília) |
| `r0-final-*` | Prova final da R0 (02/10, ~03:00–04:00) |
| `ux-probe/`, `r0-final-ux/` | Sonda de UX do cupom, antes e depois das correções da R0 |
| `r1r2-gate-*` | Rodada do integrador da R1+R2 (02/10, ~12:30–15:15) |
| `r1r2-final-*`, `r1r2-final-ux/` | Prova final da R1+R2 e a varredura de 390 estados da aba |
| `r2-A2-*`, `r2-A2-shots/`, `r2-B-shots/`, `r2-harness*/` | Recibos e bancadas dos agentes A, B e C da R2 |
| `r2-bench/` | Aba real nos mesmos estados das fotos do desenho (tabela do `r1r2-gate.md` §5) |
| `r1-review-ux/`, `r2-review-ux/` | Sondas e capturas das revisões de UX da R1+R2 |
| `design-aba/proto-1/`, `proto-2/`, `proto-3/` | Os 3 protótipos da aba, com capturas (não versionados até 03/10) |
| `design-aba/final/shots/` | Capturas do desenho final, a lei visual (lista no histórico abaixo, §7.1) |
| `r3-gate-*`, `r3-harness/`, `r3-B/`, `r3-bench/`, `r3-c-bench/` | Integração da R3 e bancadas dos agentes |
| `r3-polish/` | Antes e depois dos 4 estados do dono, a 360 e 390 px |
| `r3-review-ux/` | Capturas da revisão de UX da R3 |
| `r3-final-*`, `r3-final-shots/` | Prova final da R3 |
| `admin-sinapse-off/` | Provas e capturas do botão da Sinapse desligado |
| `r4-loja-*`, `r4-loja-shots/`, `r4-loja-final-shots/` | Agente da loja na R4 |
| `r4-admin/` | Agente do painel na R4 (contador de linhas, capturas) |
| `r4-review-ux/` | Capturas da revisão de UX da R4 |
| `r4-gate-*`, `r4-gate-shots/` | Integração da R4 |
| `r4-final-*`, `r4-final-shots/`, `r4-final-pacote/` | Prova final da R4 e o topo do pacote para o dono |
| `r4-n1/`, `r4-n1-*`, `r4-n1-shots/` | Prova do endurecimento N1 (causa malformada nunca vira FAILED) |
| `r4-baseline-painel/` | Gravação e verificação da baseline do painel, e a comparação com o pacote |
| `r4-merge-gate-local.txt`, `r4-merge-gate-local-etapas52-53.txt` | `gate:local` da árvore de merge da R4: etapas 1–51 numa rodada; 52 (integração 1.187/1.187) e 53 (conta nova) à parte, depois de queda de energia |
| `r5-repositorio-*` | Provas da parte de repositório da R5: testes do desktop, `npm ci` no contêiner, testes do painel, i18n e checagem de links |
| `r5-loja-*`, `r5-loja-shots/`, `r5-loja-antes-depois/` | Agente da loja na R5: antes (`c5dbbc63`) e depois de cada achado, as 100 capturas dos estados de mensagem e o `delivery-pin-adjust` |
| `r5-gate-*`, `r5-gate-shots/`, `r5-gate-ferramentas/` | Integração da R5: a prova única, a medida das linhas no celular, as capturas dos estados de mensagem e os scripts da rodada |
| `r5-review-ux/` | Revisão de UX da R5: 112 capturas, os JSON da sonda e `sonda-ux.mjs` |
| `r5-final-*`, `r5-final-shots/`, `r5-final-ux/`, `r5-final-ferramentas/` | Fixer da R5: a prova final, o "antes" das guardas novas em `c5dbbc63`, a medida das linhas no celular, a sonda de UX no build final e os scripts da rodada |
| `../galeria-final/antes-r5/` | Fotos da galeria em `c5dbbc63` das telas que a R5 mudou, e os manifestos daquela rodada |
| `../recibos-codex-401-409/` | Recibos dos PRs #401–#409, trazidos do workspace do Codex na R5 (README com um PR por linha) |

---

## [HISTÓRICO — superado em 03/10] Índice de 02/10, ~17:25 UTC

> **[OBSOLETO 03/10]** Retrato de 02/10, preservado como estava (só os títulos desceram um nível). A coluna
> "Git" diz o que estava versionado naquele dia; depois, os PRs #411 a #413 versionaram muito mais. Continuam
> úteis a descrição de cada recibo da R0 e da R1+R2 e a lista das capturas do desenho final (§7.1).
> Título original: "Correções da Loja App v5 (02/10/2026): índice da pasta".

Esta pasta guarda os recibos, as revisões e o design da campanha de correções aberta depois da
análise de 01/10. A análise é o `RELATORIO-ANALISE-MAIN-2026-10-01.md`, que está no scratchpad da
sessão `3af1ba94` e **ainda não foi versionado**.

- **Estado medido:** topo de `../CONTINUAR-LOJA-APP-V5.md`.
- **Decisões do dono:** fim de `../09-plan-v1.md`, seção "Decisões supervenientes".

**Como ler.**
1. `r0-final.md`: a onda R0, em produção desde 02/10 07:05 UTC.
2. `design-aba/final/SPEC.md` e `design-aba/final/index.html`: a lei visual da aba nova.
3. Os quatro `r2-*-handoff.md`.
4. `r1r2-gate.md`: o relatório do integrador da R1+R2.

A prova da R1+R2 está **em andamento**: o integrador fechou (`r1r2-gate.md`) e faltam as 4 revisões
e o corretor. Ainda vão aparecer aqui as revisões (`r2-review-ux/`, `r1-review-ux/` e os relatórios
de segurança e pagamento), o relatório do corretor (`r1r2-f…`) e o plano `r3-plan.md`, escrito em
paralelo a este índice. Esta listagem é de 02/10, ~17:25 UTC; arquivos novos podem surgir depois.

**Convenções.**
- **Coluna "Git":** `#410` = entrou no PR #410 (main `1e567491`). `—` = ainda não versionado em 02/10.
- **Recibos `.txt`:** saída crua do comando, quase sempre com `exit=` e o horário da máquina (Brasília) no fim.
- **Recibos `.json`:** o relatório da própria ferramenta.
- **Fim de linha:** todo texto em LF (`../.gitattributes`).

### 1. Relatórios e documentos

| Arquivo | Git | O que é |
| --- | --- | --- |
| `r0-final.md` | #410 | Relatório final da R0: veredito, cupom do cliente novo provado (8/8), correções das 3 revisões, achados recusados com motivo, congelamentos, gate, decisão do teto do JS (D7) e ordem das variáveis na Railway |
| `r0-gate.md` | #410 | Relatório do integrador da R0 (1ª prova, antes das revisões), com errata m6 no §2 |
| `r0-review-security.md` | #410 | Revisão de segurança da R0 (2 major, 12 minor): IP real, ponte assinada, `TRUST_PROXY`, admissão do canário |
| `r0-review-payment.md` | #410 | Revisão funcional de pagamento da R0: APROVADO, com os achados F1–F5 |
| `r0-review-ux.md` | #410 | Revisão de UX do cupom (4 major, 12 minor). Sondas em `ux-probe/` |
| `aviso-privacidade-v2026-10-02.md` | #410 | Texto do aviso de privacidade, versão `2026-10-02` (decisão Rel. D2). Implementado na R1 |
| `r1r2-gate.md` | — | Relatório do integrador da R1+R2. Veredito VERMELHO por um item desta onda: o teto do JS, 793 B acima. O X16 e a baseline do painel já existiam. Também traz: contrato c1–c7 conferido (c2 corrigido), bancada desenho × real com 32 estados, gates e o que fica aberto |
| `r2-A-handoff.md` | — | R2, Onda 0: fundação da aba nova (casca, 7 destinos, 32 painéis provisórios, paginador apagado). Passagem do agente A para B e C |
| `r2-A2-handoff.md` | — | R2, Onda 1, agente A: Início, jornada da primeira vez, índice "Todas as configurações", celular, caso `settings-storefront` |
| `r2-B-handoff.md` | — | R2, Onda 1, agente B: Aparência, Cardápio na loja, Pedidos e entrega, Pagamentos, Avançado |
| `r2-C-handoff.md` | — | R2, Onda 1, agente C: Clientes e promoções e a prévia de 15 telas |
| `README.md` | — | Este índice (onda R4) |

### 2. Recibos da R0: prova final (02/10, ~03:00–04:00 de Brasília)

| Arquivo | Git | O que é |
| --- | --- | --- |
| `r0-final-gate-local.txt` | #410 | `gate:local --required` 52/53 em 34,1 min. Único vermelho: teto do JS (251.401 > 246.525 B). Virou 53/53 com o teto temporário (D7, decisão do orquestrador) |
| `r0-final-workflow-lint-docker.txt` | #410 | Lint de workflows pelo opt-in `WORKFLOW_LINT_DOCKER=1`, sem achados |
| `r0-final-api-focused.txt` | #410 | Suítes focadas da API: 21 suítes, 540 testes (segurança, preflight, canário, cupons, congelamento, cupom × pagamento online) |
| `r0-final-menu-focused.txt` | #410 | Testes focados da loja: 33/34. O único vermelho é o teto |
| `r0-final-js-budget.json` | #410 | O teto do JS pedaço a pedaço (Brotli Q11) |
| `r0-final-browser-progress.txt` | #410 | Resumo de saída dos 5 gates de navegador (beta, online e link público com exit 1 só pelo X16) |
| `r0-final-menu-browser-beta.txt` / `.json` | #410 | Gate de navegador da loja, perfil beta: 10/10 percursos, só o X16 (264 ms) |
| `r0-final-menu-browser-online.txt` / `.json` | #410 | Perfil com pagamento online: 14/14. Pix e cartão em celular e desktop, cartão com `tokenRequests = 1`. Só o X16 (272 ms) |
| `r0-final-menu-browser-public-link.txt` / `.json` | #410 | Perfil do link público: 16/16, com `coupon-applied`, `coupon-refused` e `voucher-on-delivery`. Só o X16 (248/264 ms) |
| `r0-final-menu-payment-recovery.txt` / `.json` | #410 | Recuperação de pagamento: PASS. Pix sem reload, Pix com reload e cartão com reload, sempre 1 pedido e 1 cobrança |
| `r0-final-coupon-journey.txt` / `.json` | #410 | Percurso do cupom do cliente novo: 8/8, inclusive `welcome-register-new-pix` |
| `r0-final-synthetic-monitor.txt` | #410 | Testes do monitor sintético: 24/24 |

### 3. Recibos da R0: rodada do integrador (02/10, ~00:00–02:00 de Brasília)

| Arquivo | Git | O que é |
| --- | --- | --- |
| `r0-gate-local-run1.txt` | — | 1ª rodada do `gate:local` (01/10 23:33 → 02/10 00:19): 3 vermelhos (lint de workflows travado, unitários da API, integração) |
| `r0-gate-local-run2.txt` | — | 2ª rodada (00:38–01:16): 2 vermelhos (lint de workflows travado, contratos da vitrine) |
| `r0-gate-step22-rerun.txt` | #410 | Etapa 22 (contratos de recovery/release) re-rodada sozinha: exit 0 |
| `r0-gate-api-recheck.txt` | #410 | Orçamento de lint da API re-rodado: dívida 880, PASS |
| `r0-gate-workflow-lint.txt` | #410 | Lint de workflows pelo caminho Docker do próprio gate, sem achados |
| `r0-gate-coupon-journey-head-6a7196bd.txt` / `.json` | #410 | Percurso do cupom no código **antigo** (`6a7196bd`): FALHA 7/7, prova de que o teste pega o defeito |
| `r0-gate-coupon-journey-now.txt` / `.json` | #410 | O mesmo percurso no código da R0: PASS 7/7 (o 8º caso, Pix, entrou depois) |
| `r0-gate-menu-build.txt` | #410 | Build da vitrine usado pelos gates do integrador |
| `r0-gate-menu-contracts.txt` | #410 | Contratos da vitrine: 1.388 passam, 1 falha (o teto) |
| `r0-gate-menu-browser-beta.txt` / `.json` | #410 | Gate de navegador beta do integrador |
| `r0-gate-menu-browser-beta-linux.txt` / `.json` | #410 | Gate beta no container Linux canônico: só o X16 em 390 (248 ms); em 360, 40 ms |
| `r0-gate-menu-browser-online.txt` / `.json` | #410 | Gate de navegador com pagamento online, rodada do integrador |
| `r0-gate-menu-browser-public-link.txt` / `.json` | #410 | Gate de navegador do link público, rodada do integrador |
| `r0-gate-menu-payment-recovery.txt` / `.json` | #410 | Recuperação de pagamento, rodada do integrador: PASS |
| `r0-gate-synthetic-monitor.txt` | #410 | Monitor sintético, rodada do integrador: exit 0 |

### 4. Recibos da R1+R2 (em prova; branch `fix/loja-v5-r1r2`, não commitada)

| Arquivo | Git | O que é |
| --- | --- | --- |
| `r1r2-gate-local-run1.txt` | — | 1ª rodada do `gate:local` (12:31–13:07): 3 vermelhos (recovery/release, orçamento de lint da API, contratos da vitrine) |
| `r1r2-gate-local.txt` | — | 2ª rodada (13:11–13:44): 52/53. Único vermelho: `JS TOTAL Brotli 253218 > 252425` |
| `r1r2-gate-menu-chunks-antes.txt` | — | Pedaços do JS da loja (Brotli), antes do corte da integração: 254.735 B somados pelo script |
| `r1r2-gate-menu-chunks-depois.txt` | — | Os mesmos pedaços depois do corte: 253.218 B |
| `r1r2-gate-browser-summary.txt` | — | Resumo de saída dos 9 gates de navegador da rodada (13:44–14:04) |
| `r1r2-gate-menu-browser-beta.txt` / `.json` | — | Gate da loja, perfil beta: só o X16 (248 ms) |
| `r1r2-gate-menu-browser-online.txt` / `.json` | — | Perfil com pagamento online: só o X16 (264 ms) |
| `r1r2-gate-menu-browser-public-link.txt` / `.json` | — | Perfil do link público: só o X16 (248–264 ms) |
| `r1r2-gate-menu-payment-recovery.txt` | — | Recuperação de pagamento: exit 0 |
| `r1r2-gate-menu-coupon-journey.txt` | — | Percurso do cupom: 8/8 |
| `r1r2-gate-menu-deploy-recovery.txt` | — | Recuperação de chunk depois de deploy (X13): 3/3 (`release-changed`, `release-changed-broken`, `same-release-transient`) |
| `r1r2-gate-courier-browser.txt` / `.json` | — | Gate de navegador do portal do motoboy: passed |
| `r1r2-gate-synthetic-monitor.txt` | — | Testes do monitor sintético: exit 0 |
| `r1r2-gate-web-browser-light.txt` | — | Gate de navegador do painel, claro: caso `settings-storefront` com 0 falha; 25 regressões estruturais em outras rotas |
| `r1r2-gate-web-browser-dark.txt` | — | O mesmo, escuro: as mesmas 25 |
| `r1r2-gate-web-browser-BASE-1e567491-light.txt` | — | Base `1e567491`, claro: as **mesmas** 25 regressões, ou seja, já existiam na main |
| `r1r2-gate-web-browser-BASE-1e567491-dark.txt` | — | Base `1e567491`, escuro: as mesmas 25 |
| `r1r2-gate-web-tests.txt` | — | Suíte de testes do painel: exit 0 |
| `r1r2-gate-web-typecheck-lint.txt` | — | Typecheck e orçamento de lint do painel: PASS |
| `r1r2-gate-web-frontend-contracts.txt` | — | Contratos de front-end do painel: exit 0 |
| `r1r2-gate-web-quality.txt` | — | `check-web-quality`: 7 gates verdes |

### 5. Recibos da R2, passo do agente A (Onda 1)

| Arquivo | Git | O que é |
| --- | --- | --- |
| `r2-A2-typecheck.txt` | — | Typecheck do painel no fim do passo |
| `r2-A2-lint.txt` | — | Orçamento de lint do painel: PASS |
| `r2-A2-web-build.txt` | — | Build do painel |
| `r2-A2-web-tests.txt` | — | Suíte de testes do painel |
| `r2-A2-frontend-contracts.txt` | — | Contratos de front-end: falhou por um arquivo apagado (`StorefrontChecklist.tsx`), a ser acertado na integração |
| `r2-A2-i18n-adoption.txt` | — | Adoção de i18n: sem regressão |
| `r2-A2-token-adoption.txt` | — | Adoção de tokens: FALHA naquele momento (hex em TSX 0 → 6) |
| `r2-A2-web-quality.txt` | — | `check-web-quality`: 2 de 5 vermelhos naquele momento (bundle, tokens) |
| `r2-A2-help-catalog.txt` | — | Catálogo de ajuda: estrutura completa |
| `r2-A2-gate-settings-light.txt` | — | Gate de navegador do painel, claro, com o caso novo: transbordo de gaveta no celular (corrigido depois pelo B) |
| `r2-A2-gate-settings-dark.txt` | — | O mesmo, escuro |

### 6. Pastas de sondas, bancadas e capturas

| Pasta / arquivo | Git | O que é |
| --- | --- | --- |
| `ux-probe/` | — | Sondas do revisor de UX da R0, **antes** das correções: 96 PNG em 390×844, claro e escuro, cenários A1–A4 e B1–B9 |
| `ux-probe/coupon-ux-probe.mjs` | — | Script da sonda (Chrome por CDP sobre a infra do gate de navegador da loja) |
| `ux-probe/probe-report-*.json` (6) | — | Logs por grupo de cenários, com o rastro de foco |
| `ux-probe/journey-rerun.json` | — | Re-execução do percurso do cupom feita pelo revisor |
| `r0-final-ux/` | — | A mesma sonda de UX rodada **depois** das correções da R0: 58 PNG (A1, B1–B5, B8, B9) |
| `r0-final-ux/coupon-ux-probe.mjs` | — | Cópia do script usada na re-execução |
| `r0-final-ux/probe-report-*.json` (2) | — | Logs da re-execução |
| `r2-harness/` | — | Bancada do agente A: monta o `StorefrontPanel` real com fixtures da loja Design (`main.tsx`, `vite.config.mjs`, `vite.a.config.mjs`, `shoot.mjs`, `shoot-a.mjs`, `design-public.json`) |
| `r2-harness/shots/` | — | 24 capturas da fundação + `report.json` (rolagem, corte, alvos, contraste) |
| `r2-harness-b/` | — | Bancada do agente B (`main.tsx`, `vite.config.mjs`, `design-public.json`) |
| `r2-B-shots/` | — | 29 capturas das áreas de B em 6 tamanhos, `measure-b.mjs` e `medidas.txt` (282 estados medidos) |
| `r2-harness-c/` | — | Bancada do agente C (`main.tsx`, `vite.config.mjs`, `shoot.mjs`, `design-public.json`) |
| `r2-harness-c/shots/` | — | 49 capturas de Clientes e promoções e da prévia (c01–c33 + quadros `g-*`) + `report.json` |
| `r2-A2-shots/` | — | 30 capturas do passo A2 (Início, índice, celular) + `report.json` |
| `r2-bench/` | — | Bancada do integrador, base da tabela desenho × real do `r1r2-gate.md` §5. A aba real é capturada nos mesmos estados das fotos do desenho: 32 `real-NN-*.png` + `zoom-20-boasvindas-presente-1440.png`. Junto: `capture-real.mjs`, `capture-real.json`, `capture-real.txt` (ok por estado) e `probe-stack.mjs`, a sonda que achou a folha cheia atrás das barras no celular. O `real-23b` citado no relatório não estava na pasta às 17:25 UTC |

### 7. Design da aba nova (`design-aba/`)

| Arquivo / pasta | Git | O que é |
| --- | --- | --- |
| `design-aba/00-brief.md` | — | Brief de design e inventário completo de campos da aba (o que não pode sumir) |
| `design-aba/proto-1/` | — | Protótipo 1, "Estúdio da Loja": edição clicando na prévia do celular. `index.html`, `README.md`, `src/` (fonte + `build.mjs`, `shoot.mjs`, `interact.mjs`), `assets/`, `fonts/`, `shots/` (52 PNG, `checks.json`, `interacoes.json`) |
| `design-aba/proto-2/` | — | Protótipo 2, "Cockpit": Início em 0 clique + quadro de cartões. `index.html`, `README.md`, `tools/` (fonte + bancada, captura, smoke), `img/`, `fonts/`, `shots/` (49 PNG, `bench-all.json`, `bench.json`, `bench.log`, `capture.log`, `smoke.log`) |
| `design-aba/proto-3/` | — | Protótipo 3, "Monte sua loja": jornada guiada. `index.html`, `README.md`, `qa-report.json`, `tools/` (`shoot.mjs`, `final.json`), `assets/`, `fonts/`, `shots/` (58 PNG) |
| `design-aba/judge-craft.md` | — | Juiz de acabamento: vencedor P2 (87,5), com enxertos e itens obrigatórios |
| `design-aba/judge-owner.md` | — | Juiz com a lente do dono: vencedor P3, com enxertos do P1 e do P2 |
| `design-aba/final/SPEC.md` | — | **Lei da R2:** esqueleto do P2, linguagem do P3 e prévia do P1. Layout, arquitetura, presente de boas-vindas, árvore de componentes, estados, i18n/CSS, acessibilidade, caso do gate, decisões (§12) e plano de 3 agentes |
| `design-aba/final/index.html` | — | **Lei visual da R2:** o protótipo final navegável, que abre sem servidor |
| `design-aba/final/fonts/`, `img/` | — | Fontes do painel e fotos da loja Design usadas pelo protótipo |
| `design-aba/final/tools/` | — | Fonte do protótipo (`src/`), `build.mjs`, `capture.mjs`, `bench.mjs` (base do caso `settings-storefront`), `gatevp.mjs`, `multi.mjs`, `pw.mjs` |
| `design-aba/final/shots/bench.json` | — | Bancada do desenho final: 696 estados, 0 rolagem, 0 corte, 0 alvo pequeno, 0 erro |
| `design-aba/final/shots/capture.json` | — | Registro das capturas abaixo |

#### 7.1 Capturas do desenho final (`design-aba/final/shots/`, a lei visual)

| Arquivo | Estado |
| --- | --- |
| `01-inicio-1440-claro.png` | Início, 1440, claro |
| `02-inicio-1440-escuro.png` | Início, 1440, escuro |
| `03-inicio-1280-claro.png` | Início, 1280, claro |
| `04-inicio-1280-escuro-fechada.png` | Início, 1280, escuro, loja fechada |
| `05-primeira-vez-1440.png` | Primeira vez (jornada), 1440 |
| `06-primeira-vez-1280-marca.png` | Primeira vez, passo da marca, 1280 |
| `07-fora-do-ar-1440.png` | Loja fora do ar |
| `08-pausada-1440.png` | Loja pausada |
| `09-tirar-do-ar-confirmacao-1440.png` | Confirmação de tirar do ar |
| `10-cupons-desligados-inicio-1440.png` | Início com cupons desligados na plataforma |
| `11-conta-exigida-fora-1280.png` | "Exigir conta" com o login fora do ar |
| `12-aparencia-quadro-1440.png` | Quadro da área Aparência |
| `13-cardapio-quadro-1280.png` | Quadro da área Cardápio na loja |
| `14-pedidos-quadro-1440.png` | Quadro da área Pedidos e entrega |
| `15-pagamentos-quadro-1280.png` | Quadro da área Pagamentos |
| `16-clientes-quadro-1440.png` | Quadro da área Clientes e promoções |
| `17-avancado-quadro-1280.png` | Quadro da área Avançado |
| `18-pedidos-confirmacao-entrega-1440.png` | Confirmação ao desligar a entrega |
| `20-boasvindas-presente-1440.png` | Presente de boas-vindas: o presente |
| `21-boasvindas-quem-ganha-1440.png` | Boas-vindas: quem ganha |
| `22-boasvindas-quem-ganha-sem-exigir-conta-1280.png` | Boas-vindas: quem ganha, sem "exigir conta" |
| `23-boasvindas-por-que-nao-ganhou-1440.png` | Boas-vindas: por que um visitante não ganhou |
| `24-boasvindas-testar-sacola-1280.png` | Boas-vindas: testar como cliente novo, sacola |
| `25-boasvindas-testar-criar-conta-1440.png` | Boas-vindas: testar, criar conta |
| `26-boasvindas-testar-enviado-1280.png` | Boas-vindas: testar, pedido enviado |
| `27-boasvindas-cliente-com-conta-1440.png` | Boas-vindas: cliente que já tem conta |
| `28-boasvindas-cupons-desligados-1280.png` | Boas-vindas com cupons desligados |
| `29-boasvindas-quem-ganha-escuro-1440.png` | Boas-vindas: quem ganha, escuro |
| `30-marca-fotos-1440.png` | Marca: logo e capa |
| `31-marca-nomes-estados-de-gravacao-1440.png` | Marca: nomes e estados de gravação |
| `32-sobre-erro-no-campo-1280.png` | Sobre a loja: erro no campo |
| `33-imagens-desligadas-1440.png` | Hospedagem de imagens desligada |
| `34-cor-teste-na-previa-1440.png` | Cor: testar na prévia |
| `35-horarios-linha-do-tempo-1280.png` | Horários: linha do tempo 0–24 h |
| `36-horarios-sabado-no-lugar-1280.png` | Horários: edição no lugar (sábado) |
| `37-como-recebe-1440.png` | Como o cliente recebe |
| `38-tempos-preparo-1280.png` | Tempos e valores: preparo |
| `39-mesas-qr-1440.png` | Mesas e QR |
| `40-pix-1280.png` | Pagamentos: Pix |
| `41-na-entrega-escuro-1440.png` | Pagamento na entrega, escuro |
| `42-banner-editor-imagem-1280.png` | Editor de banner com imagem |
| `43-cupons-lista-1440.png` | Lista de cupons |
| `44-cupom-editor-1280.png` | Editor de cupom |
| `45-clube-programa-frase-1440.png` | Clube: o programa em frase com lacunas |
| `46-clube-banner-editor-1440.png` | Clube: editor do banner |
| `47-clube-banner-cores-escuro-1280.png` | Clube: cores do banner, escuro |
| `48-conta-do-cliente-1440.png` | Conta do cliente |
| `49-protecao-modo-defensivo-1280.png` | Proteção: modo defensivo |
| `50-endereco-troca-irreversivel-1440.png` | Troca de endereço do link (irreversível) |
| `51-lgpd-apagar-1280.png` | LGPD: apagar dados de um cliente |
| `52-todas-as-configuracoes-1440.png` | Índice "Todas as configurações" |
| `53-todas-busca-troco-1280.png` | Índice: busca por "troco" |
| `54-clique-no-celular-1440.png` | Clique no celular para editar |
| `55-simular-fechada-1280.png` | Prévia: simular loja fechada |
| `56-simular-pausada-escuro-1440.png` | Prévia: simular loja pausada, escuro |
| `57-dados-longos-cardapio-1280.png` | Dados longos: cardápio |
| `58-dados-longos-cupons-1280.png` | Dados longos: cupons |
| `59-dados-longos-niveis-1280.png` | Dados longos: níveis do Clube |
| `60-confirmando-sessao-1280.png` | Confirmando a sessão |
| `61-falha-ao-carregar-1440.png` | Falha ao carregar |
| `70-celular-inicio-claro.png` | Celular (390): Início, claro |
| `71-celular-inicio-escuro.png` | Celular: Início, escuro |
| `72-celular-primeira-vez.png` | Celular: primeira vez |
| `73-celular-area-clientes.png` | Celular: área Clientes |
| `74-celular-boasvindas-quem-ganha.png` | Celular: boas-vindas, quem ganha |
| `75-celular-boasvindas-testar.png` | Celular: boas-vindas, testar |
| `76-celular-boasvindas-presente.png` | Celular: boas-vindas, presente |
| `77-celular-horarios.png` | Celular: horários |
| `78-celular-como-recebe-confirmacao.png` | Celular: como recebe, confirmação |
| `79-celular-previa.png` | Celular: prévia |
| `80-celular-todas-as-configuracoes.png` | Celular: índice |
| `81-celular-clube-banner.png` | Celular: banner do Clube |
| `82-celular-escuro-pagamentos.png` | Celular: pagamentos, escuro |
| `90-reflow-400-inicio.png` | Reflow WCAG 1.4.10: Início a 320×256, equivalente a 400 % de zoom |
