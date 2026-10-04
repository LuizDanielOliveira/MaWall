# D — Engenharia da loja pública (`apps/menu`): qualidade, gates, desempenho e acessibilidade

Analista D, somente leitura. Worktree limpo `C:/Users/Luiz/Documents/GitHub/MaWall-analise-20261001`.
Data: 01/10/2026. Node portátil 22.23.3.

## 0. O que foi medido, e em qual SHA

- **Todas as medições foram feitas em `93a5a9d9`**, de 11:09 a 11:42 (-03:00): typecheck, suíte, build hermético, contratos e os dois perfis do gate de navegador. O recibo do build e os dois relatórios do gate registram `sourceSha 93a5a9d9cc95…`.
- **O orquestrador mudou o HEAD do worktree no meio do trabalho.** O reflog registra `11:46:51 checkout: moving from 93a5a9d9 to origin/main` (agora `6a7196bd`, "senha mínima de cinco caracteres"). Esse delta toca só `PasswordLogin.tsx`, `VerifiedAccountScreen.tsx`, os testes de senha e a API. Rodei a suíte do menu de novo em `6a7196bd`, e as **mesmas 6 falhas** se repetem (`# tests 1365 / pass 1359 / fail 6`). A segunda rodada mediu o orçamento sobre o `dist` gerado em 93a5a9d9. Como o delta só toca o chunk `LoginScreen`, a entrada não muda.
- **O build não reconstruiu o money-core.** `check-frontend-contracts.mjs --app=menu` chama `pnpm --filter … build`, cujo `prebuild` reconstrói o `money-core` dentro de `packages/money-core/dist`. Esse diretório é uma junction para o checkout do dono, onde outro agente estava trabalhando. Para não escrever lá, repliquei o passo `build()` do script num driver (`scratchpad/analise-20261001/d/build-menu.mjs`). Ele usa o mesmo `createHermeticViteBuildEnvironment`, o mesmo `candidateInputs` e o mesmo recibo, e roda `tsc -b`, `vite build` e `vite build --config vite.courier.config.ts` direto, sem o prebuild. Em seguida rodei o script oficial com `--test-only`, que **verificou o recibo** (commit, hash da fonte e hash do artefato) e rodou a suíte com `MENU_ARTIFACT_REQUIRED=1`.

| Verificação | Comando | Resultado |
|---|---|---|
| Typecheck | `node ../../node_modules/typescript/bin/tsc --noEmit -p tsconfig.json` | **PASSA** (exit 0, 8,8 s) |
| Suíte do menu | `node --test ./src/*.test.ts ./src/state/*.test.ts ./src/courier/*.test.ts ./*.test.mjs` (145 arquivos) | **FALHA**: `# tests 1360 # pass 1354 # fail 6` |
| Contratos de frontend | build hermético + `node ./scripts/check-frontend-contracts.mjs --app=menu --test-only` | **FALHA**: `[frontend-contracts:menu] FRONTEND_CONTRACT_TESTS_FAILED:1` (as mesmas 6) |
| Exposição de segredo | `node ./scripts/check-frontend-secret-exposure.mjs` | **PASSA**: `PASS frontend secret exposure: storefront e admin sem token secreto…sem source map.` (o `apps/web/dist` não foi reconstruído por mim, então a idade da metade admin é desconhecida) |
| Gate de navegador, perfil beta | `node ./scripts/check-menu-browser-quality.mjs --report=artifacts/menu-browser-quality/beta-analise.json` (PowerShell) | **FALHA**: 5 falhas (109 s) |
| Gate de navegador, perfil online + link público | `… --include-conditional-online-payment --include-conditional-public-link --report=…/online-analise.json` (PowerShell) | **FALHA**: 7 falhas (146 s) |

As 6 falhas da suíte, copiadas do log:

```
not ok 55 - toda folha da loja tem camada declarada no mapa deste teste
  error: 'shop-approval-motion.css nao esta em LAYER_OF: uma folha fora de camada vence TODAS as camadas'
not ok 57 - cada folha esta INTEIRA dentro da sua camada
not ok 58 - main.tsx importa shop-tokens.css antes de qualquer outra folha
not ok 59 - nenhum font-size literal fora de shop-tokens.css
    shop-loyalty-teaser.css:3 .6rem / :5 clamp(1.2rem,5.8vw,1.5rem) / :6 .75rem / :7 .66rem / :10 .64rem / :12 .7rem
not ok 60 - o orcamento de !important por folha esta congelado
  error: 'shop-approval-motion.css: 0 !important, orcamento undefined — remova em vez de somar'
not ok 103 - bundle publico respeita budgets de JS, CSS e fontes
  error: 'entrada 94518 > 93715 — Home cresceu além dos 12 KiB da campanha'
# Brotli Q11: entrada 94503 B; entrada + preloads 120220 B; JS total 246907 B   (dist hermético novo)
```

Perfil beta, copiado de `beta-analise.json` (`failures`):

```
- mobile:cart-eight-items: coveredControls piorou de 0 para 1 — ["Desfazer depois de remover na camada: nao renderizado"]
- desktop:cart-eight-items: coveredControls piorou de 0 para 1 — [idem]
- PUB-03: mobile-360-light: INP 248ms (mediana de 3 rodadas: 264, 248, 248) excede 200ms
- PUB-03: mobile-390-light: INP 256ms (mediana de 3 rodadas: 256, 256, 272) excede 200ms
- PUB-03: desktop-light: checkout: controles obstruidos: <button.shop-co__addmore> "+ Adicionar mais itens" nao alcancou a janela depois de scrollIntoView; <button.shop-btn.shop-btn--primary> "Fazer pedido·R$ 32,00" nao alcancou a janela depois de scrollIntoView
```

Perfil online + link público, copiado de `online-analise.json`:

```
- mobile/card-online: percurso interrompido: MENU_TAP_FAILED:.shop-co__block input[type='tel'][0]: elemento sem area visivel
- mobile/card-online: o percurso nao chegou a tela de confirmacao — nao ha numero para congelar
- desktop/card-online: (idem, 2 linhas)
- PUB-03: mobile-360-light: INP 256ms (248, 256, 264) excede 200ms
- PUB-03: mobile-390-light: INP 264ms (264, 264, 264) excede 200ms
- PUB-03: desktop-light: checkout: controles obstruidos (os mesmos dois botões)
```

No perfil online, a falha do "Desfazer" no `cart-eight-items` também aparece em `abandonment.coveredControls`, mas não entrou na lista final, porque a catraca desse perfil compara contra outra linha de base. A frescura do artefato é a mesma nos dois relatórios: `"stale":false … "artefato construido depois da ultima mudanca de fonte"`.

---

## 1. Achados

### D-01 — BLOQUEANTE · Os gates obrigatórios estão vermelhos na main: #406, #407 e #408 entraram sem prova local completa
- **Evidência.** A suíte e os contratos falham com 6 testes, e os dois perfis do gate de navegador falham (seção 0). `gate-local.mjs:1408-1413` roda `check-frontend-contracts.mjs --app=menu --build-only` e depois `--test-only`, então `gate:local --required` reprova nesse SHA. As três folhas que derrubam o `css-cascade.test.mjs` (`shop-approval-motion.css`, `shop-loyalty-teaser.css` e `shop-checkout-privacy.css`) nasceram todas no commit `e0b5f744` (#406): `git log --diff-filter=A` aponta esse commit para as três. O corpo da PR #406 lista só "testes focados … UI 69/69, revisão 35/35", e nenhuma suíte completa do menu. Todas as PRs carregam `[skip ci]`, e o repositório não tem Actions.
- **Certo ou errado.** ERRADO pela regra da casa ("não há Actions; todo merge é provado localmente com gate:local --required"). Com a catraca vermelha, a próxima regressão real fica invisível: quem rodar o gate vê 6 falhas "conhecidas" e aprende a ignorá-las.
- **Recomendação.** Uma PR curta de reparo:
  1. Registrar as 3 folhas em `LAYER_OF` e em `IMPORTANT_BUDGET` (`css-cascade.test.mjs:55-90` e `:256-288`).
  2. Envolver `shop-loyalty-teaser.css` em `@layer screens { … }` e trocar os 6 `font-size` literais por tokens `--store-text-*` (ver D-04).
  3. Devolver a Home ao teto (D-03).
  4. Atualizar as sondas do gate de navegador (D-02 e D-06).
  5. Rodar `gate:local --required` e os dois perfis do gate de navegador, e anexar a saída final de cada um à PR.

### D-02 — GRAVE · O gate não consegue mais percorrer o pagamento com cartão: não existe prova automática de navegador para o cartão na main
- **Evidência.** Em `online-analise.json`, no percurso `card-online` (mobile e desktop), as interações registradas vão até "Pagar com cartao agora → Numero/Validade/CVV (campos do provedor) → Nome → CPF → E-mail". Em seguida o percurso tenta tocar `.shop-co__block input[type='tel']` e recebe "elemento sem area visivel". O dublê do provedor registra `fieldsReady:[cardNumber,expirationDate,securityCode]`, `typed` completo e **`tokenRequests: 0`**, com `confirmation: null`. O botão novo `.shop-cardpay__confirm` "Confirmar dados do cartão · 1x de R$ 32,00" aparece na auditoria de contraste, mas o percurso nunca o toca. O percurso Pix, no mesmo relatório, chega a `{"visible":true,"title":"Pague com Pix","total":"R$ 32,00"}` no mobile e no desktop, sem erro de execução.
- **Certo ou errado.** ERRADO como engenharia: o gate é anterior ao fluxo novo do cartão (folha "Confirmar dados do cartão" e checkout preparado de #405/#406), e ninguém o atualizou. **Não concluo daqui que o cartão está quebrado em produção.** O que vale concluir é que **nenhum instrumento de navegador desta casa prova hoje o cartão de ponta a ponta na main** (UNVERIFIED). Esse é justamente o critério do dono ("não pode parar de funcionar pagamento").
- **Recomendação.** Atualizar `fillCardJourney` em `scripts/check-menu-browser-quality.mjs` para o fluxo atual (tocar `.shop-cardpay__confirm` e só depois preencher a identificação, onde ela estiver agora). Exigir `tokenRequests ≥ 1` e o selo de pago antes de qualquer novo merge que toque checkout ou cartão. Até lá, o cartão em produção precisa de uma prova manual no piloto `design`.

### D-03 — GRAVE · A Home estourou o teto da campanha (12 KiB), o total também passou do teto, e o reaperto final do D1 não foi feito
- **Evidência.**
  - `dist` hermético: `index-p9WfIeKw.js` 355.686 B brutos e **94.503 B Brotli Q11**, contra o teto de 93.715 B em `performance-budget.test.mjs`. O mesmo arquivo dá a regra 2: "A ENTRADA (Home) CRESCE NO MAXIMO 12 KiB … no maximo 93.715 B".
  - **Produção**: `curl -H "Accept-Encoding: br" https://pedir.mawall.com.br/assets/index-DVKAvrL0.js` devolveu `Content-Encoding: br`, `Content-Length: 94521`. **Está no ar acima do teto.**
  - **Total de JS**: 246.907 B, acima de `totalJs: 238_333 + 8*1024 = 246.525` B, um estouro de 382 B. O teste aborta na primeira asserção (a da entrada), por isso a mensagem não mostra o total.
  - O comentário do teste registra a trajetória: na #402, "Home 91.839 B, total 238.499 B, margem 8.026 B". Desde então a Home cresceu +2.664 B, e a margem do total acabou.
  - O teto aprovado no D1 era "teto de desenvolvimento; a PR final reaperta para medido + 8 KiB". Em vez de reapertar, o total foi **subido** de 221.162 para 246.525 B na #402.
- **Certo ou errado.** ERRADO frente ao plano (D1, §8) e frente ao próprio teste. A regra "toda tela menos a Home é chunk lazy" está CERTA (ver D-R2). O que pesa a entrada é o que `App.tsx` importa estaticamente e só serve depois da Home: `api-customer.ts` (17 KB de fonte), `state/public-order-transaction.ts` (31 KB), `state/table-order.ts` (8,9 KB), `state/checkout-rules.ts` (7 KB), `customer-session.ts`, `LoyaltyTeaser` + `loyalty-teaser.ts` e `table-tab-proof`. O build avisa ainda `[INEFFECTIVE_DYNAMIC_IMPORT] src/state/table-lifecycle.ts is dynamically imported by src/App.tsx but also statically imported by src/App.tsx` (`App.tsx:8` contra `:1669`, `:1703` e `:1800`): o `import()` dinâmico ali não tem efeito.
- **Recomendação.** Antes de subir o teto de novo, mover `table-order`/`table-lifecycle`/`table-tab-proof` para trás do `import()` que já existe (só a mesa usa) e `public-order-transaction`/`checkout-rules` para o chunk do checkout. Carregar `api-customer` sob demanda, deixando na entrada só o restaurador de sessão mínimo. Medir e então **reapertar** `totalJs` para medido + 8 KiB, como o D1 manda.

### D-04 — GRAVE · O banner do Clube está fora das camadas e usa texto de 9,6 a 12 px em produção
- **Evidência.**
  - `apps/menu/src/shop-loyalty-teaser.css` começa em `.shop-club-teaser{…}`, sem `@layer`. Regra fora de camada vence **todas** as camadas, inclusive a `a11y` (`shop-accessibility.css`), que existe para ter a última palavra.
  - Medido ao vivo em `https://pedir.mawall.com.br/pedir/design`, com `getComputedStyle`: eyebrow "CLUBE DA CASA" **9.6px**; "Mais sabor. Mais vantagens." **10.24px**; "R$ 1 = 1 ponto" **10.56px**; botão "Conhecer o Clube" **11.2px**; descrição **12px**.
  - O mockup aprovado usa 10,5 px no eyebrow e 12,5 px no texto de apoio (`Loja App.dc.html:211` e vizinhança), ou seja, a implementação ficou **abaixo até do mockup**. A escala da casa é de 5 degraus, com piso de 14 px (`css-cascade.test.mjs`, teste "texto respeita piso de 14px").
  - `shop-approval-motion.css` e `shop-checkout-privacy.css` estão em `@layer screens`, mas não foram registradas no mapa do teste.
- **Certo ou errado.** ERRADO frente ao contrato de cascata da casa e frente ao mockup. O banner aparece na Home, a tela que mais gente vê.
- **Recomendação.** Envolver a folha em `@layer screens`, trocar os literais por `var(--store-text-*)` (o degrau de apoio, no mínimo) e registrar as 3 folhas no teste. Vale também conferir no editor do Clube (admin) se as cores customizadas mantêm 4,5:1 com o texto no tamanho novo.

### D-05 — GRAVE · O INP no celular subiu de 40 ms para 248–264 ms, de forma determinística
- **Evidência.** `performanceRatchet.measured`: mobile-360-light 248/256 ms e mobile-390-light 256/264 ms, nos dois perfis. As medianas de 3 rodadas vieram quase idênticas (`[264,264,264]`), então não é ruído e não repeti. A linha de base em `scripts/baselines/menu-browser-quality.json` (`pub03Performance`) era de **40 ms** nos dois cenários. A pior interação registrada é `{"name":"pointerdown","durationMs":264,"target":"summary"}`. A sonda toca `.shop-co__optional > summary` (a observação do checkout, `check-menu-browser-quality.mjs:1846` e `:1861`). Esse `<details>` dispara `onToggle → setNoteOpen` (`screens/CheckoutScreen.tsx:1905-1909`), que re-renderiza o `CheckoutScreen` inteiro (2.088 linhas, 93 KB de fonte). Os cenários sem acelerador de CPU (`cpuThrottling 1`) já passam de 200 ms.
- **Certo ou errado.** ERRADO: regressão de responsividade de 6×, num perfil sem CPU lenta. A causa exata (re-render, recálculo de estilo sobre 249 KB de CSS bruto, ou ambos) está **UNVERIFIED**.
- **Recomendação.** Fazer o perfil da interação no DevTools. Candidatos: deixar o `<details>` não controlado (só o `textarea` precisa de estado), memoizar os blocos do checkout e retirar regras mortas do CSS crítico (D-09).

### D-06 — GRAVE (processo) · A sonda do gate ainda espera o "Desfazer" que a #408 removeu, e a remoção está certa
- **Evidência.** O `cart-eight-items` reprova com `"Desfazer depois de remover na camada: nao renderizado"`. A #408 (`b83b93fe`) removeu o desfazer de `CartLines.tsx`, `CartScreen.tsx` e `shop-shell.tsx`. O mockup aprovado não tem "Desfazer" (`grep -c Desfazer "Loja App.dc.html"` → 0). A remoção agora é anunciada numa região viva estável (`App.tsx:2106-2114`, `setAnnouncement(t.cart.removed(...))`), e o teste novo `catalog-navigation.behavior.test.ts` prova que a remoção grava no armazenamento na hora, sobrevive à reabertura e fica restrita à filial.
- **Certo ou errado.** CERTO no produto (segue a lei visual e a regra de não poluir a tela), ERRADO na catraca: a sonda não foi atualizada junto.
- **Recomendação.** Trocar a asserção da sonda por "a remoção é anunciada na região viva e a linha some". Na mesma PR, apagar o resto morto do desfazer (D-09).

### D-07 — GRAVE (a confirmar) · No checkout de página única do desktop, "Fazer pedido" não chega à janela
- **Evidência.** No `desktop-light` do PUB-03, `<button.shop-co__addmore>` e `<button.shop-btn--primary> "Fazer pedido"` "nao alcancou a janela depois de scrollIntoView". O cenário usa o fixture beta (checkout de uma página). **Contraprova em produção**: no piloto `design` (variante STEPS), a 1280×800, depois de `scrollIntoView` medi `shop-co__addmore top=378 hit=true` e `shop-btn--primary "Continuar" top=619 hit=true`, ou seja, alcançáveis.
- **Certo ou errado.** Na variante STEPS, CERTO (verificado ao vivo). Na variante de página única, o gate diz ERRADO. Não verifiquei manualmente se alguma filial em produção usa essa variante: **UNVERIFIED**.
- **Recomendação.** Reproduzir com o fixture do gate (`STORE_FIXTURE`, desktop 1280×800) e corrigir o contêiner que prende a rolagem. Se a variante de página única estiver descontinuada, retirá-la do produto e do gate.

### D-08 — GRAVE · `App.tsx` virou um componente-deus, e testes extraem trechos dele por marcador de comentário
- **Evidência.**
  - `App.tsx` tem 2.967 linhas e **153.497 bytes**, contra 99.132 B no baseline `1ed8e8ad`: +55% em bytes e +20% em linhas, porque as linhas ficaram longas. São 47 linhas acima de 200 caracteres e a maior tem 523.
  - Num só componente: 45 `useState`, 31 `useEffect`, 28 `useRef` e 27 `useCallback`. Ele cuida de sessão de conta, mesa/QR, cotação, cupom, captcha, envio congelado, troca de filial, notificações e toasts.
  - Os componentes novos seguem a mesma densidade: `VerifiedAccountScreen.tsx` tem 74 linhas e 13,6 KB, 21 delas acima de 200 caracteres; `AccountLoyalty.tsx` tem 105 linhas, 11 delas acima de 300; `PasswordLogin.tsx` tem 138 linhas e 13,6 KB.
  - `checkout-account-gate.adversarial.test.mjs:9-14` lê `App.tsx` como texto, recorta entre `// [freeze:submit:start]` e `// [freeze:submit:end]` e executa o trecho num `vm` com 20 dependências dubladas à mão. O segundo teste recorta até a string `'  // A mesma autoridade de cupom'`: renomear um comentário quebra o teste sem quebrar o produto.
- **Certo ou errado.** ERRADO como arquitetura. Funciona, mas cada onda nova aumenta o raio de dano no componente que segura o dinheiro.
- **Recomendação.** Extrair hooks puros e testáveis sem recorte de texto: `useCheckoutSubmission` (o bloco congelado, mantendo o hash), `useTableSession`, `useAccountSession` e `useBranchSwitch`. Formatar com Prettier os arquivos com linhas acima de 200 caracteres.

### D-09 — MENOR · Código e CSS mortos deixados pelas ondas
- **Evidência.**
  - `UndoToast` está exportado e sem uso (`components/Toast.tsx:135`). Também sem uso: `.shop-cart__undo` (`shop-catalog.css:120-121`) e `tp.cart.removed`/`tp.cart.undo` (`strings-catalog.ts:40`).
  - Varredura de classes sem referência em `.ts`/`.tsx`, heurística que ainda pode ter falso positivo de template: `shop.css` 22 (a família `shop-header*` e `shop-pill*`); `shop-paridade.css` 16 e `shop-v2.css` 10 (a família `shop-identity*` do cabeçalho antigo, já que `StoreIdentity.tsx` perdeu 418 linhas); `shop-experience.css` 9.
  - O CSS crítico (`index-*.css`) tem **249 KB brutos e 33,7 KB em Brotli**, e é carregado em toda Home.
- **Certo ou errado.** ERRADO (dívida). Não quebra nada, mas pesa no D-05 e confunde quem edita o CSS.
- **Recomendação.** Apagar o resto do desfazer e as famílias `shop-identity*` e `shop-header*`, depois de confirmar com o gate de navegador que nada muda visualmente.

### D-10 — MENOR · Textos fora dos dicionários nas telas novas de conta, Clube e carteira
- **Evidência.** `components/AccountLoyalty.tsx:35,47,63,64,65,80,82,83,85,101` (por exemplo `setError('Não foi possível abrir o registro do último resgate…')`), `screens/VerifiedAccountScreen.tsx`, `components/AccountWallet.tsx`, `screens/PasswordLogin.tsx`, `LoyaltyTeaser.tsx` ("Seu saldo", "Mais sabor.", "ponto/pontos") e `App.tsx:1402,2323` (`showToast('bad', 'Não foi possível salvar este endereço…')`). As telas antigas usam `t`/`ta`/`tp`, que o build encurta (`dictionary-keys.mjs`).
- **Certo ou errado.** ERRADO frente à convenção da casa, e com algum custo de bytes.
- **Recomendação.** Mover para `strings-account.ts` e `strings-app.ts`.

### D-11 — MENOR · A fila de toasts mostra um por vez, mas não tem limite nem deduplicação
- **Evidência.** `state/toasts.ts:31-34` sempre acrescenta: `queue = [...queue, …]`. Tocar "+" cinco vezes no limite de pedido (`App.tsx:745`, `:2341`, `:2704`) enfileira cinco "pedido máximo" que aparecem em sequência. O `ToastHost` mostra só a cabeça da fila (`components/Toast.tsx:160-173`), então não forma pilha flutuante.
- **Certo ou errado.** A política "um por vez" está CERTA. Falta deduplicar.
- **Recomendação.** Ignorar mensagem igual à que está na cabeça ou na cauda da fila.

### D-12 — MENOR · Carrossel de banners automático sem pausa visível, e o gate desliga o autoplay
- **Evidência.** O corpo da #406 diz "banners automáticos sem botão de pausa visível". O teste `banner-carousel.behavior.test.ts:15` crava `assert.equal(screen.element.querySelector('.shop-banners__pause'), null)`. Há mitigações reais (`components/BannerCarousel.tsx:19-57`): pausa com hover, foco ou toque (9 s), a barra de espaço alterna, há instrução para leitor de tela, e o autoplay não roda com movimento reduzido nem no desktop. Mas `:19` também desliga o autoplay quando `window.__menuGate` existe, então o gate de navegador **nunca mede** o carrossel em movimento.
- **Certo ou errado.** Aceitável, mas com risco no WCAG 2.2.2: no toque, a pausa dura só 9 s e não há controle visível. Ter um ramo de código só para o gate dentro do produto é ERRADO.
- **Recomendação.** Pausa persistente ao toque, ou um controle visível pequeno. Medir o carrossel no gate com o relógio controlado pelo harness, em vez de desligá-lo.

### D-13 — MENOR · O LCP piorou em rede lenta, embora continue dentro do orçamento
- **Evidência.** `mobile-360-android-slow` (200 KB/s, 150 ms, perfil "Slow 4G"): **1.592 ms** contra 1.316 ms de base (+21%). `…-slow-cpu` (CPU 4×): **2.152 ms** contra 1.664 (+29%). O orçamento é 2.500 ms e o CLS ficou 0 em todos os 14 cenários. O caminho crítico em produção é o HTML (3.190 B) + entrada (94.521 B) + runtime (152 B) + `store-core` (~25,6 KB) + CSS (33,7 KB) + 2 fontes pré-carregadas (34,7 + 22,3 KB), **cerca de 214 KB transferidos**. Em 3G de verdade (cerca de 750 kbit/s, RTT de 300 ms), a conta dá cerca de 2,3 s só de transferência, então o LCP deve ficar em **3 a 3,5 s**. É uma **estimativa, UNVERIFIED**.
- **Certo ou errado.** Dentro do orçamento, mas indo na direção errada.
- **Recomendação.** As mesmas alavancas do D-03 e do D-09. Avaliar se a segunda fonte pré-carregada (Space Grotesk, 22 KB) precisa ir no caminho crítico.

### D-14 — MENOR · O botão "Confirmar dados do cartão" mede 3,89:1 de contraste
- **Evidência.** `online-analise.json` → `card-online` → `lowContrastText`: `<button.shop-cardpay__confirm> "Confirmar dados do cartão1x de R$ 32,00" tem 3.89:1 (minimo 4.5:1, fonte 16px, texto rgb(107,98,89) sobre rgb(212,208,203))`. Pode ser o estado desabilitado, que o WCAG isenta. Não confirmei (UNVERIFIED).
- **Recomendação.** Se for o estado desabilitado, marcar `disabled`/`aria-disabled` para a auditoria pular. Se não for, escurecer o texto.

### D-15 — MENOR (observação) · Violação de CSP de script inline no percurso do cartão
- **Evidência.** `card-online.cspViolations: [{"blockedURI":"inline","directive":"script-src-elem","disposition":"enforce"}]`, nos dois viewports. O gate não conta isso como falha. O console da Home em produção, lido no navegador interno, veio vazio. A origem (o dublê do SDK do Mercado Pago ou o próprio SDK) está UNVERIFIED.
- **Recomendação.** Identificar a fonte no relatório. Se for o SDK real, confirmar que o bloqueio não desliga a prevenção de fraude.

### D-16 — MENOR · Elementos com cara de controle que não respondem, e auditoria automática incompleta
- **Evidência.** `deadControls: ["configurador: <div.shop-sheet__grab>"]` e `["endereco: <div.shop-sheet__grab>"]`, ou seja, a alça da folha parece arrastável no mobile e não faz nada. A catraca não reprova. Na acessibilidade do PUB-03: `"axe":{"status":"not-run","reason":"axe-core nao esta instalado no workspace…"}` e `"assistiveTechnology":{"status":"external-manual-wall","required":["NVDA no Windows","VoiceOver no Safari/iOS"]}`.
- **Recomendação.** Fazer a alça fechar a folha no gesto, ou trocá-la por decoração `aria-hidden` sem aparência de controle. Rodar NVDA e VoiceOver no piloto `design` antes de ligar a loja para clientes.

---

## 2. O que deu CERTO (com evidência)

- **D-R1 · O código compila e a maior parte das provas passa.** O `tsc --noEmit` passa limpo. Passam 1.354 de 1.360 testes (1.359/1.365 em `6a7196bd`), e as 6 falhas são todas de contrato de CSS ou de orçamento, nenhuma de comportamento. O teste de congelamento do trilho de pagamento da loja (`payment-rail-freeze.test.mjs`) está dentro da suíte e passa.
- **D-R2 · Toda tela menos a Home é chunk lazy, com recuperação depois de deploy.** `state/lazy-screens.ts:26-124` usa `recoverableLazy` para Checkout, Mesa, Endereço, Done, Pedidos, Conta, Cupons, Login, Produto, Montador, Sacola, Pix, Acompanhamento, Avaliar, Filiais, Cartão e boas-vindas. `state/lazy-recovery.ts` reimporta só o chunk que falhou. O build gerou 21 chunks de tela, e o teste "as telas de depois da escolha nao viajam no chunk de entrada" passa.
- **D-R3 · Cada superfície tem sua borda de erro.** São 14 `PublicErrorBoundary`, com `surface` (`public-menu`, `-cart`, `-checkout`, `-done`, `-orders`, `-coupons`, `-product`, `-address`, `-table-checkout` etc.) e `resetKey`, em `App.tsx:2399-2720`. O teste `error-boundary-contract` passa.
- **D-R4 · O gate não registrou nenhum erro de execução.** `runtimeErrors: []` em todos os 20 percursos do perfil online. O CLS ficou 0 nos 14 cenários do PUB-03, e o LCP ficou dentro de 2,5 s em todos, inclusive em rede lenta com CPU 4×.
- **D-R5 · O Pix passa de ponta a ponta no gate.** `pix-online` no mobile e no desktop chega a "Pague com Pix · R$ 32,00", com 7 e 6 passos, sem controle coberto e sem contraste baixo.
- **D-R6 · Remover o "Desfazer" está certo**, pela lei visual e pela regra de não ter pilha de toasts, e foi bem provado: o teste da #408 mostra gravação imediata no armazenamento, sobrevivência à reabertura, escopo por filial e anúncio estável na região viva para remoções consecutivas do mesmo produto.
- **D-R7 · A política de toast cumpre a regra do dono.** Aparece um aviso por vez (`ToastHost` mostra só a cabeça da fila), e o feedback de remoção foi para a região viva, não para cartões flutuantes.
- **D-R8 · Movimento reduzido está coberto.** Há um interruptor global na camada `a11y` (`shop-accessibility.css:346-352`) e guardas próprias nas folhas novas (`shop-approval-motion.css` e `shop-loyalty-teaser.css` têm `prefers-reduced-motion`). `PaymentApproved.tsx` não avança sozinho com movimento reduzido, pode ser pausado e foca o título. `stories.behavior.test.ts` prova que, com movimento reduzido, o story abre pausado e não deixa a arte anterior para trás.
- **D-R9 · A maioria dos testes novos prova comportamento.** Das 47 suítes novas, a maioria monta o componente real no DOM (`mount`/`click`) e afirma efeitos observáveis. Os nomes são de comportamento: "a late 401 for an older authenticated attempt cannot clear a newer verified session", "an account switch during vault save cannot issue a charge token", "redeem requires explicit confirmation; lost response and remount retry the original debit key", "failed account read never substitutes local orders". `wallet.behavior.test.ts` afirma que campos crus do cartão nunca saem. Testes que leem fonte como texto e casam regex continuam concentrados em suítes **antigas** (`scheduled-order`, `checkout-failure`, `pub03-contract`), não nas novas.
- **D-R10 · Nada de segredo vaza no bundle.** `check-frontend-secret-exposure` passa: sem token secreto, sem source map.
- **D-R11 · O checkout em etapas funciona no desktop em produção.** No piloto `design`, a 1280×800, todos os controles do checkout STEPS ficaram alcançáveis e clicáveis (`hit=true`).

## 3. Amostra de qualidade dos testes (12 arquivos lidos)

| Arquivo | Leitura |
|---|---|
| `checkout-experience.behavior.test.ts` | Monta o `CheckoutScreen` real com cartão dublado e verifica a ordem das etapas, que não há envio antecipado e que o aviso de privacidade só é registrado quando apresentado. **Bom.** O `CardPaymentForm` é dublado (e precisa ser, por causa do iframe). |
| `catalog-navigation.behavior.test.ts` (#408) | Usa carrinho real com `localStorage` real. **Bom.** O teste do "App real" dubla cerca de 20 módulos, muita coisa, mas afirma só a região viva. |
| `customer-password.behavior.test.ts` | Limites de 5/128 code points, confirmação e corridas de resposta tardia. **Bom.** |
| `wallet.behavior.test.ts` | Chave de comando estável, nenhum campo cru, descarte de token vindo de outro lojista. **Bom.** |
| `loyalty-account.behavior.test.ts` | Idempotência do resgate (mesma chave em 503 ou remontagem). **Bom.** |
| `stories.behavior.test.ts` | Foco, pausa e movimento reduzido. **Bom.** |
| `home-presentation.behavior.test.ts` | Fechada, desconhecida e próxima abertura. **Bom.** |
| `banner-carousel.behavior.test.ts` | Relógio de quadro controlado e pausa. **Prova uma decisão discutível**: crava a ausência de pausa visível (D-12). |
| `customer-orders.behavior.test.ts` | Histórico autenticado sem misturar com o do aparelho. **Bom.** |
| `customer-session.adversarial.test.ts` | Logout vence refresh pendente. **Bom.** |
| `checkout-account-gate.adversarial.test.mjs` | Executa código **recortado do texto** do `App.tsx` dentro de um `vm`, com contexto fabricado. Prova a regra, mas é **frágil**: depende de um comentário (D-08). |
| `scheduled-order.behavior.test.ts:285-333` (antigo, ajustado em 1 linha) | `assert.match(app, /scheduledFor:\s*form\.scheduledFor\s*\?\?\s*undefined/)`, ou seja, regex sobre o código-fonte. **"Prova que não prova"**: passa com o código morto. É pré-existente e não piorou. |

Não achei tautologia clara (afirmar o retorno do próprio mock) nas suítes novas que amostrei.

## 4. Números de arquitetura (`wc`)

- `apps/menu/src`, fora testes: **57.963 linhas** (TS, TSX e CSS). Testes: 31.689 linhas. Delta de `apps/menu` entre 1ed8e8ad e 93a5a9d9: 238 arquivos, +14.159/−1.744.
- Pontos mais críticos: `App.tsx` 2.967 linhas e 153 KB; `screens/CheckoutScreen.tsx` 2.088 linhas e 93 KB; `screens/DoneScreen.tsx` 1.755; `shop-v2.css` 3.546; `shop-paridade.css` 2.714; `shop-checkout.css` 1.572. As três folhas antigas não mudaram e seguem importadas por `main.tsx`.
- CSS: 32 folhas na loja. O orçamento de `!important` segue 3 + 1 + 1 + 5 nas antigas, e as folhas novas têm 0, o que está certo. Ficaram 3 folhas fora do mapa de camadas, e **uma fora de qualquer camada** (D-04).
- Offline: `useOnline` e `OfflineBanner` (`App.tsx:301`, `:2505`), que empurram a pilha sticky.
- Chunks em Brotli Q11 (`dist` hermético): entrada 94.503; `store-core` 25.565; `CheckoutScreen` 11.180; `AccountScreen` 9.784; `CardPaymentForm` 7.516; `DoneScreen` 6.093; `AddressStep` 4.832; `LoginScreen` 4.704; demais abaixo de 4 KB. CSS: `index` 33.753 e `CheckoutScreen` 3.337. Total de JS 246.907 (inclui `courier` 34.821); total de CSS 57.110.

## 5. Artefatos desta análise

- Logs: `scratchpad/analise-20261001/menu-test.log` (93a5a9d9), `d/menu-test-6a7196bd.log`, `d/contracts-menu.log`, `d/gate-beta.log` e `d/gate-online.log`.
- Relatórios do gate: `MaWall-analise-20261001/restaurant-os/artifacts/menu-browser-quality/beta-analise.json` e `online-analise.json`.
- Driver de build sem o prebuild: `scratchpad/analise-20261001/d/build-menu.mjs`.
- Medições ao vivo (somente leitura, sem enviar pedido): `https://pedir.mawall.com.br/pedir/design` (tamanhos de fonte do Clube; checkout STEPS a 1280×800) e `curl` do chunk de entrada (`Content-Length: 94521`, `br`).
