/* ═══════════════ PHONE PREVIEW — faithful renderer of the store with the STORE's tokens (apps/menu), fed by public payload + unsaved draft ═══════════════
   • every editable part carries data-hot="<panel>" (+ data-hot-tab) → hover outlines it with "✎ <label>", click opens that panel/tab (3rd path, next to the board and the index)
   • the status bar + dynamic island sit on an opaque safe area as soon as content scrolls under them (no more "Pratos" under the island)
   • scrolling past the cover swaps in the store's real compact header (logo · name · Aberto agora · busca · sacola), as in the live store
   • "Simular: Agora · Fechada · Pausada" only changes the preview (pvOpen), never the store
   • a store that is not on the air is previewed as its DRAFT with a "Fora do ar" ribbon; the 404 is an explicit screen ("Quem abre o link agora") */
const SCREENS = [
  ["home", "Início da loja"], ["welcome", "Pop-up de boas-vindas"], ["info", "Sobre a loja (ⓘ)"], ["product", "Produto"], ["cart", "Sacola"],
  ["checkout", "Finalização · Receber"], ["gate", "Criar conta (finalização)"], ["payment", "Finalização · Pagar"], ["sent", "Pedido enviado"],
  ["coupons", "Aba Cupons"], ["account", "Conta e Clube"], ["track", "Acompanhar pedido"], ["rate", "Avaliar pedido"], ["table", "Pedido na mesa"], ["offline", "Quem abre o link agora"],
];
const SCREEN_LABEL = Object.fromEntries(SCREENS);
const artBg = (k) => `var(--art-${k || "ember"})`;
const imgBg = (u) => `url('${u}')`;
const initials = (s) => (s || "?").split(/\s+/).filter(Boolean).slice(0, 2).map((x) => x[0]).join("").toUpperCase();
const pricePart = (c) => `<small>R$</small>${(c / 100).toLocaleString("pt-BR", { minimumFractionDigits: 2 })}`;
const hot = (panel, label, tab = "") => `data-hot="${panel}" data-hot-tab="${tab}" data-hot-label="${esc(label)}"`;

function storeTheme() { const t = S.ui.pv.theme || S.cfg.theme; return t === "dark" || (t === "auto" && document.documentElement.dataset.theme === "dark"); }
const pvAccent = () => S.ui.pv.accent || S.cfg.accentColor;
function storeStyle() {
  const c = S.cfg, t = (S.ui.panel === "clube" && S.drafts.teaser) || c.loyaltyTeaser, a = pvAccent();
  return `--acc:${a};--acc-ink:${readableInk(a)};--sfc-from:${t.backgroundFrom};--sfc-to:${t.backgroundTo};--sfc-text:${t.textColor};--sfc-accent:${t.accentColor};--sfc-btn:${readableInk(t.accentColor)}`;
}
const statusBar = (light, solid) => `<div class="sf-status ${solid ? "sf-status--solid" : ""}" style="--sb:${light && !solid ? "#fff" : "var(--s-text)"}"><span>19:42</span><span class="sf-status__ic">${ic("wifi")}<i></i></span></div>`;
const tabbar = (on = "menu") => `<div class="sf-tabbar">${[["menu", "home", "Cardápio", ""], ["orders", "receipt", "Pedidos", ""], ["coupons", "ticket", "Cupons", hot("cupons", "Cupons", "lista")], ["account", "user", "Conta", hot("contacliente", "Conta do cliente")]].map(([k, i, t, h]) => `<span class="${on === k ? "on" : ""}" ${h}>${ic(i)}${t}</span>`).join("")}</div>`;
const member = () => S.ui.pv.profile === "member";
function couponsVisible() { return S.w.caps.coupon; }
function welcome() { return S.w.coupons.find((c) => c.isWelcome && c.active && c.isPublic) || null; }
const offTxt = (w) => w.type === "PERCENT" ? `${w.pct}%` : w.type === "AMOUNT" ? brlShort(w.amt) : "Frete";

function heroChips(o) {
  const c = S.cfg, r = S.w.reviews;
  const state = o.k === "open" || o.k === "cashier" ? `<span class="sf-chip sf-chip--open" ${hot("horarios", "Horários", "semana")}>${o.k === "cashier" ? "Aberto com o caixa" : "Aberto agora"}</span>` : o.k === "paused" ? `<span class="sf-chip sf-chip--paused" ${hot("horarios", "Pausa", "pausa")}>${ic("pause")}Pausado · volta ${hhmm(o.until)}</span>` : `<span class="sf-chip sf-chip--closed" ${hot("horarios", "Horários", "semana")}>Fechado</span>`;
  const rate = c.showRating && S.w.caps.reviews && c.reviewsEnabled && r.count >= c.ratingMinReviews ? `<span class="sf-chip sf-chip--rate" ${hot("jeito", "Mostrar a nota", "capa")}>${ic("star")}${String(r.avg).replace(".", ",")}</span>` : "";
  return `${state}<span class="sf-chip sf-chip--time" ${hot("tempos", "Tempo de preparo", "preparo")}>${ic("clock")}${c.prepMinutesMin}–${c.prepMinutesMax} min</span>${rate}`;
}
function modesCard(flat, sel) {
  const c = S.cfg; const modes = [["pickup", "Retirada", c.acceptsPickup], ["delivery", "Entrega", c.acceptsDelivery], ["table", "Na mesa", c.acceptsTable && S.w.caps.table]].filter((m) => m[2]);
  if (!modes.length) return `<div class="sf-modes ${flat ? "flat" : ""}" id="sf-modes" ${hot("recebe", "Como recebe")}><div class="sf-modes__addr">${ic("info")}Esta loja não está recebendo pedidos agora.</div></div>`;
  const on = sel && modes.some((m) => m[0] === sel) ? sel : modes[0][0];
  const addr = on === "pickup" ? `${ic("pin")}${esc(c.address)}` : on === "delivery" ? `${ic("truck")}Informe o endereço para consultar a entrega` : `${ic("utensils")}Leia o QR da sua mesa para pedir`;
  return `<div class="sf-modes ${flat ? "flat" : ""}" id="sf-modes" ${hot("recebe", "Como recebe")}><div class="sf-seg">${modes.map(([k, t]) => `<span class="${k === on ? "on" : ""}">${t}</span>`).join("")}</div><div class="sf-modes__addr">${addr}</div></div>`;
}
function noticeBlock(o) {
  const c = S.cfg;
  if (o.k === "closed" || o.k === "paused") {
    const t = o.k === "paused" ? ["Pausamos os pedidos por alguns minutos.", "Voltamos às " + hhmm(o.until) + ". Você já pode montar a sacola."] : ["A loja está fechada agora.", "Abre " + o.next + (o.special ? " · " + o.special : "") + ". Dá para ver o cardápio, mas não enviar pedido."];
    return `<div class="sf-closed" id="sf-notice" ${hot("horarios", o.k === "paused" ? "Pausa" : "Horários", o.k === "paused" ? "pausa" : "semana")}><span class="sf-closed__ic">${ic(o.k === "paused" ? "pause" : "clock")}</span><div><b>${t[0]}</b><small>${t[1]}</small></div></div>`;
  }
  if (o.k === "cashier") return `<div class="sf-notice" id="sf-notice" ${hot("horarios", "Horários", "semana")}>${ic("clock")}<span>Aberta enquanto o caixa da loja estiver aberto.</span></div>`;
  if (c.notice) return `<div class="sf-notice" id="sf-notice" ${hot("aviso", "Aviso do dia")}>${ic("info")}<span>${esc(c.notice)}</span></div>`;
  if (c.freeDeliveryAboveCents != null && c.acceptsDelivery) return `<div class="sf-notice" id="sf-notice" ${hot("tempos", "Frete grátis", "frete")}>${ic("info")}<span>Entrega grátis acima de ${brl(c.freeDeliveryAboveCents)} nesta filial</span></div>`;
  return "";
}
function liveList(arr, draftKey, panel) {
  let list = arr.filter((b) => b.active && !(b.startsAt && b.startsAt > NOW_ISO) && !(b.endsAt && b.endsAt < NOW_ISO));
  const d = S.drafts[draftKey]; if (d && S.ui.panel === panel) { const i = list.findIndex((b) => b.id === d.id); if (i >= 0) list.splice(i, 1); list = [d, ...list]; }
  return list;
}
function storiesRow() {
  const s = liveList(S.w.stories, "story", "stories"); if (!s.length) return "";
  return `<div class="sf-stories" id="sf-stories" ${hot("stories", "Stories")}>${s.map((x) => `<div class="sf-story"><div class="sf-story__ring"><div class="sf-story__img" style="background:${x.imageUrl ? imgBg(x.imageUrl) + " center/cover" : artBg(x.art)}">${x.imageUrl ? "" : x.emoji}</div></div><span>${esc(x.label || "Story")}</span></div>`).join("")}</div>`;
}
function bannerHtml(b) {
  const st = b.imageUrl ? `background:${imgBg(b.imageUrl)} ${(b.focalX ?? 0.5) * 100}% ${(b.focalY ?? 0.5) * 100}%/cover no-repeat` : `background:${artBg(b.art)}`;
  return `<div class="sf-banner ${b.imageUrl ? "has-img" : ""}" style="${st}">
    ${b.eyebrow ? `<small>${esc(b.eyebrow)}</small>` : ""}<b>${esc(b.title || "Título do banner")}</b>${b.subtitle ? `<p>${esc(b.subtitle)}</p>` : ""}${b.imageUrl ? "" : `<span class="sf-banner__emoji">${b.emoji || ""}</span>`}</div>`;
}
function bannersRow(top) {
  const list = liveList(S.w.banners, "banner", "banners");
  if (!list.length) return S.ui.panel === "banners" ? `<div class="sf-banners ${top ? "top" : ""}" id="sf-banners"><div class="sf-banner sf-banner--empty">Seu primeiro banner aparece aqui</div></div>` : "";
  return `<div id="sf-banners" ${hot("banners", "Banners")}><div class="sf-banners ${top ? "top" : ""}">${list.slice(0, 6).map((b) => bannerHtml(b)).join("")}</div><div class="sf-dots">${list.slice(0, 6).map((_, i) => `<i class="${i === 0 ? "on" : ""}"></i>`).join("")}</div></div>`;
}
function productRail() {
  const c = S.cfg, feat = CATEGORIES.find((x) => x.id === c.featuredCategoryId);
  const items = feat ? PRODUCTS.filter((p) => p.cat === feat.id).concat(PRODUCTS.filter((p) => p.cat !== feat.id && p.top)) : PRODUCTS.filter((p) => p.top);
  return `<div class="sf-search">${ic("search")}Buscar no cardápio</div>
  <div class="sf-cats">${(feat ? [feat, ...CATEGORIES.filter((x) => x.id !== feat.id)] : CATEGORIES).map((x, i) => `<span class="sf-cat ${i === 0 ? "on" : ""}">${esc(x.name)}</span>`).join("")}</div>
  <div id="sf-rail" ${hot("destaques", "Categoria em destaque", "categoria")}><div class="sf-sec"><span class="sf-sec__ic">${ic(feat ? "star" : "trend")}</span><h2>${feat ? esc(feat.name) : "Mais pedidos"}</h2><small>${feat ? "em destaque" : "da casa"}</small></div>
  <div class="sf-rail">${items.slice(0, 4).map((p) => `<div class="sf-pcard"><div class="sf-pcard__img" style="background-image:${imgBg(p.img)}">${p.isNew && c.newBadgeDays > 0 ? `<span class="sf-pcard__tag sf-pcard__tag--new">Novo</span>` : p.top ? `<span class="sf-pcard__tag">Mais pedido</span>` : ""}<span class="sf-pcard__plus">${ic("plus")}</span></div><div class="sf-pcard__t"><b>${esc(p.name)}</b><div class="sf-price">${pricePart(p.price)}</div><span class="sf-eta">${ic("clock")}~${p.eta} min</span></div></div>`).join("")}</div></div>`;
}
function clubTeaser() {
  const t = (S.ui.panel === "clube" && S.drafts.teaser) || S.cfg.loyaltyTeaser, L = S.w.loyalty;
  if (!t.enabled || !L.enabled || !S.w.caps.loyalty) return "";
  return `<div class="sf-club" id="sf-club" ${hot("clube", "Banner do Clube", "banner")}><div class="sf-club__top"><div><small>${ic("sparkles")}${esc(t.eyebrow)}</small><b>${esc(t.title)}</b>${t.description ? `<p>${esc(t.description)}</p>` : ""}
    ${t.showRate ? `<span class="sf-club__rate">R$ 1 = ${L.pointsPerReal} ponto${L.pointsPerReal > 1 ? "s" : ""}</span>` : ""}${t.showPoints && member() ? `<span class="sf-club__rate">Você tem 320 pontos</span>` : ""}</div><img src="${t.imageUrl || IMG.club}" alt=""></div>
    <div class="sf-club__foot"><span>Mais sabor.<br>Mais vantagens.</span><span class="sf-club__btn">${esc(t.buttonLabel)} ${ic("right")}</span></div></div>`;
}
function storeLogo(cls = "sf-logo") { const c = S.cfg; return `<span class="${cls}" style="${c.logoUrl ? `background-image:${imgBg(c.logoUrl)}` : ""}" ${hot("marca", "Logo", "fotos")}>${c.logoUrl ? "" : initials(c.branchName)}</span>`; }
function heroCapa(o) {
  const c = S.cfg, name = c.branchName;
  const bg = c.coverUrl ? `--hero-bg:${imgBg(c.coverUrl)}` : "";
  return `<div class="sf-hero ${c.coverUrl ? "" : "no-cover"}" style="${bg}" ${hot("marca", "Capa", "fotos")}>${c.coverUrl ? "" : `<span class="sf-hero__mark">${esc(initials(c.networkName || name)[0])}</span>`}
    <div class="sf-hero__top"><span class="sf-loc" ${hot("marca", "Nome curto da filial", "nomes")}>${ic("pin")}${esc(c.branchLabel || name)}</span><span class="sf-round">${member() ? `<b style="font-size:14px">MS</b>` : ic("user")}</span></div>
    <div class="sf-brand">${storeLogo()}
      <div class="sf-brand__t" ${hot("marca", "Nome e frase", "nomes")}>${c.tagline ? `<div class="sf-tag">${esc(c.tagline)}</div>` : ""}<div class="sf-name">${esc(name)}</div></div><span class="sf-round sf-round--bare" ${hot("sobre", "Sobre e contato", "sobre")}>${ic("info")}</span></div>
    <div class="sf-chips">${heroChips(o)}</div></div>`;
}
function headPromo(o) {
  const c = S.cfg;
  return `<div class="sf-head">${storeLogo()}
    <div class="sf-head__t" ${hot("marca", "Nome da loja", "nomes")}><small>Você está em</small><b>${esc(c.branchName)}${c.showBranchSwitcher ? ic("down") : ""}</b></div><span class="sf-round">${member() ? `<b style="font-size:14px">MS</b>` : ic("user")}</span></div>
    ${bannersRow(true)}<div class="sf-chiprow">${heroChips(o)}</div>`;
}
/* the live store's compact header once the cover scrolls away (C-shots/13-clube-teaser-header-compacto) */
function compactHeader(o) {
  const c = S.cfg, st = o.k === "open" || o.k === "cashier" ? ["Aberto agora", "ok"] : o.k === "paused" ? ["Pausado · volta " + hhmm(o.until), "warn"] : ["Fechado", "off"];
  return `<div class="sf-compact" aria-hidden="true">${storeLogo("sf-logo sf-logo--sq")}<div class="sf-compact__t" ${hot("marca", "Nome da loja", "nomes")}><b>${esc(c.branchName)}</b><small class="is-${st[1]}"><i></i>${st[0]}</small></div><span class="sf-round sf-round--line">${ic("search")}</span><span class="sf-round sf-round--acc">${ic("bag")}</span></div>`;
}
function draftRibbon() { return `<div class="sf-ribbon" role="note">${ic("eye")}Rascunho · ${S.cfg.slug ? "a loja está fora do ar" : "ainda sem endereço"}</div>`; }
function screenHome(extra = "") {
  const c = S.cfg, o = pvOpen();
  const promo = c.homeVariant === "PROMO";
  const body = promo
    ? `${headPromo(o)}${modesCard(true)}${noticeBlock(o)}${storiesRow()}${productRail()}${clubTeaser()}`
    : `${heroCapa(o)}${modesCard(false)}${noticeBlock(o)}${storiesRow()}${bannersRow(false)}${productRail()}${clubTeaser()}`;
  return `${statusBar(!promo, promo)}${compactHeader(o)}<div class="sf__scroll" data-sfscroll data-hero="${promo ? 0 : 250}">${body}<div style="height:40px"></div></div>${o.draft ? draftRibbon() : ""}${extra}${tabbar("menu")}`;
}
function screenOffline() {
  return `${statusBar(false, true)}<div class="sf-404"><div><i>404</i><b>Loja não encontrada</b><small>${S.cfg.slug ? "É o que aparece para quem abre /pedir/" + esc(S.cfg.slug) + " enquanto a loja está fora do ar." : "Este endereço ainda não existe."}</small></div></div>`;
}
function screenWelcome() {
  const w = welcome();
  const why = (t, p) => screenHome(`<div class="sf-dim"></div><div class="sf-pop sf-pop--note"><div class="sf-pop__body" style="padding:24px"><b style="font-size:18px">${t}</b><p style="color:var(--s-muted);margin:6px 0 0;font-size:15px">${p}</p></div></div>`);
  if (!couponsVisible()) return why("Nenhum pop-up aparece", "Os cupons estão desligados na plataforma: o visitante novo não vê presente nenhum.");
  if (!w) return why("Nenhum pop-up aparece", "Não há cupom de boas-vindas ativo e público nesta filial.");
  const off = w.type === "PERCENT" ? `${w.pct}%<span>OFF</span>` : w.type === "AMOUNT" ? `R$${w.amt / 100}<span>OFF</span>` : `Frete<span>grátis</span>`;
  return screenHome(`<div class="sf-dim"></div><div class="sf-pop" ${hot("boasvindas", "Cupom de boas-vindas", "presente")}><div class="sf-pop__top"><span class="sf-pop__ghost">${initials(S.cfg.branchName)[0]}</span><small>PRESENTE DE BOAS-VINDAS</small><div class="sf-pop__big">${off}</div><p>${esc(w.headline || "Boas-vindas à casa")}</p><span class="sf-pop__x">${ic("x")}</span></div>
    <div class="sf-pop__body"><div class="sf-pop__code"><div><small>SEU CUPOM</small><b>${esc(w.code)}</b></div><span>${w.min ? "Em pedidos a partir de " + brl(w.min) : "Válido no primeiro pedido"}</span></div><div class="sf-btn">Usar este cupom</div><div class="sf-btn sf-btn--ghost">Agora não</div></div></div>`);
}
function screenInfo() {
  const c = S.cfg, hrs = S.w.hours.windows;
  return screenHome(`<div class="sf-dim"></div><div class="sf-sheet sf-info" id="sf-info" ${hot("sobre", "Sobre e contato", "sobre")}><div class="sf-sheet__grab"></div><h3>${esc(c.branchName)}</h3><p>${esc(c.description || "Sem descrição.")}</p>
    <div class="sf-info__row">${ic("pin")}${esc(c.address)}</div>
    <div class="sf-info__row">${ic("clock")}${[1, 2, 3, 4, 5, 6, 0].map((d) => { const r = hrs.find((x) => x.d === d)?.r || []; return r.length ? DAYS[d] + " " + r.map((x) => x.join("–")).join(", ") : ""; }).filter(Boolean).slice(0, 3).join(" · ")}…</div>
    ${c.contactPhone && c.contactPhone.replace(/\D/g, "").length >= 8 ? `<div class="sf-btn ${c.contactWhatsApp ? "sf-wa" : ""}" style="display:flex;gap:8px;justify-content:center;align-items:center" ${hot("sobre", "Contato", "contato")}>${ic(c.contactWhatsApp ? "chat" : "phone")}${c.contactWhatsApp ? "Conversar no WhatsApp" : "Ligar " + esc(c.contactPhone)}</div>` : ""}</div>`);
}
function screenProduct() {
  const p = P.traira, drawer = S.cfg.productVariant === "DRAWER";
  const inner = `<h2>${esc(p.name)}</h2><p>${esc(p.desc)}</p><div style="display:flex;gap:10px;align-items:center;margin-top:14px"><span class="sf-price" style="font-size:26px;margin:0">${pricePart(p.price)}</span><span class="sf-eta" style="margin:0">${ic("clock")}${p.eta} min</span></div>
    <div style="font-weight:800;margin:22px 0 8px">Alguma observação?</div><div class="sf-field" style="height:90px;align-items:flex-start;padding-top:14px">Ex.: sem cebola, bem passado…</div>`;
  const bar = `<div class="sf-addbar" ${hot("jeito", "Como o produto abre", "produto")}><span class="sf-qty">− 1 +</span><span class="sf-btn sf-btn--row"><span>Adicionar</span><span>${brl(p.price)}</span></span></div>`;
  if (drawer) return screenHome(`<div class="sf-dim"></div><div class="sf-sheet" style="padding:0;height:640px;overflow:hidden" ${hot("jeito", "Como o produto abre", "produto")}><div class="sf-prod-img" style="height:240px;background-image:${imgBg(p.img)}"></div><div class="sf-prod" style="margin-top:-20px">${inner}</div>${bar}</div>`);
  return `${statusBar(true)}<div class="sf__scroll" ${hot("jeito", "Como o produto abre", "produto")}><div class="sf-prod-img" style="background-image:${imgBg(p.img)}"><span class="sf-round">${ic("left")}</span></div><div class="sf-prod">${inner}</div></div>${bar}`;
}
function upsellList() { return S.cfg.upsellProductIds.map((id) => P[id]).filter(Boolean).filter((p) => !["traira", "cerveja"].includes(p.id)).slice(0, 4); }

/* the bag of the new-visitor test: Traíra R$ 42 + Cerveja R$ 8 = R$ 50 (the same bag as the live capture) */
const BAG = [["traira", 1], ["cerveja", 1]];
const bagSubtotal = () => BAG.reduce((s, [id, q]) => s + P[id].price * q, 0);
function couponMath(mode) {
  const c = S.cfg, w = welcome(), sub = bagSubtotal();
  const eligible = !!(w && couponsVisible() && !member() && sub >= w.min && (mode === "delivery" ? w.delivery : w.pickup));
  const disc = eligible ? (w.type === "PERCENT" ? Math.round(sub * w.pct / 100) : w.type === "AMOUNT" ? w.amt : 0) : 0;
  const fee = mode === "delivery" ? 700 : 0, freeShip = eligible && w.type === "FREE";
  const free = (c.freeDeliveryAboveCents != null && sub >= c.freeDeliveryAboveCents) || freeShip;
  return { w, sub, eligible, disc, fee: free ? 0 : fee, total: sub - disc + (free ? 0 : fee) };
}
function couponCard(m) {
  const w = m.w;
  if (!w || !couponsVisible()) return `<div class="sf-card sf-coupon" id="sf-coupon" ${hot("cupons", "Cupons", "lista")}><span class="sf-coupon__ic">${ic("ticket")}</span><div style="flex:1"><b>Adicionar cupom</b></div>${ic("right")}</div>`;
  if (member()) return `<div class="sf-card sf-coupon sf-coupon--refused" id="sf-coupon" ${hot("boasvindas", "Por que não ganhou", "porque")}><span class="sf-coupon__ic">${ic("ticket")}</span><div style="flex:1"><b>Cupom ${esc(w.code)} não aplicado</b><small class="is-bad">Só no 1º pedido — sua conta já tem pedido aqui</small></div></div>`;
  if (!m.eligible) return `<div class="sf-card sf-coupon sf-coupon--refused" id="sf-coupon" ${hot("boasvindas", "Por que não ganhou", "porque")}><span class="sf-coupon__ic">${ic("ticket")}</span><div style="flex:1"><b>Cupom ${esc(w.code)} não aplicado</b><small class="is-bad">Confira o código com a loja: ele pode ter vencido, ter acabado ou não valer para este pedido.</small></div></div>`;
  return `<div class="sf-card sf-coupon sf-coupon--ok" id="sf-coupon" ${hot("boasvindas", "Cupom de boas-vindas", "presente")}><span class="sf-coupon__ic">${ic("ticket")}</span><div style="flex:1"><b>${esc(w.code)} aplicado</b><small>Desconto de ${brl(m.disc)} · 1º pedido</small></div><span class="sf-link">Remover</span></div>`;
}
function totalsCard(m, mode) {
  return `<div class="sf-card"><div class="sf-row"><span>Subtotal</span><b>${brl(m.sub)}</b></div>${m.eligible && m.disc ? `<div class="sf-row sf-row--ok"><span>Cupom ${esc(m.w.code)}</span><b>−${brl(m.disc)}</b></div>` : ""}<div class="sf-row"><span>${mode === "delivery" ? "Taxa de entrega" : "Retirada no balcão"}</span><b>${m.fee ? brl(m.fee) : "Grátis"}</b></div><div class="sf-row sf-row--total"><span>Total</span><b>${brl(m.total)}</b></div></div>`;
}
function screenCart() {
  const c = S.cfg, m = couponMath("pickup"), up = upsellList(), min = c.minOrderCents > m.sub;
  return `${statusBar(false, true)}<div class="sf__scroll"><div class="sf-scr"><div class="sf-bar"><span class="sf-round">${ic("left")}</span><div><h2>Sua sacola</h2><small>${esc(c.branchLabel || c.branchName)} · 2 itens</small></div></div>
    <div class="sf-card">${BAG.map(([id, q]) => `<div class="sf-item"><span class="sf-item__img" style="background-image:${imgBg(P[id].img)}"></span><div><b>${esc(P[id].name)}</b><span style="font-weight:800">${brl(P[id].price)}</span></div><span class="sf-qty">${ic("trash")} ${q} +</span></div>`).join('<div style="height:10px"></div>')}</div>
    ${up.length ? `<div id="sf-upsell" ${hot("destaques", "Peça também", "peca")}><div class="sf-sec" style="padding:8px 0 10px"><h2 style="font-size:21px">Peça também</h2><small>Combina com seu pedido</small></div><div class="sf-upsell">${up.map((x) => `<div class="sf-pcard"><div class="sf-pcard__img" style="background-image:${imgBg(x.img)}"><span class="sf-pcard__plus">${ic("plus")}</span></div><div class="sf-pcard__t"><b>${esc(x.name)}</b><div class="sf-price" style="font-size:15px">${brl(x.price)}</div></div></div>`).join("")}</div></div>` : ""}
    ${couponCard(m)}
    ${min ? `<div class="sf-notice" style="margin:0 0 12px" ${hot("tempos", "Pedido mínimo", "minimo")}>${ic("info")}<span>Pedido mínimo de ${brl(c.minOrderCents)} nesta loja.</span></div>` : ""}
    ${totalsCard(m, "pickup")}</div></div>
    <div class="sf-addbar"><span class="sf-btn sf-btn--row"><span>Continuar</span><span>${brl(m.total)}</span></span></div>`;
}
const stepsOn = () => S.cfg.checkoutVariant === "STEPS" || S.cfg.requireCustomerAccountBeforePayment;
function stepsBar(n) { return stepsOn() ? `<div class="sf-steps" ${hot("jeito", "Finalização do pedido", "finalizacao")}>${["1. Receber", "2. Pagar", "3. Revisar"].map((t, i) => `<div class="${i < n ? "on" : ""}">${t}</div>`).join("")}</div>` : ""; }
function screenCheckout() {
  const c = S.cfg, mode = S.ui.welcomeStep === "receber" && c.acceptsDelivery ? "delivery" : (c.acceptsPickup ? "pickup" : "delivery"), m = couponMath(mode), steps = stepsOn();
  return `${statusBar(false, true)}<div class="sf__scroll"><div class="sf-scr"><div class="sf-bar"><span class="sf-round">${ic("left")}</span><div><h2>Finalizar pedido</h2><small>${steps ? "Etapa 1 de 3" : esc(c.networkName || c.branchName)}</small></div></div>
    ${stepsBar(1)}
    <div class="sf-card" ${hot("recebe", "Como recebe")}><div style="font-weight:800;margin-bottom:10px">Como receber</div>${modesCard(true, mode).replace('class="sf-modes flat"', 'class="sf-modes flat" style="margin:0;box-shadow:none;padding:0"')}</div>
    ${m.w && couponsVisible() ? couponCard(m) : ""}
    ${steps ? totalsCard(m, mode) : `<div class="sf-label">Pagamento</div>${payList()}`}
    </div></div><div class="sf-addbar"><span class="sf-btn sf-btn--row"><span>${steps ? "Continuar" : "Fazer pedido"}</span><span>${brl(m.total)}</span></span></div>`;
}
/* the real "Crie sua conta" (apps/menu PasswordLogin, register mode, opened by the checkout because "Exigir conta" is on) */
function screenGate() {
  const c = S.cfg;
  return `${statusBar(true)}<div class="sf__scroll" ${hot("contacliente", "Conta do cliente")}><div class="sf-entry"><span class="sf-round">${ic("left")}</span><span class="sf-entry__mark">${esc((c.branchName || "?").trim().charAt(0))}</span><h2>Crie sua conta</h2><p>${esc(c.networkName || c.branchName)}</p></div>
    <div class="sf-scr" style="padding-top:18px"><p class="sf-muted" style="margin:0 0 14px">Seu histórico, endereços e pontos acompanham você nesta rede. Use o telefone e a senha para entrar em qualquer aparelho.</p>
    <div class="sf-flabel">Celular com DDD</div><div class="sf-field sf-field--on">(15) 98877-1020</div>
    <div class="sf-flabel">Senha</div><div class="sf-field">•••••</div><small class="sf-muted" style="display:block;margin:-4px 0 12px">Mínimo de 5 caracteres.</small>
    <div class="sf-btn">Criar minha conta</div><div class="sf-btn sf-btn--ghost">Seus dados e privacidade</div></div></div>`;
}
function payList() {
  const ok = (k) => payStatus(k).k === "ok" || (payStatus(k).k === "info" && !S.cfg.enabled);
  const online = [["pix", "Pix", "Aprovação na hora · QR ou copia e cola", "pix", "pix"], ["card", "Cartão de crédito", S.cfg.cardMaxInstallments > 1 ? `em até ${S.cfg.cardMaxInstallments}x` : "à vista", "card", "cartao"]].filter(([k]) => ok(k));
  const door = [["cash", "Dinheiro", "troco para quanto?", "banknote"], ["cardDel", "Cartão na entrega", S.cfg.acceptsDebitOnDelivery ? "crédito e débito" : "crédito", "card"], ["pixDel", "Pix na entrega", "", "pix"], ["voucher", "Vale-refeição", "Sodexo, Alelo, VR, Ticket", "voucher"]].filter(([k]) => ok(k));
  const prepay = S.cfg.onlinePixMode === "REQUIRED_ABOVE" && bagSubtotal() > S.cfg.prepayAboveCents;
  let h = "";
  if (online.length) h += `<div class="sf-label">Pagar agora pelo site</div>` + online.map(([k, t, s, i, pn], n) => `<div class="sf-pay ${n === 0 ? "on" : ""}" ${hot(pn, t === "Pix" ? "Pix pelo site" : "Cartão pelo site")}><span class="sf-pay__ic">${ic(i)}</span><b>${t}<small>${s}</small></b><span class="sf-radio"></span></div>`).join("") + `<div class="sf-lock">${ic("lock")}Seu pedido vai para a cozinha depois do pagamento.</div>`;
  if (door.length && !prepay) h += `<div class="sf-label">Pagar na ${S.cfg.acceptsDelivery ? "entrega" : "retirada"}</div>` + door.map(([k, t, s, i]) => `<div class="sf-pay" ${hot("entrega", "Pagamento na entrega")}><span class="sf-pay__ic">${ic(i)}</span><b>${t}${s ? `<small>${s}</small>` : ""}</b><span class="sf-radio"></span></div>`).join("");
  if (prepay && door.length) h += `<div class="sf-notice" style="margin:8px 0 0" ${hot("pix", "Pix pelo site")}>${ic("info")}<span>Acima de ${brl(S.cfg.prepayAboveCents)}, só pagamento pelo site.</span></div>`;
  if (!h) h = `<div class="sf-notice" style="margin:0">${ic("info")}<span>Nenhuma forma de pagamento disponível agora.</span></div>`;
  return h;
}
function screenPayment() {
  const steps = stepsOn(), w = S.ui.panel === "boasvindas", m = couponMath(w && S.cfg.acceptsDelivery ? "delivery" : "pickup");
  return `${statusBar(false, true)}<div class="sf__scroll"><div class="sf-scr"><div class="sf-bar"><span class="sf-round">${ic("left")}</span><div><h2>Finalizar pedido</h2><small>${steps ? "Etapa 2 de 3" : "Uma página"}</small></div></div>
    ${stepsBar(2)}${S.cfg.requireCustomerAccountBeforePayment ? `<div class="sf-acct" ${hot("contacliente", "Conta do cliente")}>${ic("user")}<span>Conta criada · (15) 9****-1020</span></div>` : ""}
    <div id="sf-pay">${payList()}</div>${w ? totalsCard(m, S.cfg.acceptsDelivery ? "delivery" : "pickup") : ""}</div></div>
    <div class="sf-addbar"><span class="sf-btn sf-btn--row"><span>Continuar</span><span>${brl(w ? m.total : bagSubtotal())}</span></span></div>`;
}
function screenSent() {
  const m = couponMath(S.cfg.acceptsDelivery ? "delivery" : "pickup");
  return `${statusBar(false, true)}<div class="sf__scroll"><div class="sf-scr" style="text-align:center"><div class="sf-sent__ok">${ic("check")}</div><h2 style="font-size:27px">Pedido enviado!</h2><p class="sf-muted">Pedido #3715 · ${esc(S.cfg.branchName)}</p>
    <div class="sf-card" style="text-align:left;margin-top:16px">${BAG.map(([id, q]) => `<div class="sf-row"><span>${q}× ${esc(P[id].name)}</span><b>${brl(P[id].price)}</b></div>`).join("")}${m.eligible && m.disc ? `<div class="sf-row sf-row--ok"><span>Cupom ${esc(m.w.code)}</span><b>−${brl(m.disc)}</b></div>` : ""}<div class="sf-row sf-row--total"><span>Total</span><b>${brl(m.total)}</b></div></div>
    <div class="sf-btn">Acompanhar pedido</div></div></div>`;
}
function screenCoupons() {
  const list = S.w.coupons.filter((c) => c.isPublic && c.active && !(c.endsAt && c.endsAt < NOW_ISO) && !(c.startsAt && c.startsAt > NOW_ISO));
  const body = !couponsVisible() ? `<div class="sf-card sf-gate"><div class="sf-gate__ic">${ic("ticket")}</div><h3>Nenhum cupom por aqui</h3><p>Volte mais tarde para ver as ofertas da loja.</p></div>`
    : list.map((c) => `${c.isWelcome && !member() ? `<span class="sf-gift">${ic("gift")}Presente de boas-vindas</span>` : ""}<div class="sf-ticket" ${c.isWelcome && member() ? 'style="opacity:.45"' : ""} ${hot(c.isWelcome ? "boasvindas" : "cupons", c.isWelcome ? "Cupom de boas-vindas" : "Cupons", c.isWelcome ? "presente" : "lista")}><div class="sf-ticket__l">${c.type === "PERCENT" ? c.pct + "%" : c.type === "AMOUNT" ? "R$" + c.amt / 100 : "Frete"}<small>${c.type === "FREE" ? "GRÁTIS" : "OFF"}</small></div><div class="sf-ticket__r"><b>${esc(c.headline)}</b><small>${c.min ? "Pedidos a partir de " + brl(c.min) : "Sem pedido mínimo"}${c.firstOrderOnly ? " · Somente no primeiro pedido" : ""}</small>${c.isWelcome && member() ? `<small class="is-bad">Só no 1º pedido — sua conta já tem pedido aqui</small>` : `<span class="mono">${c.code}</span>`}</div></div>`).join("");
  return `${statusBar(false, true)}<div class="sf__scroll"><div class="sf-scr" id="sf-coupons"><div class="sf-bar"><div><h2>Cupons</h2><small>${esc(S.cfg.branchLabel || S.cfg.branchName)}</small></div></div>${body}</div></div>${tabbar("coupons")}`;
}
function screenAccount() {
  const L = S.w.loyalty;
  if (!member()) return `${statusBar(false, true)}<div class="sf__scroll"><div class="sf-scr"><div class="sf-bar"><div><h2>Conta</h2><small>${esc(S.cfg.networkName || S.cfg.branchName)}</small></div></div>
    ${S.cfg.customerLoginEnabled && S.w.caps.customerLogin ? `<div class="sf-card sf-gate" ${hot("contacliente", "Conta do cliente")}><div class="sf-gate__ic">${ic("user")}</div><h3>Sua conta, sempre com você</h3><p>Pedidos, endereços${L.enabled ? " e pontos do " + esc(L.name) : ""} em qualquer aparelho.</p><div class="sf-btn">Entrar ou criar conta</div></div>` : `<div class="sf-card sf-gate" ${hot("contacliente", "Conta do cliente")}><div class="sf-gate__ic">${ic("user")}</div><h3>Conta indisponível</h3><p>Esta loja ainda não oferece conta de cliente.</p></div>`}
    ${clubTeaser()}</div></div>${tabbar("account")}`;
  return `${statusBar(false, true)}<div class="sf__scroll"><div class="sf-scr" id="sf-account"><div class="sf-bar"><span class="sf-round" style="background:var(--acc);color:var(--acc-ink)"><b style="font-size:15px">MS</b></span><div><h2>Olá, Marina</h2><small>(15) 9****-1020</small></div></div>
    ${L.enabled ? `<div class="sf-club" style="margin:0 0 14px" ${hot("clube", "Clube de pontos", "programa")}><small>${ic("sparkles")}${esc(L.name.toUpperCase())}</small><div class="sf-points" style="margin-top:8px">320 <span style="font-size:18px">pontos</span></div><div class="sf-level"><i></i></div><div style="font-size:14px;opacity:.9">Nível ${esc(L.levels[0]?.name || "")} · faltam 180 pontos para ${esc(L.levels[1]?.name || "o próximo nível")}</div></div>
    <div class="sf-label">Troque seus pontos</div><div class="sf-rw" ${hot("clube", "Recompensas", "recompensas")}>${S.w.rewards.filter((r) => r.active).slice(0, 4).map((r) => `<div><i style="background-image:${imgBg(P[r.product]?.img)}"></i><b>${esc(r.name)}</b><small>${r.cost} pontos</small></div>`).join("")}</div>` : `<div class="sf-card">Clube desligado nesta loja.</div>`}
    </div></div>${tabbar("account")}`;
}
function screenTrack() {
  const c = S.cfg;
  return `${statusBar(false, true)}<div class="sf__scroll" ${hot("acompanhamento", "Acompanhamento", "mostrar")}><div class="sf-scr" id="sf-track"><div class="sf-bar"><span class="sf-round">${ic("left")}</span><div><h2>Pedido #3714</h2><small>Saiu para entrega</small></div></div>
    <div class="sf-card" style="text-align:center"><small style="color:var(--s-muted);font-weight:700">Chega em</small><div class="sf-eta-big">12 min</div></div>
    ${c.trackingShowsMap ? `<div class="sf-map"><i></i></div>` : ""}
    ${c.trackingShowsCourier ? `<div class="sf-card sf-item"><span class="sf-item__img" style="border-radius:50%;display:grid;place-items:center;font-weight:800">JR</span><div><b>João R. · moto</b><small style="color:var(--s-muted)">Seu entregador</small></div></div>` : ""}
    <div class="sf-card"><div class="sf-tl"><div>Pedido recebido · 19:12</div><div>Em preparo · 19:15</div><div>Saiu para entrega · 19:38</div><div class="off">Entregue</div></div></div>
    ${c.trackingShowsItems ? `<div class="sf-card"><div class="sf-item"><span class="sf-item__img" style="background-image:${imgBg(P.traira.img)}"></span><div><b>1× Traíra na brasa</b></div></div></div>` : ""}</div></div>`;
}
function screenRate() {
  if (!S.cfg.reviewsEnabled) return `${statusBar(false, true)}<div class="sf-404"><div><b>Avaliações desligadas</b><small>O cliente não recebe o convite para avaliar.</small></div></div>`;
  return `${statusBar(false, true)}<div class="sf__scroll" ${hot("avaliacoes", "Avaliações", "config")}><div class="sf-scr" style="text-align:center"><div class="sf-bar"><span class="sf-round">${ic("x")}</span></div><h2 style="font-size:28px">Como foi seu pedido?</h2><p style="color:var(--s-muted)">Pedido #3712 · ${esc(S.cfg.branchName)}</p>
    <div class="sf-stars">${ic("star").repeat(5)}</div><div class="sf-tags">${["Sabor", "Temperatura", "Embalagem", "Rapidez", "Porção"].map((t, i) => `<span class="${i < 2 ? "on" : ""}">${t}</span>`).join("")}</div>
    <div class="sf-field" style="margin-top:18px;height:84px;align-items:flex-start;padding-top:14px">Conte mais (opcional)</div>${S.w.loyalty.enabled && S.w.loyalty.ratingBonusPoints ? `<div class="sf-gift" style="margin-top:4px">${ic("sparkles")}+${S.w.loyalty.ratingBonusPoints} pontos ao avaliar</div>` : ""}<div class="sf-btn">Enviar avaliação</div>
    <p style="color:var(--s-muted);font-size:13.5px;margin-top:10px">Você pode avaliar por ${S.cfg.reviewWindowDays} dias depois da entrega.</p></div></div>`;
}
function screenTable() {
  const c = S.cfg;
  if (!c.acceptsTable || !S.w.caps.table) return `${statusBar(false, true)}<div class="sf-404"><div><b>Pedido na mesa desligado</b><small>Quem ler o QR da mesa vê a loja sem a opção “Na mesa”.</small></div></div>`;
  return `${statusBar(true)}${compactHeader(pvOpen())}<div class="sf__scroll" data-sfscroll data-hero="250">${heroCapa(pvOpen())}<div class="sf-modes" style="margin-top:-40px"><div class="sf-seg"><span>Retirada</span><span>Entrega</span><span class="on">Na mesa</span></div><div class="sf-modes__addr">${ic("utensils")}Mesa 4 · o pedido cai direto na sua mesa</div></div>
    <div class="sf-tablebar" id="sf-table" ${hot("mesas", "Mesas e QR")}>${ic("utensils")}<span><b>Você está na Mesa 4</b><small>Seu pedido vai direto para a mesa. Pague com o garçom.</small></span></div>${productRail()}</div>${tabbar("menu")}`;
}
function renderScreen(id) {
  switch (id) {
    case "welcome": return screenWelcome();
    case "info": return screenInfo();
    case "product": return screenProduct();
    case "cart": return screenCart();
    case "checkout": return screenCheckout();
    case "gate": return screenGate();
    case "payment": return screenPayment();
    case "sent": return screenSent();
    case "coupons": return screenCoupons();
    case "account": return screenAccount();
    case "track": return screenTrack();
    case "rate": return screenRate();
    case "table": return screenTable();
    case "offline": return screenOffline();
    default: return screenHome();
  }
}
