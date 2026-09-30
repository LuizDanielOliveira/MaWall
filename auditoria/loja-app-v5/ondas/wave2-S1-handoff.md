# S1 — Home e casca da loja pública

Data: 30/09/2026. Writer: `audit_storefront`. Checkout autoritativo: `C:\Users\Luiz\Documents\GitHub\MaWall`; código em `restaurant-os`; branch `feat/loja-app-v5`. Base inicial da etapa: `cbee8d2a8af438c54a8d1e6edd39c328ab1fcb67`. Não criei checkout, branch, commit ou push. O HEAD evoluiu por commits independentes do integrador; o SHA usado na verificação final consta na seção de provas. O diff do menu, o recibo de build e o hash do artefato identificam a entrega; a base sozinha não identifica as fontes locais.

**Limite:** checkpoint S1 local, anterior à integração das demais telas. Não é Onda 2 completa, release ou ativação em produção. A prova de fidelidade por capturas do canvas inteiro permanece incompleta. Todas as obrigações restantes são do link público atual, sem adiamento para um app futuro.

## 1. Mapa do design para o produto

Referência: `restaurant-os/docs/mockups/loja-app-v5/Loja App.dc.html`, template e `renderVals()`, e `Loja App - Telas.dc.html` com 1a–1y. Artefatos de protótipo (moldura de telefone, notch, relógio fictício, painel de navegação e dados fixos do mock) não entram no produto.

| Canvas / linhas do template | Implementação e estado do checkpoint |
| --- | --- |
| 1a CAPA; Home 36–235 | `components/StoreIdentity.tsx:157` / `StoreHero`, `.shop-homehero--capa`: capa de 20rem, arte em irmão vazio sem gradiente ancestral do texto, watermark pseudo, seletor de filial, identidade/tagline, status/prazo/rating reais. Logo/fallback vindo do catálogo. Avatar ainda desabilitado até S5. |
| 1b PROMO; Home 36–235 | `StoreHero` / `.shop-promo-header`, `components/HomeContent.tsx:9`: identidade compacta, banner alto antes da modalidade, chips reais, lista/grid contextual do `MenuScreen`. Logo abre informação da filial; nome com chevron abre seletor quando há capability. |
| 1c Na mesa / fechada | Faixa de disponibilidade, próxima abertura e agendamento existentes preservados. QR capturado/resolvido com rótulo, loading, falha e Retry. **TABLE não é opção de envio neste checkpoint**; sessão aberta não implica que pedido TABLE possa ser criado. A tela integral 1c ainda depende do transporte e da integração S3. |
| 1d boas-vindas; 1007–1027 | `components/WelcomeCouponPopup.tsx`, lazy real, `Sheet`: cupom publicado + capability, mostra condições reais; uma vez por aba/slug via `shop:welcome-seen:v1:<slug>`; usar cupom seleciona código para cotação posterior; filial remove popup pendente da fila. |
| 1e filial; 987–1006 | `components/BranchSwitcher.tsx`, lazy real, `state/branches.ts`: GET branches sob demanda, filial atual primeiro, distância somente após GPS solicitado pelo cliente, horário/estado reais. Navegação para outro slug em documento novo, sem copiar QR/conta/sacola. |
| Stories/Home; 36–235 | `components/StoriesRail.tsx`: lista/listitem, ring visto em cinza, `sessionStorage` por slug, até 100 IDs, tolerante a storage bloqueado. Destinos conhecidos do catálogo; indisponíveis ficam conteúdo estático. CATEGORY restaura refinamentos e recebe foco/scroll pela costura do MenuScreen. |
| Banners/Home; 36–235 | `components/BannerCarousel.tsx`: scroll-snap, dots, 4,2s, pausa 9s após toque, pausa separada por hover/foco, botão Pausar/Retomar. Desktop, aba oculta, movimento reduzido e `__menuGate` interrompem avanço. `CampaignArt` usa imagem validada e fallback de preset. |
| Modalidade e info/Home | `src/screens/FulfillmentPicker.tsx` é o caminho real preservado, com radios nativos/fieldset/legend; não existe `components/FulfillmentPicker.tsx`. Retirada/Entrega antigas continuam funcionais. Selecionar Entrega ainda abre `/endereco` como no fluxo antigo, antes da costura de address sheet de S2/S3. |
| Aviso/Home | `state/home-view.ts`: prazo soma `delivery.extraMinutes` apenas em Entrega; faixa usa frete grátis publicado → programa habilitado → notice. Não copia pontos em dobro do mock. Cupom/cotação do servidor continua autoridade monetária. |
| Cardápio/Home | `screens/MenuScreen.tsx`, `ProductCard`, `MenuSearch`: busca/refinamentos/favoritos/sort e scroll-spy existentes; slots para conteúdo v5, featured rail CAPA, cards/lista CAPA/grid PROMO, tags/new/in-cart, quick add somente suportado. Coração sobre thumbnail, + na borda inferior da foto. |
| Clube/Home | `LoyaltyTeaser`: somente capability + programa real; saldo remoto somente se sessão real existir. Não cria nome, saldo ou benefício fictício. |
| Tab bar 936–944 | `components/TabBar.tsx`: quatro botões com contraste e targets reais. Home/Pedidos são os dois destinos entregues. Cupons/Conta desabilitados com motivo acessível até S4/S5. Desktop usa nav normal; mobile nav fixa com safe area e reserva. Não declarar 1s/1t/1u completas por estes slots. |
| Sacola/barra | `BagBar`: estados aberto / fechado agendável / escondido; mantém `.shop-orderbar__btn` e o checkout antigo. O carrinho novo integral pertence a S2. |
| Notificação 981–986 / toast 978–980 | `NotificationBanner`, `Toast.tsx`: API de fila com dismiss; banner suprimido no modal/lock de envio, pausa toast comum; Undo suprimido enquanto aviso visível. Fonte realtime pertence a S3. |
| Pedidos 807–835 / 1s | `screens/OrdersScreen.tsx`, chunk real: histórico básico deste aparelho, vazio honesto, foco no título após lazy load. Pedidos completos, conta remota, repetir, ETA e status v5 continuam S4. |
| Demais 1f–1y | Rotas preparadas; nenhuma tela/chunk fake criado para satisfazer checklist. Produto PAGE, builder, carrinho, cartão novo, STEPS, tracking novo, avaliar, cupons, conta/login ainda têm implementação e provas próprias. |

## 2. Navegação e posse dos arquivos

Inventário do diff S1 (todos sob `restaurant-os/apps/menu/`):

- Novos: `src/api-table.ts`; `src/state/{shop-shell.tsx,modal-queue.ts,branches.ts,table-context.ts,home-target.ts,home-view.ts}` e testes dos cinco módulos puros; `src/components/{TabBar,NotificationBanner,BranchSwitcher,WelcomeCouponPopup,StoriesRail,BannerCarousel,CampaignArt,LoyaltyTeaser,HomeContent}.tsx`; `src/screens/OrdersScreen.tsx`.
- Alterados: `src/App.tsx`; `src/state/{steps.ts,steps.test.ts,visual-viewport.ts,lazy-screens.ts,lazy-recovery.ts}`; `src/components/{BagBar,Icon,MenuSearch,ProductCard,StoreIdentity,Toast}.tsx`; `src/screens/MenuScreen.tsx`; `src/{strings-app.ts,shop-app.css,shop-tokens.css,shop-experience.css}`; `dictionary-keys.test.mjs`, `performance-budget.test.mjs`.
- Evidências deste writer fora do produto: este handoff, `wave2-S1-probe.mjs/json`, `wave2-S1-size.json` e logs. `wave2-S1-review.md` pertence ao revisor. Correção/regressão do harness pertence ao integrador. Nenhuma edição API/web/workflow/variável externa feita por este writer.

Todos os caminhos abaixo são relativos a `/pedir/:slug`.

| Caminho | Route | Estado |
| --- | --- | --- |
| `/` | `menu` | Home S1 |
| `/fechar` | `checkout` | fluxo legado funcional; redesign S3 |
| `/endereco` | `address` | fluxo legado funcional; redesign S3 |
| `/p/:token` | `done`, token | acompanhamento legado, token case-preserving |
| `/enviado` | `done` | só memória; F5 degrada para Home |
| `/produto/:id` | `product`, param | parser pronto, consumidor S2 pendente |
| `/montar/:id` | `builder`, param | parser pronto, consumidor S2 pendente |
| `/sacola` | `cart` | consumidor S2 pendente |
| `/cartao` | `card` | consumidor S3 pendente |
| `/pedidos` | `orders` | histórico básico local S1; complemento S4 |
| `/cupons` | `coupons` | consumidor S4 pendente |
| `/conta` | `account` | consumidor S5 pendente |
| `/entrar` | `login` | consumidor S5 pendente |
| state `{rate:true}` na `/p/:token` | futuro Rate | sem nova rota; consumidor S3 pendente |

`goTo` sincroniza token do tracking + URL; `shell.route.token` aparece somente em `done`. `history.state.shopDepth` distingue back interno de deep link (fallback Home replace). Popstate restaura step/token/param e modalidade. IDs opacos preservam caixa; segmento desconhecido/inválido degrada para Home. As transições recusam navegação durante submission lock.

Na próxima etapa, **um integrador único** escreve App, lazy-screens, strings-app, shop-tokens/shop-app e as montagens comuns. Consumidores S2/S3/S4/S5 usam `useShopShell`, com integration requests explícitos. Não executar literalmente o workflow histórico que cria nove placeholders ou pressupõe `components/FulfillmentPicker`.

Arquivos existentes do pagamento/checkout foram preservados no S1. O esclarecimento mais recente do dono permite UI/costuras auxiliares necessárias com diff e regressão; a semântica de cobrança, cents, provider, idempotência e recuperação continua exigida. Nesta etapa os hashes congelados não mudaram.

## 3. API estável de `useShopShell()`

Fonte de tipos: `restaurant-os/apps/menu/src/state/shop-shell.tsx`. `ShopAccount=null` não autoriza recurso privado; S5 deve separar perfil local de sessão sincronizada. O último contrato do dono é telefone apenas → perfil deste aparelho até o upgrade do Twilio. SMS real futuro precisa prova de posse e adapter server-only; WhatsApp não é auth nesta etapa.

```ts
type ShopAccount = {
  token: string; name: string; phoneMasked: string; since: string;
  loyalty?: { balance: number;
    nextReward: { name: string; missingPoints: number } | null } | null;
};
type ShopNotification = { id: number; title: string; text: string };
type ShopShell = {
  store: Store | null; categories: MenuCategory[] | null;
  availability: StoreAvailabilityObservation;
  capabilities: Store["capabilities"] | null;
  canOrder: boolean; canScheduleWhenClosed: boolean;
  fulfillment: Fulfillment;
  changeFulfillment(next: Fulfillment): void;
  table: { token: string | null; label: string | null; sessionOpen: boolean;
    state: "none" | "loading" | "resolved" | "unavailable" };
  retryTable(): void;
  cart: ReturnType<typeof useCart>;
  addConfigured(item: MenuItem, draft: ConfiguratorDraft,
    editingIndex?: number): boolean;
  quickAdd(item: MenuItem): boolean;
  openProduct(item: MenuItem): void;
  openCategory(categoryId: string): void;
  editLine(index: number): void; removeLine(index: number): void;
  undo: { line: CartLine; index: number; id: number } | null;
  couponCode: string; setCouponCode(code: string): void;
  applyCoupon(code: string): Promise<boolean>;
  quote: Quote | null; totals: CouponTotals; feeLabel: string;
  pointsPreview: number | null; freeDeliveryRemainingCents: number | null;
  inCart(productId: string): number;
  supportsQuickAdd(item: MenuItem): boolean; upsell: MenuItem[];
  customer: CustomerMemory; updateCustomer(next: {name:string;phone:string}): void;
  account: ShopAccount | null; setAccount(account: ShopAccount | null): void;
  route: Route; goTo(route: Route, options?: {replace?:boolean}): void;
  back(): void; pushHistoryState(state: {rate:boolean}): void;
  enterCheckout(): Promise<void>;
  toast(kind: ToastKind, message: string): void;
  notify(title: string, text: string): void;
  notification: ShopNotification | null; dismissNotification(): void;
  modal: ShopModal | null; openSheet(id: ShopModal): void;
  closeSheet(id?: ShopModal): void;
  activeOrders: ConfirmedOrderTransaction[]; pastOrders: PastOrder[];
  wideViewport: boolean; reducedMotion: boolean; paymentOpen: boolean;
};
```

`paymentOpen` significa o lock da submissão atual, não autorização para controlar SDK. O carrinho continua o hook existente. `addConfigured` devolve `true` somente depois de validar catálogo atual, disponibilidade, canOrder/lock, índice de edição, quantidade 1–20, note≤500, duplicados/opções desconhecidas, quantidades inteiras de modificador 1–10, cardinalidade dos grupos e teto da sacola. Usa o helper de preço existente; rejeita HALF_AND_HALF/MAX_OF_SELECTED até o helper/shape S2 ficar pronto, em vez de precificar como soma incorreta. S2 deve manter a semântica booleana para animação/confirmar alteração.

`pointsPreview` é estimativa pelo programa publicado e sessão: floor((subtotal−discount)/100×pointsPerReal), sem multiplicador inventado. `freeDeliveryRemainingCents` é prévia de limiar publicado menos subtotal; S2 deve apresentar como progresso, sem recalcular desconto/cupom contra o quote. Totais/fee cotados são a autoridade. `supportsQuickAdd` exige produto disponível sem configuração obrigatória/seleção padrão problemática.

`openCategory` valida ID do catálogo e emite `{id,sequence}`. `MenuScreen` limpa termo/filtros/sort, espera seção restaurada e então foca heading/rola uma vez. Consumidores não devem decidir destino com `getElementById` sozinho: favoritos/disponibilidade podem ter removido o nó.

Modal: FIFO deduplicado, IDs definidos em `state/modal-queue.ts`; só uma Sheet montada. Filial remove welcome da fila; navegação para fora da Home limpa overlays. Branch/Welcome têm recoverableLazy + fallback acessível/ErrorBoundary real; só módulos efetivamente criados foram registrados.

## 4. Classes, tokens, copy e costuras reutilizáveis

Todas as regras novas estão em uma `@layer screens` de `shop-app.css`; tokens em `shop-tokens.css`, com valores light/dark manual/dark automático. Nenhuma nova fonte, CDN, router, PWA ou `!important`. Texto usa variáveis `--store-text-*`; ícones `IconName` têm caminhos comuns para tabs, pin/location, ticket, phone, clock, star, spark, trash etc. Copy da casca está em `ta` (`strings-app.ts`), mantendo acesso direto por chaves e minificação do dicionário. `tp`/`tu` continuam módulos pendentes; testes não fingem inventário preenchido.

Reutilizar: `.shop-homehero`, `.shop-homechips`, `.shop-home-aviso`, `.shop-stories`, `.shop-banners`, `.shop-banner__copy`, `.shop-tabbar`, `.shop-desktop-tabs`, `.shop-sheet`, `.shop-orderbar__btn`, `.shop-card__hit`, `.shop-card__save`, `.shop-card__add`, `.shop-notification`. Não duplicar uma segunda Sheet, rádio de modalidade ou busca.

Geometria compartilhada: `--shop-tabbar-height:calc(4.5rem + env(safe-area-inset-bottom,0px))`, `--shop-bagbar-height:4.875rem`; z sticky30/tabbar40/bagbar45/sheet60/toast70/notification75/payment80. São tokens da nova casca; não substituir automaticamente os tokens/reservas anteriores do pagamento. Presets publicados de campanha: fry, ember, shrimp, beer, soda, broth, flan, mand, sea. Arte é decorativa em irmãos vazios; texto sempre sobre cor sólida mensurável.

Navbar só monta após catálogo/loja e fontes assentarem. Isso impediu o nav desktop saltar quando hero aparece e o nav mobile causar CLS em texto 200%. O sticky observer agora amplia o root inferior até a altura do documento/viewport: Home alta + categoria + retorno ao topo não deixa a barra compacta cobrindo a capa. Continua exigindo `boundingClientRect.top<0` para compactar, sem timer de classe/medição por frame.

## 5. QR, conta e transporte posterior

`state/table-context.ts` captura `#mesa=<token>` uma vez, remove até fragmento inválido com replaceState e grava cápsula **sessionStorage** `shop:table:v1:<slug>` com 4h. Valida token, slug e expiração; storage bloqueado permite memória da aba. Isso é o contrato D28 aprovado. QR não vai a snapshot, journal de pedido, localStorage, analytics, logs ou backURL. `api-table.ts` usa GET separado, aborto e projeção legacy estrita `{tableLabel,sessionOpen}`. Conta/bearer não são anexados a catálogo/branches.

Antes de enviar TABLE, revalidar TTL da cápsula também numa aba que permaneceu aberta mais de 4h, e validar sessão/contexto atual; não basta o token em RAM resolvido no boot. S1 não fez dispatcher TABLE. Backend tem incompatibilidade real de admission TABLE com `paymentFirst=REQUIRED` + piso de pré-pagamento; não alterar configuração/política monetária para maquiar isso.

Contrato aditivo proposto/aprovado pelo integrador, ainda não consumido aqui: snapshot v5 com `orderProtocol:'v5'`, refs não secretas de account/table/session; `Authorization` e QR apenas efêmeros; header `x-public-order-protocol:v5`; GETtable v5 inclui `tableContextRef`; rota receipt exclusivamente leitura/reconciliação. Consumir somente handoff final/testado do backend, com unknown outcome preservando UUID. Perfil local de telefone não fornece `customerContextRef` nem sessão servidor.

## 6. Provas locais

**Checkpoint funcional local verificado.** Fidelidade visual parcial; matriz integral e a discrepância de pintura da navbar PROMO descrita abaixo ainda não encerradas.

| Prova final | Resultado / comando |
| --- | --- |
| Typecheck | `pnpm --filter @restaurant-os/menu typecheck` passou; build hermético também recompilou TypeScript. |
| Build + receipt + suite | `node scripts/check-frontend-contracts.mjs --app=menu`: menu+portal construídos, recibo validado, **1088/1088**, 0 skip, 88,63s de testes. |
| Núcleo congelado + budgets | Em apps/menu, `MENU_ARTIFACT_REQUIRED=1 node --test payment-rail-freeze.test.mjs performance-budget.test.mjs`: **9/9** (freeze6 + budgets3), 0 skip, 2,08s. Hashes anteriores preservados; nenhum baseline financeiro alterado. |
| Segredos frontend | `node scripts/check-frontend-secret-exposure.mjs`: PASS, storefront/admin sem token secreto/temporário, access_token não público ou sourcemap. O admin escaneado não substitui build/release A1. |
| Browser compare | `node scripts/check-menu-browser-quality.mjs --journey=pickup-simple --journey=modifier-item --viewport=mobile --viewport=desktop --pub03-scenario=mobile-390-light --pub03-scenario=mobile-390-dark --pub03-scenario=mobile-390-text-200 --pub03-scenario=mobile-390-forced-colors --pub03-scenario=mobile-390-motion --pub03-scenario=desktop-light --pub03-scenario=desktop-dark --pub03-scenario=desktop-forced-colors --report=../auditoria/loja-app-v5/ondas/wave2-S1-browser.json`: **passed**, 4 jornadas e 8 PUB03, scoped compare, sem rebaseline. |
| Probe funcional v5/legado | `node auditoria/loja-app-v5/ondas/wave2-S1-probe.mjs` na raiz Git: **8/8**; CAPA/PROMO200 incluídos, runtime/CSP0. Filial Enter nativo inclui text CR; Escape/foco restaurado provados. |
| Harness regressão (integrador) | `wave2-flow-occlusion-probe.mjs/json`: **8/8** positivos e negativos; scroll+clique trusted comprovado. |
| PNG parcial | `S1_CAPTURE_ONLY=1 node auditoria/loja-app-v5/ondas/wave2-S1-probe.mjs`: **3/3** chamadas captureScreenshot, PNG390×844 CAPA/PROMO, 1280×844 desktop. Ainda não é aprovação da composição inteira. |

Receipt final em `wave2-S1-size.json`: commit `8a8bb7a03e9fc302acf3fad7bf74affd46ab74fe`, sourceHash `046558de8eb52b3b2627f33812e573e6fad231f80a9399c57cf05bfb385a3ca9`, artifactHash `4783c079774641f3026846b2f7416423b032bc2bb334fed92996d04c5c43980e`. Browser mediu artefato fresco builtAt `2026-09-30T11:09:32.637Z`, newestSource `11:07:16.984Z`, stale=false. Fontes produto estáveis depois da correção sticky; docs/probes não são alterações de bundle.

Entrada `index-CCuiFN5v.js`: **92.465 B Brotli**, +11.038 B sobre baseline histórico81.427, folga1.250 B até93.715. SHA256 `32a6f5e8c9633a93338aae3d951a3b642b742c5419b70a68d50471a66d412aa1`. Dist total (inclui portal courier) JS166.597 B, CSS35.953 B, fontes111.552 B. Chunks novos: BranchSwitcher1292 B, OrdersScreen370 B, WelcomeCouponPopup520 B. Nenhum nome de chunk inexistente foi pré-registrado. Teto Home não foi elevado.

PUB03 final: LCP256–344ms, INP24–72ms, **CLS0 em todos os oito cenários**; runtime/CSP0 e hardFailures vazios. Closed-card layouts adicionais do harness passaram. Esses números são locais em Chrome154/fixtures e não atestam rede/produção. A verificação ampla financeira/online/public-link/recovery pertence à integração posterior.

Execuções já concluídas antes da última correção sticky: typecheck, build menu+portal, suíte completa **1088/1088**, 0 skips; congelamento 6/6 e performance 3/3. Relatórios: `wave2-S1-tests.log`, `wave2-S1-artifact.log`. Estes logs são evidência histórica desta sessão, não substituem o corte final abaixo.

Revisão independente em `wave2-S1-review.md`: sete P2 corrigidos e relidos (tracking state/URL, pausa hover/foco, ETA, benefício, QR status/Retry, CATEGORY depois de filtros, visto/list stories). O probe final acrescenta a correção sticky alta; a revisão precisa distinguir leitura das medições do writer.

Probe declarado, sem produção: `wave2-S1-probe.mjs` + JSON. Percorre legado390/1280, CAPA/PROMO v5, storage bloqueado, QR falha→Retry; CAPA/PROMO texto200 em verificação final. Navega com taps reais do helper CDP, favorito Burger aria-pressed, CATEGORY após favoritos vazio, foco/restauração e F5 de vistos/welcome, filial atual primeiro/um dialog. O teste da API de rota entre dois tokens + Voltar/Avançar chama o contexto por fiber **apenas no script de auditoria**; não expõe global no produto. HTML/test fixture não é dado de produção. Capturas parciais usam modo separado do mesmo probe, `S1_CAPTURE_ONLY=1`, com `Page.captureScreenshot` limitado a 20s e resultado em `wave2-S1-captures.json`; o harness sem screenshot não constitui impossibilidade de captura.

Browser compare S1 é scoped: pickup-simple e modifier-item mobile/desktop + PUB03 light/dark/200%/forced-colors/motion e desktop, mais layouts fechados executados pelo harness. Não prova jornadas auth/TABLE/cardSDK/recovery nem os 25 estados.

O único coveredControl restante no corte anterior era favorito Burger x307/y776.015625/44×44 sob a navbar opaca que começa y773: completamente fora da área pintada. O probe prova tap real após scroll + estado salvo. Integrador ajustou `surfaceProbe` para recortar exclusivamente controles de fluxo sob rodapé fixo opaco fullwidth e somente quando há espaço restante suficiente para expor o controle inteiro; controles fixos, modais e finais sem scroll seguem negativos. Isto é correção da medição do viewport, não aumento de baseline. Regressão8/8 e compare finalpassed estão registrados juntos.

### Capturas e limite visual constatado

Arquivos reais em `ondas/evidence/S1-capa-390.png`, `S1-promo-390.png`, `S1-desktop-1280.png`, índice técnico `wave2-S1-captures.json`. CAPA89.255 B, PROMO79.783 B, desktop188.251 B. São captura parcial local, não o pacote otimizado≤150KB/estado da Onda5.

CAPA exibe navbar; PROMO PNG repetidamente não mostra os ícones/labels da navbar. DOM/hit test no mesmo estado mostram nav y764/h80, displaygrid, opacity1, visibilityvisible, transformnone, z40, e SVG Home recebe hit em(50,800). Esperar fonts.ready, navbar button, dois frames e500ms não mudou a imagem. `fromSurface=false` produziu superfície preta/vazia do headless e foi descartado; PNG final usa fromSurface=true. **A causa da discrepância de pintura/captura PROMO não está estabelecida.** Não chamar isso de captura impossível ou de fidelidade aprovada: falta confirmar pintura real dessa variante. A prova funcional de tab/foco/contexto continua distinta da imagem.

Revisão visual parcial do integrador também identifica pendências honestas: label Início versus Cardápio do mock, modalidade ativa preenchida em vermelho versus branco, área sólida alta deixando o gradiente CAPA menos aparente. São diferenças a corrigir/reconciliar na integração de fidelidade; não alegar constraint dura para justificá-las. A regra de contraste mensurável continua válida — não remover a proteção só para esconder uma falha do gate.

## 7. Pendências reais e próximos writers

1. S2: Product PAGE/SHEET, builder/MAX_OF_SELECTED com preço canônico, cart integral, coupon quote/upsell/progresso e address chooser, chunks reais + tp. Integrador mantém exclusivo App/montagens/context.
2. S3: SINGLE/STEPS, cartão UI/overlay, endereço, tracking/Pix/avaliação/realtime; preservar comportamento financeiro/provider/idempotência/recovery com regressões reais. Notificações S1 só fornecem casca/API.
3. S4: Pedidos completos + Cupons reais; habilitar seus tabs e targets ao entregar consumidores, sem fingir 1s/1t completos pelo histórico básico S1.
4. S5/integrador: perfil neste aparelho (telefone apenas, disponível sem capability SMS), Account/Login/avatar e apagamento completo; SMS sincronizado somente provider real preparado e autorizado. Nenhuma consulta privada por telefone digitado.
5. A1 admin e Onda5: configuração, matriz completa canvas/erros/offline/temas/teclado, provas de dinheiro/recovery/transporte concorrente, catraca ampla e produção por SHA. Nenhuma variável/serviço externo foi ativado por S1.

Diferenças de fidelidade ainda a provar/corrigir: ring stories estático (rotação conic do mock ainda não entregue); parallax de capa existe, fade de texto durante rolagem foi omitido por leitura/contraste e precisa decisão de revisão; entrega ainda usa redirect legado; Conta/Cupons/avatar são slots explicitamente pendentes. A matriz visual integral continua **incompleta**: capturas parciais CAPA/PROMO/desktop não bastam para declarar os 25 estados, geometria/pixels exatos ou campanha pronta.

O teto Home da campanha continua 81.427+12KiB=93.715 B, independente do teto amplo de desenvolvimento128KiB. Os novos módulos leves BranchSwitcher/Welcome foram divididos para obedecer à entrada; não elevar o limite para pagar próximos módulos. O build seguinte deve tornar qualquer crescimento explícito e manter telas novas lazy.
