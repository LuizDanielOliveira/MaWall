/* ═══════════════ APP: chrome, nav, board, panel, index, preview (+ hotspots), events, prototype states, hash ═══════════════ */
const isMobile = () => window.matchMedia("(max-width: 767px)").matches;
const PANEL_SHORT = { "Modo defensivo": "Modo", "Pedidos por hora": "Pedidos/h", "Um pedido": "1 pedido", "Recompensas": "Prêmios", "Banner no cardápio": "Banner", "Testar como cliente novo": "Testar", "Por que não ganhou": "Por que não", "O presente": "Presente", "Categoria em destaque": "Categoria", "Tempo de preparo": "Preparo", "Pedido mínimo": "Mínimo", "Frete grátis": "Frete", "Datas especiais": "Datas", "Quem pode usar": "Quem usa", "Imagem e arte": "Imagem", "Sobre a loja": "Sobre", "Cor da loja": "Cor", "O que mostrar": "Mostrar", "Na vitrine": "Vitrine" };

function chromeRail() {
  return `<aside class="rail" aria-label="Menu do sistema"><span class="rail__logo">${ic("grid")}</span><button class="rail__btn" aria-label="Recolher menu">${ic("panel")}</button><span class="rail__sep"></span>
    ${[["search", "Buscar"], ["grid", "Visão geral"], ["map", "Mapa do salão"], ["chef", "Cozinha"], ["wine", "Bar"], ["siren", "Alertas", 1], ["bike", "Entregas", 2, "info"]].map(([i, l, b, k]) => `<button class="rail__btn" aria-label="${l}">${ic(i)}${b ? `<span class="rail__badge ${k ? "rail__badge--info" : ""}">${b}</span>` : ""}</button>`).join("")}
    <button class="rail__btn is-on" aria-label="Configurações" aria-current="page">${ic("settings")}</button><button class="rail__btn" aria-label="Mais">${ic("grid")}</button><span class="rail__spacer"></span><span class="rail__avatar">A</span></aside>`;
}
function chromeTop() {
  const dark = document.documentElement.dataset.theme === "dark";
  if (isMobile()) return `<header class="top"><div class="top__title"><div class="top__h1">Configurações</div></div><button class="proto-btn" data-act="proto" aria-haspopup="true" aria-label="Estados do protótipo">${ic("wand")}</button><button class="top__icon top__icon--alert" aria-label="Avisos">${ic("bell")}<span class="rail__badge">1</span></button><button class="top__icon" data-act="theme" aria-label="${dark ? "Usar tema claro" : "Usar tema escuro"}">${ic(dark ? "moon" : "sun")}</button></header>`;
  return `<header class="top"><div class="top__title"><div class="top__kicker">Filial e sistema</div><div class="top__h1">Configurações</div></div>
    <button class="proto-btn" data-act="proto" aria-haspopup="true">${ic("wand")}Protótipo · estados</button>
    <span class="chip-sys">${ic("wifi")}<span><small>Rede</small><b>Disponível</b></span></span><span class="chip-sys chip-sys--warm">${ic("radio")}<span><small>Eventos</small><b>Conectando</b></span></span><span class="chip-sys">${ic("db")}<span><small>Dados</small><b>Não observados</b></span></span>
    <button class="top__icon" aria-label="Ajuda">${ic("help")}</button><span class="top__sync"><span class="dot"></span><span><b>Sincronizando</b><small>Turno fechado</small></span></span>
    <button class="top__icon top__icon--alert" aria-label="Avisos">${ic("bell")}<span class="rail__badge">1</span></button><button class="top__icon" data-act="theme" aria-label="${dark ? "Usar tema claro" : "Usar tema escuro"}">${ic(dark ? "moon" : "sun")}</button></header>`;
}
function storeStatusLine() {
  const c = S.cfg, o = storeOpen(), [olab, tone] = openLabel(o), blocked = c.enabled && c.slug && c.requireCustomerAccountBeforePayment && !S.w.caps.customerLogin;
  const t = blocked ? ["Pedidos bloqueados", "bad"] : c.enabled && c.slug ? [olab, tone] : c.slug ? ["Fora do ar", "bad"] : ["Sem endereço", "warn"];
  return `<small><span class="dot dot--${t[1] === "ok" ? "ok" : t[1] === "bad" ? "bad" : t[1] === "warn" ? "warn" : "info"} ${t[1] === "ok" ? "dot--live" : ""}"></span>${t[0]}</small>`;
}
function navHtml() {
  const c = S.cfg;
  const item = (a) => `<button class="navi ${S.ui.area === a.id && !S.ui.index ? "is-on" : ""}" data-act="nav" data-area="${a.id}" style="--c:${a.c}" ${S.ui.area === a.id && !S.ui.index ? 'aria-current="page"' : ""}><span class="navi__ic">${ic(a.icon)}</span><span class="navi__t">${a.label}</span><span class="navi__state">${navState(a.id)}</span></button>`;
  const [k, i, t] = saveSummary();
  return `<button class="crumb" data-act="crumb" aria-haspopup="true" aria-expanded="${S.ui.pop === "crumb"}">${ic("settings")}<span>Configurações ›<b>Loja pública</b></span>${ic("down")}</button>
    <div class="lnav__store"><div class="lnav__id"><span class="lnav__logo">${c.logoUrl ? `<img src="${c.logoUrl}" alt="">` : initials(c.branchName)}</span><div><b title="${esc(c.networkName || "")}">${esc(c.branchLabel || "Sua loja")} · ${esc(c.branchName)}</b>${storeStatusLine()}</div></div>
      ${c.slug ? `<div class="lnav__link"><button class="urlpill urlpill--nav" data-act="openstore" title="Abrir https://${STORE_ORIGIN}${esc(c.slug)}"><span><span class="urlpre">/pedir/</span><b>${esc(c.slug)}</b></span></button><button class="btn btn--icon" data-act="copy" aria-label="Copiar o link da loja"><span data-copyicon>${ic("copy")}</span></button><button class="btn btn--icon" data-act="open" data-id="situacao" aria-label="QR da loja">${ic("qr")}</button></div>` : `<button class="btn btn--sm lnav__noslug" data-act="open" data-id="endereco">${ic("link")}Escolher o endereço</button>`}
      <span class="savesum savesum--${k}" data-savesum role="status">${i}${t}</span></div>
    ${item(AREAS[0])}<div class="lnav__label">Ajustes da loja</div>${AREAS.slice(1, 6).map(item).join("")}<div class="lnav__sep"></div>${item(AREAS[6])}
    <button class="navi navi--index ${S.ui.index ? "is-on" : ""}" data-act="index" aria-expanded="${S.ui.index}"><span class="navi__ic">${ic("search")}</span><span class="navi__t">Todas as configurações</span><kbd>/</kbd></button>`;
}
function bheadHtml() {
  const a = AREA[S.ui.area], o = storeOpen(), [olab, tone] = openLabel(o);
  const jm = S.ui.area === "inicio" && journeyMode(), first = !S.cfg.slug;
  return `<div class="bhead"><div class="bhead__t"><h2>${jm && first ? "Começar" : a.label}</h2><p>${jm ? (first ? "O que falta para a sua loja ir ao ar?" : "Sua loja está fora do ar.") : a.q}</p></div><div class="bhead__right">${S.ui.area !== "inicio" ? `<span class="pill pill--lg pill--${S.cfg.enabled && S.cfg.slug ? tone : "bad"}"><span class="dot dot--${S.cfg.enabled && S.cfg.slug ? (tone === "ok" ? "ok" : tone === "bad" ? "bad" : tone === "warn" ? "warn" : "info") : "bad"}"></span>${S.cfg.enabled && S.cfg.slug ? olab : "Fora do ar"}</span>` : ""}</div></div>`;
}
function boardHtml() {
  if (S.ui.demo === "loadfail") return `<div class="tabstate"><div class="tabstate__card"><span class="tabstate__art">${ic("alert")}</span><h3>Não conseguimos carregar a sua loja</h3><p>A conexão com o servidor falhou. Nada foi alterado. As configurações aparecem assim que a leitura voltar.</p><button class="btn btn--primary" data-act="reload">${ic("refresh")}Tentar novamente</button></div></div>`;
  if (S.ui.area === "inicio") return homeBoard();
  return `<div class="board board--${S.ui.area}">${AREA_CARDS[S.ui.area]()}</div>`;
}

/* ═══════════════ "Todas as configurações" — every setting with its current value; search with "/"; a click lands on the right panel + tab ═══════════════ */
function indexEntries() {
  const c = S.cfg, w = S.w, yn = (b) => (b ? "ligado" : "desligado"), pv = (k) => payStatus(k).t, wc = welcome();
  return [
    ["inicio", [["Loja no ar", "situacao", "", c.enabled && c.slug ? "no ar" : "fora do ar"], ["Link e QR da loja", "situacao", "", c.slug ? "/pedir/" + c.slug : "—"], ["Pausar agora", "horarios", "pausa", w.hours.pause ? "pausada" : "normal"], ["Aviso do dia", "aviso", "", c.notice ? "ligado" : "vazio"], ["Vendas do link", "@inicio", "", w.funnel.orders + " pedidos em 24 h"], ["Pronta para vender", "pronta", "", checklist().filter((x) => x[1]).length + " de 8"]]],
    ["aparencia", [["Logo", "marca", "fotos", c.logoUrl ? "enviado" : "falta"], ["Capa", "marca", "fotos", c.coverUrl ? "escolhida" : "falta"], ["Nome da loja", "marca", "nomes", c.branchName], ["Nome da rede", "marca", "nomes", c.networkName || "—", "a"], ["Nome curto da filial", "marca", "nomes", c.branchLabel || "—"], ["Frase da marca", "marca", "nomes", c.tagline || "—"], ["Sobre a loja", "sobre", "sobre", c.description ? "preenchido" : "vazio"], ["Telefone de contato", "sobre", "contato", c.contactPhone || "—"], ["Atender pelo WhatsApp", "sobre", "contato", yn(c.contactWhatsApp)], ["Tema da loja", "cor", "tema", { light: "claro", dark: "escuro", auto: "automático" }[c.theme]], ["Cor da loja", "cor", "cor", c.accentColor.toUpperCase()], ["Entrada da loja", "entrada", "", c.homeVariant === "CAPA" ? "Capa" : "Promoções"]]],
    ["vitrine", [["Banners", "banners", "", w.banners.length + " de 6"], ["Stories", "stories", "", w.stories.length + " de 8"], ["Categoria em destaque", "destaques", "categoria", CATEGORIES.find((x) => x.id === c.featuredCategoryId)?.name || "nenhuma"], ["Peça também", "destaques", "peca", c.upsellProductIds.length + " produtos"], ["Selo “Novo”", "destaques", "novo", c.newBadgeDays + " dias", "a"], ["Como o produto abre", "jeito", "produto", c.productVariant === "PAGE" ? "página" : "painel", "a"], ["Finalização do pedido", "jeito", "finalizacao", stepsOnCfg() ? "por etapas" : "uma página", "a"], ["Mostrar a nota", "jeito", "capa", yn(c.showRating)], ["Mostrar a distância", "jeito", "capa", yn(c.showDistance), "a"], ["Trocar de filial", "jeito", "capa", yn(c.showBranchSwitcher), "a"], ["Meio a meio", "meio", "", "8 produtos"]]],
    ["pedidos", [["Retirada", "recebe", "", yn(c.acceptsPickup)], ["Entrega", "recebe", "", yn(c.acceptsDelivery)], ["Na mesa", "recebe", "", yn(c.acceptsTable)], ["Aceitar pedidos sozinho", "recebe", "", yn(c.autoAccept)], ["Horário da semana", "horarios", "semana", w.hours.windows.filter((d) => d.r.length).length + " dias"], ["Datas especiais", "horarios", "datas", w.hours.exceptions.length + " datas"], ["Pausa", "horarios", "pausa", w.hours.pause ? "pausada" : "—"], ["Tempo de preparo", "tempos", "preparo", `${c.prepMinutesMin}–${c.prepMinutesMax} min`], ["Minutos a mais na entrega", "tempos", "preparo", "+" + c.deliveryExtraMinutes, "a"], ["Pedido mínimo", "tempos", "minimo", c.minOrderCents ? brl(c.minOrderCents) : "sem mínimo"], ["Frete grátis", "tempos", "frete", c.freeDeliveryAboveCents == null ? "desligado" : "acima de " + brlShort(c.freeDeliveryAboveCents)], ["Mesas e QR", "mesas", "", w.tables.filter((t) => t.qr).length + " com QR"], ["Itens no acompanhamento", "acompanhamento", "mostrar", yn(c.trackingShowsItems)], ["Nome do entregador", "acompanhamento", "mostrar", yn(c.trackingShowsCourier)], ["Mapa do entregador", "acompanhamento", "mapa", yn(c.trackingShowsMap)], ["Limite mensal do mapa", "acompanhamento", "mapa", String(c.trackingMapMonthlyCap), "a"]]],
    ["pagamentos", [["Pix pelo site", "pix", "", pv("pix")], ["Exigir Pix acima de", "pix", "", c.onlinePixMode === "REQUIRED_ABOVE" ? brl(c.prepayAboveCents) : "—", "a"], ["Cartão pelo site", "cartao", "cartao", pv("card")], ["Parcelas", "cartao", "parcelas", "até " + c.cardMaxInstallments + "x", "a"], ["Parcela mínima", "cartao", "parcelas", brl(c.cardMinInstallmentCents), "a"], ["Dinheiro", "entrega", "", pv("cash")], ["Cartão na entrega", "entrega", "", pv("cardDel")], ["Débito (informativo)", "entrega", "", yn(c.acceptsDebitOnDelivery)], ["Pix na entrega", "entrega", "", pv("pixDel")], ["Vale-refeição", "entrega", "", pv("voucher")], ["Conta Mercado Pago", "contamp", "", w.mp.linked ? "vinculada" : "não vinculada"]]],
    ["clientes", [["Cupons", "cupons", "lista", w.coupons.filter((x) => cpnStatus(x)[0] === "ok").length + " ativos"], ["Uso dos cupons", "cupons", "uso", "por cupom"], ["Presente de boas-vindas", "boasvindas", "presente", wc?.code || "—"], ["Quem ganha o presente", "boasvindas", "regra", c.requireCustomerAccountBeforePayment ? "regra da conta" : "telefone e internet"], ["Por que não ganhou", "boasvindas", "porque", "7 motivos"], ["Testar como cliente novo", "boasvindas", "testar", "passo a passo"], ["Clube: programa", "clube", "programa", w.loyalty.enabled ? "ativo" : "pausado"], ["Níveis do Clube", "clube", "niveis", w.loyalty.levels.length + " níveis"], ["Recompensas", "clube", "recompensas", w.rewards.length + " itens"], ["Banner do Clube", "clube", "banner", c.loyaltyTeaser.enabled ? "no cardápio" : "oculto"], ["Receber avaliações", "avaliacoes", "config", yn(c.reviewsEnabled)], ["Dias para avaliar", "avaliacoes", "config", c.reviewWindowDays + " dias", "a"], ["Nota a partir de", "avaliacoes", "config", c.ratingMinReviews + " avaliações", "a"], ["Avaliações recebidas", "avaliacoes", "recebidas", w.reviews.count + " · " + String(w.reviews.avg).replace(".", ",")], ["Conta do cliente", "contacliente", "", yn(c.customerLoginEnabled)], ["Exigir conta para pedir", "contacliente", "", yn(c.requireCustomerAccountBeforePayment)], ["Cartões salvos", "contacliente", "", yn(c.customerSavedCardsEnabled), "a"], ["Privacidade (LGPD)", "privacidade", "", "atender cliente", "a"]]],
    ["avancado", [["Endereço do link", "endereco", "endereco", c.slug || "—"], ["Endereços anteriores", "endereco", "anteriores", c.retiredSlugs.length + "", "a"], ["Modo defensivo", "protecao", "modo", defenseOn() ? "aplicado" : "normal"], ["Pedidos por hora", "protecao", "hora", c.hourlyCap + "/h", "a"], ["Aceites sozinhos por hora", "protecao", "hora", c.autoAcceptHourlyCap + "/h", "a"], ["Dinheiro por hora", "protecao", "dinheiro", c.hourlyValueCapCents ? brlShort(c.hourlyValueCapCents) : "sem freio", "a"], ["Troco por hora", "protecao", "dinheiro", brlShort(c.changeHourlyCapCents), "a"], ["Valor máximo de um pedido", "protecao", "pedido", brlShort(c.maxOrderCents), "a"], ["Itens em um pedido", "protecao", "pedido", String(c.maxItems), "a"], ["Troco máximo", "protecao", "pedido", brlShort(c.maxChangeCents), "a"], ["Consultas de mapa por hora", "protecao", "mapa", c.quoteHourlyCap + "/h", "a"], ["Diagnóstico", "diagnostico", "", "ver"], ["Pedidos agendados", "agendados", "", c.scheduleEnabled ? "ligado" : "desligado de propósito"], ["Códigos por SMS", "sms", "", "desligado", "a"]]],
  ];
}
const norm = (s) => String(s).toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
function indexHtml() {
  const all = indexEntries(), total = all.reduce((n, g) => n + g[1].length, 0), q = norm(S.ui.indexQ.trim()), mob = isMobile();
  const per = mob ? 7 : 18, pg = S.ui.indexPage;
  const items = q ? all.flatMap(([a, list]) => list.map((x) => [a, ...x])).filter(([a, l, , , v]) => norm(l).includes(q) || norm(v).includes(q) || norm(AREA[a].label).includes(q))
    : (all.find((g) => g[0] === S.ui.indexArea) || all[0])[1].map((x) => [S.ui.indexArea, ...x]);
  const pageItems = items.slice(pg * per, pg * per + per);
  const mark = (s) => { if (!q) return esc(s); const i = norm(s).indexOf(q); return i < 0 ? esc(s) : esc(s.slice(0, i)) + "<mark>" + esc(s.slice(i, i + q.length)) + "</mark>" + esc(s.slice(i + q.length)); };
  return `<section class="ix" role="dialog" aria-modal="false" aria-labelledby="ix-title">
    <div class="ix__head"><h2 id="ix-title">Todas as configurações</h2><label class="ix__search">${ic("search")}<input id="ixq" value="${esc(S.ui.indexQ)}" placeholder="Procurar: troco, QR, cupom…" aria-label="Procurar uma configuração" autocomplete="off"></label><span class="ix__count">${total} ajustes</span><button class="btn btn--icon btn--ghost" data-act="index" aria-label="Fechar todas as configurações">${ic("x")}</button></div>
    <div class="ix__body">${q ? "" : `<div class="ix__areas" role="tablist" aria-label="Áreas">${all.map(([a, list]) => `<button role="tab" aria-selected="${a === S.ui.indexArea}" data-act="index-area" data-v="${a}" style="--c:${AREA[a].c}"><span class="navi__ic">${ic(AREA[a].icon)}</span><span>${AREA[a].label}</span><em>${list.length}</em></button>`).join("")}</div>`}
      <div class="ix__main">${q ? `<p class="ix__res">${items.length ? `${items.length} encontrado${items.length > 1 ? "s" : ""} para “${esc(S.ui.indexQ)}”` : `Nada encontrado para “${esc(S.ui.indexQ)}”. Tente “troco”, “cupom” ou “horário”.`}</p>` : ""}
        <div class="ix__grid">${pageItems.map(([a, l, p, tab, v, lv]) => `<button class="ix__item ${lv === "a" ? "is-adv" : ""}" data-act="index-go" data-p="${p}" data-tab="${tab}" data-area="${a}"><b>${mark(l)}</b><small>${q ? AREA[a].label + " · " : ""}${mark(v)}</small>${ic("right")}</button>`).join("")}</div>
        ${items.length > per ? `<div class="pager"><span>${pg * per + 1}–${Math.min(items.length, pg * per + per)} de ${items.length}</span><button class="btn btn--sm btn--icon" data-act="ipage" data-v="-1" ${pg ? "" : "disabled"} aria-label="Anteriores">${ic("left")}</button><button class="btn btn--sm btn--icon" data-act="ipage" data-v="1" ${(pg + 1) * per < items.length ? "" : "disabled"} aria-label="Próximos">${ic("right")}</button></div>` : ""}
        <p class="ix__foot">Nomes em itálico são ajustes avançados. Cada item abre o painel e a aba certos.</p></div></div></section>`;
}

/* ── panel ── */
function panelTabs(p) { const t = typeof p.tabs === "function" ? p.tabs() : p.tabs; return t || null; }
function panelHtmlParts() {
  const id = S.ui.panel, p = PANELS[id]; if (!p) return null;
  const tabs = panelTabs(p), tab = S.ui.tab, a = AREA[p.area];
  const sub = S.ui.sub && (id === "banners" || id === "stories" || id === "cupons");
  const subTitle = sub ? (id === "cupons" ? (S.drafts.coupon?.code || "Novo cupom") : id === "banners" ? (S.drafts.banner?.title || "Novo banner") : (S.drafts.story?.label || "Novo story")) : "";
  const head = `<span class="card__ic" style="--c:${a.c}">${ic(p.icon)}</span><div class="panel__ttl">${sub ? `<button class="panel__back" data-act="back">${ic("left")}${id === "cupons" ? "Todos os cupons" : id === "banners" ? "Todos os banners" : "Todos os stories"}</button>` : `<span class="panel__kicker">${esc(p.title)}</span>`}<h3 id="panel-title" tabindex="-1">${esc(sub ? subTitle : p.q || p.title)}</h3><p>${ic("eye")}O cliente vê em: ${p.where}</p></div><button class="panel__x" data-act="close" aria-label="Fechar">${ic("x")}</button>`;
  const tabsH = tabs ? `<div class="tabs" role="tablist" aria-label="${esc(p.title)}">${tabs.map(([k, l]) => `<button role="tab" id="tab-${k}" aria-selected="${tab === k}" aria-controls="panel-body" tabindex="${tab === k ? 0 : -1}" data-act="tab" data-v="${k}">${isMobile() && PANEL_SHORT[l] ? PANEL_SHORT[l] : l}${tabDirty(id, k) ? '<span class="tdot" title="Não salvo"></span>' : ""}</button>`).join("")}</div>` : "";
  let foot = p.foot ? p.foot(tab) : footSimple(); if (p.extraFoot && !S.ui.discard) foot = p.extraFoot(tab) + foot; return { head, tabs: tabsH, body: p.body(tab), foot };
}
function tabDirty(id, k) { const map = { horarios: { semana: "hours", datas: "exc" }, clube: { programa: "loyalty", niveis: "levels", banner: "teaser" }, tempos: { frete: "free" } }; const d = map[id]?.[k]; return d ? draftDirty(d) : false; }
function renderPanel() {
  const stage = $("#stage"); if (!stage) return;
  let scrim = $(".scrim", stage), panel = $(".panel", stage);
  if (!S.ui.panel) { scrim?.remove(); panel?.remove(); document.body.classList.remove("sheet-open"); return; }
  const parts = panelHtmlParts(); if (!parts) return;
  const keep = captureFocus(), scrollTop = $(".panel__body", stage)?.scrollTop || 0;
  if (!scrim) { scrim = document.createElement("div"); scrim.className = "scrim"; scrim.dataset.act = "close"; stage.appendChild(scrim); }
  if (!panel) { panel = document.createElement("section"); panel.className = "panel"; panel.setAttribute("role", "dialog"); panel.setAttribute("aria-modal", "true"); panel.setAttribute("aria-labelledby", "panel-title");
    panel.innerHTML = `<div class="panel__head"></div><div data-tabs></div><div class="panel__body" id="panel-body" role="tabpanel"></div><div class="panel__foot"></div>`; stage.appendChild(panel); }
  panel.dataset.panel = S.ui.panel; panel.dataset.tab = S.ui.tab || "";
  $(".panel__head", panel).innerHTML = parts.head;
  $("[data-tabs]", panel).innerHTML = parts.tabs;
  $(".panel__body", panel).innerHTML = parts.body; $(".panel__body", panel).scrollTop = scrollTop;
  $(".panel__foot", panel).innerHTML = parts.foot;
  if (isMobile()) document.body.classList.add("sheet-open");
  restoreFocus(keep);
}
function syncSheet() { document.body.classList.toggle("sheet-open", isMobile() && (!!S.ui.panel || !!S.ui.index || !!S.ui.mobilePv)); }
function renderPanelFoot() { const p = PANELS[S.ui.panel], f = $(".panel__foot"); if (p && f) f.innerHTML = (p.extraFoot && !S.ui.discard ? p.extraFoot(S.ui.tab) : "") + (p.foot ? p.foot(S.ui.tab) : footSimple()); }
function captureFocus() { const a = document.activeElement; if (!a || a === document.body) return null; return { id: a.id, d: a.dataset?.d, k: a.dataset?.k, act: a.dataset?.act, v: a.dataset?.v, s: a.selectionStart, e: a.selectionEnd }; }
function restoreFocus(f) {
  if (!f) return; let el = null;
  if (f.id) el = document.getElementById(f.id);
  if (!el && f.d) el = $(`[data-d="${CSS.escape(f.d)}"]`); else if (!el && f.k) el = $(`.panel [data-k="${CSS.escape(f.k)}"]`) || $(`[data-k="${CSS.escape(f.k)}"]`); else if (!el && f.act) el = $(`[data-act="${f.act}"]${f.v ? `[data-v="${CSS.escape(f.v)}"]` : ""}`);
  if (el) { el.focus({ preventScroll: true }); try { if (f.s != null && el.setSelectionRange) el.setSelectionRange(f.s, f.e); } catch {} }
}

/* ── preview ── */
function currentScreen() { if (S.ui.pv.screen) return S.ui.pv.screen; const p = PANELS[S.ui.panel]; return p ? p.pv(S.ui.tab) : "home"; }
function pvControls(mob) {
  const dark = storeTheme(), sim = S.ui.pv.sim;
  const lbl = (lg, md) => mob ? md : `<span class="lg">${lg}</span><span class="md">${md}</span>`;
  return `<div class="pvctl"><div class="seg seg--profile" role="radiogroup" aria-label="Quem está olhando"><button role="radio" aria-checked="${S.ui.pv.profile === "guest"}" data-act="profile" data-v="guest">${ic("phoneapp")}${lbl("Visitante novo, sem conta", "Visitante novo")}</button><button role="radio" aria-checked="${S.ui.pv.profile === "member"}" data-act="profile" data-v="member">${ic("user")}${lbl("Cliente com conta", "Com conta")}</button></div>
    <div class="pvrow"><div class="seg seg--sim" role="radiogroup" aria-label="Simular horário na prévia"><span class="seg__lbl">${ic("clock")}<span>Simular</span></span>${[[null, "Agora"], ["closed", "Fechada"], ["paused", "Pausada"]].map(([k, t]) => `<button role="radio" aria-checked="${sim === k}" data-act="pvsim" data-v="${k || ""}" aria-label="Simular: ${t}">${t}</button>`).join("")}</div>${mob ? "" : `<button class="btn btn--icon pv__theme" data-act="pvtheme" aria-label="${dark ? "Ver a loja clara (não muda a loja)" : "Ver a loja escura (não muda a loja)"}" title="${dark ? "Ver claro" : "Ver escuro"}">${ic(dark ? "sun" : "moon")}</button>`}</div></div>`;
}
function pvHtml() {
  const scr = currentScreen(), dark = storeTheme();
  return `<div class="pv__h"><b>Como o cliente vê</b><span class="pill pill--warn pv__draft" data-draftflag ${isDraftView() ? "" : "hidden"}>Rascunho</span>${S.ui.pv.accent ? `<span class="pill pill--info pv__draft">Cor de teste</span>` : ""}<small class="pv__hint">clique no celular para editar</small></div>
    ${pvControls(false)}
    <div class="pv__stage" id="pv-stage"><div class="phone" id="phone"><div class="phone__screen"><div id="phone-screen" class="sf"></div><div class="hotbox" id="hotbox" hidden><span></span></div></div></div></div>
    <div class="pv__nav"><button class="btn btn--icon btn--ghost" data-act="pvprev" aria-label="Tela anterior da loja">${ic("left")}</button><span class="pv__scr" role="status"><b>${SCREEN_LABEL[scr]}</b>${S.ui.pv.screen ? `<button class="linkbtn" data-act="pvauto">voltar a seguir o painel</button>` : `<small>${S.ui.panel ? "segue o painel aberto" : "toque no celular para editar"}</small>`}</span><button class="btn btn--icon btn--ghost" data-act="pvnext" aria-label="Próxima tela da loja">${ic("right")}</button></div>`;
}
let pvRaf = 0;
function renderPreview() { cancelAnimationFrame(pvRaf); pvRaf = requestAnimationFrame(paintPreview); }
function paintPreview() {
  const el = $("#phone-screen"); if (!el) return;
  const scr = currentScreen();
  el.className = "sf" + (storeTheme() ? " sf--dark" : ""); el.setAttribute("style", storeStyle());
  el.innerHTML = renderScreen(scr) + `<span class="sf-draft" ${isDraftView() ? "" : "hidden"}>Rascunho</span>`;
  fitPhone();
  const sc = $(".sf__scroll", el);
  if (sc) {
    sc.style.scrollBehavior = "auto";
    const p = PANELS[S.ui.panel];
    let target = null;
    if (p && !S.ui.pv.screen) { const id = typeof p.scroll === "function" ? p.scroll(S.ui.tab) : p.scroll; target = (id && $("#" + id, el)) || $(`[data-hot="${S.ui.panel}"]`, el); }
    const k = phoneScale();
    if (target && sc.contains(target)) { let top = 0, n = target; while (n && n !== sc) { top += n.offsetTop; n = n.offsetParent; } sc.scrollTop = top > 300 ? top - 140 : 0; } else sc.scrollTop = 0;
    const hero = +sc.dataset.hero || 0, sync = () => el.classList.toggle("is-scrolled", sc.scrollTop > Math.max(40, hero - 40));
    sync(); sc.addEventListener("scroll", sync, { passive: true });
    if (target && S.ui.hl && sc.contains(target)) { target.classList.add("sf-hl"); S.ui.hl = null; setTimeout(() => target.classList.remove("sf-hl"), 1700); }
  }
  if (S.ui.hl) { const t = S.ui.panel && $(`[data-hot="${S.ui.panel}"]`, el); if (t) { t.classList.add("sf-hl"); setTimeout(() => t.classList.remove("sf-hl"), 1700); } S.ui.hl = null; }
}
function phoneScale() { const ph = $("#phone"); if (!ph) return 1; const m = /scale\(([\d.]+)\)/.exec(ph.style.transform || ""); return m ? +m[1] : 1; }
function fitPhone() { const st = $("#pv-stage"), ph = $("#phone"); if (!st || !ph) return; const k = Math.min((st.clientWidth - 4) / 410, (st.clientHeight - 6) / 864, 1); ph.style.transform = `translate(-50%, -50%) scale(${k})`; ph.dataset.k = k.toFixed(3); }

/* hotspots: hover outlines the editable part with "✎ <label>", click opens that panel/tab (secondary path; the board and the index remain) */
document.addEventListener("pointermove", (e) => {
  const box = $("#hotbox"); if (!box) return;
  const scr = $("#phone-screen"), t = e.target.closest && e.target.closest("#phone-screen [data-hot]");
  if (!t || !scr) { box.hidden = true; return; }
  const k = phoneScale(), r = t.getBoundingClientRect(), s = scr.getBoundingClientRect();
  const top = (r.top - s.top) / k, h = r.height / k;
  Object.assign(box.style, { left: (r.left - s.left) / k + "px", top: top + "px", width: r.width / k + "px", height: h + "px" });
  box.classList.toggle("is-below", top < 64); box.classList.toggle("is-inside", top < 64 && top + h > 760);
  box.firstElementChild.textContent = "✎ " + t.dataset.hotLabel; box.hidden = false;
});

/* ── popovers ── */
function popHtml() {
  if (S.ui.pop === "crumb") return `<div class="popover popover--grid" style="top:${isMobile() ? 124 : 132}px;left:${isMobile() ? 12 : 96}px;${isMobile() ? "width:calc(100% - 24px)" : ""}" role="menu"><h5>Configurações</h5>${SETTINGS_SECTIONS.map(([n, i]) => `<button role="menuitem" class="${n === "Loja pública" ? "is-on" : ""}" data-act="crumbgo" data-v="${n}">${ic(i in ICONS ? i : "settings")}${n}</button>`).join("")}</div>`;
  if (S.ui.pop === "proto") { const d = S.ui.demo;
    return `<div class="popover popover--proto" style="top:${isMobile() ? 70 : 66}px;${isMobile() ? "right:12px" : "left:" + Math.max(96, window.innerWidth - 880) + "px"}" role="menu"><h5>Estados do protótipo (não é produto)</h5>
      ${DEMOS.map(([k, t]) => `<label><input type="radio" name="demo" ${d === k ? "checked" : ""} data-act="demo" data-v="${k}">${t}</label>`).join("")}
      <hr><label><input type="checkbox" ${S.ui.notes ? "checked" : ""} data-act="notes">Mostrar notas do protótipo e a zona da Sinapse</label></div>`; }
  return "";
}
const DEMOS = [["ready", "Loja configurada (Fishop · Design)"], ["first", "Primeira vez (loja vazia)"], ["off", "Tirada do ar pelo dono"], ["paused", "Pausada agora"], ["closed", "Fechada agora (sábado 09:10)"], ["noaccount", "Loja aceita pedido sem conta"], ["couponsoff", "Cupons desligados na plataforma"], ["accountdown", "Conta exigida, mas fora do ar"], ["nostorage", "Hospedagem de imagens desligada"], ["notenant", "Sem permissão de rede"], ["longdata", "Dados longos (6 banners, 23 cupons, 5 níveis)"], ["saveerror", "A próxima gravação falha"], ["session", "Confirmando sessão e filial"], ["loadfail", "Falha ao carregar"]];

/* ═══════════════ MOBILE (390 px): Início = hero + pause + readiness + 2×3 areas; area = compact cards; card = full sheet ═══════════════ */
const MOBILE_SUM = {
  aparencia: () => { const c = S.cfg; return [["marca", "Marca", "image", c.logoUrl && c.coverUrl ? "Logo e capa" : "Faltam fotos", `<span class="mthumb" style="background:${c.coverUrl ? `url('${c.coverUrl}') center/cover` : c.accentColor}"><i style="background-image:url('${c.logoUrl || ""}')"></i></span>`], ["sobre", "Sobre e contato", "info", c.contactPhone || "Sem telefone"], ["cor", "Cor e tema", "palette", c.accentColor.toUpperCase() + " · " + ({ light: "claro", dark: "escuro", auto: "automático" })[c.theme], `<span class="mthumb" style="background:${c.accentColor}"></span>`], ["entrada", "Entrada da loja", "layout", c.homeVariant === "CAPA" ? "Capa" : "Promoções"], ["aviso", "Aviso do dia", "megaphone", c.notice || "Sem aviso"]]; },
  vitrine: () => { const w = S.w, c = S.cfg; return [["banners", "Banners", "image", `${w.banners.length} de 6`, w.banners[0] ? `<span class="mthumb mthumb--wide" style="background:${artBg(w.banners[0].art)}"></span>` : ""], ["stories", "Stories", "sparkles", `${w.stories.length} de 8`], ["destaques", "Destaques", "star", CATEGORIES.find((x) => x.id === c.featuredCategoryId)?.name || "Nenhuma"], ["jeito", "Jeito de mostrar", "phoneapp", `Produto em ${c.productVariant === "PAGE" ? "página" : "painel"}`], ["meio", "Meio a meio", "pizza", "8 produtos", `<span class="mthumb" style="border-radius:50%;background:url('${P.tilapia.img}') left/50% 100% no-repeat, url('${P.salmao.img}') right/50% 100% no-repeat"></span>`]]; },
  pedidos: () => { const c = S.cfg, [olab] = openLabel(); return [["recebe", "Como recebe", "package", [c.acceptsPickup && "Retirada", c.acceptsDelivery && "Entrega", c.acceptsTable && "Mesa"].filter(Boolean).join(" · ") || "Nada ligado"], ["horarios", "Horários", "clock", olab], ["tempos", "Tempos e valores", "hourglass", `${c.prepMinutesMin}–${c.prepMinutesMax} min · +${c.deliveryExtraMinutes} entrega`], ["mesas", "Mesas e QR", "qr", `${S.w.tables.filter((t) => t.qr).length} com QR`], ["acompanhamento", "Acompanhamento", "route", "Itens e entregador"]]; },
  pagamentos: () => [["pix", "Pix pelo site", "pix", payStatus("pix").t], ["cartao", "Cartão pelo site", "card", payStatus("card").t], ["entrega", "Na entrega", "banknote", ["cash", "cardDel", "pixDel", "voucher"].filter((k) => payStatus(k).k !== "off").length + " formas ligadas"], ["contamp", "Conta que recebe", "landmark", S.w.mp.linked ? "Mercado Pago vinculada" : "Não vinculada"]],
  clientes: () => { const w = welcome(); return [["cupons", "Cupons", "ticket", S.w.caps.coupon ? S.w.coupons.filter((x) => cpnStatus(x)[0] === "ok").length + " ativos" : "O cliente não vê"], ["boasvindas", "Presente de boas-vindas", "gift", w ? w.code + " · " + offTxt(w) : "Sem presente"], ["clube", "Clube de pontos", "award", S.w.loyalty.enabled ? "Ativo · 1 ponto por R$ 1" : "Pausado"], ["avaliacoes", "Avaliações", "star", "★ " + String(S.w.reviews.avg).replace(".", ",") + " · " + S.w.reviews.count], ["contacliente", "Conta do cliente", "user", S.cfg.customerLoginEnabled ? "Disponível" : "Desligada"], ["privacidade", "Privacidade", "finger", "Atender um cliente"]]; },
  avancado: () => [["endereco", "Endereço do link", "link", S.cfg.slug ? "/" + S.cfg.slug : "Falta escolher"], ["protecao", "Proteção do link", "shield", defenseOn() ? "Modo defensivo" : S.cfg.hourlyCap + " pedidos/h"], ["diagnostico", "Diagnóstico", "activity", "Configurado × oferecido"], ["agendados", "Pedidos agendados", "calendar", S.cfg.scheduleEnabled ? "Ligado" : "Desligado de propósito"], ["sms", "Códigos por SMS", "sms", "SMS desligado"]],
};
function mobileHome() {
  const c = S.cfg, w = S.w, o = storeOpen(), [olab, tone] = openLabel(o), list = checklist(), done = list.filter((x) => x[1]).length;
  const p = w.hours.pause && w.hours.pause.until > S.now ? w.hours.pause : null, live = c_enabled();
  const tiles = AREAS.slice(1).map((a) => { const iss = areaIssues(a.id); return `<button class="mtile" data-act="marea" data-v="${a.id}" style="--c:${a.c}"><span class="navi__ic">${ic(a.icon)}</span><span class="mtile__t"><b>${a.label}</b><small>${iss.length ? `<span class="dot dot--${iss.includes("bad") ? "bad" : "warn"}"></span>${iss.length} pede${iss.length > 1 ? "m" : ""} atenção` : `<span class="dot dot--ok"></span>Em dia`}</small></span></button>`; }).join("");
  const pays = PAYS.filter(([k]) => payStatus(k).k === "ok").map(([, t]) => t.replace(" pelo site", "").replace(" na entrega", " na porta"));
  return `<div class="m-home ${S.ui.confirm === "enabled" ? "is-confirming" : ""}">
    <button class="crumb" data-act="crumb">${ic("settings")}<span>Configurações ›<b>Loja pública</b></span>${ic("down")}</button>
    <section class="hero hero--m" style="--hero-c:${live ? { ok: "var(--ros-success)", info: "var(--ros-info)", warn: "var(--ros-warning)", bad: "var(--ros-danger)" }[tone] : "var(--ros-danger)"}">
      <div class="hero__status"><span class="dot ${o.k === "open" ? "dot--live" : ""}"></span><span>${live ? "No ar · " + olab : c.slug ? "Fora do ar" : "Sem endereço"}</span>${c.slug ? `<span class="hero__onair">${fSwitch("enabled", "No ar", { mini: true })}</span>` : ""}</div>
      ${S.ui.confirm === "enabled" ? confirmBox("enabled", CONFIRMS.enabled, "confirm--hero") : `<div class="hero__link"><button class="urlpill" data-act="mpv"><span>…/pedir/<b>${esc(c.slug || "…")}</b></span></button><button class="btn btn--icon" data-act="copy" aria-label="Copiar link">${ic("copy")}</button><button class="btn btn--icon" data-act="open" data-id="situacao" aria-label="QR da loja">${ic("qr")}</button></div>
      ${live ? `<div class="m-pays">${pays.length ? pays.map((t) => `<span>${ic("check")}${t}</span>`).join("") : `<span class="is-bad">${ic("alert")}Nenhum pagamento visível</span>`}</div><div class="m-funnel"><b>24 h:</b> ${w.funnel.visits} abriram · ${w.funnel.orders} pediram</div>` : ""}`}
    </section>
    ${!live ? "" : p ? `<div class="m-row m-paused">${ic("pause")}<span><b>Pausada · volta ${hhmm(p.until)}</b></span><button class="btn btn--sm btn--primary" data-act="unpause">Reabrir</button></div>`
      : `<div class="m-row"><span class="m-row__l">${ic("pause")}Pausar</span>${[15, 30, 60, 120].map((m) => `<button class="btn btn--sm" data-act="pause" data-min="${m}">${m >= 60 ? m / 60 + "h" : m + "m"}</button>`).join("")}</div>`}
    <button class="m-row m-ready" data-act="${done === 8 ? "open" : "journey-go"}" data-id="pronta" data-v="${list.findIndex((x) => !x[1])}">${ringHtml(done, 8, "ring--m", done === 8 ? "var(--ros-success)" : "var(--ros-warning)")}<span class="m-ready__t"><b>${done === 8 ? "Pronta para vender" : `Faltam ${8 - done} para ir ao ar`}</b><small>${done === 8 ? "8 de 8 itens essenciais" : "Próximo: " + list.find((x) => !x[1])[0]}</small></span>${ic("right")}</button>
    <div class="mgrid">${tiles}</div>
    <div class="m-foot"><button class="btn btn--primary" data-act="mpv">${ic("phoneapp")}Ver como o cliente vê</button><button class="btn btn--icon" data-act="index" aria-label="Todas as configurações">${ic("search")}</button></div></div>`;
}
function mobileArea() {
  const a = AREA[S.ui.area], list = MOBILE_SUM[a.id]();
  return `<div class="m-area"><div class="m-ahead"><button class="btn btn--icon btn--ghost" data-act="mback" aria-label="Voltar ao Início">${ic("left")}</button><div class="m-ahead__t"><h2>${a.label}</h2><p>${a.q}</p></div><button class="btn btn--icon" data-act="mpv" aria-label="Ver como o cliente vê">${ic("eye")}</button></div>
    <div class="mlist">${list.map(([id, t, i, v, thumb]) => `<button class="mcard" data-act="open" data-id="${id}" style="--c:${a.c}">${thumb || `<span class="card__ic">${ic(i)}</span>`}<span class="mcard__t"><b>${t}</b><small>${esc(String(v))}</small></span>${ic("right")}</button>`).join("")}</div></div>`;
}
function mobilePvSheet() {
  return `<div class="msheet" role="dialog" aria-modal="true" aria-label="Como o cliente vê"><div class="msheet__h"><button class="btn btn--icon btn--ghost" data-act="mpv" aria-label="Fechar a prévia">${ic("x")}</button><b>Como o cliente vê</b><button class="btn btn--icon btn--ghost" data-act="pvtheme" aria-label="${storeTheme() ? "Ver a loja clara" : "Ver a loja escura"}">${ic(storeTheme() ? "sun" : "moon")}</button></div>
    <div class="msheet__ctl">${pvControls(true)}</div>
    <div class="pv__stage" id="pv-stage"><div class="phone phone--bare" id="phone"><div class="phone__screen"><div id="phone-screen" class="sf"></div><div class="hotbox" id="hotbox" hidden><span></span></div></div></div></div>
    <div class="pv__nav"><button class="btn btn--icon btn--ghost" data-act="pvprev" aria-label="Tela anterior">${ic("left")}</button><span class="pv__scr" role="status"><b>${SCREEN_LABEL[currentScreen()]}</b></span><button class="btn btn--icon btn--ghost" data-act="pvnext" aria-label="Próxima tela">${ic("right")}</button></div></div>`;
}
const c_enabled = () => S.cfg.enabled && !!S.cfg.slug;

/* ═══════════════ render ═══════════════ */
function renderAll() {
  const root = $("#app"), mob = isMobile();
  document.body.classList.toggle("show-notes", S.ui.notes);
  document.body.classList.toggle("is-mobile", mob);
  const keep = captureFocus();
  const stageInner = S.ui.demo === "loadfail" ? boardHtml() : mob ? (S.ui.area === "inicio" ? mobileHome() : mobileArea()) : `${bheadHtml()}<div class="boardwrap">${boardHtml()}</div>${S.ui.demo === "session" ? `<div class="sessionbar" role="status"><span class="spin"></span>Confirmando a sessão e a filial antes de continuar…</div>` : ""}`;
  root.innerHTML = `${mob ? "" : chromeRail()}<div class="main">${chromeTop()}<div class="tab ${S.ui.demo === "session" ? "is-session" : ""}" id="tab">
      ${mob ? "" : `<nav class="lnav" aria-label="Loja pública">${navHtml()}</nav>`}
      <main class="stage" id="stage" ${S.ui.demo === "session" ? 'aria-busy="true"' : ""}>${stageInner}${S.ui.index ? indexHtml() : ""}</main>
      ${mob ? "" : `<aside class="pv" aria-label="Prévia: como o cliente vê">${pvHtml()}</aside>`}</div>
      ${mob ? `<nav class="mbar" aria-label="Menu do sistema">${[["grid", "Visão geral"], ["map", "Mapa do salão"], ["receipt", "Pedidos"], ["chef", "Cozinha"], ["grid", "Mais", 1]].map(([i, t, on]) => `<span class="${on ? "on" : ""}">${ic(i)}${t}</span>`).join("")}</nav>` : ""}</div>
    <button class="sinapse" aria-label="Sinapse">${ic("sparkles")}</button><span class="proto-zone" aria-hidden="true"></span>
    ${mob && S.ui.mobilePv ? mobilePvSheet() : ""}${popHtml()}`;
  if (S.ui.demo === "session") $(".boardwrap")?.classList.add("is-inert");
  renderPanel();
  paintPreview();
  syncSheet();
  restoreFocus(keep);
}

/* ═══════════════ actions ═══════════════ */
function openPanel(id, tab) {
  const p = PANELS[id]; if (!p) return;
  if (p.area) S.ui.area = p.area;
  S.ui.index = false;
  S.ui.panel = id; S.ui.sub = null; S.ui.confirm = null; S.ui.discard = false; S.ui.pv.screen = null; S.ui.dayEdit = null; S.ui.hl = true;
  const tabs = panelTabs(p); S.ui.tab = tab && tabs?.some((t) => t[0] === tab) ? tab : tabs ? tabs[0][0] : null;
  if (id === "boasvindas" && S.ui.tab === "testar") S.ui.pv.profile = "guest";
  if (id === "clube") S.ui.pv.profile = S.ui.tab === "banner" ? S.ui.pv.profile : "member";
  renderAll(); setTimeout(() => $("#panel-title")?.focus({ preventScroll: true }), 30);
}
function panelDrafts(id) { return ({ horarios: ["hours", "exc"], clube: ["loyalty", "levels", "teaser", "reward"], tempos: ["free"], banners: ["banner"], stories: ["story"], cupons: ["coupon"], endereco: ["slug"] })[id] || []; }
function closePanel(force) {
  const ds = panelDrafts(S.ui.panel).filter(draftDirty);
  if (ds.length && !force) { S.ui.discard = true; renderPanelFoot(); return; }
  panelDrafts(S.ui.panel).forEach(dropDraft);
  const was = S.ui.panel; S.ui.panel = null; S.ui.sub = null; S.ui.tab = null; S.ui.discard = false; S.ui.confirm = null; S.ui.pv.screen = null; S.ui.dayEdit = null;
  renderAll(); $(`[data-card="${was}"] .card__open`)?.focus({ preventScroll: true });
}
function setPath(path, v) { const ks = path.split("."); let o = S.drafts; for (let i = 0; i < ks.length - 1; i++) o = o[ks[i]]; o[ks[ks.length - 1]] = v; }
function parseVal(el, raw) {
  const t = el.dataset.type;
  if (t === "money") { const s = String(raw).replace(/[^\d,]/g, "").replace(",", "."); return s === "" ? null : Math.round(parseFloat(s) * 100); }
  if (t === "int") { const n = parseInt(String(raw).replace(/\D/g, ""), 10); return isNaN(n) ? 0 : n; }
  return raw;
}
function toggleKey(key) {
  const c = S.cfg, on = !c[key];
  if (key === "customerLoginEnabled" && !on && c.requireCustomerAccountBeforePayment) { S.st[key] = { s: "error", msg: "Primeiro desligue “Exigir conta para pedir”, para não bloquear os pedidos." }; renderAll(); return; }
  if (key === "requireCustomerAccountBeforePayment" && on && !c.customerLoginEnabled) { S.st[key] = { s: "error", msg: "Ligue antes “Permitir conta do cliente”." }; renderAll(); return; }
  if (key === "enabled" && on && !c.slug) { openPanel("endereco"); return; }
  const payKeys = ["acceptsCashOnDelivery", "acceptsCardOnDelivery", "acceptsPixOnDelivery", "acceptsVoucher", "acceptsOnlineCard"];
  if (payKeys.includes(key) && !on) { const after = { ...c, [key]: false }; if (after.onlinePixMode === "DISABLED" && !after.acceptsOnlineCard && !after.acceptsCashOnDelivery && !after.acceptsCardOnDelivery && !after.acceptsPixOnDelivery && !after.acceptsVoucher) { S.st[key] = { s: "error", msg: "O servidor não deixa desligar todas as formas: o cliente ficaria sem como pagar." }; renderAll(); return; } }
  if (!on && CONFIRMS[key] && S.ui.confirm !== key) { S.ui.confirm = key; renderAll(); setTimeout(() => $(".confirm [data-act='confirm-keep']")?.focus(), 20); return; }
  c[key] = on; S.ui.confirm = null; commit(key, { fast: true, rerender: true }); renderAll();
}
function applyDemo(d) {
  for (const p of PRODUCTS) { if (p.id === "camarao") p.name = "Peixe ao molho de camarão"; if (p.id === "empanada") p.name = "Tilápia empanada"; }
  S.cfg = baseConfig(); S.saved = baseConfig(); S.w = baseWorld(); S.st = {}; S.drafts = {}; S.now = new Date(NOW0); S.ui.demo = d; S.ui.errNext = false;
  if (d === "first") {
    Object.assign(S.cfg, { enabled: false, slug: null, retiredSlugs: [], logoUrl: null, coverUrl: null, networkName: null, branchLabel: null, tagline: null, description: null, contactPhone: null, contactWhatsApp: false, notice: null, acceptsDelivery: false, acceptsTable: false, upsellProductIds: [], featuredCategoryId: null, reviewsEnabled: false, customerLoginEnabled: false, requireCustomerAccountBeforePayment: false, customerSavedCardsEnabled: false, showRating: false, checkoutVariant: "SINGLE", accentColor: "#4f52b8" });
    S.saved = clone(S.cfg);
    Object.assign(S.w, { banners: [], stories: [], coupons: [], rewards: [], tables: S.w.tables.map((t) => ({ ...t, qr: false, since: null })), funnel: { hours: 24, visits: 0, orders: 0 }, published: "ok", deliveryZonesReady: false });
    S.w.hours.windows = S.w.hours.windows.map((x) => ({ ...x, r: [] })); S.w.hours.exceptions = []; S.w.loyalty.enabled = false; S.w.mp = { linked: false, cardReady: false, renewDays: 0, account: "—" }; S.w.reviews = { ...S.w.reviews, count: 0, list: [] };
  }
  if (d === "off") { S.cfg.enabled = false; S.saved.enabled = false; }
  if (d === "paused") S.w.hours.pause = { until: new Date(S.now.getTime() + 30 * 60000), reason: "Cozinha cheia" };
  if (d === "closed") S.now = new Date(2026, 9, 3, 9, 10);
  if (d === "noaccount") { S.cfg.requireCustomerAccountBeforePayment = false; S.saved.requireCustomerAccountBeforePayment = false; }
  if (d === "couponsoff") S.w.caps.coupon = false;
  if (d === "accountdown") S.w.caps.customerLogin = false;
  if (d === "saveerror") S.ui.errNext = true;
  if (d === "longdata") { makeLongWorld(S.w, S.cfg); S.saved = clone(S.cfg); }
}
document.addEventListener("click", (e) => {
  const hotEl = e.target.closest("#phone-screen [data-hot]");
  if (hotEl && !e.target.closest("[data-act]")) { const p = hotEl.dataset.hot, tab = hotEl.dataset.hotTab || undefined; if (S.ui.mobilePv) { S.ui.mobilePv = false; document.body.classList.remove("sheet-open"); } openPanel(p, tab); return; }
  const t = e.target.closest("[data-act],[data-sw],[data-seg],[data-dsw],[data-dseg],[data-dset]");
  if (S.ui.pop && !e.target.closest(".popover") && !(t && (t.dataset.act === "crumb" || t.dataset.act === "proto"))) { S.ui.pop = null; renderAll(); if (!t) return; }
  if (!t) return;
  if (t.closest('[aria-disabled="true"]') || t.disabled) return;
  if (t.dataset.sw) { e.preventDefault(); toggleKey(t.dataset.sw); return; }
  if (t.dataset.seg) { const k = t.dataset.seg; let v = t.dataset.v; if (k === "featuredCategoryId" && v === "") v = null;
    if (k === "onlinePixMode" && v === "REQUIRED_ABOVE" && !S.cfg.prepayAboveCents) { S.cfg.onlinePixMode = v; S.ui.confirm = "prepayZero"; renderAll(); return; }
    S.cfg[k] = v; commit(k, { fast: true, rerender: true }); renderAll(); return; }
  if (t.dataset.dsw) { setPath(t.dataset.dsw, !dv(t.dataset.dsw)); renderPanel(); renderPreview(); return; }
  if (t.dataset.dseg) { let v = t.dataset.v; if (v === "true") v = true; else if (v === "false") v = false; setPath(t.dataset.dseg, v); if (t.dataset.dseg.endsWith(".target")) setPath(t.dataset.dseg.replace(".target", ".ref"), null); renderPanel(); renderPreview(); return; }
  if (t.dataset.dset) { setPath(t.dataset.dset, t.dataset.v); renderPanel(); renderPreview(); return; }
  const a = t.dataset.act, v = t.dataset.v, w = S.w, c = S.cfg;
  switch (a) {
    case "nav": if (S.ui.panel) { const ds = panelDrafts(S.ui.panel).filter(draftDirty); if (ds.length) { S.ui.discard = true; renderPanelFoot(); return; } } S.ui.panel = null; S.ui.index = false; S.ui.area = t.dataset.area; S.ui.confirm = null; S.ui.pv.screen = null; renderAll(); break;
    case "open": openPanel(t.dataset.id, t.dataset.tab); break;
    case "goto": S.ui.area = t.dataset.area; S.ui.panel = null; if (t.dataset.id && PANELS[t.dataset.id]) openPanel(t.dataset.id, t.dataset.tab || undefined); else renderAll(); break;
    case "journey-go": { const row = checklist()[+v]; if (!row) { openPanel("pronta"); break; } const [ar, pn, tb] = row[2]; S.ui.area = ar; openPanel(pn, tb || undefined); break; }
    case "close": closePanel(); break;
    case "discard-yes": closePanel(true); break;
    case "discard-no": S.ui.discard = false; renderPanelFoot(); break;
    case "discard-draft": { const id = t.dataset.id; S.drafts[id] = clone(S.drafts["_orig_" + id]); delete S.st["draft:" + id]; if (id === "banner" || id === "story" || id === "coupon") { dropDraft(id); S.ui.sub = null; S.ui.tab = S.ui.panel === "cupons" ? "lista" : null; } renderAll(); break; }
    case "tab": S.ui.tab = v; S.ui.confirm = null; S.ui.pv.screen = null; S.ui.hl = true; if (S.ui.panel === "boasvindas" && v === "testar") S.ui.pv.profile = "guest"; if (S.ui.panel === "clube" && v !== "banner") S.ui.pv.profile = "member"; renderAll(); $(`.tabs [data-v="${v}"]`)?.focus({ preventScroll: true }); break;
    case "back": { const k = { banners: "banner", stories: "story", cupons: "coupon" }[S.ui.panel]; if (draftDirty(k) && !S.ui.discard) { S.ui.discard = true; renderPanelFoot(); return; } dropDraft(k); S.ui.sub = null; S.ui.discard = false; S.ui.tab = S.ui.panel === "cupons" ? "lista" : null; renderAll(); break; }
    case "save-draft": saveDraft(t.dataset.id); break;
    case "confirm-off": c[t.dataset.key] = false; S.ui.confirm = null; commit(t.dataset.key, { fast: true, rerender: true }); renderAll(); break;
    case "confirm-keep": S.ui.confirm = null; renderAll(); break;
    case "ask": S.ui.confirm = v; renderAll(); if (v === "slug") setTimeout(() => $(".confirm .btn--danger")?.focus(), 20); break;
    case "copy": $$("[data-copylabel]").forEach((x) => { x.dataset.orig = x.dataset.orig || x.textContent; x.textContent = "Copiado ✓"; }); $$("[data-copyicon]").forEach((x) => { x.innerHTML = ic("check"); setTimeout(() => (x.innerHTML = ic("copy")), 1800); }); setTimeout(() => $$("[data-copylabel]").forEach((x) => (x.textContent = x.dataset.orig || "Copiar")), 1800); break;
    case "openstore": S.ui.pv.screen = "home"; renderAll(); break;
    case "pause": { const m = +t.dataset.min; S.st.pause = { s: "saving" }; renderAll(); setTimeout(() => { w.hours.pause = { until: new Date(S.now.getTime() + m * 60000), reason: S.ui.pauseReason || "" }; S.st.pause = { s: "saved", t: Date.now(), at: hhmm(S.now) }; renderAll(); }, 450); break; }
    case "unpause": S.st.pause = { s: "saving" }; renderAll(); setTimeout(() => { w.hours.pause = null; S.st.pause = { s: "saved", t: Date.now(), at: hhmm(S.now) }; renderAll(); }, 450); break;
    case "defense-on": w.defense.snapshot = { hourlyCap: c.hourlyCap, autoAccept: c.autoAccept, maxChangeCents: c.maxChangeCents, changeHourlyCapCents: c.changeHourlyCapCents }; Object.assign(c, { hourlyCap: 10, autoAccept: false, maxChangeCents: 0, changeHourlyCapCents: 0 }); ["hourlyCap", "maxChangeCents", "changeHourlyCapCents"].forEach((k) => commit(k, { fast: true, rerender: true })); renderAll(); break;
    case "defense-off": if (w.defense.snapshot) Object.assign(c, w.defense.snapshot); else Object.assign(c, { hourlyCap: 120, maxChangeCents: 10000, changeHourlyCapCents: 30000 }); ["hourlyCap", "maxChangeCents", "changeHourlyCapCents"].forEach((k) => commit(k, { fast: true, rerender: true })); renderAll(); break;
    case "recheck": w.published = "ok"; renderAll(); break;
    case "reload": applyDemo("ready"); renderAll(); break;
    case "retry": commit(t.dataset.key, { rerender: true }); break;
    case "upload": { const sample = { logoUrl: IMG.logo, coverUrl: IMG.cover }[t.dataset.key] || "img/p-traira.jpg"; if (t.dataset.d) { setPath(t.dataset.d, sample); S.drafts[t.dataset.d.split(".")[0]]._mode = "photo"; renderPanel(); renderPreview(); } else { c[t.dataset.key] = sample; commit(t.dataset.key, { rerender: true }); renderAll(); } break; }
    case "remove-img": if (t.dataset.d) { setPath(t.dataset.d, null); renderPanel(); renderPreview(); } else { c[t.dataset.key] = null; commit(t.dataset.key, { rerender: true }); renderAll(); } break;
    case "suggest": c.notice = v; commit("notice", { rerender: true }); renderAll(); break;
    case "clear-notice": c.notice = null; commit("notice", { rerender: true }); renderAll(); break;
    case "step": { const k = t.dataset.k, lim = { newBadgeDays: [0, 90], cardMaxInstallments: [1, 12] }[k]; c[k] = Math.min(lim[1], Math.max(lim[0], c[k] + +v)); commit(k, { fast: true, rerender: true }); renderAll(); break; }
    case "upsell-add": if (c.upsellProductIds.length < 6) { c.upsellProductIds = [...c.upsellProductIds, v]; commit("upsellProductIds", { fast: true, rerender: true }); renderAll(); } break;
    case "upsell-del": c.upsellProductIds = c.upsellProductIds.filter((x) => x !== v); commit("upsellProductIds", { fast: true, rerender: true }); renderAll(); break;
    case "new-banner": ensureDraft("banner", () => ({ id: "new", eyebrow: "", title: "", subtitle: "", imageUrl: null, art: "sea", emoji: "🐟", target: "NONE", ref: null, active: true, startsAt: "", endsAt: "", focalX: .5, focalY: .5 })); S.drafts._orig_banner = { id: "new" }; S.ui.sub = "new"; S.ui.tab = "conteudo"; renderAll(); break;
    case "edit-banner": dropDraft("banner"); ensureDraft("banner", () => clone(w.banners.find((b) => b.id === v))); S.ui.sub = v; S.ui.tab = "conteudo"; renderAll(); break;
    case "new-story": ensureDraft("story", () => ({ id: "new", label: "", imageUrl: null, art: "fry", emoji: "🍤", target: "PRODUCT", ref: null, active: true, startsAt: "", endsAt: "" })); S.drafts._orig_story = { id: "new" }; S.ui.sub = "new"; S.ui.tab = "conteudo"; renderAll(); break;
    case "edit-story": dropDraft("story"); ensureDraft("story", () => clone(w.stories.find((b) => b.id === v))); S.ui.sub = v; S.ui.tab = "conteudo"; renderAll(); break;
    case "del-banner": w.banners = w.banners.filter((b) => b.id !== v); S.ui.confirm = null; renderAll(); break;
    case "del-story": w.stories = w.stories.filter((b) => b.id !== v); S.ui.confirm = null; renderAll(); break;
    case "move": { const arr = t.dataset.kind === "banner" ? w.banners : w.stories, [id, d] = v.split(":"), i = arr.findIndex((b) => b.id === id), j = i + +d; [arr[i], arr[j]] = [arr[j], arr[i]]; renderAll(); break; }
    case "kpage": S.ui[t.dataset.kind + "Page"] = (S.ui[t.dataset.kind + "Page"] || 0) + +v; renderPanel(); break;
    case "campmode": S.drafts[t.dataset.kind]._mode = v; if (v === "art") S.drafts[t.dataset.kind].imageUrl = null; renderPanel(); renderPreview(); break;
    case "new-coupon": if (S.ui.panel !== "cupons") openPanel("cupons"); dropDraft("coupon"); ensureDraft("coupon", () => ({ id: "new", code: "", type: "PERCENT", pct: 10, amt: null, min: 0, max: 100, used: 0, perPhone: 1, pickup: true, delivery: true, isPublic: false, headline: "", description: "", startsAt: "", endsAt: "", firstOrderOnly: false, isWelcome: false, active: true })); S.drafts._orig_coupon = { id: "new" }; S.ui.sub = "new"; S.ui.tab = "desconto"; renderAll(); break;
    case "edit-coupon": dropDraft("coupon"); ensureDraft("coupon", () => clone(w.coupons.find((x) => x.id === v))); S.ui.sub = v; S.ui.tab = "desconto"; renderAll(); break;
    case "cpn-toggle": { const x = w.coupons.find((q) => q.id === v); x.active = !x.active; renderAll(); break; }
    case "cpn-end": { const x = w.coupons.find((q) => q.id === v); x.max = x.used; S.ui.confirm = null; renderAll(); break; }
    case "cfilter": S.ui.couponFilter = v; S.ui.couponPage = 0; renderAll(); break;
    case "cpage": S.ui.couponPage += +v; renderAll(); break;
    case "tpage": S.ui.tablePage += +v; renderAll(); break;
    case "rpage": S.ui.reviewPage += +v; renderAll(); break;
    case "rwpage": S.ui.rewardPage = (S.ui.rewardPage || 0) + +v; renderPanel(); break;
    case "set-welcome": w.coupons.forEach((x) => (x.isWelcome = x.id === v)); renderAll(); break;
    case "wstep": S.ui.welcomeStep = v; S.ui.pv.profile = "guest"; S.ui.pv.screen = null; S.ui.hl = true; renderAll(); break;
    case "profile": S.ui.pv.profile = v; renderAll(); break;
    case "pvsim": S.ui.pv.sim = v || null; renderAll(); break;
    case "pvaccent": S.ui.pv.accent = v || null; renderAll(); break;
    case "test-guest": openPanel("boasvindas", "testar"); break;
    case "clubgroup": S.ui.clubGroup = v; renderPanel(); break;
    case "teaser-reset": S.drafts.teaser = clone(TEASER_DEFAULT); renderPanel(); renderPanelFoot(); renderPreview(); break;
    case "level-add": S.drafts.levels.push({ name: "Nível " + (S.drafts.levels.length + 1), min: (S.drafts.levels.at(-1)?.min || 0) + 500 }); renderPanel(); break;
    case "level-del": S.drafts.levels.splice(+v, 1); renderPanel(); break;
    case "day-edit": S.ui.dayEdit = v === "" ? null : +v; renderPanel(); setTimeout(() => $(".tl__edit input")?.focus(), 20); break;
    case "day-close": { S.drafts.hours.find((x) => x.d === +v).r = []; renderPanel(); renderPanelFoot(); renderPreview(); break; }
    case "copy-day": { const h = S.drafts.hours, src = h.find((x) => x.d === +v); h.forEach((x) => (x.r = clone(src.r))); S.ui.dayEdit = null; renderPanel(); renderPanelFoot(); renderPreview(); break; }
    case "range-add": { const day = S.drafts.hours.find((x) => x.d === +v); day.r.push(day.r.length ? ["18:00", "23:00"] : ["11:00", "23:00"]); renderPanel(); renderPanelFoot(); renderPreview(); break; }
    case "range-del": { const [d, i] = v.split(":").map(Number); S.drafts.hours.find((x) => x.d === d).r.splice(i, 1); renderPanel(); renderPanelFoot(); renderPreview(); break; }
    case "exc-del": w.hours.exceptions = w.hours.exceptions.filter((x) => x.date !== v); renderAll(); break;
    case "qr-issue": { const tb = w.tables.find((x) => x.n === +v); tb.qr = true; tb.since = "02/10"; renderAll(); break; }
    case "qr-replace": { const tb = w.tables.find((x) => x.n === +v); tb.since = "02/10"; S.ui.confirm = null; renderAll(); break; }
    case "lgpd-search": S.ui.lgpd = true; renderPanel(); break;
    case "slug-yes": { const d = S.drafts.slug.slug.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/\s+/g, "-").replace(/[^a-z0-9-]/g, ""); if (c.slug) c.retiredSlugs = [c.slug, ...c.retiredSlugs]; c.slug = d; S.saved.slug = d; dropDraft("slug"); S.ui.confirm = null; renderAll(); break; }
    case "free-off": c.freeDeliveryAboveCents = null; dropDraft("free"); renderAll(); break;
    case "prepay-zero-yes": S.ui.confirm = null; c.prepayAboveCents = 0; commit("onlinePixMode", { fast: true, rerender: true }); renderAll(); break;
    case "prepay-zero-no": S.ui.confirm = null; c.prepayAboveCents = 15000; commit("onlinePixMode", { fast: true, rerender: true }); commit("prepayAboveCents", { fast: true }); renderAll(); break;
    case "crumb": S.ui.pop = S.ui.pop === "crumb" ? null : "crumb"; renderAll(); break;
    case "crumbgo": S.ui.pop = null; renderAll(); break;
    case "proto": S.ui.pop = S.ui.pop === "proto" ? null : "proto"; renderAll(); break;
    case "demo": applyDemo(v); S.ui.pop = null; S.ui.panel = null; S.ui.index = false; renderAll(); break;
    case "notes": S.ui.notes = !S.ui.notes; renderAll(); break;
    case "theme": document.documentElement.dataset.theme = document.documentElement.dataset.theme === "dark" ? "light" : "dark"; renderAll(); break;
    case "pvtheme": S.ui.pv.theme = storeTheme() ? "light" : "dark"; renderAll(); break;
    case "new-reward": dropDraft("reward"); ensureDraft("reward", () => ({ id: "new", name: "", cost: 200, product: null, emoji: "", imageUrl: null, active: true, position: S.w.rewards.length })); S.drafts._orig_reward = { id: "new" }; renderPanel(); renderPanelFoot(); renderPreview(); break;
    case "edit-reward": dropDraft("reward"); ensureDraft("reward", () => ({ position: 0, emoji: "", imageUrl: null, ...clone(S.w.rewards.find((r) => r.id === v)) })); renderPanel(); renderPanelFoot(); break;
    case "reward-back": if (draftDirty("reward") && !S.ui.discard) { S.ui.discard = true; renderPanelFoot(); return; } dropDraft("reward"); S.ui.discard = false; renderPanel(); renderPanelFoot(); break;
    case "reward-del": S.w.rewards = S.w.rewards.filter((r) => r.id !== S.drafts.reward.id); dropDraft("reward"); S.ui.confirm = null; renderAll(); break;
    case "pvauto": S.ui.pv.screen = null; renderAll(); break;
    case "pvprev": case "pvnext": { const i = SCREENS.findIndex((s) => s[0] === currentScreen()); S.ui.pv.screen = SCREENS[(i + (a === "pvnext" ? 1 : -1) + SCREENS.length) % SCREENS.length][0]; renderAll(); break; }
    case "index": if (S.ui.panel) { const ds = panelDrafts(S.ui.panel).filter(draftDirty); if (ds.length) { S.ui.discard = true; renderPanelFoot(); return; } S.ui.panel = null; } S.ui.index = !S.ui.index; S.ui.indexQ = ""; S.ui.indexPage = 0; S.ui.indexArea = S.ui.area; renderAll(); if (S.ui.index) setTimeout(() => $("#ixq")?.focus(), 20); break;
    case "index-area": S.ui.indexArea = v; S.ui.indexPage = 0; renderAll(); $(`.ix__areas [data-v="${v}"]`)?.focus(); break;
    case "index-go": { const p = t.dataset.p; S.ui.index = false; if (p === "@inicio") { S.ui.area = "inicio"; renderAll(); } else openPanel(p, t.dataset.tab || undefined); break; }
    case "ipage": S.ui.indexPage += +v; renderAll(); break;
    case "marea": S.ui.area = v; renderAll(); break;
    case "mback": S.ui.area = "inicio"; renderAll(); break;
    case "mpv": S.ui.mobilePv = !S.ui.mobilePv; document.body.classList.toggle("sheet-open", S.ui.mobilePv); renderAll(); break;
    default: break;
  }
});
function saveDraft(id) {
  const w = S.w, c = S.cfg, d = S.drafts[id];
  const apply = {
    hours: () => { w.hours.windows = clone(d); S.ui.dayEdit = null; },
    exc: () => { w.hours.exceptions = [...w.hours.exceptions, clone(d)].sort((a, b) => a.date.localeCompare(b.date)); },
    banner: () => { const b = clone(d); delete b._mode; if (b.id === "new") { b.id = "b" + Date.now(); w.banners.unshift(b); } else w.banners = w.banners.map((x) => x.id === b.id ? b : x); S.ui.sub = null; S.ui.tab = null; },
    story: () => { const b = clone(d); delete b._mode; if (b.id === "new") { b.id = "s" + Date.now(); w.stories.unshift(b); } else w.stories = w.stories.map((x) => x.id === b.id ? b : x); S.ui.sub = null; S.ui.tab = null; },
    coupon: () => { const b = clone(d); b.code = (b.code || "").toUpperCase().replace(/[^A-Z0-9]/g, ""); if (b.id === "new") { b.id = "c" + Date.now(); w.coupons.unshift(b); } else w.coupons = w.coupons.map((x) => x.id === b.id ? b : x); S.ui.sub = null; S.ui.tab = "lista"; },
    loyalty: () => { Object.assign(w.loyalty, clone(d)); },
    levels: () => { w.loyalty.levels = clone(d); },
    teaser: () => { c.loyaltyTeaser = clone(d); S.saved.loyaltyTeaser = clone(d); },
    free: () => { c.freeDeliveryAboveCents = d.above; S.saved.freeDeliveryAboveCents = d.above; },
    reward: () => { const r = clone(d); if (r.id === "new") { r.id = "r" + Date.now(); w.rewards.push(r); } else w.rewards = w.rewards.map((x) => x.id === r.id ? r : x); },
  }[id];
  if (id === "banner" && !d.title) { S.st["draft:banner"] = { s: "error", msg: "Falta o título do banner (aba Conteúdo)." }; renderPanelFoot(); return; }
  if (id === "story" && !d.label) { S.st["draft:story"] = { s: "error", msg: "Falta o rótulo do story." }; renderPanelFoot(); return; }
  if (id === "reward" && (!d.name || !d.product)) { S.st["draft:reward"] = { s: "error", msg: !d.name ? "Falta o nome da recompensa." : "Escolha o produto que o cliente leva." }; renderPanelFoot(); return; }
  if (id === "coupon" && !(d.code || "").trim()) { S.st["draft:coupon"] = { s: "error", msg: "Falta o código do cupom (aba Desconto)." }; renderPanelFoot(); return; }
  if (apply) commitDraft(id, () => { apply(); delete S.drafts["_orig_" + id]; });
}
document.addEventListener("input", (e) => {
  const el = e.target;
  if (el.id === "ixq") { S.ui.indexQ = el.value; S.ui.indexPage = 0; const pos = el.selectionStart; renderAll(); const n = $("#ixq"); if (n) { n.focus(); n.setSelectionRange(pos, pos); } return; }
  if (el.dataset.k) { const k = el.dataset.k; S.cfg[k] = parseVal(el, el.value) ?? (el.dataset.type === "money" ? null : ""); if (S.cfg[k] === "") S.cfg[k] = null; setDirty(k); $$(`[data-count="${k}"]`).forEach((x) => (x.textContent = `${el.value.length}/${el.maxLength}`)); renderPreview(); return; }
  if (el.dataset.d) { const path = el.dataset.d; setPath(path, el.type === "color" ? el.value.toUpperCase() : parseVal(el, el.value)); const host = path.split(".")[0]; S.st["draft:" + host] && S.st["draft:" + host].s !== "saving" && delete S.st["draft:" + host];
    if (el.type === "color" || path.startsWith("banner.") || path.startsWith("story.") || path.startsWith("slug.") || path.startsWith("coupon.code")) renderPanel(); else { $$(`[data-dcount="${CSS.escape(path)}"]`).forEach((x) => (x.textContent = `${el.value.length}/${el.maxLength}`)); }
    if (path.startsWith("teaser.")) renderPanel();
    renderPanelFoot(); paintDraftFlag(); renderPreview(); return; }
  if (el.dataset.range) { const k = el.dataset.range; let v = +el.value; if (k === "prepMinutesMin") v = Math.min(v, S.cfg.prepMinutesMax); else v = Math.max(v, S.cfg.prepMinutesMin); el.value = v; S.cfg[k] = v; setDirty("prepMinutesMin");
    const f = $("[data-dualfill]"); if (f) { f.style.left = S.cfg.prepMinutesMin / 120 * 100 + "%"; f.style.right = 100 - S.cfg.prepMinutesMax / 120 * 100 + "%"; } const bv = $("[data-prepval]"); if (bv) bv.innerHTML = `${S.cfg.prepMinutesMin}–${S.cfg.prepMinutesMax}<small>min</small>`; renderPreview(); return; }
  if (el.dataset.ui) { S.ui[el.dataset.ui] = el.value; if (el.dataset.ui === "pauseReason" && S.w.hours.pause) S.w.hours.pause.reason = el.value; }
});
document.addEventListener("change", (e) => {
  const el = e.target;
  if (el.dataset.k) { commit(el.dataset.k); if (["notice", "tagline", "branchLabel", "networkName", "contactPhone", "description"].includes(el.dataset.k)) setTimeout(() => !$(".panel") && renderAll(), 800); }
  if (el.dataset.range) commitPair();
});
function commitPair() { // min & max travel together (one PUT)
  const k = "prepMinutesMin"; if (S.saved.prepMinutesMin === S.cfg.prepMinutesMin && S.saved.prepMinutesMax === S.cfg.prepMinutesMax) { delete S.st[k]; paintSt(k); return; }
  S.st[k] = { s: "saving" }; paintSt(k); setTimeout(() => { S.saved.prepMinutesMin = S.cfg.prepMinutesMin; S.saved.prepMinutesMax = S.cfg.prepMinutesMax; S.st[k] = { s: "saved", t: Date.now(), at: hhmm(S.now) }; paintSt(k); renderPreview(); }, 500);
}
document.addEventListener("keydown", (e) => {
  const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || "");
  if (e.key === "/" && !typing && !isMobile()) { e.preventDefault(); if (!S.ui.index) { S.ui.panel = null; S.ui.index = true; S.ui.indexQ = ""; S.ui.indexArea = S.ui.area; renderAll(); } setTimeout(() => $("#ixq")?.focus(), 10); return; }
  if (e.key === "Escape") { if (S.ui.pop) { S.ui.pop = null; renderAll(); return; } if (S.ui.confirm) { S.ui.confirm = null; renderAll(); return; } if (S.ui.mobilePv) { S.ui.mobilePv = false; document.body.classList.remove("sheet-open"); renderAll(); return; } if (S.ui.index) { S.ui.index = false; renderAll(); return; } if (S.ui.dayEdit != null) { S.ui.dayEdit = null; renderPanel(); return; } if (S.ui.panel) { closePanel(); return; } }
  if ((e.key === "ArrowRight" || e.key === "ArrowLeft" || e.key === "ArrowDown" || e.key === "ArrowUp") && e.target.getAttribute("role") === "tab") { const group = e.target.closest('[role="tablist"]'); const tabs = $$('[role="tab"]', group), i = tabs.indexOf(e.target), fwd = e.key === "ArrowRight" || e.key === "ArrowDown", n = tabs[(i + (fwd ? 1 : -1) + tabs.length) % tabs.length]; e.preventDefault(); n.click(); }
  if (e.key === "Tab" && S.ui.panel) { const p = $(".panel"); if (!p) return; const f = $$("button:not([disabled]),input:not([disabled]),textarea,select,[tabindex='0']", p).filter((x) => x.offsetParent !== null); if (!f.length) return; if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f.at(-1).focus(); } else if (!e.shiftKey && document.activeElement === f.at(-1)) { e.preventDefault(); f[0].focus(); } }
});
/* focal point (banners only — the API has focalX/Y on StorefrontBanner; the cover uses the existing 16:9 crop) */
document.addEventListener("pointerdown", (e) => {
  const f = e.target.closest("[data-focal]"); if (!f) return; e.preventDefault(); const area = f.parentElement, kind = S.ui.panel === "banners" ? "banner" : "story";
  const move = (ev) => { const r = area.getBoundingClientRect(); const x = Math.min(1, Math.max(0, (ev.clientX - r.left) / r.width)), y = Math.min(1, Math.max(0, (ev.clientY - r.top) / r.height)); S.drafts[kind].focalX = +x.toFixed(2); S.drafts[kind].focalY = +y.toFixed(2); f.style.left = x * 100 + "%"; f.style.top = y * 100 + "%"; renderPreview(); renderPanelFoot(); };
  const up = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); renderPanel(); };
  window.addEventListener("pointermove", move); window.addEventListener("pointerup", up);
});
let lastMob = isMobile();
window.addEventListener("resize", () => { if (isMobile() !== lastMob) { lastMob = isMobile(); renderAll(); } else fitPhone(); });

/* ═══════════════ hash → state (used by the screenshot bench) ═══════════════ */
function fromHash() {
  const h = new URLSearchParams(location.hash.slice(1));
  Object.assign(S.ui, { area: "inicio", panel: null, tab: null, sub: null, confirm: null, pop: null, discard: false, mobilePv: false, lgpd: null, clubGroup: "msg", welcomeStep: "popup", couponFilter: "all", couponPage: 0, tablePage: 0, reviewPage: 0, notes: false, index: false, indexQ: "", indexArea: "inicio", indexPage: 0, dayEdit: null, hl: null, pv: { screen: null, profile: "guest", theme: null, sim: null, accent: null } });
  document.body.classList.remove("sheet-open");
  if (h.get("theme")) document.documentElement.dataset.theme = h.get("theme");
  applyDemo(h.get("demo") || "ready");
  if (h.get("notes")) S.ui.notes = true;
  if (h.get("area")) S.ui.area = h.get("area");
  if (h.get("profile")) S.ui.pv.profile = h.get("profile");
  if (h.get("pvtheme")) S.ui.pv.theme = h.get("pvtheme");
  if (h.get("sim")) S.ui.pv.sim = h.get("sim");
  if (h.get("accent")) S.ui.pv.accent = "#" + h.get("accent");
  if (h.get("wstep")) S.ui.welcomeStep = h.get("wstep");
  if (h.get("grp")) S.ui.clubGroup = h.get("grp");
  if (h.get("mpv")) S.ui.mobilePv = true;
  if (h.get("lgpd")) S.ui.lgpd = true;
  renderAll();
  if (h.get("panel")) { openPanel(h.get("panel"), h.get("tab") || undefined);
    const sub = h.get("sub"); if (sub) { const kind = h.get("panel") === "banners" ? "banner" : h.get("panel") === "stories" ? "story" : "coupon"; $(`[data-act="edit-${kind}"][data-v="${sub}"]`)?.click() || $(`[data-act="new-${kind}"]`)?.click(); if (h.get("subtab")) { S.ui.tab = h.get("subtab"); renderAll(); } } }
  if (h.get("wstep")) { S.ui.welcomeStep = h.get("wstep"); renderAll(); }
  if (h.get("day")) { S.ui.dayEdit = +h.get("day"); renderAll(); }
  if (h.get("rw")) { const rw = h.get("rw"); (rw === "new" ? $('[data-act="new-reward"]') : $(`[data-act="edit-reward"][data-v="${rw}"]`))?.click(); }
  if (h.get("scr")) { S.ui.pv.screen = h.get("scr"); renderAll(); }
  if (h.get("confirm")) { S.ui.confirm = h.get("confirm"); renderAll(); }
  if (h.get("pop")) { S.ui.pop = h.get("pop"); renderAll(); }
  if (h.get("index")) { S.ui.index = true; S.ui.indexArea = h.get("ixarea") || "inicio"; S.ui.indexQ = h.get("q") || ""; renderAll(); }
  if (h.get("edit")) { for (const pair of h.get("edit").split("|")) { const i = pair.indexOf(":"), path = pair.slice(0, i), val = pair.slice(i + 1); if (path.includes(".")) setPath(path, val); else { S.cfg[path] = val; } } renderAll(); }
  if (h.get("st")) { for (const pair of h.get("st").split(",")) { const [k, s] = pair.split(":"); S.st[k] = s === "error" ? { s, msg: k === "contactPhone" ? "Com menos de 8 dígitos o telefone não aparece na loja. Confira o número." : "Não foi salvo: a conexão caiu antes da confirmação. Nada foi alterado na loja." } : s === "saved" ? { s, t: Date.now() - 9e6, at: "19:41", aged: true } : { s }; } renderAll(); }
  if (h.get("hotdemo")) { setTimeout(() => { const t = $(`#phone-screen [data-hot="${h.get("hotdemo")}"]`); if (t) { const r = t.getBoundingClientRect(); t.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, clientX: r.left + 10, clientY: r.top + 10 })); } }, 60); }
}
window.addEventListener("hashchange", fromHash);
fromHash();
