# Mapa do sistema visual e de motion do apps/web, para a cobrança na maquininha

Leitura feita em 15/10/2026 no worktree `.claude/worktrees/plano-fiscal` (ramo `feat/nota-fiscal-maquininha`, HEAD `ae74ffc3`). Os caminhos abaixo partem de `restaurant-os/` e as linhas são do arquivo lido. Somente leitura: nada foi editado, nenhum gate e nenhum servidor rodou. **NÃO MEDIDO** marca o que não conferi no navegador ou num build deste ramo.

---

## 0. Em uma tela

- A casa tem **uma** linguagem de movimento com nome e contrato: o **Movimento Brasa** (`docs/movimento-brasa.md`, 07/09/2026). Ela tem seis regras (Origem, Peso, Brasa, Pavio, Fila, Silêncio) e tokens em `design-system/v2/tokens.css:307-387`, espelhados em JS em `design-system/v2/motion-config.ts:1-32`. O contrato é `apps/web/src/lib/motion-language-contract.test.mjs`, com 336 linhas lidas inteiras.
- O idioma de execução é **CSS + WAAPI (`element.animate`)**, não a biblioteca `motion`. `motion@12.40.0` está instalada e o `RosMotionProvider` está montado (`app/providers.tsx:54`), mas **nenhum componente usa `m.*` nem `AnimatePresence`**. O grep por `<m.` e `AnimatePresence` só acha a reexportação em `design-system/v2/motion-elements.ts:1`.
- Ninguém instalou Rive, Lottie nem auto-animate no `apps/web/package.json` deste ramo.
- Duas leis vêm do dono: a animação só roda em **evento real** (regra R1: montagem, refetch e troca de filtro não animam), e **o que é infinito para** (rodada 3, 04/10/2026, "três pulsos e para": no Mac Intel do dono, a GPU ficava a 93-95% com a tela parada).
- O frontend de cobrança que existe hoje está **abaixo** da linguagem Brasa. A seção da maquininha do garçom não tem nenhum movimento. O painel de pagamento da mesa anima `width` e usa spinner infinito para esperar o cliente. O seletor da Point Mini usa px crus e tem um foco declarado de forma inválida (detalhes no §8). O frontend novo precisa subir até a Brasa, e não copiar esses vizinhos.

---

## 1. Tokens

### 1.1 Cor (Aurora OS terracota; claro em `tokens.css:18-466`, escuro em `tokens.css:507-664`)

| Papel | Token | Claro | Escuro | Observação |
| --- | --- | --- | --- | --- |
| Marca / ação | `--ros-brand`, `--ros-brand-action`, `--ros-brand-strong`, `--ros-brand-soft`, `--ros-on-brand` | `#c63817`… | `#ff6b4a`… | `tokens.css:84-90`. Fixados de novo em `design-100.css:9-46`. O `accent-runtime.ts` troca a marca por filial, então a brasa usa `--ros-brand` e acompanha o acento. |
| Sucesso | `--ros-success` / `-strong` / `-soft` | `#247a55` / `#1c6244` / `#ddeee4` | `#55d39a` / `#7ce0b1` / `rgba(85,211,154,.14)` | `tokens.css:109-111`, `558-560` |
| Perigo | `--ros-danger` / `-strong` / `-soft` | `#c4423e` / `#9d332f` / `#f8e0de` | `#f36a67` / `#f78e8b` / … | `tokens.css:115-117`, `564-566` |
| Aviso | `--ros-warning` / `-strong` / `-soft` | `#956006` / `#855506` / `#f7ecd4` | `#e9b750` / `#f1c977` / … | `tokens.css:112-114`, `561-563` |
| Info | `--ros-info` / `-strong` / `-soft` | `#315c93` / … | `#6ea0d8` / … | `--ros-info-strong` existe desde `tokens.css:209` |
| Crítico / atenção | `--ros-critical`, `--ros-attention` | | | `tokens.css:73-74` |
| Superfícies | `--ros-canvas`, `--ros-surface`, `--ros-surface-raised`, `--ros-surface-soft`, `--ros-surface-inverse`, `--ros-glass` | | | `tokens.css:68-107` |
| Tinta | `--ros-text`, `-soft`, `-muted`, `-disabled`, `-inverse` | | | `tokens.css:77-81`. `--ros-text-inverse` é `#ffffff` no claro e `#201c18` no escuro (`tokens.css:545`). |
| Linhas | `--ros-border`, `--ros-border-strong`, `--ros-overlay`, `--ros-highlight` | | | `tokens.css:91-95` |

Regras de cor que valem para o que vamos desenhar:
- **Texto pequeno usa sempre a variante `-strong`** sobre fundo `-soft`. É o padrão de pílula e chip da casa (comentário em `commerce-v2.css` logo depois do `order-status-ember`). O painel de conta quitada já faz assim: `payment-panel.css:251-259` (borda `color-mix(success 34%)`, fundo `--ros-success-soft`, tinta `--ros-success-strong`).
- **Origem e estado não dividem paleta.** A cor de mesa (`--ros-table-*`, `tokens.css:148-155`) é linguagem só do salão. `--ros-table-payment` (`#594aa9`) **não** serve de "tom da maquininha".
- Hex literal em TSX **reprova a catraca**: todas as áreas que interessam aqui têm baseline 0 (§5.2).

### 1.2 Tipografia numérica

- Família: `--ros-font-display` (Space Grotesk) para total e veredito, `--ros-font-ui` (Hanken Grotesk) para o resto, `--ros-font-mono` (JetBrains Mono) para equação, código e autorização (`tokens.css:7-15`). O caixa mostra o padrão: equação em mono, total em display (`motion-language-contract.test.mjs:305-308`).
- Há 336 declarações de `font-variant-numeric: tabular-nums` em `.css`. O dinheiro grande da cobrança já segue isso: `.paypanel-pix-head strong` (`payment-panel.css:889-896`) e `.paypanel-settled > b` (`payment-panel.css:280-287`) usam display, peso 800, tracking -0.03em e tabular.
- Escala: `--ros-text-2xs` (11 px) até `--ros-text-4xl` (`tokens.css:234-248`). O piso do painel é 11 px (`payment-panel.css:24`).
- Números vivos: `<RollingNumber value="R$ 12.480,50" />` (`ui/components/RollingNumber.tsx:34-117`, `rolling-number.css:55-73`). Só os dígitos que mudaram rolam, alinhados pela direita, em `--ros-duration-story` (720 ms) na `--ros-ease-spring`. A primeira montagem não anima. O leitor de tela lê o valor inteiro. O componente **não** entra pelo barril (`motion-language-contract.test.mjs:214-218`): importe de `ui/components/RollingNumber`.

### 1.3 Forma, espaço, profundidade, camadas

- Raio: `--ros-radius-xs/sm/md/lg/xl/pill` (0,5 / 0,75 / 1 / 1,5 / 2 rem / 999 px), em `tokens.css:270-275`.
- Controle: `--ros-control-sm/md/lg` (36 / 44 / 52 px), em `tokens.css:276-278`. **Armadilha:** a densidade compacta baixa `--ros-control-md` para 38 px e `-lg` para 44 px (`tokens.css:469-479`). Por isso os testes da casa afirmam o piso **literal** `min-block-size: 44px` (`lib/table-operation-design.test.mjs:691-729`) em vez do token.
- Espaço: ritmo de 4 px, `--ros-space-0..24` (`tokens.css:251-267`).
- Sombra: `--ros-shadow-xs/sm/md/lg`, `--ros-shadow-brand` e `--ros-inset-hairline`, com versão escura (`tokens.css:286-298`, `648-658`).
- Foco: `--ros-focus-color` e `--ros-focus-ring`, este último uma **lista de box-shadow** e não uma cor (`tokens.css:301-305`). O anel padrão da V2 é `box-shadow: var(--ros-focus-ring)` (`foundations.css:167-170`). Em cores forçadas vira outline `Highlight` (`foundations.css:261-266`).
- z-index: `--ros-z-base/sticky/nav/overlay/modal/toast` (0 / 20 / 40 / 80 / 100 / 120), em `tokens.css:394-399`.
- **Ponte legada proibida em código novo:** `--accent`, `--dur-fast`, `--ease-out`, `--radius-md`, `--success`… (`tokens.css:409-466`). Esses nomes contam como "legado" na catraca de tokens (§5.2).

### 1.4 Motion (os tokens)

| Token CSS | Valor | JS (`rosMotion`) | Uso da casa |
| --- | --- | --- | --- |
| `--ros-duration-instant` | 80 ms | `duration.instant` | — |
| `--ros-duration-press` | 90 ms | `duration.press` | compressão ao apertar |
| `--ros-duration-fast` | 140 ms | `duration.fast` | saída de superfície (`SURFACE_EXIT_MS`, `ui/use-surface-presence.ts:4`), saída de diálogo |
| `--ros-duration-base` | 220 ms | `duration.base` | anel de brasa do status, fundo de diálogo, View Transition da Conta |
| `--ros-duration-context` | 360 ms | `duration.context` | risco do "ok" (`ds-check-draw`), chegada de linha, saída de ExitPresence |
| `--ros-duration-spring` | 480 ms | `duration.spring` | tudo que abre ou confirma: diálogo, cascata, toast, selo |
| `--ros-duration-drawer` | 520 ms | `duration.drawer` | gaveta e folha inferior |
| `--ros-duration-story` | 720 ms | `duration.story` | rolagem de dígito |
| `--ros-stagger` | 36 ms | `stagger` | fila (`.ros-cascade`), com teto no 8º filho |
| `--ros-ease-enter` | `cubic-bezier(.16,1,.3,1)` | `ease.enter` | entrada e anel |
| `--ros-ease-standard` | `cubic-bezier(.2,0,0,1)` | `ease.standard` | cor, opacidade, respiração |
| `--ros-ease-exit` | `cubic-bezier(.4,0,1,1)` | `ease.exit` | saída |
| `--ros-ease-spring` | `linear()` mola k 380, c 22, m 0,8 (ζ 0,63, sobressalto de 7,6 %) com fallback `cubic-bezier(.34,1.3,.64,1)` **antes** | `spring.brasa` | abrir, confirmar |
| `--ros-ease-drawer` | `linear()` mola k 300, c 26, m 1 (sobressalto de 2,7 %) com fallback `cubic-bezier(.22,1.1,.36,1)` | `spring.drawer` | gaveta, folha |

Fontes: `tokens.css:307-387` e `motion-config.ts:1-32`. O contrato exige que CSS e JS descrevam a mesma mola, que o fallback venha antes do `linear()` (Safari 16.4 a 17.1 no browserslist) e que press e stagger batam (`motion-language-contract.test.mjs:78-116`).

Na WAAPI, a casa lê o token em tempo de execução e guarda o fallback: `readDurationToken` e `readEasingToken` (`ui/flip.ts:270-285`). O `kds/use-kds-motion.ts:45-49` monta pares de token mais fallback, e `animateSafely` tenta o `linear()` e cai no `cubic-bezier` quando o motor recusa.

Hoje três números vivem **literais** fora dos tokens (§11.1 propõe promovê-los):
- 1400 ms de "sucesso segurado": `components/sell/SellCenter.tsx:252` e o comentário de `Button.tsx:23`.
- 2,4 s × 3 de "respiração": `commerce-v2.css:2033` e `billing-v2.css:696`.
- 520 ms de voo: `ui/fly-to.ts:14`.

---

## 2. Animações existentes: inventário e as melhores da casa

### 2.1 Inventário (grep `@keyframes` em `apps/web/src/**/*.css`)

O grep acha uns 70 arquivos com keyframes. Os maiores dialetos são `brain-chat.css` (~90 keyframes do mascote e do chat), `shift-command.css` (20), `floor-v2.css` (17), `delivery-v2.css` (20) e `styles.css` (substrato legado, 37). Existem **pelo menos 19 keyframes de "spin" duplicados**, um por folha: `ds-spin`, `bil-spin`, `paypanel-spin`, `card-machine-picker-spin`, `kds-spin`, `table-operation-spin`, `help-spin`, `mw-spin` e outros. É um anti-padrão (§10).

JavaScript que anima a interface (WAAPI ou rAF):
- `ui/operational-motion.ts:4-73`: mudança operacional.
- `ui/flip.ts` e `ui/use-flip.ts`: FLIP com teto de 8.
- `ui/exit-presence.tsx:32` e `:385`: cópia que sai em 360 ms.
- `ui/fly-to.ts:20-62`: voo do item.
- `ui/components/Toast.tsx:281`.
- `kds/use-kds-motion.ts`.
- `design-system/v2/theme.ts:246`: View Transition do tema.
- `components/brain/use-sinapse-motion.ts:77`.
- `components/floor-map/StudioArcadeOverlay.tsx:50`.
- `RollingNumber.tsx:53`: rAF de um quadro.
- O motor vetorial do login (`docs/design/login-motion.md`: worker, remendos, shadow root, 30 fps).

**View Transitions:**
- Troca de tema em círculo (`design-system/v2/theme-transition.css` + `theme.ts:246`).
- Login para painel (`auth/auth-context.tsx:48-63`, só sem movimento reduzido e fora do modo leve).
- Fila da Conta (`billing-v2.css:2630-2650`): o nome é posto **só durante a troca** (`data-vt="on"`) e o seletor nasce em `html::view-transition-*`.

### 2.2 As melhores da casa (para copiar o gesto, não o arquivo)

| Verbo | Melhor exemplo | Arquivo:linha | O que ensina |
| --- | --- | --- | --- |
| **Peso** (apertar) | `.ds-btn:active` com `scale(.965)` em `--ros-duration-press`, devolvido na mola | `ui/components.css:68-90`, `118-122` | Só a compressão é rápida. A volta tem massa. |
| **Brasa** (toque) | `::after` circular desfocado em `--ros-press-x/y`, acende parado e apaga em 500 ms | `components.css:92-111`; `ui/press-ember.ts:27-62`; versão para elementos não-`ds-btn` em `billing-v2.css:1040-1105` | É a assinatura da casa, sem gradiente. Precisa de `overflow:hidden` ou de `z-index:-1` com `isolation`. |
| **Origem** (abrir) | O diálogo nasce no ponto do último toque, com `ORIGIN_MAX_AGE_MS = 800` | `ui/press-origin.ts:19-73`; `.ds-modal` em `components.css:500-526`; Pix lê o toque **antes da rede**: `PixChargeButton.tsx:48-52`, `140-144`, `billing-v2.css:2436-2445` | Captura a origem no clique quando a superfície só nasce depois de uma resposta de rede. |
| **Estado no botão** | `Button state="loading" \| "success"`: o rótulo fica no fluxo (a largura não muda), o anel gira por cima, `aria-busy`, o clique é engolido sem `disabled`, e o sucesso desenha o risco | `ui/components/Button.tsx:18-119`; `components.css:124-190` | É o padrão para "Cobrar na maquininha" e "Cobrar de novo". |
| **Mudança operacional** | `playOperationalChange`: opacidade .55→1 com translateY 4 px em 240 ms. Publica `data-operational-change` enquanto roda, e o CSS desenha o **anel de brasa** na cor do status | `ui/operational-motion.ts:4-73`; `ui/use-operational-change-motion.ts:5-32`; anel em `features/commerce/commerce-v2.css:1902-1923` | Só dispara quando `identity` é igual e `revision` mudou (R1). Não roda com a aba oculta, fora da tela ou com movimento reduzido. |
| **Confirmação** | A faixa "Pronto" do KDS chega na mola e o ícone salta (`scale .4 rotate(-12deg)` → 1) | `kds/kds.css:971-999` | Vocabulário de "deu certo" sem toast. O ícone do toast usa o mesmo salto (`toast.css:92-95`, `202-206`). |
| **Chegada com massa** | Ticket novo: translateY(-10px) scale(.97) na mola | `kds/kds.css:946-950`, `2411-2416` | Para a linha que entra no histórico. |
| **Fila** | `.ros-cascade`: 36 ms entre filhos, teto no 8º, e **o primeiro só pousa** (sem opacidade, por causa do LCP) | `components.css:965-1011` | Para o conteúdo interno do cartão da cobrança. |
| **Números vivos** | `RollingNumber` | `RollingNumber.tsx`, `rolling-number.css` | Para "restante" e "pago". |
| **Voo** | Um ponto na cor da marca sobe em arco do ladrilho ao total, 520 ms | `ui/fly-to.ts:20-62`; `.ros-fly` em `components/sell/sell.css:733` | Liga a ação ao número que vai rolar. |
| **Pavio** | Barra que queima o tempo restante, pausa com a mão em cima e some sem movimento | `ui/components/toast.css:169-189`, `208-212`, `214-232` | "Tempo correndo é tempo visível". Só para janelas **curtas** (§6). |
| **Respiração finita** | Anel de 2,4 s, **3 iterações**, com transform e opacity | `commerce-v2.css:2027-2045` (caixa aberto); `billing-v2.css:696` e `833` (defeito e atraso da Conta) | Sinal de "vivo" ou "atenção" que para sozinho. |
| **Saída** | `useSurfacePresence`: fecha logicamente na hora e deixa só o visual inerte por 140 ms. `ExitPresence` copia a linha que sai e a desliza 24 px em 360 ms | `ui/use-surface-presence.ts:11-44`; `ui/exit-presence.tsx:32`, `385-401` | Foco, scroll e rede **nunca esperam a animação**. |
| **FLIP** | Só transform, a partir do lugar antigo; teto de 8; tabela pura `decideFlip` (wait/rebase/refresh/keep/animate) | `ui/flip.ts:1-16`, `29`, `108-125` | "Rebase" é a primeira renderização ou a troca de layout, e **nunca anima**. Base para a retomada (§11.4). |
| **Popover ancorado** | O inspetor da mesa nasce na ponta da seta, repetindo o translate de centralização dentro do keyframe | `features/floor/floor-v2.css:2442-2463` | Lembrete: animar só `scale` mata o `-50%`. |
| **Desenho de traço** | `stroke-dashoffset` do anel do Comando do turno | `components/brain/shift-command.css:654-659`, `1884-1888` | Serve para o "check/X" dentro do aparelho. É dialeto: as curvas `--cmd-*` (`shift-command.css:89-94`) são próprias. |

---

## 3. Bibliotecas e custo em bytes

- `apps/web/package.json` traz `motion@12.40.0`, `lucide-react@1.45.0` (a única biblioteca de ícones, cobrada pelo contrato do toast em `motion-language-contract.test.mjs:184`), `three` com `@react-three/*` (só no cosmos 3D e no estúdio) e `@base-ui/react`. **Não estão instalados:** framer-motion (o nome antigo), Lottie, `@rive-app`, auto-animate.
- Como o `motion` está ligado (`design-system/v2/motion.tsx:27-35`): `MotionConfig reducedMotion="user"` com `LazyMotion strict`, e as features (`domAnimation`, `motion-features.ts:12`) chegam por `import()` dinâmico. `domAnimation` **não inclui animação de layout nem arrasto** (essas vêm no `domMax`, que não é carregado). Por isso a casa tem um FLIP próprio.
- Custo indicativo: o chunk `motion-features-*.js` mede **46.928 bytes crus e 17.365 bytes gzip**. **NÃO MEDIDO neste ramo:** é o `dist` do checkout principal, de 11/10 15:52. O `LazyMotion` provavelmente baixa esse chunk ao montar, embora nada use `m.*` (**NÃO MEDIDO** na aba Network). Usar `m.*` num componente novo não acrescentaria o chunk, que já é pago, mas trocaria o idioma da casa, que é CSS + WAAPI e é testável por contrato de texto. Recomendação: **não** introduzir `m.*` na maquininha.
- Orçamentos (`scripts/check-web-bundle-budget.mjs:189-231`, `69`), em KiB gzip do zlib:
  - entry JS ≤ 165;
  - **CSS global ≤ 70**, com catraca mais fina de 68 em `panel-entry-css-contract.test.mjs`;
  - maior rota lazy ≤ 70;
  - caminho inicial do painel ≤ 300;
  - **script transferido por rota ≤ 400**, em brotli q9 mais 300 B de cabeçalho por resposta.
  - Indicativo: o CSS do entry no mesmo `dist` antigo deu 65.808 bytes gzip (~64,3 KiB de 70). **NÃO MEDIDO neste ramo.**
- Consequência: a folha nova vai **importada pelo componente**, viajando com a rota, como `card-machine-link-picker.css` (`CardMachineLinkPicker.tsx:13`), e nunca pelo barril nem pelo entry. Esse é o mesmo motivo do `RollingNumber` fora do barril.
- O substrato legado (`styles.css`, `theme-*.css`, `design-system.css`, `design-100.css`) **só encolhe**: tolerância de 1 KiB em bytes normalizados LF (`check-token-adoption.mjs:11-17`, `365-378`). Nenhuma regra nova da maquininha vai para lá.

---

## 4. Movimento reduzido (a regra Silêncio)

São quatro camadas, e todas valem.

1. **Global V2:** `foundations.css:246-259`, sem camada e com `!important`. Todo descendente de `[data-ui-version="2"]` fica com `animation-duration` e `transition-duration` de 0,01 ms, 1 iteração e `scroll-behavior: auto`. O app do garçom tem a mesma rede em `.wt-runtime *` (`waiter-v3.css:3011-3020`).
2. **Por folha:** o contrato reprova **qualquer `.css` com `@keyframes` sem `prefers-reduced-motion: reduce`** (`motion-language-contract.test.mjs:62-76`). Cada folha zera as próprias regras, e **a ordem importa**: o bloco reduzido vem **depois** da regra que ele desliga, senão perde o empate. Isso foi medido em 17/09 e está anotado em `motion-language-contract.test.mjs:154-161` e em `billing-v2.css:2652-2668`.
3. **No JS:**
   - `playOperationalChange` (`operational-motion.ts:14-15`), `flyTo` (`fly-to.ts:25`) e `flipMotionAllowed` (`flip.ts:121-125`) não animam com a aba oculta, com movimento reduzido ou fora da tela.
   - `useSurfacePresence` termina na hora (`use-surface-presence.ts:19-23`).
   - O `MotionConfig` usa `reducedMotion="user"`.
   - O login e a Conta conferem a preferência antes da View Transition.
4. **O gate de navegador roda tudo com movimento reduzido** (`scripts/check-web-browser-quality.mjs:1853-1855`). Consequências:
   - **nenhuma geometria pode depender de animação**;
   - o primeiro quadro nunca pode nascer com opacidade 0 no elemento do LCP (`components.css:965-974`);
   - o estado intermediário de uma animação **não é medido por ninguém**.

**O modo leve** (`html[data-ros-power="lite"]`, `lib/power-mode.js`, `design-system/power-lite.css`, `theme.ts:84-89`) liga por padrão em todo Mac que não prova ter chip Apple, que é o caso do Mac do dono. Ele tira `backdrop-filter` de superfícies grandes e o `will-change` dos dígitos parados. A regra "o infinito para" saiu dessa folha e **vale para todo mundo** (`power-lite.css:41-52`).

---

## 5. As catracas de design (o que cada uma proíbe ou exige)

### 5.1 `scripts/check-web-design-contract.mjs` (274 linhas, lido inteiro)

- **Proíbe gradiente** (`linear-`, `radial-`, `conic-`, inclusive `repeating-`) numa **lista FIXA** de folhas (`:7-79`, regex em `:82-83`). Há uma exceção por seletor e contagem, o véu da foto do login (`:101-106`).
- A lista não é varredura. **Folha nova só fica protegida se alguém a acrescentar no mesmo PR**: o comentário das linhas 42-52 conta que tables-v2 e billing-v2 ficaram de fora até uma auditoria. **`components/billing/card-machine-link-picker.css` não está na lista hoje.**
- Exige, entre outros contratos de tela (`:168-261`):
  - um H1 só no shell;
  - modo de movimento reduzido no salão, em Entregas, no sino e na operação de mesa;
  - `min-height: 44px` na folha da operação de mesa;
  - `--ros-control-md` presente na guarda `design-100.css`.

### 5.2 `scripts/check-token-adoption.mjs` (451 linhas, lido inteiro)

- Mede por área (`components/<x>`, `features/<x>`, `waiter`, `ui`…) as referências `var(--ros-*)` contra as **legadas**. Legado é qualquer `--nome:` não-`ros-` definido em `styles.css`, `theme-command.css`, `theme-ember.css` **ou na ponte de `tokens.css`** (`:58-63`, `175-187`). Mede também os **hex literais em TSX** (`:189-190`, `259-263`).
- **Catraca** (`:380-408`): nenhuma área sobe. Área **nova** nasce com zero legado e zero hex em TSX.
- Baseline atual (lido de `scripts/baselines/token-adoption.json`): `components/billing`, `waiter`, `components/table-action`, `components/sell`, `components/cash`, `features/commerce`, `ui`, `components/ui`, `features/operations`, `components/orders` e `kds` estão **todas com 0 legado e 0 hex TSX**. Um único `var(--accent)`, `var(--dur-base)`, `var(--ease-out)` ou `#fff` num `.tsx` dessas áreas **reprova**.
- **Não proíbe** px nem hex em CSS: conta `cssHexLiterals`, mas não faz gate. "Medidas só por tokens" é regra da casa sem catraca automática.

### 5.3 `scripts/check-web-accessibility-contract.mjs` (444 linhas, lido inteiro)

- É uma lista **fixa** de afirmações sobre arquivos específicos (relatórios, integrações, onboarding, plataforma, abas compartilhadas, login): `lang`, H1 único, `role="alert"`/`status`, `aria-live`, foco visível com seletor nomeado, `aria-modal`, roving focus nas abas. Ela **não olha** a cobrança, a Conta nem o garçom. A11y da maquininha não é coberta por essa catraca.
- O que cobre telas dinâmicas é o **gate de navegador** (`check-web-browser-quality.mjs`): contraste ≥ 4,5:1 por elemento (`:5837-5841`), alvo ≥ 24 px no ponteiro grosso (`:5795-5817`), estouro horizontal, H1 único e foco. O piso de 44 px é afirmado **por tela** em contratos próprios (`table-operation-design.test.mjs:244-256`, `691-729`; o sino em `:6818`).

### 5.4 `scripts/check-i18n-adoption.mjs` (189 linhas, lido inteiro)

Mede três coisas em **`.ts` e `.tsx`** fora de `src/i18n`, excluindo testes (`:42-52`):
1. caracteres acentuados, **inclusive em comentário** (`:40`, `:90`; daí a regra "comentário sem acento" em todo `.ts`/`.tsx`);
2. nós de texto JSX com duas palavras ou mais (`:56-65`);
3. props `label`/`hint`/`title`/`placeholder`/`aria-label`/`description` com literal de duas palavras (`:69-79`).

**Arquivo novo** com qualquer uma das três reprova (`:131-133`, `146-147`, `161-162`). Folhas `.css` **não** entram, então comentário com acento em CSS é permitido (o `tokens.css` tem).

### 5.5 Outros contratos que mordem movimento e CSS

- `lib/motion-language-contract.test.mjs`:
  - guarda de movimento reduzido;
  - só `ds-spin` e `ds-skeleton-pulse` podem ser `infinite` em `components.css` (`:138-143`);
  - R1 em Pedidos: toda `animation:` atrás de `[data-operational-change]` (`:228-281`);
  - telas aprovadas (KDS, salão, caixa, Venda rápida).
- `lib/css-style-cost-contract.test.mjs`:
  - `::selection` só na raiz (`:146`);
  - `::view-transition-*` nasce de `html` (`:165`);
  - nada de `:where(.a, .b)` como escopo (`:175`);
  - listas com `:has()` separadas (`:196`);
  - o total de seletores no balde universal não sobe (`:226`).
- `lib/table-operation-design.test.mjs`:
  - piso de 44 px no painel de pagamento (`:691-729`);
  - **breakpoints de largura medem a tela, não a janela** (`:814`): `@container`, nunca `@media (min/max-width)` novo nas folhas de `table-action`;
  - `vh` proibido na lista da rodada (`:731-`): use `dvh`.
- `lib/haptics-contract.test.mjs`: o módulo nunca lança, a preferência `ros-haptics` vem ligada por padrão e os momentos do garçom disparam a vibração.
- `lib/conta-o-que-falta-entrar.contract.test.mjs` (Conta): respiração em 3 iterações (`:700-708`) e a ordem cascata × respiração.

---

## 6. Háptica e som

- **Háptica:** `lib/haptics.ts:1-50`. `haptic("confirm" | "success" | "warning" | "error")` com padrões 10 / [12,40,18] / [30,60,30] / [60,80,60] ms (`:10-15`). Detecta suporte (no iOS Safari é no-op), nunca lança, e respeita `localStorage ros-haptics` com o padrão LIGADO. Existe um interruptor no `WaiterShell.tsx:605`. É usada **só no app do garçom** (`WaiterOrder`, `WaiterTableDetail`, `WaiterCheckout`) e no alarme de pedido (`features/commerce/order-alarm.ts:218-270`).
  - Na maquininha legada do garçom, a háptica já segue o tom do veredito do cancelamento (`WaiterCheckout.tsx:1012-1028`: "o toque no aparelho segue o tom, e não o clique").
  - **Mas** o envio ao aparelho vibra `success` (`WaiterCheckout.tsx:942`), igual à aprovação (`:852`). O bolso do garçom diz "deu certo" quando só **foi enviado**. Proposta: `confirm` no envio e `success` só no aprovado.
- **Som:** só Web Audio, sem arquivo.
  - `lib/alert-sound.ts` (`playAlertSound(critical)`, bipe de 660 Hz ou bipe duplo de 880 Hz) é ligado por "Ativar som nos alertas" e chamado no sino, em Pedidos e na Produção.
  - `kds/kds-sounds.ts` tem volume, mudo e silêncio por minutos.
  - `features/commerce/order-alarm.ts` é o alarme de pedido novo.
  - Ninguém toca som em pagamento. Se o dono quiser um "aprovado" sonoro no balcão, isso é uma **decisão nova**: atrás de preferência, no padrão Web Audio de `alert-sound.ts` e nunca por padrão.

---

## 7. Estado no próprio elemento, duas linhas, 44 px e container queries

- **Sem toast na tela de operação** (memória do dono, 11/09): o feedback acontece **no elemento**. A linha viaja, o botão diz "Enviando…" e depois o estado final, a faixa aparece no cartão, o desfazer é uma barra presa ao cartão, e o erro que exige decisão vira estado visível no item.
  - O seletor da Point Mini cumpre: `role="alert"` no bloco (`CardMachineLinkPicker.tsx:170`, `216`, comentário em `:25-26`).
  - **O Pix da Conta não cumpre**: `toast.success` e `toast.danger` em `components/billing/PixChargeButton.tsx:54`, `68`, `101`, `173` e `175`. Não copie.
- **O recado sobrevive ao ramo:** no garçom, a nota do cancelamento vive fora dos ramos "cobrança viva" e "sem cobrança" (`WaiterCheckout.tsx:2207-2223`). Sem isso, a explicação sumiria no mesmo render em que o botão some. O motivo da recusa também sobrevive ao toque (`:2231-2248`).
- **O tom do recado é semântico:**
  - "O cliente já pagou", vindo do botão de cancelar, é **verde** e não vermelho (`waiter-v3.css:3357-3364`);
  - o incerto tem tom **próprio**, de aviso (`:3371-3376`);
  - a cobrança morta perde a roda girando, porque "a tela prometeria algo que não vai acontecer" (`payment-panel.css:830-836`, `PaymentPanel.tsx:972-978`).
- **Duas linhas no máximo** a 360-390 px, nos dois temas: título curto em negrito mais uma linha, botão com rótulo numa linha, alvo ≥ 44 px e ≥ 12 px das bordas (memória de 03/10). A guarda automática existe para a **loja** (`check-menu-browser-quality.mjs` e `apps/web/scripts/measure-storefront-phone-lines.mjs`). **No painel e no garçom não há catraca**: medir à mão ou estender a guarda.
- **Alvo de 44 px:**
  - `.ds-btn-md` mede **40 px** (`components.css:203-207`) e `.ds-btn-sm` mede 32 px. Para tela de toque use `size="lg"` (48 px) ou ponha `min-block-size: 44px`.
  - O garçom usa 48 px (`3rem`) no trilho de débito e crédito, de propósito (`waiter-v3.css:3248-3265`).
  - O CSS global aplica `translateY(1px)` a **todo** `button:active` sem camada (`styles.css:243-245`). Um botão custom novo herda esse "pulo", a menos que tenha regra própria de peso (o `.ds-btn` vence por especificidade).
- **Container queries** (memória de 18/08 e `payment-panel.css:37-60`):
  1. o elemento **não consulta o container que ele mesmo abre**: `paycol` mora na coluna da conta e `paycard` no cartão de registrar (`payment-panel.css:1333`, `1350`);
  2. a consulta compara a **caixa de conteúdo**: o `scrollbar-gutter` come 10 px;
  3. a cascata base do contrato tem de ignorar `@container`;
  4. o `cqi` declarado no próprio container resolve contra o container de fora.
- **Altura da faixa viva da mesa:** `.paypanel-live` é a "terceira faixa" da coluna de fechamento (`payment-panel.css:838-849`). O orçamento medido é ~515 px de caixa, e o QR foi limitado a 220 px por isso (`:851-866`). O cartão da maquininha **não pode** fazer a coluna voltar a rolar.

---

## 8. Como estão hoje as telas que vão cobrar na maquininha

| Superfície | Onde | Movimento hoje | O que precisa subir |
| --- | --- | --- | --- |
| Mesa / PDV | `components/table-action/PaymentPanel.tsx:931-1016` (faixa `paypanel-live`), `payment-panel.css` | `--pp-ease` local literal `160ms cubic-bezier(.2,0,0,1)` (`:20`); a barra de progresso anima **`width`**, que é layout (`:232-238`); espera da maquininha com `Loader2` girando **para sempre** (`PaymentPanel.tsx:998-1003`, `payment-panel.css:1211`); "Registrar" é um botão custom com `translate` no hover e sem brasa (`:1134-1172`); quitado sem nenhuma entrada (`:251-287`) | Tokens `--ros-*`, Peso e Brasa no CTA, barra por `transform: scaleX`, momento "Conta quitada" coreografado |
| Point Mini (vínculo depois) | `components/billing/CardMachineLinkPicker.tsx`, `card-machine-link-picker.css` | Só spinner. Px crus (`:7-15`, `72-91`). **Foco inválido:** `outline: 2px solid var(--ros-focus-ring)` em `:95` usa uma lista de box-shadow como cor; a declaração cai no valor inicial (sem outline). O anel visível que sobra é o `box-shadow` da V2 (`foundations.css:167-170`). **NÃO MEDIDO** no navegador. A folha **não está** na lista do design-contract. | Corrigir para `box-shadow: var(--ros-focus-ring)`; tokens de espaço e raio; Peso e Brasa nos candidatos; entrar na lista |
| Conta | `components/billing/*`, `billing-v2.css` | É a tela mais Brasa da cobrança: brasa nos botões (`:1040-1105`), recibo da origem (`:1215`, `2565-2570`), View Transition na fila (`:2630-2650`), respiração finita. **Mas** o Pix usa toast. A barra `bil-progress-track i` anima `inline-size` (`:1342-1348`). | Maquininha sem toast; barra por transform |
| Vender (balcão) | `components/sell/SellCenter.tsx`, `sell.css` | Referência aprovada: `Button` com `state`, sucesso segurado 1,4 s (`SellCenter.tsx:249-253`, `675-679`, `1182-1194`), voo até o total (`:506`), `RollingNumber` no total (`:1179`), selo que salta (`sell.css:408-421`) | Encaixar a cobrança no mesmo estado do botão |
| Caixa | `components/cash/CashCenter.tsx`, `commerce-v2.css` | Métricas com `RollingNumber` e ponto que respira 3× | O valor entra e rola |
| Garçom | `waiter/routes/WaiterCheckout.tsx:2200-2432`, `waiter-v3.css:3225-3376` | **Nenhum movimento** no bloco da maquininha. O app inteiro usa o dialeto `wt-rise/wt-fade/wt-slideup` de 140-180 ms com `ease-out`, **sem nenhum token de motion** (grep por `ros-duration`/`ros-ease` em `waiter-v3.css` = 0), embora esteja sob `data-ui-version="2"` (`WaiterShell.tsx:246`, `WaiterApp.tsx:49`). Os tokens `--wt-*` apontam para `--ros-*` (`waiter-v3.css:13-51`). | Folha da cobrança na mola de gaveta, com háptica por tom |

Contraste calculado (fórmula WCAG, **NÃO MEDIDO** no navegador), relevante para o "aprovado":
- `.ds-btn.is-success` pinta `color: #fff` sobre `--ros-success` (`components.css:165-171`). No claro (`#247a55`) dá **5,3:1**. No escuro (`#55d39a`) dá **~1,9:1**: o risco branco do sucesso fica abaixo de 3:1 no tema escuro.
- `--ros-text-inverse` sobre `--ros-success` dá **5,3:1 no claro** (branco) e **~9:1 no escuro** (`#201c18`). Ele é a tinta "on-success" que funciona nos dois temas sem token novo.
- No mesmo raciocínio, branco sobre `--ros-danger` no escuro (`#f36a67`) dá ~3,0:1. Para "recusado", use fundo `-soft` com tinta `-strong`, nunca bloco cheio com `#fff`.

---

## 9. Princípios para o frontend da maquininha (síntese do que a casa já decidiu)

1. **Um idioma:** CSS com tokens `--ros-*` e WAAPI pelos helpers de `ui/`. Sem `m.*`, sem curva própria e sem número solto. Apelidos locais (`--maq-*`) só apontam para `--ros-*`, como `--pp-*` e `--wt-*` fazem com cor. O `--cmd-*` (`shift-command.css:89-94`) mostra o dialeto que **não** se repete.
2. **Só evento real anima (R1).** A primeira renderização, a reidratação, o refetch e a troca de mesa "rebaseiam" sem animar (`flip.ts:100-119`, `use-operational-change-motion.ts:15-24`).
3. **O infinito para.** Só a **espera de rede** (enviar, cancelar) pode girar. **A espera do cliente não gira**: ela respira 3× e fica parada, porque o estado continua na tela.
4. **Só no compositor.** Use `transform` e `opacity`. Nada de `width`, `stroke-width`, `box-shadow` ou `filter` animados em laço (`production-motion-performance.test.mjs:102`, `power-lite.css:13-21`).
5. **A lógica não espera a animação.** Foco, rede, scroll e travas mudam na hora, e o visual inerte sai depois (`use-surface-presence.ts:6-10`).
6. **O estado final é o mesmo com ou sem movimento** (gate em modo reduzido). O elemento líder nunca nasce com opacidade 0.
7. **O feedback mora no elemento**, com `role="status"` para mudança, `role="alert"` para falha que pede decisão, `aria-busy` no botão e no máximo 2 linhas.

---

## 10. Anti-padrões (o que não fazer)

1. **Toast** em qualquer tela de cobrança (mesa, Vender, caixa, Conta, garçom). O precedente ruim é `PixChargeButton.tsx:54-175`.
2. **Spinner infinito enquanto o cliente decide** ou enquanto a order está `at_terminal`. Os precedentes são `PaymentPanel.tsx:998-1003` e o spinner do seletor da Point Mini. Para a espera de rede, use o `ds-spin` do `Button`.
3. **Mais um `@keyframes *-spin`** numa folha nova. Já são pelo menos 19.
4. **Animar propriedade de layout**: a barra por `width`/`inline-size` (`payment-panel.css:237`, `billing-v2.css:1347`) ou um cartão que cresce por `height`. Use `transform: scaleX/scaleY`, FLIP ou `grid-template-rows` sem transição.
5. **Número solto:** `160ms`, `180ms ease-out`, `cubic-bezier` literal ou `1400` repetido. Use os tokens (ou promova-os, §11.1).
6. **Ponte legada** em código novo (`var(--accent)`, `--dur-*`, `--ease-out`, `--radius-*`, `--success`) e **hex em TSX**. Reprova a catraca nas áreas com baseline 0.
7. **`disabled` para "carregando"**. Use `Button state="loading"`, que guarda o foco, avisa com `aria-busy` e engole o clique.
8. **Animar em montagem**: o cartão da cobrança "chegando" toda vez que a mesa reabre ou o F5 reidrata. **Repetir a celebração** do aprovado ao voltar à tela.
9. **Geometria que depende da animação**, ou o primeiro quadro do elemento líder com opacidade 0 (LCP).
10. **Gradiente** na folha nova, e **esquecer de pôr a folha nova** na lista de `check-web-design-contract.mjs:7-79`.
11. **`@starting-style`**, `transition-behavior` e `interpolate-size`: o browserslist inclui Safari 16.4 (`package.json`), e o grep por `@starting-style` no `src` dá 0. Entrada vem de `@keyframes from`. `linear()` na WAAPI precisa de fallback (`kds/use-kds-motion.ts:45-49`).
12. **Foco quebrado:** `outline` com `var(--ros-focus-ring)` (`card-machine-link-picker.css:95`). O foco da V2 é `box-shadow: var(--ros-focus-ring)`, e em cores forçadas é outline `Highlight`.
13. **Tinta `#fff` literal** sobre preenchimento de sucesso ou perigo (`components.css:168`). No escuro reprova (§8). Use `--ros-text-inverse` ou o par `-soft` com `-strong`.
14. **Tremor ("shake") no erro.** A casa não tem esse verbo para erro (o único tremor é o do sino, `alerts-bell.css:81`, `313-326`). Erro é estado no item, mais um anel de brasa no tom de perigo.
15. **Confete ou celebração** em fluxo de dinheiro. A paleta de confete existe só no mascote da Sinapse.
16. **Mensagem com mais de 2 linhas** a 360-390 px, botão espremido ou rótulo quebrado, alvo < 44 px (`ds-btn-md` tem 40 px), e o piso de toque escrito como `var(--ros-control-md)` (vira 38 px no compacto).
17. **`@media (max-width)`** novo dentro de `table-action/*` (use `@container` em `paycol`/`paycard`), **`vh`** (use `dvh`) e o elemento consultando o próprio container.
18. **Seletor caro:** `:where(.a, .b)` como escopo, `::view-transition-*` sem `html`, e seletor universal novo (`css-style-cost-contract`).
19. **Acento em comentário de `.ts`/`.tsx`** e texto cru em JSX ou prop (`check-i18n-adoption`). Texto novo nasce em `t()`, com pt-BR e en-US.
20. **Háptica igual para tudo**: vibrar `success` no envio e no aprovado. **Som por padrão**.
21. **`backdrop-filter`** na folha ou no cartão da cobrança: o modo leve do Mac do dono teria de desligá-lo. Superfície chapada opaca.
22. **Mentir no estado:** roda girando ao lado de "expirou", ou verde em "não deu para confirmar". O tom segue o veredito (`waiter-v3.css:3357-3376`).

---

## 11. PROPOSTA: vocabulário de motion da cobrança na maquininha

### 11.1 Tokens a usar (e três que valeria promover)

**Usar como estão:**
- tempo: `--ros-duration-press`, `-fast`, `-base`, `-context`, `-spring`, `-drawer`, `-story`; `--ros-stagger`;
- curva: `--ros-ease-enter`, `-standard`, `-exit`, `-spring`, `-drawer`;
- cor: `--ros-brand`, `--ros-brand-action`, `--ros-brand-soft`; `--ros-success` / `-strong` / `-soft`; `--ros-danger` / …; `--ros-warning` / …; `--ros-info` / …; `--ros-text-inverse` (tinta "on-success");
- superfície e forma: `--ros-surface-raised`, `--ros-surface-soft`, `--ros-border`, `-strong`; `--ros-radius-md` (cartão) e `--ros-radius-pill` (chip do aparelho); `--ros-shadow-sm` (cartão vivo), `--ros-shadow-brand` (CTA);
- tipografia e foco: `--ros-font-display` (valor), `--ros-font-mono` (autorização e NSU), `--ros-text-2xl` (valor no cartão), `--ros-text-sm` / `-xs`; `--ros-focus-ring`.

**Apelidos locais da folha nova** (só apontam, sem valor próprio): `--maq-tone` (o tom do estado, trocado por `[data-maq-state]`), `--maq-tone-soft`, `--maq-tone-ink` (o `-strong` correspondente) e `--maq-ember` (`color-mix(in srgb, var(--maq-tone) 34%, transparent)`).

**Promover a token** (opcional, com custo: muda `tokens.css`, `motion-config.ts`, a paridade em `motion-language-contract` e o `docs/movimento-brasa.md`):

| Token novo | Valor | Hoje literal em |
| --- | --- | --- |
| `--ros-duration-hold` | 1400ms | `SellCenter.tsx:252` e a doc do `Button` |
| `--ros-duration-breath` | 2400ms, sempre com `3` iterações | `commerce-v2.css:2033`, `billing-v2.css:696` |
| `--ros-duration-fly` | 520ms | `fly-to.ts:14` |

Sem a promoção, a maquininha usa os mesmos literais **com comentário apontando a origem**, como as folhas já fazem.

### 11.2 Anatomia do "cartão da cobrança" (a mesma nas cinco telas)

O cartão tem cinco partes:
1. **Chip do aparelho**: nome amigável mais o caixa, com um ponto de estado, em pílula. Nunca o id cru (lacuna medida: `deviceLabel` mostra o id).
2. **Valor**: display, tabular e `RollingNumber`.
3. **A frase que se fala em voz alta**, maior que o estado técnico (já decidido em `waiter-v3.css:3310-3317`), no máximo 2 linhas.
4. **Linha de estado** com `role="status"`.
5. **Ações**: no máximo duas, rótulo em 1 linha, ≥ 44 px.

Depois do aprovado entra o **comprovante** ("Elo •••• 1234 · aut. 123456", com a autorização em mono).

**Glifo do aparelho** (arte nova, chapada, `currentColor`, sem gradiente): um retângulo de tela com o valor espelhado. É o "palco" dos verbos abaixo. **Mockup antes de código**: a regra do dono é que o mockup aprovado é lei visual.

Onde mora em cada tela:
- **Mesa:** na faixa `.paypanel-live`, dentro do orçamento de ~515 px e sob `@container paycol`.
- **Vender:** em folha acima da `.sell-bar`.
- **Conta:** no recibo `.bil-rc`.
- **Caixa:** no painel de recebimento.
- **Garçom:** em folha inferior, `--ros-duration-drawer` com `--ros-ease-drawer`, nascendo do polegar como o `salon-table-sheet-in`.

### 11.3 Coreografias

Os tempos são relativos ao evento. "Reduzido" é o que fica com `prefers-reduced-motion: reduce`: sempre o estado final, sem caminho.

**A. Envio ao aparelho** (`created` → `at_terminal`)

| t | Elemento | Movimento | Token | Fonte do gesto |
| --- | --- | --- | --- | --- |
| 0 | CTA "Cobrar R$ 27,50 na maquininha" | Peso (`scale .965`) e Brasa no ponto do dedo; a origem é lida **no clique** (`readRecentPressOrigin`) | `--ros-duration-press` | `Button.tsx`, `PixChargeButton.tsx:48-52` |
| 0 → resposta | CTA | `state="loading"`: o rótulo fica, o anel gira por cima e o clique é engolido. **Única rotação permitida no fluxo inteiro.** | `ds-spin` | `components.css:137-163` |
| resposta | Cartão vivo | Nasce do CTA (`applyPressOrigin` com a origem guardada), `scale .94→1` e `opacity 0→1` | `--ros-duration-spring` + `--ros-ease-spring` | `bil-rc-in`, `.ds-modal` |
| +0 a +108 ms | Filhos do cartão | Fila de 36 ms. O valor (primeiro filho) **só pousa** | `--ros-stagger` | `.ros-cascade` |
| +120 ms | Ponto de voo | **"O valor viaja até o aparelho"**: o ponto sai do valor no formulário e pousa na tela do glifo em arco | 520 ms, `--ros-ease-standard` | `flyTo` |
| +640 ms | Tela do glifo | Anel de brasa **na cor da marca**, uma volta, e o valor aparece na tela do glifo | `--ros-duration-base` + `--ros-ease-enter`; 240 ms | `order-status-ember`, `playOperationalChange` |
| +640 ms | Háptica (garçom) | `confirm` (10 ms), e **não** `success` | | `haptics.ts:10-15` |
| +640 ms | Anúncio | `role="status"`: "Enviado para Point Smart 2 · Caixa 1. Peça para aproximar ou inserir o cartão." | | |

**B. Aguardando o cartão** (`at_terminal`, pode durar minutos)

- O ponto do chip do aparelho **respira 3×** e para (2,4 s × 3, com transform e opacity), como `cash-open-breathe` (`commerce-v2.css:2027-2045`). Depois fica **parado e aceso**: o estado continua na tela.
- **Nada gira.** O tempo é **texto**: "há 0:42" mais "expira 14:32", atualizado a 1 Hz pelo relógio compartilhado, que re-renderiza só a folha do tempo (`production-motion-performance.test.mjs:90`). O pavio (`toast.css:169-189`) **só nos últimos 30 s** antes de expirar, janela curta como a do toast. Pavio de 15 min seria um infinito disfarçado.
- Cancelar: o botão secundário existe **só onde o aparelho aceita** cancelar em `at_terminal` (Point Smart 1/2, fato E8). Nos outros, a frase instrui "Cancele na maquininha". Isso é estado, não botão morto.
- A rede caiu: a linha de estado vira aviso ("Sem conexão. A cobrança continua na maquininha.") com `playOperationalChange` na troca. Quando a rede volta, mais uma troca. O cartão **não** some.

**C. Aprovado** (`processed`): coreografia de ~2,1 s, só por evento visto ao vivo

| t | Elemento | Movimento | Token |
| --- | --- | --- | --- |
| 0 | Tela do glifo | Fundo `--ros-success-soft`, o risco do "ok" se desenha (`stroke-dashoffset`) com 70 ms de atraso | `--ros-duration-context` + `--ros-ease-enter` (`ds-check-draw`) |
| 0 | Pílula de estado | Anel de brasa em `--ros-success`, uma volta; texto "Aprovado" em `--ros-success-strong` | `--ros-duration-base` |
| 0 | Ícone `CircleCheck` | Salta (`scale .4 rotate(-12deg)` → 1) | `--ros-duration-spring` + `--ros-ease-spring` (`kds-confirm-pop`) |
| +36 ms | Comprovante | Chega na fila (translateY 0,75 rem) | `ros-cascade-in` |
| 0 | Háptica / anúncio | `success` · `role="status"`: "Aprovado. Elo final 1234." | |
| +480 ms | Ponto de voo | Do valor do cartão até "Pago" (ou o total do caixa) | 520 ms |
| +1000 ms | "Pago" / "Restante" | `RollingNumber` rola; a barra cresce por `transform: scaleX` | `--ros-duration-story` / `--ros-duration-spring` |
| +1400 ms (segura) | Cartão vivo | **Conta não quitada:** sai pelo `ExitPresence` (360 ms, `--ros-ease-exit`) e a linha nova do histórico **chega** (translateY -8 px, `--ros-duration-context`) com `data-operational-change` uma vez. **Conta quitada:** o painel dá lugar ao bloco "Conta quitada", que nasce na mola de `bil-rc-in` (scale .94) com o total rolando; "Finalizar" ganha Peso e Brasa. **O foco não é roubado.** | |

**D. Recusado** (`failed`; ou recusa do banco mapeada pelo servidor)

- A tela do glifo desenha um **X** com o mesmo verbo do risco (360 ms), sobre `--ros-danger-soft`.
- Pílula: anel de brasa em `--ros-danger`, uma volta. A borda do cartão faz transição para o tom de perigo (`--ros-duration-base`, `--ros-ease-standard`). **Sem tremor.**
- A mensagem tem no máximo 2 linhas, o motivo vem do provedor e o anúncio é `role="alert"`: "Cartão recusado pelo banco. Peça outro cartão ou outro meio."
- Ações trocam **no lugar**: primário `Button lg` "Cobrar de novo R$ 27,50" e secundário "Outro meio". O conteúdo do botão troca com a transição do `.ds-btn-content` (opacity em `--ros-duration-fast`, transform na mola). O valor e a escolha débito/crédito **ficam**.
- Háptica `error`. O cartão **não some sozinho**: a decisão é do operador.

**E. Cancelado** (`canceled`; ou veredito do cancelamento)

- O cartão recua (opacity e `scale .98`, `--ros-duration-fast`, `--ros-ease-exit`) e a escolha de método volta na fila.
- O **recado fica fora dos ramos**, como em `WaiterCheckout.tsx:2207-2223`, com tom pelo veredito:
  - neutro com `role="status"`: "Cobrança cancelada na maquininha.";
  - **verde** quando o cancelamento descobre que "o cliente já pagou" (segue para a coreografia C sem a celebração);
  - **aviso** no "não deu para confirmar", persistente, com `role="alert"`.
- Háptica pelo tom (`WaiterCheckout.tsx:1020-1028`).

**F. Expirado** (`expired`)

Igual a E, em tom de aviso: "A maquininha não recebeu cartão a tempo." Ação: "Cobrar de novo". O pavio dos últimos 30 s termina **antes** de o estado chegar. Se o servidor demorar, o pavio para no zero e fica (`animation-fill-mode: forwards`).

**G. Pede conferência** (`action_required`)

- Tom de aviso, **persistente**, com um anel de atenção que respira 3× e para.
- A frase manda conferir na tela da maquininha. As ações dependem da permissão (decisão do produto).
- Sem auto-dismiss e sem verde até haver prova. Este é o estado do "dinheiro incerto": a cor nunca afirma o que não sabe.

**H. Retomada** (F5, reabrir a mesa, trocar de tela, outro aparelho)

- A primeira renderização é **rebase** (`decideFlip`): o cartão aparece **pronto, sem entrada, sem voo e sem brasa**, com um kicker estático "Retomado" na linha de estado.
- Se o estado mudou **enquanto a tela estava visível**, roda a coreografia do novo estado. Se mudou longe da tela (já `processed`), mostra o estado final estático e a linha do histórico **sem** chegada.
- A ordem de reidratação (cobrança viva antes da escolha de método) evita o 409 medido no legado.

**I. Aparelho indisponível** (sem conta, sem aparelho, fora do modo PDV, ocupado, provedor fora)

- **Nenhum cartão nasce.** O CTA volta a `idle` e o motivo fica **sob o botão**, com `role="alert"`, no máximo 2 linhas e uma ação só quando ela existe: `RETRY`, "Parear maquininha" ou "Chamar o gerente" (`lib/point-terminal.js:80-114`; o legado esconde o CTA quando o motivo não tem retentativa, `WaiterCheckout.tsx:2310-2317`).
- O chip do aparelho troca de tom com `playOperationalChange`. Háptica `error`.

### 11.4 Como provar (antes do PR)

1. A folha nova entra em `check-web-design-contract.mjs:7-79` e ganha bloco reduzido **depois** das regras (a guarda automática do `motion-language-contract` cobra a existência).
2. Um contrato da tela, no molde de `motion-language-contract.test.mjs:283-336`, afirma:
   - toda `animation:` atrás de evento (`[data-operational-change]` ou `[data-maq-state]` que só muda por evento);
   - nenhum `infinite` além do `ds-spin` do CTA;
   - `RollingNumber` importado fora do barril;
   - Button com `state`;
   - nenhum `toast` importado nos arquivos da cobrança;
   - piso `min-block-size: 44px` literal.
3. As catracas `check:web:tokens`, `check:web:i18n`, `check:web:design` e `check:web:bundle`, mais a varredura de **classe sem CSS e CSS sem classe** (memória `classe-sem-css`).
4. Medição das **2 linhas a 360 e 390 px, claro e escuro**, à mão ou estendendo a guarda da loja ao painel e ao garçom. Contraste da tinta `--ros-text-inverse` sobre o sucesso no escuro.
5. `pnpm bench:web:mac-intel` (régua do Mac do dono) com o cartão em `at_terminal` parado: depois das 3 respirações, **zero quadros** com a tela parada.
6. Validar a interface por avaliação de estado computado em vez de captura de tela (memória `preview-screenshot-socket`), e fazer a bancada antes e depois com um verificador independente (memória `bem-feito-acima-de-rapido`).
