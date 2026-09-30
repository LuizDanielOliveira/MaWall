# 08 — Adversarial critic: COMPLETENESS of the gap analysis vs the approved design

Written 2026-09-29. Lens: every element, text, state, variant, animation and interaction in `scratchpad/design/Loja App.dc.html` (template `T:16-1036`, script `S:1037-1408`) and every canvas prop in `Loja App - Telas.dc.html` (`C:` line refs) that `07-gap-analysis.md` MISSED or left under-specified. Rows below refer to `07-gap-analysis.md` §1 row numbers ("row N") and decisions ("D-N").

Method: the two design files were read in full (all 1410 + 70 lines); the gap analysis was read in full (585 lines); reader reports 01–06 were grepped for the topics below to see whether the omission started in a reader report or in the synthesis. Repo facts quoted here were verified by reading the file cited (`path:line`), nothing was modified. Where I could not verify, the item says so.

Verdict up front: the gap analysis is strong on *data plumbing* (models, routes, contracts, freeze) and weak on *product states the design does not draw but the product will hit on day one* — the guest path, the failure endings, the logged-out account tab, the address form, the dark/desktop/a11y matrices that the gates already run. Four of those are blockers because an implementing agent cannot build the screen from the gap analysis as written.

---

## 1. BLOCKERS — the design has no drawing AND the gap analysis has no spec

### B1. The GUEST identification form does not exist in the design and the gap analysis says only "re-skin"
- Design: checkout section 4 "Seus dados e resumo" renders a read-only customer row `AR · Ana Ribeiro · (98) 98877-0142 · status no WhatsApp · Alterar` (`T:561-565`). There is no name input, no phone input, no "lembrar meus dados", no privacy consent anywhere in the 13 screens. `Alterar` has no handler (`T:564` is a `<span>`, not a button). The design assumes every buyer is logged in; D8 ships login DARK, so 100 % of launch traffic is guest.
- Gap analysis: row 74 says "yes — `customer {name, phone}`, `rememberCustomer`, `input[type=tel]`, `input[autocomplete=name]`, `.shop-co__consent`… SF: re-skin; the consent checkbox STAYS". It never says WHAT the guest section looks like, where the two inputs live in the v5 language, what `Alterar` does, or how the STEPS variant (step 3 "Revisar", `S:1302 showItems: ckA||step===3`) collects the data — in the design, step 3 shows only review rows + summary, so a guest in STEPS has no place to type a phone number at all.
- Fix: add a design-derived spec for the guest variant of section 4 in BOTH checkout variants: (a) collapsed state = the design's customer row with initials from the typed name, phone masked by `maskPhone`, `Alterar` toggles (b) an inline editor inside the same white card (`input[autocomplete=name]`, `input[type=tel]`, "Lembrar meus dados neste aparelho" toggle in the design's 46×28 switch language `T:656`, `.shop-co__consent` checkbox with the privacy-notice link) that auto-opens when `customer.name`/`phone` are empty; in STEPS the editor is the first block of step 3 before the review rows. Keep the gate selectors of §4.2 intact. Write it as row 74a with the exact strings.

### B2. The "Conta" tab and the home avatar have no defined behaviour when `capabilities.customerLogin === false` — which is the launch state (D8)
- Design: 4-tab bar `Cardápio · Pedidos · Cupons · Conta` (`T:936-942`), avatar `AR` on both home headers (`T:44`, `T:78`), account screen fully logged-in (`T:862-899`), login screen (`T:900-935`), `logout → login` (`S:1404`).
- Gap analysis: row 2 lists the 4 tabs unconditionally; row 17 "guest shows a person icon → `/entrar`"; row 117 "Screen hidden unless `capabilities.customerLogin`"; row 112 account = `StoreCustomerAccount`. Nothing says what tapping "Conta" or the avatar does when the login screen is hidden. As written, the fourth tab leads to a screen that does not exist.
- Fix: decide and write (as D24): either (i) a **device-account** "Conta" screen for guests — profile header from `readCustomer()` (`shop:customer:v2`) or "Seu perfil neste aparelho", rows "Meus dados" (name/phone editor), "Meus endereços" (local `addresses[]` from row 68), "Filial preferida" (switcher), "Ajuda e contato" (`tel:`/`wa.me`), "Privacidade" (notice version + "apagar meus dados deste aparelho"), Clube teaser only when `store.loyalty` — with the Clube card/rewards/"Sair da conta" hidden; or (ii) a 3-tab bar when `customerLogin=false` and the avatar hidden. (i) is recommended: it keeps the approved chrome and gives the LGPD "apagar dados" affordance a home. Also define the account screen's states for `customerLogin=true` but not logged in (login CTA hero) — the design only draws the logged-in state.

### B3. Failure endings and the pre-accept state have no rendering; the 7-rung real ladder is never mapped onto the design's 4 steps
- Design: tracking timeline has exactly 4 steps per mode with hard-coded copy (`S:1066 STEPS`, `T:714-726`), status `0..3`, first step already "Pedido confirmado · 9:44 · pagamento aprovado". There is no cancelled, refused, expired, refunded, payment-failed, awaiting-payment, or "store has not accepted yet" drawing anywhere (`start="tracking"` + `status` prop only, `C:56`).
- Reality: `JourneyStep` is a closed 10-value enum incl. `RECUSADO | EXPIRADO | CANCELADO` (`apps/menu/src/api.ts:441-451`); `ordinalOf` returns `-1` for those and `trailFor` returns `null` (`apps/menu/src/state/journey.ts:46-72, 156-162`) — i.e. the existing screen deliberately draws a "desfecho" card instead of a ladder; `TrailKey` has 10 rungs incl. `payment` inserted only when `awaitingPayment` (`journey.ts:19-38, 178-188`); refund copies are regex-locked (§4.2 "Refund / void copy").
- Gap analysis: row 96 "before accept show 'Aguardando a loja confirmar'" (one sentence), row 97 "journeyStep values are closed — never add a step", §4.2 keeps refund strings. No mapping table, no drawing for the four bad endings, no drawing for `payment` ("Aguardando pagamento" rung while the Pix/card is unsettled — the tracking route hosts the Pix panel per row 94, but the TIMELINE under it is undefined).
- Fix: add a table `TrailKey → design step index → title/sub copy per modality` (sent→step 1 "Pedido enviado · aguardando a loja confirmar" (current, pulsing); payment→step 1 sub "aguardando o pagamento"; accepted+preparing→step 2 "Em preparo"; ready|readyPickup|dispatched→step 3 with the three modality titles; delivered|pickedUp|concluded→step 4). Add a "desfecho" card spec in the v5 language for `RECUSADO/EXPIRADO/CANCELADO` (ink card like `T:467`, icon, `t.track.expiredBody` etc., CTAs "Pedir de novo" → `reorderPastOrder` and "Falar com a loja"), and state where the paid-badge (`T:705`) goes for `paymentStatus` ≠ PAID (`payRefundPending` etc.). Without this, S3 will invent it.

### B4. The delivery ADDRESS ENTRY screen has no design and no spec, yet the design's only entry point is a dead button
- Design: `+ Novo endereço` (`T:463`) has no `onClick`; saved addresses are static `ADDRS` (`S:1070`); `modeInfo` for entrega assumes an address exists (`S:1234`). No CEP/number/complement form anywhere.
- Reality: `AddressStep.tsx` (`/endereco`) collects `postalCode` (8 digits), `number`/`withoutNumber`, `complement`, `reference`, quotes on blur and handles `400 postalCodeUnknown` (`apps/menu/src/screens/AddressStep.tsx:42-90, 280-285, 516-531`).
- Gap analysis: row 68 "'Novo endereço' → `/endereco`"; Wave 2 gives S3 ownership of `AddressStep.tsx` with no target design; §5 D-list has no entry.
- Fix: write an explicit v5 spec for AddressStep (header pattern `T:346-349`, white 16-radius field cards like `T:639`, CEP → auto-fill line, number + "Sem número" toggle, complement, reference, live quote card "Taxa R$ X · 30–50 min" or the out-of-area error card, CTA "Usar este endereço"), the return path (back to checkout with the new address selected and re-quoted), and what `modeInfo` shows on home with no address (see m2). Add it to §5 as an owner-visible deviation ("screen the mock did not draw").

---

## 2. MAJOR — states/elements present in the design or unavoidable in the product, missing or under-specified in the gap analysis

### M1. Tenant-specific copy and art are hard-coded in the design; the gap analysis never classifies which strings are per-tenant
- Design strings that only make sense for a fish shop: search placeholder `Buscar peixe, petisco, bebida…` (`T:137`); no-results hint `Tente "peixe", "camarão" ou "cerveja".` (`T:221`); timeline sub `a cozinha já está no seu peixe` (`S:1066`, all three modalities); aviso `Retire no balcão e ganhe pontos em dobro` (`S:1229`); eyebrow `Peixaria & Petiscaria` (`T:50`, covered as tagline); hero fish line-art SVG (`T:40`); Clube reward copy `caldinho grátis` (`T:213`, `T:874`).
- Gap analysis: row 28 "empty-state copy in `t.menu`", row 55 handles the empty-cart suggestion, row 18 handles the tagline. The placeholder, the no-results hint, the timeline subs, the "pontos em dobro" rule and the fish art are not addressed. "Pontos em dobro" implies a pickup multiplier that `LoyaltyProgram` (§3.1) does not have.
- Fix: (a) search placeholder = `Buscar em <first 3 category names>…` derived client-side, or `BranchSettings.publicSearchPlaceholder VARCHAR(48)`; (b) no-results hint = top-3 popular item names; (c) timeline subs generic (`a cozinha já está preparando`); (d) drop "pontos em dobro" or add `LoyaltyProgram.pickupMultiplier Int CHECK 1..3` + earn logic; (e) hero art = cover photo when present, else accent gradient + `M` watermark only (no fish paths); (f) reward names come from `LoyaltyReward.name` — the teaser sentence must be templated `Faltam {n} pts para {nextReward.name}`.

### M2. Overlay stacking order and one-modal-at-a-time rules are not specified
- Design z-ladder: sticky cats 20 (`T:140`), bag bar 30 (`T:226`), tab bar 35 (`T:937`), product sheet backdrop/box 40/41 (`T:235-236`), branch sheet 60/61 (`T:988-989`), welcome popup 70 (`T:1008`), payment overlay 80/81 (`T:945-947`), status bar 90 (`T:1028`), toast 95 (`T:979`), notification 96 (`T:982`). Popup shows only on home (`S:1240`), notif only on tracking/pix/home (`S:1316`), pay overlay only on checkout/card (`S:1382`), bag bar also under the product sheet (`S:1202,1235`).
- Gap analysis: row 5 "must not stack with toast"; row 41 "`Sheet.tsx` stays the ONLY modal implementation". Nothing on: popup vs branch sheet on boot (1c and 1d are both `start="home"`), popup vs product deep link, whether the bag bar stays tappable under a sheet (design: sheet backdrop covers it), toast position when the bag bar/tab bar are hidden (design pins toast at `bottom:170px`), notif vs 3DS sheet.
- Fix: write a stacking table with `--shop-z-*` tokens and a modal queue rule (only one `Sheet` open; the welcome popup waits until no sheet is open and the route is `menu`; opening the branch switcher dismisses the popup; toasts render above sheets; the notification banner is suppressed while the payment overlay is up).

### M3. Pix EXPIRED / not-paid outcome and the post-"Já fiz o pagamento" feedback are undrawn and unspecified
- Design: timer counts down from 15:00 to `0:00` and stays there (`S:1306-1308`); "Já fiz o pagamento" navigates to tracking and fires a notification (`S:1308 onPaid`).
- Gap analysis: row 89 "Announcements at 300/60/0 s stay"; row 93/D16 "immediate poll only; never marks paid". Nothing on what the panel shows at 0 s (charge expired → ticket expired by `public-order-expiry.service.ts`, journey `EXPIRADO`), nor what the user sees after tapping the button (the design changes screen; the product will not).
- Fix: specify (a) expired panel: timer chip turns ink `Expirou`, QR dimmed, CTA `Fazer um novo pedido` (rebuild cart from `placed` lines via `rebuildCart`), body `t.track.expiredBody`; (b) button feedback: `Já fiz o pagamento` → disabled `Conferindo…` for one poll cycle, then inline line `Ainda não recebemos a confirmação — pode levar até 1 min` (never a toast pile), the timeline below scrolls into view.

### M4. Dark theme, forced-colors and text-200 % variants of the new surfaces are not specified, although the gates already run them
- Design is light-only with hard inks: bag bar `#1c1917` (`T:226`), tab bar `rgba(255,255,255,.96)` (`T:937`), closed aviso `#1c1917` (`S:1229`), Clube banner (`T:207`), mesa card (`T:467`), current-order card (`T:811`), 3DS sheet paper (`T:959`), login hero gradient (`T:901`), card faces (`T:603-606`), promo band `#fbe7cc/#6b3408` (`T:414`, `T:675`, `T:786`, `T:793`).
- Reality: `data-theme ∈ light|dark|auto` is live (`state/accent.ts:190-203` per report 01 §), and the PUB-03 matrix runs `light/dark/forced-colors/text-200%/motion` scenarios (report 01 §3.x, `check-menu-browser-quality.mjs:405-500`).
- Gap analysis: row 123 adds two promo tokens "in BOTH dark blocks" and stops.
- Fix: a token table for every new surface (`--store-ink-surface`, `--store-ink-on`, `--store-tabbar-bg`, `--store-promo-bg/ink`, `--store-hero-*`, `--store-card-face-*`) with light AND dark values; forced-colors fallbacks (chips whose only affordance is background — mode control `T:63`, category pills `T:142`, slots `T:490`, tags `T:783` — need a border in `@media (forced-colors: active)`); text-200 % rules for fixed heights (44/58/60 px CTAs, 84 px tab bar, 322 px hero, 196 px spacer) → `min-height` + `rem`.

### M5. Desktop/tablet rendering of the nine new screens is undefined
- Design: 390×832 phone only (`T:33`, `C:` `hint-size="390px,832px"` on all 25 cards).
- Reality: `wideViewport = useMediaQuery("(min-width: 62rem)")` drives a 3-zone layout; the ratchet also runs `desktop 1280×800` (report 01 §, `check-menu-browser-quality.mjs:399-402`).
- Gap analysis: row 2 "desktop ≥62rem keeps 3-zone layout, tab bar mobile-only"; D3 "always SHEET on ≥62rem". Nothing for orders, coupons, account, login, rate, builder, card screen, cart-as-screen vs aside, banners/stories width, hero height.
- Fix: one rule per screen (recommended: a centred 480 px column for orders/coupons/account/login/rate/card/builder inside the existing shell, tab bar replaced by the existing `StoreBar` links, hero capped at 260 px with the identity block left-aligned, banners 2-up, stories unchanged), written as row 128 with the breakpoint.

### M6. Table ("Na mesa") mode: three states the design leaves open and the gap analysis does not close
- `Trocar` on the mesa card (`T:470`) has no handler; `modeInfo` "Mesa 12 · identificada pelo QR code" (`S:1234`) assumes a token; the segmented control always offers "Na mesa" (`S:1231`); canvas 1k combines `mode="mesa" when="agendar"` (`C:43`).
- Gap analysis: row 69 (token, DTO, accept path), D5 (capability). Missing: what "Na mesa" does when no `?mesa=` token was scanned; what `Trocar` does (no camera API in the browser flow); whether TABLE accepts `scheduledFor` (design says yes; operationally odd).
- Fix: (a) "Na mesa" pill rendered only when a resolved table token is in `sessionStorage` (even if `acceptsTable`); (b) `Trocar` opens a small `Sheet` "Aponte a câmera do celular para o QR da outra mesa" + "Continuar nesta mesa"; (c) decide D25: scheduling hidden for TABLE (recommended) — and if kept, the DTO must accept it.

### M7. Closed store WITHOUT scheduling is not a state in the design; the gap analysis maps only the schedulable closed state
- Design: closed branch forces `when='agendar'` (`S:1196`), bag label `Agendar pedido` (`S:1235`), aviso CTA `Agendar` (`S:1229`), checkout "Agora" dimmed with `Loja fechada` (`S:1291`).
- Reality: `canScheduleWhenClosed` is a real false-able prop; ordering is disabled when closed and not schedulable (`apps/menu/src/screens/MenuScreen.tsx:111,165,597,723`; `CheckoutScreen.tsx:129,459,539,674`).
- Gap analysis: rows 3, 19, 25, 70 all assume scheduling; no row for closed + `scheduleEnabled=false` (a setting the gap analysis itself introduces in §2.6).
- Fix: spec the state: status chip `Fechado · abre às 18h`, aviso without CTA (`Fechado agora · abre hoje às 18h`), bag bar hidden, product/quick-add CTAs disabled with the existing copy, checkout unreachable (`enterCheckout` refuses), "Agora" and "Agendar" both absent.

### M8. Error, validation and refusal surfaces: the design draws none; the gap analysis maps two
- Design has zero error states (no field error, no 409/422/429, no coupon refused, no out-of-area, no OTP wrong code, no card declined) except the card-screen shake + red inset `#d0342c` (`S:1353,1160,1377`).
- Gap analysis: §4.2 covers card declined (402) and unknown outcome; row 63 "min/max messages stay". The journeys `coupon-refused`, `fix-quantity-from-checkout` and the whole `describeCheckoutFailure` table (report 01) get no v5 visual.
- Fix: enumerate every existing surface (`.shop-error` block + button, `role=alert` field errors, `#change-error`, coupon refused chip, quote expired banner, store closed 409, captcha challenge, rate-limit 429, OTP `CUSTOMER_OTP_INVALID`) and pin ONE v5 treatment: inline card with `inset 0 0 0 2px var(--store-danger)` (token for `#d0342c`), title + hint, never a toast pile (owner rule). Add `--store-danger` to both dark blocks.

### M9. Accessibility semantics for the new components are not specified; the design's markup is not usable as-is
- Design markup: `<article onClick>` with a nested `<button>` (`T:171,181`, `T:190,196`) — nested interactive; stories/banners are buttons whose only content is an emoji + label; the five stars all carry `aria-label="Estrela"` (`T:778`); day/slot/troco/maquininha/tag chips are toggle buttons without `aria-pressed` (`T:485,490,532,539,783`); banner dots are decorative `<i>` (`T:92,132`); the mode control is three buttons (the gap correctly keeps native radios, row 23); the tab bar is a `<nav>` of buttons without `aria-current`; toast/notif have no live region in the design.
- Gap analysis: no a11y column anywhere; only the inherited `Sheet` and `FulfillmentPicker` pins.
- Fix: add a per-component semantics table: product card = one `<button>`/link for the card body + a sibling quick-add button (never nested); stars = `radiogroup` with `aria-label="1 estrela"…"5 estrelas"`; chips = `aria-pressed`; rails = `role="list"`/`listitem`; dots `aria-hidden` + sr-only `Banner 2 de 3`; tab bar `<nav aria-label="Seções">` + `aria-current="page"`; toast `role="status"`, notification `aria-live="polite"`; carousel `aria-roledescription="carrossel"`. The `check-menu-browser-quality` a11y scenarios will otherwise regress.

### M10. Payment list: PIX_ON_DELIVERY has no card design, and copy is not mode/intent-aware
- Reality: `PaymentIntent` includes `PIX_ON_DELIVERY` (`apps/menu/src/api.ts:198`) and `intentsFor` orders it last (report 06 §, `state/online-payment.ts:203-275`). The design draws four cards only (`S:1285-1288`).
- Gap analysis: row 71 flags only the voucher card as omitted by the design. Also unaddressed: maquininha sub `Crédito ou débito · levamos a máquina` (`S:1288`) is wrong for retirada/mesa; the processing overlay copy `Falando com o seu banco…` (`T:953`) is wrong for Pix/cash/on-delivery submissions (in the design the overlay exists only for card, `S:1162`; row 8 says "while `sending`" for all).
- Fix: define the fifth and sixth cards (Pix na entrega: outlined pix diamond icon; Vale-refeição: ticket icon) in the design language; mode-aware subs (`levamos a máquina` only for delivery; `pague no balcão` / `pague na mesa`); overlay copy per intent (`Enviando seu pedido…` for non-card, `Falando com o seu banco…` only for CARD_ONLINE).

---

## 3. MINOR — inaccuracies, undocumented deviations and missing details

### m1. Half-and-half replacement rule is described backwards; cart-line naming unspecified
- Design `S:1264`: with two halves selected, tapping a third does `nx=[nx[0],x.id]` — keeps the FIRST, replaces the SECOND. Gap row 50 says "oldest replaced". Also: line name `Travessa P` with one half vs `Travessa P meio a meio` with two, sub `Traíra + Camarão · Pirão de peixe` (`S:1268`); builder has no quantity stepper and no observation field (unlike the product screen `T:267-283`). Fix: correct row 50; spec the line label and the missing qty/obs (qty only editable in the cart).

### m2. Home `modeInfo` for entrega with no remembered address is undefined (`T:68`, `S:1234`). Fix: `Informe seu endereço para ver a taxa` → tap opens `/endereco`.

### m3. Coupon micro-states not carried over
- Applied-but-inapplicable copy `vale só para entrega` (`S:1273`); "Aplicado" button toggles the coupon OFF on the coupons screen (`S:1333`); applying with a non-empty cart navigates to the cart (`S:1333`); checkout totals row reads `Cupom {code}` (`T:574`) while the cart reads `Cupom` (`T:410`); code input is `text-transform:uppercase` (`T:840`); `until` is free text (`Só esta semana`, `Toda sexta`, `S:1065`) while the gap derives it from `endsAt` only; no empty state for "nenhum cupom público". Fix: add each to rows 59/110/111; add `Coupon.untilLabel VARCHAR(24)?` or accept the derived-only rule as a deviation in §5.

### m4. Banner target kinds miss the design's own third banner
- Banner 3 targets the coupons TAB (`S:1225 onClick:()=>this.tab('coupons')`), not a coupon code; §2.3 `targetKind` has `COUPON` (+code) but no screen target. Fix: add `SCREEN` kind with `coupons|orders|account`.

### m5. Clube teaser insertion point is hard-coded "after Petiscos" (`S:1218 bannerAfter:id==='petiscos'&&!q`) and hidden during search. Gap row 38 does not make it configurable or rule-based. Fix: after the 3rd rendered section (or `LoyaltyProgram.teaserAfterSection Int`), hidden while `query` is non-empty.

### m6. Tracking details dropped
- Done state: big `✓`, eyebrow `Pedido finalizado`, small empty (`S:1318`); ETA block slides in on every status change (`S:1130 [data-eta]`); the map card is rendered for ALL modes (`T:728-734` unconditional; mesa chip `Mesa 12 · salão principal`, pickup chip = store address) while the gap (row 98, D14) renders it only during `SAIU_PARA_ENTREGA` — an undocumented deviation; the header back button goes HOME (`T:703 goHome`), not back; `toque para simular` (`T:713`) is prototype text. Fix: add the done-state copy, the ETA transition, list the map deviation in §5 open question (4), and strip the prototype hint.

### m7. Rate screen edge cases
- Tag vocabulary switches at rating ≥4 (`S:1327`) but selected tags persist across the switch → hidden tags would be submitted under the closed CHECK vocabulary; no review deadline (a 89-day-old `PastOrder` shows "Avaliar", `T:825`); "Avaliar" on a past order needs that order's token → `/p/:token/avaliar`; `Obrigado, Ana!` (`T:791`) for a guest without a name. Fix: clear `tags` on threshold crossing; `publicReviewWindowDays Int DEFAULT 7` enforced server-side (409) and client-side (hide the button); fallback `Obrigado!`.

### m8. Empty states and sub-screens the design skips
- Orders with no history (design always shows 3 `PAST`, `S:1067`); coupons list empty; account rows `Meus endereços`, `Notificações`, `Ajuda e contato` only toast their own title in the design (`S:1337`) — no target screens. Fix: spec three empty states (icon + one line + CTA `Ver cardápio`) and the address-list screen (reuse the checkout radio list + `+ Novo endereço`).

### m9. Toast / notification copy inventory is never enumerated (needed for `t.*` and the dictionary-keys gate)
- `{name} na sacola` (`S:1174`), `{qty}× {name} na sacola` (`S:1255`), `Travessa na sacola` (`S:1268`), `Você está na filial {label}` (`S:1239`), `Cupom {code} aplicado` (`S:1333,1396`), `Código Pix copiado` (`S:1308`), `Cartão confirmado` (`S:1379`), `Confira os dados do cartão` (`S:1377`), `Trocamos para Pix — é só confirmar` (`S:1382`, deferred with D15), `Itens do pedido {id} na sacola` (`S:1332`), `{reward} resgatado · entra no próximo pedido` (`S:1336`), `Bem-vinda de volta, {name}` (`S:1341`, gendered — needs neutral `Bom te ver de novo, {name}`), `Escolha os itens — o horário vem no checkout` (`S:1229`); notification `title = step name`, `text = Pedido {id} · {sub}` (`S:1316`). Fix: add as §1.14 string table with dictionary section names.

### m10. Card-screen hint copy is false under Secure Fields
- `O cartão se preenche enquanto você digita` (`S:1375`) cannot be true (PAN never reaches our JS, report 06 §5.1; D19). Also `Digite o CVV para confirmar · toque no cartão para virar` belongs to the hidden saved-card mode. Fix: hint = `Digite no cartão seguro do processador · toque no cartão para virar`; keep `Os 3 números do verso · nunca guardamos o CVV` (`T:628`, true).

### m11. Animations present in the script but absent from row 13
- Glare sweep on card and processing art (`S:1114`, 2.4 s + 1.8 s end delay); progress bar 1.65 s (`S:1121`); 3DS icon throb (`S:1120`); story ring rotation 6 s (`S:1113`); banner pause 9 s after touch (`S:1391`); account progress fill 1.2 s/300 ms delay (`S:1146`); checkout step stagger ±40 px (`S:1133`); ETA rise (`S:1130`); notification drop with overshoot (`S:1108`); card entrance `translateY(70px) rotateX(40deg)` + tilt settle (`S:1153-1154`); row→card MORPH on selecting "Cartão de crédito" (`setFlip` `S:1156`, `cardIn` `S:1152`, `S:1286,1380`) — the gap mentions only the fly-out on confirm (row 87). Fix: add to the animation spec with durations/easings (`E`, `SPR` `S:1077`) and the reduced-motion rule; mark the morph as optional (it needs the origin rect of the payment row).

### m12. QR centre logo overlay (`T:681`, 42 px over a 208 px code) is not addressed by row 90; over the provider PNG it can break scanning. Fix: drop it, or cap at ≤ 8 % of the code area with the provider's quiet zone intact.

### m13. Prototype-only artifacts the gap analysis should list as NOT-product
- Fake status bar/notch/battery (`T:1028-1032`), phone frame (`T:33`), left "Ir para" jumps panel (`T:17-32`, `S:1387-1388`), `toque para simular` (`T:713`), `card-demo` prefilled `4242…/ANA RIBEIRO/12/29` (`S:1343-1344`, `DEMO_CARD` `S:1080`), prop-change state reset (`S:1094-1095`), hard-coded `9:41`, `9:44`, `10:05`, `#3692`, `(98) 98877-0142`, `AR`, `340` pts, `500` next level, `R$ 6,90` fee, `R$ 100` free-delivery threshold (`S:1210`), `15 min` Pix validity (`T:514`). Only the status-bar TINT survives as `theme-color` (row 1).

### m14. Safe areas: the design's `top:44px`/`top:54px` offsets (`T:42,140,274,288`) and tab bar `padding-bottom:24px` (`T:937`) encode the fake status bar/home indicator. `index.html` already has `viewport-fit=cover` (report 01 §). Fix: `env(safe-area-inset-top/bottom)` on hero controls, sticky nav, tab bar and bag bar; reserve tokens include the insets.

### m15. Upsell "+" adds directly (`S:1272 onAdd:()=>this.quick(p)`) — undefined for items with required modifiers. Fix: `supportsQuickAdd ? quickAdd : open configurator` (same rule as row 37).

### m16. Branch switch = new document; toast cannot survive
- Row 6 makes switching a navigation to `/pedir/<siblingSlug>` (different slug = fresh boot); the design's toast `Você está na filial X` (`S:1239`) and the `when` reset therefore need a `sessionStorage` handoff (`shop:switched-from`). Also unspecified: `Usar minha localização` (`T:995`, no handler in the design) → sort by distance and pre-highlight the nearest; sheet subtitle `Cardápio, preços e horários mudam por filial` (`T:992`); the radio marks the CURRENT branch.

### m17. Home scroll numbers absent from row 15: hero identity opacity `1 - scrollTop/200`, parallax `0.4×scrollTop`, status-bar switch at `scrollTop < 200` (`S:1176-1179`), scroll-spy offset 120 px, `onCat` offset 100 px (`S:1181,1184`), sticky nav `top:44px` (`T:140`). Fix: record them (the gate's `waitForStableStructure` and PUB-03 scroll scenarios depend on deterministic offsets).

### m18. Login step-2 mechanics: 4 boxes are `<span>`s (`T:928`) — the real input must be one `<input inputmode="numeric" autocomplete="one-time-code" maxlength="4">` rendered as boxes; `Trocar` (`T:926`) returns to step 1; `Reenviar em 0:24` → `Reenviar código` action (rate-limited by `resendAfterSeconds`, §3.2); wrong-code state undrawn. The gap (row 121) covers the API but not this UI.

### m19. Orders screen strings: past-order date format `Sáb, 26/09 · Entrega|Retirada|Mesa 8` (`S:1067`), `current.line` = current step title, `current.sub` = `3 itens · R$ 90,90` (`S:1331`), `Anteriores` eyebrow (`T:817`). Row 108 lists fields, not the format.

### m20. "status no WhatsApp" (`T:563`) and the two tracking toggles (`T:743-750`) are hidden by D8/D9 — but the layout of the customer row and of the tracking screen without them is not described. Fix: customer row sub = phone only; toggles section removed entirely (no empty white card).

### m21. Pix expansion note claims `valem 15 min` (`T:514`); row 72 says "keep generic wording unless the API publishes it" — but the real expiry is known client-side after placement (`charge.expiresAt`, row 89). Fix: before placement `o QR vale por tempo limitado`; after placement the timer chip is the source of truth.

---

## 4. Canvas prop → product state matrix (`Loja App - Telas.dc.html` + script `data-props` `S:1037`)

| Prop (canvas) | Values used | Where the gap analysis covers it | Verdict |
|---|---|---|---|
| `start` | 13 screens (`C:` all cards) | §1.1–1.12 | covered; `login`/`account` undefined when login is dark (B2) |
| `home-variant` | `capa` (1a), `promo` (1b) | rows 15, 33, 39, D2, §2.2 | covered |
| `product-variant` | `pagina` (1f), `sheet` (1g) | row 41, D3 | covered |
| `checkout-variant` | `unico` (1j), `etapas` (1l–1n) | rows 64–65, 76, D4 | covered; guest data entry in `etapas` missing (B1) |
| `branch` | `matriz`, `calhau`, `cohama` (closed, 1e) | rows 6, 16, 19, 25 | closed+schedulable only (M7) |
| `popup` | `true` (1c) | row 7 | covered; queue vs sheets missing (M2) |
| `sheet` | `branch` (1d) | row 6 | covered; toast handoff / GPS sort missing (m16) |
| `halves` | `traira,camarao` (1h) | rows 47–53 | covered; replacement rule wrong (m1) |
| `coupon` | `BEMVINDO15` (1i, 1n, 1s) | rows 59, 110–111 | partial (m3) |
| `mode` | `entrega` (1i, 1j, 1n, 1p), `mesa` (1k) | rows 23–24, 69 | mesa open questions (M6) |
| `when` | `agendar` (1k) | row 70 | covered; TABLE+schedule undecided (M6) |
| `pay` | `card` (1m, 1x, 1y), `cash` (1k) | row 71, §4.2 | covered; PIX_ON_DELIVERY/copy (M10) |
| `step` | 1, 2, 3 (1l–1n) | rows 64–65, 76 | covered |
| `status` | 2 (1p) | row 97 | only 0..3; endings & mapping missing (B3) |
| `notif` | `true` (1p) | row 5 | covered |
| `rating` | 5 (1q) | row 105 | covered; tag reset/window (m7) |
| `card-new` | `true` (1v, 1w) | rows 80–82 | covered (saved mode hidden) |
| `card-demo` | `true` (1v, 1w) | — | prototype only; must be listed as non-product (m13) |
| `card-flip` | `true` (1w) | row 81, D19 | covered (heuristic) |
| `card-ok` | `true` (1m, 1x, 1y) | row 73 | covered (no last4) |
| `pay-stage` | `3ds` (1x), `ok` (1y) | rows 8–10, §4.2 | covered; relocated to tracking — the design draws it over checkout; `processing` copy per intent (M10) |
| `loginStep` (script only) | 1/2 | row 121 | UI mechanics missing (m18) |
| `product` (script only) | `traira` | rows 41–46 | covered |
| `chrome` (script only) | false on canvas | — | presentation only |

---

## 5. What the reader reports had and the synthesis dropped (second-hand check)
- Report 01 §(design summary, line 406) listed "account (profile, addresses, payment methods, notifications toggles…)" and "login … or continue as guest" — the guest/dark-login consequence (B2) was never followed through.
- Report 01 listed `AddressStep.tsx` as a lazy screen with `data-step-title` — the synthesis assigned it to S3 without a target (B4).
- Report 01 §3.x listed the PUB-03 matrix scenarios `light/dark/forced-colors/text-200%/motion` and `desktop 1280×800` — the synthesis kept only the token-duplication rule (M4, M5).
- Report 06 listed `PIX_ON_DELIVERY` in `PaymentIntent` and `intentsFor` — the synthesis flagged only the voucher card (M10).
- Nothing in 01–06 enumerates the failure endings' UI; the omission (B3) is inherited, not introduced.

## 6. Verified / not verified
Verified by reading: `apps/menu/src/api.ts:196-225, 441-451`; `apps/menu/src/state/journey.ts:1-72, 156-200`; `apps/menu/src/state/steps.ts:24-53`; `apps/menu/src/screens/MenuScreen.tsx:111,165,597,723`; `apps/menu/src/screens/CheckoutScreen.tsx:129,459,539,674`; `apps/menu/src/screens/AddressStep.tsx:42-90, 280-285, 516-531`; `services/api/src/public-store/public-menu.service.ts:52-55, 489` (item `prepMinutes` = `product.preparationTimeMinutes`, so row 32's "yes" is correct); `docs/mockups/loja-app-v5/README.md` (law/index roles). Not verified: the exact a11y scenario list of `check-menu-browser-quality.mjs` (cited via report 01 line 348), whether `t.track.expiredBody` is the only ending copy, and the `Sheet.tsx` API for a queued modal.
