/* ═══════════════ AREAS + BOARD CARDS (≤ 6 per area; each card = current value + real picture; click → ONE focused panel) ═══════════════ */
const AREAS = [
  { id: "inicio", label: "Início", q: "Sua loja está vendendo agora?", icon: "home", c: "var(--ros-brand-action)" },
  { id: "aparencia", label: "Aparência", q: "Como a sua loja aparece para o cliente?", icon: "palette", c: "var(--ros-cat-4)" },
  { id: "vitrine", label: "Cardápio na loja", q: "O que aparece em destaque no cardápio?", icon: "sparkles", c: "var(--ros-cat-1)" },
  { id: "pedidos", label: "Pedidos e entrega", q: "Como e quando você atende?", icon: "bike", c: "var(--ros-cat-2)" },
  { id: "pagamentos", label: "Pagamentos", q: "Como o cliente paga — e o que ele vê agora?", icon: "wallet", c: "var(--ros-cat-5)" },
  { id: "clientes", label: "Clientes e promoções", q: "Como trazer cliente novo e fazer ele voltar?", icon: "ticket", c: "var(--ros-cat-6)" },
  { id: "avancado", label: "Avançado", q: "Coisas que você raramente muda.", icon: "sliders", c: "var(--ros-text-soft)" },
];
const AREA = Object.fromEntries(AREAS.map((a) => [a.id, a]));

/* what each area's counter in the nav says — computed from live signals, never a fixed sentence; optional areas never show x/y */
function areaIssues(id) {
  const c = S.cfg, w = S.w, out = [];
  if (id === "aparencia") { if (!c.logoUrl) out.push("warn"); if (!c.coverUrl) out.push("warn"); }
  if (id === "pedidos") { if (!w.hours.windows.some((d) => d.r.length)) out.push("warn"); if (!(c.acceptsPickup || c.acceptsDelivery || c.acceptsTable)) out.push("bad"); if (c.acceptsTable && w.tables.some((t) => !t.qr)) out.push("info"); }
  if (id === "pagamentos") { if (!PAYS.some(([k]) => payStatus(k).k === "ok") && c.enabled) out.push("bad"); PAYS.forEach(([k]) => payStatus(k).k === "wait" && out.push("warn")); }
  if (id === "clientes") { if (!w.caps.coupon && w.coupons.some((x) => x.active)) out.push("bad"); if (c.requireCustomerAccountBeforePayment && !w.caps.customerLogin) out.push("bad"); }
  if (id === "avancado") { if (!c.slug) out.push("warn"); }
  return out.filter((k) => k !== "info");
}
function navState(id) {
  if (id === "inicio") { const done = checklist().filter((x) => x[1]).length; return done === 8 ? `<span class="okmark" title="Pronta para vender: 8 de 8">${ic("check")}</span>` : `<span class="count count--warn" title="Itens que faltam para ir ao ar">${done}/8</span>`; }
  const iss = areaIssues(id); if (!iss.length) return "";
  const bad = iss.includes("bad"); return `<span class="count ${bad ? "count--bad" : "count--warn"}" title="${iss.length} ${iss.length > 1 ? "itens pedem" : "item pede"} atenção">${iss.length}</span>`;
}

function cardShell(id, o) {
  return `<article class="card ${o.span ? "card--span" + o.span : ""} ${o.cls || ""} ${S.ui.panel === id ? "is-open" : ""}" style="--c:${o.c}" data-card="${id}">
    <div class="card__head"><span class="card__ic">${ic(o.icon)}</span><h3 class="card__title"><button class="card__open" data-act="open" data-id="${id}" aria-haspopup="dialog">${o.title}</button></h3>${o.span ? o.status || "" : ""}</div>
    <div class="card__vis">${o.vis || ""}</div>
    ${o.val ? `<div class="card__val">${o.val}</div>` : ""}${o.sub ? `<div class="card__sub">${o.sub}</div>` : ""}
    ${o.foot === false ? "" : `<div class="card__foot">${o.span ? "" : o.status || ""}${o.foot || ""}${o.go === null ? "" : `<span class="card__go">${o.go || "Editar"}${ic("right")}</span>`}</div>`}</article>`;
}
const okPill = (t) => `<span class="pill pill--ok">${ic("check")}${t}</span>`;
const warnPill = (t) => `<span class="pill pill--warn">${t}</span>`;
const offPill = (t) => `<span class="pill pill--off">${t}</span>`;
const badPill = (t) => `<span class="pill pill--bad">${t}</span>`;
const infoPill = (t) => `<span class="pill pill--info">${t}</span>`;
function payPill(k) { const s = payStatus(k); return s.k === "ok" ? okPill(s.t) : s.k === "wait" ? warnPill(s.t) : s.k === "off" ? offPill(s.t) : infoPill(s.t); }
const PAY_SHORT = { pix: "Pix online", card: "Cartão online", cash: "Dinheiro", cardDel: "Maquininha", pixDel: "Pix na porta", voucher: "Vale-refeição" };
function defenseOn() { const c = S.cfg; return c.hourlyCap === 10 && !c.autoAccept && c.maxChangeCents === 0 && c.changeHourlyCapCents === 0; }

/* ─────────── Início: daily cockpit (store on the air) or the 8-step journey (first time / off the air) ─────────── */
function heroState() {
  const c = S.cfg, w = S.w, o = storeOpen(), [olab] = openLabel(o);
  const blocking = c.enabled && c.slug && c.requireCustomerAccountBeforePayment && !w.caps.customerLogin;
  const hc = blocking ? "var(--ros-danger)" : { open: "var(--ros-success)", closed: "var(--ros-info)", paused: "var(--ros-warning)", cashier: "var(--ros-warning)", off: "var(--ros-danger)", noslug: "var(--ros-brand-action)" }[o.k];
  const head = blocking ? ["No ar · novos pedidos bloqueados", "Ninguém consegue finalizar agora"] : {
    open: ["No ar · " + olab, "Sua loja está vendendo agora"], closed: ["No ar · " + olab, "No ar, mas fechada agora"], paused: ["No ar · " + olab, "Pedidos pausados até " + (o.until ? hhmm(o.until) : "")],
    cashier: ["No ar · sem horário", "Abre e fecha junto com o caixa"], off: ["Fora do ar", "Ninguém consegue pedir pelo link"], noslug: ["Vamos começar", "Coloque sua loja no ar em 8 passos"],
  }[o.k];
  return { o, olab, blocking, hc, head };
}
function homeAlerts() {
  const c = S.cfg, w = S.w, alerts = [];
  const wc = w.coupons.find((x) => x.isWelcome && x.active);
  if (!w.caps.coupon && w.coupons.some((x) => x.active)) alerts.push(["bad", "Cupons desligados na plataforma: nenhum cliente vê cupom" + (wc ? ", nem o presente de boas-vindas " + wc.code + "." : "."), "clientes", "boasvindas", "Ver o presente"]);
  if (S.ui.demo === "nostorage") alerts.push(["warn", "O envio de imagens não está ligado nesta conta. As fotos atuais continuam na loja.", "aparencia", "marca", "Ver fotos"]);
  if (c.requireCustomerAccountBeforePayment && !w.caps.customerLogin) alerts.push(["bad", "Conta exigida, mas indisponível: novos pedidos estão bloqueados.", "clientes", "contacliente", "Resolver"]);
  if (w.published === "fail") alerts.push(["info", "A loja publicada não respondeu à conferência: o estado abaixo não foi conferido.", null, null, "Tentar de novo"]);
  return alerts;
}
function alertsHtml(alerts) { return alerts.length ? `<div class="alerts">${alerts.map(([k, t, a, pnl, btn]) => `<div class="alert ${k === "bad" ? "alert--bad" : k === "info" ? "alert--info" : ""}">${ic(k === "info" ? "info" : "alert")}<span>${t}</span>${a ? `<button class="linkbtn" data-act="goto" data-area="${a}" data-id="${pnl}">${btn}</button>` : `<button class="linkbtn" data-act="recheck">${btn}</button>`}</div>`).join("")}</div>` : ""; }

function homeBoard() {
  if (journeyMode() && S.ui.confirm !== "enabled") return journeyBoard();
  const c = S.cfg, w = S.w, { o, blocking, hc, head } = heroState();
  const url = STORE_ORIGIN + c.slug;
  const modes = [["Retirada", c.acceptsPickup, "package"], ["Entrega", c.acceptsDelivery, "truck"], ["Na mesa", c.acceptsTable && w.caps.table, "utensils"]];
  const sub = w.published === "fail" ? "" : `${modes.filter((m) => m[1]).map((m) => m[0]).join(", ").replace(/, ([^,]*)$/, " e $1") || "Nenhuma forma de receber"} · conferido na loja às 19:41`;
  const alerts = homeAlerts(), confirmOn = S.ui.confirm === "enabled";
  const list = checklist(), done = list.filter((x) => x[1]).length, pending = list.filter((x) => !x[1]);
  const p = w.hours.pause && w.hours.pause.until > S.now ? w.hours.pause : null;
  const mins = p ? Math.max(0, Math.round((p.until - S.now) / 60000)) : 0;
  const f = w.funnel, conv = f.visits ? (f.orders / f.visits * 100) : 0;
  return `<div class="home">
    <section class="hero" style="--hero-c:${hc}" aria-label="Situação da loja">
      <div class="hero__main">
        <div class="hero__status"><span class="dot ${o.k === "open" && !blocking ? "dot--live" : ""}"></span><span>${head[0]}</span>
          <span class="hero__onair">${fSwitch("enabled", "Loja no ar", { mini: true })}</span></div>
        ${confirmOn ? confirmBox("enabled", CONFIRMS.enabled, "confirm--hero") : `<h3>${head[1]}</h3>${sub && !alerts.length ? `<p class="hero__sub">${sub}</p>` : ""}
        ${alerts.length ? alertsHtml(alerts) : `<div class="hero__modes">${modes.map(([t, on, i]) => on ? `<span class="pill pill--ok">${ic(i)}${t}</span>` : `<span class="pill pill--off">${ic(i)}${t} desligada</span>`).join("")}</div>`}
        <div class="hero__acts"><button class="btn btn--sm" data-act="copy">${ic("copy")}<span data-copylabel>Copiar link</span></button><button class="btn btn--sm" data-act="openstore">${ic("ext")}Abrir loja</button><button class="btn btn--sm btn--ghost" data-act="open" data-id="situacao">${ic("download")}Baixar QR</button></div>`}
      </div>
      <div class="hero__aside"><div class="qrbox" title="QR do link da loja">${qrSvg("https://" + url)}</div><small class="mono">/pedir/<b>${esc(c.slug)}</b></small></div>
    </section>

    <section class="tile tile--pause" style="--c:var(--ros-warning)" aria-label="Pausar pedidos">
      <div class="tile__h"><span class="card__ic">${ic("pause")}</span><h4>Pausar pedidos</h4>${stChip("pause")}</div>
      ${p ? `<div class="paused" role="status"><div class="paused__line"><span class="paused__big">Volta às ${hhmm(p.until)}</span><span class="paused__left">faltam ${mins} min · volta sozinha</span></div>
          <div class="reason"><label class="sr-only" for="pause-reason">Motivo, só a equipe vê</label><input id="pause-reason" placeholder="Anotar motivo (só a equipe vê)" maxlength="140" value="${esc(p.reason || "")}" data-ui="pauseReason"></div>
          <div class="paused__row"><button class="btn btn--primary btn--sm" data-act="unpause">Reabrir agora</button><button class="btn btn--sm" data-act="pause" data-min="${mins + 15}">+15 min</button></div></div>`
        : `<p class="tile__p">A loja continua no ar e volta sozinha. O cliente não vê o motivo.</p>
          <div class="pausegrid">${[[15, "min"], [30, "min"], [60, "1 hora"], [120, "2 horas"]].map(([m, t]) => `<button class="pausebtn" data-act="pause" data-min="${m}">${m >= 60 ? m / 60 + "h" : m}<small>${t}</small></button>`).join("")}</div>`}
    </section>

    <section class="tile" style="--c:var(--ros-success)" aria-label="Pronta para vender">
      <div class="tile__h"><span class="card__ic">${ic("badge")}</span><h4>Pronta para vender</h4><button class="btn btn--sm btn--ghost btn--icon" data-act="open" data-id="pronta" aria-label="Ver os 8 itens essenciais">${ic("right")}</button></div>
      <div class="ready">${ringHtml(done, 8, "", done === 8 ? "var(--ros-success)" : "var(--ros-warning)")}
        <div class="ready__t">${done === 8 ? `<b>Tudo o que a loja precisa está feito.</b><span class="ready__list">${list.map((x) => x[3]).join(" · ")}</span>`
          : `<b>Falta${pending.length > 1 ? "m" : ""} ${pending.length} para ir ao ar</b>${pending.slice(0, 2).map(([t, , go]) => `<button class="todo" data-act="goto" data-area="${go[0]}" data-id="${go[1]}" data-tab="${go[2] || ""}"><span class="ck"></span><span>${t}</span>${ic("right")}</button>`).join("")}`}</div></div>
    </section>

    <section class="tile" style="--c:var(--ros-cat-5)" aria-label="Vendas do link">
      <div class="tile__h"><span class="card__ic">${ic("trend")}</span><h4>Vendas do link</h4><span class="pill">últimas ${f.hours} h</span></div>
      <div class="kpis"><div><b>${f.visits}</b><small>abriram</small></div><div><b>${f.orders}</b><small>pediram</small></div><div><b>${f.visits ? conv.toFixed(1).replace(".", ",") + "%" : "—"}</b><small>conversão</small></div></div>
      <div class="funnel" aria-hidden="true"><div class="fbar"><span>Abriram</span><span class="fbar__track"><span class="fbar__fill" style="width:100%"></span></span></div>
        <div class="fbar"><span>Pediram</span><span class="fbar__track"><span class="fbar__fill" style="width:${Math.max(3, conv)}%"></span></span></div></div>
    </section>

    <section class="tile" style="--c:var(--ros-cat-5)" aria-label="Pagamentos que o cliente vê">
      <div class="tile__h"><span class="card__ic">${ic("wallet")}</span><h4>Como o cliente paga</h4><button class="btn btn--sm btn--ghost btn--icon" data-act="goto" data-area="pagamentos" aria-label="Abrir Pagamentos">${ic("right")}</button></div>
      <p class="tile__p tile__p--pay">Lido da loja publicada: o que o cliente vê agora.</p>
      <div class="paychips">${PAYS.map(([k, t, i]) => { const s = payStatus(k); return `<span class="paychip ${s.k === "off" ? "paychip--off" : s.k === "ok" ? "" : "paychip--wait"}" title="${esc(s.t + (s.why ? " — " + s.why : ""))}">${ic(s.k === "ok" ? "check" : s.k === "off" ? "x" : "hourglass")}<span>${PAY_SHORT[k]}</span><span class="sr-only"> · ${s.t}</span></span>`; }).join("")}</div>
    </section>

    <div class="rowtile rowtile--strip" style="--c:var(--ros-cat-1)"><span class="card__ic">${ic("megaphone")}</span>
      <label class="rowtile__lbl" for="home-notice"><b>Aviso do dia</b>${stChip("notice")}</label>
      <input id="home-notice" class="notice-input" data-k="notice" maxlength="200" value="${esc(c.notice || "")}" placeholder="Ex.: Hoje tem moqueca! Entrega grátis no centro.">
      <span class="rowtile__sep"></span>
      ${defenseOn() ? `<span class="pill pill--warn">${ic("shield")}Modo defensivo</span><button class="btn btn--sm" data-act="defense-off">Voltar aos freios</button>`
        : `<button class="btn btn--sm btn--defense" data-act="open" data-id="protecao" title="Freios curtos na hora: 10 pedidos por hora, aceite manual e sem troco. A loja continua no ar.">${ic("shield")}<span class="dlong">Pedidos falsos? </span>Modo defensivo</button>`}
    </div>
  </div>`;
}

/* first time (or off the air): the 8 essentials as a guided journey — shown ONLY while the store is not on the air */
function journeyBoard() {
  const c = S.cfg, list = checklist(), done = list.filter((x) => x[1]).length, next = list.find((x) => !x[1]);
  const off = c.slug && !c.enabled;
  return `<div class="journey-home">
    <section class="jhero">
      <div class="jhero__t"><span class="pill pill--brand">${ic(off ? "eye" : "sparkles")}${off ? "Loja fora do ar" : "Primeira vez"}</span>
        <h3>${off ? "Sua loja está fora do ar" : "Sua loja online em 8 passos"}</h3>
        <p>${off ? "Ninguém consegue pedir pelo link. Confira os itens e ligue de novo com um toque." : "Um passo por vez. O celular ao lado já mostra a loja como rascunho — ninguém vê nada até você colocar no ar."}</p>
        <div class="jhero__meta"><span>${ic("clock")}cerca de 15 minutos</span><span>${ic("list")}${done} de 8 prontos</span></div></div>
      <div class="jhero__cta">${ringHtml(done, 8, "ring--lg", "var(--ros-brand-action)")}
        ${next ? `<button class="btn btn--primary" data-act="journey-go" data-v="${list.indexOf(next)}">${done ? "Continuar" : "Começar agora"}${ic("arrowR")}</button><small>Próximo: ${esc(next[0].toLowerCase())}</small>`
          : `<button class="btn btn--primary" data-act="open" data-id="situacao">${ic("rocket")}Colocar no ar</button>`}</div>
    </section>
    <ol class="jsteps">${list.map(([t, ok, go, , val, time], i) => `<li><button class="jrow ${ok ? "is-done" : ""} ${next && next[0] === t ? "is-next" : ""}" data-act="journey-go" data-v="${i}">
        <span class="jrow__n">${ok ? ic("check") : i + 1}</span><span class="jrow__t"><b>${t}</b><small>${esc(val)}</small></span><span class="jrow__time">${ok ? "feito" : time}</span>${ic("right")}</button></li>`).join("")}</ol>
    <div class="jfoot">${ic("info")}<span>Já sabe o que quer mudar? Use <b>Todas as configurações</b> no menu ao lado (tecla <kbd>/</kbd>).</span></div>
  </div>`;
}

/* ─────────── area boards ─────────── */
function miniPhone(kind, size) {
  const acc = S.cfg.accentColor, W = size === "lg" ? 96 : size === "md" ? 74 : 58, H = Math.round(W * 1.56);
  const cover = S.cfg.coverUrl ? `url('${S.cfg.coverUrl}') center/cover` : acc;
  const lines = (n, top = 6) => `<div style="padding:${top}px 7px 0">${Array.from({ length: n }, (_, i) => `<div style="height:6px;border-radius:3px;background:var(--ros-border-strong);margin-bottom:5px;width:${[92, 70, 84, 60][i % 4]}%"></div>`).join("")}</div>`;
  const top = kind === "CAPA" ? `<div style="height:44%;background:${cover};position:relative"><span style="position:absolute;left:7px;bottom:7px;width:${W / 5}px;height:${W / 5}px;border-radius:50%;background:#fff ${S.cfg.logoUrl ? `url('${S.cfg.logoUrl}') center/cover` : ""}"></span></div>${lines(2)}`
    : kind === "PROMO" ? `<div style="padding:7px 7px 0"><div style="height:7px;width:55%;border-radius:4px;background:var(--ros-border-strong)"></div><div style="margin-top:6px;height:${H * .36}px;border-radius:8px;background:var(--art-sea)"></div></div>${lines(2)}`
      : kind === "PAGE" ? `<div style="height:50%;background:url('${P.traira.img}') center/cover"></div>${lines(2)}` : kind === "DRAWER" ? `<div style="height:34%;background:${cover};opacity:.45"></div><div style="position:absolute;left:0;right:0;bottom:0;height:62%;border-radius:10px 10px 0 0;background:var(--ros-surface);box-shadow:0 -4px 10px rgba(0,0,0,.15);overflow:hidden"><div style="height:44%;background:url('${P.traira.img}') center/cover"></div>${lines(2)}</div>`
        : kind === "SINGLE" ? lines(5, 9) : `<div style="padding:8px 7px 0;display:flex;gap:3px">${[1, 2, 3].map((i) => `<div style="flex:1;height:5px;border-radius:3px;background:${i === 1 ? acc : "var(--ros-border-strong)"}"></div>`).join("")}</div>${lines(3)}`;
  return `<span class="mini" style="position:relative;display:block;width:${W}px;height:${H}px;border-radius:${W / 7}px;flex:none">${top}</span>`;
}
const bannerThumb = (b, cls = "") => `<span class="bthumb ${cls}" style="background:${b.imageUrl ? `url('${b.imageUrl}') ${(b.focalX ?? .5) * 100}% ${(b.focalY ?? .5) * 100}%/cover` : artBg(b.art)}"><b>${esc(b.title)}</b><span class="dot ${!b.active ? "dot--warn" : b.startsAt > NOW_ISO ? "dot--info" : "dot--ok"}"></span>${b.imageUrl ? "" : `<i>${b.emoji}</i>`}</span>`;
const storyDot = (s, size) => `<span class="sdot" style="--s:${size}px"><span style="background:${s.imageUrl ? `url('${s.imageUrl}') center/cover` : artBg(s.art)}">${s.imageUrl ? "" : s.emoji}</span></span>`;

const AREA_CARDS = {
  aparencia: () => {
    const c = S.cfg, ac = AREA.aparencia.c, o = storeOpen();
    const marcaVis = `<div class="marca-vis" style="background:${c.coverUrl ? `url('${c.coverUrl}') center/cover` : c.accentColor}">
        <div class="marca-vis__t"><span class="marca-vis__logo" style="${c.logoUrl ? `background-image:url('${c.logoUrl}')` : `color:${c.accentColor}`}">${c.logoUrl ? "" : initials(c.branchName)}</span>
          <span style="min-width:0"><small>${esc(c.tagline || "Sem frase da marca")}</small><b>${esc(c.branchName)}</b></span></div>
        ${!c.coverUrl ? `<span class="pill pill--warn marca-vis__flag">Sem capa</span>` : ""}${!c.logoUrl ? `<span class="pill pill--warn marca-vis__flag marca-vis__flag--l">Sem logo</span>` : ""}</div>`;
    const phoneOk = c.contactPhone && c.contactPhone.replace(/\D/g, "").length >= 8;
    const sobreVis = `<div class="minisheet"><i class="minisheet__grab"></i><b>${esc(c.branchName)}</b><p>${esc(c.description || "Sem descrição — o ⓘ da loja fica vazio.")}</p>
      <span class="minisheet__row">${ic("pin")}${esc(c.address)}</span>
      ${phoneOk ? `<span class="minisheet__btn ${c.contactWhatsApp ? "is-wa" : ""}">${ic(c.contactWhatsApp ? "chat" : "phone")}${c.contactWhatsApp ? "WhatsApp" : "Ligar"}</span>` : `<span class="minisheet__btn is-off">${ic("phone")}Sem telefone</span>`}</div>`;
    const avisoVis = `<div class="ministore"><span class="ministore__seg"><i class="on">Retirada</i><i>Entrega</i></span>${c.notice && o.k !== "closed" && o.k !== "paused" ? `<div class="noticevis">${ic("info")}<span>${esc(c.notice)}</span></div>` : c.notice ? `<div class="noticevis noticevis--closed">${ic("clock")}<span>Agora entra o aviso de loja fechada.</span></div>` : `<div class="noticevis noticevis--empty">${ic("megaphone")}<span>Nenhum aviso hoje.</span></div>`}</div>`;
    return [
      cardShell("marca", { span: 2, c: ac, icon: "image", title: "Marca", status: c.logoUrl && c.coverUrl ? okPill("Logo e capa") : warnPill("Faltam fotos"), vis: marcaVis, val: `${esc(c.networkName || "Sem nome da rede")} <span class="muted">· filial ${esc(c.branchLabel || "—")}</span>`, sub: "Logo, capa, nomes e a frase que aparece em cima do nome." }),
      cardShell("sobre", { c: ac, icon: "info", title: "Sobre e contato", vis: sobreVis, val: "", sub: "", status: phoneOk ? "" : warnPill("Sem telefone") }),
      cardShell("cor", { c: ac, icon: "palette", title: "Cor e tema", vis: `<div class="corvis"><span class="corvis__sw" style="background:${c.accentColor}"><span class="mono">${c.accentColor.toUpperCase()}</span></span><div class="corvis__th">${[["light", "Claro"], ["dark", "Escuro"], ["auto", "Auto"]].map(([k, t]) => `<span class="${c.theme === k ? "is-on" : ""}"><i class="thsw thsw--${k}"></i>${t}</span>`).join("")}</div></div>`, val: "", sub: "A cor vem da Personalização da filial." }),
      cardShell("entrada", { c: ac, icon: "layout", title: "Entrada da loja", vis: `<div class="entvis">${["CAPA", "PROMO"].map((k) => `<span class="${c.homeVariant === k ? "is-on" : ""}">${miniPhone(k, "md")}<small>${k === "CAPA" ? "Capa" : "Promoções"}</small></span>`).join("")}</div>`, val: "", sub: "" }),
      cardShell("aviso", { c: ac, icon: "megaphone", title: "Aviso do dia", status: c.notice ? okPill("Ligado") : offPill("Sem aviso"), vis: avisoVis, val: "", sub: "" }),
    ].join("");
  },
  vitrine: () => {
    const c = S.cfg, w = S.w, ac = AREA.vitrine.c;
    const live = w.banners.filter((b) => b.active && !(b.startsAt && b.startsAt > NOW_ISO)), sched = w.banners.filter((b) => b.startsAt && b.startsAt > NOW_ISO), paused = w.banners.filter((b) => !b.active);
    const bvis = w.banners.length ? `<div class="bgrid">${w.banners.slice(0, 4).map((b) => bannerThumb(b)).join("")}${w.banners.length > 4 ? `<span class="bgrid__more">+${w.banners.length - 4}</span>` : ""}</div>`
      : `<div class="empty" style="--c:${ac}"><span class="empty__art">${ic("image")}</span><b>Nenhum banner ainda</b><span>Crie o primeiro — ele gira sozinho no cardápio.</span></div>`;
    const feat = CATEGORIES.find((x) => x.id === c.featuredCategoryId);
    return [
      cardShell("banners", { span: 2, c: ac, icon: "image", title: "Banners", status: `<span class="pill">${w.banners.length} de 6</span>`, vis: bvis, val: `${live.length} no carrossel${sched.length ? ` · ${sched.length} agendado` : ""}${paused.length ? ` · ${paused.length} pausado` : ""}`, sub: "Giram sozinhos. O toque leva ao produto, à categoria ou ao cupom.", go: w.banners.length ? "Editar" : "Criar banner" }),
      cardShell("stories", { c: ac, icon: "sparkles", title: "Stories", status: `<span class="pill">${w.stories.length} de 8</span>`, vis: w.stories.length ? `<div class="sgrid">${w.stories.slice(0, 6).map((s) => `<span>${storyDot(s, 52)}<small>${esc(s.label)}</small></span>`).join("")}</div>${w.stories.length > 6 ? `<small class="muted">+${w.stories.length - 6} na fileira</small>` : ""}` : `<div class="empty"><span class="empty__art">${ic("sparkles")}</span><b>Nenhum story</b></div>`, val: "", sub: "" }),
      cardShell("destaques", { c: ac, icon: "star", title: "Destaques", vis: `<div class="featvis" style="background-image:url('${feat?.img || ""}')"><span>${ic("star")}${esc(feat?.name || "Nenhuma categoria")}</span></div><div class="avatars">${c.upsellProductIds.slice(0, 4).map((id) => `<span style="background-image:url('${P[id]?.img}')"></span>`).join("")}${c.upsellProductIds.length > 4 ? `<em>+${c.upsellProductIds.length - 4}</em>` : ""}</div>`, val: `Peça também: ${c.upsellProductIds.length} produtos`, sub: `Selo “Novo” por ${c.newBadgeDays} dias.` }),
      cardShell("jeito", { c: ac, icon: "phoneapp", title: "Jeito de mostrar", vis: `<div class="jeitovis"><span>${miniPhone(c.productVariant, "md")}<small>Produto em ${c.productVariant === "PAGE" ? "página" : "painel"}</small></span><span>${miniPhone(stepsOnCfg() ? "STEPS" : "SINGLE", "md")}<small>Finalização ${stepsOnCfg() ? "por etapas" : "em 1 página"}</small></span></div><div class="jeitovis__chips">${c.showRating ? `<span class="pill pill--ok">${ic("star")}Nota na capa</span>` : `<span class="pill pill--off">Sem nota</span>`}${c.showBranchSwitcher ? `<span class="pill pill--ok">Troca de filial</span>` : `<span class="pill pill--off">Sem troca</span>`}</div>`, val: "", sub: "" }),
      cardShell("meio", { c: ac, icon: "pizza", title: "Meio a meio", vis: `<div class="meiovis"><span style="background:url('${P.tilapia.img}') left/50% 100% no-repeat, url('${P.salmao.img}') right/50% 100% no-repeat"></span><small>Tilápia + Salmão<br>na “Monte sua travessa”</small></div>`, val: "8 produtos montáveis", sub: "As metades e as fotos vêm do Cardápio.", go: "Abrir guia" }),
    ].join("");
  },
  pedidos: () => {
    const c = S.cfg, w = S.w, ac = AREA.pedidos.c, o = storeOpen(), [, otone] = openLabel(o);
    const wk = w.hours.windows, today = S.now.getDay();
    const weekVis = wk.some((d) => d.r.length) ? `<div class="weekbar">${[1, 2, 3, 4, 5, 6, 0].map((d) => { const r = wk.find((x) => x.d === d)?.r || []; return `<div class="${d === today ? "is-today" : ""}"><i>${r.map(([a, b]) => { const s = toMin(a), e0 = toMin(b), e = e0 <= s ? 1440 : e0; return `<em style="--t:${s / 1440 * 100}%;--b:${100 - e / 1440 * 100}%"></em>`; }).join("")}${d === today ? `<u style="--n:${(S.now.getHours() * 60 + S.now.getMinutes()) / 1440 * 100}%"></u>` : ""}</i><span>${DAYS[d][0]}</span></div>`; }).join("")}</div>`
      : `<div class="empty" style="--c:${ac}"><span class="empty__art">${ic("clock")}</span><b>Sem horário</b><span>A loja abre e fecha junto com o caixa.</span></div>`;
    const qrN = w.tables.filter((t) => t.qr).length;
    return [
      cardShell("recebe", { span: 2, c: ac, icon: "package", title: "Como o cliente recebe", status: "", vis: recebeChoices(true) + `<div class="autorow" ${["acceptsPickup", "acceptsDelivery", "acceptsTable"].includes(S.ui.confirm) ? "hidden" : ""}>${fSwitch("autoAccept", "Aceitar pedidos sozinho", { icon: "zap", c: "var(--ros-cat-5)", yes: `Confirma na hora, até ${c.autoAcceptHourlyCap} por hora.`, no: "Você aceita cada pedido na tela de Pedidos." })}</div>`, foot: `<span class="card__note">Desligar pede confirmação aqui mesmo.</span>`, go: "Detalhes" }),
      cardShell("horarios", { c: ac, icon: "clock", title: "Horários", status: `<span class="pill pill--${otone}">${{ open: "Aberta agora", closed: "Fechada agora", paused: "Pausada", cashier: "Sem horário", off: "Fora do ar", noslug: "Sem endereço" }[o.k]}</span>`, vis: weekVis, val: weekSummary(), sub: `${w.hours.exceptions.length} datas especiais · pausa na mesma tela` }),
      cardShell("tempos", { c: ac, icon: "hourglass", title: "Tempos e valores", vis: `<div class="tempovis"><span class="tempovis__chip">${ic("clock")}${c.prepMinutesMin}–${c.prepMinutesMax} min</span><small>é o que a capa mostra</small></div><div class="kv"><span>Entrega</span><b>+${c.deliveryExtraMinutes} min</b><span>Pedido mínimo</span><b>${c.minOrderCents ? brl(c.minOrderCents) : "sem mínimo"}</b><span>Frete grátis</span><b>${c.freeDeliveryAboveCents != null ? "acima de " + brlShort(c.freeDeliveryAboveCents) : "desligado"}</b></div>`, val: "", sub: "" }),
      cardShell("mesas", { c: ac, icon: "qr", title: "Mesas e QR", status: c.acceptsTable ? okPill("Ligado") : offPill("Desligado"), vis: `<div class="mesavis"><span class="qrthumb qrthumb--lg">${qrSvg("https://" + STORE_ORIGIN + (c.slug || "") + "/m/4x7k")}</span><div class="tablegrid">${w.tables.map((t) => `<span class="${t.qr ? "is-qr" : ""}" title="Mesa ${t.n}${t.qr ? " · com QR" : " · sem QR"}">${t.n}</span>`).join("")}</div></div>`, val: `${qrN} mesas com QR · ${w.tables.length - qrN} sem QR`, sub: "Um QR por mesa: o pedido cai na mesa certa." }),
      cardShell("acompanhamento", { c: ac, icon: "route", title: "Acompanhamento", vis: `<div class="trackvis">${[["trackingShowsItems", "Itens do pedido"], ["trackingShowsCourier", "Nome do entregador"], ["trackingShowsMap", "Mapa do entregador"]].map(([k, t]) => `<span class="${c[k] ? "is-on" : ""}">${ic(c[k] ? "check" : "x")}${t}<span class="sr-only">: ${c[k] ? "aparece" : "não aparece"}</span></span>`).join("")}</div>`, val: "", sub: c.trackingShowsMap ? `Mapa: até ${c.trackingMapMonthlyCap} consultas por mês` : "O cliente acompanha pela linha do tempo." }),
    ].join("");
  },
  pagamentos: () => {
    const c = S.cfg, w = S.w, ac = AREA.pagamentos.c;
    const pixMode = { DISABLED: "Não aceitar", OFFERED: "Oferecer", REQUIRED_ABOVE: "Exigir acima de " + brl(c.prepayAboveCents) }[c.onlinePixMode];
    const door = [["cash", "Dinheiro", "banknote", `Troco até ${brlShort(c.maxChangeCents)}`], ["cardDel", "Maquininha", "card", "Crédito na porta"], ["debit", "Débito", "card", "Só informa o cliente"], ["pixDel", "Pix na porta", "pix", "Chave do entregador"], ["voucher", "Vale-refeição", "voucher", "Sodexo, Alelo, VR, Ticket"]];
    const payRow = (icon, t, s, on) => `<div class="payrow ${on ? "" : "is-off"}"><span class="payrow__ic">${ic(icon)}</span><span><b>${t}</b><small>${s}</small></span><i></i></div>`;
    return [
      cardShell("pix", { c: ac, icon: "pix", title: "Pix pelo site", status: payPill("pix"), vis: `<div class="paymock">${payRow("pix", "Pix", "Aprovação na hora", c.onlinePixMode !== "DISABLED")}<span class="paymock__mode">${ic("sliders")}${pixMode}</span></div><div class="lockline">${ic("lock")}Vai à cozinha depois de pago</div>`, val: "", sub: "Cai na conta Mercado Pago da filial." }),
      cardShell("cartao", { c: ac, icon: "card", title: "Cartão pelo site", status: payPill("card"), vis: `<div class="paymock">${payRow("card", "Cartão de crédito", c.cardMaxInstallments > 1 ? `em até ${c.cardMaxInstallments}x` : "à vista", c.acceptsOnlineCard)}<div class="brands"><span>VISA</span><span>master</span><span>elo</span></div></div><div class="lockline">${ic("lock")}Verificação do banco (3-D Secure)</div>`, val: "", sub: "" }),
      cardShell("contamp", { c: ac, icon: "landmark", title: "Conta que recebe", status: w.mp.linked ? okPill("Vinculada") : badPill("Não vinculada"), vis: `<div class="mpvis"><span class="payvis__ic payvis__ic--mp">MP</span><b>Mercado Pago</b></div><ul class="mplist"><li class="${w.mp.linked ? "is-ok" : "is-bad"}">${ic(w.mp.linked ? "check" : "x")}Conta ${w.mp.linked ? "vinculada" : "não vinculada"}</li><li class="${w.mp.cardReady ? "is-ok" : "is-warn"}">${ic(w.mp.cardReady ? "check" : "alert")}Cartão ${w.mp.cardReady ? "pronto" : "pendente"}</li><li class="is-warn">${ic("clock")}Renovar em ${w.mp.renewDays} dias</li></ul>`, val: "", sub: "Pix e cartão caem aqui, não na gaveta.", go: "Ver" }),
      cardShell("entrega", { span: 3, c: ac, icon: "banknote", title: "Pagamento na entrega", status: `<span class="pill">${door.filter(([k]) => payStatus(k).k !== "off").length} de 5 ligados</span>`, vis: `<div class="doorgrid">${door.map(([k, t, i, s]) => { const st = payStatus(k); return `<div class="${st.k === "off" ? "is-off" : ""}"><span class="sw__ic" style="--c:${st.k === "off" ? "var(--ros-text-muted)" : ac}">${ic(i)}</span><b>${t}</b><small>${s}</small>${k === "debit" ? `<span class="pill ${st.k === "off" ? "pill--off" : ""}">${st.k === "off" ? "Desligado" : "Só informativo"}</span>` : payPill(k)}</div>`; }).join("")}</div>`, val: "", sub: "", foot: `<span class="card__note">Ligado diz onde o cliente vê; desligado diz o que custa.</span>` }),
    ].join("");
  },
  clientes: () => {
    const c = S.cfg, w = S.w, ac = AREA.clientes.c, wc = welcome();
    const act = w.coupons.filter((x) => cpnStatus(x)[0] === "ok");
    const cv = w.coupons.length ? `<div class="tickets">${act.slice(0, 3).map((x) => `<div class="ticket" style="--tc:${ac}"><span class="ticket__off">${offTxt(x)}</span><b class="mono">${x.code}</b></div>`).join("")}${act.length > 3 ? `<small class="muted">+${act.length - 3} ativos</small>` : ""}</div>` : `<div class="empty"><span class="empty__art">${ic("ticket")}</span><b>Nenhum cupom</b></div>`;
    const wvis = wc ? `<div class="vticket" style="--acc:${c.accentColor};--acc-ink:${readableInk(c.accentColor)}"><div class="vticket__top"><span class="vticket__off">${offTxt(wc)}<small>OFF</small></span><span class="vticket__gift">${ic("gift")}</span><b class="mono">${wc.code}</b></div>
        <div class="vticket__bot"><small>a partir de ${brlShort(wc.min)} · até ${wc.endsAt.slice(8, 10)}/${wc.endsAt.slice(5, 7)}</small><div class="meter" style="--w:${wc.max ? wc.used / wc.max * 100 : 10}%"><i></i></div></div></div><p class="wrule">${ic("phoneapp")}<span>O aparelho não conta: decide o <b>telefone</b>${c.requireCustomerAccountBeforePayment ? " e a <b>conta</b>" : ""}. <button class="linkbtn" data-act="test-guest">Testar como cliente novo${ic("right")}</button></span></p>`
      : `<div class="empty" style="--c:${ac}"><span class="empty__art">${ic("gift")}</span><b>Sem presente</b><span>Escolha um cupom para o visitante novo.</span></div>`;
    const seen = wc && w.caps.coupon;
    return [
      cardShell("cupons", { c: ac, icon: "ticket", title: "Cupons", status: w.caps.coupon ? `<span class="pill">${act.length} ativos</span>` : badPill("O cliente não vê"), vis: cv, val: "", sub: w.caps.coupon ? "Filtros, uso e “encerrar agora”." : "Cupons desligados na plataforma." }),
      cardShell("boasvindas", { c: ac, icon: "gift", title: "Presente de boas-vindas", status: seen ? okPill("Visitante vê") : wc ? badPill("Ninguém vê") : offPill("Sem presente"), vis: wvis, val: "", sub: "", go: "Editar" }),
      cardShell("clube", { c: ac, icon: "award", title: "Clube de pontos", status: w.loyalty.enabled ? okPill("Ativo") : offPill("Pausado"), vis: `<div class="clubvis"><img src="${IMG.club}" alt=""><div class="avatars avatars--sm">${w.rewards.filter((r) => r.active).slice(0, 3).map((r) => `<span style="background-image:url('${P[r.product]?.img}')"></span>`).join("")}</div></div><div class="kv"><span>Pontos</span><b>${w.loyalty.pointsPerReal} por R$ 1</b><span>Níveis</span><b>${w.loyalty.levels.map((l) => l.name).slice(0, 3).join(" · ")}${w.loyalty.levels.length > 3 ? "…" : ""}</b><span>Prêmios</span><b>${w.rewards.length} recompensas</b></div>`, val: "", sub: "" }),
      cardShell("avaliacoes", { c: ac, icon: "star", title: "Avaliações", status: c.reviewsEnabled ? okPill("Recebendo") : offPill("Desligadas"), vis: `<div class="revvis"><b>${String(w.reviews.avg).replace(".", ",")}</b><div><span class="stars">${ic("star").repeat(5)}</span><small>${w.reviews.count} avaliações</small></div></div><div class="tagcloud">${w.reviews.tags.slice(0, 3).map(([t, n, bad]) => `<span class="tagc ${bad ? "tagc--bad" : ""}">${t}<span>${n}</span></span>`).join("")}</div>`, val: "", sub: c.showRating ? `Nota na capa a partir de ${c.ratingMinReviews} avaliações.` : "Nota escondida na capa." }),
      cardShell("contacliente", { c: ac, icon: "user", title: "Conta do cliente", status: !c.customerLoginEnabled ? offPill("Desligada") : w.caps.customerLogin ? okPill("Disponível") : (c.requireCustomerAccountBeforePayment ? badPill("Pedidos bloqueados") : warnPill("Indisponível")), vis: `<div class="acctvis">${[["customerLoginEnabled", "Conta com telefone e senha"], ["requireCustomerAccountBeforePayment", "Exigir conta para pedir"], ["customerSavedCardsEnabled", "Cartões salvos"]].map(([k, t]) => `<span class="${c[k] ? "is-on" : ""}"><i class="tog ${c[k] ? "is-on" : ""}" aria-hidden="true"></i>${t}<span class="sr-only">: ${c[k] ? "ligado" : "desligado"}</span></span>`).join("")}</div>`, val: "", sub: c.requireCustomerAccountBeforePayment ? "Hoje ninguém pede sem conta." : "Visitante também pede." }),
      cardShell("privacidade", { c: ac, icon: "finger", title: "Privacidade (LGPD)", vis: `<div class="lgpdvis"><span>${ic("finger")}</span><p>Um cliente pediu os dados dele ou quer apagar a conta?</p></div><div class="lgpdsteps"><span>${ic("search")}Buscar</span><span>${ic("download")}Exportar</span><span>${ic("trash")}Apagar</span></div>`, val: "", sub: "", go: "Atender" }),
    ].join("");
  },
  avancado: () => {
    const c = S.cfg, w = S.w, ac = "var(--ros-text-soft)", diag = diagRows().filter((r) => r[3] !== "ok").length;
    const meter = (t, used, cap, unit) => `<div class="capm"><div><span>${t}</span><span class="mono">${cap ? unit(cap) : "sem freio"}</span></div><div class="meter"><i style="--w:${cap ? Math.min(100, used / cap * 100) : 0}%"></i></div></div>`;
    return [
      cardShell("endereco", { c: ac, icon: "link", title: "Endereço do link", status: c.slug ? "" : warnPill("Falta"), vis: c.slug ? `<div class="slugvis"><small>pedir.mawall.com.br/pedir/</small><b class="mono">${esc(c.slug)}</b></div><div class="slugqr"><span class="qrthumb qrthumb--lg">${qrSvg("https://" + STORE_ORIGIN + c.slug)}</span><small>Trocar é para sempre: o antigo redireciona e os QR impressos continuam valendo.</small></div>` : `<div class="empty"><span class="empty__art">${ic("link")}</span><b>Sem endereço</b><span>É o primeiro passo para ir ao ar.</span></div>`, val: "", sub: c.retiredSlugs.length ? `${c.retiredSlugs.length} endereço anterior redireciona para este.` : "" }),
      cardShell("protecao", { span: 2, c: "var(--ros-cat-3)", icon: "shield", title: "Proteção do link (freios)", status: defenseOn() ? warnPill("Modo defensivo") : okPill("Normal"), vis: `<div class="capgrid">${meter("Pedidos nesta hora", 18, c.hourlyCap, (v) => "18 de " + v)}${meter("Dinheiro por hora", 0, c.hourlyValueCapCents, brlShort)}${meter("Troco nesta hora", 4000, c.changeHourlyCapCents, (v) => "R$ 40 de " + brlShort(v))}${meter("Consultas de mapa", w.quote.used, c.quoteHourlyCap, (v) => w.quote.used + " de " + v)}</div>
        <div class="defrow"><span class="defrow__ic">${ic("shield")}</span><span><b>${defenseOn() ? "Modo defensivo aplicado" : "Pedidos falsos chegando?"}</b><small>${defenseOn() ? "10 pedidos/h · aceite manual · sem troco" : "Um toque aplica freios curtos. A loja continua no ar."}</small></span>${defenseOn() ? `<button class="btn btn--sm" data-act="defense-off">Voltar aos freios</button>` : `<button class="btn btn--sm btn--defense" data-act="defense-on">${ic("shield")}Aplicar modo defensivo</button>`}</div>`, val: "", sub: `Um pedido: até ${brlShort(c.maxOrderCents)}, ${c.maxItems} itens, troco até ${brlShort(c.maxChangeCents)}.` }),
      cardShell("diagnostico", { c: ac, icon: "activity", title: "Diagnóstico", status: diag ? warnPill(diag + " pedem atenção") : okPill("Tudo certo"), vis: `<div class="diagvis">${[...diagRows()].sort((a, b) => (a[3] === "ok") - (b[3] === "ok")).slice(0, 4).map((r) => `<span><i class="dot dot--${r[3] === "ok" ? "ok" : r[3] === "bad" ? "bad" : "warn"}"></i><b>${r[0]}</b><em>${r[2]}</em></span>`).join("")}</div>`, val: "", sub: "", go: "Ver" }),
      cardShell("agendados", { c: ac, icon: "calendar", title: "Pedidos agendados", status: c.scheduleEnabled ? warnPill("Ligado") : offPill("Desligado"), vis: `<div class="offvis"><span>${ic("calendar")}<i>${ic("x")}</i></span><p>Você pediu para tirar o agendamento da loja. Fica desligado e guardado aqui — nada foi apagado.</p></div>`, val: "", sub: "" }),
      cardShell("sms", { c: ac, icon: "sms", title: "Códigos por SMS", status: offPill("Desligado"), vis: `<div class="offvis"><span>${ic("sms")}<i>${ic("x")}</i></span><p>Sem provedor de SMS: a conta do cliente entra com telefone e senha. Limite guardado: ${c.otpHourlyCap} por hora.</p></div>`, val: "", sub: "" }),
    ].join("");
  },
};
const stepsOnCfg = () => S.cfg.checkoutVariant === "STEPS" || S.cfg.requireCustomerAccountBeforePayment;
function weekSummary() {
  const wk = S.w.hours.windows, f = (d) => (wk.find((x) => x.d === d)?.r || []).map((r) => r.join("–")).join(", ");
  const groups = []; [1, 2, 3, 4, 5, 6, 0].forEach((d) => { const v = f(d); const g = groups.at(-1); if (g && g.v === v) g.days.push(d); else groups.push({ v, days: [d] }); });
  if (groups.length === 1) return groups[0].v ? `Todo dia ${groups[0].v}` : "Sem horário";
  return `${groups.filter((g) => g.v).length} faixas de horário na semana`;
}
/* the three ways to receive as big choice cards — same component on the board and in the panel; turning OFF confirms inside the card */
function recebeChoices(compact) {
  const c = S.cfg, w = S.w;
  const qr = w.tables.filter((t) => t.qr).length;
  const modes = [
    ["acceptsPickup", "Retirada", "package", "Oferecida · no balcão", "Quem preferia buscar não vê esta opção."],
    ["acceptsDelivery", "Entrega", "truck", w.deliveryZonesReady ? "Oferecida · zonas prontas" : "Ligada, mas falta a localização", "Perde quem não pode buscar."],
    ["acceptsTable", "Na mesa", "utensils", !w.caps.table ? "Ligado, mas a liberação está desligada" : qr ? `Oferecido · ${qr} mesas com QR` : "Ligado, mas nenhuma mesa tem QR", "Os QR impressos abrem a loja sem “Na mesa”."],
  ];
  const ck = modes.find(([k]) => S.ui.confirm === k);
  if (ck) return `<div class="recebe ${compact ? "recebe--card" : ""}"><div class="rcard is-confirm">${confirmBox(ck[0], CONFIRMS[ck[0]], "confirm--wide")}</div></div>`;
  return `<div class="recebe ${compact ? "recebe--card" : ""}">${modes.map(([k, t, i, yes, no]) => {
    const warn = c[k] && (yes.startsWith("Ligad"));
    return `<button class="rcard ${c[k] ? "is-on" : ""} ${warn ? "is-warn" : ""}" role="switch" aria-checked="${c[k]}" data-sw="${k}"><span class="rcard__top"><span class="rcard__ic">${ic(i)}</span><span class="tog"></span></span><b>${t}${stChip(k)}</b><small>${c[k] ? yes : "Desligada · " + no}</small></button>`;
  }).join("")}</div>`;
}
function diagRows() {
  const c = S.cfg, w = S.w;
  return [
    ["Conta do cliente", c.customerLoginEnabled ? "Ligada" : "Desligada", w.caps.customerLogin ? "Disponível" : "Indisponível", c.customerLoginEnabled && !w.caps.customerLogin ? "bad" : "ok"],
    ["Cupons", w.coupons.filter((x) => x.active).length + " ativos", w.caps.coupon ? "Liberados" : "Desligados na plataforma", w.caps.coupon ? "ok" : "bad"],
    ["Avaliações", c.reviewsEnabled ? "Ligadas" : "Desligadas", w.caps.reviews ? "Recebendo" : "Indisponíveis", c.reviewsEnabled && !w.caps.reviews ? "warn" : "ok"],
    ["Pedido na mesa", c.acceptsTable ? "Ligado" : "Desligado", w.caps.table ? w.tables.filter((t) => t.qr).length + " mesas com QR" : "Liberação desligada", c.acceptsTable && !w.caps.table ? "warn" : "ok"],
    ["Hospedagem de imagens", "—", S.ui.demo === "nostorage" ? "Desativada" : "Ativa", S.ui.demo === "nostorage" ? "warn" : "ok"],
    ["Consultas de mapa", c.quoteHourlyCap + "/h", `${w.quote.used} de ${w.quote.limit} · renova em ${w.quote.resetMin} min`, "ok"],
  ];
}
