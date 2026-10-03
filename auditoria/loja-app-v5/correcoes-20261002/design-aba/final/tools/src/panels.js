/* ═══════════════ PANELS — one task per panel; the title is the owner's QUESTION; big panels get NAMED tabs (never "page 3 of 8") ═══════════════ */
const D = (id) => S.drafts[id];
const dv = (path) => path.split(".").reduce((o, k) => (o == null ? o : o[k]), S.drafts);
function dText(path, label, o = {}) {
  const v = dv(path) ?? "";
  const ctl = o.multi ? `<textarea data-d="${path}" rows="${o.rows || 3}" maxlength="${o.max || 999}" placeholder="${esc(o.ph || "")}" aria-label="${esc(o.aria || label)}">${esc(v)}</textarea>`
    : `<input data-d="${path}" ${o.type ? `data-type="${o.type}"` : ""} ${o.itype ? `type="${o.itype}"` : ""} value="${esc(o.type === "money" ? moneyIn(v) : v)}" maxlength="${o.max || 999}" placeholder="${esc(o.ph || "")}" ${o.inputmode ? `inputmode="${o.inputmode}"` : ""} autocomplete="off" aria-label="${esc(o.aria || label)}">`;
  return `<div class="f" ${o.span ? `style="grid-column:span ${o.span}"` : ""}><div class="f__top"><label>${label}${o.req ? ' <span class="req">*</span>' : ""}</label>${o.max && !o.type ? `<span class="st" data-dcount="${path}">${String(v).length}/${o.max}</span>` : ""}</div>
    <div class="inp ${o.pre ? "inp--pre" : ""} ${o.suf ? "inp--suf" : ""} ${o.mono ? "inp--mono" : ""}">${o.pre ? `<span class="inp__pre">${o.pre}</span>` : ""}${ctl}${o.suf ? `<span class="inp__suf">${o.suf}</span>` : ""}</div>${o.hint ? `<div class="f__hint">${o.hint}</div>` : ""}</div>`;
}
function dSwitch(path, label, o = {}) {
  const on = !!dv(path);
  return `<button class="sw ${o.flat ? "sw--flat" : ""}" role="switch" aria-checked="${on}" data-dsw="${path}">${o.icon ? `<span class="sw__ic">${ic(o.icon)}</span>` : ""}<span class="sw__t"><b>${label}</b>${(on ? o.yes : o.no) ? `<small>${on ? o.yes : o.no}</small>` : ""}</span><span class="tog"></span></button>`;
}
function dSeg(path, label, opts, o = {}) {
  const v = dv(path);
  return `<div class="f">${label ? `<div class="f__top"><span class="lbl">${label}</span></div>` : ""}<div class="segf" role="radiogroup" aria-label="${esc(label || path)}" ${o.wrap ? 'style="flex-wrap:wrap"' : ""}>${opts.map(([val, t, icn]) => `<button role="radio" aria-checked="${v === val}" data-dseg="${path}" data-v="${val}" ${o.wrap ? 'style="flex:1 1 30%"' : ""}>${icn ? ic(icn) : ""}${t}</button>`).join("")}</div>${o.hint ? `<div class="f__hint">${o.hint}</div>` : ""}</div>`;
}
const note = (kind, icon, html) => `<div class="note ${kind ? "note--" + kind : ""}">${ic(icon)}<div>${html}</div></div>`;
const pnote = (html) => `<div class="pnote"><b>Nota do protótipo</b>${html}</div>`;
const needsServer = (t) => `<span class="srv" title="Não existe hoje: precisa de uma leitura nova no servidor">${ic("db")}${t || "exige servidor"}</span>`;
const storageOff = () => S.ui.demo === "nostorage";

/* footers: the TWO save models are always said out loud. Simple fields save on blur; composite objects save by button.
   In the first-time journey the simple footer carries "Próximo passo →" instead of "Concluir". */
function nextJourneyStep() { const list = checklist(); let i = -1; list.forEach((x, j) => { if (x[2][1] === S.ui.panel) i = j; }); const order = [...list.slice(i + 1), ...list.slice(0, Math.max(0, i + 1))]; return order.find((x) => !x[1] && x[2][1] !== S.ui.panel) || null; }
function footSimple(extra = "") {
  const nxt = journeyMode() ? nextJourneyStep() : null;
  return `<div class="hint">${ic("check")}<span>Cada campo salva sozinho quando você sai dele.</span></div>${extra}${nxt ? `<button class="btn btn--primary" data-act="goto" data-area="${nxt[2][0]}" data-id="${nxt[2][1]}" data-tab="${nxt[2][2] || ""}">Próximo: ${esc(nxt[3])}${ic("arrowR")}</button>` : `<button class="btn" data-act="close">Concluir</button>`}`;
}
function footDraft(id, label) {
  if (S.ui.discard) return `<div class="discard">${ic("alert")}<span>Descartar as alterações que não foram salvas?</span></div><button class="btn btn--sm" data-act="discard-no">Continuar editando</button><button class="btn btn--danger btn--sm" data-act="discard-yes">Descartar</button>`;
  const st = S.st["draft:" + id], dirty = draftDirty(id);
  const msg = st?.s === "saving" ? `<span class="spin"></span><span>Salvando…</span>` : st?.s === "error" ? `<span class="hint__err">${ic("alert")}${esc(st.msg)}</span>` :
    dirty ? `<span class="st st--dirty">Não salvo</span><span>O celular ao lado já mostra como fica.</span>` : st?.s === "saved" ? `<span class="st st--saved">${ic("check")}Salvo às ${st.at}</span>` : `<span>Nada mudou ainda. Este formulário salva pelo botão.</span>`;
  return `<div class="hint">${msg}</div>${dirty && st?.s !== "saving" ? `<button class="btn btn--ghost" data-act="discard-draft" data-id="${id}">Descartar</button>` : ""}<button class="btn btn--primary" data-act="save-draft" data-id="${id}" ${dirty && st?.s !== "saving" ? "" : "disabled"}>${st?.s === "error" ? ic("refresh") + "Tentar de novo" : label}</button>`;
}
function ensureDraft(id, make) { if (!S.drafts[id]) { S.drafts[id] = make(); S.drafts["_orig_" + id] = clone(S.drafts[id]); } return S.drafts[id]; }
function dropDraft(id) { delete S.drafts[id]; delete S.drafts["_orig_" + id]; delete S.st["draft:" + id]; }
function draftDirty(id) { return !!S.drafts[id] && !same(S.drafts[id], S.drafts["_orig_" + id]); }

/* image field: big drop area, the photo fills it; buttons BELOW the image (never covering it); hosting off = keep + remove + plain sentence */
function mediaField(key, label, o) {
  const v = o.value !== undefined ? o.value : S.cfg[key], off = storageOff();
  const dAttr = o.d ? `data-d="${o.d}"` : "";
  const area = `<div class="drop drop--${o.shape} ${v ? "has-img" : ""}" style="${v ? `background-image:url('${v}')` : ""}" ${o.focal ? 'data-focalarea="1"' : ""} ${o.shape === "logo" ? 'data-guide="circle"' : ""}>
    ${v ? (o.focal ? `<span class="focal" data-focal style="left:${(o.fx ?? .5) * 100}%;top:${(o.fy ?? .5) * 100}%" tabindex="0" role="slider" aria-label="Enquadramento: arraste o alvo para o mais importante da foto" aria-valuetext="${Math.round((o.fx ?? .5) * 100)}% × ${Math.round((o.fy ?? .5) * 100)}%"></span>` : "") : `<span class="drop__cta">${ic(off ? "image" : "upload")}${off ? "Sem imagem" : o.cta || "Solte a imagem aqui<br>ou toque para escolher"}</span>`}
    ${!v && !off ? `<button class="drop__hit" data-act="upload" data-key="${key}" ${dAttr} aria-label="Escolher ${esc(label.toLowerCase())}"></button>` : ""}</div>`;
  const bar = v ? `<div class="drop__bar">${off ? "" : `<button class="btn btn--sm" data-act="upload" data-key="${key}" ${dAttr}>${ic("upload")}Trocar</button>`}${o.crop && !off ? `<button class="btn btn--sm" data-act="noop">${ic("image")}Recortar</button>` : ""}<button class="btn btn--sm btn--ghost" data-act="remove-img" data-key="${key}" ${dAttr}>${ic("trash")}Remover</button></div>` : "";
  return { area, bar, side: `<div class="media__side"><div class="f__top"><b>${label}</b>${o.d ? "" : stChip(key)}</div><div class="f__hint">${o.hint}</div>
      ${off && !o.quietOff ? `<div class="storage-off">${ic("alert")}O envio de imagens não está ligado nesta conta. Dá para remover, não para enviar.</div>` : ""}${o.adv ? `<details class="adv"><summary>Usar um link de imagem</summary><div class="inp"><input placeholder="https://… (hospedagem de imagens da conta)" aria-label="Link da imagem"></div></details>` : ""}</div>` };
}

const PANELS = {
  /* ───────────── Início ───────────── */
  situacao: { area: "inicio", title: "Situação da loja", q: "Sua loja está no ar?", icon: "store", pv: () => "home", where: "o link e o QR da loja",
    body: () => { const c = S.cfg, url = "https://" + STORE_ORIGIN + (c.slug || "");
      return `${c.slug ? fSwitch("enabled", "Loja no ar", { icon: "store", c: "var(--ros-success)", yes: "O link abre a loja e recebe pedidos.", no: "O link responde como inexistente — ninguém pede.", confirm: CONFIRMS.enabled }) : note("warn", "link", "Primeiro escolha o <b>endereço do link</b>: ele vira o link e o QR da loja. <button class='linkbtn' data-act='goto' data-area='avancado' data-id='endereco'>Escolher endereço</button>")}
      <div class="qrrow"><div class="qrbox qrbox--lg">${c.slug ? qrSvg(url) : ic("qr")}</div>
        <div class="qrrow__t"><span class="sectitle">QR e link da loja</span><span class="urlpill"><span>${STORE_ORIGIN}<b>${esc(c.slug || "…")}</b></span></span>
        <div class="btnrow"><button class="btn btn--sm" data-act="copy" ${c.slug ? "" : "disabled"}>${ic("copy")}<span data-copylabel>Copiar link</span></button><button class="btn btn--sm" data-act="openstore" ${c.slug ? "" : "disabled"}>${ic("ext")}Abrir loja</button></div>
        <div class="btnrow"><button class="btn btn--sm" data-act="noop" ${c.slug ? "" : "disabled"}>${ic("download")}Baixar QR (PNG)</button><button class="btn btn--sm" data-act="noop" ${c.slug ? "" : "disabled"}>${ic("printer")}Imprimir cartaz A4</button></div></div></div>
      ${note("", "info", "Este é o QR da <b>loja</b>, para divulgar. O QR de <b>cada mesa</b> fica em Pedidos e entrega › Mesas e QR.")}
      <div class="lockline">${ic("refresh")}Loja publicada conferida às 19:41. <button class="linkbtn" data-act="recheck">Conferir de novo</button></div>`; },
    foot: () => footSimple() },
  pronta: { area: "inicio", title: "Pronta para vender", q: "O que falta para vender?", icon: "badge", pv: () => "home", where: "nada — é a sua lista de ida ao ar",
    body: () => { const list = checklist();
      return `<p class="f__hint">Só estes 8 itens contam. Telefone, frase e “sobre” ajudam, mas não impedem a loja de vender.</p>
        <div class="list">${list.map(([t, ok, go, , val], i) => `<button class="li li--go ${ok ? "" : "is-todo"}" data-act="goto" data-area="${go[0]}" data-id="${go[1]}" data-tab="${go[2] || ""}"><span class="jrow__n">${ok ? ic("check") : i + 1}</span><span class="li__t"><b>${t}</b><small>${esc(val)}</small></span>${ok ? `<span class="pill pill--ok">Feito</span>` : `<span class="pill pill--warn">Falta</span>`}${ic("right")}</button>`).join("")}</div>`; },
    foot: () => footSimple() },

  /* ───────────── Aparência ───────────── */
  marca: { area: "aparencia", title: "Marca", q: "Como a sua marca aparece?", icon: "image", where: "a capa da loja e o link no WhatsApp", tabs: [["fotos", "Fotos"], ["nomes", "Nomes"]], pv: () => "home", scroll: () => null,
    body: (t) => {
      const c = S.cfg;
      if (t === "nomes") return `<div class="f"><div class="f__top"><span class="lbl">Nome da loja</span><span class="st">${ic("lock")}Do cadastro da filial</span></div><div class="inp"><input value="${esc(c.branchName)}" disabled aria-label="Nome da loja"></div><div class="f__hint">O nome grande na capa. Muda no cadastro da filial. <button class="linkbtn" data-act="noop">Abrir cadastro${ic("right")}</button></div></div>
        ${fText("networkName", "Nome da rede", { max: 48, locked: S.ui.demo === "notenant", hint: S.ui.demo === "notenant" ? `${ic("lock")} Só quem administra a rede pode mudar.` : "O mesmo em todas as filiais: aparece na finalização do pedido e na tela de entrar. Só quem administra a rede muda." })}
        <div class="row2">${fText("branchLabel", "Nome curto da filial", { max: 24, hint: "Na pílula 📍 do topo." })}${fText("tagline", "Frase da marca", { max: 48, hint: "Em maiúsculas, acima do nome." })}</div>`;
      const logo = mediaField("logoUrl", "Logo", { shape: "logo", quietOff: true, cta: "Solte o logo<br>ou toque", hint: `Quadrada; a loja recorta no círculo. Sem logo: <b>${initials(c.branchName)}</b>.` });
      const cover = mediaField("coverUrl", "Capa", { shape: "cover", crop: true, quietOff: true, hint: "" });
      return `${storageOff() ? `<div class="storage-off">${ic("alert")}<span>O envio de imagens não está ligado nesta conta. As fotos atuais continuam na loja e dá para removê-las; para trocar, peça a ativação da hospedagem de imagens.</span></div>` : ""}
        <div class="photos"><div class="photos__logo"><div class="mhead"><b>Logo</b>${stChip("logoUrl")}</div>${logo.area}${logo.bar}<div class="f__hint">Quadrada; a loja recorta no círculo. Sem logo: <b>${initials(c.branchName)}</b>.</div></div>
          <div class="photos__cover"><div class="mhead"><b>Capa</b><span class="f__hint">deitada (16:9) · também no link do WhatsApp</span>${stChip("coverUrl")}</div>${cover.area}<div class="photos__row">${cover.bar}${storageOff() ? "" : `<details class="adv"><summary>Usar um link de imagem</summary><div class="inp"><input placeholder="https://… (hospedagem de imagens da conta)" aria-label="Link da imagem da capa"></div></details>`}</div></div></div>
        <details class="wa" ${isMobile() || storageOff() || innerHeight <= 860 ? "" : "open"}><summary class="sectitle">Assim o link aparece no WhatsApp</summary><div class="wa__bubble"><div class="wa__card">${c.coverUrl ? `<span class="wa__img" style="background-image:url('${c.coverUrl}')"></span>` : `<span class="wa__img" style="background:${c.accentColor}"></span>`}<span class="wa__t"><b>${esc(c.branchName)}${c.networkName ? " · " + esc(c.networkName) : ""}</b><small>${esc(c.description || "Peça pelo link da loja")}</small><small>pedir.mawall.com.br</small></span></div><span class="wa__url">https://pedir.mawall.com.br/pedir/${esc(c.slug || "")}</span></div></details>
`;
    }, foot: () => footSimple() },
  sobre: { area: "aparencia", title: "Sobre e contato", q: "O que o cliente sabe da loja?", icon: "info", where: "as informações da loja (ⓘ)", tabs: [["sobre", "Sobre a loja"], ["contato", "Contato"]], pv: () => "info",
    body: (t) => t === "contato"
      ? `${fText("contactPhone", "Telefone de contato", { max: 24, inputmode: "tel", mono: true, hint: "Aparece no ⓘ, para o entregador e nas telas de erro (“fale com a loja”). Com menos de 8 dígitos não aparece." })}
         ${fSwitch("contactWhatsApp", "Atender pelo WhatsApp", { icon: "chat", c: "var(--ros-success)", yes: "O botão de contato abre uma conversa no WhatsApp.", no: "O botão de contato faz uma ligação." })}`
      : `${fText("description", "Sobre a loja", { multi: true, rows: 6, max: 280, ph: "Ex.: Peixaria de família desde 1998…", hint: "Aparece quando o cliente toca no ⓘ ao lado do nome." })}`,
    foot: () => footSimple() },
  cor: { area: "aparencia", title: "Cor e tema", q: "Qual é o jeito da loja?", icon: "palette", where: "a loja inteira", tabs: [["tema", "Tema"], ["cor", "Cor da loja"]], pv: () => "home",
    body: (t) => {
      if (t === "cor") { const a = S.cfg.accentColor, r = ratio(a, readableInk(a)), test = S.ui.pv.accent;
        const swatches = ["#c63817", "#4f52b8", "#0f766e", "#2f6b3a", "#8e2445", "#a86b00"];
        return `<div class="corbig"><span class="corbig__sw" style="background:${a}"></span><div><div class="sectitle">Cor desta filial</div><b class="mono">${a.toUpperCase()}</b>
          <div class="contrast is-ok">${ic("check")}Texto ${readableInk(a) === "#ffffff" ? "branco" : "escuro"} sobre a cor: ${r.toFixed(1).replace(".", ",")}:1 (mínimo 4,5)</div></div></div>
          <div class="f"><div class="f__top"><span class="lbl">Experimentar outra cor na prévia</span>${test ? `<button class="linkbtn" data-act="pvaccent" data-v="">Voltar à cor da loja</button>` : ""}</div>
            <div class="swrow" role="radiogroup" aria-label="Cor de teste">${swatches.map((s) => `<button class="swpick" role="radio" aria-checked="${(test || a) === s}" data-act="pvaccent" data-v="${s}" style="--sw:${s}" aria-label="Testar ${s}"></button>`).join("")}</div>
            <div class="f__hint">${ic("eye")} Só muda o celular ao lado: <b>a loja continua ${a.toUpperCase()}</b>.</div></div>
          ${note("", "palette", "A cor é a mesma do sistema desta filial (botões, selos e o fundo do topo quando não há capa). Ela é mudada em <b>Configurações › Personalização</b>.")}
          <button class="btn" data-act="noop" style="align-self:flex-start">${ic("palette")}Mudar a cor em Personalização${ic("right")}</button>
          ${pnote("Gravar a cor aqui dentro exige servidor (hoje é outra rota e outra permissão — brief §12.11). O protótipo mostra leitura + teste na prévia + atalho.")}`; }
      const th = (k) => `<span class="mini mini--theme thsw thsw--${k}"><span style="background:${S.cfg.coverUrl ? `url('${S.cfg.coverUrl}') center/cover` : S.cfg.accentColor}"></span><i style="background:${k === "dark" ? "#3a383f" : "#e2dbd1"}"></i><i style="background:${k === "dark" ? "#3a383f" : "#e2dbd1"};width:50%"></i><em style="background:${S.cfg.accentColor}"></em></span>`;
      return `<span class="sectitle">Como a loja aparece ${stChip("theme")}</span>${fChoice("theme", [["light", "Claro", "Fundo creme.", th("light")], ["dark", "Escuro", "Fundo grafite.", th("dark")], ["auto", "Automático", "Segue o celular do cliente.", th("auto")]], { label: "Tema da loja" })}
        ${note("", "eye", "Para conferir o outro tema sem mudar a loja, use “Ver escuro / Ver claro” em cima do celular.")}`;
    }, foot: () => footSimple() },
  entrada: { area: "aparencia", title: "Entrada da loja", q: "O que o cliente vê primeiro?", icon: "layout", where: "a primeira tela da loja", pv: () => "home",
    body: () => `<span class="sectitle">Primeira tela ${stChip("homeVariant")}</span>${fChoice("homeVariant", [["CAPA", "Capa", "A foto da loja, o logo e o nome em destaque. Os banners vêm logo abaixo.", `<span class="choice__pic">${miniPhone("CAPA", "lg")}</span>`], ["PROMO", "Promoções", "Os banners ocupam o topo; a marca fica num cabeçalho menor.", `<span class="choice__pic">${miniPhone("PROMO", "lg")}</span>`]], { label: "Entrada da loja" })}
      ${S.w.banners.length ? "" : note("warn", "alert", "Você ainda não tem banners: em Promoções, o topo ficaria vazio.")}`,
    foot: () => footSimple() },
  aviso: { area: "aparencia", title: "Aviso do dia", q: "Tem algum recado hoje?", icon: "megaphone", where: "logo abaixo de Retirada / Entrega", pv: () => "home", scroll: () => "sf-notice",
    body: () => `${fText("notice", "Aviso", { multi: true, rows: 3, max: 200, ph: "Ex.: Hoje tem moqueca! Entrega grátis no centro." })}
      <div class="f"><span class="lbl">Sugestões rápidas</span><div class="fpills">${["Hoje tem música ao vivo 🎶", "Retire na loja ou receba em casa.", "Cozinha cheia: pode atrasar uns minutos.", "Peixe fresco chegou hoje cedo 🐟"].map((s) => `<button class="fpill" data-act="suggest" data-v="${esc(s)}">${esc(s)}</button>`).join("")}</div></div>
      <button class="btn btn--sm" data-act="clear-notice" style="align-self:flex-start" ${S.cfg.notice ? "" : "disabled"}>${ic("trash")}Apagar aviso</button>
      ${note("", "info", "Com a loja fechada ou pausada o aviso some e entra o de loja fechada. Sem aviso, aparece o de frete grátis (se houver).")}`,
    foot: () => footSimple() },

  /* ───────────── Cardápio na loja ───────────── */
  banners: { area: "vitrine", title: "Banners", q: "Que promoções giram no cardápio?", icon: "image", where: "o carrossel do cardápio", pv: () => "home", scroll: () => "sf-banners",
    tabs: () => S.ui.sub ? [["conteudo", "Conteúdo"], ["imagem", "Imagem e arte"], ["toque", "Ao tocar"], ["quando", "Quando"]] : null,
    body: (t) => S.ui.sub ? campaignEditor("banner", t) : campaignList("banner"),
    foot: () => S.ui.sub ? footDraft("banner", "Salvar banner") : `<div class="hint">${ic("info")}<span>Giram sozinhos. Use as setas para mudar a ordem.</span></div><button class="btn" data-act="close">Concluir</button>` },
  stories: { area: "vitrine", title: "Stories", q: "Que bolinhas aparecem no cardápio?", icon: "sparkles", where: "a fileira de círculos", pv: () => "home", scroll: () => "sf-stories",
    tabs: () => S.ui.sub ? [["conteudo", "Conteúdo"], ["imagem", "Imagem e arte"], ["toque", "Leva para"], ["quando", "Quando"]] : null,
    body: (t) => S.ui.sub ? campaignEditor("story", t) : campaignList("story"),
    foot: () => S.ui.sub ? footDraft("story", "Salvar story") : `<div class="hint">${ic("info")}<span>Até 8. O primeiro da lista aparece primeiro.</span></div><button class="btn" data-act="close">Concluir</button>` },
  destaques: { area: "vitrine", title: "Destaques", q: "O que vender primeiro?", icon: "star", where: "o cardápio e a sacola", tabs: [["categoria", "Categoria em destaque"], ["peca", "Peça também"], ["novo", "Selo Novo"]],
    pv: (t) => t === "peca" ? "cart" : "home", scroll: (t) => t === "peca" ? "sf-upsell" : "sf-rail",
    body: (t) => {
      const c = S.cfg;
      if (t === "peca") { const sel = c.upsellProductIds;
        return `<div class="f__top"><span class="lbl">Sugestões na sacola · ${sel.length} de 6</span>${stChip("upsellProductIds")}</div>
        <div class="upgrid">${sel.map((id, i) => `<div class="upcard"><span class="upcard__img" style="background-image:url('${P[id].img}')"><em>${i < 4 ? "aparece" : "reserva"}</em></span><span class="upcard__t"><b>${esc(P[id].name)}</b><small>${brl(P[id].price)}</small></span><button class="btn btn--sm btn--ghost btn--icon" data-act="upsell-del" data-v="${id}" aria-label="Tirar ${esc(P[id].name)}">${ic("x")}</button></div>`).join("")}${sel.length < 6 ? `<div class="upcard upcard--add">${ic("plus")}Escolha abaixo</div>` : ""}</div>
        <div class="f"><span class="lbl">Adicionar do cardápio</span><div class="fpills">${PRODUCTS.filter((p) => !sel.includes(p.id)).slice(0, 4).map((p) => `<button class="fpill" data-act="upsell-add" data-v="${p.id}" ${sel.length >= 6 ? "disabled" : ""}><span class="ph-img" style="background-image:url('${p.img}')"></span>${esc(p.name)}</button>`).join("")}</div></div>
        <div class="f__hint">${ic("info")} A loja mostra <b>até 4 por vez</b>, só os disponíveis e fora da sacola; os outros ficam de reserva.</div>`; }
      if (t === "novo") return `<div class="f"><div class="f__top"><span class="lbl">Mostrar “Novo” por quantos dias</span>${stChip("newBadgeDays")}</div>
        <div class="steprow"><div class="stepper"><button data-act="step" data-k="newBadgeDays" data-v="-7" aria-label="Menos 7 dias">−</button><output>${c.newBadgeDays}</output><button data-act="step" data-k="newBadgeDays" data-v="7" aria-label="Mais 7 dias">+</button></div><span class="f__hint">dias depois de o produto ser criado · 0 desliga o selo · até 90</span></div></div>
        <div class="newprev"><div class="newprev__card"><span style="background-image:url('${P.petiscos.img}')">${c.newBadgeDays ? `<em>Novo</em>` : ""}</span><b>Dueto de petiscos</b></div><span class="f__hint">Criado há 3 dias: ${c.newBadgeDays >= 3 ? "aparece com o selo." : "sem selo."}</span></div>`;
      return `<div class="f__top"><span class="lbl">Qual categoria vem primeiro?</span>${stChip("featuredCategoryId")}</div>
        <div class="choices choices--cats" role="radiogroup" aria-label="Categoria em destaque">${[...CATEGORIES, { id: null, name: "Nenhuma", n: 0 }].map((x) => `<button class="choice" role="radio" aria-checked="${c.featuredCategoryId === x.id}" data-seg="featuredCategoryId" data-v="${x.id ?? ""}"><span class="choice__mark">${ic("check")}</span>${x.img ? `<span class="ph-img ph-img--wide" style="background-image:url('${x.img}')"></span>` : `<span class="ph-img ph-img--wide ph-img--none">${ic("x")}</span>`}<b>${x.name}</b>${x.n ? `<small>${x.n} produtos</small>` : ""}</button>`).join("")}</div>
        <div class="f__hint">Os produtos e as fotos vêm do Cardápio.</div>`;
    }, foot: () => footSimple() },
  jeito: { area: "vitrine", title: "Jeito de mostrar", q: "Como as telas se comportam?", icon: "phoneapp", where: "produto, finalização e capa", tabs: [["produto", "Produto"], ["finalizacao", "Finalização"], ["capa", "Na capa"]],
    pv: (t) => t === "produto" ? "product" : t === "finalizacao" ? "checkout" : "home",
    body: (t) => {
      const c = S.cfg, big = (k) => `<span class="choice__pic">${miniPhone(k, "lg")}</span>`;
      if (t === "finalizacao") return `<span class="sectitle">Finalização do pedido ${stChip("checkoutVariant")}</span>${fChoice("checkoutVariant", [["SINGLE", "Uma página", "Receber, pagar e revisar numa tela só.", big("SINGLE")], ["STEPS", "Por etapas", "Receber → Pagar → Revisar, uma de cada vez.", big("STEPS")]], { label: "Finalização" })}
        ${c.requireCustomerAccountBeforePayment ? note("warn", "alert", "<b>“Exigir conta” está ligado</b>: a loja usa a finalização por etapas mesmo se você escolher uma página. <button class='linkbtn' data-act='goto' data-area='clientes' data-id='contacliente'>Conta do cliente</button>") : ""}`;
      if (t === "capa") return `${fSwitch("showRating", "Mostrar a nota da loja", { icon: "star", c: "var(--ros-gold)", yes: `Chip ★ ${String(S.w.reviews.avg).replace(".", ",")} na capa, a partir de ${c.ratingMinReviews} avaliações (o mínimo fica em Clientes › Avaliações).`, no: "A nota não aparece na capa." })}
        ${fSwitch("showDistance", "Mostrar a distância da filial", { icon: "pin", yes: "Aparece na troca de filial.", no: "Precisa da localização da filial (aba Entregas)." })}
        ${fSwitch("showBranchSwitcher", "Deixar trocar de filial", { icon: "store", yes: "A pílula 📍 abre a lista de filiais (com 2 ou mais publicadas).", no: "O cliente fica nesta filial." })}`;
      return `<span class="sectitle">Quando o cliente toca num produto ${stChip("productVariant")}</span>${fChoice("productVariant", [["PAGE", "Página inteira", "Foto grande e detalhes em tela cheia.", big("PAGE")], ["DRAWER", "Painel por cima", "Abre por cima do cardápio, sem sair dele.", big("DRAWER")]], { label: "Como o produto abre" })}`;
    }, foot: () => footSimple() },
  meio: { area: "vitrine", title: "Meio a meio", q: "Como montar meio a meio?", icon: "pizza", where: "“Monte sua travessa”", pv: () => "home", scroll: () => "sf-rail",
    body: () => `<div class="meiohead"><span style="background:url('${P.tilapia.img}') left/50% 100% no-repeat, url('${P.salmao.img}') right/50% 100% no-repeat"></span>
        <div><h4>Pizza, travessa e montagem meio a meio</h4><p class="f__hint">As metades, fotos e preços são os do seu cardápio. Hoje: <b>8 produtos montáveis</b>.</p></div></div>
      <ol class="howto">${["No Cardápio, crie os grupos de opções: Tamanho, Metades e acompanhamentos.", "Em cada tamanho, informe o acréscimo ao preço-base e o multiplicador dos sabores.", "No produto, escolha “Montar meio a meio” e vincule os grupos."].map((s, i) => `<li><b>${i + 1}</b><span>${s}</span></li>`).join("")}</ol>
      <button class="btn btn--primary" data-act="noop" style="align-self:flex-start">${ic("utensils")}Configurar no Cardápio${ic("right")}</button>`,
    foot: () => `<div class="hint">${ic("info")}<span>Nada para salvar aqui: é um atalho para o Cardápio.</span></div><button class="btn" data-act="close">Concluir</button>` },

  /* ───────────── Pedidos e entrega ───────────── */
  recebe: { area: "pedidos", title: "Como o cliente recebe", q: "Como o pedido chega ao cliente?", icon: "package", where: "o seletor Retirada / Entrega / Na mesa", pv: () => "home", scroll: () => "sf-modes",
    body: () => `${recebeChoices(false)}${recebeDetails()}
        ${fSwitch("autoAccept", "Aceitar pedidos sozinho", { icon: "zap", c: "var(--ros-cat-5)", yes: `Confirma na hora, até ${S.cfg.autoAcceptHourlyCap} por hora. Se o preço mudou ou faltou item, volta para a sua fila.`, no: "Você aceita cada pedido na tela de Pedidos." })}
        ${S.cfg.acceptsDelivery ? note(S.w.deliveryZonesReady ? "" : "warn", "map", S.w.deliveryZonesReady ? "Localização e zonas de entrega prontas · a taxa é calculada no endereço. <button class='linkbtn' data-act='noop'>Abrir Entregas</button>" : "Falta a localização da filial: sem ela o servidor recusa a entrega. <button class='linkbtn' data-act='noop'>Abrir Entregas</button>") : ""}`,
    foot: () => footSimple() },
  horarios: { area: "pedidos", title: "Horários", q: "Quando você atende?", icon: "clock", where: "“Aberto agora” / “Fechado” na capa", tabs: [["semana", "Semana"], ["datas", "Datas especiais"], ["pausa", "Pausa"]], pv: () => "home", scroll: () => null,
    body: (t) => {
      if (t === "pausa") return pauseBlock();
      if (t === "datas") { const d = ensureDraft("exc", () => ({ date: "2026-11-15", closed: true, opens: "11:00", closes: "18:00", note: "Proclamação da República" }));
        return `<span class="sectitle">Próximas datas</span><div class="list">${S.w.hours.exceptions.map((e) => `<div class="li"><span class="datechip"><b>${e.date.slice(8)}</b>${["", "jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"][+e.date.slice(5, 7)]}</span><div class="li__t"><b>${esc(e.note)}</b><small>${e.closed ? "Fechado o dia todo" : `Abre ${e.opens} – ${e.closes}`}</small></div><div class="li__acts"><button class="btn btn--sm btn--ghost btn--icon" data-act="exc-del" data-v="${e.date}" aria-label="Remover ${esc(e.note)}">${ic("trash")}</button></div></div>`).join("")}</div>
          <span class="sectitle">Nova data</span><div class="row2">${dText("exc.date", "Dia", { itype: "date" })}${dText("exc.note", "Anotação", { max: 120, ph: "Ex.: Feriado" })}</div>
          ${dSeg("exc.closed", "", [[true, "Fechado o dia todo"], [false, "Abre em horário diferente"]])}
          ${!d.closed ? `<div class="row2">${dText("exc.opens", "Abre", { itype: "time" })}${dText("exc.closes", "Fecha", { itype: "time" })}</div>` : ""}`; }
      return weekTimeline();
    },
    foot: (t) => t === "pausa" ? footSimple() : t === "datas" ? footDraft("exc", "Adicionar data") : footDraft("hours", "Salvar semana") },
  tempos: { area: "pedidos", title: "Tempos e valores", q: "Quanto tempo e quanto custa?", icon: "hourglass", where: "o chip de tempo, a sacola e o aviso", tabs: [["preparo", "Tempo de preparo"], ["minimo", "Pedido mínimo"], ["frete", "Frete grátis"]],
    pv: (t) => t === "preparo" ? "home" : "cart",
    body: (t) => {
      const c = S.cfg;
      if (t === "minimo") return `${fMoney("minOrderCents", "Pedido mínimo", { hint: "R$ 0,00 = sem mínimo. Abaixo dele, a sacola avisa e não deixa finalizar." })}`;
      if (t === "frete") { ensureDraft("free", () => ({ above: c.freeDeliveryAboveCents }));
        return `${dText("free.above", "Frete grátis a partir de", { type: "money", pre: "R$", mono: true, inputmode: "decimal", hint: "Vazio = desligado. R$ 0,00 = toda entrega sai grátis. Vale só para Entrega." })}
          ${note("", "info", "Cria (ou atualiza) um cupom automático de frete grátis. Quando não há aviso do dia, a loja mostra “Entrega grátis acima de R$ X nesta filial”.")}
          ${c.freeDeliveryAboveCents != null ? `<button class="btn btn--sm" data-act="free-off" style="align-self:flex-start">${ic("x")}Desligar frete grátis</button>` : ""}`; }
      return `<div class="f"><div class="f__top"><span class="lbl">Tempo de preparo</span>${stChip("prepMinutesMin")}</div>
        <div class="bigval" data-prepval>${c.prepMinutesMin}–${c.prepMinutesMax}<small>min</small></div>
        <div class="dual"><div class="dual__track"></div><div class="dual__fill" data-dualfill style="left:${c.prepMinutesMin / 120 * 100}%;right:${100 - c.prepMinutesMax / 120 * 100}%"></div>
          <input type="range" min="1" max="120" value="${c.prepMinutesMin}" data-range="prepMinutesMin" aria-label="Tempo mínimo"><input type="range" min="1" max="120" value="${c.prepMinutesMax}" data-range="prepMinutesMax" aria-label="Tempo máximo"></div>
        <div class="f__hint">O mínimo e o máximo viajam juntos. É o chip ⏱ da capa e a previsão do pedido.</div></div>
        ${fNum("deliveryExtraMinutes", "Minutos a mais na entrega", { suf: "min", hint: `Previsão da entrega = preparo + ${c.deliveryExtraMinutes} min.` })}`;
    }, foot: (t) => t === "frete" ? footDraft("free", "Salvar frete grátis") : footSimple() },
  mesas: { area: "pedidos", title: "Mesas e QR", q: "De qual mesa veio o pedido?", icon: "qr", where: "o pedido feito na mesa", pv: () => "table", scroll: () => "sf-table",
    body: () => { const w = S.w, per = 4, pg = S.ui.tablePage, list = w.tables.slice(pg * per, pg * per + per);
      return `${fSwitch("acceptsTable", "Aceitar pedido na mesa", { icon: "utensils", c: "var(--ros-cat-2)", yes: "Quem lê o QR pede direto para a mesa — liga com o Salão e o app do garçom.", no: "Os QR impressos abrem a loja sem a opção Na mesa.", confirm: CONFIRMS.acceptsTable })}
        <div class="listhead"><span class="sectitle">${w.tables.filter((t) => t.qr).length} com QR · ${w.tables.filter((t) => !t.qr).length} sem QR</span><span class="pager"><span>Mesas ${pg * per + 1}–${Math.min(w.tables.length, pg * per + per)} de ${w.tables.length}</span><button class="btn btn--sm btn--icon" data-act="tpage" data-v="-1" ${pg ? "" : "disabled"} aria-label="Anteriores">${ic("left")}</button><button class="btn btn--sm btn--icon" data-act="tpage" data-v="1" ${(pg + 1) * per < w.tables.length ? "" : "disabled"} aria-label="Próximas">${ic("right")}</button></span></div>
        <div class="list">${list.map((t) => S.ui.confirm === "qr" + t.n ? `<div class="confirm confirm--warn"><b>${ic("alert")}Substituir o QR da Mesa ${t.n}?</b><p>As folhas antigas desta mesa param de funcionar na hora. Imprima a nova antes de trocar.</p><div class="confirm__row"><button class="btn btn--sm btn--danger" data-act="qr-replace" data-v="${t.n}">Substituir QR</button><button class="btn btn--sm" data-act="confirm-keep">Manter o atual</button></div></div>`
          : `<div class="li"><span class="qrthumb">${t.qr ? qrSvg("https://" + STORE_ORIGIN + (S.cfg.slug || "") + "/m/" + t.n + "x7k") : ic("qr")}</span><div class="li__t"><b>Mesa ${t.n}</b><small>${t.qr ? "QR ativo desde " + t.since : "Sem QR — não dá para pedir por esta mesa"}</small></div>
          <div class="li__acts">${t.qr ? `<button class="btn btn--sm" data-act="noop">${ic("printer")}Imprimir</button><button class="btn btn--sm btn--ghost" data-act="ask" data-v="qr${t.n}">Substituir</button>` : `<button class="btn btn--sm btn--primary" data-act="qr-issue" data-v="${t.n}">${ic("qr")}Emitir QR</button>`}</div></div>`).join("")}</div>
        ${String(S.ui.confirm || "").startsWith("qr") ? "" : `<div class="lockline">${ic("lock")}O código da mesa aparece uma vez e some em 5 minutos ou ao imprimir.</div>`}`; },
    foot: () => footSimple() },
  acompanhamento: { area: "pedidos", title: "Acompanhamento do pedido", q: "O que o cliente vê depois de pedir?", icon: "route", where: "a tela do pedido", tabs: [["mostrar", "O que mostrar"], ["mapa", "Mapa"]], pv: () => "track",
    body: (t) => t === "mapa"
      ? `${fSwitch("trackingShowsMap", "Mostrar o mapa do entregador", { icon: "map", yes: "Depende do serviço de mapas e do consentimento do entregador.", no: "O cliente vê só a linha do tempo." })}
        ${fNum("trackingMapMonthlyCap", "Limite de consultas ao mapa por mês", { hint: "0 desliga. Ao estourar, o mapa some e o pedido segue normal." })}
        <div class="f"><span class="lbl">Uso deste mês</span><div class="meter meter--lg"><i style="--w:31%"></i></div><span class="f__hint">620 de ${S.cfg.trackingMapMonthlyCap} consultas</span></div>`
      : `${fSwitch("trackingShowsItems", "Mostrar os itens do pedido", { icon: "receipt", yes: "O cliente confere o que pediu.", no: "Só o status aparece." })}
        ${fSwitch("trackingShowsCourier", "Mostrar o nome do entregador", { icon: "bike", yes: "Nome e veículo quando sai para entrega.", no: "O entregador não é identificado." })}`,
    foot: () => footSimple() },

  /* ───────────── Pagamentos (same keys and routes as today — nothing about charging changes) ───────────── */
  pix: { area: "pagamentos", title: "Pix pelo site", q: "O cliente paga com Pix pelo site?", icon: "pix", where: "a etapa de pagamento", pv: () => "payment", scroll: () => "sf-pay",
    body: () => { const c = S.cfg, s = payStatus("pix");
      const zeroAsk = S.ui.confirm === "prepayZero";
      return `<div class="statusline">${payPill("pix")}<span class="f__hint">${s.why || "Lido da loja publicada às 19:41."}</span></div>
        ${fSeg("onlinePixMode", "Como o Pix aparece", [["DISABLED", "Não aceitar"], ["OFFERED", "Oferecer"], ["REQUIRED_ABOVE", "Exigir acima de"]], { hint: c.onlinePixMode === "OFFERED" ? "Pix aparece como opção, junto com as outras formas." : c.onlinePixMode === "DISABLED" ? "O cliente não vê Pix pelo site. Perde quem paga antes." : "Acima do valor, só Pix: pagar na porta some." })}
        ${c.onlinePixMode === "REQUIRED_ABOVE" ? (zeroAsk ? `<div class="confirm"><b>${ic("alert")}Exigir Pix acima de R$ 0,00?</b><p>Isso vira <b>só pagamento online</b>: dinheiro, cartão na porta e vale-refeição somem da loja.</p><div class="confirm__row"><button class="btn btn--sm btn--danger" data-act="prepay-zero-yes">Sim, só online</button><button class="btn btn--sm" data-act="prepay-zero-no">Voltar</button></div></div>` : fMoney("prepayAboveCents", "Exigir Pix acima de", { hint: "Ex.: R$ 150,00. Pedidos maiores só fecham com Pix." })) : ""}
        <div class="lockline">${ic("lock")}O pedido pago online só vai para a cozinha depois do pagamento.</div>
        ${note("", "landmark", "O Pix cai na conta Mercado Pago da filial (Pagamentos › Conta que recebe), não na gaveta do caixa.")}`; },
    foot: () => footSimple() },
  cartao: { area: "pagamentos", title: "Cartão pelo site", q: "O cliente paga com cartão pelo site?", icon: "card", where: "a etapa de pagamento", tabs: [["cartao", "Cartão"], ["parcelas", "Parcelas"]], pv: () => "payment", scroll: () => "sf-pay",
    body: (t) => { const c = S.cfg;
      if (t === "parcelas") return `<div class="f"><div class="f__top"><span class="lbl">Parcelar em até</span>${stChip("cardMaxInstallments")}</div><div class="steprow"><div class="stepper"><button data-act="step" data-k="cardMaxInstallments" data-v="-1" aria-label="Menos uma parcela">−</button><output>${c.cardMaxInstallments}x</output><button data-act="step" data-k="cardMaxInstallments" data-v="1" aria-label="Mais uma parcela">+</button></div><span class="f__hint">1x = só à vista · até 12x</span></div></div>
        ${fMoney("cardMinInstallmentCents", "Valor mínimo de cada parcela", { hint: "Parcela menor que isso não aparece. R$ 0,00 = sem piso." })}
        <div class="note">${ic("card")}<div>Num pedido de <b>R$ 120,00</b> o cliente vê: ${Array.from({ length: c.cardMaxInstallments }, (_, i) => i + 1).filter((n) => 12000 / n >= c.cardMinInstallmentCents).map((n) => `<span class="mono">${n}x ${brl(Math.round(12000 / n))}</span>`).join(" · ")}</div></div>`;
      return `${fSwitch("acceptsOnlineCard", "Aceitar cartão de crédito pelo site", { icon: "card", c: "var(--ros-cat-5)", yes: "Formulário de cartão com verificação do banco.", no: "Perde quem quer pagar antes com cartão.", badge: " " + payPill("card") })}
        ${note(S.w.mp.cardReady ? "ok" : "warn", S.w.mp.cardReady ? "check" : "alert", S.w.mp.cardReady ? "<b>Conta Mercado Pago com cartão pronto.</b> Liberação na plataforma: ligada." : "O cartão da conta Mercado Pago ainda não está pronto: fica <b>Aguardando liberação</b>.")}
        <div class="lockline">${ic("lock")}O pedido pago online só vai para a cozinha depois do pagamento.</div>`; },
    foot: () => footSimple() },
  entrega: { area: "pagamentos", title: "Pagamento na entrega", q: "Como o cliente paga na porta?", icon: "banknote", where: "a etapa de pagamento", pv: () => "payment", scroll: () => "sf-pay",
    body: () => `${fSwitch("acceptsCashOnDelivery", "Dinheiro", { icon: "banknote", badge: " " + payPill("cash"), yes: `“Troco para quanto?” até ${brl(S.cfg.maxChangeCents)} (freio em Avançado).`, no: "Perde quem só tem dinheiro." })}
      ${fSwitch("acceptsCardOnDelivery", "Cartão na entrega (maquininha)", { icon: "card", badge: " " + payPill("cardDel"), yes: "O entregador leva a maquininha.", no: "Perde quem quer pagar com cartão na porta." })}
      ${fSwitch("acceptsDebitOnDelivery", "Débito na maquininha", { icon: "card", badge: ` <span class="pill">Só informativo</span>`, yes: "Mostra “crédito e débito” no cartão na entrega.", no: "Mostra só crédito." })}
      ${fSwitch("acceptsPixOnDelivery", "Pix na entrega", { icon: "pix", badge: " " + payPill("pixDel"), yes: "O cliente paga com Pix na porta.", no: "Pix só pelo site (se ligado)." })}
      ${fSwitch("acceptsVoucher", "Vale-refeição", { icon: "voucher", badge: " " + payPill("voucher"), yes: "Sodexo, Alelo, VR e Ticket na maquininha.", no: "Perde quem paga com vale." })}`,
    foot: () => footSimple() },
  contamp: { area: "pagamentos", title: "Conta que recebe", q: "Onde cai o dinheiro do site?", icon: "landmark", where: "Pix e cartão pelo site", pv: () => "payment",
    body: () => { const m = S.w.mp;
      return `<div class="mphead"><span class="payvis__ic payvis__ic--mp payvis__ic--lg">MP</span><div><h4>Mercado Pago</h4><div class="f__hint">${esc(m.account)}</div></div></div>
        <table class="dtable"><tbody><tr><td>Conta</td><td>${m.linked ? okPill("Vinculada") : badPill("Não vinculada")}</td></tr><tr><td>Cartão</td><td>${m.cardReady ? okPill("Pronto") : warnPill("Pendente")}</td></tr><tr><td>Autorização</td><td>${warnPill("Renovar em " + m.renewDays + " dias")}</td></tr></tbody></table>
        ${note("", "info", "Pix e cartão pelo site caem nesta conta, não na gaveta do caixa. A conta é cuidada na aba <b>Recebimento</b> — aqui só mostramos o estado.")}
        <button class="btn btn--primary" data-act="noop" style="align-self:flex-start">${ic("landmark")}Abrir Recebimento${ic("right")}</button>`; },
    foot: () => `<div class="hint">${ic("lock")}<span>Somente leitura: nada de pagamento muda aqui.</span></div><button class="btn" data-act="close">Concluir</button>` },

  /* ───────────── Clientes e promoções ───────────── */
  cupons: { area: "clientes", title: "Cupons", q: "Que descontos existem?", icon: "ticket", where: "a aba Cupons e a sacola", pv: () => S.ui.sub ? "cart" : "coupons",
    tabs: () => S.ui.sub ? [["desconto", "Desconto"], ["quem", "Quem pode usar"], ["vitrine", "Na vitrine"], ["quando", "Quando"]] : [["lista", "Cupons"], ["uso", "Uso"]],
    body: (t) => S.ui.sub ? couponEditor(t) : t === "uso" ? couponUse() : couponList(), foot: () => S.ui.sub ? footDraft("coupon", "Salvar cupom") : `<div class="hint">${ic("info")}<span>Pausar e encerrar pedem confirmação no próprio cupom.</span></div><button class="btn" data-act="close">Concluir</button>` },
  boasvindas: { area: "clientes", title: "Presente de boas-vindas", q: "Quem ganha o presente da primeira visita?", icon: "gift", where: "o pop-up do visitante novo, a aba Cupons e a sacola",
    tabs: [["presente", "O presente"], ["regra", "Quem ganha"], ["porque", "Por que não ganhou"], ["testar", "Testar como cliente novo"]],
    pv: (t) => t === "testar" ? ({ popup: "welcome", sacola: "cart", receber: "checkout", conta: "gate", pagar: "payment", enviar: "sent" }[S.ui.welcomeStep] || "welcome") : t === "porque" ? "cart" : "welcome",
    scroll: (t) => t === "testar" && S.ui.welcomeStep === "sacola" ? "sf-coupon" : null,
    body: (t) => welcomeBody(t), foot: (t) => footSimple() },
  clube: { area: "clientes", title: "Clube de pontos", q: "Como os pontos viram prêmio?", extraFoot: (t) => t === "banner" && !S.ui.discard ? `<button class="btn btn--sm btn--ghost" data-act="teaser-reset">${ic("refresh")}Usar visual padrão</button>` : "", icon: "award", where: "Conta › Clube e o banner no meio do cardápio", tabs: [["programa", "Programa"], ["niveis", "Níveis"], ["recompensas", "Recompensas"], ["banner", "Banner no cardápio"]],
    pv: (t) => t === "banner" ? "home" : "account", scroll: (t) => t === "banner" ? "sf-club" : null,
    body: (t) => clubBody(t), foot: (t) => t === "banner" ? footDraft("teaser", "Salvar banner") : t === "programa" ? footDraft("loyalty", "Salvar programa") : t === "niveis" ? footDraft("levels", "Salvar níveis") : S.drafts.reward ? `<button class="btn btn--ghost btn--sm" data-act="reward-back">${ic("left")}Todas</button>` + footDraft("reward", "Salvar recompensa") : `<div class="hint">${ic("info")}<span>Cada recompensa é um produto do cardápio e salva pelo botão dentro dela.</span></div><button class="btn" data-act="close">Concluir</button>` },
  avaliacoes: { area: "clientes", title: "Avaliações", q: "O que os clientes acharam?", icon: "star", where: "“Avaliar pedido”, depois da entrega", tabs: [["config", "Configurar"], ["recebidas", "Recebidas"]], pv: () => "rate",
    body: (t) => { const r = S.w.reviews, c = S.cfg;
      if (t === "recebidas") { const per = 3, pg = S.ui.reviewPage, list = r.list.slice(pg * per, pg * per + per);
        return `<div class="revsum"><div class="revsum__avg"><b>${String(r.avg).replace(".", ",")}</b><div class="stars">${ic("star").repeat(5)}</div><div class="f__hint">${r.count} avaliações · 30 dias</div></div>
          <div class="bars">${[5, 4, 3, 2, 1].map((n, i) => `<div><span>${n}</span><i style="--w:${r.dist[i] / r.count * 100}%"></i><span>${r.dist[i]}</span></div>`).join("")}</div></div>
          <div class="tagcloud">${r.tags.map(([t, n, bad]) => `<span class="tagc ${bad ? "tagc--bad" : ""}">${t}<span>${n}</span></span>`).join("")}</div>
          <div class="listhead"><span class="sectitle">Últimas</span><span class="pager"><span>${pg * per + 1}–${Math.min(r.list.length, pg * per + per)} de ${r.list.length}</span><button class="btn btn--sm btn--icon" data-act="rpage" data-v="-1" ${pg ? "" : "disabled"} aria-label="Anteriores">${ic("left")}</button><button class="btn btn--sm btn--icon" data-act="rpage" data-v="1" ${(pg + 1) * per < r.list.length ? "" : "disabled"} aria-label="Próximas">${ic("right")}</button></span></div>
          <div class="list">${list.map((x) => `<div class="li li--top"><span class="revnote">${x.n}★</span><div class="li__t li__t--wrap"><b>${x.text ? "“" + esc(x.text) + "”" : "Sem comentário"}</b><small>${x.code} · ${x.when} · ${x.tags.join(", ")}</small></div></div>`).join("")}</div>`; }
      return `${fSwitch("reviewsEnabled", "Receber avaliações", { icon: "star", c: "var(--ros-gold)", yes: "Depois da entrega o cliente vê “Como foi seu pedido?”.", no: "Ninguém é convidado a avaliar." })}
        <div class="row2">${fNum("reviewWindowDays", "Dias para avaliar", { suf: "dias", hint: "1 a 30. Depois disso o convite some." })}${fNum("ratingMinReviews", "Mostrar a nota a partir de", { suf: "aval.", hint: "Antes disso o chip ★ não aparece." })}</div>
        ${note("", "star", `A nota aparece na capa quando “Mostrar a nota” está ligado em Cardápio na loja › Jeito de mostrar (hoje: <b>${c.showRating ? "ligado" : "desligado"}</b>).`)}
        ${S.w.loyalty.enabled ? note("", "award", `Quem avalia ganha <b>${S.w.loyalty.ratingBonusPoints} pontos</b> no Clube.`) : ""}`; },
    foot: () => footSimple() },
  contacliente: { area: "clientes", title: "Conta do cliente", q: "O cliente precisa de conta?", icon: "user", where: "a Conta e a finalização", pv: () => "gate",
    body: () => { const c = S.cfg, w = S.w, blocked = c.requireCustomerAccountBeforePayment && !w.caps.customerLogin;
      return `<div class="statusline">${!c.customerLoginEnabled ? offPill("Desligada") : w.caps.customerLogin ? okPill("Disponível · telefone e senha") : badPill("Indisponível")}<span class="f__hint">${w.caps.customerLogin ? "Conferido na loja publicada." : ""}</span></div>
        ${blocked ? note("bad", "alert", "<b>Conta exigida, mas indisponível:</b> novos pedidos estão bloqueados até o acesso funcionar ou você desligar a exigência.") : ""}
        ${fSwitch("customerLoginEnabled", "Permitir conta do cliente", { icon: "user", c: "var(--ros-cat-6)", yes: "Telefone + senha (mínimo 5 caracteres). Pedidos, endereços e pontos ficam na conta.", no: c.requireCustomerAccountBeforePayment ? "Desligue antes “Exigir conta”." : "O cliente pede como visitante." })}
        ${fSwitch("requireCustomerAccountBeforePayment", "Exigir conta para pedir", { icon: "lock", c: "var(--ros-cat-6)", yes: "<b>Todo pedido</b> para na finalização até entrar ou criar conta — inclusive dinheiro e mesa. Força a finalização por etapas e muda a regra do presente de boas-vindas.", no: "Visitante também pede; a conta é opcional." })}
        ${fSwitch("customerSavedCardsEnabled", "Cartões salvos", { icon: "card", c: "var(--ros-cat-6)", yes: "O cliente confirma o e-mail e salva o cartão para a próxima.", no: "Digita o cartão a cada pedido." })}
        <div class="lockline">${ic("sms")}Código por SMS desligado (sem provedor) — limite guardado em Avançado.</div>`; },
    foot: () => footSimple() },
  privacidade: { area: "clientes", title: "Privacidade (LGPD)", q: "Um cliente pediu os dados dele?", icon: "finger", where: "o atendimento ao titular dos dados", pv: () => "account",
    body: () => { const r = S.ui.lgpd;
      return `${note("", "info", "Use quando um cliente pedir os dados dele ou quiser apagar a conta. A busca é pelo <b>telefone exato</b>.")}
        <div class="f"><label class="lbl" for="lgpd-phone">Telefone do cliente</label><div class="inlinebtn"><div class="inp"><input id="lgpd-phone" inputmode="tel" value="${r ? "(15) 98877-1020" : ""}" placeholder="(15) 9____-____" class="mono"></div><button class="btn btn--primary" data-act="lgpd-search">${ic("search")}Buscar</button></div></div>
        ${r ? `<div class="li"><span class="avatar">MS</span><div class="li__t"><b>Marina S.</b><small>4 pedidos · cliente desde 08/2026 · 320 pontos</small></div></div>
          ${S.ui.confirm === "revoke" ? `<div class="confirm confirm--warn"><b>${ic("alert")}Encerrar as sessões da Marina?</b><p>Ela sai de todos os aparelhos e precisa entrar de novo.</p><div class="confirm__row"><button class="btn btn--sm btn--danger" data-act="confirm-keep">Encerrar sessões</button><button class="btn btn--sm" data-act="confirm-keep">Voltar</button></div></div>`
            : S.ui.confirm === "erase" ? `<div class="confirm"><b>${ic("alert")}Apagar os dados da Marina?</b><p>Não tem volta. Os pedidos ficam para o caixa, sem nome e telefone. Para confirmar, digite os 4 últimos dígitos e o motivo.</p><div class="row2"><div class="inp"><input placeholder="4 últimos dígitos" class="mono" maxlength="4" aria-label="4 últimos dígitos do telefone"></div><div class="inp"><input placeholder="Motivo (3 a 280 letras)" aria-label="Motivo"></div></div><div class="confirm__row"><button class="btn btn--sm btn--danger" data-act="confirm-keep">Apagar dados</button><button class="btn btn--sm" data-act="confirm-keep">Voltar</button></div></div>`
            : `<div class="row3"><button class="btn" data-act="noop">${ic("download")}Exportar</button><button class="btn" data-act="ask" data-v="revoke">${ic("lock")}Encerrar sessões</button><button class="btn btn--dangertext" data-act="ask" data-v="erase">${ic("trash")}Apagar dados</button></div>`}` : ""}`; },
    foot: () => `<div class="hint">${ic("lock")}<span>Precisa da permissão de gerenciar clientes.</span></div><button class="btn" data-act="close">Concluir</button>` },

  /* ───────────── Avançado ───────────── */
  endereco: { area: "avancado", title: "Endereço do link", q: "Qual é o endereço da loja?", icon: "link", where: "o link e o QR da loja", tabs: [["endereco", "Endereço"], ["anteriores", "Anteriores"]], pv: () => "home",
    body: (t) => {
      if (t === "anteriores") return `<div class="list">${S.cfg.retiredSlugs.map((s) => `<div class="li"><span class="li__thumb li__thumb--sq">${ic("route")}</span><div class="li__t"><b class="mono">${STORE_ORIGIN}${s}</b><small>Redireciona para /${S.cfg.slug} · reservado para esta filial</small></div></div>`).join("") || `<div class="empty"><span class="empty__art">${ic("route")}</span>Nenhum endereço anterior.</div>`}</div>`;
      const d = ensureDraft("slug", () => ({ slug: S.cfg.slug || "" })), norm = (d.slug || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/\s+/g, "-").replace(/[^a-z0-9-]/g, "");
      const ok = /^[a-z0-9][a-z0-9-]{1,48}[a-z0-9]$/.test(norm);
      return `${S.cfg.slug ? `<div class="f"><span class="lbl">Endereço atual</span><span class="urlpill urlpill--lg"><span>${STORE_ORIGIN}<b>${esc(S.cfg.slug)}</b></span></span></div>` : ""}
        ${dText("slug.slug", S.cfg.slug ? "Novo endereço" : "Escolha o endereço", { max: 50, mono: true, ph: "ex.: fishop-centro", hint: `Fica assim: <b class="mono">${STORE_ORIGIN}${esc(norm || "…")}</b> ${norm && !ok ? '<span class="is-bad">· use 3 a 50 letras, números ou hífen</span>' : ""}` })}
        ${S.ui.confirm === "slug" ? `<div class="confirm"><b>${ic("alert")}Trocar para /${esc(norm)} para sempre?</b><p>${S.cfg.slug ? `O endereço /${esc(S.cfg.slug)} passa a redirecionar e fica reservado. Os QR impressos continuam funcionando pelo redirecionamento.` : "Este vira o link e o QR da sua loja."}</p><div class="confirm__row"><button class="btn btn--sm btn--danger" data-act="slug-yes">${S.cfg.slug ? "Trocar endereço" : "Usar este endereço"}</button><button class="btn btn--sm" data-act="confirm-keep">Voltar</button></div></div>` : ""}
        ${S.cfg.slug ? note("warn", "alert", "Trocar é <b>irreversível</b>: o endereço antigo redireciona e não pode ser usado por outra loja.") : note("", "info", "Use o nome da loja e do bairro, sem acento. Ex.: <b class='mono'>fishop-centro</b>.")}`;
    }, foot: (t) => t === "anteriores" ? footSimple() : (S.ui.discard ? footDraft("slug", "") : `<div class="hint">${draftDirty("slug") ? `<span class="st st--dirty">Não salvo</span>` : `<span>Nada mudou ainda. Pede confirmação antes de trocar.</span>`}</div>${draftDirty("slug") ? `<button class="btn btn--ghost" data-act="discard-draft" data-id="slug">Descartar</button>` : ""}<button class="btn btn--primary" data-act="ask" data-v="slug" ${draftDirty("slug") ? "" : "disabled"}>${S.cfg.slug ? "Trocar endereço" : "Usar este endereço"}</button>`) },
  protecao: { area: "avancado", title: "Proteção do link", q: "Quais freios seguram pedidos falsos?", icon: "shield", where: "os freios contra abuso", tabs: [["modo", "Modo defensivo"], ["hora", "Pedidos por hora"], ["dinheiro", "Dinheiro"], ["pedido", "Um pedido"], ["mapa", "Mapa"]], pv: () => "home",
    body: (t) => { const c = S.cfg, w = S.w;
      if (t === "hora") return `${fNum("hourlyCap", "Quantos pedidos por hora", { suf: "/h", hint: "0 desliga. Acima disso: “A loja recebeu muitos pedidos agora”." })}${fNum("autoAcceptHourlyCap", "Aceites automáticos por hora", { suf: "/h", hint: "Passou disso, o pedido cai na sua fila (não é recusado). Só vale com “aceitar sozinho” ligado." })}`;
      if (t === "dinheiro") return `${fMoney("hourlyValueCapCents", "Dinheiro em pedidos por hora", { hint: "R$ 0,00 desliga. Acima disso o próximo pedido é recusado." })}${fMoney("changeHourlyCapCents", "Troco por hora", { hint: "R$ 0,00 desliga. Acima: “Não garantimos troco agora”." })}`;
      if (t === "pedido") return `<div class="row2">${fMoney("maxOrderCents", "Valor máximo de um pedido", { hint: "Mínimo R$ 0,01 (zero não existe)." })}${fNum("maxItems", "Itens em um pedido", { suf: "itens", hint: "1 a 500 unidades." })}</div>${fMoney("maxChangeCents", "Troco máximo em um pedido", { hint: "R$ 0,00 = sem troco (não desliga)." })}`;
      if (t === "mapa") return `${fNum("quoteHourlyCap", "Consultas de endereço por hora", { suf: "/h", hint: "0 desliga. Sem taxa calculada não há entrega — a retirada segue." })}<div class="f"><span class="lbl">Agora</span><div class="meter meter--lg"><i style="--w:${w.quote.used / w.quote.limit * 100}%;background:var(--ros-cat-3)"></i></div><span class="f__hint">${w.quote.used} de ${w.quote.limit} nesta hora · renova em ${w.quote.resetMin} min</span></div>`;
      return `<div class="defhead ${defenseOn() ? "is-on" : ""}"><span>${ic("shield")}</span><div><h4>${defenseOn() ? "Modo defensivo aplicado" : "Freios normais"}</h4><p class="f__hint">${defenseOn() ? "10 pedidos/h · aceite manual · sem troco. A loja continua no ar." : "Para quando chegam pedidos falsos ou o troco começa a sumir."}</p></div></div>
        ${defenseOn() ? `<button class="btn" data-act="defense-off" style="align-self:flex-start">${ic("refresh")}Voltar aos freios anteriores</button><span class="f__hint">Retrato salvo neste aparelho às 19:40.</span>` : `<button class="btn btn--primary" data-act="defense-on" style="align-self:flex-start">${ic("shield")}Aplicar modo defensivo</button>`}
        ${note("", "info", "Aplica de uma vez: 10 pedidos por hora, aceitar sozinho desligado, troco zero e troco por hora zero. Os outros freios ficam nas abas ao lado.")}`; },
    foot: () => footSimple() },
  diagnostico: { area: "avancado", title: "Diagnóstico", q: "O que a loja oferece agora?", icon: "activity", where: "nada — é uma conferência", pv: () => "home",
    body: () => `<table class="dtable"><thead><tr><th>Item</th><th>Você configurou</th><th>O cliente recebe</th></tr></thead><tbody>${diagRows().map((r) => `<tr><td>${r[0]}</td><td>${r[1]}</td><td><span class="pill pill--${r[3] === "ok" ? "ok" : r[3] === "bad" ? "bad" : "warn"}">${r[2]}</span></td></tr>`).join("")}</tbody></table>
      <div class="lockline">${ic("refresh")}Lido da loja publicada às 19:41. <button class="linkbtn" data-act="recheck">Conferir de novo</button></div>`, foot: () => `<div class="hint">${ic("eye")}<span>Somente leitura.</span></div><button class="btn" data-act="close">Concluir</button>` },
  agendados: { area: "avancado", title: "Pedidos agendados", q: "Dá para agendar pedido?", icon: "calendar", where: "a loja fechada", pv: () => "home",
    body: () => { const on = S.cfg.scheduleEnabled;
      return `${note("warn", "info", "Você pediu para <b>tirar o agendamento</b> da loja (01/10). Fica desligado e guardado aqui — nada foi apagado.")}
        ${fSwitch("scheduleEnabled", "Aceitar pedidos agendados", { icon: "calendar", yes: "Com a loja fechada aparece “Peça já e agende”.", no: "A loja fechada não oferece agendar." })}
        <div class="row2 ${on ? "" : "is-dim"}">${fNum("scheduleMinLeadMinutes", "Antecedência mínima", { suf: "min", locked: !on })}${fNum("scheduleMaxDays", "Dias disponíveis", { suf: "dias", locked: !on })}${fNum("scheduleSlotMinutes", "Intervalo entre horários", { suf: "min", locked: !on })}${fNum("scheduleSlotCapacity", "Pedidos por horário", { hint: "0 = sem limite", locked: !on })}</div>`; },
    foot: () => footSimple() },
  sms: { area: "avancado", title: "Códigos por SMS", q: "Entrar com código por SMS?", icon: "sms", where: "a entrada na conta", pv: () => "gate",
    body: () => `${note("", "info", "O SMS está <b>desligado</b>: ainda não há provedor de SMS. A conta do cliente entra com telefone e senha.")}${fNum("otpHourlyCap", "Códigos por hora (quando ligar)", { suf: "/h", hint: "1 a 500. Guardado para o dia em que houver provedor." })}`, foot: () => footSimple() },
};

/* ── weekly hours as a 0–24 h timeline with a "now" marker; a tap on a day's bar opens that day in place (2 interactions from the board) ── */
function weekTimeline() {
  const wk = ensureDraft("hours", () => clone(S.w.hours.windows)), today = S.now.getDay(), nowPct = (S.now.getHours() * 60 + S.now.getMinutes()) / 1440 * 100;
  const o = storeOpen(), [olab, tone] = openLabel(o);
  const row = (d) => {
    const day = wk.find((x) => x.d === d), idx = wk.indexOf(day), open = S.ui.dayEdit === d;
    const bars = day.r.map(([a, b]) => { const s = toMin(a), e0 = toMin(b), e = e0 <= s ? 1440 : e0; return `<em style="left:${s / 1440 * 100}%;width:${(e - s) / 1440 * 100}%"></em>`; }).join("");
    const txt = day.r.length ? day.r.map((r) => r.join("–")).join(" · ") : "Fechado";
    if (!open) return `<button class="tl__row ${d === today ? "is-today" : ""}" data-act="day-edit" data-v="${d}" aria-label="${DAYS_LONG[d]}: ${txt}. Toque para mudar."><span class="tl__d">${d === today ? "<small>hoje</small>" : ""}${DAYS[d]}</span><span class="tl__track">${bars}${d === today ? `<u style="left:${nowPct}%"></u>` : ""}</span><span class="tl__txt mono ${day.r.length ? "" : "is-closed"}">${txt}</span>${ic("edit")}</button>`;
    return `<div class="tl__edit" role="group" aria-label="Horário de ${DAYS_LONG[d]}"><div class="tl__edith"><b>${DAYS_LONG[d][0].toUpperCase() + DAYS_LONG[d].slice(1)}</b><button class="linkbtn" data-act="copy-day" data-v="${d}">${ic("copy")}Usar em todos os dias</button><button class="btn btn--sm btn--ghost" data-act="day-edit" data-v="">${ic("check")}Pronto</button></div>
      <div class="ranges">${day.r.length ? day.r.map((r, i) => `<span class="range"><input data-d="hours.${idx}.r.${i}.0" value="${r[0]}" aria-label="${DAYS_LONG[d]} abre" inputmode="numeric" class="mono"><span>–</span><input data-d="hours.${idx}.r.${i}.1" value="${r[1]}" aria-label="${DAYS_LONG[d]} fecha" inputmode="numeric" class="mono"><button class="x" data-act="range-del" data-v="${d}:${i}" aria-label="Tirar a faixa ${r.join(" a ")}">${ic("x")}</button></span>`).join("") : `<span class="closedtag">Fechado o dia todo</span>`}
      <button class="btn btn--sm" data-act="range-add" data-v="${d}" ${day.r.length >= 3 ? "disabled" : ""}>${ic("plus")}${day.r.length ? "Outra faixa" : "Abrir neste dia"}</button>${day.r.length ? `<button class="btn btn--sm btn--ghost" data-act="day-close" data-v="${d}">Fechar o dia</button>` : ""}</div></div>`;
  };
  return `<div class="tl__head"><span class="pill pill--${tone}">${ic("clock")}${o.k === "open" ? "Aberta agora · até " + o.until : olab}</span><span class="f__hint">${ic("globe")} Horário de Brasília · fecha antes de abrir = passa da meia-noite</span></div>
    <div class="tl"><div class="tl__scale" aria-hidden="true"><span></span><span class="tl__ticks"><i style="left:0">0h</i><i style="left:25%">6h</i><i style="left:50%">12h</i><i style="left:75%">18h</i><i style="left:100%">24h</i></span><span></span><span></span></div>
    ${[1, 2, 3, 4, 5, 6, 0].map(row).join("")}</div>
    ${wk.some((d) => d.r.length) ? "" : note("warn", "alert", "Sem nenhum horário, a loja abre e fecha junto com o turno do caixa.")}`;
}

/* ── campaigns (banners & stories): list + editor ── */
function campaignList(kind) {
  const isB = kind === "banner", arr = isB ? S.w.banners : S.w.stories, max = isB ? 6 : 8, per = isMobile() ? 3 : 5, pg = S.ui[kind + "Page"] || 0, list = arr.slice(pg * per, pg * per + per);
  if (!arr.length) return `<div class="empty empty--big" style="--c:var(--ros-cat-1)"><span class="empty__art">${ic(isB ? "image" : "sparkles")}</span><b>Nenhum ${isB ? "banner" : "story"} ainda</b><span>${isB ? "Crie o primeiro: ele gira sozinho no carrossel." : "Crie o primeiro círculo, estilo Instagram."}</span><button class="btn btn--primary" data-act="new-${kind}">${ic("plus")}Criar ${isB ? "banner" : "story"}</button></div>`;
  return `<div class="listhead"><span class="sectitle">${arr.length} de ${max}</span>${arr.length > per ? `<span class="pager"><span>${pg * per + 1}–${Math.min(arr.length, pg * per + per)} de ${arr.length}</span><button class="btn btn--sm btn--icon" data-act="kpage" data-kind="${kind}" data-v="-1" ${pg ? "" : "disabled"} aria-label="Anteriores">${ic("left")}</button><button class="btn btn--sm btn--icon" data-act="kpage" data-kind="${kind}" data-v="1" ${(pg + 1) * per < arr.length ? "" : "disabled"} aria-label="Próximos">${ic("right")}</button></span>` : ""}<button class="btn btn--primary btn--sm" data-act="new-${kind}" ${arr.length >= max ? "disabled" : ""}>${ic("plus")}Novo ${isB ? "banner" : "story"}</button></div>
    <div class="list">${list.map((b) => { const i = arr.indexOf(b); return S.ui.confirm === "del-" + b.id ? `<div class="confirm"><b>${ic("alert")}Remover “${esc(b.title || b.label)}”?</b><p>Some da loja na hora. Pedidos existentes não mudam.</p><div class="confirm__row"><button class="btn btn--sm btn--danger" data-act="del-${kind}" data-v="${b.id}">Remover</button><button class="btn btn--sm" data-act="confirm-keep">Manter</button></div></div>` : `<div class="li">
      <span class="li__thumb ${isB ? "" : "li__thumb--round"}" style="background:${b.imageUrl ? `url('${b.imageUrl}') ${(b.focalX ?? .5) * 100}% ${(b.focalY ?? .5) * 100}%/cover` : artBg(b.art)}">${b.imageUrl ? "" : b.emoji}</span>
      <div class="li__t"><b>${esc(b.title || b.label)}</b><small>${campStatus(b)} · ${targetLabel(b)}</small></div>
      <div class="li__acts"><button class="btn btn--sm btn--ghost btn--icon" data-act="move" data-kind="${kind}" data-v="${b.id}:-1" ${i ? "" : "disabled"} aria-label="Subir ${esc(b.title || b.label)}">${ic("up")}</button><button class="btn btn--sm btn--ghost btn--icon" data-act="move" data-kind="${kind}" data-v="${b.id}:1" ${i < arr.length - 1 ? "" : "disabled"} aria-label="Descer ${esc(b.title || b.label)}">${ic("down")}</button><button class="btn btn--sm" data-act="edit-${kind}" data-v="${b.id}">Editar</button><button class="btn btn--sm btn--ghost btn--icon" data-act="ask" data-v="del-${b.id}" aria-label="Remover ${esc(b.title || b.label)}">${ic("trash")}</button></div></div>`; }).join("")}</div>`;
}
function campStatus(b) { return !b.active ? `<span class="is-warn">Pausado</span>` : b.startsAt && b.startsAt > NOW_ISO ? `<span class="is-info">Agendado ${b.startsAt.slice(8, 10)}/${b.startsAt.slice(5, 7)}</span>` : `<span class="is-ok">No ar</span>`; }
function targetLabel(b) { return { NONE: "sem ação", PRODUCT: "abre " + (P[b.ref]?.name || "produto"), CATEGORY: "abre " + (CATEGORIES.find((c) => c.id === b.ref)?.name || "categoria"), COUPON: "aplica " + b.ref, HALF: "monta meio a meio", SCREEN: "abre a tela " + b.ref }[b.target] || ""; }
function campaignEditor(kind, t) {
  const d = S.drafts[kind], isB = kind === "banner";
  if (t === "imagem") {
    const mode = d._mode || (d.imageUrl ? "photo" : "art");
    const mf = mediaField("img", "Foto", { shape: isB ? "banner" : "square", focal: isB, fx: d.focalX, fy: d.focalY, value: d.imageUrl, d: kind + ".imageUrl", hint: isB ? "Deitada (2,5 : 1). Arraste o alvo para o que mais importa — o recorte segue o alvo." : "Quadrada." });
    const segMode = `<div class="f"><div class="f__top"><span class="lbl">Fundo</span></div><div class="segf" role="radiogroup" aria-label="Fundo">${[["photo", "Foto", "image"], ["art", "Arte pronta", "sparkles"]].map(([v, tt, i]) => `<button role="radio" aria-checked="${v === mode}" data-act="campmode" data-kind="${kind}" data-v="${v}">${ic(i)}${tt}</button>`).join("")}</div></div>`;
    return `${segMode}
      ${mode === "photo" ? `${mf.area}${mf.bar}${mf.side}` : `<div class="f"><span class="lbl">Arte</span><div class="swatches" role="radiogroup" aria-label="Arte">${ARTS.map(([k, n, e]) => `<button class="swatch" role="radio" aria-checked="${d.art === k}" aria-label="${n}" title="${n}" data-dset="${kind}.art" data-v="${k}" style="background:var(--art-${k})">${e}</button>`).join("")}</div></div>
        <div class="row2">${dText(kind + ".emoji", "Desenho por cima", { max: 16, ph: "🔥" })}<div class="f"><span class="lbl">Nome da arte</span><div class="f__hint artname">${ARTS.find((a) => a[0] === d.art)?.[1] || ""}</div></div></div>`}`;
  }
  if (t === "toque") {
    const opts = isB ? [["NONE", "Sem ação"], ["PRODUCT", "Produto"], ["CATEGORY", "Categoria"], ["COUPON", "Cupom"], ["HALF", "Meio a meio"], ["SCREEN", "Tela da loja"]] : [["PRODUCT", "Produto"], ["CATEGORY", "Categoria"]];
    const items = d.target === "PRODUCT" ? PRODUCTS.map((p) => [p.id, p.name, p.img]) : d.target === "CATEGORY" ? CATEGORIES.map((c) => [c.id, c.name, c.img]) : d.target === "COUPON" ? S.w.coupons.filter((c) => c.active).map((c) => [c.code, c.code + " · " + (c.headline || ""), null]) : d.target === "SCREEN" ? [["Cupons", "Aba Cupons", null], ["Pedidos", "Meus pedidos", null]] : [];
    return `${dSeg(kind + ".target", isB ? "Ao tocar, abrir" : "Leva para", opts, { wrap: isB })}
      ${items.length ? `<div class="f"><div class="inp inp--pre"><span class="inp__pre">${ic("search")}</span><input placeholder="Buscar" aria-label="Buscar item"></div></div><div class="list">${items.slice(0, 3).map(([id, n, img]) => `<button class="li ${d.ref === id ? "is-picked" : ""}" role="radio" aria-checked="${d.ref === id}" data-dset="${kind}.ref" data-v="${id}">${img ? `<span class="li__thumb li__thumb--sq" style="background-image:url('${img}')"></span>` : `<span class="li__thumb li__thumb--sq">${ic("ticket")}</span>`}<span class="li__t"><b>${esc(n)}</b></span>${d.ref === id ? `<span class="okmark">${ic("check")}</span>` : ""}</button>`).join("")}</div>` : note("", "info", d.target === "HALF" ? "Abre “Monte sua travessa” direto." : "O banner só enfeita — tocar não faz nada.")}`;
  }
  if (t === "quando") return `${dSwitch(kind + ".active", "Ativo", { icon: "eye", yes: "Aparece dentro das datas abaixo.", no: "Pausado: some da loja até você religar." })}
      <div class="row2">${dText(kind + ".startsAt", "Começa", { itype: "datetime-local" })}${dText(kind + ".endsAt", "Termina", { itype: "datetime-local" })}</div><div class="f__hint">Vazio = sem data. O fim precisa ser depois do começo. Horário de Brasília.</div>`;
  return isB ? `<div class="sf sf--inline" style="${storeStyle()}" data-minibanner>${bannerHtml(d)}</div>
      ${dText("banner.eyebrow", "Chamada curta", { max: 24, ph: "SÓ HOJE" })}${dText("banner.title", "Título", { max: 40, req: true, ph: "Ex.: Traíra na brasa" })}${dText("banner.subtitle", "Subtítulo", { max: 60, ph: "Uma linha que convence" })}`
    : `<div class="storyedit"><span class="sdot" style="--s:84px"><span style="background:${d.imageUrl ? `url('${d.imageUrl}') center/cover` : artBg(d.art)}">${d.imageUrl ? "" : d.emoji}</span></span><div style="flex:1">${dText("story.label", "Rótulo", { max: 14, req: true, ph: "Ex.: Bebidas" })}</div></div>`;
}

/* ── coupons ── */
function cpnStatus(c) { if (!c.active) return ["warn", "Pausado"]; if (c.endsAt && c.endsAt < NOW_ISO) return ["off", "Vencido"]; if (c.startsAt && c.startsAt > NOW_ISO) return ["info", "Agendado"]; if (c.max && c.used >= c.max) return ["off", "Esgotado"]; return ["ok", "Ativo"]; }
function couponList() {
  const all = S.w.coupons, f = S.ui.couponFilter, per = 4, pg = S.ui.couponPage;
  const groups = { all: all, ok: all.filter((c) => cpnStatus(c)[0] === "ok"), warn: all.filter((c) => cpnStatus(c)[0] === "warn"), info: all.filter((c) => cpnStatus(c)[0] === "info"), off: all.filter((c) => cpnStatus(c)[0] === "off") };
  const list = groups[f].slice(pg * per, pg * per + per);
  return `${S.w.caps.coupon ? "" : note("bad", "alert", "<b>Cupons desligados na plataforma:</b> o cliente ainda não vê estes cupons — nem o de boas-vindas.")}
    <div class="listhead"><div class="fpills" role="group" aria-label="Filtrar cupons">${[["all", "Todos"], ["ok", "Ativos"], ["warn", "Pausados"], ["info", "Agendados"], ["off", "Vencidos"]].map(([k, t]) => `<button class="fpill" aria-pressed="${f === k}" data-act="cfilter" data-v="${k}">${t}<span>${groups[k].length}</span></button>`).join("")}</div><button class="btn btn--primary btn--sm" data-act="new-coupon">${ic("plus")}Novo</button></div>
    <div class="list">${list.map((c) => { const [k, t] = cpnStatus(c); return S.ui.confirm === "end-" + c.id ? `<div class="confirm"><b>${ic("alert")}Encerrar ${c.code} agora?</b><p>O limite vira ${c.used} (os usos já feitos) e o cupom para de valer na hora.</p><div class="confirm__row"><button class="btn btn--sm btn--danger" data-act="cpn-end" data-v="${c.id}">Encerrar agora</button><button class="btn btn--sm" data-act="confirm-keep">Manter</button></div></div>`
      : `<div class="cpn"><span class="cpn__off">${c.type === "PERCENT" ? c.pct + "%" : c.type === "AMOUNT" ? "R$" + c.amt / 100 : ic("truck")}<small>${c.type === "FREE" ? "FRETE" : "OFF"}</small></span>
        <span class="cpn__t"><b>${c.code}</b>${c.isWelcome ? ` <span class="pill pill--brand pill--xs">${ic("gift")}Boas-vindas</span>` : ""}<small>${c.min ? "a partir de " + brl(c.min) : "sem mínimo"} · ${c.used}${c.max ? " de " + c.max : ""} usos · ${c.isPublic ? "na vitrine" : "só com o código"}</small></span>
        <span class="cpn__r"><span class="pill pill--${k}">${t}</span><span class="cpn__acts"><button class="btn btn--sm btn--ghost" data-act="edit-coupon" data-v="${c.id}">Editar</button><button class="btn btn--sm btn--ghost" data-act="cpn-toggle" data-v="${c.id}">${c.active ? "Pausar" : "Reativar"}</button>${c.used ? `<button class="btn btn--sm btn--ghost btn--icon" data-act="ask" data-v="end-${c.id}" aria-label="Encerrar ${c.code} agora">${ic("x")}</button>` : ""}</span></span></div>`; }).join("") || `<div class="empty">Nenhum cupom neste filtro.</div>`}</div>
    <div class="pager"><span>Cupons ${groups[f].length ? pg * per + 1 : 0}–${Math.min(groups[f].length, pg * per + per)} de ${groups[f].length}</span><button class="btn btn--sm btn--icon" data-act="cpage" data-v="-1" ${pg ? "" : "disabled"} aria-label="Anteriores">${ic("left")}</button><button class="btn btn--sm btn--icon" data-act="cpage" data-v="1" ${(pg + 1) * per < groups[f].length ? "" : "disabled"} aria-label="Próximos">${ic("right")}</button></div>`;
}
function couponUse() {
  return `<div class="list">${S.w.coupons.slice(0, 5).map((c) => `<div class="li"><div class="li__t"><b class="mono">${c.code}</b><small>Último uso: ${c.lastUse} · registro confere com o contador</small></div><div class="usebar"><div class="meter"><i style="--w:${c.max ? Math.min(100, c.used / c.max * 100) : 30}%"></i></div><small class="f__hint">${c.used} de ${c.max || "∞"}</small></div></div>`).join("")}</div>
    <div class="srvline">${needsServer()}<span>Quantas vezes cada cupom foi <b>recusado</b> e por quê — não existe leitura disso hoje.</span></div>`;
}
function couponEditor(t) {
  const d = S.drafts.coupon;
  if (t === "quem") return `${dSwitch("coupon.firstOrderOnly", "Só no primeiro pedido", { icon: "gift", yes: "Recusa quem já pediu. Quem decide é o telefone digitado (e a conta, se houver) — não o aparelho.", no: "Vale para qualquer cliente." })}
      <div class="row2">${dText("coupon.perPhone", "Usos por telefone", { type: "int", suf: "vezes", mono: true, hint: "1 = vira “primeira compra”. 0 = ilimitado." })}${dText("coupon.max", "Limite total de usos", { type: "int", mono: true, hint: "0 = sem limite." })}</div>
      <div class="row2">${dSwitch("coupon.pickup", "Vale na retirada", { flat: true })}${dSwitch("coupon.delivery", "Vale na entrega", { flat: true })}</div>`;
  if (t === "vitrine") { const req = [["Chamada", !!d.headline], ["Data de fim", !!d.endsAt], ["Limite total maior que 0", d.max > 0], ["Pelo menos 1 uso por telefone", d.perPhone >= 1]];
    return `${dSwitch("coupon.isPublic", "Mostrar na aba Cupons", { icon: "eye", yes: "Qualquer visitante vê e toca para usar.", no: "Só vale para quem digitar o código." })}
      ${dText("coupon.headline", "Chamada", { max: 48, ph: "30% OFF no primeiro pedido" })}${dText("coupon.description", "Descrição", { max: 120, ph: "Uma frase que explica a regra" })}
      <div class="fpills">${req.map(([t, ok]) => `<span class="pill ${ok ? "pill--ok" : "pill--warn"}">${ic(ok ? "check" : "alert")}${t}</span>`).join("")}</div>`; }
  if (t === "quando") return `<div class="row2">${dText("coupon.startsAt", "Começa", { itype: "datetime-local" })}${dText("coupon.endsAt", "Termina", { itype: "datetime-local" })}</div><div class="f__hint">Vazio = sem data. Antes do começo fica “Agendado”; depois do fim, “Vencido”.</div>`;
  return `${dText("coupon.code", "Código", { max: 64, mono: true, ph: "BEMVINDO10", hint: `O cliente vai digitar: <b class="mono">${esc((d.code || "").toUpperCase().replace(/[^A-Z0-9]/g, "") || "…")}</b>` })}
    ${dSeg("coupon.type", "Tipo de desconto", [["PERCENT", "Porcentagem", "percent"], ["AMOUNT", "Valor em R$", "banknote"], ["FREE", "Frete grátis", "truck"]])}
    <div class="row2">${d.type === "PERCENT" ? dText("coupon.pct", "Desconto", { type: "int", suf: "%", mono: true }) : d.type === "AMOUNT" ? dText("coupon.amt", "Desconto", { type: "money", pre: "R$", mono: true }) : `<div class="f__hint" style="align-self:center">Zera a taxa de entrega.</div>`}${dText("coupon.min", "Pedido mínimo", { type: "money", pre: "R$", mono: true, hint: "Vazio = sem mínimo." })}</div>`;
}

/* ══════════ PRESENTE DE BOAS-VINDAS — the 02/10 request: "aparelhos que não tinham conta… que não tinham feito o primeiro pedido" ══════════
   The rule is said exactly as API/coupons/coupons.service.ts decides it (isFirstOrder / ipAlreadyTookFirstOrder, working tree 02/10):
   • the DEVICE never counts; • with an account: the account (whole network) AND the typed phone (this branch), no internet check;
   • without an account: the typed phone (this branch) AND the same internet must not have TAKEN a first-order coupon in 24 h;
   • refused / expired / customer-cancelled orders never count. "Exigir conta" ON ⇒ every new visitor becomes "com conta" at checkout. */
function welcomeChecks() {
  const w = welcome(), c = S.cfg, caps = S.w.caps;
  if (!w) return [];
  const ended = w.endsAt && w.endsAt < NOW_ISO, sold = w.max && w.used >= w.max, modeGap = (!w.pickup && !c.acceptsDelivery) || (!w.delivery && !c.acceptsPickup);
  return [
    caps.coupon ? ["ok", "Cupons liberados na plataforma", "O pop-up e a aba Cupons podem aparecer."] : ["bad", "Cupons desligados na plataforma", "Ninguém vê cupom nenhum, nem o presente. Fale com o suporte MaWall."],
    !w.active ? ["bad", "Cupom pausado", "Reative em Cupons."] : ended ? ["bad", "Cupom vencido", "Mude a data de fim em Cupons."] : ["ok", `Ativo, na vitrine e no prazo · até ${w.endsAt.slice(8, 10)}/${w.endsAt.slice(5, 7)}`, "Depois disso o pop-up some sozinho."],
    sold ? ["bad", "Esgotado", "Aumente o limite de usos."] : ["ok", `Ainda tem usos · ${w.max ? w.max - w.used + " de " + w.max : "sem limite"}`, `${w.perPhone || "Sem limite de"} uso por telefone.`],
    modeGap ? ["warn", "Vale num jeito de receber que a loja não oferece", "Ligue Retirada e Entrega no cupom."] : ["ok", "Vale na retirada e na entrega", "Na mesa, cupom não vale."],
    c.requireCustomerAccountBeforePayment ? ["info", "“Exigir conta” está ligado", "O visitante cria a conta na finalização: vale a regra de quem tem conta."] : ["info", "A loja aceita pedido sem conta", "Vale a regra do telefone digitado e da internet."],
    ["srv", `Pedido mínimo de ${brl(w.min)}`, "Comparar com o seu ticket médio"],
  ];
}
const WSTEPS = () => {
  const acc = S.cfg.requireCustomerAccountBeforePayment, w = welcome(), code = w?.code || "o cupom";
  return [
    ["popup", "Abra o link num aparelho que nunca abriu a loja", `Aparece o pop-up “Presente de boas-vindas” com ${code}.`, "Se não aparecer: este aparelho já viu o presente (volta em 30 dias) — use uma janela anônima. Ou algo em “O presente” está vermelho."],
    ["sacola", `Toque em “Usar este cupom” e ponha ${w ? brl(w.min) : "o mínimo"} ou mais na sacola`, `A sacola mostra “${code} aplicado” e o desconto.`, "Se aparecer “Cupom não aplicado”: veja a aba “Por que não ganhou”."],
    ["receber", "Na finalização, troque Retirada ↔ Entrega", "O desconto continua aplicado.", "Se o desconto sumir aqui, avise o suporte MaWall: é defeito, não regra."],
    ...(acc ? [["conta", "Crie a conta com um telefone que nunca pediu nesta filial", "O desconto continua e o total não muda.", "Com o seu número ou o da equipe a recusa é certa: esses telefones já pediram aqui."]] : []),
    ["pagar", acc ? "Escolha o pagamento" : "Digite um telefone que nunca pediu nesta filial e escolha o pagamento", "O total mostra a linha do cupom.", "Sem conta, outro aparelho na mesma internet que já levou o presente nas últimas 24 h também é recusado."],
    ["enviar", "Envie o pedido", `Em Pedidos, o pedido chega com ${code} e o desconto.`, "Pedido recusado ou cancelado não gasta o “primeiro pedido”: dá para testar de novo com o mesmo telefone."],
  ];
};
function welcomeBody(t) {
  const w = welcome(), c = S.cfg, caps = S.w.caps, acc = c.requireCustomerAccountBeforePayment;
  if (t === "regra") return `<div class="truth"><span class="truth__ic">${ic("phoneapp")}<i>${ic("x")}</i></span><div><b>O aparelho não conta.</b><span>Quem decide é o <u>telefone digitado</u> — e a <u>conta</u>, se o cliente tiver uma.</span></div></div>
      <div class="rules">
        <div class="rulec ${acc ? "is-now" : "is-dim"}"><div class="rulec__h">${ic("user")}<b>Cliente com conta</b>${acc ? `<span class="pill pill--brand pill--xs">vale na sua loja hoje</span>` : ""}</div>
          <ul><li>${ic("check")}<span><b>Conta</b> sem pedido em nenhuma filial da rede</span></li><li>${ic("check")}<span><b>Telefone digitado</b> sem pedido nesta filial</span></li><li class="is-neutral">${ic("minus")}<span>A internet (Wi-Fi, 4G) não conta</span></li></ul>
          ${acc ? `<small>Com “Exigir conta” ligado, todo visitante novo cria a conta na finalização e cai aqui.</small>` : ""}</div>
        <div class="rulec ${acc ? "is-dim" : "is-now"}"><div class="rulec__h">${ic("phoneapp")}<b>Visitante sem conta</b>${acc ? `<span class="pill pill--off pill--xs">não vale hoje: sua loja pede conta</span>` : `<span class="pill pill--brand pill--xs">vale na sua loja hoje</span>`}</div>
          <ul><li>${ic("check")}<span><b>Telefone digitado</b> sem pedido nesta filial</span></li><li>${ic("check")}<span><b>Mesma internet</b> sem presente de 1º pedido nas últimas 24 h</span></li></ul>${acc ? `<small class="rulec__sum">Telefone nesta filial + mesma internet em 24 h.</small>` : ""}</div>
      </div>
      <div class="f__hint">${ic("info")} Pedidos recusados, vencidos ou cancelados pelo cliente não contam como pedido.</div>
      <span class="sectitle">O que o cliente vê quando não ganha</span>
      <div class="quotes"><div><small>${ic("phoneapp")}Sem conta</small><q>Confira o código com a loja: ele pode ter vencido, ter acabado ou não valer para este pedido.</q></div><div><small>${ic("user")}Com conta, em cupom da vitrine</small><q>Só no 1º pedido — sua conta já tem pedido aqui</q></div></div>
      ${pnote("Esta é a regra do servidor da working tree (02/10: o IP só conta quando já <b>levou</b> um cupom de 1º pedido; antes contava qualquer pedido, e a API via o IP do proxy da Railway — achado X11 — recusando visitantes novos sem conta). O texto só vai para a tela junto com essa regra em produção e com TRUST_PROXY/STOREFRONT_CLIENT_IP_SECRET provados (SPEC §6.3).")}`;
  if (t === "porque") {
    const ended = w && w.endsAt && w.endsAt < NOW_ISO, sold = w && w.max && w.used >= w.max, paused = w && !w.active;
    const modeGap = w && ((!w.pickup && !c.acceptsDelivery) || (!w.delivery && !c.acceptsPickup));
    const R = [
      ["phone", "O telefone digitado já pediu nesta filial", "O mais comum em teste: o seu número e o da equipe já pediram aqui.", false, true],
      ["acct", "A conta já tem pedido em alguma filial da rede", "Só para quem tem conta. Conta nova com telefone que já pediu também é recusada.", false, acc],
      ["net", "A mesma internet já levou um presente nas últimas 24 h", acc ? "Não vale na sua loja hoje: com “Exigir conta” ligado a internet não conta." : "Só sem conta. Dois aparelhos no mesmo Wi-Fi: o segundo não ganha por 24 h.", false, !acc],
      ["min", `Sacola abaixo de ${w ? brl(w.min) : "o mínimo"} em itens`, "Taxa de entrega não conta para o mínimo.", false, true],
      ["state", "Cupom pausado, vencido ou esgotado", paused ? "Agora: o cupom está pausado." : ended ? "Agora: o cupom venceu." : sold ? "Agora: acabaram os usos." : "Hoje está tudo certo com o cupom.", paused || ended || sold, true],
      ["caps", "Cupons desligados na plataforma", caps.coupon ? "Hoje estão liberados." : "Agora: ninguém vê cupom nenhum.", !caps.coupon, true],
      ["mode", "Vale só num jeito de receber que o cliente não escolheu", modeGap ? "Agora: o cupom não vale em nenhum jeito que a loja oferece." : "Hoje vale na retirada e na entrega.", modeGap, true],
    ];
    return `<div class="whyhead"><p class="f__hint">Em ordem do que mais acontece. Os itens <b>acesos</b> valem agora.</p><span class="srvline">${needsServer("recusas reais: exige servidor")}</span></div>
      <ol class="why">${R.map(([k, t, s, hit, applies], i) => `<li class="${hit ? "is-hit" : ""} ${applies ? "" : "is-off"}"><span class="why__n">${i + 1}</span><span class="why__t"><b>${t}</b><small>${s}</small></span>${hit ? `<span class="pill pill--bad pill--xs">agora</span>` : !applies ? `<span class="pill pill--off pill--xs">não vale hoje</span>` : ""}</li>`).join("")}</ol>
      <div class="tip">${ic("phoneapp")}<div><b>Testando em outros aparelhos?</b><span>O aparelho não importa. Use um <b>telefone que nunca pediu nesta filial</b>${acc ? " ao criar a conta" : ""}. <button class="linkbtn" data-act="tab" data-v="testar">Testar como cliente novo${ic("right")}</button></span></div></div>`;
  }
  if (t === "testar") {
    const step = S.ui.welcomeStep, steps = WSTEPS(), cur = steps.find((s) => s[0] === step) || steps[0];
    return `<div class="testhead"><div><b>Faça o caminho de um cliente novo.</b><span>O aparelho não importa: use um <b>telefone que nunca pediu nesta filial</b>. O celular ao lado mostra cada passo.</span></div><div class="qrmini" title="QR do link da loja">${qrSvg("https://" + STORE_ORIGIN + (c.slug || ""))}<small>abra numa<br>janela anônima</small></div></div>
      <ol class="wsteps">${steps.map(([k, t, ok], i) => `<li><button class="wstep ${k === cur[0] ? "is-on" : ""}" data-act="wstep" data-v="${k}" aria-pressed="${k === cur[0]}"><span class="wstep__n">${i + 1}</span><span class="wstep__t"><b>${t}</b><small>${ic("check")}${ok}</small></span></button>${k === cur[0] ? `<div class="wstep__if">${ic("help")}<span>${cur[3]}</span></div>` : ""}</li>`).join("")}</ol>`;
  }
  /* presente */
  const cands = S.w.coupons.filter((x) => x.firstOrderOnly && x.isPublic);
  const checks = welcomeChecks(), bad = checks.some((x) => x[0] === "bad");
  return `<div class="wtop">${w ? `<div class="bigticket" style="--acc:${c.accentColor};--acc-ink:${readableInk(c.accentColor)}"><div class="bigticket__off">${offTxt(w)}<small>OFF</small></div><div class="bigticket__t"><b class="mono">${w.code}</b><small>${esc(w.headline)}</small><small>A partir de ${brl(w.min)} · até ${w.endsAt.slice(8, 10)}/${w.endsAt.slice(5, 7)} · ${w.max ? w.max - w.used + " usos restantes" : "sem limite"}</small><div class="meter"><i style="--w:${w.max ? w.used / w.max * 100 : 5}%"></i></div></div></div>`
      : `<div class="empty" style="--c:var(--ros-cat-6)"><span class="empty__art">${ic("gift")}</span><b>Nenhum cupom é o presente</b><span>Escolha um abaixo ou crie um.</span></div>`}
    <div class="seecheck"><div class="seecheck__h"><b>O visitante novo vê o presente?</b>${w ? (bad || !caps.coupon ? badPill("Não vê") : okPill("Vê o pop-up")) : offPill("Sem presente")}</div>
      <ul class="checks2">${checks.map(([k, t, s]) => `<li class="is-${k}">${k === "srv" ? needsServer("exige servidor") : `<i>${ic(k === "ok" ? "check" : k === "info" ? "info" : "alert")}</i>`}<span><b>${t}</b><small>${s}</small></span></li>`).join("")}</ul></div>
    <div class="wleft"><span class="sectitle">Qual cupom é o presente</span>
    <div class="wpick">${cands.map((x) => `<button class="li ${x.isWelcome ? "is-picked" : ""}" role="radio" aria-checked="${x.isWelcome}" data-act="set-welcome" data-v="${x.id}"><span class="li__thumb li__thumb--sq li__thumb--brand">${offTxt(x)}</span><span class="li__t"><b class="mono">${x.code}</b><small>${esc(x.headline)} · ${cpnStatus(x)[1]}</small></span>${x.isWelcome ? `<span class="okmark">${ic("check")}</span>` : ""}</button>`).join("")}
      <button class="li li--add" data-act="new-coupon">${ic("plus")}Criar outro presente</button></div>
    <div class="f__hint">Um por filial. Precisa estar na vitrine e valer “só no primeiro pedido”.</div></div></div>`;
}

/* ── club ── */
function clubBody(t) {
  const L = S.w.loyalty;
  if (t === "banner") {
    const d = ensureDraft("teaser", () => clone(S.cfg.loyaltyTeaser)), g = S.ui.clubGroup;
    const r = ratio(d.textColor, d.backgroundFrom), rb = ratio(readableInk(d.accentColor), d.accentColor);
    return `<div class="club" style="--sfc-from:${d.backgroundFrom};--sfc-to:${d.backgroundTo};--sfc-text:${d.textColor};--sfc-accent:${d.accentColor};--sfc-btn:${readableInk(d.accentColor)}" aria-label="Prévia do banner do Clube"><div><small>${ic("sparkles")}${esc(d.eyebrow)}</small><strong>${esc(d.title)}</strong>${d.description ? `<p>${esc(d.description)}</p>` : ""}${d.showRate ? `<span class="club__rate">R$ 1 = ${L.pointsPerReal} ponto</span>` : ""}<span class="club__btn">${esc(d.buttonLabel)}${ic("right")}</span></div><img src="${d.imageUrl || IMG.club}" alt=""></div>
      ${dSwitch("teaser.enabled", "Mostrar o banner no cardápio", { flat: true })}
      <div class="segf" role="tablist" aria-label="Partes do banner">${[["msg", "Mensagem", "type", "Mensagem"], ["art", "Arte e cores", "palette", "Arte"], ["act", "O que o cliente pode fazer", "hand", "Ações"]].map(([k, n0, i, sh]) => [k, isMobile() ? sh : n0, i]).map(([k, n, i]) => `<button role="tab" aria-selected="${g === k}" aria-checked="${g === k}" data-act="clubgroup" data-v="${k}">${ic(i)}${n}</button>`).join("")}</div>
      ${g === "art" ? `<div class="clubart"><div class="drop drop--square has-img" style="background:url('${d.imageUrl || IMG.club}') center/contain no-repeat, var(--ros-canvas-soft)"></div><div class="f__hint">Sem imagem própria, usamos a arte 3D do Clube. Quadrada, de preferência com fundo transparente.${storageOff() ? `<div class="storage-off">${ic("alert")}Envio de imagens desligado nesta conta.</div>` : `<button class="btn btn--sm" data-act="noop" style="margin-top:8px">${ic("upload")}Trocar arte</button>`}</div></div>
          <div class="colors">${[["backgroundFrom", "Fundo inicial"], ["backgroundTo", "Fundo final"], ["textColor", "Texto"], ["accentColor", "Botão"]].map(([k, n]) => `<label class="colorf"><input type="color" value="${d[k]}" data-d="teaser.${k}" aria-label="${n}"><span>${n}<small class="mono">${d[k].toUpperCase()}</small></span></label>`).join("")}</div>
          <div class="contrast ${r >= 4.5 && rb >= 4.5 ? "is-ok" : "is-bad"}">${ic(r >= 4.5 && rb >= 4.5 ? "check" : "alert")}Contraste do texto ${r.toFixed(1).replace(".", ",")}:1 · do botão ${rb.toFixed(1).replace(".", ",")}:1 ${r >= 4.5 && rb >= 4.5 ? "— legível" : "— abaixo de 4,5:1, escolha outra cor"}</div>`
        : g === "act" ? `${dText("teaser.buttonLabel", "Texto do botão", { max: 32, req: true })}${dSeg("teaser.destination", "Ao tocar, abrir", [["ACCOUNT", "Conta e Clube", "user"], ["COUPONS", "Cupons desta filial", "ticket"]])}
          <div class="row2">${dSwitch("teaser.showRate", "Mostrar “R$ 1 = 1 ponto”", { flat: true })}${dSwitch("teaser.showPoints", "Mostrar o saldo de quem entrou", { flat: true })}</div>`
        : `${dText("teaser.eyebrow", "Chamada curta", { max: 24, req: true })}${dText("teaser.title", "Título", { max: 48, req: true })}${dText("teaser.description", "Descrição (opcional)", { max: 96 })}`}`;
  }
  if (t === "niveis") { const d = ensureDraft("levels", () => clone(L.levels)), em = ["🌊", "🌀", "⭐", "💎", "👑"];
    return `<div class="ladder">${d.map((l, i) => `<div class="step"><div class="step__bar" style="height:${30 + i * (d.length > 3 ? 12 : 22)}px;--k:${18 + i * 18}">${em[i]}</div><b>${esc(l.name)}</b><small class="mono">${l.min} pts</small></div>`).join("")}${d.length < 5 ? `<button class="step step--add" data-act="level-add"><div class="step__bar" style="height:${30 + d.length * (d.length > 3 ? 12 : 22)}px">${ic("plus")}</div><b>Novo nível</b><small>até 5</small></button>` : ""}</div>
      <div class="list list--tight">${d.map((l, i) => `<div class="li li--level"><span class="li__em">${em[i]}</span><div class="row2 row2--keep" style="flex:1"><div class="inp"><input data-d="levels.${i}.name" value="${esc(l.name)}" maxlength="16" aria-label="Nome do nível ${i + 1}"></div><div class="inp inp--suf inp--mono"><input data-d="levels.${i}.min" data-type="int" value="${l.min}" ${i === 0 ? "disabled" : ""} aria-label="Pontos mínimos do nível ${i + 1}"><span class="inp__suf">pts</span></div></div>${i ? `<button class="btn btn--sm btn--ghost btn--icon" data-act="level-del" data-v="${i}" aria-label="Remover o nível ${esc(l.name)}">${ic("trash")}</button>` : `<span class="li__spacer"></span>`}</div>`).join("")}</div>
      <div class="f__hint">Pontos mínimos em ordem crescente. O primeiro nível começa em 0.</div>`; }
  if (t === "recompensas") {
    const d = S.drafts.reward;
    if (d) return `<div class="rw-grid"><div class="reward rw-prev"><div class="reward__img" style="background-image:url('${d.imageUrl || P[d.product]?.img || ""}')"><span class="reward__pts">${ic("star")}${d.cost || 0} pts</span></div><div class="reward__t"><b>${esc(d.name || "Nova recompensa")}</b><small>${d.emoji || ""} ${d.active ? "Ativa" : "Pausada"}</small></div></div>
        <div class="col">${dText("reward.name", "Nome", { max: 40, req: true, ph: "Ex.: Caldinho grátis" })}<div class="row2 row2--keep">${dText("reward.cost", "Custa", { type: "int", suf: "pts", mono: true })}${dText("reward.emoji", "Emoji (opcional)", { max: 16, ph: "🥣" })}</div></div></div>
      <div class="f"><span class="lbl">Produto que o cliente leva <span class="req">*</span></span><div class="fpills">${PRODUCTS.slice(0, isMobile() ? 3 : 6).map((p) => `<button class="fpill" aria-pressed="${d.product === p.id}" data-dset="reward.product" data-v="${p.id}"><span class="ph-img" style="background-image:url('${p.img}')"></span>${esc(p.name)}</button>`).join("")}<button class="fpill" data-act="noop">${ic("search")}Outro produto</button></div></div>
      <div class="row2 row2--keep">${dSwitch("reward.active", "Ativa", { flat: true })}${dText("reward.position", "Posição na lista (menor vem antes)", { type: "int", mono: true })}</div>
      ${d.id !== "new" ? (S.ui.confirm === "rw-del" ? `<div class="confirm"><b>${ic("alert")}Remover “${esc(d.name)}”?</b><p>Quem já trocou continua com o pedido; a recompensa some da Conta.</p><div class="confirm__row"><button class="btn btn--sm btn--danger" data-act="reward-del">Remover</button><button class="btn btn--sm" data-act="confirm-keep">Manter</button></div></div>` : `<button class="linkbtn linkbtn--danger" data-act="ask" data-v="rw-del" style="align-self:flex-start">${ic("trash")}Remover recompensa</button>`) : ""}`;
    const per = 5, pg = S.ui.rewardPage || 0, list = S.w.rewards.slice(pg * per, pg * per + per);
    return `<div class="rewards">${list.map((r) => `<button class="reward" data-act="edit-reward" data-v="${r.id}"><div class="reward__img" style="background-image:url('${P[r.product]?.img}')"><span class="reward__pts">${ic("star")}${r.cost} pts</span></div><div class="reward__t"><b>${esc(r.name)}</b><small>${r.active ? "Ativa" : "Pausada"} · Editar</small></div></button>`).join("")}<button class="reward reward--add" data-act="new-reward">${ic("plus")}Nova recompensa<small>produto + pontos</small></button></div>
      ${S.w.rewards.length > per ? `<div class="pager"><span>Recompensas ${pg * per + 1}–${Math.min(S.w.rewards.length, pg * per + per)} de ${S.w.rewards.length}</span><button class="btn btn--sm btn--icon" data-act="rwpage" data-v="-1" ${pg ? "" : "disabled"} aria-label="Anteriores">${ic("left")}</button><button class="btn btn--sm btn--icon" data-act="rwpage" data-v="1" ${(pg + 1) * per < S.w.rewards.length ? "" : "disabled"} aria-label="Próximas">${ic("right")}</button></div>` : ""}
`;
  }
  /* programa: a fill-in-the-blanks sentence (composite object → saved by button) */
  const d = ensureDraft("loyalty", () => clone(L)), mini = (k, suf, w = 74) => `<span class="blank"><input data-d="loyalty.${k}" data-type="int" value="${d[k]}" inputmode="numeric" class="mono" style="width:${w}px" aria-label="${suf}"></span>`;
  return `${dSwitch("loyalty.enabled", "Clube ativo na loja", { icon: "award", yes: "Pontos em pedidos entregues; saldo e recompensas na Conta.", no: "Pausado: ninguém ganha nem troca pontos." })}
    ${S.w.caps.customerLogin ? "" : note("bad", "alert", "Não dá para ativar: falta a conta do cliente funcionando.")}
    <div class="sentence"><p>O <span class="blank"><input data-d="loyalty.name" value="${esc(d.name)}" maxlength="24" style="width:120px" aria-label="Nome do Clube"></span> dá ${mini("pointsPerReal", "pontos por real", 64)} ponto${d.pointsPerReal > 1 ? "s" : ""} a cada R$ 1 gasto.</p>
      <p>Quem avalia o pedido ganha ${mini("ratingBonusPoints", "bônus por avaliação")} pontos.</p>
      <p>Cada cliente junta no máximo ${mini("maxPointsPerDay", "máximo de pontos por dia", 90)} pontos por dia.</p>
      <p>Os pontos expiram depois de ${mini("pointsExpireMonths", "meses sem compra", 64)} meses sem compra <small>(0 = nunca)</small>.</p></div>
    <div class="f__hint">${ic("lock")} Vale para toda a rede — precisa da permissão de administrar a rede.</div>`;
}

function pauseBlock() {
  const p = S.w.hours.pause && S.w.hours.pause.until > S.now ? S.w.hours.pause : null;
  return `${note("", "info", "É a mesma pausa do Início — mexer aqui ou lá dá no mesmo.")}${p ? `<div class="paused"><span class="paused__big">Volta às ${hhmm(p.until)}</span><span class="paused__left">${p.reason ? "Motivo: " + esc(p.reason) + " (o cliente não vê)" : "Sem motivo anotado"}</span><div class="paused__row"><button class="btn btn--primary btn--sm" data-act="unpause">Reabrir agora</button><button class="btn btn--sm" data-act="pause" data-min="${Math.round((p.until - S.now) / 60000) + 15}">+15 min</button></div></div>`
    : `<div class="reason"><input placeholder="Motivo (só a equipe vê) — opcional" maxlength="140" data-ui="pauseReason" value="${esc(S.ui.pauseReason || "")}" aria-label="Motivo da pausa"></div><div class="pausegrid">${[[15, "min"], [30, "min"], [60, "1 hora"], [120, "2 horas"]].map(([m, t]) => `<button class="pausebtn" data-act="pause" data-min="${m}" ${journeyMode() ? "disabled" : ""}>${m >= 60 ? m / 60 + "h" : m}<small>${t}</small></button>`).join("")}</div><div class="f__hint">Volta sozinha. O servidor aceita até 8 horas.</div>`}`;
}

/* what each way of receiving looks like for the customer, with the shortcut to where its details live */
function recebeDetails() {
  const c = S.cfg, w = S.w, qr = w.tables.filter((t) => t.qr).length;
  const rows = [
    [c.acceptsPickup, "package", "Retirada", `No balcão: ${esc(c.address)} · pronto em ${c.prepMinutesMin}–${c.prepMinutesMax} min`, "tempos", "preparo", "Tempos"],
    [c.acceptsDelivery, "truck", "Entrega", `Taxa calculada no endereço · +${c.deliveryExtraMinutes} min · ${c.freeDeliveryAboveCents != null ? "frete grátis acima de " + brlShort(c.freeDeliveryAboveCents) : "sem frete grátis"}`, "tempos", "frete", "Valores"],
    [c.acceptsTable, "utensils", "Na mesa", `${qr} de ${w.tables.length} mesas com QR · o garçom precisa abrir a mesa · sem cupom e sem pagamento online`, "mesas", "", "Mesas e QR"],
  ];
  return `<span class="sectitle">O que o cliente vê em cada um</span><div class="list list--tight">${rows.map(([on, i, t, s, pn, tab, go]) => `<div class="li li--detail ${on ? "" : "is-dim"}"><span class="li__em">${ic(i)}</span><span class="li__t li__t--wrap"><b>${t}${on ? "" : " · desligada"}</b><small>${s}</small></span><button class="btn btn--sm btn--ghost" data-act="open" data-id="${pn}" data-tab="${tab}">${go}${ic("right")}</button></div>`).join("")}</div>`;
}
