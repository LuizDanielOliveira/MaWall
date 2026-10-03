# Painel: "Pergunte à Sinapse" desligado e paginador da prévia centrado (03/10/2026)

Branch `fix/loja-v5-r3` (base `8a4c7355`), checkout compartilhado com a R3. Nada foi commitado,
nada de `git add`/`stash`/`checkout`. Nenhum arquivo de `apps/menu/**`, `services/**`,
`scripts/check-menu-*.mjs` nem das linhas de SMS/agendamento da aba Loja pública foi tocado
(o único arquivo de posse do agente C editado foi `storefront-shell.behavior.test.mjs`, num
bloco só — o teste do canto da Sinapse —, por edição cirúrgica).

## O pedido do dono

1. "Desativar o pergunte à Sinapse — ele vai ficar em outro lugar futuramente": o botão
   flutuante some do painel inteiro; a Sinapse continua na seção dela no trilho.
2. Em Configurações → Loja pública, o paginador sob o celular ("‹ Início da loja ›",
   "toque no celular para editar") não estava centrado com o celular.

**Causa do item 2, medida:** o paginador (`.sfx-pvnav`) recuava `5,75rem` à direita para
livrar o canto de 96×96 do botão da Sinapse (SPEC §1.2 item 10). O rótulo saía **46 px** à
esquerda do eixo do celular em 1440×900, 1280×800 e na folha da prévia do tablet (no celular
já era 0, porque lá a Sinapse cedia o canto).

## O que mudou

### 1. Botão flutuante desligado — uma chave só

`apps/web/src/components/layout/AppShell.tsx`: `const SINAPSE_FLOATING_LAUNCHER = false;`, com
a decisão do dono no comentário. O botão (`.sinapse-fab`) só renderiza atrás dela, e a consulta
de avisos que alimentava o contador dele (`brainInitiative`, a cada 60 s) também — sem botão,
ela não roda. O código do botão, do contador e o caminho `onAskSinapse` (que o
`OperationalDashboard` continua passando) ficaram para a casa nova; o comentário avisa que
religar não é só trocar para `true` (as telas pararam de guardar o canto). O build de produção
elimina o JSX do botão: `grep sinapse-fab apps/web/dist/assets/*.js` → nada.

### 2. Toda reserva feita só para o botão saiu

| Onde | O que guardava | Agora |
|---|---|---|
| `components/layout/sinapse-launcher-yield.ts` | cessão do canto (X23) — **apagado** | — |
| `features/shell/operations-shell-v2.css` | `[data-sinapse-yield] .sinapse-fab { display:none }` | removida; o bloco do botão ganhou nota "DESLIGADO" |
| `StorefrontShell.tsx`, `StorefrontDrawer.tsx`, `index/SettingsIndex.tsx` | `ref={sinapseLauncherYieldRef}` nas folhas cheias do celular | removido (a gaveta voltou a `ref={dialog}`) |
| `storefront-panels.css` `.sfx-pvnav` | `padding-right: 5.75rem` (+ `0` no celular) | removido → **paginador no eixo do celular** |
| `storefront-panels.css` (tablet) | `.sfx-foot { padding-right: 5rem; min-height: 6rem }` | removido (rodapé do tablet = do computador) |
| `storefront-home.css` | `.sfx-mfoot { padding-right: 5.75rem }`; tablet `.sfx-strip { margin-right: 5.5rem }`, `.sfx-journey { padding-bottom: 4.5rem }` | removidos |
| `storefront-shell.css`, `SettingsCenter.tsx`, `StorefrontMobile.tsx` | comentários da decisão de 02/10 | atualizados para a de 03/10 |
| `delivery-v2.css` | pílulas `.rd-map-kind/.rd-sim` a `gutter + 3.875rem`; legenda `− 13.5rem`/`− 19rem` (incluíam os 3,875rem do botão); legenda do tablet `− 4.375rem`; folha fechada do estreito `padding-inline-end: gutter + 3.125rem + 0.5rem`; recibo/histórico do inspetor `padding-block-end: 4.5rem` | pílulas na margem; legenda `− 9.625rem`/`− 15.125rem` (só a pílula); tablet sem recuo; folha e inspetor sem reserva |
| `delivery-workspace.css` | `margin-inline-end: 3.75rem` no título/etapas da folha fechada (zoom) | removido. A regra `html[data-rd-dock="open"] .sinapse-fab {display:none}` ficou (é do próprio botão, adormecida) |
| `kds/kds.css` | `--kds-fab-reserve` no fim da última coluna do Fluxo e no trilho do passe | removido |

Ficaram, de propósito, as regras com que o **próprio** botão se recolhe (sob camadas
`data-overlay-open`, formulários do cardápio `data-menu-form-open`, folha das Entregas
`data-rd-dock`) e o visual dele em `styles.css`: não reservam espaço de tela nenhuma e são o
que a casa nova reaproveita. `styles.css` ficou **byte a byte igual** (a catraca de substrato
do `check-token-adoption` exige a baseline exata; uma nota de comentário ali tinha subido 134 B
e foi desfeita).

### 3. Paginador centrado — medido

Medida = maior distância entre o centro do celular (`.sfs-phone`, com a escala) e o centro do
paginador e do rótulo dele, no app real, fixture "Fishop · Design":

| Tamanho | Antes | Depois |
|---|---|---|
| 1440×900 (coluna da prévia) | **46 px** | **0 px** |
| 1280×800 (coluna da prévia) | **46 px** | **0 px** |
| 768×1024 (folha da prévia, tablet) | **46 px** | **0 px** |
| 390×844 (folha da prévia, celular) | 0 px | 0 px |
| botão da Sinapse visível na aba | sim (exceto folhas do celular) | **nunca** |

Capturas antes/depois: `admin-sinapse-off/capturas/{before,after}-light-{desktop,laptop,tablet-portrait,mobile}-{inicio,previa}.png`
(desktop = 1440×900, laptop = 1280×800). Medidas de cada estado em `admin-sinapse-off/capture-{before,after}.txt`.

## Testes que guardavam a verdade antiga → a invariante nova

| Arquivo | Antes afirmava | Agora afirma |
|---|---|---|
| `lib/sinapse-launcher-contract.test.mjs` | (4 testes do visual e do caminho do botão) | os 4 continuam (valem para quando ele voltar) **+** "desligado em todo o painel": `SINAPSE_FLOATING_LAUNCHER = false` com a decisão escrita; o botão só renderiza atrás da chave; a consulta de avisos atrás da chave; nenhum `.tsx/.ts` fora do AppShell desenha `sinapse-fab`; o painel continua passando `onAskSinapse` **+** "nenhuma tela guarda o canto": o módulo de cessão não existe, sem `data-sinapse-yield`, sem `--kds-fab-reserve`, sem os recuos de 3,875rem/3,75rem das Entregas, sem recuo no `.sfx-pvnav` |
| `lib/sinapse-launcher-yield.behavior.test.mjs` | o ref marca/desmarca o shell; CSS esconde com `display:none`; só a folha cheia cede | **apagado junto com o módulo**; cada asserção virou a invariante oposta no contrato acima e no teste da aba abaixo |
| `lib/storefront-shell.behavior.test.mjs` (bloco único) | "a Sinapse mantém o canto exceto na folha cheia"; `.sfx-foot { padding-right: 5rem }` | nenhum arquivo da aba usa a cessão; `.sfx-pvnav` sem `padding-right/inline-end` em nenhuma largura; as duas setas com a mesma classe e o rótulo `flex: 1` (centro do rótulo = centro da coluna = centro do celular); rodapés e faixa do Início sem recuo |
| `lib/kds-motion.test.mjs` | `padding-bottom: var(--kds-fab-reserve)` na última coluna | sem `--kds-fab-reserve`, a última coluna sem `padding-bottom` próprio, e nenhuma regra com `:last-child` (a cópia que sai continua sem afetar o encaixe) |
| `lib/entregas-nao-falham-em-silencio.contract.test.mjs` | folha fechada do estreito para antes do botão (`3.125rem + 0.5rem`) | a folha fechada usa a largura inteira; nenhum `3.875rem` nem `3.125rem + 0.5rem` na folha |

## Gate de navegador (`scripts/check-web-browser-quality.mjs`)

- A bancada da aba (`browserStorefrontBench`) trocou "controle no canto da Sinapse" por duas
  regras: **o botão flutuante não aparece** e **o paginador da prévia fica a ≤ 2 px do eixo
  do celular** (o sumário do estado passou de `sinapseCorner` para `sinapseLauncher` e
  `pagerOffset`).
- Novo estado `previa` (variante `ready`), que mostra o celular em todo tamanho: a coluna no
  computador, a folha pelo botão "Ver como o cliente vê" no tablet e no celular. O passo de
  preparação dos estados agora também fecha a folha da prévia.
- Prova de que as regras pegam o defeito: rodadas contra o `dist` **de antes**, reprovaram com
  "o paginador da previa esta 46px fora do eixo do celular" e "o botao flutuante da Sinapse
  voltou ao painel"; contra o `dist` de depois, o caso inteiro passa.

## Baselines estruturais: atualização cirúrgica

**Por que não regravar:** a regravação documentada (`pnpm check:web:browser:rebaseline`) roda no
container Linux e regrava TUDO — engoliria as 25 regressões estruturais que já existiam (que
pedem revisão tela a tela) — e a gravação local no Windows é proibida pelo próprio script.

**Como foi feito (medido, não suposto):**

1. Matriz completa (185 casos por tema) em modo evidência no **mesmo** Windows/Chrome 154,
   **antes** (dist de antes) e **depois** (dist de depois). Nenhum outro arquivo de
   `apps/web/src` mudou entre os dois builds (conferido por `find -newermt`).
2. Para cada entrada: B = contrato antes, A = contrato depois, L = baseline (Linux). Sanidade:
   `diff(L, B)` reproduz **exatamente as 25 regressões que já existiam** (as mesmas chaves dos
   relatórios r1r2).
3. No claro, B→A foi, em toda entrada que mudou, **só o botão**: a âncora `.sinapse-fab`
   (quando estava entre as 48 âncoras), um controle interativo a menos e — quando os 19
   caracteres do rótulo "Pergunte à Sinapse" cruzam um múltiplo de 32 — a faixa de texto
   32 abaixo. Nenhuma outra âncora mudou de posição ou entrou (as reservas removidas das
   Entregas/cozinha/aba não alteram nenhuma âncora dos estados padrão do gate). Essa
   transformação foi aplicada a L, entrada por entrada, e o `signatureSha256` recalculado.
4. No escuro a transformação é a mesma (é estrutura, não cor), aplicada a partir da medida
   clara e **conferida contra a medida escura de depois**. (A passada escura de antes teve
   ruído em 4 entradas — `tablet-landscape:/app/{bar,kitchen}` e
   `tablet-portrait:/platform{,/tenants/quality-tenant/plan}`, com controles e texto a mais
   que nem L nem o depois têm; ela rodou enquanto a suíte de testes ocupava a CPU — por isso
   não foi a régua. A passada escura de depois caiu por
   `CDP_WEBSOCKET_CONNECTION_FAILED` no caso 181; `wide:/app/settings/subscription` foi medido
   isolado por uma cópia do gate com baseline em scratch, e a mesma técnica, aplicada ao claro,
   reproduziu o contrato da matriz completa byte a byte.)

**Antes → depois, nos dois arquivos (`web-browser-quality.json` e `.dark.json`):**

| | Antes | Depois |
|---|---|---|
| âncoras `sinapse-fab` | 89 | 0 |
| entradas alteradas | — | 131 de 185 (todas as rotas `/app/*` do AppShell, exceto `/app/ai`, onde o botão já não aparecia; `/login`, `/platform*` e `/waiter*` intactas) |
| linhas do diff | — | só `signatureSha256` (131), `visibleInteractiveCount` (131, sempre −1), `stableVisibleTextLengthBand` (82, sempre −32) e os 89 blocos da âncora do botão |

Exemplos (claro):

| Entrada | interativos | faixa de texto | âncoras | âncora do botão |
|---|---|---|---|---|
| `compact:/app/kitchen` | 36 → 35 | 704 → 672 | 42 → 41 | sim → não |
| `desktop:/app/overview` | 31 → 30 | 3456 → 3456 | 48 → 48 | (fora das 48) |
| `desktop:/app/delivery` | 49 → 48 | 1120 → 1120 | 48 → 48 | (fora das 48) |
| `wide:/app/settings` | 53 → 52 | 1792 → 1760 | 48 → 48 | (fora das 48) |

**As 25 regressões que já existiam continuam lá, com a mesma natureza.** Comparando
`diff(L, B)` antes com `diff(L', A)` depois: 5 idênticas (as âncoras 3 do `short`) e 20 só com
os números deslocados pelo botão (ex.: `compact:/app/delivery` "interativos esperado 49,
recebido 48" virou "esperado 48, recebido 47"). Nenhuma regressão nova, nenhuma sumida.
Ressalva honesta: em `mobile:/app/settings{,/subscription}` (já reprovando) a L tinha 48
âncoras com o botão entre elas; sem a medida Linux não há como saber qual seria a 49ª, então
ficaram 47 — some quando alguém revisar e regravar essas entradas.

**Prova pelo gate de verdade (não pela réplica):** depois da escrita, o integrador da R3 rodou
`check-web-browser-quality.mjs` claro (04:57–05:06) e escuro (05:06–05:14) nesta mesma árvore,
com estas baselines e o `dist` de 04:39 (`r3-gate-web-browser-{light,dark}.txt`). Resultado:
**0 falha de qualidade e exatamente as 25 regressões estruturais antigas em cada tema.** As
linhas do claro batem **25 de 25, texto a texto**, com a previsão do script; as do escuro,
**24 de 24** — a 25ª (`wide:/app/settings`, que eu não tinha medido) mostra a mesma regressão
antiga com o mesmo deslocamento do botão. `/login`, `/platform*` e `/waiter*` passam.
(`admin-sinapse-off/regressoes-reais-{claro,escuro}.txt`.)

Scripts e dados da operação: `admin-sinapse-off/rebase.mjs`, `rebase-from-light.mjs`,
`make-capture.mjs`, `make-measure.mjs` e os relatórios `rebase-{claro,escuro}.json` (por
entrada, o que mudou); as evidências brutas `evidence-{before,after}-{light,dark}/` e as cópias
das baselines originais ficaram em `scratchpad/sinapse-off/` (sha256 das originais
`8abd8b7a…f3c133` claro / `12adabb5…cdd5b` escuro).

## Gates (caudas)

Toolchain Node 22.23.3 portátil; gates de navegador pelo PowerShell, sempre com o semáforo
`r3-browser.lock` (adquirido 01:56–02:17 e 02:51–03:12; o resto da fila foi da R3). Recibos em
`admin-sinapse-off/`.

| Gate | Resultado | Cauda |
|---|---|---|
| `apps/web` typecheck (`tsc --noEmit`) | **verde** (exit 0, 1m10s) | sem diagnóstico |
| `apps/web` lint (`scripts/lint-budget.mjs`) | **verde** | `react-hooks/exhaustive-deps: 35/39` · `status: PASS` |
| testes do que mudou (`sinapse-launcher-contract`, `storefront-shell.behavior`, `kds-motion`, `entregas-nao-falham-em-silencio`) | **94/94** | `# pass 94` `# fail 0` |
| suíte inteira do painel (`node --test src/lib/*.test.mjs`) | **3939/3939** | `# pass 3939` `# fail 0` (160 s) |
| testes do gate (`scripts/tests/web-browser-quality-evidence`, `web-delivery-fixture`) | **24/24**; e 16/16 de novo depois das baselines | `# fail 0` |
| `check-i18n-adoption` | **verde** | `[i18n] OK — nenhuma regressão de i18n.` |
| `check-token-adoption` | **verde** | `adoção 100% … substrato 395.3 KiB` · `[token-adoption] OK — nenhuma regressão de adoção V2.` |
| `check-web-design-contract` | **verde** | `PASS 19 design contracts; 29 flat CSS surfaces audited.` |
| `check-web-accessibility-contract` | **verde** | `PASS 68 deterministic accessibility contracts.` |
| `check-web-security-baseline` | **verde** | `PASS web security baseline (contrato do repo)…` |
| `check-web-bundle-budget` (dist de depois) | **verde** | `entry JS 163.39/165 KiB`; `settings 383.72/400 KiB`; `delivery 399.77/400 KiB` (teto já apertado antes; o JSX do botão saiu do bundle) |
| `check-integration-request-budget` | **verde** | exit 0 |
| `check-web-browser-quality` claro, evidência, dist de depois (185 casos) | **0 falha de qualidade** | exit 0, 02:52–03:01; inclui o estado novo `previa` em todos os tamanhos |
| `check-web-browser-quality` só `/app/settings` (desktop+laptop, tablet-portrait, mobile), dist de antes × depois | antes: **reprova** (botão visível; paginador 46 px fora do eixo) · depois: **verde** | `capture-{before,after}.txt` |
| `check-web-browser-quality` claro e escuro completos, com as baselines novas (rodados pelo integrador R3) | **25 regressões estruturais antigas por tema, 0 nova, 0 falha de qualidade** | `r3-gate-web-browser-{light,dark}.txt`; comparação acima |
| `gate:local --required` (rodado pelo integrador R3 com estas mudanças na árvore) | **verde** | `[gate:local] OK - 53 etapas verdes em 32.1 min (required).` (`r3-gate-local.txt`) |

A passada escura de depois em modo evidência caiu no caso 181 por
`CDP_WEBSOCKET_CONNECTION_FAILED` (ambiente; 180/185 gravados). Isso não muda nada aqui: o
caso que faltava e importava foi medido isolado, e a rodada escura completa do integrador fecha
a prova.

## O que fica para o dono / próximos passos

- A casa nova do "Pergunte à Sinapse" (o dono disse que vai ficar em outro lugar): o código do
  botão, do contador e do caminho continua no AppShell atrás de `SINAPSE_FLOATING_LAUNCHER`.
- Limite da prova nas Entregas: nos estados padrão do gate (Leaflet, sem simulação) as pílulas
  de estilo/velocidade e a legenda não aparecem, então o gate prova que nada se sobrepõe e que
  o botão sumiu (capturas `*-app-delivery.png` da rodada escura do integrador), mas não
  fotografa as pílulas na margem nova. A mudança nelas é só o deslocamento de 3,875rem para a
  borda, com a legenda ganhando exatamente essa largura; vale um olhar na tela com a simulação
  ligada.
- As 25 regressões estruturais antigas (Entregas, Configurações aba Geral, Assinatura e a
  âncora 3 do `short`) continuam pedindo revisão das capturas e `pnpm check:web:browser:rebaseline`
  no container — não foram tocadas aqui.

---

## Veredito do verificador (03/10/2026, 05:18–05:47) — VERDE

Verificação independente: li o diff de `apps/web`, de `scripts/check-web-browser-quality.mjs` e das
baselines e rodei os gates eu mesmo, com o `dist` de 04:39 (nenhum arquivo de `apps/web/src` é mais
novo que ele, conferido por `find -newer`). O semáforo `r3-browser.lock` ficou comigo das 05:18 às
05:47, foi renovado duas vezes e depois liberado. Não fiz commit, add, stash, checkout nem install, e
não toquei em `apps/menu/**`, `services/**` nem nas linhas de SMS/agendamento.

### Leitura do diff

- **Uma chave só:** `SINAPSE_FLOATING_LAUNCHER = false` (AppShell.tsx:117), com a decisão do dono no
  comentário. Ela controla o JSX do botão (linha 2128) e também a consulta `brainInitiative`
  (linha 689). `onAskSinapse` continua no lugar para a casa nova. A seção `ai` do trilho (linha 225)
  não foi tocada, e `/app/ai` abre no gate.
- **Nenhuma reserva sobrou:** procurei `sinapse-launcher-yield`, `data-sinapse-yield`,
  `--kds-fab-reserve`, `padding-right` em `.sfx-pvnav` e comentários "flutuante/canto/launcher" no
  CSS e no TS/TSX. O que restou são só as regras com que o **próprio** botão se esconde
  (`data-overlay-open`, `data-menu-form-open`, `data-rd-dock`) e o visual dele. Nenhuma delas guarda
  espaço. `styles.css` não mudou (`git diff --quiet`).
- **Testes focados:** `sinapse-launcher-contract`, `storefront-shell.behavior`, `kds-motion` e
  `entregas-nao-falham-em-silencio` passaram **94/94**. Os testes do gate
  (`web-browser-quality-evidence`, `web-delivery-fixture`) passaram **24/24** depois do conserto abaixo.

### Gate `--route=/app/settings` — PASSA

`verifier-gate-settings-route.txt`: exit 0, das 05:18:59 às 05:22:24, com `failures: []` nos 7 casos
de viewport. O caso settings-storefront teve **176 estados**:
- `sinapseLauncher: 0` em **176/176**;
- `pagerOffset: 0` em 113 e `null` em 63. O `null` aparece nos estados sem o celular na tela: painéis
  e Início do tablet e do celular;
- o estado novo `previa` dá **0 px nos 8 tamanhos**: mobile, tablet-portrait, tablet-landscape, short,
  compact, desktop, laptop e wide.

Depois do conserto abaixo rodei de novo (`verifier-gate-settings-route-2.txt`): exit 0, das 05:43:50
às 05:47:13, com os mesmos números.

### Matriz clara completa — só as 25 regressões antigas

`verifier-gate-web-browser-light.txt` (das 05:22:37 às 05:31:20) termina com exit 1, por causa de
**exatamente 25 regressões estruturais**, e **0 falhas de qualidade**: não há nenhuma linha `- ` que
não seja de regressão estrutural.

Comparei o texto com `r1r2-gate-web-browser-BASE-1e567491-light.txt` (`verificador/compare-regressions.mjs`,
resultado em `verificador/cmp-base-vs-verifier-light.json`):

| | Resultado |
|---|---|
| chaves só na BASE / só agora | **0 / 0** (as mesmas 25 chaves) |
| idênticas byte a byte | 5 (âncoras do `short`) |
| diferentes | 20, todas com **os mesmos campos**; só os números mudaram |
| pares de campos que mudaram | 36. Todos são o deslocamento do botão: `visibleInteractiveCount` −1/−1 (20), `stableVisibleTextLengthBand` −32/−32 (12), `visualAnchors count` −1/−1 (2: `mobile:/app/settings{,/subscription}`) e `visualAnchors count` esperado igual / recebido −1 (2: `tablet-portrait:/app/settings{,/subscription}`) |
| contra a rodada clara do integrador R3 (`r3-gate-web-browser-light.txt`) | **25/25 idênticas, texto a texto** |

**Nenhuma regressão nova e nenhuma regressão sumida.**

### Medida própria: celular × paginador

Usei uma cópia do gate em scratch (`verificador/make-verifier-gate.mjs`) com código de medida meu: o
centro de `.sfs-phone` (com a escala), o centro de `.sfx-pvnav`, o centro do rótulo e o centro da
**tinta** do título e da dica (via `Range`). Δ é o centro medido menos o centro do celular.

| Tamanho (claro e escuro iguais) | centro do celular | Δ paginador | Δ rótulo | Δ tinta "Início da loja" | Δ tinta da dica | setas | folga lateral E/D |
|---|---|---|---|---|---|---|---|
| 1440×900, coluna da prévia | 1222 | **0** | **0** | −0,01 | 0 | 44/44 | 38,84 / 38,84 |
| 1280×800, coluna da prévia | 1078 | **0** | **0** | −0,01 | 0 | 44/44 | 45,62 / 45,62 |
| 390×844, folha da prévia (celular) | 195 | **0** | **0** | −0,01 | 0 | 44/44 | 40,01 / 40,01 |
| 768×1024, folha da prévia (tablet) | 548 | **0** | **0** | −0,01 | 0 | 44/44 | 11,25 / 11,25 |

O critério era |Δ| ≤ 2 px: **o maior Δ medido foi 0,01 px**. Dados em `verificador/run-light-3vp.json`
e `verificador/run-dark.json`.

**O botão no DOM:** procurei `.sinapse-fab, .sinapse-fab-badge, [class*="sinapse-fab"]`:
- **0 elementos** em todas as **74 rotas × viewport visitadas**: no claro, 27 rotas no desktop, 27 no
  tablet-portrait e 13 no mobile (painel, garçom e plataforma); no escuro, 7 (`/app/settings`,
  `/app/overview` e `/app/delivery`);
- **0** também nos 16 estados fotografados da aba.

**Capturas:** 22 arquivos `admin-sinapse-off/verifier-*.png`.
- Aba Loja pública: `verifier-{light,dark}-{desktop,laptop,mobile,tablet-portrait}-{inicio,previa}.png`
  (desktop = 1440×900, laptop = 1280×800).
- Outras telas do painel: `verifier-{light,dark}-desktop-app-{overview,delivery,settings}.png`.

Olhei as capturas: o canto de baixo à direita está vazio em todas, e o rótulo "Início da loja" fica
no eixo do celular.

### Conserto feito (pequeno, no mesmo escopo)

**Furo:** no estado `previa`, se o paginador sumisse, a regra do eixo não media nada
(`pagerOffset: null`) e passava calada.

**Conserto:** em `scripts/check-web-browser-quality.mjs`, a chamada da bancada passa
`requirePager: state.action === "preview"`, e a bancada reprova com "a previa nao mostrou o celular
com o paginador embaixo" quando não consegue medir. São 2 edições, com comentário pt-BR e LF.

**Prova de que as três regras pegam o defeito:** rodei mutantes só em scratch, nunca no repositório,
em `/app/settings` desktop + laptop (`verificador/mutant-{A,B,C}.txt`):

| Mutante | Resultado |
|---|---|
| A: paginador escondido | **2 falhas** ("a previa nao mostrou… paginador"), uma no desktop e outra no laptop (`previa`). Antes do conserto passaria |
| B: volta o recuo de 5,75rem | **44 falhas** "o paginador da previa esta **46px** fora do eixo do celular" (o defeito original, número exato) |
| C: um `.sinapse-fab` desenhado | **44 falhas** "o botao flutuante da Sinapse voltou ao painel" |

### Ressalvas

- Não rodei de novo a matriz escura completa (o pedido era a clara). A do integrador R3
  (`r3-gate-web-browser-dark.txt`) continua valendo: 25 regressões antigas e 0 nova. As medidas
  escuras da aba e do DOM acima são minhas.
- A ressalva do implementador sobre `mobile:/app/settings{,/subscription}` continua: a baseline ficou
  com 47 âncoras. Ela some quando alguém regravar essas entradas no container.
- `RoutesDeliveries.tsx` ainda escreve `data-rd-dock`, que hoje só serve à regra adormecida do botão.
  É inofensivo e foi mantido para a casa nova.
