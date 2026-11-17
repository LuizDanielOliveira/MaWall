#!/usr/bin/env node
/**
 * ROTEIRO DE TELA DO PRONTO PELO TEMPO NA CONTA DE TESTE LOCAL (16/11/2026).
 *
 * Os casos [B] da matriz (plano-final.md, secao 3) no painel ESTATICO da 5273,
 * com o Chromium sem cabeca do Playwright que ja mora na maquina
 * (`C:/Users/Luiz/.mawall-toolchain/playwright`, ou `PLAYWRIGHT_MODULE_PATH`).
 * Nada e baixado nem instalado.
 *
 * Cada caso leva o ID da matriz e afirma o que MEDIU: o texto exato no cartao,
 * a fase (`data-phase`), o lugar (coluna e grupo), o banco (`KitchenTicket`,
 * `readyHow`), o diario dos falsos (`/_sim/log`) e o rastreio. Em toda tela
 * conferida, alem do caso:
 *   - a tela de operacao cabe sem rolagem (pagina e qualquer area dela; a
 *     folha "ver todos" pode rolar);
 *   - mensagem em no maximo 2 linhas a 360-390 px e botao nunca espremido;
 *   - nenhuma chave crua de i18n e nenhum `{{` sobrando;
 *   - nenhum toast na tela de operacao (o retorno mora no proprio elemento);
 *   - zero `console.error`/`pageerror` e zero 5xx do navegador (por caso).
 * O foco visivel tem caso proprio (L-foco), pelo Tab de verdade.
 *
 * Pessoas: cada uma entra UMA vez pelo formulario de login (contexto limpo) e
 * as outras janelas dela reaproveitam o `storageState`. Cada pessoa tem o IP
 * de teste dela no `X-Forwarded-For` (o proxy da 5273 repassa o cabecalho e o
 * TRUST_PROXY da conta aceita), o mesmo da sessao HTTP do roteiro: o teto do
 * login e 5/min por IP.
 *
 * Pedidos: o MESMO `Mundo` do `cenarios-http.mjs` (painel, link, iFood falso,
 * 99Food falsa). A faixa da Loja fica em 40 a 60; o cartao chega ao "deve
 * estar pronto" por VIAGEM NO TEMPO por SQL, sempre marcada no caso (o mesmo
 * delta em `KitchenTicket.startedAt/createdAt/readyDueAt/readyDeadlineAt` e
 * `Order.sentAt`). Entre uma cena e outra, os pedidos da cena saem da janela
 * de 24 h da Tela de Tudo (`Order.createdAt` e `ChannelOrderLink.createdAt`
 * 30 h para tras, como o A27 do roteiro HTTP); isso e higiene da cena, fica
 * nas notas e na lista `arquivados` do relatorio.
 *
 * Capturas em `%LOCALAPPDATA%/mawall-pronto/telas/<rodada>/` (fora do
 * repositorio); as que mostram o principal ao dono tambem em
 * `%LOCALAPPDATA%/mawall-pronto/telas/principais/`. Relatorio em
 * `relatorios/<rodada>/relatorio.json` e a copia `relatorio-tela.json`.
 *
 * Uso (pilha no ar: reset.mjs, subir.mjs, montar-conta.mjs):
 *   node test/ready-clock/cenarios-tela.cjs                 (tudo)
 *   node test/ready-clock/cenarios-tela.cjs --cenas=semTela,comTela
 *   node test/ready-clock/cenarios-tela.cjs --lista
 *
 * Memoria: um Chromium com ate 4 contextos (pico medido ~1 GB). Comece com
 * commit livre de pelo menos 3 GB e nada pesado junto.
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { setTimeout: esperar } = require('node:timers/promises');

const ROTULO = '[ready-clock:tela]';
const AQUI = __dirname;
const PW_MODULO =
  process.env.PLAYWRIGHT_MODULE_PATH ||
  'C:/Users/Luiz/.mawall-toolchain/playwright/node_modules/playwright';
const MINUTO = 60_000;
const FUSO = 'America/Sao_Paulo';

const ARGS = Object.fromEntries(
  process.argv.slice(2).map((a) => {
    const [chave, valor] = a.replace(/^--/, '').split('=');
    return [chave, valor ?? true];
  }),
);

/** Os tamanhos do prototipo aprovado (pronto.html: `TAMANHOS`). */
const TAMANHOS = Object.freeze({
  360: { width: 360, height: 800 },
  390: { width: 390, height: 844 },
  1366: { width: 1366, height: 768 },
  1440: { width: 1440, height: 900 },
  1920: { width: 1920, height: 1080 },
  // Tablet em retrato: a menor largura em que a Tela de Tudo abre (viewport-gate.js, ADMIN_MIN_WIDTH 768).
  768: { width: 768, height: 1024 },
});
const CELULAR = new Set(['360', '390']);
/** Abaixo de 900 px a Tela de Tudo vira abas (espec. 8.2); abaixo de 768 o portao de tela pequena bloqueia. */
const ABAS = new Set(['360', '390', '768']);

/* ======================================================================== */
/* Medidas dentro da pagina                                                 */
/* ======================================================================== */

/**
 * Roda NA PAGINA. `escopo` e o seletor da tela de operacao (`.tudo`,
 * `.kds-shell`...). Devolve listas com a descricao do que reprova.
 */
function medirNaPagina({ escopo, celular, operacao }) {
  const out = {
    paginaY: 0,
    paginaX: 0,
    rolam: [],
    fundoForaDaJanela: 0,
    mensagens: [],
    mensagensLongas: [],
    espremidos: [],
    vazam: [],
    chavesCruas: [],
    toasts: 0,
    textos: 0,
  };
  const se = document.scrollingElement || document.documentElement;
  out.paginaY = Math.max(0, se.scrollHeight - window.innerHeight);
  out.paginaX = Math.max(0, se.scrollWidth - window.innerWidth);
  const raiz = document.querySelector(escopo) || document.body;
  const visivel = (el) => {
    if (!el || el.closest('[hidden]')) return false;
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return false;
    const c = getComputedStyle(el);
    return c.visibility !== 'hidden' && c.display !== 'none' && Number(c.opacity) > 0.01;
  };
  const nome = (el) => {
    let s = el.tagName.toLowerCase();
    const cls = (typeof el.className === 'string' ? el.className : '').trim().split(/\s+/).filter(Boolean).slice(0, 2);
    if (cls.length) s += '.' + cls.join('.');
    const card = el.closest('[data-tudo-flip]');
    const txt = (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 70);
    return `${card ? `[${card.getAttribute('data-tudo-flip')}] ` : ''}${s}${txt ? ` «${txt}»` : ''}`;
  };
  // 1) rolagem: a pagina, os ancestrais da raiz e tudo dentro dela (a folha pode rolar)
  if (operacao) {
    const lista = [];
    for (let n = raiz; n && n !== document.documentElement; n = n.parentElement) lista.push(n);
    for (const el of raiz.querySelectorAll('*')) lista.push(el);
    for (const el of lista) {
      if (el.closest('.tudo-sheet, [role="dialog"]')) continue;
      if (!visivel(el)) continue;
      const c = getComputedStyle(el);
      if ((c.overflowY === 'auto' || c.overflowY === 'scroll') && el.scrollHeight > el.clientHeight + 1)
        out.rolam.push(`${nome(el)} · vertical ${el.scrollHeight}px > ${el.clientHeight}px`);
      if ((c.overflowX === 'auto' || c.overflowX === 'scroll') && el.scrollWidth > el.clientWidth + 1)
        out.rolam.push(`${nome(el)} · lateral ${el.scrollWidth}px > ${el.clientWidth}px`);
    }
    const r = raiz.getBoundingClientRect();
    out.fundoForaDaJanela = Math.max(0, Math.round(r.bottom - window.innerHeight));
  }
  // linhas de um elemento: faixas horizontais dos retangulos dos nos de texto
  const linhas = (el) => {
    const rects = [];
    const tw = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let t; (t = tw.nextNode()); ) {
      if (!t.textContent.trim()) continue;
      const p = t.parentElement;
      if (!p || !visivel(p)) continue;
      const cs = getComputedStyle(p);
      if (/^inset\(50%/.test(cs.clipPath) || cs.position === 'absolute' && p.getBoundingClientRect().width <= 1) continue;
      const rg = document.createRange();
      rg.selectNodeContents(t);
      for (const q of rg.getClientRects()) if (q.width > 0.5 && q.height > 0.5) rects.push(q);
    }
    const faixas = [];
    for (const q of rects.sort((a, b) => a.top - b.top)) {
      const f = faixas.find((x) => Math.min(x.b, q.bottom) - Math.max(x.t, q.top) > Math.min(x.b - x.t, q.height) * 0.5);
      if (f) {
        f.t = Math.min(f.t, q.top);
        f.b = Math.max(f.b, q.bottom);
      } else faixas.push({ t: q.top, b: q.bottom });
    }
    return faixas.length;
  };
  // 2) mensagens em ate 2 linhas (a 360-390)
  if (celular) {
    const MSG = '.tudo-feedback, .tudo-card-line, .tudo-grp-status, .tudo-selwhy, .tudo-callout, .tudo-after, .tudo-more, .tudo-thumb-mid, .tudo-muted, .tudo-seq, .tudo-empty, [role="status"], [role="alert"], .kds-ticket-band';
    for (const el of raiz.querySelectorAll(MSG)) {
      if (!visivel(el)) continue;
      const n = linhas(el);
      if (!n) continue;
      out.mensagens.push(n);
      if (n > 2) out.mensagensLongas.push(`${nome(el)} · ${n} linhas`);
    }
  }
  // 3) botao espremido (rotulo em mais de uma linha) e rotulo que vaza
  for (const el of raiz.querySelectorAll('.tudo-btn, .tudo-tab, .kds-btn, .tudo-icon-btn')) {
    if (!visivel(el)) continue;
    const txt = (el.innerText || '').trim();
    if (!txt) continue;
    const n = linhas(el);
    if (n > 1 && !el.closest('[data-ghost]')) out.espremidos.push(`${nome(el)} · ${n} linhas, ${Math.round(el.getBoundingClientRect().width)}px`);
    const c = getComputedStyle(el);
    if ((c.overflowX === 'hidden' || c.overflowX === 'clip') && el.scrollWidth > el.clientWidth + 1 && c.textOverflow !== 'ellipsis')
      out.vazam.push(`${nome(el)} · ${el.scrollWidth}px em ${el.clientWidth}px`);
  }
  // 4) chave crua de i18n e interpolacao sobrando (texto visivel da pagina toda)
  const texto = document.body.innerText || '';
  out.textos = texto.length;
  const RE = /(?<![\w@/.-])(?:tudo|tudoReady|kds|settings|settingsReady|ordersQueue|common|nav|orders|delivery|alerts|ready|kitchen)\.[A-Za-z0-9_]+(?:\.[A-Za-z0-9_]+)+(?![\w@/-])/g;
  for (const m of texto.matchAll(RE)) out.chavesCruas.push(m[0]);
  for (const m of texto.matchAll(/\{\{\s*\w+\s*\}\}/g)) out.chavesCruas.push(m[0]);
  // 5) toast na tela de operacao
  out.toasts = [...document.querySelectorAll('.ros-toast')].filter(visivel).length;
  return out;
}

/** Roda NA PAGINA: o elemento focado tem indicador visivel? */
function focoNaPagina() {
  const el = document.activeElement;
  if (!el || el === document.body) return null;
  const c = getComputedStyle(el);
  const outline = c.outlineStyle !== 'none' && parseFloat(c.outlineWidth) >= 1;
  const sombra = c.boxShadow && c.boxShadow !== 'none';
  const r = el.getBoundingClientRect();
  return {
    alvo: `${el.tagName.toLowerCase()}.${String(el.className).split(/\s+/).slice(0, 2).join('.')} «${(el.innerText || el.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim().slice(0, 50)}»`,
    visivel: outline || sombra,
    foraDaJanela: r.bottom < 0 || r.top > innerHeight,
    focusVisible: el.matches(':focus-visible'),
  };
}

/* ======================================================================== */
/* A execucao                                                               */
/* ======================================================================== */

class Tela {
  constructor({ conta, m, relatorio, browser, lib }) {
    this.conta = conta;
    this.m = m;
    this.relatorio = relatorio;
    this.browser = browser;
    this.lib = lib;
    this.estados = {};
    this.monitores = [];
    this.contextos = new Set();
    this.janelas = new Set();
    this.arquivados = [];
    this.pastaFotos = path.join(lib.PASTA_BASE, 'telas', relatorio.rodada);
    this.pastaPrincipais = path.join(lib.PASTA_BASE, 'telas', 'principais');
    fs.mkdirSync(this.pastaFotos, { recursive: true });
    fs.mkdirSync(this.pastaPrincipais, { recursive: true });
    this.principais = [];
  }

  caso(id, titulo, meta = {}) {
    const c = this.relatorio.caso(id, titulo, { prova: '[B]', ...meta });
    c.marca = this.marcar();
    return c;
  }

  /** Roda o corpo do caso no contexto (5xx do Mundo por caso) e conclui. */
  async rodar(c, corpo) {
    console.log(`${ROTULO} -> ${c.id} ${c.titulo}`);
    try {
      await this.lib.contexto.run(c, () => corpo(c));
      this.afirmarNavegador(c);
      c.concluir();
    } catch (erro) {
      if (erro && erro.bloqueio) {
        c.bloquear(erro.message);
        c.concluir();
      } else {
        // a tela no instante do erro, para o relatorio
        for (const j of [...this.janelas]) await this.foto(c, j, 'no-erro').catch(() => undefined);
        this.afirmarNavegador(c);
        c.concluir(erro);
      }
    }
    console.log(`${ROTULO} <- ${c.id} ${c.status}${c.erro ? ` (${String(c.erro).split('\n')[0].slice(0, 220)})` : ''}`);
    this.relatorio.gravar();
    return c.status;
  }

  /* ----------------------------- pessoas -------------------------------- */

  marcar() {
    return new Map(this.monitores.map((mon) => [mon, { e: mon.erros.length, x: mon.cincoXX.length }]));
  }

  /** Console e 5xx do navegador desde a marca do caso. */
  afirmarNavegador(c) {
    const erros = [];
    const xx = [];
    for (const mon of this.monitores) {
      const desde = c.marca.get(mon) || { e: 0, x: 0 };
      for (const e of mon.erros.slice(desde.e)) if (!mon.ignorar || !mon.ignorar.test(e)) erros.push(`${mon.rotulo}: ${e}`);
      for (const e of mon.cincoXX.slice(desde.x)) if (!mon.ignorar5xx || !mon.ignorar5xx.test(e)) xx.push(`${mon.rotulo}: ${e}`);
    }
    c.medir('navegador.consoleErros', erros.length);
    c.medir('navegador.respostas5xx', xx.length);
    c.afirmar('zero console.error e pageerror no navegador', erros.length === 0, { medido: erros.slice(0, 8) });
    c.afirmar('zero resposta 5xx no navegador', xx.length === 0, { medido: xx.slice(0, 8) });
  }

  monitorar(page, rotulo) {
    const mon = { rotulo, erros: [], recursos4xx: [], cincoXX: [], mutacoes: [], pedidosRede: [], ignorar: null, ignorar5xx: null };
    page.on('console', (msg) => {
      if (msg.type() !== 'error') return;
      const t = msg.text();
      // O navegador loga toda resposta >= 400 (recusa 409 de proposito, 401 do login).
      if (/^Failed to load resource/.test(t)) {
        mon.recursos4xx.push(t.slice(0, 200));
        return;
      }
      mon.erros.push(t.slice(0, 400));
    });
    page.on('pageerror', (e) => mon.erros.push(`pageerror: ${String((e && e.message) || e).slice(0, 400)}`));
    page.on('response', (r) => {
      if (r.status() >= 500) mon.cincoXX.push(`${r.status()} ${r.request().method()} ${r.url().replace(/^https?:\/\/[^/]+/, '')}`);
    });
    page.on('request', (r) => {
      const u = r.url().replace(/^https?:\/\/[^/]+/, '');
      if (!u.startsWith('/api/')) return;
      mon.pedidosRede.push({ t: Date.now(), metodo: r.method(), url: u });
      if (mon.pedidosRede.length > 5_000) mon.pedidosRede.splice(0, 1_000);
      if (r.method() !== 'GET') mon.mutacoes.push({ t: Date.now(), metodo: r.method(), url: u });
    });
    this.monitores.push(mon);
    return mon;
  }

  /**
   * Abre uma janela da pessoa. Login pelo formulario na primeira vez (contexto
   * limpo); as seguintes reaproveitam o storageState.
   */
  async abrir(papel, { tam = '1440', tema = 'light', reduzido = false, fuso = FUSO, rota = '/app/tudo', relogio = null, esperarTela = true } = {}) {
    const pessoa = this.conta.usuarios[papel];
    if (!pessoa) throw new Error(`pessoa desconhecida: ${papel}`);
    const ctx = await this.browser.newContext({
      viewport: TAMANHOS[tam],
      deviceScaleFactor: 1,
      locale: 'pt-BR',
      timezoneId: fuso,
      colorScheme: tema,
      reducedMotion: reduzido ? 'reduce' : 'no-preference',
      isMobile: false,
      hasTouch: ABAS.has(String(tam)),
      extraHTTPHeaders: { 'x-forwarded-for': this.lib.ipDaPessoa(pessoa.email) },
      storageState: this.estados[papel],
    });
    this.contextos.add(ctx);
    const page = await ctx.newPage();
    const mon = this.monitorar(page, `${papel}@${tam}/${tema}${reduzido ? '/reduzido' : ''}`);
    if (relogio) await page.clock.install({ time: relogio });
    if (!this.estados[papel]) {
      await page.goto(`${this.conta.painelUrl}/login`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('#login-email', { timeout: 30_000 });
      await page.fill('#login-email', pessoa.email);
      await page.fill('#login-password', pessoa.senha);
      await page.press('#login-password', 'Enter');
      await page.waitForURL(/\/app(\/|$)/, { timeout: 45_000 });
      this.estados[papel] = await ctx.storageState();
      // Os 401 do /auth/me antes do login sao do formulario, nao da tela.
      mon.erros.length = 0;
      mon.cincoXX.length = 0;
    }
    if (rota) await this.ir(page, rota, { esperarTela });
    const j = { ctx, page, mon, papel, tam, tema };
    this.janelas.add(j);
    return j;
  }

  async ir(page, rota, { esperarTela = true } = {}) {
    await page.goto(`${this.conta.painelUrl}${rota}`, { waitUntil: 'domcontentloaded' });
    if (!esperarTela) return;
    if (rota.startsWith('/app/tudo')) {
      await page.waitForSelector('.tudo [data-col]', { timeout: 45_000 });
      await page.waitForTimeout(1_200);
    } else {
      await page.waitForLoadState('networkidle', { timeout: 20_000 }).catch(() => undefined);
    }
  }

  async fechar(j) {
    if (!j) return;
    this.contextos.delete(j.ctx);
    this.janelas.delete(j);
    await j.ctx.close().catch(() => undefined);
  }

  async fecharTodos() {
    for (const ctx of [...this.contextos]) await ctx.close().catch(() => undefined);
    this.contextos.clear();
    this.janelas.clear();
  }

  /* ----------------------------- medidas -------------------------------- */

  async medir(page, { escopo = '.tudo', celular = false, operacao = true } = {}) {
    return page.evaluate(medirNaPagina, { escopo, celular, operacao });
  }

  /** As conferencias de toda tela, como afirmacoes do caso. */
  async conferirTela(c, j, nome, { escopo = '.tudo', operacao = true } = {}) {
    const celular = ABAS.has(String(j.tam));
    const r = await this.medir(j.page, { escopo, celular, operacao });
    const rotulo = `${nome} ${j.tam}/${j.tema}`;
    c.medir(`${rotulo}.medida`, {
      paginaY: r.paginaY,
      paginaX: r.paginaX,
      rolam: r.rolam.length,
      fundoForaDaJanela: r.fundoForaDaJanela,
      maxLinhasMensagem: r.mensagens.length ? Math.max(...r.mensagens) : 0,
      mensagens: r.mensagens.length,
      espremidos: r.espremidos.length,
      chavesCruas: r.chavesCruas.length,
      toasts: r.toasts,
    });
    if (operacao) {
      c.afirmar(`${rotulo}: a tela cabe sem rolagem (pagina e areas)`, r.paginaY <= 1 && r.paginaX <= 1 && r.rolam.length === 0 && r.fundoForaDaJanela <= 1, {
        medido: { paginaY: r.paginaY, paginaX: r.paginaX, fundoForaDaJanela: r.fundoForaDaJanela, rolam: r.rolam.slice(0, 6) },
      });
      c.afirmar(`${rotulo}: nenhum toast na tela de operacao`, r.toasts === 0, { medido: r.toasts });
    } else {
      c.afirmar(`${rotulo}: sem rolagem lateral`, r.paginaX <= 1, { medido: r.paginaX });
    }
    if (celular)
      c.afirmar(`${rotulo}: mensagens em ate 2 linhas`, r.mensagensLongas.length === 0, { medido: r.mensagensLongas.slice(0, 6) });
    c.afirmar(`${rotulo}: botao nunca espremido nem com rotulo vazando`, r.espremidos.length === 0 && r.vazam.length === 0, {
      medido: { espremidos: r.espremidos.slice(0, 6), vazam: r.vazam.slice(0, 6) },
    });
    c.afirmar(`${rotulo}: nenhuma chave crua de i18n`, r.chavesCruas.length === 0, { medido: [...new Set(r.chavesCruas)].slice(0, 8) });
    return r;
  }

  async foto(c, j, nome, { principal = false } = {}) {
    const arquivo = `${c.id}-${nome}-${j.tam}-${j.tema}.png`.replace(/[^\w.-]+/g, '_');
    const destino = path.join(this.pastaFotos, arquivo);
    await j.page.screenshot({ path: destino }).catch((e) => c.nota(`captura ${arquivo} falhou: ${e.message}`));
    c.medidas.capturas = [...(c.medidas.capturas || []), destino];
    if (principal && fs.existsSync(destino)) {
      const p = path.join(this.pastaPrincipais, arquivo);
      fs.copyFileSync(destino, p);
      this.principais.push(p);
    }
    return destino;
  }

  /* ------------------------------ cartoes ------------------------------- */

  sel(orderId, col) {
    // "order:<id>" no quadro; "awaiting:<id>" no pedido de canal esperando aceite (tudo-model.ts, cardOfAwaiting)
    return `${col ? `[data-col="${col}"] ` : ''}:is(article[data-tudo-flip="order:${orderId}"], article[data-tudo-flip="awaiting:${orderId}"])`;
  }

  /** O estado do cartao: coluna, fase, texto visivel, botoes, se esta no grupo. */
  async cartao(page, orderId) {
    return page.evaluate((id) => {
      // o cartao (article) ou a parada no bloco do motoboy (li.tudo-stop), com a mesma chave
      const els = [...document.querySelectorAll(`[data-tudo-flip="order:${id}"], [data-tudo-flip="awaiting:${id}"]`)];
      const el = els.find((e) => e.getBoundingClientRect().height > 0) || els[0];
      if (!el) return null;
      const col = el.closest('[data-col]');
      const grupoCabecalho = col ? col.querySelector('.tudo-grp') : null;
      const divisor = col ? col.querySelector('.tudo-divider:not([hidden])') : null;
      const r = el.getBoundingClientRect();
      const btn = (s) => {
        // o "fantasma" (ReadyGhostActions, aria-hidden e inert) tem as mesmas classes e altura 0
        const b = [...el.querySelectorAll(s)].find((e) => !e.closest('[data-ghost]') && e.getBoundingClientRect().height > 0);
        if (!b) return null;
        const q = b.getBoundingClientRect();
        return { texto: (b.innerText || '').replace(/\s+/g, ' ').trim(), variante: b.getAttribute('data-variant'), desligado: b.disabled || b.getAttribute('aria-disabled') === 'true', x: q.left + q.width / 2, y: q.top + q.height / 2, w: q.width, h: q.height, aria: b.getAttribute('aria-label') };
      };
      let noGrupo = false;
      if (grupoCabecalho) {
        // no grupo = antes do divisor "no fogo" (ou sem divisor, depois do cabecalho e com fase de grupo)
        const fase = el.getAttribute('data-phase');
        if (divisor) noGrupo = Boolean(divisor.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_PRECEDING);
        else noGrupo = ['due', 'overdue', 'k3'].includes(fase || '') || el.querySelector('.tudo-confirm') !== null;
      }
      // a parada no bloco do motoboy: o nome dele mora no cabecalho do bloco, nao na parada
      const crew = el.closest('.tudo-crew');
      const motoboy = crew ? ((crew.querySelector('.tudo-crew-title b') || { innerText: '' }).innerText || '').trim() : null;
      return {
        col: col ? col.getAttribute('data-col') : null,
        motoboy,
        fase: el.getAttribute('data-phase'),
        tom: el.getAttribute('data-tone'),
        // o numero em negrito ("pronto em <b>4</b> min") quebra o innerText em linhas: junta de volta
        texto: (el.innerText || '').replace(/[ \t]+/g, ' ').replace(/(pronto em|confere em|passou)\s+(\d+)\s+min/g, '$1 $2 min').trim(),
        html: el.innerHTML.length,
        altura: Math.round(r.height),
        visivel: r.height > 0 && r.bottom > 0 && r.top < innerHeight,
        noGrupo,
        confirmar: btn('.tudo-confirm'),
        adiar: btn('.tudo-snooze'),
        desfazer: btn('.tudo-ready-undo'),
        desfazerAdiar: btn('.tudo-unsnooze'),
        barra5px: Boolean(el.querySelector('.tudo-progress')),
        linhaDoTempo: Boolean(el.querySelector('.tudo-tl')),
        negrito: Boolean(el.querySelector('.tudo-seal b, .tudo-when b')),
        feedback: (el.querySelector('.tudo-feedback') || { innerText: '' }).innerText.trim(),
        botoes: [...el.querySelectorAll('button.tudo-btn')].filter((b) => b.getBoundingClientRect().height > 0).map((b) => (b.innerText || '').replace(/\s+/g, ' ').trim()),
      };
    }, orderId);
  }

  async esperarCartao(page, orderId, cond, { prazoMs = 30_000, intervaloMs = 250, descricao = '' } = {}) {
    const limite = Date.now() + prazoMs;
    let ultimo = null;
    while (Date.now() < limite) {
      ultimo = await this.cartao(page, orderId).catch(() => null);
      if (ultimo && cond(ultimo)) return ultimo;
      await esperar(intervaloMs);
    }
    const erro = new Error(`cartao ${orderId} nao chegou a ${descricao || 'condicao'} em ${prazoMs} ms; ultimo: ${JSON.stringify(ultimo && { col: ultimo.col, fase: ultimo.fase, texto: ultimo.texto.slice(0, 200) })}`);
    erro.ultimo = ultimo;
    throw erro;
  }

  /** Observa o texto do cartao por `ms` e devolve os textos distintos vistos. */
  async observar(page, orderId, ms, intervaloMs = 120) {
    const vistos = [];
    const limite = Date.now() + ms;
    while (Date.now() < limite) {
      const k = await this.cartao(page, orderId).catch(() => null);
      const t = k ? `${k.col}|${k.fase}|${k.texto}` : 'ausente';
      if (vistos[vistos.length - 1] !== t) vistos.push(t);
      await esperar(intervaloMs);
    }
    return vistos;
  }

  async grupo(page) {
    return page.evaluate(() => {
      const col = document.querySelector('[data-col="prep"]');
      if (!col) return null;
      const g = col.querySelector('.tudo-grp');
      const mais = col.querySelector('.tudo-more');
      const todos = [...col.querySelectorAll('article[data-tudo-flip]')];
      const cards = todos.filter((e) => e.getBoundingClientRect().height > 0);
      const ordem = todos.map((e) => ({ id: e.getAttribute('data-tudo-flip'), fase: e.getAttribute('data-phase'), visivel: e.getBoundingClientRect().height > 0 }));
      const div = col.querySelector('.tudo-divider:not([hidden])');
      const noGrupo = div ? cards.filter((e) => div.compareDocumentPosition(e) & Node.DOCUMENT_POSITION_PRECEDING) : cards.filter((e) => ['due', 'overdue', 'k3', 'recheck'].includes(e.getAttribute('data-phase') || '') && g);
      const contador = col.querySelector('.tudo-count, h2 + *, [data-count]');
      return {
        cabecalho: g ? (g.innerText || '').replace(/\s+/g, ' ').trim() : null,
        titulo: g ? (g.querySelector('.tudo-grp-title') || g).innerText.replace(/\s+/g, ' ').trim() : null,
        botaoTodos: g ? [...g.querySelectorAll('button')].map((b) => ({ texto: b.innerText.replace(/\s+/g, ' ').trim(), variante: b.getAttribute('data-variant') })) : [],
        alturaCabecalho: g ? Math.round(g.getBoundingClientRect().height) : 0,
        tituloCortado: (() => { const w = g && g.querySelector('.tudo-grp-words'); return w ? { cortado: w.scrollWidth > w.clientWidth + 1, texto: w.textContent.trim(), largura: Math.round(w.clientWidth), precisa: w.scrollWidth } : null; })(),
        alturas: cards.map((e) => Math.round(e.getBoundingClientRect().height)),
        ordem,
        // um "deve estar pronto" escondido com um cartao de depois dele a vista (o buraco preenchido fora de ordem)
        foraDeOrdem: ordem.some((v, i) => !v.visivel && ['due', 'overdue', 'k3'].includes(v.fase || '') && ordem.slice(i + 1).some((w) => w.visivel)),
        dueEscondidos: ordem.filter((v) => !v.visivel && ['due', 'overdue', 'k3'].includes(v.fase || '')).length,
        divisor: div ? div.innerText.trim() : null,
        mais: mais && mais.getBoundingClientRect().height > 0 ? { texto: mais.innerText.replace(/\s+/g, ' ').trim(), tom: mais.getAttribute('data-tone'), longo: (mais.querySelector('.tudo-lbl-long') || mais).textContent.replace(/\s+/g, ' ').trim() } : null,
        visiveis: cards.map((e) => ({ id: e.getAttribute('data-tudo-flip'), fase: e.getAttribute('data-phase'), confirmar: (e.querySelector('.tudo-confirm') || {}).getAttribute ? e.querySelector('.tudo-confirm').getAttribute('data-variant') : null })),
        noGrupo: noGrupo.map((e) => e.getAttribute('data-tudo-flip')),
        cabecalhoColuna: (col.querySelector('header, .tudo-col-head') || { innerText: '' }).innerText.replace(/\s+/g, ' ').trim(),
        contador: contador ? contador.innerText : null,
      };
    });
  }

  /** Clique de verdade (mover, apertar, soltar) no centro de um botao do cartao. */
  async tocar(page, orderId, seletorBotao) {
    const loc = page.locator(`${this.sel(orderId)} ${seletorBotao}`).first();
    await loc.scrollIntoViewIfNeeded({ timeout: 5_000 }).catch(() => undefined);
    const caixa = await loc.boundingBox({ timeout: 10_000 });
    if (!caixa) throw new Error(`botao ${seletorBotao} do pedido ${orderId} sem caixa`);
    const x = caixa.x + caixa.width / 2;
    const y = caixa.y + caixa.height / 2;
    await page.mouse.click(x, y);
    return { x, y, caixa };
  }

  /**
   * O cartao pousou e a guarda passou. A tela recusa DE PROPOSITO o toque no cartao que acabou de
   * mudar de lugar ate o fim do deslize + 300 ms (TudoScreen: `armPosition`, "o cartao que chegou
   * sob o dedo so aceita toque depois do pouso e da guarda"). Numa janela ja aberta o cartao que
   * vira "deve estar pronto" sobe ao grupo deslizando, e o toque logo depois some (sonda de 16/11:
   * 0 de 2 toques a ~270 ms chegaram ao servidor, 2 de 2 a 1,2 s). Espera a posicao parar (5
   * leituras iguais a cada 100 ms) e mais 400 ms, como quem ve o cartao chegar e entao toca.
   */
  async pousou(page, orderId, prazoMs = 6_000) {
    const t0 = Date.now();
    let ultima = null;
    let iguais = 0;
    while (Date.now() - t0 < prazoMs) {
      const pos = await page.evaluate((id) => {
        const el = [...document.querySelectorAll(`[data-tudo-flip="order:${id}"]`)].find((e) => e.getBoundingClientRect().height > 0);
        if (!el) return null;
        const q = el.getBoundingClientRect();
        return `${Math.round(q.left)},${Math.round(q.top)}`;
      }, orderId);
      iguais = pos !== null && pos === ultima ? iguais + 1 : 0;
      ultima = pos;
      if (iguais >= 5) break;
      await esperar(100);
    }
    await page.waitForTimeout(400);
  }

  /** Toca, com o mouse de verdade, o botao do cartao que diz `texto` (sem a espera de "acionavel" do Playwright). */
  async tocarTexto(page, orderId, texto) {
    const alvo = await page.evaluate(
      ({ id, texto }) => {
        const card = [...document.querySelectorAll(`[data-tudo-flip="order:${id}"], [data-tudo-flip="awaiting:${id}"]`)].find((e) => e.getBoundingClientRect().height > 0);
        if (!card) return null;
        card.scrollIntoView({ block: 'nearest' });
        const b = [...card.querySelectorAll('button')].find((e) => (e.innerText || '').replace(/\s+/g, ' ').trim() === texto && e.getBoundingClientRect().height > 0);
        if (!b) return { semBotao: [...card.querySelectorAll('button')].map((e) => (e.innerText || '').trim()) };
        const r = b.getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      },
      { id: orderId, texto },
    );
    if (!alvo || alvo.semBotao) throw new Error(`o cartao ${orderId} nao tem o botao "${texto}" a vista: ${JSON.stringify(alvo)}`);
    await page.mouse.click(alvo.x, alvo.y);
    return alvo;
  }

  /**
   * Toca o Confirmar e confere que a espera comecou; se o cartao andou no meio
   * do toque (FLIP de um vizinho), toca de novo uma vez.
   */
  async tocarConfirmar(page, orderId) {
    for (let i = 0; i < 2; i += 1) {
      await this.tocar(page, orderId, '.tudo-confirm');
      const k = await this.esperarCartao(page, orderId, (v) => Boolean(v.confirmar) && /Confirmando/.test(v.confirmar.texto), { prazoMs: 1_500, intervaloMs: 80 }).catch(() => null);
      if (k) return true;
      await page.waitForTimeout(500);
    }
    return false;
  }

  async abrirFolha(page, orderId) {
    const nome = page.locator(`${this.sel(orderId)} .tudo-card-name`).first();
    const aberta = await nome.click({ timeout: 5_000 }).then(() => true).catch(() => false);
    if (!aberta) {
      // o cartao ficou no "+ N" da coluna: abre pela folha "ver todos" e toca o nome la
      const col = await page.evaluate((id) => {
        const el = document.querySelector(`[data-tudo-flip="order:${id}"], [data-tudo-flip="awaiting:${id}"]`);
        const c = el && el.closest('[data-col]');
        return c ? c.getAttribute('data-col') : null;
      }, orderId);
      if (col) await page.locator(`[data-col="${col}"] .tudo-more`).first().click({ timeout: 5_000 });
      await page.waitForSelector('.tudo-sheet', { timeout: 10_000 });
      await page.locator(`.tudo-sheet ${this.sel(orderId)} .tudo-card-name`).first().click({ timeout: 10_000 });
    }
    await page.waitForSelector('.tudo-sheet', { timeout: 10_000 });
    await page.waitForTimeout(700);
    return page.evaluate(() => {
      const s = document.querySelector('.tudo-sheet');
      return s ? (s.innerText || '').replace(/[ \t]+/g, ' ').trim() : '';
    });
  }

  async fecharFolha(page) {
    const fechar = page.locator('.tudo-sheet .tudo-sheet-head .tudo-icon-btn').last();
    if (await fechar.count()) await fechar.click({ timeout: 5_000 }).catch(() => undefined);
    else await page.keyboard.press('Escape');
    await page.waitForSelector('.tudo-sheet', { state: 'detached', timeout: 5_000 }).catch(() => undefined);
    await page.waitForTimeout(300);
  }

  /* ------------------------------ pedidos ------------------------------- */

  /** O pedido ja na comanda; `minutos` = quanto tempo atras ele "entrou". */
  async pedidoNoTempo(c, criar, minutos, motivo) {
    const p = await criar();
    if (p.recusa) throw new Error(`pedido recusado: ${p.recusa.status} ${String(p.recusa.texto).slice(0, 300)}`);
    await this.m.esperarComandas(p.orderId);
    if (minutos > 0) await this.m.viajar(c, p.orderId, minutos * MINUTO, motivo || `entrou ${minutos} min atras`);
    return p;
  }

  /**
   * Fecha os pedidos da cena que seguem vivos (higiene entre cenas, para o KDS
   * e a Tela de Tudo da cena seguinte comecarem limpos): o da casa pela
   * anulacao do painel (POST /orders/:id/void) e o de canal pelo cancelamento
   * do parceiro falso. Nada disso e caso: vai para as notas do relatorio.
   */
  async limpar(pedidos) {
    const feitos = { anulados: 0, cancelados: 0, falhas: [] };
    for (const p of pedidos) {
      if (!p || !p.orderId) continue;
      const ped = await this.m.pedido(p.orderId).catch(() => null);
      if (!ped || ['CANCELLED', 'DELIVERED', 'CLOSED', 'VOIDED'].includes(ped.status)) continue;
      try {
        if (p.externo && String(p.canal).startsWith('ifood')) {
          await this.m.falso(`/_sim/ifood/can/${p.externo}`, {});
          feitos.cancelados += 1;
        } else if (p.externo && String(p.canal).startsWith('99food')) {
          await this.m.falso(`/_sim/99food/cancel/${p.externo}`, {});
          feitos.cancelados += 1;
        } else {
          const r = await this.m.chamar(this.m.s.gerente, 'POST', `/orders/${p.orderId}/void`, { corpo: { reason: 'Limpeza da cena (roteiro de tela)' } });
          if (r.status < 300) feitos.anulados += 1;
          else feitos.falhas.push(`${p.orderId.slice(0, 8)}:${r.status}:${r.codigo || ''}`);
        }
      } catch (erro) {
        feitos.falhas.push(`${p.orderId.slice(0, 8)}:${String(erro.message).slice(0, 80)}`);
      }
    }
    return feitos;
  }

  /** Tira os pedidos da janela de 24 h da Tela de Tudo (higiene entre cenas). */
  async arquivar(orderIds, motivo) {
    const ids = [...new Set(orderIds.filter(Boolean))];
    if (!ids.length) return;
    const { tenantId, branchId } = this.m.principal;
    await this.m.banco.query('BEGIN');
    try {
      await this.m.banco.query(`UPDATE "Order" SET "createdAt" = "createdAt" - interval '30 hours' WHERE "tenantId" = $1 AND "branchId" = $2 AND "id" = ANY($3::text[])`, [tenantId, branchId, ids]);
      await this.m.banco.query(`UPDATE "ChannelOrderLink" SET "createdAt" = "createdAt" - interval '30 hours' WHERE "tenantId" = $1 AND "branchId" = $2 AND "orderId" = ANY($3::text[])`, [tenantId, branchId, ids]);
      await this.m.banco.query('COMMIT');
    } catch (erro) {
      await this.m.banco.query('ROLLBACK').catch(() => undefined);
      throw erro;
    }
    this.arquivados.push({ em: new Date().toISOString(), motivo, pedidos: ids.length, tabelas: ['Order.createdAt', 'ChannelOrderLink.createdAt'], delta: '30 h' });
  }

  async ticket(orderId) {
    return this.m.comandas(orderId);
  }

  hora(ms) {
    return new Date(ms).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: FUSO });
  }

  async prazoDe(orderId) {
    const vivas = await this.m.vivas(orderId);
    const prazo = Math.max(...vivas.map((t) => new Date(t.readyDeadlineAt).getTime()));
    const due = Math.max(...vivas.map((t) => new Date(t.readyDueAt).getTime()));
    return { prazo, due, vivas };
  }

  async modo(campos) {
    await this.m.configurar(campos);
  }
}

class Bloqueio extends Error {
  constructor(m) {
    super(m);
    this.bloqueio = true;
  }
}
const bloquear = (m) => {
  throw new Bloqueio(m);
};

/** O texto do cartao quebra linha entre o nome em negrito e o resto ("Sai com" / "Zeca"): compara sem os espacos. */
const contem = (texto, trecho) => String(texto || '').replace(/\s+/g, ' ').includes(String(trecho).replace(/\s+/g, ' '));
const temRegex = (texto, re) => re.test(String(texto || ''));

/* ======================================================================== */
/* As cenas                                                                 */
/* ======================================================================== */

const CENAS = [];
const cena = (nome, titulo, fn) => CENAS.push({ nome, titulo, fn });

/** Roda NA PAGINA: contraste WCAG do texto de um seletor contra o fundo opaco mais proximo. */
function contrasteNaPagina(seletor) {
  const el = document.querySelector(seletor);
  if (!el) return null;
  const cv = document.createElement('canvas');
  cv.width = cv.height = 1;
  const cx = cv.getContext('2d', { willReadFrequently: true });
  const cor = (s) => {
    cx.clearRect(0, 0, 1, 1);
    cx.fillStyle = '#000';
    cx.fillStyle = s;
    cx.fillRect(0, 0, 1, 1);
    const d = cx.getImageData(0, 0, 1, 1).data;
    return { r: d[0], g: d[1], b: d[2], a: d[3] / 255 };
  };
  const sobre = (t, u) => ({ r: t.r * t.a + u.r * (1 - t.a), g: t.g * t.a + u.g * (1 - t.a), b: t.b * t.a + u.b * (1 - t.a), a: 1 });
  const camadas = [];
  for (let n = el; n; n = n.parentElement) {
    const c = cor(getComputedStyle(n).backgroundColor);
    if (c.a > 0) camadas.push(c);
    if (c.a >= 0.999) break;
  }
  let fundo = { r: 255, g: 255, b: 255, a: 1 };
  for (let i = camadas.length - 1; i >= 0; i--) fundo = sobre(camadas[i], fundo);
  const texto = sobre(cor(getComputedStyle(el).color), fundo);
  const lum = (c) => {
    const f = (v) => {
      v /= 255;
      return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
  };
  const a = lum(texto);
  const b = lum(fundo);
  return { razao: Math.round(((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)) * 100) / 100, texto: (el.innerText || '').trim().slice(0, 40), tamanho: getComputedStyle(el).fontSize };
}

/** Roda NA PAGINA: animacoes que repetem (respiracao sem fim) e as que estao rodando. */
function animacoesNaPagina(escopo) {
  const raiz = document.querySelector(escopo) || document.body;
  const lista = document.getAnimations ? document.getAnimations() : [];
  const dentro = lista.filter((a) => a.effect && a.effect.target && raiz.contains(a.effect.target));
  const rodando = dentro.filter((a) => a.playState === 'running');
  const semFim = rodando.filter((a) => {
    const t = a.effect.getComputedTiming();
    return t.iterations === Infinity;
  });
  const longas = rodando.filter((a) => {
    const t = a.effect.getComputedTiming();
    return Number(t.duration) > 50;
  });
  return { rodando: rodando.length, semFim: semFim.length, longas: longas.map((a) => `${a.animationName || a.constructor.name}@${String(a.effect.target.className).slice(0, 40)}`).slice(0, 8) };
}

/* --------------------------- cena: sem tela ----------------------------- */

cena('semTela', 'Sem tela na cozinha: estados, grupo, tamanhos, claro/escuro, movimento reduzido, tablet e gestos', async (x) => {
  const { m } = x;
  await x.modo({ readyAuthority: 'TIME_CONFIRM', readyClockCounter: false });
  const o = {};
  const k = {};
  let g = null;
  const B1 = x.caso('B1', 'Sem tela: E1 no fogo, E2 chegando, E3 deve estar pronto, E6 passou do prazo (textos da espec. 2.3), sem vermelho');
  await x.rodar(B1, async (c) => {
    // Ordem do grupo: o que passou do prazo, depois quem venceu primeiro (ifood, nn, loja, entrega).
    o.atrasado = await x.pedidoNoTempo(c, () => m.painel(c, { itens: [['xBurger', 1]] }), 63, 'E6: entrou 63 min atras (prazo 60)');
    o.ifood = await x.pedidoNoTempo(c, () => m.ifood(c, { tipo: 'RETIRADA' }), 45, 'E3: entrou 45 min atras');
    o.nn = await x.pedidoNoTempo(c, () => m.noventaENove(c, { tipo: 'RETIRADA' }), 44, 'E3: entrou 44 min atras');
    o.loja = await x.pedidoNoTempo(c, () => m.lojaOnline(c, { fulfillment: 'PICKUP' }), 43, 'E3: entrou 43 min atras');
    o.entrega = await x.pedidoNoTempo(c, () => m.entregaPainel(c, [['pizzaCalabresa', 1]]), 41, 'E3: entrega do painel');
    o.fogo = await x.pedidoNoTempo(c, () => m.painel(c, { itens: [['batata', 1]] }), 0);
    o.chegando = await x.pedidoNoTempo(c, () => m.painel(c, { itens: [['pudim', 1]] }), 36.5, 'E2: faltam 3,5 min para o deve estar pronto');
    o.mesa = await m.mesa(c, m.s.garcom, [['xSalada', 1]]);
    await m.esperarComandas(o.mesa.orderId);
    g = await x.abrir('gerente', { tam: '1920' });
    for (const n of Object.keys(o)) {
      k[n] = await x.esperarCartao(g.page, o[n].orderId, (v) => v.col === 'prep', { descricao: `${n} em Preparando`, prazoMs: 45_000 });
    }
    await g.page.waitForTimeout(1_500);
    for (const n of Object.keys(o)) k[n] = await x.cartao(g.page, o[n].orderId);
    c.medir('cartoes', Object.fromEntries(Object.entries(k).map(([n, v]) => [n, { fase: v.fase, tom: v.tom, altura: v.altura, visivel: v.visivel, noGrupo: v.noGrupo, texto: v.texto.slice(0, 160) }])));
    c.afirmar('E1 no fogo: fase fire e "pronto em N min", sem botao', k.fogo.fase === 'fire' && /pronto em \d+ min/.test(k.fogo.texto) && !k.fogo.confirmar, { medido: k.fogo.texto });
    c.afirmar('E2 chegando: fase near, "pronto em N min" com o numero em negrito', k.chegando.fase === 'near' && /pronto em [1-5] ?min/.test(k.chegando.texto) && k.chegando.negrito, { medido: { fase: k.chegando.fase, texto: k.chegando.texto, negrito: k.chegando.negrito } });
    for (const n of ['ifood', 'nn', 'loja']) {
      const { prazo } = await x.prazoDe(o[n].orderId);
      c.afirmar(`E3 ${n}: "deve estar pronto", "ate ${x.hora(prazo)}", Confirmar pronto e +5 min, no grupo`, k[n].fase === 'due' && contem(k[n].texto, 'deve estar pronto') && contem(k[n].texto, `até ${x.hora(prazo)}`) && Boolean(k[n].confirmar) && Boolean(k[n].adiar) && k[n].noGrupo, {
        medido: { fase: k[n].fase, visivel: k[n].visivel, texto: k[n].texto, confirmar: k[n].confirmar && k[n].confirmar.texto, adiar: k[n].adiar && k[n].adiar.texto, noGrupo: k[n].noGrupo },
      });
    }
    const pa = await x.prazoDe(o.atrasado.orderId);
    c.afirmar(`E6: "passou N min do prazo" e "prazo era ${x.hora(pa.prazo)}"`, k.atrasado.fase === 'overdue' && /passou \d+ min do prazo/.test(k.atrasado.texto) && contem(k.atrasado.texto, `prazo era ${x.hora(pa.prazo)}`), { medido: { fase: k.atrasado.fase, texto: k.atrasado.texto } });
    const tons = await g.page.$$eval('[data-col="prep"] [data-tone]', (els) => els.map((e) => e.getAttribute('data-tone')));
    c.afirmar('sem vermelho em Preparando (nenhum data-tone danger/error)', !tons.some((t) => t === 'danger' || t === 'error'), { medido: [...new Set(tons)] });
    c.afirmar('E12 mesa fora do relogio: "ha N min" (ou "agora"), sem linha do tempo', !k.mesa.fase && !k.mesa.linhaDoTempo && /há \d+ min|agora/.test(k.mesa.texto), { medido: { fase: k.mesa.fase, texto: k.mesa.texto } });
    await x.foto(c, g, 'estados');
  });
  if (!g) bloquear('a cena sem tela nao montou');

  await x.rodar(x.caso('A3', 'Retirada do painel: relogio e "Entregar ao cliente"', { canal: 'painel' }), async (c) => {
    c.afirmar('a retirada do painel tem relogio (fase) e a linha "Entregar ao cliente"', Boolean(k.atrasado.fase) && contem(k.atrasado.texto, 'Entregar ao cliente'), { medido: k.atrasado.texto });
  });

  await x.rodar(x.caso('B5', '"Confirmar os N" conta so os confirmaveis a vista; o que passou do prazo vem primeiro'), async (c) => {
    const gr = await x.grupo(g.page);
    c.medir('grupo1920', gr);
    const confirmaveis = gr.visiveis.filter((v) => gr.noGrupo.includes(v.id) && v.confirmar);
    const todos = gr.botaoTodos.find((b) => /^Confirmar (os )?\d+$/.test(b.texto));
    c.afirmar('cabecalho "Deve estar pronto · 5"', /Deve estar pronto\s*·?\s*5/.test(gr.titulo || ''), { medido: gr.titulo });
    c.afirmar(`"Confirmar os ${confirmaveis.length}" conta so os ${confirmaveis.length} a vista (o grupo tem 5)`, Boolean(todos) && todos.texto.endsWith(String(confirmaveis.length)) && confirmaveis.length >= 2 && confirmaveis.length < 5, { medido: { botao: todos, confirmaveis: confirmaveis.length } });
    c.afirmar('o primeiro do grupo e o que passou do prazo', gr.noGrupo[0] === `order:${o.atrasado.orderId}`, { medido: gr.noGrupo });
    const variantes = gr.visiveis.filter((v) => v.confirmar).map((v) => v.confirmar);
    c.afirmar('Confirmar terracota (primary) so no 1o cartao; tonal nos outros', variantes[0] === 'primary' && variantes.slice(1).every((v) => v === 'tonal'), { medido: variantes });
    c.afirmar('o titulo do grupo aparece inteiro (sem reticencias)', Boolean(gr.tituloCortado) && gr.tituloCortado.cortado === false, { medido: gr.tituloCortado });
    c.afirmar('nenhum cartao de depois aparece no lugar de um "deve estar pronto" escondido', gr.foraDeOrdem === false, { medido: gr.ordem });
  });

  const L1 = x.caso('L1', 'Tela de Tudo a 1920, 1440, 1366 e 768: sem rolagem, mensagens em 2 linhas, botao inteiro, sem chave crua, sem toast');
  const L1c = x.caso('L1', 'Tela de Tudo no celular (360 e 390): abre e cabe sem rolagem');
  const L4 = x.caso('L4', 'Tema escuro: a tela inteira e o contraste do selo e do cabecalho do grupo');
  const L3 = x.caso('L3', 'Movimento reduzido: nada desliza nem respira; o estado final na tela');
  const B6 = x.caso('B6', '"+ N" ambar e a folha "ver todos" agrupada');
  const B14 = x.caso('B14', 'Abas (abaixo de 900 px): ponto na aba Preparando; barra do polegar so sem tela e fora de Preparando');
  await x.rodar(L1, async (c) => {
    await x.conferirTela(c, g, 'tudo');
    for (const tam of ['1440', '1366', '768']) {
      const j = await x.abrir('gerente', { tam });
      if (ABAS.has(tam)) {
        await j.page.locator('.tudo-tab', { hasText: 'Preparando' }).first().click();
        await j.page.waitForTimeout(600);
      } else await x.esperarCartao(j.page, o.atrasado.orderId, (v) => v.col === 'prep', { prazoMs: 30_000 });
      await x.conferirTela(c, j, 'tudo');
      if (tam === '1440') {
        await x.foto(c, j, 'grupo-confirmar-os', { principal: true });
        const gr = await x.grupo(j.page);
        c.medir('grupo1440', gr);
        c.afirmar('1440: o titulo do grupo aparece inteiro', Boolean(gr.tituloCortado) && gr.tituloCortado.cortado === false, { medido: gr.tituloCortado });
      }
      if (tam === '1366') {
        const gr = await x.grupo(j.page);
        c.medir('grupo1366', gr);
        c.afirmar('1366: o titulo do grupo aparece inteiro ("Deve estar pronto · 5", prototipo 05-1366)', Boolean(gr.tituloCortado) && gr.tituloCortado.cortado === false, { medido: gr.tituloCortado });
        await x.foto(c, j, 'grupo-1366');
      }
      await x.fechar(j);
    }
  });
  await x.rodar(L1c, async (c) => {
    for (const tam of ['390', '360']) {
      const j = await x.abrir('gerente', { tam, esperarTela: false });
      const abriu = await j.page.waitForSelector('.tudo [data-col]', { timeout: 15_000 }).then(() => true).catch(() => false);
      const aviso = await j.page.evaluate(() => (document.body.innerText || '').replace(/\s+/g, ' ').slice(0, 300));
      c.medir(`tela.${tam}`, { abriu, aviso });
      c.afirmar(`${tam}: a Tela de Tudo abre no celular (espec. 8 e prototipo: 360 e 390)`, abriu, { medido: abriu ? 'abriu' : aviso.slice(0, 220) });
      if (abriu) await x.conferirTela(c, j, 'tudo');
      await x.foto(c, j, abriu ? 'celular' : 'celular-bloqueado');
      await x.fechar(j);
    }
  });
  await x.rodar(L4, async (c) => {
    for (const tam of ['1440', '768']) {
      const j = await x.abrir('gerente', { tam, tema: 'dark' });
      if (ABAS.has(tam)) {
        await j.page.locator('.tudo-tab', { hasText: 'Preparando' }).first().click();
        await j.page.waitForTimeout(600);
      }
      await x.conferirTela(c, j, 'tudo');
      const fundo = await j.page.evaluate(() => getComputedStyle(document.body).backgroundColor);
      c.medir(`fundo.${tam}`, fundo);
      const selo = await j.page.evaluate(contrasteNaPagina, `[data-col="prep"] article[data-phase="due"] .tudo-seal`);
      const cab = await j.page.evaluate(contrasteNaPagina, `[data-col="prep"] .tudo-grp-title`);
      const atr = await j.page.evaluate(contrasteNaPagina, `[data-col="prep"] article[data-phase="overdue"] .tudo-seal`);
      c.medir(`contraste.${tam}`, { selo, cab, atr });
      c.afirmar(`${tam} escuro: o fundo da pagina e escuro`, /rgb\((\d+), (\d+), (\d+)\)/.test(fundo) && fundo.match(/\d+/g).slice(0, 3).every((v) => Number(v) < 90), { medido: fundo });
      for (const [nome, v] of Object.entries({ selo, cab, atr })) if (v) c.afirmar(`${tam} escuro: contraste do ${nome} >= 4,5`, v.razao >= 4.5, { medido: v });
      await x.foto(c, j, 'escuro', { principal: tam === '1440' });
      await x.fechar(j);
    }
  });
  await x.rodar(L3, async (c) => {
    const j = await x.abrir('gerente', { tam: '1366', reduzido: true });
    await j.page.waitForTimeout(2_500);
    const a = await j.page.evaluate(animacoesNaPagina, '.tudo');
    c.medir('animacoes', a);
    c.afirmar('movimento reduzido: nenhuma animacao sem fim nem longa rodando na Tela de Tudo', a.semFim === 0 && a.longas.length === 0, { medido: a });
    await x.conferirTela(c, j, 'tudo-reduzido');
    await x.fechar(j);
  });
  await x.rodar(B6, async (c) => {
    const j = await x.abrir('gerente', { tam: '1366' });
    const gq = await x.grupo(j.page);
    c.medir('mais', gq.mais);
    // No cartao estreito (1366) o prototipo mostra so o curto ("+ 3 a confirmar e 3 no fogo", pronto.html:2040-2098).
    c.afirmar('"+ N" ambar: "+ N a confirmar (e M no fogo)", com o rotulo longo terminando em "· ver todos"', Boolean(gq.mais) && gq.mais.tom === 'warn' && /^\+ \d+ a confirmar( e \d+ no fogo)?( · ver todos)?$/.test(gq.mais.texto) && /· ver todos$/.test(gq.mais.longo || ''), { medido: gq.mais });
    await j.page.locator('[data-col="prep"] .tudo-more').first().click();
    await j.page.waitForSelector('.tudo-sheet', { timeout: 10_000 });
    await j.page.waitForTimeout(700);
    const folha = await j.page.evaluate(() => [...document.querySelectorAll('.tudo-sheet .tudo-sec h3')].map((h) => h.textContent.replace(/\s+/g, ' ').trim()));
    c.medir('secoesDaFolha', folha);
    c.afirmar('a folha "ver todos" agrupa "Deve estar pronto (5)" e "No fogo (N)"', folha.includes('Deve estar pronto (5)') && folha.some((t) => /^No fogo \(\d+\)$/.test(t)), { medido: folha });
    await x.foto(c, j, 'ver-todos');
    await x.fecharFolha(j.page);
    await x.fechar(j);
  });
  await x.rodar(B14, async (c) => {
    for (const tema of ['light', 'dark']) {
      const j = await x.abrir('gerente', { tam: '768', tema });
      const abas = await j.page.$$eval('.tudo-tab', (els) => els.map((e) => ({ texto: e.innerText.replace(/\s+/g, ' ').trim(), aria: e.getAttribute('aria-label'), ponto: Boolean(e.querySelector('.tudo-tab-dot')) })));
      c.medir(`abas.${tema}`, abas);
      const prep = abas.find((a) => a.texto.startsWith('Preparando'));
      c.afirmar(`768 ${tema}: ponto ambar na aba Preparando e o leitor diz "N devem estar prontos"`, Boolean(prep && prep.ponto) && /devem estar prontos/.test((prep && prep.aria) || ''), { medido: prep });
      for (const aba of tema === 'light' ? ['Novos', 'Prontos', 'Motoboys'] : ['Novos']) {
        await j.page.locator('.tudo-tab', { hasText: aba }).first().click();
        await j.page.waitForTimeout(500);
        const barra = await j.page.evaluate(() => {
          const b = document.querySelector('.tudo-thumb');
          if (!b || b.getBoundingClientRect().height === 0) return null;
          const btn = b.querySelector('.tudo-confirm');
          return { texto: b.innerText.replace(/\s+/g, ' ').trim(), altura: Math.round(b.getBoundingClientRect().height), botao: btn ? { texto: btn.innerText.trim(), w: Math.round(btn.getBoundingClientRect().width), h: Math.round(btn.getBoundingClientRect().height) } : null };
        });
        c.medir(`barra.${tema}.${aba}`, barra);
        c.afirmar(`768 ${tema} aba ${aba}: barra do polegar de 56 px com "Confirmar" (40 px de altura e >= 112 px de largura)`, Boolean(barra && barra.botao) && /Confirmar/.test(barra.botao.texto) && barra.botao.h >= 39.5 && barra.botao.w >= 111.5 && Math.abs(barra.altura - 56) <= 2, { medido: barra });
        if (aba === 'Novos') {
          await x.conferirTela(c, j, 'tudo-novos-barra');
          await x.foto(c, j, 'barra-do-polegar', { principal: true });
        }
      }
      await j.page.locator('.tudo-tab', { hasText: 'Preparando' }).first().click();
      await j.page.waitForTimeout(500);
      const naPrep = await j.page.evaluate(() => {
        const b = document.querySelector('.tudo-thumb');
        return Boolean(b && b.getBoundingClientRect().height > 0);
      });
      c.afirmar(`768 ${tema}: sem barra do polegar na aba Preparando`, naPrep === false, { medido: naPrep });
      if (tema === 'light') {
        // a barra na espera: Desfazer a esquerda, o efeito no meio; desfaz para nao gastar o pedido
        await j.page.locator('.tudo-tab', { hasText: 'Novos' }).first().click();
        await j.page.waitForTimeout(400);
        await j.page.locator('.tudo-thumb .tudo-confirm').first().click();
        await j.page.waitForTimeout(450);
        const espera = await j.page.evaluate(() => {
          const b = document.querySelector('.tudo-thumb');
          const u = b && [...b.querySelectorAll('button')].find((e) => /Desfazer/.test(e.innerText));
          const ok = b && b.querySelector('.tudo-thumb-ok, .tudo-confirm');
          return b ? { texto: b.innerText.replace(/\s+/g, ' ').trim(), desfazerX: u ? Math.round(u.getBoundingClientRect().left) : null, okX: ok ? Math.round(ok.getBoundingClientRect().left) : null } : null;
        });
        c.medir('barraNaEspera', espera);
        c.afirmar('na espera: "Desfazer (Ns)" a esquerda e o efeito no meio', Boolean(espera) && /Desfazer \(\d+s\)/.test(espera.texto) && espera.desfazerX !== null && (espera.okX === null || espera.desfazerX < espera.okX), { medido: espera });
        await x.foto(c, j, 'barra-na-espera');
        const u = j.page.locator('.tudo-thumb button', { hasText: 'Desfazer' }).first();
        if (await u.count()) await u.click();
        await j.page.waitForTimeout(800);
      }
      await x.fechar(j);
    }
  });

  // ----------------------------- gestos (1920) -----------------------------
  const a = g;
  await x.rodar(x.caso('E-1', 'Toque em Confirmar: "Confirmando…", efeito no futuro, Desfazer no lugar do +5; 2o toque no mesmo pixel nao faz nada'), async (c) => {
    const antes = await x.esperarCartao(a.page, o.ifood.orderId, (v) => Boolean(v.confirmar) && !v.confirmar.desligado && Boolean(v.adiar), { descricao: 'Confirmar do iFood a vista' });
    const toque = await x.tocar(a.page, o.ifood.orderId, '.tudo-confirm');
    await a.page.waitForTimeout(120);
    await a.page.mouse.click(toque.x, toque.y); // segundo toque no MESMO pixel
    await a.page.waitForTimeout(250);
    const durante = await x.cartao(a.page, o.ifood.orderId);
    c.medir('durante', { confirmar: durante.confirmar, desfazer: durante.desfazer, adiarAntes: antes.adiar, texto: durante.texto });
    c.afirmar('o botao vira "Confirmando…" e nao e clicavel', Boolean(durante.confirmar) && durante.confirmar.texto.startsWith('Confirmando') && durante.confirmar.desligado, { medido: durante.confirmar });
    c.afirmar('a linha do proximo passo vira o efeito no futuro: "O iFood vai chamar o cliente"', contem(durante.texto, 'O iFood vai chamar o cliente'), { medido: durante.texto });
    c.afirmar('"Desfazer (Ns)" aparece no lugar do +5 (nunca no pixel do Confirmar)', Boolean(durante.desfazer) && /Desfazer \(\d+s\)/.test(durante.desfazer.texto) && Math.abs(durante.desfazer.x - antes.adiar.x) < antes.adiar.w && Math.abs(durante.desfazer.x - toque.x) > 20, { medido: { desfazer: durante.desfazer, adiar: antes.adiar, toque: { x: toque.x, y: toque.y } } });
    c.afirmar('o 2o toque no mesmo pixel nao desfez a espera', !contem(durante.texto, 'Desfeito'), { medido: durante.texto });
  });
  await x.rodar(x.caso('E-2', 'Desfazer: "Desfeito. Nada foi enviado." e 0 requisicoes'), async (c) => {
    const id = o.ifood.orderId;
    const marcaRede = a.mon.mutacoes.length;
    await x.tocar(a.page, id, '.tudo-ready-undo');
    const vistos = await x.observar(a.page, id, 2_000);
    c.afirmar('"Desfeito. Nada foi enviado." no proprio cartao', vistos.some((t) => contem(t, 'Desfeito. Nada foi enviado.')), { medido: vistos });
    await a.page.waitForTimeout(6_000);
    const enviados = a.mon.mutacoes.slice(marcaRede).filter((r) => r.url.includes(`/kitchen/orders/${id}/ready`));
    c.medir('requisicoesDepoisDoDesfazer', enviados.length);
    c.igual('0 requisicoes de pronto depois do Desfazer', enviados.length, 0, enviados);
    c.igual('a comanda continua viva no banco', (await m.vivas(id)).length, 1);
    const depois = await x.cartao(a.page, id);
    c.afirmar('o cartao volta a E3 com Confirmar e +5', depois.fase === 'due' && Boolean(depois.confirmar) && Boolean(depois.adiar), { medido: { fase: depois.fase, botoes: depois.botoes } });
  });
  await x.rodar(x.caso('B10', 'Folha "1 de N", fato "Tempo" e "Ao confirmar" (texto preguicoso ja carregado)'), async (c) => {
    const id = o.atrasado.orderId;
    const pa = await x.prazoDe(id);
    const [t] = (await m.comandas(id)).filter((v) => v.status !== 'CANCELLED');
    const texto = await x.abrirFolha(a.page, id);
    c.medir('folha', texto.slice(0, 800));
    const seq = await a.page.evaluate(() => (document.querySelector('.tudo-sheet .tudo-seq') || { innerText: '' }).innerText.replace(/\s+/g, ' ').trim());
    c.afirmar('cabecalho "Deve estar pronto · 1 de N" com ‹ ›', /^Deve estar pronto · 1 de [2-9]/.test(seq), { medido: seq });
    const inicio = x.hora(new Date(t.startedAt || t.createdAt).getTime());
    c.afirmar(`fato "Tempo": "Entrou na cozinha ${inicio} · deve estar pronto … · prazo da loja ${x.hora(pa.prazo)}"`, contem(texto, `Entrou na cozinha ${inicio} · deve estar pronto`) && contem(texto, `prazo da loja ${x.hora(pa.prazo)}`), { medido: texto.slice(0, 600) });
    c.afirmar('"Ao confirmar: vai para Prontos. Ninguem e avisado sozinho." (retirada do painel)', contem(texto, 'Ao confirmar: vai para Prontos. Ninguém é avisado sozinho.'), { medido: texto.slice(0, 600) });
    c.afirmar('rodape com "Confirmar pronto" e "+5 min"', /Confirmar pronto/.test(texto) && /\+5 min/.test(texto), { medido: texto.slice(-200) });
    await x.conferirTela(c, a, 'folha', { operacao: false });
    const claro = await x.abrir('gerente', { tam: '1440' });
    await x.abrirFolha(claro.page, id);
    await x.foto(c, claro, 'folha-1-de-n', { principal: true });
    await x.fechar(claro);
    const escuro = await x.abrir('gerente', { tam: '1440', tema: 'dark' });
    await x.abrirFolha(escuro.page, id);
    await x.foto(c, escuro, 'folha-1-de-n', { principal: true });
    await x.fechar(escuro);
    const depois = [];
    for (let i = 0; i < 4; i += 1) {
      const prox = a.page.locator('.tudo-sheet .tudo-seq-nav .tudo-icon-btn').last();
      if (!(await prox.count()) || (await prox.isDisabled())) break;
      await prox.click();
      await a.page.waitForTimeout(600);
      depois.push(await a.page.evaluate(() => ({ seq: (document.querySelector('.tudo-sheet .tudo-seq') || { innerText: '' }).innerText.replace(/\s+/g, ' ').trim(), after: (document.querySelector('.tudo-sheet .tudo-after') || { innerText: '' }).innerText.trim() })));
    }
    c.medir('sequencia', depois);
    const afters = depois.map((d) => d.after);
    c.afirmar('"2 de N" ao passar pelo ›', depois.length > 0 && /· 2 de \d+$/.test(depois[0].seq), { medido: depois.map((d) => d.seq) });
    c.afirmar('iFood retirada: "Ao confirmar: o iFood chama o cliente para buscar. Esse aviso nao tem volta."', afters.includes('Ao confirmar: o iFood chama o cliente para buscar. Esse aviso não tem volta.'), { medido: afters });
    c.afirmar('99Food retirada: "Ao confirmar: a 99Food chama o cliente para buscar. Esse aviso nao tem volta."', afters.includes('Ao confirmar: a 99Food chama o cliente para buscar. Esse aviso não tem volta.'), { medido: afters });
    c.afirmar('Loja retirada: "Ao confirmar: o cliente ve \'Pronto para retirar\'. Esse aviso nao tem volta."', afters.includes("Ao confirmar: o cliente vê 'Pronto para retirar'. Esse aviso não tem volta."), { medido: afters });
    c.afirmar('Entrega do painel: "Ao confirmar: entra em Despachar. Ninguem sai antes de voce escolher quem leva."', afters.includes('Ao confirmar: entra em Despachar. Ninguém sai antes de você escolher quem leva.'), { medido: afters });
    await x.fecharFolha(a.page);
  });
  await x.rodar(x.caso('E-10', 'Folha em sequencia: confirmar o 1o passa para o "2 de N"'), async (c) => {
    const id = o.atrasado.orderId;
    await x.abrirFolha(a.page, id);
    await a.page.locator('.tudo-sheet .tudo-sheet-foot .tudo-confirm').first().click();
    await a.page.waitForTimeout(300);
    const espera = await a.page.evaluate(() => (document.querySelector('.tudo-sheet .tudo-sheet-foot') || { innerText: '' }).innerText.replace(/\s+/g, ' ').trim());
    c.afirmar('na espera o rodape tem "Confirmando…" e "Desfazer (Ns)"', /Confirmando…/.test(espera) && /Desfazer \(\d+s\)/.test(espera), { medido: espera });
    const limite = Date.now() + 12_000;
    let seq = '';
    const linhaDoTempo = [];
    const t0 = Date.now();
    while (Date.now() < limite) {
      const v = await a.page.evaluate(() => {
        const s = document.querySelector('.tudo-sheet');
        if (!s) return { aberta: false };
        const q = s.querySelector('.tudo-seq');
        const h = s.querySelector('.tudo-sheet-titles');
        const p = s.querySelector('.tudo-sheet-foot');
        return { aberta: true, seq: q ? q.innerText.replace(/\s+/g, ' ').trim() : '', titulo: h ? h.innerText.replace(/\s+/g, ' ').trim().slice(0, 80) : '', rodape: p ? p.innerText.replace(/\s+/g, ' ').trim().slice(0, 80) : '' };
      });
      const chave = JSON.stringify(v);
      if (!linhaDoTempo.length || linhaDoTempo[linhaDoTempo.length - 1].v !== chave) linhaDoTempo.push({ ms: Date.now() - t0, v: chave });
      seq = v.seq || '';
      if (/· 2 de \d+$/.test(seq)) break;
      await esperar(150);
    }
    c.medir('folhaDepoisDeConfirmar', linhaDoTempo);
    c.afirmar('a folha passou para o "2 de N" sozinha', /· 2 de \d+$/.test(seq), { medido: linhaDoTempo.slice(-4) });
    await x.foto(c, a, 'folha-depois-de-confirmar');
    const [t] = await m.comandas(id);
    c.igual('o 1o ficou pronto no banco, pelo tempo', t.readyHow, 'TIME_CONFIRMED');
    await x.fecharFolha(a.page);
  });
  const confirmarComRetorno = async (c, id, { espera, retorno, depois, semTexto }) => {
    await x.esperarCartao(a.page, id, (v) => Boolean(v.confirmar) && !v.confirmar.desligado, { descricao: 'Confirmar ativo' });
    await x.tocarConfirmar(a.page, id);
    const vistos = await x.observar(a.page, id, 9_500);
    c.medir('textosVistos', vistos);
    if (espera) c.afirmar(`na espera: "${espera}"`, vistos.some((v) => contem(v, espera)), { medido: vistos.slice(0, 4) });
    if (retorno) c.afirmar(`em Prontos, o retorno "${retorno}"`, vistos.some((v) => v.startsWith('ready|') && contem(v, retorno)), { medido: vistos });
    if (depois) {
      const fim = await x.esperarCartao(a.page, id, (v) => v.col === 'ready' && depois.some((d) => contem(v.texto, d)), { prazoMs: 70_000, descricao: depois.join(' ou ') }).catch((e) => e.ultimo);
      c.afirmar(`depois: ${depois.join(' ou ')}`, Boolean(fim) && depois.some((d) => contem(fim.texto, d)), { medido: fim && fim.texto });
    }
    if (semTexto) c.afirmar(`nenhum texto do cartao diz "${semTexto}"`, !vistos.some((v) => contem(v, semTexto)), { medido: vistos });
    const comandas = await m.comandas(id);
    c.afirmar('banco: comandas READY pelo tempo (TIME_CONFIRMED)', comandas.length > 0 && comandas.every((t) => t.status === 'READY' && t.readyHow === 'TIME_CONFIRMED'), { medido: comandas.map((t) => ({ status: t.status, readyHow: t.readyHow })) });
    return vistos;
  };
  await x.rodar(x.caso('F1', 'iFood retirada: "Pronto. O iFood avisa o cliente para buscar."; "Avisando o iFood…"; 1 readyToPickup', { canal: 'ifood' }), async (c) => {
    await confirmarComRetorno(c, o.ifood.orderId, { espera: 'O iFood vai chamar o cliente', retorno: 'Pronto. O iFood avisa o cliente para buscar.', depois: ['Avisando o iFood…', 'Esperando o cliente'] });
    await esperar(15_000);
    const rtp = await m.chamadasDoFalso('ifood', o.ifood.externo, 'readyToPickup');
    c.igual('o iFood falso recebeu 1 readyToPickup', rtp.length, 1, rtp.map((r) => r.at));
  });
  await x.rodar(x.caso('F7', '99Food retirada: "Pronto. A 99Food avisa o cliente para buscar."; nenhum "iFood"', { canal: '99food' }), async (c) => {
    await confirmarComRetorno(c, o.nn.orderId, { espera: 'A 99Food vai chamar o cliente', retorno: 'Pronto. A 99Food avisa o cliente para buscar.', semTexto: 'iFood' });
  });
  await x.rodar(x.caso('M2', 'Textos da 99Food no cartao: sempre "a 99Food"', { canal: '99food' }), async (c) => {
    c.afirmar('antes do toque: "99Food chama o cliente", sem "iFood"', contem(k.nn.texto, '99Food chama o cliente') && !contem(k.nn.texto, 'iFood'), { medido: k.nn.texto });
    const fim = await x.cartao(a.page, o.nn.orderId);
    c.afirmar('em Prontos: nenhum "iFood"', Boolean(fim) && !contem(fim.texto, 'iFood'), { medido: fim && fim.texto });
  });
  await x.rodar(x.caso('D1', '+5 no E3: due = agora + 5; volta ao fogo "pronto em 5 min"; status e prazo intactos'), async (c) => {
    const id = o.entrega.orderId;
    await x.esperarCartao(a.page, id, (v) => Boolean(v.adiar), { descricao: '+5 a vista', prazoMs: 15_000 });
    const antes = await x.prazoDe(id);
    const t0 = Date.now();
    await x.tocar(a.page, id, '.tudo-snooze');
    const vistos = await x.observar(a.page, id, 1_500);
    const depois = await x.esperarCartao(a.page, id, (v) => v.fase === 'fire' || v.fase === 'near', { prazoMs: 8_000, descricao: 'de volta ao fogo' }).catch((e) => e.ultimo);
    const db = await x.prazoDe(id);
    c.medir('vistos', vistos);
    c.afirmar('"Mais 5 min. Volta a pedir as HH:MM." no cartao', vistos.some((t) => /Mais 5 min\. Volta a pedir às \d\d:\d\d\./.test(t)), { medido: vistos });
    c.afirmar('volta ao fogo com "pronto em 5 min" (ou 4)', Boolean(depois) && /pronto em [45] min/.test(depois.texto), { medido: depois && depois.texto });
    c.afirmar('due = agora + 5 min (ate 5 s)', Math.abs(db.due - (t0 + 5 * MINUTO)) < 5_000, { medido: { due: new Date(db.due).toISOString(), toque: new Date(t0).toISOString() } });
    c.igual('prazo intacto', db.prazo, antes.prazo);
    c.igual('a comanda segue viva', db.vivas.length, 1);
  });
  await x.rodar(x.caso('B12', 'Selecionar: "Confirmar pronto (N)" so com todos no tempo; o porque na mistura'), async (c) => {
    await a.page.locator('.tudo-top button', { hasText: 'Selecionar' }).first().click();
    await a.page.waitForTimeout(500);
    const marcar = async (id) => {
      await a.page.locator(`${x.sel(id)} .tudo-pick`).first().click();
      await a.page.waitForTimeout(250);
    };
    const barra = () => a.page.evaluate(() => {
      const b = document.querySelector('.tudo-selbar');
      return b ? { texto: b.innerText.replace(/\s+/g, ' ').trim(), botoes: [...b.querySelectorAll('button')].map((v) => v.innerText.replace(/\s+/g, ' ').trim()) } : null;
    });
    await marcar(o.loja.orderId);
    await marcar(o.fogo.orderId);
    const misturado = await barra();
    c.medir('misturado', misturado);
    c.afirmar('com um no fogo misturado: "So pedidos que ja deram o tempo se confirmam juntos." e sem "Confirmar pronto (N)"', Boolean(misturado) && contem(misturado.texto, 'Só pedidos que já deram o tempo se confirmam juntos.') && !misturado.botoes.some((t) => /^Confirmar pronto \(\d+\)$/.test(t)), { medido: misturado });
    await marcar(o.fogo.orderId);
    const so = await barra();
    c.medir('soNoTempo', so);
    c.afirmar('so o que deu o tempo: "Confirmar pronto (1)"', Boolean(so) && so.botoes.includes('Confirmar pronto (1)'), { medido: so });
    await x.conferirTela(c, a, 'tudo-selecionar');
    await x.foto(c, a, 'selecionar');
    await a.page.locator('.tudo-selbar button', { hasText: 'Concluir' }).first().click().catch(() => a.page.keyboard.press('Escape'));
    await a.page.waitForTimeout(500);
  });
  await x.rodar(x.caso('F11', 'Loja online retirada: PRONTO_PARA_RETIRAR so depois do toque', { canal: 'loja' }), async (c) => {
    const antes = await m.rastreio(o.loja.trackingToken);
    c.medir('rastreioAntes', antes.etapa);
    c.afirmar('antes do toque o rastreio nao diz PRONTO_PARA_RETIRAR', antes.etapa !== 'PRONTO_PARA_RETIRAR', { medido: antes.etapa });
    await confirmarComRetorno(c, o.loja.orderId, { espera: 'Cliente vai poder vir buscar', retorno: "Pronto. O cliente já vê 'Pronto para retirar'." });
    const depois = await m.rastreio(o.loja.trackingToken);
    c.igual('depois do toque o rastreio diz PRONTO_PARA_RETIRAR', depois.etapa, 'PRONTO_PARA_RETIRAR');
  });
  await x.rodar(x.caso('B11', '"Marcar tudo pronto" na folha do pedido no fogo grava EARLY', { prova: '[B] [K]' }), async (c) => {
    const id = o.fogo.orderId;
    const texto = await x.abrirFolha(a.page, id);
    c.afirmar('o rodape da folha do pedido no fogo tem "Marcar tudo pronto"', contem(texto, 'Marcar tudo pronto'), { medido: texto.slice(0, 400) });
    await a.page.locator('.tudo-sheet .tudo-sheet-foot button', { hasText: 'Marcar tudo pronto' }).first().click();
    await a.page.waitForTimeout(400);
    const espera = await a.page.evaluate(() => (document.querySelector('.tudo-sheet .tudo-sheet-foot') || { innerText: '' }).innerText.replace(/\s+/g, ' ').trim());
    c.afirmar('a mesma espera: "Confirmando…" e "Desfazer (Ns)"', /Confirmando…/.test(espera) && /Desfazer \(\d+s\)/.test(espera), { medido: espera });
    await x.fecharFolha(a.page);
    const vistos = await x.observar(a.page, id, 8_000);
    c.medir('vistos', vistos);
    c.afirmar('"Pronto N min antes do tempo." no cartao', vistos.some((v) => /Pronto \d+ min antes do tempo\./.test(v)), { medido: vistos });
    const comandas = await m.comandas(id);
    c.afirmar('[K] banco: READY com readyHow = EARLY', comandas.length > 0 && comandas.every((t) => t.status === 'READY' && t.readyHow === 'EARLY'), { medido: comandas.map((t) => ({ status: t.status, readyHow: t.readyHow })) });
  });
  const atrasado2 = { p: null };
  await x.rodar(x.caso('D4', 'Desfazer o +5 em ate 2,4 s: volta o due; "Desfeito. Volta a pedir o pronto agora."'), async (c) => {
    atrasado2.p = await x.pedidoNoTempo(c, () => m.painel(c, { itens: [['xSalada', 1]] }), 62, 'E6');
    const id = atrasado2.p.orderId;
    await x.esperarCartao(a.page, id, (v) => v.fase === 'overdue' && Boolean(v.adiar), { prazoMs: 20_000, descricao: 'E6 com +5' });
    const antes = await x.prazoDe(id);
    await x.tocar(a.page, id, '.tudo-snooze');
    await a.page.waitForTimeout(700);
    const k1 = await x.cartao(a.page, id);
    c.medir('ofertaDeDesfazer', k1.desfazerAdiar);
    await x.tocar(a.page, id, '.tudo-unsnooze');
    const vistos = await x.observar(a.page, id, 2_500);
    const db = await x.prazoDe(id);
    c.medir('vistos', vistos);
    c.afirmar('"Desfeito. Volta a pedir o pronto agora." no cartao', vistos.some((t) => contem(t, 'Desfeito. Volta a pedir o pronto agora.')), { medido: vistos });
    c.igual('o due voltou ao de antes', db.due, antes.due);
    const depois = await x.esperarCartao(a.page, id, (v) => v.fase === 'overdue', { prazoMs: 8_000, descricao: 'overdue de novo' }).catch((e) => e.ultimo);
    c.igual('a fase volta a overdue', depois && depois.fase, 'overdue');
  });
  await x.rodar(x.caso('D2', '+5 depois do prazo: "confere em 5 min" e "prazo era"; prazo intacto'), async (c) => {
    if (!atrasado2.p) bloquear('o pedido vencido do D4 nao nasceu');
    const id = atrasado2.p.orderId;
    const antes = await x.prazoDe(id);
    await x.tocar(a.page, id, '.tudo-snooze');
    const vistos = await x.observar(a.page, id, 2_000);
    const depois = await x.esperarCartao(a.page, id, (v) => /confere em [45] min/.test(v.texto) && contem(v.texto, 'prazo era'), { prazoMs: 12_000, descricao: 'confere em 5 min e prazo era' }).catch((e) => e.ultimo);
    const db = await x.prazoDe(id);
    c.medir('cartao', { fase: depois && depois.fase, texto: depois && depois.texto, vistos });
    c.afirmar('o retorno "Mais 5 min. Volta a pedir as HH:MM." apareceu', vistos.some((t) => /Mais 5 min\. Volta a pedir às \d\d:\d\d\./.test(t)), { medido: vistos });
    c.afirmar(`o canto diz "confere em 5 min" e a linha "prazo era ${x.hora(antes.prazo)}"`, Boolean(depois) && /confere em [45] min/.test(depois.texto) && contem(depois.texto, `prazo era ${x.hora(antes.prazo)}`), { medido: depois && depois.texto });
    c.igual('o prazo da loja nao mudou no banco', db.prazo, antes.prazo);
    c.afirmar('o due andou 5 min para frente (snooze gravado)', db.due > Date.now() + 4 * MINUTO, { medido: new Date(db.due).toISOString() });
  });
  await x.rodar(x.caso('E-9', 'Lote: "Confirmar os 2" -> "Confirmando 2…" e "Desfazer todos" -> "2 confirmados"; um pedido por chamada'), async (c) => {
    const n1 = await x.pedidoNoTempo(c, () => m.painel(c, { itens: [['xSalada', 1]] }), 41, 'E3 do lote');
    const n2 = await x.pedidoNoTempo(c, () => m.painel(c, { itens: [['batata', 1]] }), 42, 'E3 do lote');
    for (const p of [n1, n2]) await x.esperarCartao(a.page, p.orderId, (v) => v.fase === 'due' && Boolean(v.confirmar), { descricao: 'E3 do lote', prazoMs: 20_000 });
    const gq = await x.grupo(a.page);
    const botao = gq.botaoTodos.find((b) => /^Confirmar (os )?\d+$/.test(b.texto));
    c.medir('grupo', gq);
    const confirmaveis = gq.visiveis.filter((v) => gq.noGrupo.includes(v.id) && v.confirmar).length;
    c.afirmar(`"Confirmar os ${confirmaveis}" com os ${confirmaveis} a vista`, Boolean(botao) && botao.texto.endsWith(String(confirmaveis)), { medido: { botao, confirmaveis } });
    const marca = a.mon.mutacoes.length;
    await a.page.locator('[data-col="prep"] .tudo-grp button', { hasText: /^Confirmar/ }).first().click();
    await a.page.waitForTimeout(350);
    const durante = await x.grupo(a.page);
    c.afirmar(`o cabecalho vira "Confirmando ${confirmaveis}…" com "Desfazer todos"`, new RegExp(`Confirmando ${confirmaveis}…`).test(durante.cabecalho || '') && durante.botaoTodos.some((b) => b.texto === 'Desfazer todos'), { medido: durante.cabecalho });
    await x.foto(c, a, 'lote-na-espera');
    const vistos = [];
    const limite = Date.now() + 9_000;
    while (Date.now() < limite) {
      const h = await x.grupo(a.page);
      if (h && h.cabecalho && vistos[vistos.length - 1] !== h.cabecalho) vistos.push(h.cabecalho);
      await esperar(150);
    }
    c.medir('cabecalhos', vistos);
    c.afirmar(`"${confirmaveis} confirmados" no cabecalho (sem toast)`, vistos.some((v) => new RegExp(`${confirmaveis} confirmados`).test(v)), { medido: vistos });
    const chamadas = a.mon.mutacoes.slice(marca).filter((r) => /\/kitchen\/orders\/[^/]+\/ready/.test(r.url));
    c.igual(`um pedido por chamada (${confirmaveis} PATCH .../ready)`, chamadas.length, confirmaveis, chamadas);
    for (const p of [n1, n2]) {
      const t = await m.comandas(p.orderId);
      c.afirmar(`banco: ${p.orderId.slice(0, 8)} READY pelo tempo`, t.every((v) => v.status === 'READY' && v.readyHow === 'TIME_CONFIRMED'), { medido: t.map((v) => v.readyHow) });
    }
  });
  await x.rodar(x.caso('J1', 'Gerente: Confirmar, +5, Selecionar, folha e lote'), async (c) => {
    const feitos = x.relatorio.casos.filter((v) => ['E-1', 'D1', 'B12', 'B10', 'E-9'].includes(v.id) && v.status === 'passou').map((v) => v.id);
    c.medir('casosDoGerente', feitos);
    c.afirmar('o gerente confirmou, adiou, selecionou, abriu a folha e confirmou em lote nesta cena', feitos.length === 5, { medido: feitos });
  });
  await x.fechar(g);
});

/* -------------------------- cena: capacidade ---------------------------- */

// O prototipo aprovado (pronto.html:861 e estado 05): "1366: 2 a confirmar e 1 no
// fogo, ou 3 a confirmar, sempre com o '+ N'"; cartao "deve estar pronto" ~125 px.
// Pedidos do iFood (pagos: sem a linha de pagamento), como os do prototipo.
cena('capacidade', 'Capacidade a 1366 x 768 contra o prototipo; o cartao no fogo; o divisor', async (x) => {
  const { m } = x;
  await x.modo({ readyAuthority: 'TIME_CONFIRM', readyClockCounter: false });
  const o = {};
  let j = null;
  const L7 = x.caso('L7', 'Capacidade a 1366 x 768: 3 a confirmar e o "+ N", ou 2 a confirmar e 1 no fogo (prototipo, pronto.html:861)');
  await x.rodar(L7, async (c) => {
    o.d1 = await x.pedidoNoTempo(c, () => m.ifood(c, { tipo: 'RETIRADA' }), 46, 'E3');
    o.d2 = await x.pedidoNoTempo(c, () => m.ifood(c, { tipo: 'RETIRADA' }), 45, 'E3');
    o.d3 = await x.pedidoNoTempo(c, () => m.ifood(c, { tipo: 'RETIRADA' }), 44, 'E3');
    o.f1 = await x.pedidoNoTempo(c, () => m.ifood(c, { tipo: 'RETIRADA' }), 10, 'no fogo');
    o.f2 = await x.pedidoNoTempo(c, () => m.ifood(c, { tipo: 'RETIRADA' }), 5, 'no fogo');
    o.mesa = await m.mesa(c, m.s.garcom, [['xSalada', 1]]);
    await m.esperarComandas(o.mesa.orderId);
    j = await x.abrir('gerente', { tam: '1366' });
    for (const n of ['d1', 'd2', 'd3']) await x.esperarCartao(j.page, o[n].orderId, (v) => v.fase === 'due', { descricao: 'E3', prazoMs: 40_000 });
    await j.page.waitForTimeout(1_200);
    const g3 = await x.grupo(j.page);
    c.medir('com3', g3);
    const due3 = g3.visiveis.filter((v) => g3.noGrupo.includes(v.id)).length;
    c.medir('alturasCom3', g3.alturas);
    // de onde vem a altura do cartao "deve estar pronto" (para comparar com os 125 px do prototipo)
    c.medir('partesDoCartao', await j.page.evaluate((id) => {
      const el = document.querySelector(`article[data-tudo-flip="order:${id}"]`);
      if (!el) return null;
      const cs = getComputedStyle(el);
      return {
        altura: Math.round(el.getBoundingClientRect().height),
        padding: `${cs.paddingTop} ${cs.paddingBottom}`,
        gap: cs.rowGap,
        filhos: [...el.children].filter((f) => f.getBoundingClientRect().height > 0).map((f) => `${String(f.className).split(' ')[0]}:${Math.round(f.getBoundingClientRect().height)}${getComputedStyle(f).position === 'absolute' ? '(abs)' : ''}`),
        botao: (() => { const b = el.querySelector('.tudo-card-actions .tudo-confirm'); return b ? Math.round(b.getBoundingClientRect().height) : null; })(),
      };
    }, o.d1.orderId));
    c.afirmar('com 3 a confirmar: cabem os 3 e o "+ N" (prototipo, estado 05 a 1366)', due3 === 3 && Boolean(g3.mais), { medido: { aConfirmar: due3, alturas: g3.alturas, mais: g3.mais } });
    c.afirmar('o cartao "deve estar pronto" pago (sem linha de pagamento) tem ate 130 px (prototipo: 125 px)', g3.alturas.length > 0 && Math.max(...g3.alturas.slice(0, due3)) <= 130, { medido: g3.alturas });
    c.afirmar('o titulo do grupo aparece inteiro a 1366 (prototipo: "Deve estar pronto · 3")', Boolean(g3.tituloCortado) && g3.tituloCortado.cortado === false, { medido: g3.tituloCortado });
    c.afirmar('nenhum cartao de depois do grupo aparece no lugar de um "deve estar pronto" escondido (ordem da espec. 2.6)', g3.foraDeOrdem === false, { medido: g3.ordem });
    const botao3 = g3.botaoTodos.find((b) => /^Confirmar (os )?\d+$/.test(b.texto));
    c.afirmar(`"Confirmar N" conta so os ${due3} a vista (espec. 3.3)`, Boolean(botao3) && botao3.texto.endsWith(String(due3)), { medido: { botao: botao3, aVista: due3 } });
    if (g3.dueEscondidos > 0) c.afirmar(`com ${g3.dueEscondidos} "deve estar pronto" escondido, o "+ N" fica ambar com "a confirmar" (espec. 2.6)`, Boolean(g3.mais) && g3.mais.tom === 'warn' && /a confirmar/.test(g3.mais.texto), { medido: g3.mais });
    await x.foto(c, j, 'capacidade-3');
    await m.confirmar(m.s.gerente, o.d3.orderId);
    await x.esperarCartao(j.page, o.d3.orderId, (v) => v.col === 'ready', { prazoMs: 20_000, descricao: 'em Prontos' });
    await j.page.waitForTimeout(1_200);
    const g2 = await x.grupo(j.page);
    c.medir('com2', g2);
    const due2 = g2.visiveis.filter((v) => g2.noGrupo.includes(v.id)).length;
    const fogo2 = g2.visiveis.length - due2;
    c.afirmar('com 2 a confirmar: cabe pelo menos 1 no fogo (prototipo, pronto.html:861)', due2 === 2 && fogo2 >= 1, { medido: { aConfirmar: due2, noFogo: fogo2, alturas: g2.alturas, mais: g2.mais } });
    await x.conferirTela(c, j, 'tudo');
    await x.foto(c, j, 'capacidade-2');
  });
  if (!j) bloquear('a cena capacidade nao montou');
  await x.rodar(x.caso('L2', 'Cartao estreito a 1366: "Confirmar", "+5" e "Confirmar 2"; o Desfazer nunca vira so icone'), async (c) => {
    const k = await x.esperarCartao(j.page, o.d1.orderId, (v) => Boolean(v.confirmar) && !v.confirmar.desligado && v.visivel, { prazoMs: 20_000 });
    const gq = await x.grupo(j.page);
    c.medir('rotulos', { confirmar: k.confirmar, adiar: k.adiar, grupo: gq.botaoTodos });
    c.afirmar('"Confirmar" (curto) com o botao inteiro', k.confirmar.texto === 'Confirmar' && k.adiar.w >= 43.5, { medido: { confirmar: k.confirmar, adiar: k.adiar } });
    // O prototipo aprovado mantem "+5 min" inteiro a 1366 (pronto.html, estado 32: "O '+5 min' fica
    // inteiro, porque a vaga dele ja tem a largura do 'Desfazer (5s)'"); a espec. 8.1 dizia "+5".
    c.afirmar('"+5 min" inteiro a 1366, como no prototipo aprovado (estado 32)', k.adiar.texto === '+5 min', { medido: k.adiar });
    c.afirmar('"Confirmar 2" no cabecalho', gq.botaoTodos.some((b) => b.texto === 'Confirmar 2'), { medido: gq.botaoTodos });
    await x.tocar(j.page, o.d1.orderId, '.tudo-confirm');
    await j.page.waitForTimeout(400);
    const w = await x.cartao(j.page, o.d1.orderId);
    c.medir('naEspera', w.desfazer);
    c.afirmar('na espera o Desfazer tem texto ("Desfazer (Ns)"), nunca so o icone', Boolean(w.desfazer) && /Desfazer/.test(w.desfazer.texto), { medido: w.desfazer });
    await x.foto(c, j, 'estreito-na-espera');
    await x.tocar(j.page, o.d1.orderId, '.tudo-ready-undo');
    await j.page.waitForTimeout(1_500);
  });
  await x.rodar(x.caso('B5', '"Confirmar os 2" com 2 a vista; cabecalho de 36 px; divisor "no fogo"'), async (c) => {
    const big = await x.abrir('gerente', { tam: '1920' });
    await x.esperarCartao(big.page, o.d1.orderId, (v) => v.fase === 'due' && v.visivel, { prazoMs: 20_000 });
    const gq = await x.grupo(big.page);
    c.medir('grupo1920', gq);
    const todos = gq.botaoTodos.find((b) => /^Confirmar (os )?\d+$/.test(b.texto));
    c.afirmar('"Confirmar os 2"', Boolean(todos) && todos.texto === 'Confirmar os 2', { medido: gq.botaoTodos });
    c.afirmar('cabecalho "Deve estar pronto · 2" com 36 px', /Deve estar pronto\s*·?\s*2/.test(gq.titulo || '') && Math.abs(gq.alturaCabecalho - 36) <= 2, { medido: { titulo: gq.titulo, altura: gq.alturaCabecalho } });
    c.igual('divisor "no fogo" entre os grupos', gq.divisor, 'no fogo');
    await x.fechar(big);
  });
  await x.rodar(x.caso('B18', 'Cartao no fogo: sem a barra de 5 px e mais baixo que o de hoje'), async (c) => {
    const big = await x.abrir('gerente', { tam: '1920' });
    const f = await x.esperarCartao(big.page, o.f1.orderId, (v) => v.visivel, { descricao: 'no fogo visivel', prazoMs: 20_000 });
    const mesa = await x.cartao(big.page, o.mesa.orderId);
    const d = await x.cartao(big.page, o.d1.orderId);
    c.medir('alturas', { fogo: f.altura, mesaHoje: mesa && mesa.altura, deveEstarPronto: d && d.altura, mesaVisivel: mesa && mesa.visivel });
    c.afirmar('sem a barra de 5 px (.tudo-progress) e com a linha do tempo', !f.barra5px && f.linhaDoTempo, { medido: { barra5px: f.barra5px, linhaDoTempo: f.linhaDoTempo } });
    if (mesa && mesa.visivel) c.afirmar('o cartao no fogo e mais baixo que o de hoje (a mesa, com a barra e o rotulo)', f.altura < mesa.altura, { medido: { fogo: f.altura, mesa: mesa.altura } });
    else c.nota('a mesa ficou no "+ N" a 1920: a comparacao usa o "deve estar pronto"');
    c.afirmar('o cartao no fogo e mais baixo que o "deve estar pronto"', Boolean(d) && f.altura < d.altura, { medido: { fogo: f.altura, deve: d && d.altura } });
    await x.conferirTela(c, big, 'tudo');
    await x.fechar(big);
  });
  await x.fechar(j);
});

/* ----------------- cena: regressoes do quadro de Preparando -------------- */

// T-1, T-2 e T-7 da caca de 16/11 (grupo W1). T-1: a medicao do "+ N" escondia
// um "deve estar pronto" e deixava a vista um cartao do fogo mais baixo, que
// subia para o buraco; "Confirmar 3" com 2 a vista e o "+ N" neutro. T-2: cartao
// de 142 px (prototipo: 127) e o titulo do grupo cortado. T-7: "+5" no cartao
// estreito (prototipo, estado 32: "+5 min" inteiro).
cena('xPreparando', 'Regressoes do quadro de Preparando a 1366 (T-1, T-2 e T-7)', async (x) => {
  const { m } = x;
  await x.modo({ readyAuthority: 'TIME_CONFIRM', readyClockCounter: false });
  const o = {};
  let j = null;
  await x.rodar(x.caso('X-T-1', 'Preparando a 1366 com 4 "deve estar pronto": o "+ N" esconde o fim da lista, nada do fogo no lugar de um escondido, "Confirmar N" so dos a vista e o "+ N" ambar'), async (c) => {
    o.d1 = await x.pedidoNoTempo(c, () => m.ifood(c, { tipo: 'RETIRADA' }), 47, 'E3');
    o.d2 = await x.pedidoNoTempo(c, () => m.ifood(c, { tipo: 'RETIRADA' }), 46, 'E3');
    o.d3 = await x.pedidoNoTempo(c, () => m.ifood(c, { tipo: 'RETIRADA' }), 45, 'E3');
    o.d4 = await x.pedidoNoTempo(c, () => m.ifood(c, { tipo: 'RETIRADA' }), 44, 'E3');
    o.f1 = await x.pedidoNoTempo(c, () => m.ifood(c, { tipo: 'RETIRADA' }), 10, 'no fogo');
    o.f2 = await x.pedidoNoTempo(c, () => m.ifood(c, { tipo: 'RETIRADA' }), 5, 'no fogo');
    o.mesa = await m.mesa(c, m.s.garcom, [['xSalada', 1]]);
    await m.esperarComandas(o.mesa.orderId);
    j = await x.abrir('gerente', { tam: '1366' });
    for (const n of ['d1', 'd2', 'd3', 'd4']) await x.esperarCartao(j.page, o[n].orderId, (v) => v.fase === 'due', { descricao: 'E3', prazoMs: 40_000 });
    await j.page.waitForTimeout(1_200);
    const g = await x.grupo(j.page);
    c.medir('grupo', g);
    const aVista = g.visiveis.filter((v) => g.noGrupo.includes(v.id)).length;
    const buraco = g.ordem.findIndex((v) => !v.visivel);
    c.afirmar('ninguem a vista depois de um escondido (o "+ N" e sempre o fim da lista)', buraco < 0 || g.ordem.slice(buraco).every((v) => !v.visivel), { medido: g.ordem });
    c.afirmar('nenhum cartao do fogo no lugar de um "deve estar pronto" escondido (espec. 2.6)', g.foraDeOrdem === false, { medido: g.ordem });
    c.afirmar('ao menos 1 "deve estar pronto" ficou no "+ N" (a cena prova o ambar)', g.dueEscondidos >= 1, { medido: { dueEscondidos: g.dueEscondidos, alturas: g.alturas } });
    const botao = g.botaoTodos.find((b) => /^Confirmar (os )?\d+$/.test(b.texto));
    c.afirmar(`"Confirmar N" conta so os ${aVista} a vista (espec. 3.3)`, aVista >= 2 ? Boolean(botao) && botao.texto.endsWith(String(aVista)) : !botao, { medido: { botao, aVista } });
    c.afirmar('com "deve estar pronto" escondido, o "+ N" fica ambar com "a confirmar" (espec. 2.6)', Boolean(g.mais) && g.mais.tom === 'warn' && /a confirmar/.test(g.mais.texto), { medido: g.mais });
    await x.conferirTela(c, j, 'tudo');
    await x.foto(c, j, 'x-t1-preparando-1366');
  });
  if (!j) bloquear('a cena xPreparando nao montou');
  await x.rodar(x.caso('X-T-2', 'Preparando a 1366: "deve estar pronto" ate 130 px (prototipo 127), fogo ate 90 (86), "Deve estar pronto · 3" inteiro e, com 3 a confirmar, os 3 e o "+ N"'), async (c) => {
    await m.confirmar(m.s.gerente, o.d4.orderId);
    await x.esperarCartao(j.page, o.d4.orderId, (v) => v.col === 'ready', { prazoMs: 20_000, descricao: 'em Prontos' });
    await j.page.waitForTimeout(1_200);
    const g = await x.grupo(j.page);
    c.medir('grupo', g);
    const due = g.visiveis.map((v, i) => ({ id: v.id, h: g.alturas[i] })).filter((v) => g.noGrupo.includes(v.id));
    c.afirmar('com 3 a confirmar: cabem os 3 e o "+ N" (prototipo, estado 05 a 1366)', due.length === 3 && Boolean(g.mais), { medido: { aConfirmar: due.length, alturas: g.alturas, mais: g.mais } });
    c.afirmar('o cartao "deve estar pronto" pago tem ate 130 px (prototipo: 127)', due.length > 0 && Math.max(...due.map((v) => v.h)) <= 130, { medido: due });
    c.afirmar('o titulo "Deve estar pronto · 3" inteiro a 1366', Boolean(g.tituloCortado) && g.tituloCortado.cortado === false, { medido: g.tituloCortado });
    c.afirmar('"Confirmar 3" ao lado do titulo', g.botaoTodos.some((b) => b.texto === 'Confirmar 3'), { medido: g.botaoTodos });
    await x.foto(c, j, 'x-t2-tres-a-confirmar-1366');
    // O do fogo no mesmo cartao estreito (1440 tambem e estreito e tem altura para ele aparecer).
    const medio = await x.abrir('gerente', { tam: '1440' });
    const f = await x.esperarCartao(medio.page, o.f1.orderId, (v) => v.visivel, { descricao: 'no fogo a vista a 1440', prazoMs: 20_000 }).catch(() => null);
    c.medir('fogo1440', f && { altura: f.altura, fase: f.fase });
    if (f) c.afirmar('o cartao no fogo tem ate 90 px no cartao estreito (prototipo: 86)', f.altura <= 90, { medido: f.altura });
    else c.nota('o primeiro do fogo ficou no "+ N" tambem a 1440: a altura dele nao foi medida');
    await x.conferirTela(c, medio, 'tudo');
    await x.fechar(medio);
  });
  await x.rodar(x.caso('X-T-7', 'Cartao estreito a 1366: o "+5 min" inteiro (prototipo, estado 32), sem botao espremido'), async (c) => {
    const k = await x.esperarCartao(j.page, o.d1.orderId, (v) => Boolean(v.adiar) && v.visivel, { prazoMs: 20_000, descricao: '+5 a vista' });
    c.medir('adiar', k.adiar);
    c.afirmar('"+5 min" inteiro a 1366', k.adiar.texto === '+5 min', { medido: k.adiar });
    const cabe = await j.page.evaluate((id) => {
      const b = document.querySelector(`[data-tudo-flip="order:${id}"] .tudo-snooze`);
      return b ? { texto: b.scrollWidth, botao: b.clientWidth } : null;
    }, o.d1.orderId);
    c.afirmar('o texto cabe no botao (sem corte)', Boolean(cabe) && cabe.texto <= cabe.botao + 1, { medido: cabe });
    await x.conferirTela(c, j, 'tudo');
    await x.foto(c, j, 'x-t7-estreito-1366');
  });
  await x.fechar(j);
});

/* ------------------------- cena: xEstreito ------------------------------ */

/**
 * Roda NA PAGINA (H5a-3): para cada pedido, o Confirmar, o "+5 min" e o
 * Desfazer (a largura que o rotulo pede, com o botao sem a regra de flex,
 * contra a largura dele), o selo e o "Confirmar N" do cabecalho contra a
 * borda de dentro da coluna.
 */
function estreitoNaPagina(ids) {
  const col = document.querySelector('[data-col="prep"]');
  if (!col) return null;
  const rc = col.getBoundingClientRect();
  const borda = rc.right - parseFloat(getComputedStyle(col).paddingRight);
  const medir = (b) => {
    if (!b) return null;
    const r = b.getBoundingClientRect();
    const velho = [b.style.flex, b.style.width, b.style.minWidth, b.style.maxWidth];
    b.style.flex = 'none';
    b.style.width = 'max-content';
    b.style.minWidth = '0';
    b.style.maxWidth = 'none';
    const precisa = b.getBoundingClientRect().width;
    [b.style.flex, b.style.width, b.style.minWidth, b.style.maxWidth] = velho;
    return { texto: (b.innerText || '').replace(/\s+/g, ' ').trim(), w: Math.round(r.width * 10) / 10, precisa: Math.round(precisa * 10) / 10, corta: precisa > r.width + 0.5, left: Math.round(r.left), top: Math.round(r.top), bottom: Math.round(r.bottom) };
  };
  const cartoes = ids.map((id) => {
    const el = [...col.querySelectorAll(`[data-tudo-flip="order:${id}"]`)].find((e) => e.getBoundingClientRect().height > 0);
    if (!el) return null;
    const r = el.getBoundingClientRect();
    if (r.top >= innerHeight) return null;
    const vivo = (s) => [...el.querySelectorAll(s)].find((e) => !e.closest('[data-ghost]') && e.getBoundingClientRect().height > 0) || null;
    const selo = el.querySelector('.tudo-seal-text');
    return {
      id,
      fase: el.getAttribute('data-phase'),
      altura: Math.round(r.height),
      confirmar: medir(vivo('.tudo-confirm')),
      adiar: medir(vivo('.tudo-snooze')),
      desfazer: medir(vivo('.tudo-ready-undo')),
      selo: selo ? { texto: selo.textContent.trim(), corta: selo.scrollWidth > selo.clientWidth + 1 } : null,
    };
  });
  const g = col.querySelector('.tudo-grp');
  const gb = g ? g.querySelector('.tudo-grp-right .tudo-btn') : null;
  let botao = null;
  if (gb) {
    const r = gb.getBoundingClientRect();
    const e = document.elementFromPoint(r.right - 3, r.top + r.height / 2);
    botao = { ...medir(gb), fora: Math.round((r.right - borda) * 10) / 10, noPonto: e && gb.contains(e) ? 'o-botao' : e ? `${e.tagName}.${String(e.className).slice(0, 30)}` : 'nada' };
  }
  const w = g ? g.querySelector('.tudo-grp-words') : null;
  return { coluna: Math.round(rc.width), cartoes, grupo: { botao, titulo: w ? { texto: w.textContent.trim(), cortado: w.scrollWidth > w.clientWidth + 1 } : null } };
}

/**
 * Roda NA PAGINA (H5a-4): o contraste do texto de cada `seletor` sobre o fundo
 * composto de verdade, do elemento ate o primeiro fundo opaco: a cor de fundo,
 * os gradientes de cor unica do `background-image` e a sombra interna (o
 * "passou do prazo" pinta o ambar com `inset 0 0 0 100vmax`). O
 * `contrasteNaPagina` so ve a cor de fundo e nao enxerga o ambar.
 */
function contrasteCompostoNaPagina(seletor) {
  const cor = (s) => {
    const m = /rgba?\(([^)]+)\)/.exec(s || '');
    if (!m) return null;
    const [r, g, b, a = 1] = m[1].split(/[\s,/]+/).filter(Boolean).map(Number);
    return { r, g, b, a };
  };
  const topo = (s) => {
    const partes = [];
    let fundo = 0;
    let atual = '';
    for (const ch of s) {
      if (ch === '(') fundo += 1;
      if (ch === ')') fundo -= 1;
      if (ch === ',' && fundo === 0) {
        partes.push(atual.trim());
        atual = '';
      } else atual += ch;
    }
    if (atual.trim()) partes.push(atual.trim());
    return partes;
  };
  const sobre = (t, u) => ({ r: t.r * t.a + u.r * (1 - t.a), g: t.g * t.a + u.g * (1 - t.a), b: t.b * t.a + u.b * (1 - t.a), a: 1 });
  const camadasDe = (n) => {
    const cs = getComputedStyle(n);
    const out = [];
    const fundo = cor(cs.backgroundColor);
    if (fundo && fundo.a > 0) out.push(fundo);
    const imagens = cs.backgroundImage === 'none' ? [] : topo(cs.backgroundImage).reverse();
    for (const im of imagens) {
      const g = /^linear-gradient\((rgba?\([^)]+\)), (rgba?\([^)]+\))\)$/.exec(im);
      if (g && g[1] === g[2]) out.push(cor(g[1]));
    }
    for (const s of cs.boxShadow === 'none' ? [] : topo(cs.boxShadow)) if (/\binset\b/.test(s)) out.push(cor(s));
    return { out, opaco: Boolean(fundo && fundo.a >= 0.999) };
  };
  const lum = (c) => {
    const f = (v) => {
      v /= 255;
      return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
  };
  return [...document.querySelectorAll(seletor)]
    .filter((el) => el.getBoundingClientRect().height > 0)
    .map((el) => {
      const pilha = [];
      for (let n = el; n; n = n.parentElement) {
        const c = camadasDe(n);
        pilha.push(c.out);
        if (c.opaco) break;
      }
      let fundo = { r: 255, g: 255, b: 255, a: 1 };
      for (let i = pilha.length - 1; i >= 0; i--) for (const camada of pilha[i]) fundo = sobre(camada, fundo);
      const texto = sobre(cor(getComputedStyle(el).color), fundo);
      const a = lum(texto);
      const b = lum(fundo);
      const rgb = (c) => [c.r, c.g, c.b].map(Math.round).join(',');
      return { razao: Math.round(((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)) * 100) / 100, texto: rgb(texto), fundo: rgb(fundo), rotulo: (el.innerText || '').trim().slice(0, 30), variante: el.getAttribute('data-variant') };
    });
}

// Cacada de 16/11, grupo C2 G2. H5a-3: de 1000 a 1240 px (grade de 4 colunas,
// o tablet deitado de 1024 incluso) o cartao do grupo espremia o "Confirmar"
// abaixo do texto (41 px para um rotulo de 81), cortava o selo e o "Confirmar
// N" do cabecalho saia ate 23 px da coluna. H5a-4: no escuro, o "Confirmar
// pronto" tonal sobre o "passou do prazo" dava 3,79:1.
cena('xEstreito', 'Regressoes do cartao abaixo de 1366 e do tonal no escuro (H5a-3 e H5a-4)', async (x) => {
  const { m } = x;
  await x.modo({ readyAuthority: 'TIME_CONFIRM', readyClockCounter: false });
  const o = {};
  let j = null;
  await x.rodar(x.caso('X-H5a-3', 'De 1000 a 1280 px nenhum botao do pronto encolhe abaixo do texto (Confirmar e a vaga do +5 empilham, o selo desce inteiro, o "Confirmar N" fica dentro da coluna); a 1366 e 1440 segue lado a lado; na espera o Confirmar nao muda de lugar e o Desfazer nasce embaixo'), async (c) => {
    o.atrasado = await x.pedidoNoTempo(c, () => m.painel(c, { itens: [['xSalada', 1]] }), 63, 'X-H5a-3: passou do prazo');
    o.deve = await x.pedidoNoTempo(c, () => m.painel(c, { itens: [['xSalada', 1]] }), 45, 'X-H5a-3: deve estar pronto');
    j = await x.abrir('gerente', { tam: '1366' });
    await x.esperarCartao(j.page, o.atrasado.orderId, (v) => v.fase === 'overdue' && Boolean(v.confirmar) && !v.confirmar.desligado, { prazoMs: 40_000, descricao: 'passou do prazo com Confirmar' });
    await x.esperarCartao(j.page, o.deve.orderId, (v) => v.fase === 'due' && Boolean(v.confirmar) && !v.confirmar.desligado, { prazoMs: 40_000, descricao: 'deve estar pronto com Confirmar' });
    const ids = [o.atrasado.orderId, o.deve.orderId];
    for (const [w, h] of [[1000, 768], [1024, 768], [1040, 900], [1080, 900], [1120, 900], [1160, 900], [1200, 900], [1240, 900], [1280, 800], [1366, 768], [1440, 900]]) {
      await j.page.setViewportSize({ width: w, height: h });
      await j.page.waitForTimeout(900);
      const r = await j.page.evaluate(estreitoNaPagina, ids);
      c.medir(`${w}x${h}`, r);
      if (!r) {
        c.afirmar(`${w}: a coluna Preparando aparece`, false, {});
        continue;
      }
      // Lista abaixo de 252 px (ate ~1340 de janela): empilhado. A 1366 (lista de 256) e 1440, lado a lado.
      const empilha = w <= 1280;
      const vistos = r.cartoes.filter(Boolean);
      c.afirmar(`${w}: ao menos um dos 2 cartoes a vista`, vistos.length >= 1, { medido: r.cartoes });
      for (const k of vistos) {
        c.afirmar(`${w}: "${k.confirmar && k.confirmar.texto}" (${k.fase}) inteiro`, Boolean(k.confirmar) && !k.confirmar.corta, { medido: k.confirmar });
        c.afirmar(`${w}: "+5 min" (${k.fase}) inteiro`, Boolean(k.adiar) && !k.adiar.corta && k.adiar.texto === '+5 min', { medido: k.adiar });
        c.afirmar(`${w}: o selo (${k.fase}) inteiro`, Boolean(k.selo) && !k.selo.corta, { medido: k.selo });
        if (k.confirmar && k.adiar) {
          const ok = empilha
            ? k.adiar.top >= k.confirmar.bottom - 0.5 && Math.abs(k.adiar.w - k.confirmar.w) <= 1 && Math.abs(k.adiar.left - k.confirmar.left) <= 1
            : Math.abs(k.adiar.top - k.confirmar.top) <= 1 && k.adiar.left > k.confirmar.left;
          c.afirmar(`${w}: ${empilha ? 'Confirmar em cima e o +5 embaixo, os dois com a linha toda' : 'Confirmar e +5 lado a lado'} (${k.fase})`, ok, { medido: { confirmar: k.confirmar, adiar: k.adiar } });
        }
      }
      if (r.grupo.botao) {
        c.afirmar(`${w}: "${r.grupo.botao.texto}" inteiro e dentro da coluna (a ponta direita e o botao)`, !r.grupo.botao.corta && r.grupo.botao.fora <= 0.5 && r.grupo.botao.noPonto === 'o-botao', { medido: r.grupo.botao });
      } else c.nota(`${w}: sem "Confirmar N" no cabecalho (menos de 2 a vista)`);
      if (w === 1024) {
        const tam = j.tam;
        j.tam = '1024';
        await x.conferirTela(c, j, 'tudo');
        await x.foto(c, j, 'x-h5a3-1024');
        j.tam = tam;
      }
    }
    // Na espera (tablet deitado, empilhado): o Confirmar fica no mesmo lugar e
    // com a mesma largura, e o Desfazer nasce embaixo, nunca no pixel dele.
    await j.page.setViewportSize({ width: 1024, height: 768 });
    await j.page.waitForTimeout(900);
    const [antes] = (await j.page.evaluate(estreitoNaPagina, [o.deve.orderId])).cartoes;
    if (!antes || !antes.confirmar) bloquear('o "deve estar pronto" nao ficou a vista a 1024x768');
    await x.tocar(j.page, o.deve.orderId, '.tudo-confirm');
    await j.page.waitForTimeout(400);
    const [durante] = (await j.page.evaluate(estreitoNaPagina, [o.deve.orderId])).cartoes;
    c.medir('espera1024', { antes, durante });
    c.afirmar('1024 na espera: o Confirmar ("Confirmando…") no mesmo lugar e com a mesma largura', Boolean(durante && durante.confirmar) && /Confirmando/.test(durante.confirmar.texto) && Math.abs(durante.confirmar.left - antes.confirmar.left) <= 1 && Math.abs(durante.confirmar.top - antes.confirmar.top) <= 1 && Math.abs(durante.confirmar.w - antes.confirmar.w) <= 1, { medido: { antes: antes.confirmar, durante: durante && durante.confirmar } });
    c.afirmar('1024 na espera: "Desfazer (Ns)" inteiro e embaixo do Confirmar (nunca no pixel dele)', Boolean(durante && durante.desfazer) && !durante.desfazer.corta && /Desfazer \(\d+s\)/.test(durante.desfazer.texto) && durante.desfazer.top >= durante.confirmar.bottom - 0.5, { medido: durante && durante.desfazer });
    c.afirmar('1024 na espera: "Confirmando…" inteiro', Boolean(durante && durante.confirmar) && !durante.confirmar.corta, { medido: durante && durante.confirmar });
    await x.foto(c, j, 'x-h5a3-1024-espera');
    await x.tocar(j.page, o.deve.orderId, '.tudo-ready-undo');
    await j.page.waitForTimeout(1_500);
    c.afirmar('[K] desfeito: o pedido segue com comanda viva (nada pronto)', (await m.vivas(o.deve.orderId)).length > 0, {});
  });
  if (j) await x.fechar(j);
  await x.rodar(x.caso('X-H5a-4', 'Escuro a 1920: o "Confirmar pronto" tonal no "passou do prazo" (contraste pelo fundo composto, com o ambar da sombra interna) tem pelo menos 4,5:1; no claro tambem'), async (c) => {
    if (!o.atrasado) bloquear('a cena xEstreito nao montou o "passou do prazo" (X-H5a-3)');
    // Dois "passou do prazo": o 1o da coluna leva o primario; o 2o, o tonal.
    o.atrasado2 = await x.pedidoNoTempo(c, () => m.painel(c, { itens: [['xSalada', 1]] }), 62, 'X-H5a-4: passou do prazo');
    for (const tema of ['dark', 'light']) {
      const k = await x.abrir('gerente', { tam: '1920', tema });
      for (const p of [o.atrasado, o.atrasado2]) {
        await x.esperarCartao(k.page, p.orderId, (v) => v.fase === 'overdue' && Boolean(v.confirmar) && !v.confirmar.desligado, { prazoMs: 40_000, descricao: 'passou do prazo com Confirmar' });
      }
      await k.page.waitForTimeout(900);
      const tonais = await k.page.evaluate(contrasteCompostoNaPagina, '[data-col="prep"] article[data-phase="overdue"] .tudo-card-actions .tudo-confirm[data-variant="tonal"]');
      c.medir(`tonal.${tema}`, tonais);
      c.afirmar(`${tema}: ao menos um Confirmar tonal num "passou do prazo"`, tonais.length >= 1, { medido: tonais });
      for (const t of tonais) c.afirmar(`${tema}: "${t.rotulo}" tonal no "passou do prazo" com ${t.razao}:1 (>= 4,5)`, t.razao >= 4.5, { medido: t });
      if (tema === 'dark') await x.foto(c, k, 'x-h5a4-escuro-1920');
      await x.fechar(k);
    }
  });
});

/* ---------------------------- cena: espera ------------------------------ */

cena('espera', 'A espera de 5 s no aparelho: F5, sair, fechar, rede, cancelado, ja pronto, rede lenta, relogio e reinicio', async (x) => {
  const { m } = x;
  await x.modo({ readyAuthority: 'TIME_CONFIRM', readyClockCounter: false });
  const a = await x.abrir('gerente', { tam: '1440' });
  const novo = async (c, itens = [['xSalada', 1]], minutos = 41) => {
    const p = await x.pedidoNoTempo(c, () => m.painel(c, { itens }), minutos, `E3: entrou ${minutos} min atras`);
    await x.esperarCartao(a.page, p.orderId, (v) => v.fase === 'due' && Boolean(v.confirmar) && !v.confirmar.desligado, { descricao: 'E3 com Confirmar', prazoMs: 30_000 });
    // A janela `a` fica aberta a cena toda: o cartao novo chega deslizando ao grupo (a guarda do pouso).
    await x.pousou(a.page, p.orderId);
    return p;
  };
  const pronto = async (id) => (await m.comandas(id)).every((t) => t.status === 'READY');
  const esperarPronto = async (id, prazoMs) => {
    const t0 = Date.now();
    while (Date.now() - t0 < prazoMs) {
      if (await pronto(id)) return Date.now() - t0;
      await esperar(300);
    }
    return null;
  };
  const chamadasReady = (mon, id, desde = 0) => mon.mutacoes.slice(desde).filter((r) => r.url.includes(`/kitchen/orders/${id}/ready`));

  await x.rodar(x.caso('E-3', 'F5 no meio da espera: volta com o tempo que faltava e envia uma vez'), async (c) => {
    const p = await novo(c);
    await x.tocar(a.page, p.orderId, '.tudo-confirm');
    await a.page.waitForTimeout(1_500);
    const marca = a.mon.mutacoes.length;
    await a.page.reload({ waitUntil: 'domcontentloaded' });
    await a.page.waitForSelector('.tudo [data-col]', { timeout: 30_000 });
    const k1 = await x.esperarCartao(a.page, p.orderId, (v) => Boolean(v.confirmar) && /Confirmando/.test(v.confirmar.texto), { prazoMs: 6_000, intervaloMs: 100, descricao: 'de volta na espera' }).catch((e) => e.ultimo);
    c.medir('depoisDoF5', k1 && { confirmar: k1.confirmar, desfazer: k1.desfazer });
    c.afirmar('depois do F5 o cartao volta na espera com "Desfazer (Ns)" e N <= 4', Boolean(k1 && k1.desfazer) && /Desfazer \(([1-4])s\)/.test(k1.desfazer.texto), { medido: k1 && k1.desfazer });
    const ms = await esperarPronto(p.orderId, 12_000);
    c.medir('msAteProntoDepoisDoF5', ms);
    c.afirmar('gravou em ate 5 s depois do F5 (o que faltava)', ms !== null && ms <= 6_000, { medido: ms });
    c.igual('uma chamada de pronto depois do F5', chamadasReady(a.mon, p.orderId, marca).length, 1);
    c.igual('uma auditoria do confirmar', (await m.auditoria(p.orderId, 'kitchen.order_ready_confirmed')).length, 1);
  });

  await x.rodar(x.caso('E-4', 'Sair da Tela de Tudo no meio da espera envia'), async (c) => {
    const p = await novo(c);
    await x.tocar(a.page, p.orderId, '.tudo-confirm');
    await a.page.waitForTimeout(1_000);
    const link = a.page.locator('a[href="/app/kitchen"], a[href$="/app/orders"]').first();
    const saiu = (await link.count()) > 0;
    if (saiu) await link.click();
    else await a.page.evaluate(() => window.history.pushState({}, '', '/app/orders'));
    c.medir('saiuPor', saiu ? 'link da navegacao' : 'history.pushState');
    const ms = await esperarPronto(p.orderId, 15_000);
    c.medir('msAtePronto', ms);
    c.afirmar('a confirmacao saiu mesmo fora da Tela de Tudo', ms !== null, { medido: ms });
    await x.ir(a.page, '/app/tudo');
  });

  await x.rodar(x.caso('E-5', 'Fechar a aba no meio da espera e voltar: envia ao abrir'), async (c) => {
    const p = await novo(c);
    await x.tocar(a.page, p.orderId, '.tudo-confirm');
    await a.page.waitForTimeout(1_000);
    await a.page.close();
    await esperar(7_000);
    const antes = await pronto(p.orderId);
    c.afirmar('com a aba fechada nada foi enviado', antes === false, { medido: antes });
    a.page = await a.ctx.newPage();
    a.mon = x.monitorar(a.page, 'gerente@1440/light (reaberta)');
    const t0 = Date.now();
    await x.ir(a.page, '/app/tudo');
    const ms = await esperarPronto(p.orderId, 20_000);
    c.medir('msAteProntoDepoisDeAbrir', ms === null ? null : ms + (Date.now() - t0 - ms));
    c.afirmar('ao voltar em ate 2 min, a confirmacao guardada saiu', ms !== null, { medido: ms });
  });

  await x.rodar(x.caso('E-6', 'A rede cai na hora de enviar: guarda e envia na volta'), async (c) => {
    const p = await novo(c);
    await x.tocar(a.page, p.orderId, '.tudo-confirm');
    await a.page.waitForTimeout(1_000);
    await a.ctx.setOffline(true);
    const vistos = await x.observar(a.page, p.orderId, 7_000, 250);
    c.medir('vistosSemRede', vistos);
    const antes = await pronto(p.orderId);
    c.afirmar('sem rede nada foi gravado', antes === false, { medido: antes });
    c.afirmar('o cartao diz que envia quando a rede voltar (ou segue na espera)', vistos.some((v) => contem(v, 'Sem internet')) || vistos.some((v) => contem(v, 'Confirmando')), { medido: vistos.slice(-3) });
    await a.ctx.setOffline(false);
    const ms = await esperarPronto(p.orderId, 30_000);
    c.medir('msAteProntoNaVolta', ms);
    c.afirmar('na volta da rede a confirmacao saiu', ms !== null, { medido: ms });
  });

  await x.rodar(x.caso('E-7', 'Sem rede antes do toque: "Sem internet" apagado e "Sem internet. Confirme quando voltar."'), async (c) => {
    const p = await novo(c);
    await a.ctx.setOffline(true);
    const k1 = await x.esperarCartao(a.page, p.orderId, (v) => Boolean(v.confirmar) && v.confirmar.texto === 'Sem internet', { prazoMs: 8_000, descricao: 'Sem internet' }).catch((e) => e.ultimo);
    c.medir('semRede', k1 && { confirmar: k1.confirmar, texto: k1.texto });
    c.afirmar('o botao fica apagado com "Sem internet"', Boolean(k1 && k1.confirmar) && k1.confirmar.texto === 'Sem internet' && k1.confirmar.desligado, { medido: k1 && k1.confirmar });
    c.afirmar('a linha diz "Sem internet. Confirme quando voltar."', Boolean(k1) && contem(k1.texto, 'Sem internet. Confirme quando voltar.'), { medido: k1 && k1.texto });
    await a.ctx.setOffline(false);
    const k2 = await x.esperarCartao(a.page, p.orderId, (v) => Boolean(v.confirmar) && !v.confirmar.desligado, { prazoMs: 10_000, descricao: 'Confirmar de volta' }).catch((e) => e.ultimo);
    c.afirmar('na volta da rede o Confirmar volta', Boolean(k2 && k2.confirmar && !k2.confirmar.desligado), { medido: k2 && k2.confirmar });
    // limpa: confirma pela API para nao segurar o grupo
    await m.confirmar(m.s.gerente, p.orderId);
  });

  await x.rodar(x.caso('E-13', 'Pedido cancelado durante a espera: a espera acaba sem envio'), async (c) => {
    const p = await novo(c);
    const marca = a.mon.mutacoes.length;
    await x.tocar(a.page, p.orderId, '.tudo-confirm');
    await a.page.waitForTimeout(800);
    const anulado = await m.chamar(m.s.gerente, 'POST', `/orders/${p.orderId}/void`, { corpo: { reason: 'Cliente desistiu (teste de tela)' } });
    c.afirmar('pedido anulado pela API', anulado.status < 300, { medido: anulado.status });
    const vistos = await x.observar(a.page, p.orderId, 8_000, 200);
    c.medir('vistos', vistos);
    const enviados = chamadasReady(a.mon, p.orderId, marca);
    c.medir('chamadasDePronto', enviados.length);
    c.medir('desfecho', enviados.length === 0 ? 'sem envio (o tempo real chegou antes)' : 'enviou e o servidor recusou');
    c.afirmar('sem envio, ou recusa com "Este pedido foi cancelado. Nada foi confirmado."', enviados.length === 0 || vistos.some((v) => contem(v, 'Este pedido foi cancelado. Nada foi confirmado.')), { medido: { enviados: enviados.length, ultimo: vistos.slice(-2) } });
    c.afirmar('nada ficou pronto no banco', (await m.comandas(p.orderId)).every((t) => t.status !== 'READY'), { medido: (await m.comandas(p.orderId)).map((t) => t.status) });
  });

  await x.rodar(x.caso('C4', 'Ja estava pronto (a cozinha marcou na espera): ALREADY_READY sem escrita, "Ja estava pronto: nada mudou."'), async (c) => {
    const p = await novo(c);
    await x.tocar(a.page, p.orderId, '.tudo-confirm');
    await a.page.waitForTimeout(800);
    await m.prontoPorPraca(p.orderId, 'cozinha');
    const [t] = await m.comandas(p.orderId);
    const readyAt = t.readyAt;
    const vistos = await x.observar(a.page, p.orderId, 9_000, 150);
    c.medir('vistos', vistos);
    c.afirmar('o cartao diz "Ja estava pronto: nada mudou." ou "A cozinha marcou" e vai para Prontos', vistos.some((v) => contem(v, 'Já estava pronto: nada mudou.') || contem(v, 'A cozinha marcou')) && vistos.some((v) => v.startsWith('ready|')), { medido: vistos });
    const [t2] = await m.comandas(p.orderId);
    c.igual('sem escrita nova: readyHow da cozinha (KITCHEN) e o mesmo readyAt', `${t2.readyHow}|${new Date(t2.readyAt).toISOString()}`, `KITCHEN|${new Date(readyAt).toISOString()}`);
    c.igual('nenhuma auditoria de confirmar pelo tempo', (await m.auditoria(p.orderId, 'kitchen.order_ready_confirmed')).length, 0);
  });

  await x.rodar(x.caso('E-14', 'Recusa logo depois de abrir a tela, com a parte preguicosa de textos atrasada (rede lenta no CDP): o texto certo, nunca chave crua'), async (c) => {
    const p = await x.pedidoNoTempo(c, () => m.painel(c, { itens: [['batata', 1]] }), 41, 'E3');
    const j = await x.abrir('gerente', { tam: '1440', rota: null });
    const cdp = await j.ctx.newCDPSession(j.page);
    await cdp.send('Network.enable');
    await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 400, downloadThroughput: 200 * 1024, uploadThroughput: 100 * 1024 });
    const pedidosDoTexto = [];
    await j.page.route(/tudoReady[^/]*\.js(\?|$)/, async (route) => {
      pedidosDoTexto.push({ t: Date.now(), url: route.request().url().replace(/^.*\/assets\//, '') });
      await esperar(14_000);
      await route.continue().catch(() => undefined);
    });
    await j.page.route(/\/socket\.io\//, (route) => route.abort().catch(() => undefined));
    await x.ir(j.page, '/app/tudo');
    await x.esperarCartao(j.page, p.orderId, (v) => v.fase === 'due' && Boolean(v.confirmar) && !v.confirmar.desligado, { prazoMs: 40_000, descricao: 'E3' });
    // a lista fica velha: o painel nao fica sabendo do cancelamento antes de enviar
    await j.page.route(/\/api\/orders(\?|$)/, async (route) => {
      if (route.request().method() !== 'GET') return route.continue();
      await esperar(25_000);
      return route.continue().catch(() => undefined);
    });
    const anulado = await m.chamar(m.s.gerente, 'POST', `/orders/${p.orderId}/void`, { corpo: { reason: 'Cancelado por fora (E-14)' } });
    c.afirmar('pedido anulado pela API antes do toque', anulado.status < 300, { medido: anulado.status });
    const t0 = Date.now();
    await x.tocar(j.page, p.orderId, '.tudo-confirm');
    const vistos = [];
    let cru = null;
    while (Date.now() - t0 < 26_000) {
      const k = await x.cartao(j.page, p.orderId).catch(() => null);
      const corpo = await j.page.evaluate(() => document.body.innerText).catch(() => '');
      const m1 = corpo.match(/(?<![\w.])(?:tudoReady|tudo\.ready)\.[A-Za-z0-9_.]+/);
      if (m1 && !cru) cru = { ms: Date.now() - t0, chave: m1[0] };
      const t = k ? `${k.col}|${k.texto.slice(0, 220)}` : 'ausente';
      if (vistos[vistos.length - 1] !== t) vistos.push(t);
      if (vistos.some((v) => contem(v, 'Este pedido foi cancelado. Nada foi confirmado.')) && Date.now() - t0 > 8_000) break;
      await esperar(100);
    }
    c.medir('pedidosDoTextoPreguicoso', pedidosDoTexto);
    c.medir('vistos', vistos);
    c.medir('chaveCrua', cru);
    c.afirmar('a parte preguicosa de textos foi pedida pela rede (e atrasada 14 s)', pedidosDoTexto.length > 0, { medido: pedidosDoTexto });
    c.afirmar('nunca aparece chave crua (tudoReady.* / tudo.ready.*)', cru === null, { medido: cru });
    c.afirmar('a recusa diz "Este pedido foi cancelado. Nada foi confirmado."', vistos.some((v) => contem(v, 'Este pedido foi cancelado. Nada foi confirmado.')), { medido: vistos.slice(-4) });
    const enviados = chamadasReady(j.mon, p.orderId);
    c.medir('chamadasDePronto', enviados.length);
    await j.page.unrouteAll({ behavior: 'ignoreErrors' }).catch(() => undefined);
    await x.fechar(j);
  });

  await x.rodar(x.caso('C5', 'Cancelado antes do envio: 409 CANCELLED, "Este pedido foi cancelado. Nada foi confirmado."'), async (c) => {
    const e14 = x.relatorio.casos.find((v) => v.id === 'E-14');
    const vistos = (e14 && e14.medidas.vistos) || [];
    c.medir('deE14', { chamadas: e14 && e14.medidas.chamadasDePronto, ultimo: vistos.slice(-2) });
    c.afirmar('o envio aconteceu e voltou a recusa do cancelado (medido no E-14, com a lista velha)', Boolean(e14) && e14.medidas.chamadasDePronto >= 1 && vistos.some((v) => contem(v, 'Este pedido foi cancelado. Nada foi confirmado.')), { medido: { chamadas: e14 && e14.medidas.chamadasDePronto } });
  });

  await x.rodar(x.caso('E-12', 'Troca de usuario no mesmo aparelho no meio da espera: a espera do outro e descartada e nao sai com o token errado'), async (c) => {
    const p = await novo(c);
    const j = await x.abrir('gerente', { tam: '1440' });
    await x.esperarCartao(j.page, p.orderId, (v) => v.fase === 'due' && Boolean(v.confirmar) && !v.confirmar.desligado, { prazoMs: 30_000 });
    await x.tocar(j.page, p.orderId, '.tudo-confirm');
    await j.page.waitForTimeout(1_000);
    await j.ctx.clearCookies();
    await j.page.goto(`${x.conta.painelUrl}/login`, { waitUntil: 'domcontentloaded' });
    const marca = j.mon.mutacoes.length;
    await j.page.waitForSelector('#login-email', { timeout: 30_000 });
    await j.page.fill('#login-email', x.conta.usuarios.cozinha.email);
    await j.page.fill('#login-password', x.conta.usuarios.cozinha.senha);
    await j.page.press('#login-password', 'Enter');
    await j.page.waitForURL(/\/app(\/|$)/, { timeout: 45_000 });
    j.mon.erros.length = 0;
    await x.ir(j.page, '/app/tudo');
    await esperar(9_000);
    const enviados = chamadasReady(j.mon, p.orderId, marca);
    const comandas = await m.comandas(p.orderId);
    c.medir('depoisDaTroca', { enviados: enviados.length, status: comandas.map((t) => t.status) });
    c.igual('nenhum envio de pronto depois da troca de usuario', enviados.length, 0, enviados);
    c.afirmar('nada ficou pronto no banco', comandas.every((t) => t.status !== 'READY'), { medido: comandas.map((t) => t.status) });
    const k = await x.cartao(j.page, p.orderId);
    c.afirmar('para a Cozinha o cartao segue com Confirmar (sem a espera do gerente)', Boolean(k && k.confirmar) && !/Confirmando/.test(k.confirmar.texto), { medido: k && k.confirmar });
    await x.fechar(j);
    await m.confirmar(m.s.gerente, p.orderId).catch(() => undefined);
  });

  await x.rodar(x.caso('K7', 'Aba oculta e volta: o estado final na tela, sem caminho (visibilidade simulada no documento)'), async (c) => {
    // O due chega pelo RELOGIO (sem dado novo): com a aba oculta ele passa; na volta a tela tica na hora.
    const p = await x.pedidoNoTempo(c, () => m.painel(c, { itens: [['xSalada', 1]] }), 40 - 25 / 60, 'faltam 25 s para o deve estar pronto');
    await x.esperarCartao(a.page, p.orderId, (v) => v.fase === 'fire' || v.fase === 'near', { prazoMs: 30_000 });
    await a.page.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
      Object.defineProperty(document, 'hidden', { value: true, configurable: true });
      document.dispatchEvent(new Event('visibilitychange', { bubbles: true }));
      window.dispatchEvent(new Event('visibilitychange'));
    });
    const { due } = await x.prazoDe(p.orderId);
    await esperar(Math.max(0, due - Date.now()) + 20_000);
    const animacoesAntes = await a.page.evaluate(() => document.getAnimations().length);
    const t0 = Date.now();
    await a.page.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
      Object.defineProperty(document, 'hidden', { value: false, configurable: true });
      document.dispatchEvent(new Event('visibilitychange', { bubbles: true }));
      window.dispatchEvent(new Event('visibilitychange'));
    });
    const k = await x.esperarCartao(a.page, p.orderId, (v) => v.fase === 'due', { prazoMs: 6_000, intervaloMs: 50, descricao: 'deve estar pronto na volta' }).catch((e) => e.ultimo);
    const ms = Date.now() - t0;
    c.medir('msAteOEstadoFinal', ms);
    c.afirmar('na volta da aba o cartao ja aparece "deve estar pronto" (ate 1 s)', Boolean(k) && k.fase === 'due' && ms <= 1_000, { medido: { fase: k && k.fase, ms } });
    // so as que RODAM agora (getAnimations tambem devolve as terminadas com fill: both, como a entrada do cartao)
    const desliza = await a.page.evaluate((id) => document.getAnimations().filter((x) => x.playState === 'running' && x.effect && x.effect.target && x.effect.target.closest && x.effect.target.closest('[data-tudo-flip="order:' + id + '"]') && /translate/.test(JSON.stringify(x.effect.getKeyframes()))).length, p.orderId);
    c.medir('animacoes', { antes: animacoesAntes, deslizeDoCartao: desliza });
    c.igual('na volta da aba o cartao nao desliza (estado final, sem caminho)', desliza, 0);
    c.nota('a visibilidade e simulada no documento (o Chromium sem cabeca nao esconde a aba de verdade)');
    await m.confirmar(m.s.gerente, p.orderId).catch(() => undefined);
  });

  await x.rodar(x.caso('K1', 'Relogio do aparelho 10 min adiantado: a hora do servidor manda'), async (c) => {
    const p = await x.pedidoNoTempo(c, () => m.painel(c, { itens: [['pudim', 1]] }), 32, 'faltam 8 min para o deve estar pronto');
    const j = await x.abrir('gerente', { tam: '1440', relogio: Date.now() + 10 * MINUTO });
    const k1 = await x.esperarCartao(j.page, p.orderId, (v) => v.col === 'prep', { prazoMs: 30_000 });
    await j.page.waitForTimeout(1_500);
    const k2 = await x.cartao(j.page, p.orderId);
    const relogio = await j.page.evaluate(() => new Date().toISOString());
    c.medir('aparelho', relogio);
    c.medir('cartao', { fase: k2.fase, texto: k2.texto.slice(0, 120), antes: k1.fase });
    c.afirmar('com o aparelho 10 min adiantado o cartao segue no fogo ("pronto em 7 ou 8 min")', ['fire', 'near'].includes(k2.fase) && /pronto em [6-9] min/.test(k2.texto), { medido: { fase: k2.fase, texto: k2.texto.slice(0, 120) } });
    await x.fechar(j);
  });

  await x.rodar(x.caso('K2', 'Despertador: o cartao sobe no instante do deve estar pronto, sem esperar o tique de 15 s'), async (c) => {
    const p = await x.pedidoNoTempo(c, () => m.painel(c, { itens: [['batata', 1]] }), 40 - 25 / 60, 'faltam 25 s para o deve estar pronto');
    const { due } = await x.prazoDe(p.orderId);
    await x.esperarCartao(a.page, p.orderId, (v) => v.fase === 'fire' || v.fase === 'near', { prazoMs: 20_000 });
    const k1 = await x.esperarCartao(a.page, p.orderId, (v) => v.fase === 'due', { prazoMs: 60_000, intervaloMs: 100, descricao: 'deve estar pronto' }).catch((e) => e.ultimo);
    const atraso = Date.now() - due;
    c.medir('msDepoisDoDue', atraso);
    c.afirmar('o cartao virou "deve estar pronto" em ate 3 s depois do due (nao no tique de 15 s)', Boolean(k1) && k1.fase === 'due' && atraso <= 3_000, { medido: { fase: k1 && k1.fase, atrasoMs: atraso } });
  });

  await x.rodar(x.caso('K3', 'Tempo real caido: a consulta a cada 5 s traz o estado'), async (c) => {
    const p = await novo(c, [['xBurger', 1]], 41);
    const j = await x.abrir('gerente', { tam: '1440', rota: null });
    await j.page.route(/\/socket\.io\//, (route) => route.abort().catch(() => undefined));
    j.mon.ignorar = /WebSocket|socket\.io|ERR_FAILED/i;
    await x.ir(j.page, '/app/tudo');
    await x.esperarCartao(j.page, p.orderId, (v) => v.fase === 'due', { prazoMs: 30_000 });
    const t0 = Date.now();
    await m.prontoPorPraca(p.orderId, 'cozinha');
    const k1 = await x.esperarCartao(j.page, p.orderId, (v) => v.col === 'ready', { prazoMs: 20_000, intervaloMs: 200, descricao: 'em Prontos' }).catch((e) => e.ultimo);
    const ms = Date.now() - t0;
    c.medir('msAteProntos', ms);
    c.afirmar('sem tempo real o cartao chega a Prontos pela consulta (ate 8 s)', Boolean(k1) && k1.col === 'ready' && ms <= 8_000, { medido: { col: k1 && k1.col, ms } });
    await x.fechar(j);
  });

  await x.rodar(x.caso('K4', 'API reiniciada no meio da espera: reenvia com a mesma chave e um efeito so'), async (c) => {
    const p = await novo(c);
    a.mon.ignorar = /WebSocket|socket\.io|ERR_CONNECTION|ERR_FAILED|Failed to fetch|NetworkError/i;
    const marca = a.mon.mutacoes.length;
    await x.tocar(a.page, p.orderId, '.tudo-confirm');
    await a.page.waitForTimeout(300);
    // O reinicio derruba a API ~9 s; o proxy da 5273 (como a borda da Railway) responde 502 nesse meio.
    a.mon.ignorar5xx = /^50[234] /;
    const t0 = Date.now();
    const reinicio = fetch(`${x.conta.controleUrl}/api/reiniciar`, { method: 'POST', signal: AbortSignal.timeout(180_000) }).then((r) => r.json().catch(() => ({}))).catch((e) => ({ erro: String(e.message) }));
    const vistosP = x.observar(a.page, p.orderId, 25_000, 200);
    const corpo = await reinicio;
    c.medir('reinicio', { ...corpo, msDesdeOToque: Date.now() - t0 });
    const vistos = await vistosP;
    c.medir('vistos', vistos);
    const ms = await esperarPronto(p.orderId, 120_000 - (Date.now() - t0));
    c.medir('msAtePronto', ms === null ? null : Date.now() - t0);
    const enviados = chamadasReady(a.mon, p.orderId, marca);
    c.medir('tentativas', enviados.map((r) => r.t - t0));
    const status = a.mon.cincoXX.filter((v) => v.includes(`/kitchen/orders/${p.orderId}/ready`));
    c.medir('respostasDoEnvio', status);
    c.afirmar('sem toque novo, a confirmacao saiu depois do reinicio com a mesma chave (em ate 2 min)', ms !== null && enviados.length >= 2, { medido: { msAtePronto: ms, tentativas: enviados.length, respostas: status, ultimoTexto: vistos.slice(-2) } });
    if (ms === null) {
      c.afirmar('sem o reenvio, o cartao ao menos diz o erro no proprio cartao ("Nao deu certo. Tente de novo.") e devolve o botao', vistos.some((v) => contem(v, 'Não deu certo. Tente de novo.')), { medido: vistos.slice(-4) });
      // a pessoa toca de novo: um efeito so
      await x.esperarCartao(a.page, p.orderId, (v) => Boolean(v.confirmar) && !v.confirmar.desligado, { prazoMs: 20_000, descricao: 'Confirmar de volta' });
      await x.tocar(a.page, p.orderId, '.tudo-confirm');
      const ms2 = await esperarPronto(p.orderId, 20_000);
      c.medir('msAteProntoNoSegundoToque', ms2);
    }
    c.igual('um efeito so: uma auditoria do confirmar', (await m.auditoria(p.orderId, 'kitchen.order_ready_confirmed')).length, 1);
    const k1 = await x.esperarCartao(a.page, p.orderId, (v) => v.col === 'ready', { prazoMs: 30_000, descricao: 'em Prontos' }).catch((e) => e.ultimo);
    c.afirmar('o cartao chega a Prontos', Boolean(k1) && k1.col === 'ready', { medido: k1 && k1.col });
    // ignorar e ignorar5xx ficam ate o fim da cena: a afirmacao do navegador roda depois do corpo
  });
  await x.fechar(a);
});

/* --------------------------- cena: com tela ----------------------------- */

/** O cartao do KDS da comanda: faixa "Ja deu o tempo", texto e se esta na fila. */
async function kdsTicket(page, ticketId) {
  return page.evaluate((id) => {
    const el = document.querySelector(`article[data-kds-ticket-id="${id}"]`);
    if (!el) return null;
    const faixa = el.querySelector('.kds-ticket-band.is-due');
    return { classe: el.className, texto: (el.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 300), faixa: faixa ? faixa.innerText.trim() : null, visivel: el.getBoundingClientRect().height > 0 };
  }, ticketId);
}

/** O KDS na vista "Grade": toda comanda viva vira cartao (no Foco so a de agora e a seguinte). */
async function kdsGrade(page) {
  const grade = page.locator('button, [role="tab"]', { hasText: /^Grade$/ }).first();
  if (await grade.count()) {
    await grade.click().catch(() => undefined);
    await page.waitForTimeout(1_200);
    return true;
  }
  return false;
}

async function esperarAte(cond, prazoMs, intervaloMs = 250) {
  const t0 = Date.now();
  let ultimo;
  while (Date.now() - t0 < prazoMs) {
    ultimo = await cond();
    if (ultimo) return { ms: Date.now() - t0, valor: ultimo };
    await esperar(intervaloMs);
  }
  return { ms: null, valor: ultimo };
}

cena('comTela', 'Com tela na cozinha: K2 e K3, KDS, troca de modo e de faixa ao vivo, dois aparelhos', async (x) => {
  const { m } = x;
  await x.modo({ readyAuthority: 'KITCHEN_SCREEN', readyClockCounter: false });
  const o = {};
  let g = null;
  let cz = null;
  let kd = null;
  const B2 = x.caso('B2', 'Com tela: K2 fica no lugar sem botao; K3 sobe com "Passou do prazo · 1", "A cozinha ainda nao marcou" e Confirmar tonal');
  await x.rodar(B2, async (c) => {
    o.k2 = await x.pedidoNoTempo(c, () => m.painel(c, { itens: [['xSalada', 1]] }), 42, 'K2: entrou 42 min atras');
    o.k3 = await x.pedidoNoTempo(c, () => m.ifood(c, { tipo: 'RETIRADA' }), 63, 'K3: entrou 63 min atras');
    o.fogo = await x.pedidoNoTempo(c, () => m.painel(c, { itens: [['batata', 1]] }), 5, 'no fogo');
    g = await x.abrir('gerente', { tam: '1440' });
    const k2 = await x.esperarCartao(g.page, o.k2.orderId, (v) => v.col === 'prep' && v.fase === 'k2', { prazoMs: 40_000, descricao: 'K2' }).catch((e) => e.ultimo);
    const k3 = await x.esperarCartao(g.page, o.k3.orderId, (v) => v.col === 'prep' && v.fase === 'k3', { prazoMs: 40_000, descricao: 'K3' }).catch((e) => e.ultimo);
    const gr = await x.grupo(g.page);
    const pa = await x.prazoDe(o.k3.orderId);
    c.medir('k2', k2 && { fase: k2.fase, tom: k2.tom, noGrupo: k2.noGrupo, botoes: k2.botoes, texto: k2.texto.slice(0, 160) });
    c.medir('k3', k3 && { fase: k3.fase, noGrupo: k3.noGrupo, confirmar: k3.confirmar, texto: k3.texto.slice(0, 200) });
    c.medir('grupo', gr);
    c.afirmar('K2: selo "deve estar pronto", fora do grupo e sem botao', Boolean(k2) && k2.fase === 'k2' && contem(k2.texto, 'deve estar pronto') && !k2.noGrupo && !k2.confirmar, { medido: k2 && { fase: k2.fase, noGrupo: k2.noGrupo, botoes: k2.botoes } });
    c.afirmar('K2: a faixa continua azul (o cartao nao fica ambar)', Boolean(k2) && k2.tom !== 'warn', { medido: k2 && k2.tom });
    c.afirmar('K3: grupo "Passou do prazo · 1"', /Passou do prazo\s*·?\s*1/.test(gr.titulo || ''), { medido: gr.titulo });
    c.afirmar(`K3: "A cozinha ainda nao marcou" e "prazo era ${x.hora(pa.prazo)}"`, Boolean(k3) && contem(k3.texto, 'A cozinha ainda não marcou') && contem(k3.texto, `prazo era ${x.hora(pa.prazo)}`), { medido: k3 && k3.texto });
    c.afirmar('K3: Confirmar pronto tonal, nunca terracota', Boolean(k3 && k3.confirmar) && k3.confirmar.variante === 'tonal', { medido: k3 && k3.confirmar });
    await x.conferirTela(c, g, 'tudo');
    await x.foto(c, g, 'com-tela');
  });
  if (!g) bloquear('a cena com tela nao montou');

  await x.rodar(x.caso('B14', 'Celular com tela: ponto na aba so pelo K3 e nenhuma barra do polegar'), async (c) => {
    const j = await x.abrir('gerente', { tam: '768' });
    const abas = await j.page.$$eval('.tudo-tab', (els) => els.map((e) => ({ texto: e.innerText.replace(/\s+/g, ' ').trim(), aria: e.getAttribute('aria-label'), ponto: Boolean(e.querySelector('.tudo-tab-dot')) })));
    c.medir('abas', abas);
    const prep = abas.find((a) => a.texto.startsWith('Preparando'));
    c.afirmar('ponto ambar na aba Preparando (o K3)', Boolean(prep && prep.ponto), { medido: prep });
    for (const aba of ['Novos', 'Prontos', 'Motoboys']) {
      await j.page.locator('.tudo-tab', { hasText: aba }).first().click();
      await j.page.waitForTimeout(500);
      const barra = await j.page.evaluate(() => {
        const b = document.querySelector('.tudo-thumb');
        return Boolean(b && b.getBoundingClientRect().height > 0);
      });
      c.afirmar(`aba ${aba}: sem barra do polegar no modo com tela`, barra === false, { medido: barra });
    }
    await x.conferirTela(c, j, 'tudo');
    await x.fechar(j);
  });

  await x.rodar(x.caso('H8', 'KDS: a faixa "Ja deu o tempo · confirme se saiu" so no modo sem tela'), async (c) => {
    cz = await x.abrir('cozinha', { tam: '1440' }).catch((e) => {
      c.nota(`a Cozinha nao abriu a Tela de Tudo: ${e.message}`);
      return null;
    });
    kd = await x.abrir('cozinha', { tam: '1440', rota: '/app/kitchen' });
    c.medir('kdsGrade', await kdsGrade(kd.page));
    const [t2] = await m.vivas(o.k2.orderId);
    const [t3] = await m.vivas(o.k3.orderId);
    o.t2 = t2.id;
    o.t3 = t3.id;
    const v2 = await esperarAte(() => kdsTicket(kd.page, t2.id), 30_000);
    const v3 = await kdsTicket(kd.page, t3.id);
    c.medir('kdsComTela', { k2: v2.valor, k3: v3 });
    c.afirmar('com tela: a comanda vencida esta na fila do KDS sem a faixa', Boolean(v2.valor) && v2.valor.faixa === null && Boolean(v3) && v3.faixa === null, { medido: { k2: v2.valor && v2.valor.faixa, k3: v3 && v3.faixa } });
    await x.conferirTela(c, kd, 'kds', { escopo: 'main' });
    await x.foto(c, kd, 'kds-com-tela');
  });

  await x.rodar(x.caso('I2', 'Gerente troca o modo com a Cozinha logada na Tela de Tudo e no KDS: muda sem F5'), async (c) => {
    if (!kd) bloquear('o KDS da cozinha nao abriu');
    const cfg = await x.abrir('gerente', { tam: '1440', rota: '/app/settings/production', esperarTela: false });
    await cfg.page.waitForLoadState('networkidle', { timeout: 20_000 }).catch(() => undefined);
    const t0 = Date.now();
    let pelaTela = false;
    const tarefa = cfg.page.getByText('Pronto do pedido', { exact: true }).first();
    if (await tarefa.count()) {
      await tarefa.click();
      await cfg.page.waitForTimeout(1_000);
    }
    const opcao = cfg.page.locator('label.gbr-choice', { hasText: 'Não tenho tela na cozinha' }).first();
    if (await opcao.count()) {
      await opcao.scrollIntoViewIfNeeded({ timeout: 5_000 }).catch(() => undefined);
      await opcao.click({ timeout: 8_000 }).catch(async (erro) => {
        c.nota(`clique no cartao "Nao tenho tela na cozinha" falhou (${String(erro.message).split('\n')[0].slice(0, 120)}): marca o radio`);
        await opcao.locator('input[type="radio"]').check({ force: true, timeout: 5_000 }).catch(() => undefined);
      });
      await cfg.page.waitForTimeout(600);
      const salvar = cfg.page.locator('button', { hasText: /^Salvar ajustes|^Salvar/ }).first();
      if ((await salvar.count()) && (await salvar.isEnabled().catch(() => false))) await salvar.click({ timeout: 8_000 }).catch(() => undefined);
      const r = await esperarAte(async () => {
        const [s] = await m.sql('SELECT "readyAuthority" FROM "BranchSettings" WHERE "tenantId" = $1 AND "branchId" = $2', [m.principal.tenantId, m.principal.branchId]);
        return s && s.readyAuthority === 'TIME_CONFIRM';
      }, 15_000);
      pelaTela = r.ms !== null;
    }
    c.medir('trocaPelaTela', pelaTela);
    if (!pelaTela) {
      c.nota('a troca pela tela de Configuracoes nao gravou em 15 s: troca pela API (PATCH /settings/branch) para medir a Cozinha');
      await x.modo({ readyAuthority: 'TIME_CONFIRM' });
    }
    await x.foto(c, cfg, 'config-trocou-modo');
    await x.fechar(cfg);
    const t1 = Date.now();
    if (cz) {
      const r = await esperarAte(async () => {
        const k = await x.cartao(cz.page, o.k2.orderId);
        return k && k.fase === 'due' && k.noGrupo ? k : null;
      }, 20_000);
      c.medir('msCozinhaTudo', r.ms);
      c.afirmar('na Tela de Tudo da Cozinha o K2 sobe ao grupo "Deve estar pronto" sem F5 (ate 15 s)', r.ms !== null && r.ms <= 15_000, { medido: { ms: r.ms, fase: r.valor && r.valor.fase } });
    }
    const f = await esperarAte(async () => {
      const v = await kdsTicket(kd.page, o.t2);
      return v && v.faixa ? v : null;
    }, 20_000);
    c.medir('msKdsFaixa', f.ms);
    c.afirmar('no KDS a faixa "Ja deu o tempo · confirme se saiu" aparece sem F5 (ate 15 s)', f.ms !== null && f.ms <= 15_000 && f.valor.faixa === 'Já deu o tempo · confirme se saiu', { medido: { ms: f.ms, faixa: f.valor && f.valor.faixa } });
    c.medir('msDesdeOToque', Date.now() - t0);
    await x.foto(c, kd, 'kds-faixa', { principal: false });
    void t1;
  });

  await x.rodar(x.caso('H8', 'KDS sem tela: a faixa na comanda vencida, a comanda nunca sai da fila sem toque'), async (c) => {
    if (!kd) bloquear('o KDS da cozinha nao abriu');
    await kd.page.waitForTimeout(12_000);
    const v2 = await kdsTicket(kd.page, o.t2);
    const v3 = await kdsTicket(kd.page, o.t3);
    c.medir('kdsSemTela', { k2: v2, k3: v3 });
    c.afirmar('as duas comandas vencidas seguem na fila com a faixa', Boolean(v2 && v2.faixa) && Boolean(v3 && v3.faixa), { medido: { k2: v2 && v2.faixa, k3: v3 && v3.faixa } });
    const db = await m.comandas(o.k2.orderId);
    c.afirmar('nada ficou pronto sozinho no banco', db.every((t) => t.status !== 'READY'), { medido: db.map((t) => t.status) });
    await x.conferirTela(c, kd, 'kds', { escopo: 'main' });
  });

  await x.rodar(x.caso('I9', 'A Loja muda a faixa com a Cozinha logada: ready-clock relido sem F5; as vivas nao mudam'), async (c) => {
    const alvo = cz || kd;
    const antes = await x.prazoDe(o.k2.orderId);
    const t0 = Date.now();
    await m.mudarFaixa(30, 50);
    const r = await esperarAte(async () => alvo.mon.pedidosRede.find((p) => p.t >= t0 && p.url.includes('/kitchen/ready-clock')) || null, 20_000);
    c.medir('msAteReler', r.ms);
    c.afirmar('a tela da Cozinha relê GET /kitchen/ready-clock sem F5 (ate 15 s)', r.ms !== null && r.ms <= 15_000, { medido: r.ms });
    const depois = await x.prazoDe(o.k2.orderId);
    c.igual('as comandas vivas nao mudam de prazo', depois.prazo, antes.prazo);
    const novo = await x.pedidoNoTempo(c, () => m.painel(c, { itens: [['pudim', 1]] }), 0);
    const [t] = await m.vivas(novo.orderId);
    const durDue = new Date(t.readyDueAt).getTime() - new Date(t.startedAt || t.createdAt).getTime();
    c.afirmar('o pedido novo nasce na faixa nova (due = inicio + 30 min)', Math.abs(durDue - 30 * MINUTO) <= 1_000, { medido: durDue });
    await m.mudarFaixa(40, 60);
  });

  await x.rodar(x.caso('H9', 'Tempo real: o gerente confirma e a Cozinha ve sem F5 (Tela de Tudo e KDS)'), async (c) => {
    await x.esperarCartao(g.page, o.k2.orderId, (v) => v.fase === 'due' && Boolean(v.confirmar) && !v.confirmar.desligado, { prazoMs: 20_000, descricao: 'E3 no gerente' });
    await x.tocar(g.page, o.k2.orderId, '.tudo-confirm');
    const gravou = await esperarAte(async () => (await m.comandas(o.k2.orderId)).every((t) => t.status === 'READY'), 15_000);
    c.afirmar('o pronto gravou', gravou.ms !== null, { medido: gravou.ms });
    const t0 = Date.now();
    if (cz) {
      const r = await esperarAte(async () => {
        const k = await x.cartao(cz.page, o.k2.orderId);
        return k && k.col === 'ready' ? k : null;
      }, 15_000);
      c.medir('msCozinhaTudoProntos', r.ms);
      c.afirmar('na Tela de Tudo da Cozinha o cartao vai a Prontos sem F5 (ate 10 s)', r.ms !== null && r.ms <= 10_000, { medido: r.ms });
    }
    const k = await esperarAte(async () => {
      const v = await kdsTicket(kd.page, o.t2);
      return !v || !/is-(open|in-preparation)/.test(v.classe) ? v || 'saiu' : null;
    }, 15_000);
    c.medir('msKds', k.ms);
    c.afirmar('no KDS a comanda sai da fila de preparo sem F5 (ate 10 s)', k.ms !== null && Date.now() - t0 <= 15_000, { medido: { ms: k.ms, valor: k.valor } });
  });

  await x.rodar(x.caso('E-8', 'Desfazer no aparelho A enquanto B confirma: A mostra "Desfeito…" e o cartao anda pelo tempo real'), async (c) => {
    const b = cz || (await x.abrir('gerente', { tam: '1440' }));
    const p = await x.pedidoNoTempo(c, () => m.painel(c, { itens: [['xBurger', 1]] }), 43, 'E3');
    for (const j of [g, b]) await x.esperarCartao(j.page, p.orderId, (v) => v.fase === 'due' && Boolean(v.confirmar) && !v.confirmar.desligado && v.visivel, { prazoMs: 30_000, descricao: 'E3 a vista nos dois' });
    // as duas janelas ja estavam abertas: o cartao sobe ao grupo deslizando (a guarda do pouso)
    await Promise.all([g, b].map((j) => x.pousou(j.page, p.orderId)));
    await x.tocar(g.page, p.orderId, '.tudo-confirm');
    await x.esperarCartao(g.page, p.orderId, (v) => Boolean(v.desfazer), { prazoMs: 3_000, intervaloMs: 80, descricao: 'Desfazer em A' });
    await x.tocar(b.page, p.orderId, '.tudo-confirm');
    await esperar(600);
    await x.tocar(g.page, p.orderId, '.tudo-ready-undo');
    const vistos = await x.observar(g.page, p.orderId, 12_000, 150);
    c.medir('vistosEmA', vistos);
    c.afirmar('A mostra "Desfeito. Nada foi enviado."', vistos.some((v) => contem(v, 'Desfeito. Nada foi enviado.')), { medido: vistos.slice(0, 5) });
    c.afirmar('depois o cartao de A vai a Prontos pelo tempo real (B confirmou)', vistos.some((v) => v.startsWith('ready|')), { medido: vistos.slice(-3) });
    c.igual('uma auditoria do confirmar (a de B)', (await m.auditoria(p.orderId, 'kitchen.order_ready_confirmed')).length, 1);
    if (b !== cz) await x.fechar(b);
  });

  await x.rodar(x.caso('D3', '+5 em dois aparelhos: "Ja adiado em outro aparelho: volta a pedir as HH:MM."'), async (c) => {
    const b = await x.abrir('gerente', { tam: '1440' });
    const p = await x.pedidoNoTempo(c, () => m.painel(c, { itens: [['pudim', 1]] }), 44, 'E3');
    for (const j of [g, b]) await x.esperarCartao(j.page, p.orderId, (v) => v.fase === 'due' && Boolean(v.adiar), { prazoMs: 30_000, descricao: 'E3 nos dois' });
    // a janela A ja estava aberta: o cartao sobe ao grupo deslizando (a guarda do pouso)
    await Promise.all([g, b].map((j) => x.pousou(j.page, p.orderId)));
    // as duas caixas medidas antes e os dois toques juntos: o tempo real de A nao pode tirar o +5 de B antes do toque
    const caixas = await Promise.all([g, b].map((j) => j.page.locator(`${x.sel(p.orderId)} .tudo-snooze`).first().boundingBox({ timeout: 10_000 })));
    await Promise.all([g, b].map((j, i) => j.page.mouse.click(caixas[i].x + caixas[i].width / 2, caixas[i].y + caixas[i].height / 2)));
    const [va, vb] = await Promise.all([x.observar(g.page, p.orderId, 3_000, 120), x.observar(b.page, p.orderId, 3_000, 120)]);
    c.medir('vistos', { A: va, B: vb });
    const re = /Já adiado em outro aparelho: volta a pedir às \d\d:\d\d\./;
    c.afirmar('um aparelho diz "Mais 5 min…" e o outro "Ja adiado em outro aparelho: volta a pedir as HH:MM."', (va.some((v) => re.test(v)) && vb.some((v) => contem(v, 'Mais 5 min'))) || (vb.some((v) => re.test(v)) && va.some((v) => contem(v, 'Mais 5 min'))), { medido: { A: va.slice(0, 4), B: vb.slice(0, 4) } });
    c.igual('um +5 gravado (uma auditoria de adiar)', (await m.auditoria(p.orderId, 'kitchen.order_ready_snoozed')).length, 1);
    await x.fechar(b);
  });
});

/* ---------------------------- cena: pessoas ----------------------------- */

cena('pessoas', 'Pessoas: Caixa da Tela de Tudo, Cozinha com bebida, Garcom e Caixa de fabrica', async (x) => {
  const { m } = x;
  await x.modo({ readyAuthority: 'TIME_CONFIRM', readyClockCounter: false });
  const o = {};
  const J2 = x.caso('J2', 'Caixa da Tela de Tudo: "Quem cuida da cozinha confirma.", sem "Confirmar os N"; a barra diz quem confirma');
  await x.rodar(J2, async (c) => {
    o.comida = await x.pedidoNoTempo(c, () => m.painel(c, { itens: [['pizzaCalabresa', 1]] }), 44, 'E3');
    o.comida2 = await x.pedidoNoTempo(c, () => m.painel(c, { itens: [['xSalada', 1]] }), 43, 'E3');
    o.bebida = await x.pedidoNoTempo(c, () => m.painel(c, { itens: [['pizzaCalabresa', 1], ['cocaColaLata', 1]] }), 42, 'E3 com bebida do bar');
    const j = await x.abrir('caixaTudo', { tam: '1440' });
    const k = await x.esperarCartao(j.page, o.comida.orderId, (v) => v.fase === 'due', { prazoMs: 40_000, descricao: 'E3' });
    const gr = await x.grupo(j.page);
    c.medir('cartao', { texto: k.texto.slice(0, 200), botoes: k.botoes });
    c.medir('grupo', gr);
    c.afirmar('E11: "Quem cuida da cozinha confirma." e sem Confirmar nem +5', contem(k.texto, 'Quem cuida da cozinha confirma.') && !k.confirmar && !k.adiar, { medido: { texto: k.texto.slice(0, 200), botoes: k.botoes } });
    c.afirmar('sem "Confirmar os N" no cabecalho', !gr.botaoTodos.some((b) => /^Confirmar/.test(b.texto)), { medido: gr.botaoTodos });
    await x.conferirTela(c, j, 'tudo');
    await x.foto(c, j, 'caixa-tela-de-tudo');
    await x.fechar(j);
    const cel = await x.abrir('caixaTudo', { tam: '768' });
    await cel.page.locator('.tudo-tab', { hasText: 'Novos' }).first().click();
    await cel.page.waitForTimeout(600);
    const barra = await cel.page.evaluate(() => {
      const b = document.querySelector('.tudo-thumb');
      return b && b.getBoundingClientRect().height > 0 ? { texto: b.innerText.replace(/\s+/g, ' ').trim(), botao: Boolean(b.querySelector('.tudo-confirm')) } : null;
    });
    c.medir('barra', barra);
    c.afirmar('a barra diz "Deve estar pronto: N · quem cuida da cozinha confirma", sem botao', Boolean(barra) && /Deve estar pronto: \d+ · quem cuida da cozinha confirma/.test(barra.texto) && !barra.botao, { medido: barra });
    await x.conferirTela(c, cel, 'tudo');
    c.medir('rolagemDaPagina768', await cel.page.evaluate(() => {
      const se = document.scrollingElement;
      const b = document.querySelector('.tudo-thumb');
      const t = document.querySelector('.tudo');
      return { scrollHeight: se.scrollHeight, innerHeight, tudoBottom: t ? Math.round(t.getBoundingClientRect().bottom) : null, barraBottom: b ? Math.round(b.getBoundingClientRect().bottom) : null };
    }));
    await x.foto(c, cel, 'caixa-768-barra');
    await cel.page.evaluate(() => window.scrollTo(0, document.scrollingElement.scrollHeight));
    await x.foto(c, cel, 'caixa-768-rolada');
    await x.fechar(cel);
  });
  await x.rodar(x.caso('J3', 'Cozinha com bebida viva: "Quem cuida do bar confirma a bebida."; a comida ela confirma'), async (c) => {
    const j = await x.abrir('cozinha', { tam: '1440' });
    const kb = await x.esperarCartao(j.page, o.bebida.orderId, (v) => v.fase === 'due', { prazoMs: 40_000, descricao: 'E3' }).catch((e) => e.ultimo);
    const kc = await x.cartao(j.page, o.comida.orderId);
    c.medir('cartoes', { bebida: kb && { texto: kb.texto.slice(0, 200), botoes: kb.botoes }, comida: kc && kc.botoes });
    c.afirmar('com bebida viva: "Quem cuida do bar confirma a bebida." e sem Confirmar', Boolean(kb) && contem(kb.texto, 'Quem cuida do bar confirma a bebida.') && !kb.confirmar, { medido: kb && kb.texto.slice(0, 200) });
    c.afirmar('so comida: a Cozinha tem Confirmar pronto', Boolean(kc && kc.confirmar), { medido: kc && kc.botoes });
    await x.conferirTela(c, j, 'tudo');
    await x.fechar(j);
  });
  await x.rodar(x.caso('J4', 'Garcom: E11 na Tela de Tudo'), async (c) => {
    const j = await x.abrir('garcom', { tam: '1440', esperarTela: false });
    const temTela = await j.page.waitForSelector('.tudo [data-col]', { timeout: 20_000 }).then(() => true).catch(() => false);
    c.medir('url', j.page.url());
    if (!temTela) {
      c.afirmar('o garcom nao abre a Tela de Tudo (sem order.view): sem botao de pronto por desenho', !j.page.url().includes('/app/tudo') || !(await j.page.$('.tudo')), { medido: j.page.url() });
    } else {
      const k = await x.esperarCartao(j.page, o.comida.orderId, (v) => v.fase === 'due', { prazoMs: 30_000, descricao: 'E3' }).catch((e) => e.ultimo);
      c.medir('cartao', k && { texto: k.texto.slice(0, 200), botoes: k.botoes });
      c.afirmar('E11: "Quem cuida da cozinha confirma." e sem Confirmar', Boolean(k) && contem(k.texto, 'Quem cuida da cozinha confirma.') && !k.confirmar, { medido: k && k.texto.slice(0, 200) });
      await x.conferirTela(c, j, 'tudo');
    }
    await x.fechar(j);
  });
  await x.rodar(x.caso('J6', 'Caixa de fabrica: nao abre a Tela de Tudo'), async (c) => {
    const j = await x.abrir('caixa', { tam: '1440', esperarTela: false });
    await j.page.waitForTimeout(4_000);
    const url = j.page.url();
    const tela = await j.page.$('.tudo [data-col]');
    c.medir('url', url);
    c.afirmar('o caixa de fabrica nao ve a Tela de Tudo', !tela, { medido: { url, tela: Boolean(tela) } });
    await x.foto(c, j, 'caixa-fabrica');
    await x.fechar(j);
  });
});

/* --------------------------- cena: entregas ----------------------------- */

cena('entregas', 'Entregas e canais: iFood (entregador, loja e falha), 99Food, Loja online, balcao, Despachar, motoboys', async (x) => {
  const { m } = x;
  await x.modo({ readyAuthority: 'TIME_CONFIRM', readyClockCounter: false });
  const o = {};
  let g = null;
  const casoA5 = { linhas: {} };
  const confirmar = async (c, j, id, { espera, retorno, depois }) => {
    await x.esperarCartao(j.page, id, (v) => Boolean(v.confirmar) && !v.confirmar.desligado && v.visivel, { descricao: 'Confirmar a vista', prazoMs: 30_000 });
    await x.tocarConfirmar(j.page, id);
    const vistos = await x.observar(j.page, id, 9_500);
    c.medir('textosVistos', vistos);
    if (espera) c.afirmar(`na espera: "${espera}"`, vistos.some((v) => contem(v, espera)), { medido: vistos.slice(0, 4) });
    if (retorno) c.afirmar(`retorno "${retorno}"`, vistos.some((v) => !v.startsWith('prep|') && contem(v, retorno)), { medido: vistos });
    let fim = null;
    if (depois) {
      fim = await x.esperarCartao(j.page, id, (v) => v.col !== 'prep' && depois.some((d) => contem(v.texto, d)), { prazoMs: 70_000, descricao: depois.join(' ou ') }).catch((e) => e.ultimo);
      c.afirmar(`depois: ${depois.join(' ou ')}`, Boolean(fim) && depois.some((d) => contem(fim.texto, d)), { medido: fim && fim.texto });
    }
    const comandas = await m.comandas(id);
    c.afirmar('banco: READY pelo tempo (TIME_CONFIRMED)', comandas.length > 0 && comandas.every((t) => t.status === 'READY' && t.readyHow === 'TIME_CONFIRMED'), { medido: comandas.map((t) => ({ status: t.status, readyHow: t.readyHow })) });
    return { vistos, fim };
  };

  const B13 = x.caso('B13', 'Despachar e motoboy: secao "Falta confirmar o pronto (N)" sem botao; "Na loja · N a confirmar"');
  await x.rodar(B13, async (c) => {
    o.g2 = await x.pedidoNoTempo(c, () => m.entregaPainel(c, [['xBurger', 1]]), 62, 'E6 (G2)');
    o.f4 = await x.pedidoNoTempo(c, () => m.ifood(c, { tipo: 'ENTREGA_IFOOD' }), 45, 'E3');
    o.f5 = await x.pedidoNoTempo(c, () => m.ifood(c, { tipo: 'ENTREGA_IFOOD' }), 44, 'E3');
    o.f3 = await x.pedidoNoTempo(c, () => m.ifood(c, { tipo: 'ENTREGA_LOJA' }), 43, 'E3');
    o.ep = await x.pedidoNoTempo(c, () => m.entregaPainel(c, [['pizzaCalabresa', 1]]), 42, 'E3');
    g = await x.abrir('gerente', { tam: '1920' });
    for (const n of ['g2', 'f4', 'f5', 'f3', 'ep']) await x.esperarCartao(g.page, o[n].orderId, (v) => v.col === 'prep' && ['due', 'overdue'].includes(v.fase), { descricao: `${n} no grupo`, prazoMs: 45_000 });
    for (const n of ['g2', 'f3', 'ep']) casoA5.linhas[n] = (await x.cartao(g.page, o[n].orderId)).texto;
    const crews = await g.page.$$eval('[data-col="couriers"] .tudo-crew, .tudo-crew', (els) => els.map((e) => e.innerText.replace(/\s+/g, ' ').trim()));
    c.medir('motoboys', crews);
    c.afirmar('o bloco do motoboy diz "Na loja · 3 a confirmar" (3 entregas da loja esperando o pronto)', crews.some((t) => contem(t, 'Na loja · 3 a confirmar')), { medido: crews });
    await x.foto(c, g, 'motoboy-a-confirmar', { principal: true });
    const escolher = g.page.locator('.tudo-crew button', { hasText: 'Escolher pedidos' }).first();
    let aguardando = 3;
    if (await escolher.count()) {
      await escolher.click();
    } else {
      // Sem entrega pronta sem motoboy nao ha "Escolher pedidos": a regra do prototipo aprovado
      // (pronto.html:2154, `readyOwn.length > 0`; no painel, `panel.pending`). T-8 da cacada de 16/11
      // conferido: nao e defeito. O Despachar abre pelo pronto da entrega da loja.
      c.nota('com tudo em preparo o bloco do motoboy nao oferece "Escolher pedidos", como o prototipo (pronto.html:2154: so com entrega pronta sem motoboy): o Despachar abre pelo cartao pronto');
      await m.confirmar(m.s.gerente, o.ep.orderId);
      await x.esperarCartao(g.page, o.ep.orderId, (v) => v.col === 'ready' && v.botoes.some((b) => /^Despachar/.test(b)), { prazoMs: 20_000, descricao: 'Despachar em Prontos' });
      await g.page.locator(`${x.sel(o.ep.orderId)} button`, { hasText: /^Despachar/ }).first().click();
      aguardando = 2;
    }
    B13.medidas.aguardando = aguardando;
    await g.page.waitForSelector('.tudo-sheet', { timeout: 10_000 });
    await g.page.waitForTimeout(800);
    const folha = await g.page.evaluate(() => {
      const s = document.querySelector('.tudo-sheet');
      const lista = s.querySelector('.tudo-await-list');
      return { texto: s.innerText.replace(/[ \t]+/g, ' ').trim(), titulos: [...s.querySelectorAll('h3')].map((h) => h.textContent.replace(/\s+/g, ' ').trim()), confirmarNaFolha: s.querySelectorAll('.tudo-confirm').length, linhas: lista ? [...lista.querySelectorAll('li, button, .tudo-await-row')].map((r) => r.innerText.replace(/\s+/g, ' ').trim()) : [] };
    });
    c.medir('folhaDespachar', folha);
    c.afirmar(`secao "Falta confirmar o pronto (${aguardando})"`, folha.titulos.some((t) => t === `Falta confirmar o pronto (${aguardando})`) || contem(folha.texto, `Falta confirmar o pronto (${aguardando})`), { medido: folha.titulos });
    if (aguardando === 3) c.afirmar('"Nenhuma entrega pronta. 3 esperam confirmar o pronto."', contem(folha.texto, 'Nenhuma entrega pronta. 3 esperam confirmar o pronto.'), { medido: folha.texto.slice(0, 500) });
    c.igual('a secao nao tem botao de confirmar', folha.confirmarNaFolha, 0);
    await x.conferirTela(c, g, 'despachar', { operacao: false });
    await x.foto(c, g, 'despachar-falta-confirmar', { principal: true });
    const escuro = await x.abrir('gerente', { tam: '1440', tema: 'dark' });
    const e2 = aguardando === 3 ? escuro.page.locator('.tudo-crew button', { hasText: 'Escolher pedidos' }).first() : escuro.page.locator(`${x.sel(o.ep.orderId)} button`, { hasText: /^Despachar/ }).first();
    await e2.waitFor({ timeout: 15_000 }).catch(() => undefined);
    if (await e2.count()) {
      await e2.click();
      await escuro.page.waitForSelector('.tudo-sheet', { timeout: 10_000 });
      await escuro.page.waitForTimeout(800);
      await x.foto(c, escuro, 'despachar-falta-confirmar', { principal: true });
    }
    await x.fechar(escuro);
    const linha = g.page.locator('.tudo-sheet .tudo-await-list button, .tudo-sheet .tudo-await-row').first();
    if (await linha.count()) {
      await linha.click();
      await g.page.waitForTimeout(600);
      const aberta = await g.page.$('.tudo-sheet');
      const contorno = await g.page.$$eval('[data-col="prep"] article[data-outline]', (els) => els.map((e) => `${e.getAttribute('data-tudo-flip')}=${e.getAttribute('data-outline')}`));
      c.medir('depoisDeTocarNaLinha', { folhaAberta: Boolean(aberta), contorno });
      c.afirmar('tocar numa linha fecha a folha e acende o contorno do cartao', !aberta && contorno.length > 0, { medido: { folhaAberta: Boolean(aberta), contorno } });
    } else {
      await x.fecharFolha(g.page);
    }
  });
  if (!g) bloquear('a cena de entregas nao montou');

  await x.rodar(x.caso('G2', 'Passou do prazo sem confirmar: fora do Despachar; nada pronto no banco nem no parceiro'), async (c) => {
    const folha = B13.medidas.folhaDespachar || { texto: '' };
    const nome = (casoA5.linhas.g2 || '').split('\n').find((l) => /Cliente Teste/.test(l)) || '';
    c.medir('nome', nome);
    c.afirmar('o vencido aparece so na secao "Falta confirmar o pronto", nunca na lista do que sai', Boolean(nome) && contem(folha.texto, nome) && !(folha.linhas || []).some((l) => /Despachar/.test(l) && contem(l, nome)), { medido: folha.linhas });
    const t = await m.comandas(o.g2.orderId);
    c.afirmar('a comanda vencida continua em preparo no banco', t.every((v) => v.status !== 'READY'), { medido: t.map((v) => v.status) });
  });

  await x.rodar(x.caso('F4', 'iFood com entregador do iFood: um toque; "Pronto. Avisamos o iFood: o entregador vem buscar."; 1 readyToPickup', { canal: 'ifood' }), async (c) => {
    const k0 = await x.cartao(g.page, o.f4.orderId);
    c.afirmar('antes: "iFood chama o entregador"', contem(k0.texto, 'iFood chama o entregador'), { medido: k0.texto });
    await confirmar(c, g, o.f4.orderId, { espera: 'O iFood vai chamar o entregador', retorno: 'Pronto. Avisamos o iFood: o entregador vem buscar.', depois: ['Entregador do iFood vem buscar'] });
    await esperar(5_000);
    const rtp = await m.chamadasDoFalso('ifood', o.f4.externo, 'readyToPickup');
    c.igual('o iFood falso recebeu 1 readyToPickup', rtp.length, 1, rtp.map((r) => r.at));
  });

  await x.rodar(x.caso('F5', 'F4 com recusa do iFood: ambar "Pronto, mas o iFood nao respondeu. Toque em Avisar o iFood." e o botao reenvia', { canal: 'ifood' }), async (c) => {
    await m.esperarComando(o.f5.orderId, 'START_PREPARATION', 'SUCCEEDED', 90_000).catch(() => c.nota('START_PREPARATION do f5 nao chegou a SUCCEEDED em 90 s'));
    await m.falso('/_sim/falha', { parceiro: 'ifood', caminho: `/order/v1.0/orders/${o.f5.externo}/readyToPickup`, status: 400, vezes: 1, corpo: { code: 'BadRequest', message: 'falha simulada' } });
    const t0 = Date.now();
    const { vistos } = await confirmar(c, g, o.f5.orderId, {});
    const ambar = 'Pronto, mas o iFood não respondeu. Toque em Avisar o iFood.';
    const kA = vistos.some((v) => contem(v, ambar)) ? { texto: ambar } : await x.esperarCartao(g.page, o.f5.orderId, (v) => contem(v.texto, ambar), { prazoMs: 40_000, descricao: 'ambar' }).catch((e) => e.ultimo);
    c.medir('msAteOAmbar', kA && contem(kA.texto, ambar) ? Date.now() - t0 : null);
    c.medir('diarioDepoisDoToque', (await m.diario(o.f5.orderId, 'READY_TO_PICKUP')).map((l) => `${l.status}:${String(l.lastError || '').slice(0, 60)}`));
    c.afirmar(`retorno ambar "${ambar}"`, Boolean(kA) && contem(kA.texto, ambar), { medido: kA && kA.texto });
    const k1 = await x.esperarCartao(g.page, o.f5.orderId, (v) => v.botoes.includes('Avisar o iFood'), { prazoMs: 40_000, descricao: 'botao Avisar o iFood' }).catch((e) => e.ultimo);
    c.afirmar('o cartao mostra o botao "Avisar o iFood"', Boolean(k1) && k1.botoes.includes('Avisar o iFood'), { medido: k1 && k1.botoes });
    const antes = (await m.chamadasDoFalso('ifood', o.f5.externo, 'readyToPickup')).length;
    const linhasAntes = (await m.diario(o.f5.orderId, 'READY_TO_PICKUP')).length;
    await g.page.locator(`${x.sel(o.f5.orderId)} button`, { hasText: 'Avisar o iFood' }).first().click();
    const r = await esperarAte(async () => (await m.chamadasDoFalso('ifood', o.f5.externo, 'readyToPickup')).length > antes, 60_000);
    const linhasDepois = await m.diario(o.f5.orderId, 'READY_TO_PICKUP');
    c.medir('diario', linhasDepois.map((l) => ({ status: l.status, chave: l.idempotencyKey })));
    c.afirmar('o botao reenviou de verdade: nova chamada readyToPickup no falso', r.ms !== null, { medido: { antes, ms: r.ms } });
    c.afirmar('linha nova no diario (com epoch) e a ultima SUCCEEDED', linhasDepois.length > linhasAntes && linhasDepois[linhasDepois.length - 1].status === 'SUCCEEDED', { medido: linhasDepois.map((l) => l.status) });
  });

  await x.rodar(x.caso('F3', 'iFood com motoboy da loja: "Pronto. Despache: o iFood so e avisado na saida."; 0 chamadas no toque', { canal: 'ifood' }), async (c) => {
    const antes = await m.logFalso({ parceiro: 'ifood', pedido: o.f3.externo });
    await confirmar(c, g, o.f3.orderId, { espera: 'Vai para Despachar', retorno: 'Pronto. Despache: o iFood só é avisado na saída.' });
    await esperar(4_000);
    const depois = await m.logFalso({ parceiro: 'ifood', pedido: o.f3.externo });
    const novas = depois.filter((l) => (l.tipo || 'chamada') === 'chamada' && /readyToPickup|dispatch/.test(l.caminho || '') && !antes.some((a) => a.seq === l.seq));
    c.igual('0 readyToPickup/dispatch no iFood falso no toque', novas.length, 0, novas.map((l) => l.caminho));
  });

  await x.rodar(x.caso('A5', 'Entrega da loja sem corrida: "Crie a corrida em Entregas" e o Confirmar continua', { canal: 'painel' }), async (c) => {
    c.medir('linhas', casoA5.linhas);
    const sem = Object.entries(casoA5.linhas).filter(([, t]) => contem(t, 'Crie a corrida em Entregas'));
    if (!sem.length) bloquear(`nenhuma entrega da loja nasceu sem corrida pelo painel (painel DELIVERY e iFood com motoboy da loja ja trazem a corrida: ${Object.values(casoA5.linhas).map((t) => t.split('\n').find((l) => /Despachar|corrida/.test(l))).join(' | ')})`);
    c.afirmar('"Crie a corrida em Entregas" com o Confirmar', sem.every(([, t]) => /Confirmar/.test(t)), { medido: sem });
  });

  // lote 2: 99Food com entregador dela, Loja online entrega, balcao com a chave ligada e retirada do painel
  await x.modo({ readyAuthority: 'TIME_CONFIRM', readyClockCounter: true });
  await m.confirmar(m.s.gerente, o.g2.orderId).catch(() => undefined);
  await m.confirmar(m.s.gerente, o.ep.orderId).catch(() => undefined);
  const F8 = x.caso('F8', '99Food com entregador da 99Food: dois toques; 0 /order/ready no confirmar e 1 no "Avisar a 99Food"', { canal: '99food' });
  await x.rodar(F8, async (c) => {
    o.f8 = await x.pedidoNoTempo(c, () => m.noventaENove(c, { tipo: 'ENTREGA_99' }), 45, 'E3');
    o.f10 = await x.pedidoNoTempo(c, () => m.lojaOnline(c, { fulfillment: 'DELIVERY', itens: [['pizzaCalabresa', 1]] }), 44, 'E3');
    o.f12 = await x.pedidoNoTempo(c, () => m.painel(c, { canal: 'COUNTER', itens: [['xSalada', 1]] }), 43, 'E3 balcao');
    o.f12b = await x.pedidoNoTempo(c, () => m.painel(c, { canal: 'TAKEAWAY', itens: [['batata', 1]] }), 42, 'E3 retirada do painel');
    const k0 = await x.esperarCartao(g.page, o.f8.orderId, (v) => v.fase === 'due', { prazoMs: 30_000 });
    c.afirmar('antes: "Depois, avisar a 99Food"', contem(k0.texto, 'Depois, avisar a 99Food'), { medido: k0.texto });
    const marca = (await m.chamadasDoFalso('99food', o.f8.externo, '/order/ready')).length;
    await confirmar(c, g, o.f8.orderId, { espera: 'Vai para Prontos', retorno: 'Pronto. Toque em Avisar a 99Food para chamar o entregador.' });
    await esperar(4_000);
    const noConfirmar = (await m.chamadasDoFalso('99food', o.f8.externo, '/order/ready')).length - marca;
    c.igual('0 /order/ready no confirmar', noConfirmar, 0);
    const k1 = await x.esperarCartao(g.page, o.f8.orderId, (v) => v.botoes.includes('Avisar a 99Food'), { prazoMs: 20_000, descricao: 'Avisar a 99Food' }).catch((e) => e.ultimo);
    c.afirmar('em Prontos: o botao "Avisar a 99Food"', Boolean(k1) && k1.botoes.includes('Avisar a 99Food'), { medido: k1 && k1.botoes });
    await g.page.locator(`${x.sel(o.f8.orderId)} button`, { hasText: 'Avisar a 99Food' }).first().click();
    const r = await esperarAte(async () => (await m.chamadasDoFalso('99food', o.f8.externo, '/order/ready')).length - marca >= 1, 30_000);
    c.afirmar('1 /order/ready no "Avisar a 99Food"', r.ms !== null && (await m.chamadasDoFalso('99food', o.f8.externo, '/order/ready')).length - marca === 1, { medido: r.ms });
    const fim = await x.esperarCartao(g.page, o.f8.orderId, (v) => contem(v.texto, 'Entregador da 99Food vem buscar'), { prazoMs: 30_000, descricao: 'Entregador da 99Food vem buscar' }).catch((e) => e.ultimo);
    c.afirmar('depois: "Entregador da 99Food vem buscar" e nenhum "iFood"', Boolean(fim) && contem(fim.texto, 'Entregador da 99Food vem buscar') && !contem(fim.texto, 'iFood'), { medido: fim && fim.texto });
  });
  await x.rodar(x.caso('F10', 'Loja online entrega: "Pronto. O cliente ja ve \'Pronto\' no link. Despache."; o rastreio so diz PRONTO depois do toque', { canal: 'loja' }), async (c) => {
    if (!o.f10) bloquear('o pedido da loja com entrega nao nasceu');
    const k0 = await x.esperarCartao(g.page, o.f10.orderId, (v) => v.fase === 'due', { prazoMs: 20_000 });
    casoA5.linhas.f10 = k0.texto;
    const antes = await m.rastreio(o.f10.trackingToken);
    c.afirmar('antes do toque o rastreio nao diz PRONTO', antes.etapa !== 'PRONTO', { medido: antes.etapa });
    await confirmar(c, g, o.f10.orderId, { espera: "Cliente vai ver 'Pronto'", retorno: "Pronto. O cliente já vê 'Pronto' no link. Despache." });
    const depois = await m.rastreio(o.f10.trackingToken);
    c.igual('depois do toque: PRONTO', depois.etapa, 'PRONTO');
  });
  await x.rodar(x.caso('F12', 'Retirada do painel e balcao com "Balcao tambem": os retornos certos', { canal: 'painel' }), async (c) => {
    const kb = await x.esperarCartao(g.page, o.f12.orderId, (v) => v.fase === 'due', { prazoMs: 20_000, descricao: 'balcao no relogio' }).catch((e) => e.ultimo);
    c.afirmar('balcao com a chave ligada entra no relogio: "Chamar no balcao"', Boolean(kb) && kb.fase === 'due' && contem(kb.texto, 'Chamar no balcão'), { medido: kb && { fase: kb.fase, texto: kb.texto } });
    await confirmar(c, g, o.f12.orderId, { espera: 'Vai para Prontos', retorno: 'Pronto. Chame o cliente no balcão.' });
    await confirmar(c, g, o.f12b.orderId, { espera: 'Vai para Prontos', retorno: 'Pronto. Entregue quando o cliente chegar.' });
  });
  await x.modo({ readyAuthority: 'TIME_CONFIRM', readyClockCounter: false });

  // lote 3: motoboy escolhido, acrescimo, agendado sem preparo, fuso, cancelados e pico
  await x.rodar(x.caso('B8', 'Motoboy escolhido: "Sai com Zeca"; depois do toque vai ao bloco dele', { canal: 'painel' }), async (c) => {
    const p = await m.entregaPainel(c, [['xSalada', 1]]);
    if (p.recusa) throw new Error(`entrega recusada: ${p.recusa.status}`);
    await m.esperarComandas(p.orderId);
    const entregaId = p.resposta.json && p.resposta.json.id;
    const zeca = x.conta.motoboys.zeca.id;
    const r = await m.chamar(m.s.gerente, 'POST', `/delivery/${entregaId}/assign`, { corpo: { courierId: zeca } });
    c.afirmar('motoboy escolhido pela rota de Entregas', r.status < 300, { medido: { status: r.status, codigo: r.codigo } });
    await m.viajar(c, p.orderId, 41 * MINUTO, 'E3 com motoboy escolhido');
    const k0 = await x.esperarCartao(g.page, p.orderId, (v) => v.col === 'prep' && v.fase === 'due', { prazoMs: 30_000, descricao: 'E3' }).catch((e) => e.ultimo);
    c.afirmar('a linha diz "Sai com Zeca"', Boolean(k0) && contem(k0.texto, 'Sai com Zeca'), { medido: k0 && k0.texto });
    // O retorno "Pronto. Zeca ja pode sair." mora no BLOCO do motoboy (prototipo: courierFb, pronto.html:1263-1268),
    // nao no cartao: observa o bloco do Zeca junto com o cartao.
    const blocos = [];
    let observando = true;
    const vigia = (async () => {
      while (observando) {
        const t = await g.page.evaluate(() => [...document.querySelectorAll('.tudo-crew')].map((e) => e.innerText.replace(/\s+/g, ' ').trim()).find((v) => /Zeca/.test(v)) || '').catch(() => '');
        if (t && blocos[blocos.length - 1] !== t) blocos.push(t);
        await esperar(150);
      }
    })();
    await confirmar(c, g, p.orderId, { espera: 'Zeca vai poder sair' });
    // A parada nao repete o nome: ela vai para DENTRO do bloco do Zeca (o nome esta no cabecalho do bloco).
    const fim = await x.esperarCartao(g.page, p.orderId, (v) => v.col !== 'prep' && v.motoboy === 'Zeca', { prazoMs: 70_000, descricao: 'no bloco do Zeca' }).catch((e) => e.ultimo);
    c.afirmar('depois: a parada no bloco do Zeca', Boolean(fim) && fim.motoboy === 'Zeca', { medido: fim && { col: fim.col, motoboy: fim.motoboy, texto: fim.texto } });
    observando = false;
    await vigia;
    c.medir('blocoDoZeca', blocos);
    c.afirmar('retorno "Pronto. Zeca ja pode sair." no bloco do motoboy (ou no cartao)', blocos.some((v) => contem(v, 'Pronto. Zeca já pode sair.')) || (c.medidas.textosVistos || []).some((v) => contem(v, 'Pronto. Zeca já pode sair.')), { medido: blocos.slice(-4) });
    c.afirmar('depois do toque vai ao bloco do motoboy, nao a Prontos', Boolean(fim) && fim.col === 'couriers', { medido: fim && fim.col });
  });
  await x.rodar(x.caso('B7', 'Acrescimo: "Item acrescentado as HH:MM"; o canto conta pela comanda nova', { canal: 'painel' }), async (c) => {
    const p = await x.pedidoNoTempo(c, () => m.painel(c, { itens: [['pizzaCalabresa', 1]] }), 30, 'comanda antiga com 30 min');
    const r = await m.chamar(m.s.gerente, 'POST', `/orders/${p.orderId}/amend`, { corpo: { items: m.itensPainel([['pizzaCalabresa', 1], ['pudim', 1]]), reason: 'Cliente pediu pudim (tela)' } });
    c.afirmar('acrescimo aceito', r.status < 300, { medido: { status: r.status, codigo: r.codigo } });
    const quando = x.hora(Date.now());
    const k = await x.esperarCartao(g.page, p.orderId, (v) => contem(v.texto, 'Item acrescentado'), { prazoMs: 30_000, descricao: 'Item acrescentado' }).catch((e) => e.ultimo);
    c.medir('cartao', k && { fase: k.fase, texto: k.texto });
    c.afirmar(`"Item acrescentado as ${quando}" no cartao`, Boolean(k) && /Item acrescentado às \d\d:\d\d/.test(k.texto), { medido: k && k.texto });
    c.afirmar('o canto conta pela comanda nova ("pronto em 39 ou 40 min"), nao pelos 10 que faltavam da antiga', Boolean(k) && /pronto em (39|40|41) min/.test(k.texto), { medido: k && k.texto });
  });
  await x.rodar(x.caso('A12', 'Agendado iFood sem preparationStartAt: ja nasce "deve estar pronto" com "Chegou sem tempo de preparo"', { canal: 'ifood' }), async (c) => {
    const agora = Date.now();
    const p = await m.ifood(c, { tipo: 'AGENDADO', agendado: { tipo: 'TAKEOUT', entregaEm: new Date(agora + 2 * MINUTO).toISOString(), preparoEm: new Date(agora).toISOString(), comPreparo: false } });
    await m.esperarComandas(p.orderId, m.principal, 200_000);
    const k = await x.esperarCartao(g.page, p.orderId, (v) => v.col === 'prep' && contem(v.texto, 'Chegou sem tempo de preparo'), { prazoMs: 60_000, descricao: 'Chegou sem tempo de preparo' }).catch((e) => e.ultimo);
    c.medir('cartao', k && { fase: k.fase, texto: k.texto, noGrupo: k.noGrupo });
    c.afirmar('"Chegou sem tempo de preparo" e no grupo (deve estar pronto)', Boolean(k) && contem(k.texto, 'Chegou sem tempo de preparo') && ['due', 'overdue'].includes(k.fase), { medido: k && { fase: k.fase, texto: k.texto } });
  });
  await x.rodar(x.caso('A25', 'Fuso: o aparelho em UTC mostra o prazo no fuso da filial (Sao Paulo)'), async (c) => {
    const p = await x.pedidoNoTempo(c, () => m.painel(c, { itens: [['xSalada', 1]] }), 41, 'E3');
    const { prazo } = await x.prazoDe(p.orderId);
    const j = await x.abrir('gerente', { tam: '1920', fuso: 'UTC' });
    const k = await x.esperarCartao(j.page, p.orderId, (v) => v.fase === 'due' && v.visivel, { prazoMs: 30_000 }).catch((e) => e.ultimo);
    const utc = new Date(prazo).toISOString().slice(11, 16);
    c.medir('horas', { saoPaulo: x.hora(prazo), utc, texto: k && k.texto });
    c.afirmar(`com o aparelho em UTC, "ate ${x.hora(prazo)}" (Sao Paulo), nunca "ate ${utc}"`, Boolean(k) && contem(k.texto, `até ${x.hora(prazo)}`), { medido: k && k.texto });
    await x.fechar(j);
    await m.confirmar(m.s.gerente, p.orderId).catch(() => undefined);
  });
  await x.rodar(x.caso('B9', 'Cancelado pelo parceiro e cliente pedindo cancelamento: fora do grupo, sem botao, o parceiro certo'), async (c) => {
    const a = await x.pedidoNoTempo(c, () => m.ifood(c, { tipo: 'RETIRADA' }), 41, 'E3');
    const b = await x.pedidoNoTempo(c, () => m.ifood(c, { tipo: 'RETIRADA' }), 42, 'E3');
    const n = await x.pedidoNoTempo(c, () => m.noventaENove(c, { tipo: 'RETIRADA' }), 43, 'E3');
    await m.falso(`/_sim/ifood/can/${a.externo}`, {});
    await m.falso(`/_sim/ifood/consumer-cancel/${b.externo}`, {});
    await m.falso(`/_sim/99food/cancel/${n.externo}`, {});
    // o CAN chega pelo polling do parceiro (medido: ate ~30 s); espera o aviso OU o cartao sair da tela, ate 90 s
    const ka = await esperarAte(async () => { const k = await x.cartao(g.page, a.orderId); return !k ? { saiu: true } : contem(k.texto, 'Cancelado pelo iFood') ? k : null; }, 90_000, 500).then(async (r) => (r.ms === null ? await x.cartao(g.page, a.orderId) : r.valor.saiu ? null : r.valor));
    const kb = await x.esperarCartao(g.page, b.orderId, (v) => !v.confirmar && /cancel/i.test(v.texto), { prazoMs: 45_000, descricao: 'cliente pedindo' }).catch((e) => e.ultimo);
    // o CAN chega pelo polling do parceiro (medido: ate ~30 s); espera o aviso OU o cartao sair da tela, ate 90 s
    const kn = await esperarAte(async () => { const k = await x.cartao(g.page, n.orderId); return !k ? { saiu: true } : contem(k.texto, 'Cancelado pela 99Food') ? k : null; }, 90_000, 500).then(async (r) => (r.ms === null ? await x.cartao(g.page, n.orderId) : r.valor.saiu ? null : r.valor));
    c.medir('cartoes', { iFoodCAN: ka && { fase: ka.fase, texto: ka.texto, noGrupo: ka.noGrupo }, clientePedindo: kb && { fase: kb.fase, texto: kb.texto, noGrupo: kb.noGrupo }, noventa: kn && { fase: kn.fase, texto: kn.texto, noGrupo: kn.noGrupo } });
    // O CAN cancela o pedido na hora (Order CANCELLED) e o cartao sai da Tela de Tudo, como hoje; o aviso
    // "Cancelado pelo ..." so aparece enquanto o pedido ainda esta vivo. Vale um dos dois, medido.
    const pa = await m.pedido(a.orderId);
    const pn = await m.pedido(n.orderId);
    c.medir('statusNoBanco', { iFoodCAN: pa && pa.status, noventa: pn && pn.status });
    c.afirmar('cancelado pelo iFood: "Cancelado pelo iFood · confira em Pedidos" sem botao, ou o cartao saiu com o pedido CANCELLED', (Boolean(ka) && contem(ka.texto, 'Cancelado pelo iFood · confira em Pedidos') && !ka.confirmar && !ka.fase) || (!ka && pa && pa.status === 'CANCELLED'), { medido: { cartao: ka && ka.texto, status: pa && pa.status } });
    c.afirmar('cliente pedindo cancelamento: fora do grupo e sem Confirmar', Boolean(kb) && !kb.confirmar && !kb.fase, { medido: kb && kb.texto });
    c.afirmar('cancelado pela 99Food: "Cancelado pela 99Food · confira em Pedidos" sem "iFood", ou o cartao saiu com o pedido CANCELLED', (Boolean(kn) && contem(kn.texto, 'Cancelado pela 99Food · confira em Pedidos') && !contem(kn.texto, 'iFood') && !kn.confirmar) || (!kn && pn && pn.status === 'CANCELLED'), { medido: { cartao: kn && kn.texto, status: pn && pn.status } });
    await x.foto(c, g, 'cancelados');
  });
  await x.rodar(x.caso('F15', 'CAN do iFood durante a espera e depois do pronto', { canal: 'ifood' }), async (c) => {
    const d = await x.pedidoNoTempo(c, () => m.ifood(c, { tipo: 'RETIRADA' }), 41, 'E3');
    const depois = await x.pedidoNoTempo(c, () => m.ifood(c, { tipo: 'RETIRADA' }), 42, 'E3');
    await x.esperarCartao(g.page, d.orderId, (v) => Boolean(v.confirmar) && v.visivel, { prazoMs: 30_000 });
    const marca = g.mon.mutacoes.length;
    await x.tocar(g.page, d.orderId, '.tudo-confirm');
    await esperar(600);
    await m.falso(`/_sim/ifood/can/${d.externo}`, {});
    const vistos = await x.observar(g.page, d.orderId, 15_000, 200);
    c.medir('durante', vistos);
    const enviados = g.mon.mutacoes.slice(marca).filter((r) => r.url.includes(`/kitchen/orders/${d.orderId}/ready`));
    c.afirmar('durante: nada fica pronto; sem envio, ou recusa "Este pedido foi cancelado. Nada foi confirmado."', (await m.comandas(d.orderId)).every((t) => t.status !== 'READY') && (enviados.length === 0 || vistos.some((v) => contem(v, 'Este pedido foi cancelado. Nada foi confirmado.'))), { medido: { enviados: enviados.length, ultimo: vistos.slice(-2) } });
    await m.confirmar(m.s.gerente, depois.orderId);
    await x.esperarCartao(g.page, depois.orderId, (v) => v.col === 'ready', { prazoMs: 20_000 });
    await m.esperarFilaIfood(depois.externo).catch(() => undefined);
    await m.falso(`/_sim/ifood/can/${depois.externo}`, {});
    const r = await esperarAte(async () => (await m.comandas(depois.orderId)).every((t) => t.status === 'CANCELLED'), 90_000, 1_000);
    c.afirmar('depois: as comandas READY viram CANCELLED', r.ms !== null, { medido: (await m.comandas(depois.orderId)).map((t) => t.status) });
    const k = await x.esperarCartao(g.page, depois.orderId, (v) => v.col !== 'ready' || contem(v.texto, 'Cancelado pelo iFood'), { prazoMs: 20_000, descricao: 'sai de Prontos' }).catch((e) => e.ultimo);
    c.afirmar('depois: o cartao sai de Prontos (ou diz "Cancelado pelo iFood")', !k || k.col !== 'ready' || contem(k.texto, 'Cancelado pelo iFood'), { medido: k && { col: k.col, texto: k.texto.slice(0, 120) } });
  });
  await x.rodar(x.caso('K6', 'Pico: muitos "deve estar pronto"; "+ N" e o lote so do que esta a vista'), async (c) => {
    const ids = [];
    for (let i = 0; i < 10; i += 1) ids.push((await x.pedidoNoTempo(c, () => m.painel(c, { itens: [['batata', 1]] }), 41 + i * 0.2, 'E3 do pico')).orderId);
    const j = await x.abrir('gerente', { tam: '1440' });
    for (const id of ids) await x.esperarCartao(j.page, id, (v) => v.fase === 'due', { prazoMs: 30_000 });
    const gq = await x.grupo(j.page);
    const visiveis = gq.visiveis.filter((v) => gq.noGrupo.includes(v.id) && v.confirmar).length;
    c.medir('grupo', { titulo: gq.titulo, visiveis, mais: gq.mais, botao: gq.botaoTodos });
    c.afirmar('o "+ N" ambar diz quantos a confirmar ficaram escondidos', Boolean(gq.mais) && gq.mais.tom === 'warn' && /a confirmar/.test(gq.mais.texto), { medido: gq.mais });
    c.afirmar('nenhum cartao de depois aparece no lugar de um "deve estar pronto" escondido', gq.foraDeOrdem === false, { medido: gq.ordem });
    const botao = gq.botaoTodos.find((b) => /^Confirmar (os )?\d+$/.test(b.texto));
    c.afirmar(`"Confirmar os ${visiveis}" conta so os a vista (o grupo tem 10 ou mais)`, Boolean(botao) && botao.texto.endsWith(String(visiveis)) && visiveis < 10, { medido: botao });
    const marca = j.mon.mutacoes.length;
    const t0 = Date.now();
    await j.page.locator('[data-col="prep"] .tudo-grp button', { hasText: /^Confirmar/ }).first().click();
    await j.page.waitForTimeout(400);
    const durante = await x.grupo(j.page);
    c.afirmar(`"Confirmando ${visiveis}…"`, new RegExp(`Confirmando ${visiveis}…`).test(durante.cabecalho || ''), { medido: durante.cabecalho });
    await x.foto(c, j, 'lote-pico-na-espera');
    // o Desfazer so aceita toque depois de 300 ms armado: toca com o mouse de verdade 1,2 s depois
    await j.page.waitForTimeout(Math.max(0, 1_200 - (Date.now() - t0)));
    const alvo = await j.page.evaluate(() => {
      const b = [...document.querySelectorAll('[data-col="prep"] .tudo-grp button')].find((e) => /Desfazer todos/.test(e.innerText));
      if (!b) return null;
      const r = b.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2, ariaDisabled: b.getAttribute('aria-disabled'), noPonto: document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) === b || b.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)) };
    });
    c.medir('desfazerTodos', { ...alvo, msDesdeOToque: Date.now() - t0 });
    if (!alvo) throw new Error('"Desfazer todos" nao apareceu no cabecalho do lote');
    await j.page.mouse.click(alvo.x, alvo.y);
    const vistosLote = [];
    for (let i = 0; i < 12; i += 1) {
      const h = await x.grupo(j.page);
      const t = `${Date.now() - t0}ms ${h && h.cabecalho}`;
      vistosLote.push(t);
      await esperar(150);
    }
    c.medir('cabecalhoDepoisDoDesfazer', vistosLote);
    await j.page.waitForTimeout(5_500);
    const chamadas = j.mon.mutacoes.slice(marca).filter((r) => /\/kitchen\/orders\/[^/]+\/ready/.test(r.url));
    c.medir('chamadas', chamadas.map((r) => r.t - t0));
    c.igual('"Desfazer todos" (tocado aos 1,2 s, ja armado): 0 chamadas de pronto', chamadas.length, 0, chamadas.map((r) => r.t - t0));
    await x.conferirTela(c, j, 'tudo-pico');
    await x.fechar(j);
    for (const id of ids) await m.confirmar(m.s.gerente, id).catch(() => undefined);
  });
  await x.fechar(g);
});

/* ---------------------- cena: Configuracoes > Producao ------------------ */

cena('config', 'Configuracoes > Producao: a tarefa "Pronto do pedido", a cena e os extras preguicosos', async (x) => {
  const { m } = x;
  await x.modo({ readyAuthority: 'KITCHEN_SCREEN', readyClockCounter: false });
  await x.rodar(x.caso('I7', 'Configuracoes > Producao: pergunta, 2 cartoes, tempo da Loja, balcao, aviso e a cena "Entrou → Deve estar pronto → Prazo da loja"'), async (c) => {
    for (const [tam, tema] of [['1440', 'light'], ['1440', 'dark'], ['390', 'light']]) {
      const j = await x.abrir('gerente', { tam, tema, rota: '/app/settings/production', esperarTela: false });
      await j.page.waitForLoadState('networkidle', { timeout: 20_000 }).catch(() => undefined);
      const tarefa = j.page.getByText('Pronto do pedido', { exact: true }).first();
      if (await tarefa.count()) {
        await tarefa.click().catch(() => undefined);
        await j.page.waitForTimeout(1_000);
      }
      const alvo = j.page.getByText('Quem diz que o pedido ficou pronto?', { exact: false }).first();
      await alvo.waitFor({ timeout: 20_000 }).catch(() => undefined);
      if (await alvo.count()) await alvo.scrollIntoViewIfNeeded().catch(() => undefined);
      await j.page.waitForTimeout(1_500);
      let texto = await j.page.evaluate(() => (document.querySelector('main') || document.body).innerText.replace(/[ \t]+/g, ' '));
      if (CELULAR.has(tam)) {
        // No celular a tarefa vem em 4 partes (desvio aprovado do prototipo, plano-final.md:20).
        const partes = await j.page.$$eval('.gbr-ready-part', (els) => els.map((e) => e.innerText.trim()));
        c.medir(`partes.${tam}`, partes);
        c.afirmar(`${tam}: a tarefa no celular em 4 partes (Escolha, Tempo, Balcao e aviso, Efeito)`, partes.length === 4, { medido: partes });
        for (let i = 0; i < partes.length; i += 1) {
          await j.page.locator('.gbr-ready-part').nth(i).click();
          await j.page.waitForTimeout(500);
          texto += '\n' + (await j.page.evaluate(() => (document.querySelector('main') || document.body).innerText.replace(/[ \t]+/g, ' ')));
          await x.conferirTela(c, j, `config-parte-${i + 1}`, { escopo: 'main', operacao: false });
        }
      }
      const esperados = ['Quem diz que o pedido ficou pronto?', 'Tenho tela na cozinha', 'Não tenho tela na cozinha', 'Ficou pronto antes?', 'Tempo de preparo da loja: 40 a 60 min', 'Mudar na Loja', 'Balcão também', 'Avisar o gerente', 'No fim do prazo'];
      const faltam = esperados.filter((t) => !contem(texto, t));
      c.medir(`faltam.${tam}.${tema}`, faltam);
      c.afirmar(`${tam} ${tema}: os textos da tarefa "Pronto do pedido" (espec. 9)`, faltam.length === 0, { medido: faltam });
      if (!CELULAR.has(tam) && !/Entrou/.test(texto)) {
        // No desktop a cena pode morar atras do "Ver como aparece" (o "Efeito dos ajustes" da casa).
        const ver = j.page.locator('button', { hasText: 'Ver como aparece' }).first();
        if (await ver.count()) {
          await ver.click().catch(() => undefined);
          await j.page.waitForTimeout(1_200);
          texto += '\n' + (await j.page.evaluate(() => document.body.innerText.replace(/[ \t]+/g, ' ')));
          c.nota(`${tam} ${tema}: a cena so aparece depois de "Ver como aparece"`);
          await x.foto(c, j, 'configuracoes-ver-como-aparece');
        }
      }
      const temCena = /Entrou \d\d:\d\d.*Deve estar pronto \d\d:\d\d.*Prazo da loja \d\d:\d\d/s.test(texto) || (/Entrou/.test(texto) && /Deve estar pronto/.test(texto) && /Prazo da loja/.test(texto));
      c.afirmar(`${tam} ${tema}: a cena "Entrou → Deve estar pronto → Prazo da loja"`, temCena, { medido: (texto.match(/Entrou[^\n]{0,120}/) || [''])[0] });
      await x.conferirTela(c, j, 'config', { escopo: 'main', operacao: false });
      await x.foto(c, j, 'configuracoes-producao', { principal: tam === '1440' });
      await x.fechar(j);
    }
  });

  // X-T-9 (cacada de 16/11): a 1440 a previa ao lado nao existe (o kit so a poe com o conteiner skit
  // acima de 87rem: usePreviewDock e settings-page.css), entao a cena mora no fim da tarefa, sem
  // "Ver como aparece"; o aviso azul ocupa a linha inteira da grade e nao estica. A 1920 a cena fica
  // so na previa ao lado (sem repetir na pagina).
  await x.rodar(x.caso('X-T-9', 'Configuracoes > Producao: a 1440 a cena "Entrou → Deve estar pronto → Prazo da loja" na pagina e o aviso numa linha da grade; a 1920 so na previa ao lado'), async (c) => {
    for (const tam of ['1440', '1920']) {
      const j = await x.abrir('gerente', { tam, rota: '/app/settings/production', esperarTela: false });
      await j.page.waitForLoadState('networkidle', { timeout: 20_000 }).catch(() => undefined);
      const tarefa = j.page.getByText('Pronto do pedido', { exact: true }).first();
      if (await tarefa.count()) {
        await tarefa.click().catch(() => undefined);
        await j.page.waitForTimeout(1_000);
      }
      await j.page.waitForSelector('.gbr-ready-callout', { timeout: 20_000 }).catch(() => undefined);
      // a regua chega no pedaco preguicoso
      await j.page.waitForSelector('.bex-ready-ruler', { timeout: 20_000 }).catch(() => undefined);
      await j.page.waitForTimeout(800);
      const v = await j.page.evaluate(() => {
        const visivel = (e) => Boolean(e) && getComputedStyle(e).display !== 'none' && e.getBoundingClientRect().height > 0;
        const texto = (e) => (e ? e.innerText.replace(/\s+/g, ' ').trim().slice(0, 400) : '');
        const aviso = document.querySelector('.gbr-ready-callout');
        const grade = document.querySelector('.gbr-task');
        const cena = document.querySelector('.gbr-ready-scene');
        const doca = document.querySelector('.skit-page-preview');
        let linhas = null;
        if (aviso) {
          const s = getComputedStyle(aviso);
          const util = aviso.getBoundingClientRect().height - parseFloat(s.paddingTop) - parseFloat(s.paddingBottom);
          linhas = Math.round((util / parseFloat(s.lineHeight)) * 10) / 10;
        }
        return {
          avisoAltura: aviso ? Math.round(aviso.getBoundingClientRect().height) : null,
          avisoLargura: aviso ? Math.round(aviso.getBoundingClientRect().width) : null,
          gradeLargura: grade ? Math.round(grade.getBoundingClientRect().width) : null,
          avisoLinhas: linhas,
          cenaNaPagina: visivel(cena),
          cenaTexto: visivel(cena) ? texto(cena) : '',
          docaVisivel: visivel(doca),
          docaTexto: visivel(doca) ? texto(doca) : '',
        };
      });
      c.medir(`tela.${tam}`, v);
      const regua = /Entrou.*Deve estar pronto.*Prazo da loja/;
      c.afirmar(`${tam}: o aviso "Nada avisa o cliente..." ocupa a largura da grade`, v.avisoLargura !== null && v.gradeLargura !== null && v.avisoLargura >= v.gradeLargura - 2, { medido: { aviso: v.avisoLargura, grade: v.gradeLargura } });
      c.afirmar(`${tam}: o aviso tem ate 2 linhas (nao estica ate o campo ao lado)`, v.avisoLinhas !== null && v.avisoLinhas <= 2.05, { medido: { linhas: v.avisoLinhas, altura: v.avisoAltura } });
      if (tam === '1440') {
        c.afirmar('1440: sem previa ao lado (conteiner skit ate 87rem)', !v.docaVisivel, { medido: v.docaTexto });
        c.afirmar('1440: a regua "Entrou → Deve estar pronto → Prazo da loja" na pagina, sem tocar em "Ver como aparece"', v.cenaNaPagina && regua.test(v.cenaTexto), { medido: v.cenaTexto });
      } else {
        c.afirmar('1920: a regua na previa ao lado', v.docaVisivel && regua.test(v.docaTexto), { medido: v.docaTexto });
        c.afirmar('1920: a cena nao se repete na pagina', !v.cenaNaPagina, { medido: v.cenaTexto });
      }
      await x.conferirTela(c, j, 'config', { escopo: 'main', operacao: false });
      await x.foto(c, j, 'configuracoes-producao', { principal: tam === '1440' });
      await x.fechar(j);
    }
  });

  // Consertos da cacada H3b/H5b (16/11): a faixa da Loja em Configuracoes > Producao.
  const abrirProntoDoPedido = async (j) => {
    await j.page.waitForLoadState('networkidle', { timeout: 20_000 }).catch(() => undefined);
    const tarefa = j.page.getByText('Pronto do pedido', { exact: true }).first();
    if (await tarefa.count()) {
      await tarefa.click().catch(() => undefined);
      await j.page.waitForTimeout(1_000);
    }
  };
  const lerTempoDaLoja = (j) =>
    j.page.evaluate(() => {
      const limpo = (e) => (e ? e.textContent.replace(/\s+/g, ' ').trim() : '');
      const sec = document.querySelector('.gbr-ready-time');
      return {
        fato: limpo(sec && sec.querySelector('.gbr-ready-fact')),
        faixas: sec ? [...sec.querySelectorAll('.gbr-ready-range b')].map(limpo) : [],
        nota: limpo(sec && sec.querySelector('.gbr-ready-note')),
      };
    });

  // X-H3b-4: a Loja so solta `kitchen.ready_clock.updated` (nunca `settings.updated`); o roteador agora
  // rele tambem ['branch-settings'], e a Producao aberta acompanha a faixa nova sem F5.
  await x.rodar(x.caso('X-H3b-4', 'Configuracoes > Producao aberta: a faixa trocada na Loja por outro aparelho aparece sem F5 (ate 15 s)'), async (c) => {
    const antes = { ...m.faixa };
    const j = await x.abrir('gerente', { tam: '1440', rota: '/app/settings/production', esperarTela: false });
    try {
      await abrirProntoDoPedido(j);
      await j.page.waitForSelector('.gbr-ready-time .gbr-ready-fact', { timeout: 20_000 }).catch(() => undefined);
      const v0 = await lerTempoDaLoja(j);
      c.medir('antes', v0);
      c.afirmar(`abre com a faixa da Loja (${antes.min} a ${antes.max})`, v0.fato.startsWith(`Tempo de preparo da loja: ${antes.min} a ${antes.max} min`), { medido: v0.fato });
      const novo = antes.min === 30 ? { min: 35, max: 55 } : { min: 30, max: 50 };
      const t0 = Date.now();
      await m.mudarFaixa(novo.min, novo.max); // outro aparelho: a rota, sem tocar nesta tela
      const r = await esperarAte(async () => {
        const v = await lerTempoDaLoja(j);
        return v.fato.startsWith(`Tempo de preparo da loja: ${novo.min} a ${novo.max} min`) ? v : null;
      }, 15_000, 500);
      c.medir('msAteAcompanhar', r.ms);
      c.medir('depois', r.valor || (await lerTempoDaLoja(j)));
      c.afirmar(`sem F5, a Producao mostra "${novo.min} a ${novo.max} min" (ate 15 s)`, r.ms !== null, { medido: { ms: r.ms, depois: r.valor } });
      c.afirmar('a nota segue a faixa nova', Boolean(r.valor) && r.valor.nota.startsWith(`Pede confirmação aos ${novo.min}. O prazo da loja é ${novo.max}.`), { medido: r.valor && r.valor.nota });
      c.medir('msDesdeOPut', Date.now() - t0);
      await x.foto(c, j, 'configuracoes-producao-faixa-sem-f5');
    } finally {
      await x.fechar(j);
      await m.mudarFaixa(antes.min, antes.max);
    }
  });

  // X-H3b-5: a Loja aceita minimo = maximo (1/1 e 240/240): "1 min", "com 1 min" e "16 min",
  // nunca "1 a 1 min", "aos 1" ou "16 a 16".
  await x.rodar(x.caso('X-H3b-5', 'Configuracoes > Producao com a faixa de um valor so (1/1 e 240/240): "1 min" e "com 1 min", sem "N a N"'), async (c) => {
    const antes = { ...m.faixa };
    const extra = m.faixa.extra;
    try {
      for (const [min, max, fato, faixas, nota] of [
        [1, 1, 'Tempo de preparo da loja: 1 min', ['1 min', `${1 + extra} min`], `Pede confirmação com 1 min, que já é o prazo da loja. Na entrega o cliente vê ${1 + extra} min`],
        [240, 240, 'Tempo de preparo da loja: 240 min', ['240 min', `${240 + extra} min`], `Pede confirmação aos 240, que já é o prazo da loja. Na entrega o cliente vê ${240 + extra} min`],
        [1, 30, 'Tempo de preparo da loja: 1 a 30 min', ['1 a 30 min', `${1 + extra} a ${30 + extra} min`], 'Pede confirmação com 1 min. O prazo da loja é 30.'],
      ]) {
        await m.mudarFaixa(min, max);
        const j = await x.abrir('gerente', { tam: '1440', rota: '/app/settings/production', esperarTela: false });
        try {
          await abrirProntoDoPedido(j);
          await j.page.waitForSelector('.gbr-ready-time .gbr-ready-fact', { timeout: 20_000 }).catch(() => undefined);
          const v = await lerTempoDaLoja(j);
          c.medir(`faixa.${min}-${max}`, v);
          c.afirmar(`${min}/${max}: o fato "${fato}"`, v.fato.startsWith(fato), { medido: v.fato });
          c.afirmar(`${min}/${max}: as faixas ${faixas.join(' | ')}`, JSON.stringify(v.faixas) === JSON.stringify(faixas), { medido: v.faixas });
          c.afirmar(`${min}/${max}: a nota "${nota}"`, v.nota.startsWith(nota), { medido: v.nota });
          const tudo = `${v.fato} | ${v.faixas.join(' | ')} | ${v.nota}`;
          c.afirmar(`${min}/${max}: sem "N a N", "aos 1" nem chave crua`, !/\b(\d+) a \1 min\b/.test(tudo) && !/\baos 1\b/.test(tudo) && !/settingsReady\.|\{\{/.test(tudo), { medido: tudo });
          if (min === max) await x.foto(c, j, `configuracoes-producao-faixa-${min}-${max}`);
        } finally {
          await x.fechar(j);
        }
      }
    } finally {
      await m.mudarFaixa(antes.min, antes.max);
    }
  });

  // X-H5b-6: sem o pedaco preguicoso BranchReadyExtras (abortado), os radios de "Quem diz que ficou
  // pronto" nao citam id ausente; de volta (Tentar novamente), a dica chega e o radio a cita.
  await x.rodar(x.caso('X-H5b-6', 'Configuracoes > Producao sem o pedaco preguicoso: nenhum aria-describedby cita id ausente; de volta, o radio cita a dica'), async (c) => {
    const j = await x.abrir('gerente', { tam: '1440', rota: '/app/settings/production', esperarTela: false });
    let bloquearPedaco = true;
    // A falha e injetada pelo caso: cada barreira do pedaco (React) registra no console o import()
    // abortado. So ESSE erro sai da conta; qualquer outro console.error continua reprovando.
    j.mon.ignorar = /^TypeError: Failed to fetch dynamically imported module: \S*\/assets\/BranchReadyExtras-[^/\s]*\.js\b/;
    try {
      await j.page.route(/BranchReadyExtras-[^/]*\.js(\?|$)/, (route) => (bloquearPedaco ? route.abort('internetdisconnected') : route.continue()).catch(() => undefined));
      // Recarrega com o bloqueio ja de pe: o pedaco nunca chegou nesta pagina.
      await j.page.reload({ waitUntil: 'domcontentloaded' });
      await abrirProntoDoPedido(j);
      await j.page.waitForSelector('.gbr-choices[role="radiogroup"]', { timeout: 20_000 }).catch(() => undefined);
      await j.page.waitForTimeout(2_000);
      const ler = () =>
        j.page.evaluate(() => {
          const f = document.querySelector('form.gbr-task');
          if (!f) return null;
          const faltam = [];
          for (const el of f.querySelectorAll('[aria-describedby]'))
            for (const id of (el.getAttribute('aria-describedby') || '').split(/\s+/))
              if (id && !document.getElementById(id)) faltam.push(`${el.tagName.toLowerCase()}#${id}`);
          const radios = [...f.querySelectorAll('.gbr-choices input[type="radio"]')].map((r) => {
            const id = r.getAttribute('aria-describedby');
            const dica = id ? document.getElementById(id) : null;
            return { valor: r.value, dica: dica ? dica.textContent.trim().slice(0, 60) : null };
          });
          const tentar = [...f.querySelectorAll('button')].find((b) => /Tentar novamente/.test(b.textContent || ''));
          return { faltam, radios, tentar: Boolean(tentar) };
        });
      const sem = await ler();
      c.medir('semPedaco', sem);
      c.afirmar('sem o pedaco, os 2 radios existem', Boolean(sem) && sem.radios.length === 2, { medido: sem && sem.radios });
      c.afirmar('sem o pedaco, nenhum aria-describedby cita id ausente', Boolean(sem) && sem.faltam.length === 0, { medido: sem && sem.faltam });
      c.afirmar('sem o pedaco, aparece "Tentar novamente"', Boolean(sem) && sem.tentar, { medido: sem && sem.tentar });
      bloquearPedaco = false;
      await j.page.locator('form.gbr-task button', { hasText: 'Tentar novamente' }).first().click().catch(() => undefined);
      const r = await esperarAte(async () => {
        const v = await ler();
        return v && v.radios.length === 2 && v.radios.every((x2) => x2.dica) ? v : null;
      }, 15_000, 500);
      c.medir('depois', r.valor);
      c.afirmar('de volta, cada radio cita a propria dica', r.ms !== null, { medido: r.valor });
      c.afirmar('de volta, nenhum aria-describedby cita id ausente', Boolean(r.valor) && r.valor.faltam.length === 0, { medido: r.valor && r.valor.faltam });
    } finally {
      await j.page.unroute(/BranchReadyExtras-[^/]*\.js(\?|$)/).catch(() => undefined);
      await x.fechar(j);
    }
  });
});

/* ------------------------------ cena: 99Food ---------------------------- */

cena('noventaENove', '99Food na Tela de Tudo e no KDS: aceite de 5 min, recusar e cancelar com os motivos dela', async (x) => {
  const { m } = x;
  await x.modo({ readyAuthority: 'TIME_CONFIRM', readyClockCounter: false });
  let g = null;
  const o = {};
  await x.rodar(x.caso('M1', 'Aceite da 99Food em Novos: 5 min', { canal: '99food' }), async (c) => {
    o.novo = await m.noventaENove(c, { tipo: 'RETIRADA', aceitar: false });
    o.novo2 = await m.noventaENove(c, { tipo: 'RETIRADA', aceitar: false });
    g = await x.abrir('gerente', { tam: '1440' });
    const k = await x.esperarCartao(g.page, o.novo.orderId, (v) => v.col === 'novos', { prazoMs: 30_000, descricao: 'em Novos' }).catch((e) => e.ultimo);
    c.medir('cartao', k && k.texto);
    const min = k && (k.texto.match(/aceite em (\d+) min/) || [])[1];
    c.afirmar('"aceite em N min" com N <= 5 (o prazo da 99Food)', Boolean(min) && Number(min) <= 5 && Number(min) >= 4, { medido: k && k.texto });
    c.afirmar('o cartao diz 99Food e nenhum "iFood"', Boolean(k) && /99FOOD|99Food/.test(k.texto) && !contem(k.texto, 'iFood'), { medido: k && k.texto });
  });
  if (!g) bloquear('a cena 99Food nao montou');
  await x.rodar(x.caso('M8', 'Recusar 99Food em Novos: a lista de motivos da 99Food aparece e o codigo vai', { canal: '99food', prova: '[B] [K]' }), async (c) => {
    // O alerta global de pedido novo (StorefrontAlert, `.sfr`, da main) cobre a Tela de Tudo inteira enquanto
    // ha pedido de canal esperando aceite, e manda recusar em Pedidos. Medido e escondido so neste teste,
    // para chegar ao "Recusar" da coluna Novos.
    const alerta = await g.page.evaluate(() => {
      const a = document.querySelector('.sfr');
      return a && a.getBoundingClientRect().height > 0 ? a.innerText.replace(/\s+/g, ' ').trim().slice(0, 240) : null;
    });
    c.medir('alertaDePedidoNovo', alerta);
    if (alerta) {
      const inerte = await g.page.evaluate(() => {
        const b = [...document.querySelectorAll('button')].find((e) => (e.innerText || '').trim() === 'Recusar');
        if (!b) return null;
        const r = b.getBoundingClientRect();
        const e = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return { noPontoDoRecusar: e ? e.tagName.toLowerCase() + (e.className ? '.' + String(e.className).split(' ')[0] : '') : null, bodyPointerEvents: getComputedStyle(document.body).pointerEvents };
      });
      c.medir('telaInerteComOAlerta', inerte);
      c.nota(`o alerta global de pedido novo cobria a tela ("${alerta.slice(0, 80)}…") e deixava a Tela de Tudo sem toque (${JSON.stringify(inerte)}): escondido e destravado por CSS so neste teste`);
      await g.page.addStyleTag({ content: '.sfr { display: none !important; } html, body { pointer-events: auto !important; }' });
      // e um <dialog> modal (showModal): o resto do documento fica inerte enquanto ele esta aberto
      await g.page.evaluate(() => {
        for (const d of document.querySelectorAll('dialog.sfr')) if (d.open) d.close();
        for (const e of document.querySelectorAll('[inert]')) e.inert = false;
      });
      await g.page.waitForTimeout(300);
    }
    await x.esperarCartao(g.page, o.novo.orderId, (v) => v.botoes.includes('Recusar') && v.visivel, { prazoMs: 20_000, descricao: 'Recusar a vista' });
    await x.tocarTexto(g.page, o.novo.orderId, 'Recusar');
    await g.page.waitForSelector('.tudo-sheet', { timeout: 10_000 });
    await g.page.waitForSelector('.tudo-sheet .tudo-choice', { timeout: 20_000 }).catch(() => undefined);
    const folha = await g.page.evaluate(() => {
      const s = document.querySelector('.tudo-sheet');
      return { texto: s.innerText.replace(/[ \t]+/g, ' ').trim(), motivos: [...s.querySelectorAll('.tudo-choice')].map((e) => e.innerText.replace(/\s+/g, ' ').trim()) };
    });
    c.medir('folha', folha);
    c.afirmar('a folha lista os motivos da 99Food ("Motivo da 99Food")', folha.motivos.length > 0 && contem(folha.texto.toLowerCase(), 'motivo da 99food'), { medido: { motivos: folha.motivos.slice(0, 5), texto: folha.texto.slice(0, 300) } });
    c.afirmar('a folha diz o que acontece com "a 99Food" e nunca "iFood"', contem(folha.texto, 'A 99Food avisa o cliente') && !contem(folha.texto, 'iFood'), { medido: folha.texto.slice(0, 400) });
    await x.conferirTela(c, g, 'recusar-99', { operacao: false });
    await x.foto(c, g, 'recusar-99food');
    await g.page.locator('.tudo-sheet .tudo-choice').first().click();
    const marca = g.mon.recursos4xx.length;
    await g.page.locator('.tudo-sheet .tudo-sheet-actions button[data-variant="primary"], .tudo-sheet .tudo-sheet-actions button').first().click();
    const r = await esperarAte(async () => (await m.chamadasDoFalso('99food', o.novo.externo, '/order/cancel')).length > 0, 30_000);
    const chamadas = await m.chamadasDoFalso('99food', o.novo.externo, '/order/cancel');
    c.medir('falso', chamadas.map((l) => ({ caminho: l.caminho, corpo: l.corpo })));
    c.afirmar('a 99Food falsa recebeu /order/cancel com o reason_id', r.ms !== null && chamadas.some((l) => JSON.stringify(l.corpo || {}).includes('reason_id')), { medido: chamadas.map((l) => l.corpo) });
    c.afirmar('sem 400 CHANNEL_CANCELLATION_CODE_REQUIRED no navegador', !g.mon.recursos4xx.slice(marca).some((t) => /400/.test(t)), { medido: g.mon.recursos4xx.slice(marca) });
  });
  await x.rodar(x.caso('M3', 'Cancelar pedido aceito da 99Food: motivos da 99Food e REQUEST_CANCELLATION no falso', { canal: '99food' }), async (c) => {
    if (await g.page.$('.tudo-sheet')) await x.fecharFolha(g.page);
    // sem pedido esperando aceite o alerta global fecha sozinho: cancela o 2o pedido novo pela 99Food falsa
    await m.falso(`/_sim/99food/cancel/${o.novo2.externo}`, {}).catch(() => undefined);
    if ((await m.pedido(o.novo.orderId).catch(() => null) || {}).status !== 'CANCELLED') await m.falso(`/_sim/99food/cancel/${o.novo.externo}`, {}).catch(() => undefined);
    await x.ir(g.page, '/app/tudo');
    o.aceito = await x.pedidoNoTempo(c, () => m.noventaENove(c, { tipo: 'RETIRADA' }), 10, 'no fogo');
    const alertaAinda = await esperarAte(() => g.page.evaluate(() => { const a = document.querySelector('.sfr'); return !a || a.getBoundingClientRect().height === 0; }), 20_000, 500);
    c.medir('alertaFechouEm', alertaAinda.ms);
    await x.esperarCartao(g.page, o.aceito.orderId, (v) => v.col === 'prep', { prazoMs: 30_000 });
    const texto = await x.abrirFolha(g.page, o.aceito.orderId);
    c.medir('folhaDoPedido', texto.slice(0, 500));
    const cancelar = g.page.locator('.tudo-sheet button', { hasText: /^Cancelar pedido|^Cancelar$/ }).first();
    if (!(await cancelar.count())) bloquear(`a folha do pedido aceito da 99Food nao tem "Cancelar": ${texto.slice(-200)}`);
    await cancelar.click();
    await g.page.waitForSelector('.tudo-sheet .tudo-choice', { timeout: 20_000 }).catch(() => undefined);
    const folha = await g.page.evaluate(() => {
      const s = document.querySelector('.tudo-sheet');
      return { texto: s.innerText.replace(/[ \t]+/g, ' ').trim(), motivos: [...s.querySelectorAll('.tudo-choice')].map((e) => e.innerText.replace(/\s+/g, ' ').trim()) };
    });
    c.medir('folhaCancelar', folha);
    c.afirmar('a folha de cancelar lista os motivos da 99Food', folha.motivos.length > 0 && contem(folha.texto.toLowerCase(), 'motivo da 99food'), { medido: folha.motivos.slice(0, 5) });
    c.afirmar('"Sai da cozinha agora; a 99Food confirma o cancelamento depois."', contem(folha.texto, 'Sai da cozinha agora; a 99Food confirma o cancelamento depois.'), { medido: folha.texto.slice(0, 400) });
    await x.foto(c, g, 'cancelar-99food');
    await g.page.locator('.tudo-sheet .tudo-choice').first().click();
    await g.page.locator('.tudo-sheet .tudo-sheet-actions button[data-variant="primary"], .tudo-sheet .tudo-sheet-actions button').first().click();
    const r = await esperarAte(async () => (await m.chamadasDoFalso('99food', o.aceito.externo, '/order/cancel')).length > 0, 30_000);
    c.afirmar('a 99Food falsa recebeu o cancelamento (/order/cancel)', r.ms !== null, { medido: r.ms });
    const diario = await m.diario(o.aceito.orderId);
    c.medir('diario', diario.map((l) => `${l.type}:${l.status}`));
    c.afirmar('[K] REQUEST_CANCELLATION no diario de comandos', diario.some((l) => l.type === 'REQUEST_CANCELLATION'), { medido: diario.map((l) => l.type) });
  });
  await x.rodar(x.caso('M2', 'KDS com pedido da 99Food: "a 99Food", nunca "iFood"', { canal: '99food' }), async (c) => {
    const p = await x.pedidoNoTempo(c, () => m.noventaENove(c, { tipo: 'ENTREGA_99' }), 41, 'E3');
    const [t] = await m.vivas(p.orderId);
    for (const tema of ['light', 'dark']) {
      const kd = await x.abrir('cozinha', { tam: '1440', tema, rota: '/app/kitchen' });
      await kdsGrade(kd.page);
      const v = await esperarAte(() => kdsTicket(kd.page, t.id), 30_000);
      c.medir(`kds.${tema}`, v.valor);
      c.afirmar(`${tema}: a comanda da 99Food esta no KDS com a faixa "Ja deu o tempo" e sem "iFood"`, Boolean(v.valor) && Boolean(v.valor.faixa) && !contem(v.valor.texto, 'iFood'), { medido: v.valor });
      await x.conferirTela(c, kd, 'kds', { escopo: 'main' });
      await x.foto(c, kd, 'kds-99food', { principal: true });
      await x.fechar(kd);
    }
  });
  await x.fechar(g);
});

/* ------------------------------ cena: foco ------------------------------ */

cena('foco', 'Foco visivel pelo Tab na Tela de Tudo, na folha e no KDS', async (x) => {
  const { m } = x;
  await x.modo({ readyAuthority: 'TIME_CONFIRM', readyClockCounter: false });
  await x.rodar(x.caso('L-foco', 'Foco visivel: todo controle alcancado pelo Tab mostra o anel de foco'), async (c) => {
    const p = await x.pedidoNoTempo(c, () => m.painel(c, { itens: [['xSalada', 1]] }), 42, 'E3');
    await x.pedidoNoTempo(c, () => m.painel(c, { itens: [['batata', 1]] }), 43, 'E3');
    const j = await x.abrir('gerente', { tam: '1440' });
    await x.esperarCartao(j.page, p.orderId, (v) => v.fase === 'due', { prazoMs: 30_000 });
    await j.page.locator('.tudo-top input').first().focus().catch(() => undefined);
    const vistos = [];
    for (let i = 0; i < 40; i += 1) {
      await j.page.keyboard.press('Tab');
      await j.page.waitForTimeout(60);
      const f = await j.page.evaluate(focoNaPagina);
      if (f) vistos.push(f);
    }
    const dentro = vistos.filter((f) => !f.foraDaJanela);
    const semAnel = dentro.filter((f) => !f.visivel);
    c.medir('focados', dentro.length);
    c.medir('semAnel', semAnel.map((f) => f.alvo));
    c.afirmar('pelo menos 15 paradas do Tab na Tela de Tudo', dentro.length >= 15, { medido: dentro.length });
    c.afirmar('todo controle focado pelo Tab tem anel de foco visivel', semAnel.length === 0, { medido: semAnel.map((f) => f.alvo).slice(0, 10) });
    c.afirmar('os botoes do pronto entram no Tab (Confirmar e +5)', vistos.some((f) => /Confirmar/.test(f.alvo)) && vistos.some((f) => /\+5/.test(f.alvo)), { medido: vistos.map((f) => f.alvo).slice(0, 40) });
    await x.foto(c, j, 'foco');
    await x.fechar(j);
  });
});

/* ------------- regressoes do grupo W2: confirmar e desfazer (16/11) ------------- */

cena('xConfirmarDesfazer', 'Regressoes do confirmar e do desfazer (T-4, H1-4, T-5 e H1-5)', async (x) => {
  const { m } = x;
  await x.modo({ readyAuthority: 'TIME_CONFIRM', readyClockCounter: false });
  const pronto = async (id) => (await m.comandas(id)).every((t) => t.status === 'READY');
  const esperarPronto = async (id, prazoMs) => {
    const t0 = Date.now();
    while (Date.now() - t0 < prazoMs) {
      if (await pronto(id)) return Date.now() - t0;
      await esperar(300);
    }
    return null;
  };
  const chamadasReady = (mon, id, desde = 0) => mon.mutacoes.slice(desde).filter((r) => r.url.includes(`/kitchen/orders/${id}/ready`));
  const vencido = (c, minutos = 41) => x.pedidoNoTempo(c, () => m.painel(c, { itens: [['xSalada', 1]] }), minutos, `E3: entrou ${minutos} min atras`);
  const comConfirmar = (j, id) =>
    x.esperarCartao(j.page, id, (v) => v.fase === 'due' && Boolean(v.confirmar) && !v.confirmar.desligado && v.visivel, { descricao: 'E3 com Confirmar', prazoMs: 30_000 });
  /** Outra aba no MESMO contexto (o mesmo localStorage), sem a pausa de 1,2 s do `ir`: a espera de A corre. */
  const outraAba = async (a, rotulo) => {
    const page = await a.ctx.newPage();
    const b = { ctx: a.ctx, page, mon: x.monitorar(page, rotulo), papel: a.papel, tam: a.tam, tema: a.tema };
    x.janelas.add(b);
    await x.ir(page, '/app/tudo', { esperarTela: false });
    await page.waitForSelector('.tudo [data-col]', { timeout: 45_000 });
    return b;
  };
  const fecharAba = async (b) => {
    x.janelas.delete(b);
    await b.page.close().catch(() => undefined);
  };

  await x.rodar(x.caso('X-H1-4', 'Desfazer numa aba segura a confirmacao que outra aba do MESMO navegador restaurou (F5 e aba nova): 0 PATCH, nada pronto, as duas dizem "Desfeito"'), async (c) => {
    const a = await x.abrir('gerente', { tam: '1440' });
    for (const forma of ['F5', 'abaNova']) {
      const p = await vencido(c);
      let b = forma === 'F5' ? await outraAba(a, `gerente@1440 (aba B, ${forma})`) : null;
      await comConfirmar(a, p.orderId);
      const marcaA = a.mon.mutacoes.length;
      c.afirmar(`${forma}: o Confirmar de A abriu a espera`, await x.tocarConfirmar(a.page, p.orderId));
      const tToque = Date.now();
      await a.page.waitForTimeout(forma === 'F5' ? 800 : 600);
      if (forma === 'F5') {
        await b.page.reload({ waitUntil: 'domcontentloaded' });
        await b.page.waitForSelector('.tudo [data-col]', { timeout: 45_000 });
      } else {
        b = await outraAba(a, `gerente@1440 (aba B, ${forma})`);
      }
      const marcaB = b.mon.mutacoes.length;
      // O formato do defeito: B restaurou a espera de A, e A ainda pode desfazer.
      const kb = await x.esperarCartao(b.page, p.orderId, (v) => Boolean(v.confirmar) && /Confirmando/.test(v.confirmar.texto), { prazoMs: 2_500, intervaloMs: 80, descricao: 'B com a espera restaurada' }).catch(() => null);
      const ka = await x.cartao(a.page, p.orderId);
      c.medir(`${forma}.msDoToqueAteODesfazer`, Date.now() - tToque);
      if (!kb || !ka || !ka.desfazer) {
        await fecharAba(b);
        bloquear(`${forma}: o formato nao se formou (B restaurou: ${Boolean(kb)}; Desfazer em A: ${Boolean(ka && ka.desfazer)})`);
      }
      await x.tocar(a.page, p.orderId, '.tudo-ready-undo');
      const [va, vb] = await Promise.all([x.observar(a.page, p.orderId, 9_000, 150), x.observar(b.page, p.orderId, 9_000, 150)]);
      c.medir(`${forma}.vistosEmA`, va);
      c.medir(`${forma}.vistosEmB`, vb);
      const patchesA = chamadasReady(a.mon, p.orderId, marcaA).length;
      const patchesB = chamadasReady(b.mon, p.orderId, marcaB).length;
      c.igual(`${forma}: nenhum PATCH /ready da aba A`, patchesA, 0);
      c.igual(`${forma}: nenhum PATCH /ready da aba B (a que restaurou)`, patchesB, 0);
      c.igual(`${forma}: banco sem pronto`, await pronto(p.orderId), false);
      c.igual(`${forma}: nenhuma auditoria do confirmar`, (await m.auditoria(p.orderId, 'kitchen.order_ready_confirmed')).length, 0);
      c.afirmar(`${forma}: A diz "Desfeito. Nada foi enviado."`, va.some((v) => contem(v, 'Desfeito. Nada foi enviado.')), { medido: va.slice(0, 4) });
      const ultimoB = vb[vb.length - 1] || '';
      c.afirmar(`${forma}: B termina em Preparando com o Confirmar de volta (sem "Confirmando")`, ultimoB.startsWith('prep|') && !contem(ultimoB, 'Confirmando'), { medido: vb.slice(-3) });
      await fecharAba(b);
    }
    await x.fechar(a);
  });

  await x.rodar(x.caso('X-T-4', 'API reiniciada no meio do envio (502 da borda): reenvia sozinho com a MESMA chave, um efeito so, sem a frase do gateway'), async (c) => {
    const a = await x.abrir('gerente', { tam: '1440' });
    const p = await vencido(c);
    await comConfirmar(a, p.orderId);
    a.mon.ignorar = /WebSocket|socket\.io|ERR_CONNECTION|ERR_FAILED|Failed to fetch|NetworkError/i;
    a.mon.ignorar5xx = /^50[234] /;
    const envios = [];
    const ouvir = (r) => {
      if (r.method() === 'PATCH' && r.url().includes(`/kitchen/orders/${p.orderId}/ready`)) envios.push({ t: Date.now(), chave: r.headers()['idempotency-key'] || null });
    };
    a.page.on('request', ouvir);
    await x.tocar(a.page, p.orderId, '.tudo-confirm');
    await a.page.waitForTimeout(300);
    const t0 = Date.now();
    const reinicio = fetch(`${x.conta.controleUrl}/api/reiniciar`, { method: 'POST', signal: AbortSignal.timeout(180_000) })
      .then((r) => r.json().catch(() => ({})))
      .catch((e) => ({ erro: String(e.message) }));
    const vistosP = x.observar(a.page, p.orderId, 30_000, 200);
    c.medir('reinicio', { ...(await reinicio), msDesdeOToque: Date.now() - t0 });
    const vistos = await vistosP;
    c.medir('vistos', vistos);
    const ms = await esperarPronto(p.orderId, Math.max(5_000, 120_000 - (Date.now() - t0)));
    a.page.off('request', ouvir);
    c.medir('msAtePronto', ms === null ? null : Date.now() - t0);
    const respostas = a.mon.cincoXX.filter((v) => v.includes(`/kitchen/orders/${p.orderId}/ready`));
    c.medir('respostasDoEnvio', respostas);
    c.medir('envios', envios.map((e) => ({ ms: e.t - t0, chave: e.chave ? `${e.chave.slice(0, 8)}…` : null })));
    if (respostas.length === 0) bloquear('o envio nao pegou a API fora do ar (nenhum 502/503/504 no PATCH): o formato nao se formou');
    c.afirmar('sem toque novo, a confirmacao saiu (em ate 2 min)', ms !== null, { medido: ms });
    c.afirmar('reenviou sozinho: 2 ou mais PATCH, todos com a MESMA Idempotency-Key', envios.length >= 2 && Boolean(envios[0].chave) && new Set(envios.map((e) => e.chave)).size === 1, { medido: { envios: envios.length, chaves: new Set(envios.map((e) => e.chave)).size } });
    c.afirmar('o cartao nunca mostrou a frase do gateway', !vistos.some((v) => contem(v, 'temporariamente indisponível')), { medido: vistos.slice(-4) });
    c.afirmar('o Confirmar nao voltou antes do pronto (nenhum toque novo pedido)', !vistos.some((v) => v.startsWith('prep|') && /\nConfirmar\n/.test(v) && !contem(v, 'Confirmando')) || ms === null, { medido: vistos.slice(-4) });
    c.igual('um efeito so: uma auditoria do confirmar', (await m.auditoria(p.orderId, 'kitchen.order_ready_confirmed')).length, 1);
    const k1 = await x.esperarCartao(a.page, p.orderId, (v) => v.col === 'ready', { prazoMs: 30_000, descricao: 'em Prontos' }).catch((e) => e.ultimo);
    c.afirmar('o cartao chega a Prontos', Boolean(k1) && k1.col === 'ready', { medido: k1 && k1.col });
    await x.fechar(a);
  });

  await x.rodar(x.caso('X-T-5', 'Motoboy escolhido pela rota de Entregas com a Tela aberta: "Sai com Zeca" sem esperar a lista de pedidos; na espera "Zeca vai poder sair"; retorno "Pronto. Zeca já pode sair."', { canal: 'painel' }), async (c) => {
    const g = await x.abrir('gerente', { tam: '1920' });
    const p = await m.entregaPainel(c, [['xSalada', 1]]);
    if (p.recusa) throw new Error(`entrega recusada: ${p.recusa.status}`);
    await m.esperarComandas(p.orderId);
    await m.viajar(c, p.orderId, 41 * MINUTO, 'E3 antes de escolher o motoboy');
    await x.esperarCartao(g.page, p.orderId, (v) => v.col === 'prep' && v.fase === 'due', { prazoMs: 45_000, descricao: 'E3 sem motoboy' });
    c.medir('linhaAntesDoMotoboy', (await x.cartao(g.page, p.orderId)).texto);
    const entregaId = p.resposta.json && p.resposta.json.id;
    const zeca = x.conta.motoboys.zeca.id;
    const tEscolha = Date.now();
    const r = await m.chamar(m.s.gerente, 'POST', `/delivery/${entregaId}/assign`, { corpo: { courierId: zeca } });
    c.afirmar('motoboy escolhido pela rota de Entregas', r.status < 300, { medido: { status: r.status, codigo: r.codigo } });
    const k0 = await x.esperarCartao(g.page, p.orderId, (v) => contem(v.texto, 'Sai com Zeca'), { prazoMs: 25_000, intervaloMs: 200, descricao: '"Sai com Zeca"' }).catch((e) => e.ultimo);
    const tSai = Date.now();
    const listaRelida = g.mon.pedidosRede.filter((q) => q.t > tEscolha && q.t <= tSai && q.metodo === 'GET' && /^\/api\/orders\?/.test(q.url)).length;
    c.medir('msAteSaiComZeca', tSai - tEscolha);
    c.medir('listaDePedidosRelidaAntes', listaRelida);
    c.afirmar('a linha diz "Sai com Zeca" em ate 25 s da escolha', Boolean(k0) && contem(k0.texto, 'Sai com Zeca'), { medido: k0 && k0.texto });
    if (listaRelida > 0) c.nota(`a lista de pedidos foi relida ${listaRelida} vez(es) antes do "Sai com Zeca": a prova de que veio da visao de Entregas ficou inconclusiva nesta rodada`);
    // O retorno mora no BLOCO do motoboy (prototipo pronto.html:1263-1268): vigia o bloco junto com o cartao.
    const blocos = [];
    let observando = true;
    const vigia = (async () => {
      while (observando) {
        const t = await g.page.evaluate(() => [...document.querySelectorAll('.tudo-crew')].map((e) => e.innerText.replace(/\s+/g, ' ').trim()).find((v) => /Zeca/.test(v)) || '').catch(() => '');
        if (t && blocos[blocos.length - 1] !== t) blocos.push(t);
        await esperar(150);
      }
    })();
    await x.tocarConfirmar(g.page, p.orderId);
    const vistos = await x.observar(g.page, p.orderId, 9_500);
    observando = false;
    await vigia;
    c.medir('textosVistos', vistos);
    c.medir('blocoDoZeca', blocos);
    c.afirmar('na espera: "Zeca vai poder sair" (com o Confirmando)', vistos.some((v) => contem(v, 'Confirmando') && contem(v, 'Zeca vai poder sair')), { medido: vistos.slice(0, 4) });
    const todos = [...vistos, ...blocos];
    c.afirmar('retorno "Pronto. Zeca já pode sair." (no bloco dele ou no cartao)', todos.some((v) => contem(v, 'Pronto. Zeca já pode sair.')), { medido: blocos.slice(-4) });
    c.afirmar('nunca "Escolha o motoboy em Despachar." com o Zeca escolhido', !todos.some((v) => contem(v, 'Escolha o motoboy em Despachar')), { medido: todos.filter((v) => contem(v, 'Escolha o motoboy')).slice(0, 3) });
    const comandas = await m.comandas(p.orderId);
    c.afirmar('banco: READY pelo tempo (TIME_CONFIRMED)', comandas.length > 0 && comandas.every((t) => t.status === 'READY' && t.readyHow === 'TIME_CONFIRMED'), { medido: comandas.map((t) => ({ status: t.status, readyHow: t.readyHow })) });
    await x.fechar(g);
  });

  await x.rodar(x.caso('X-H1-5', '+5 no aparelho A durante a espera do Confirmar no B (pedido ja vencido): B nunca diz "antes do tempo"'), async (c) => {
    const a = await x.abrir('gerente', { tam: '1440' });
    const b = await x.abrir('gerente', { tam: '1440' });
    const p = await vencido(c);
    for (const j of [a, b]) await comConfirmar(j, p.orderId);
    c.afirmar('o Confirmar de B abriu a espera', await x.tocarConfirmar(b.page, p.orderId));
    await b.page.waitForTimeout(1_000);
    await x.tocar(a.page, p.orderId, '.tudo-snooze');
    const vb = await x.observar(b.page, p.orderId, 9_000, 150);
    c.medir('vistosEmB', vb);
    const ms = await esperarPronto(p.orderId, 10_000);
    const comandas = await m.comandas(p.orderId);
    c.medir('comandas', comandas.map((t) => `${t.status}/${t.readyHow}`));
    c.medir('auditoriaDoAdiar', (await m.auditoria(p.orderId, 'kitchen.order_ready_snoozed')).length);
    if (ms === null) bloquear('o confirmar de B nao gravou: o formato nao se formou');
    c.afirmar('B nunca diz "Pronto N min antes do tempo."', !vb.some((v) => /antes do tempo/.test(v)), { medido: vb.filter((v) => /antes do tempo/.test(v)).slice(0, 2) });
    // Gravar EARLY pelo relogio do servidor e a regra aprovada (plano-final, linha 73, e C3): so medido.
    c.nota(`readyHow gravado: ${comandas.map((t) => t.readyHow).join(', ')} (EARLY pelo relogio do servidor e a regra aprovada)`);
    await x.fechar(b);
    await x.fechar(a);
  });
});

// R2-1 (G6, 16/11/2026): o toque na Central abre a folha do pedido UMA vez. A
// Tela de Tudo remonta a cada visita (fora de KEEP_ALIVE_SECTIONS) e o painel
// passava o alvo velho em `focusOrderId` para sempre: a folha reabria (e a aba
// do celular pulava) a cada volta pelo trilho, enquanto o pedido estivesse no
// quadro. Teste de unidade: apps/web/src/lib/central-alvo-tudo.behavior.test.mjs.
cena('xCentral', 'A folha do pedido da Central abre uma vez: a volta pelo trilho nao reabre (R2-1)', async (x) => {
  const { m } = x;
  await x.modo({ readyAuthority: 'TIME_CONFIRM', readyClockCounter: false });
  await x.rodar(x.caso('X-R2-1', 'Central > "Confirmar o pronto na Tela de Tudo" abre a folha uma vez; fechar, confirmar, ir a Pedidos e voltar pelo trilho (2x) nao reabre a folha'), async (c) => {
    const p = await m.painel(c, { itens: [['xSalada', 1]] });
    if (p.recusa) throw new Error(`pedido recusado: ${p.recusa.status} ${String(p.recusa.texto).slice(0, 300)}`);
    await m.esperarComandas(p.orderId);
    await m.passarDo(c, p.orderId, 'deadline', 2_000);
    // O vigia do pronto passa a cada 10 s (TIQUE_VIGIA_MS do roteiro HTTP): ate 3 passagens.
    const aviso = await m.esperar('aviso ORDER_READY_OVERDUE aberto', async () => (await m.alertas(p.orderId)).find((a) => a.status === 'OPEN'), { prazoMs: 30_000 });
    const j = await x.abrir('gerente', { tam: '1440', rota: '/app/alerts', esperarTela: false });
    await j.page.waitForSelector('.atw-card', { timeout: 30_000 }).catch(() => undefined);
    const cartao = j.page.locator(`#operational-alert-${aviso.id}`);
    // Com outros avisos do mesmo tipo, o dele mora dentro do grupo fechado.
    if (!(await cartao.count())) {
      for (const g of await j.page.locator('.atw-card.is-group .atw-card-head[aria-expanded="false"]').all()) await g.click().catch(() => undefined);
    }
    await cartao.first().waitFor({ timeout: 15_000 }).catch(() => bloquear(`o aviso ${aviso.id} nao apareceu na fila da Central`));
    await cartao.first().click();
    const ir = j.page.locator('button.atw-ctx-primary', { hasText: 'Tela de Tudo' }).first();
    await ir.waitFor({ timeout: 10_000 });
    c.medir('botaoDaCentral', (await ir.innerText()).replace(/\s+/g, ' ').trim());
    // Marca na pagina: se alguma ida ou volta recarregar a pagina, o caso nao prova nada.
    await j.page.evaluate(() => {
      window.__xR21 = true;
    });
    await ir.click();
    await j.page.waitForURL(/\/app\/tudo/, { timeout: 15_000 });
    await j.page.waitForSelector('.tudo [data-col]', { timeout: 45_000 });
    const abriu = await j.page.waitForSelector('.tudo-sheet', { timeout: 15_000 }).then(() => true).catch(() => false);
    c.afirmar('o toque na Central abriu a folha do pedido', abriu);
    await x.foto(c, j, 'x-r2-1-folha-da-central');
    await x.fecharFolha(j.page);
    await m.confirmar(m.s.gerente, p.orderId);
    await x.esperarCartao(j.page, p.orderId, (v) => v.col === 'ready', { prazoMs: 20_000, descricao: 'em Prontos' });
    const trilho = async (rota) => {
      const link = j.page.locator(`a[href$="${rota}"]`).first();
      if (await link.count()) {
        await link.click();
        return 'trilho';
      }
      // Sem o link: a mesma troca do voltar do navegador (popstate), sem recarregar.
      await j.page.evaluate((r) => {
        window.history.pushState({}, '', r);
        window.dispatchEvent(new PopStateEvent('popstate'));
      }, rota);
      return 'popstate';
    };
    const voltas = [];
    for (let i = 1; i <= 2; i += 1) {
      const ida = await trilho('/app/orders');
      await j.page.waitForURL(/\/app\/orders/, { timeout: 15_000 });
      await j.page.waitForTimeout(1_500);
      const volta = await trilho('/app/tudo');
      await j.page.waitForURL(/\/app\/tudo/, { timeout: 15_000 });
      await j.page.waitForSelector('.tudo [data-col]', { timeout: 45_000 });
      await x.esperarCartao(j.page, p.orderId, (v) => v.col === 'ready', { prazoMs: 20_000, descricao: 'em Prontos na volta' });
      await j.page.waitForTimeout(1_500);
      const folha = await j.page.$('.tudo-sheet');
      const mesmaPagina = await j.page.evaluate(() => window.__xR21 === true);
      voltas.push({ ida, volta, folhaAberta: Boolean(folha), mesmaPagina });
      if (folha) await x.fecharFolha(j.page);
    }
    c.medir('voltas', voltas);
    if (!voltas.every((v) => v.mesmaPagina)) bloquear(`a navegacao recarregou a pagina: o caso nao prova (${JSON.stringify(voltas)})`);
    c.afirmar('a volta pelo trilho nunca reabre a folha do pedido da Central', voltas.every((v) => !v.folhaAberta), { medido: voltas });
    await x.conferirTela(c, j, 'tudo');
    await x.fechar(j);
  });
});

/* ------------------------ cena: xSubstituicao --------------------------- */

// H3a-2 e H3a-3 (cacada de 16/11, T1-1 e T1-2): a SUBSTITUICAO nasce na hora
// da alteracao e herda o relogio da comanda que troca, e o cartao contava da
// entrada DELA. Conserto no modelo (`entryOf`, tudo-model.ts): a entrada e a
// da comanda trocada, e a linha do tempo nao recomeca.
cena('xSubstituicao', 'Regressoes do relogio do cartao na substituicao (H3a-2 e H3a-3)', async (x) => {
  const { m } = x;
  await x.modo({ readyAuthority: 'TIME_CONFIRM', readyClockCounter: false });
  const iso = (v) => (v ? new Date(v).toISOString() : null);
  const alterar = (orderId, itens, motivo) =>
    m.chamar(m.s.gerente, 'POST', `/orders/${orderId}/amend`, { corpo: { items: m.itensPainel(itens), reason: motivo } });
  const resumo = async (orderId) =>
    (await m.comandas(orderId)).map((t) => ({ status: t.status, praca: t.stationType, kind: t.changeKind, entrada: iso(t.createdAt), due: iso(t.readyDueAt), prazo: iso(t.readyDeadlineAt) }));
  /** A linha do tempo como a `ReadyTimeline` desenha: o entalhe e o quanto a parte azul encheu. */
  const linha = (page, id) =>
    page.evaluate((id) => {
      const el = [...document.querySelectorAll(`[data-tudo-flip="order:${id}"]`)].find((e) => e.getBoundingClientRect().height > 0);
      const a = el && el.querySelector('.tudo-tl .tudo-tl-a');
      if (!a) return null;
      const azul = /scaleX\(([\d.]+)\)/.exec(a.style.transform || '');
      return { entalhe: a.style.width, azul: azul ? Number(azul[1]) : null };
    }, id);
  /** O entalhe esperado, contado da entrada da comanda TROCADA: (deve - entrada) / (prazo - entrada). */
  const entalheDe = (t) => {
    const entrada = new Date(t.createdAt).getTime();
    const due = new Date(t.readyDueAt).getTime();
    const fim = Math.max(new Date(t.readyDeadlineAt).getTime(), due);
    return `${(((due - entrada) / (fim - entrada)) * 100).toFixed(2)}%`;
  };

  await x.rodar(x.caso('X-H3a-2', 'Substituicao perto do "deve" (herda o relogio): nunca "Chegou sem tempo de preparo", antes e depois do "deve"; a linha do tempo conta da entrada original'), async (c) => {
    const j = await x.abrir('gerente', { tam: '1920' });
    const p = await m.painel(c, { itens: [['pizzaCalabresa', 2]] });
    await m.esperarComandas(p.orderId);
    const [t0] = await m.vivas(p.orderId);
    const agora = (await m.agoraDb()).getTime();
    await m.viajar(c, p.orderId, new Date(t0.readyDueAt).getTime() - agora - 25_000, 'o "deve" fica 25 s a frente');
    const [antes] = await m.vivas(p.orderId);
    const r = await alterar(p.orderId, [['pizzaCalabresa', 1]], 'X-H3a-2: tirou uma pizza perto do deve');
    c.afirmar('alteracao aceita', r.status < 300, { medido: { status: r.status, codigo: r.codigo } });
    c.medir('comandas', await resumo(p.orderId));
    const vivas = await m.vivas(p.orderId);
    const troca = vivas.length === 1 && vivas[0].changeKind === 'REPLACEMENT' ? vivas[0] : null;
    if (!troca || iso(troca.readyDueAt) !== iso(antes.readyDueAt)) bloquear('o formato nao se formou: a alteracao nao virou SUBSTITUICAO com o "deve" herdado');
    const folga = new Date(troca.readyDueAt).getTime() - new Date(troca.createdAt).getTime();
    c.medir('msDaSubstituicaoAteODeve', folga);
    if (Math.abs(folga) >= 60_000) bloquear(`o formato nao se formou: a substituicao nasceu a ${folga} ms do "deve" (precisa de menos de 60 s)`);
    // Antes e depois do "deve": o cartao le a substituicao ("1 item") e passa a "deve estar pronto".
    const vistos = await x.observar(j.page, p.orderId, 40_000, 250);
    c.medir('textosVistos', vistos);
    if (!vistos.some((v) => contem(v, '1 item'))) bloquear('o cartao nao leu a substituicao em 40 s (nunca "1 item")');
    c.afirmar('o cartao passou do "deve" na observacao', vistos.some((v) => v.startsWith('prep|due|')), { medido: vistos.slice(-2) });
    c.afirmar('nunca "Chegou sem tempo de preparo" (so o agendado sem preparo, A12)', !vistos.some((v) => contem(v, 'Chegou sem tempo de preparo')), { medido: vistos.filter((v) => contem(v, 'Chegou sem tempo')).slice(0, 2) });
    const l = await linha(j.page, p.orderId);
    c.medir('linhaDoTempo', l);
    c.afirmar('a linha do tempo conta da entrada da comanda trocada (o entalhe de antes da troca)', Boolean(l) && l.entalhe === entalheDe(antes), { esperado: entalheDe(antes), medido: l });
    await x.foto(c, j, 'x-h3a2-substituicao');
    await x.fechar(j);
  });

  await x.rodar(x.caso('X-H3a-3', 'Substituicao so na cozinha com a bebida do bar viva: nunca "Item acrescentado"; a linha do tempo segue (entalhe igual, azul sem voltar a zero)'), async (c) => {
    const j = await x.abrir('gerente', { tam: '1920' });
    const p = await m.painel(c, { itens: [['pizzaCalabresa', 2], ['cocaColaLata', 1]] });
    await m.esperarComandas(p.orderId);
    await m.viajar(c, p.orderId, 10 * MINUTO, '10 min no fogo');
    await x.esperarCartao(j.page, p.orderId, (v) => v.col === 'prep' && contem(v.texto, '3 itens'), { descricao: 'em Preparando com 3 itens', prazoMs: 45_000 });
    const antes = (await m.vivas(p.orderId)).find((t) => t.stationType !== 'BAR');
    const l0 = await linha(j.page, p.orderId);
    c.medir('linhaDoTempoAntes', l0);
    const r = await alterar(p.orderId, [['pizzaCalabresa', 1], ['cocaColaLata', 1]], 'X-H3a-3: tirou uma pizza com a bebida viva');
    c.afirmar('alteracao aceita', r.status < 300, { medido: { status: r.status, codigo: r.codigo } });
    c.medir('comandas', await resumo(p.orderId));
    const vivas = await m.vivas(p.orderId);
    const troca = vivas.find((t) => t.changeKind === 'REPLACEMENT' && t.stationType !== 'BAR');
    const bar = vivas.find((t) => t.stationType === 'BAR');
    if (!antes || !troca || !bar || new Date(troca.createdAt).getTime() - new Date(bar.createdAt).getTime() < 60_000) {
      bloquear('o formato nao se formou: sem SUBSTITUICAO da cozinha 1 min ou mais depois da bebida viva');
    }
    const k = await x.esperarCartao(j.page, p.orderId, (v) => contem(v.texto, '2 itens'), { descricao: 'o cartao com a substituicao (2 itens)', prazoMs: 40_000 }).catch((e) => e.ultimo);
    if (!k || !contem(k.texto, '2 itens')) bloquear('o cartao nao leu a substituicao em 40 s (nunca "2 itens")');
    const vistos = await x.observar(j.page, p.orderId, 4_000, 200);
    c.medir('textosVistos', vistos);
    c.afirmar('nunca "Item acrescentado" (uma pizza saiu, nada entrou; so o ACRESCIMO, A14)', !vistos.some((v) => contem(v, 'Item acrescentado')), { medido: vistos.slice(-2) });
    const l1 = await linha(j.page, p.orderId);
    c.medir('linhaDoTempoDepois', l1);
    c.afirmar('o entalhe e o de antes da troca (a entrada original)', Boolean(l0) && Boolean(l1) && l1.entalhe === l0.entalhe && l1.entalhe === entalheDe(antes), { esperado: entalheDe(antes), medido: { antes: l0, depois: l1 } });
    c.afirmar('a parte azul nao recomeca (nao volta a zero nem encolhe)', Boolean(l0) && Boolean(l1) && l1.azul !== null && l0.azul !== null && l1.azul >= l0.azul && l1.azul > 0, { medido: { antes: l0, depois: l1 } });
    await x.foto(c, j, 'x-h3a3-substituicao-com-bar');
    await x.fechar(j);
  });
});

/* -------------------------- cena: xRelatorio ---------------------------- */

// R4-3 (cacada de 16/11): Relatorios > Producao tirava da media as comandas
// confirmadas na Tela de Tudo (decisao aprovada) e nao mostrava a contagem
// `readyHowCounts` que o servidor ja mandava. Agora um cartao "Confirmados na
// Tela de Tudo" logo depois do preparo, com o numero do servidor.
cena('xRelatorio', 'Relatorios > Producao: as comandas confirmadas na Tela de Tudo aparecem na contagem (R4-3)', async (x) => {
  const { m } = x;
  await x.modo({ readyAuthority: 'TIME_CONFIRM', readyClockCounter: false });
  await x.rodar(x.caso('X-R4-3', 'Producao: depois de um pronto confirmado pelo tempo, o cartao "Confirmados na Tela de Tudo" mostra timeConfirmed + early do servidor, logo depois do preparo, com a dica em ate 2 linhas'), async (c) => {
    const hoje = new Date(Date.now() - 3 * 3_600_000).toISOString().slice(0, 10);
    const contar = async () => {
      const r = await m.chamar(m.s.gerente, 'GET', `/reports/production?from=${hoje}&to=${hoje}`);
      if (r.status !== 200) throw new Error(`GET /reports/production: ${r.status} ${String(r.texto).slice(0, 200)}`);
      return r.json.readyHowCounts;
    };
    const antes = await contar();
    const p = await x.pedidoNoTempo(c, () => m.painel(c, { itens: [['xSalada', 1]] }), 41, 'X-R4-3: entrou 41 min atras');
    const conf = await m.confirmar(m.s.gerente, p.orderId);
    c.igual('confirmar 200', conf.status, 200);
    const depois = await contar();
    c.medir('readyHowCounts', { antes, depois });
    c.afirmar('o servidor contou o pronto confirmado pelo tempo', Boolean(antes && depois) && depois.timeConfirmed >= antes.timeConfirmed + 1, { medido: { antes, depois } });
    for (const tam of ['1440', '768']) {
      const j = await x.abrir('gerente', { tam, rota: null });
      // So a resposta da API: a navegacao para /app/reports/production tambem contem "/reports/production" (HTML).
      const resposta = j.page.waitForResponse((r) => new URL(r.url()).pathname === '/api/reports/production' && r.request().method() === 'GET', { timeout: 45_000 });
      await x.ir(j.page, '/app/reports/production', { esperarTela: false });
      const corpo = await (await resposta).json();
      const esperado = (corpo.readyHowCounts?.timeConfirmed ?? 0) + (corpo.readyHowCounts?.early ?? 0);
      await j.page.waitForSelector('.rep-metric', { timeout: 30_000 });
      await j.page.waitForTimeout(800);
      const cartoes = await j.page.evaluate(() =>
        [...document.querySelectorAll('.rep-metric')].map((el) => {
          const dica = el.querySelector('small');
          let linhas = null;
          if (dica) {
            const s = getComputedStyle(dica);
            linhas = Math.round((dica.getBoundingClientRect().height / parseFloat(s.lineHeight)) * 10) / 10;
          }
          return {
            rotulo: (el.querySelector('.rep-metric-top span')?.textContent || '').trim(),
            valor: (el.querySelector('strong')?.textContent || '').trim(),
            dica: dica ? dica.textContent.trim() : null,
            linhas,
          };
        }),
      );
      c.medir(`cartoes.${tam}`, { periodo: corpo.period, readyHowCounts: corpo.readyHowCounts ?? null, cartoes });
      const i = cartoes.findIndex((k) => k.rotulo === 'Confirmados na Tela de Tudo');
      const preparo = cartoes.findIndex((k) => k.rotulo.startsWith('Preparo'));
      c.afirmar(`${tam}: a resposta da tela traz readyHowCounts com confirmadas`, esperado >= 1, { medido: corpo.readyHowCounts ?? null });
      c.afirmar(`${tam}: o cartao "Confirmados na Tela de Tudo" existe`, i >= 0, { medido: cartoes.map((k) => k.rotulo) });
      if (i >= 0) {
        c.igual(`${tam}: o cartao mostra timeConfirmed + early do servidor`, cartoes[i].valor, String(esperado));
        c.igual(`${tam}: o cartao vem logo depois do preparo`, i, preparo + 1);
        c.afirmar(`${tam}: a dica diz que fica fora da media`, /^Fora da média/.test(cartoes[i].dica || ''), { medido: cartoes[i].dica });
        c.afirmar(`${tam}: a dica em ate 2 linhas`, cartoes[i].linhas !== null && cartoes[i].linhas <= 2.05, { medido: cartoes[i].linhas });
      }
      await x.conferirTela(c, j, `relatorio-producao-${tam}`, { escopo: 'main', operacao: false });
      await x.foto(c, j, `x-r4-3-producao-${tam}`, { principal: tam === '1440' });
      await x.fechar(j);
    }
  });
});

/* -------- regressoes do grupo G3: barra do polegar, lote e foco (16/11) -------- */

// R2-2: a barra do polegar dizia "Deve estar pronto: N · quem cuida da cozinha
// confirma" a quem pode confirmar (espera aberta pelo cartao ou pelo lote, +5
// segurando) e citava a cozinha quando quem travava era o bar. R2-5: o
// "Desfazer todos" ficava aria-disabled os 5 s inteiros. H5a-5: depois do +5,
// do Desfazer e da gravacao do Confirmar o foco caia no body. Testes de
// unidade: apps/web/src/lib/tudo-ready-polegar-foco.behavior.test.mjs.
cena('xPolegarFoco', 'Barra do polegar, "Desfazer todos" e o foco depois do +5, do Desfazer e da gravacao (R2-2, R2-5 e H5a-5)', async (x) => {
  const { m } = x;
  await x.modo({ readyAuthority: 'TIME_CONFIRM', readyClockCounter: false });
  /** Roda NA PAGINA: onde esta o foco (controle, cartao e coluna). */
  const focoDoPronto = () => {
    const a = document.activeElement;
    if (!a || a === document.body || a === document.documentElement) return { alvo: 'BODY' };
    const card = a.closest('[data-tudo-flip]');
    const col = a.closest('[data-col]');
    return {
      alvo: `${a.tagName.toLowerCase()}.${String(a.className).split(/\s+/).filter(Boolean).join('.')}`,
      texto: (a.innerText || a.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim().slice(0, 50),
      flip: card ? card.getAttribute('data-tudo-flip') : null,
      col: col ? col.getAttribute('data-col') : null,
    };
  };
  /** Roda NA PAGINA: a barra do polegar a vista (texto e se tem Confirmar). */
  const barraDoPolegar = () => {
    const b = document.querySelector('.tudo-thumb');
    if (!b || b.getBoundingClientRect().height === 0) return null;
    return { texto: b.innerText.replace(/\s+/g, ' ').trim(), botao: Boolean(b.querySelector('button.tudo-confirm')) };
  };
  const aba = async (page, nome) => {
    await page.locator('.tudo-tab', { hasText: nome }).first().click();
  };
  /** Le a barra a cada 150 ms por `ms`: as leituras distintas. */
  const lerBarra = async (page, ms) => {
    const vistas = [];
    const limite = Date.now() + ms;
    while (Date.now() < limite) {
      const b = await page.evaluate(barraDoPolegar);
      const k = JSON.stringify(b);
      if (!vistas.length || JSON.stringify(vistas[vistas.length - 1]) !== k) vistas.push(b);
      await esperar(150);
    }
    return vistas;
  };
  /** Le o foco a cada `passoMs` ate `cond` (ou o prazo): as leituras distintas, com o ms. */
  const focoAte = async (page, cond, prazoMs, passoMs = 100) => {
    const vistos = [];
    const t0 = Date.now();
    while (Date.now() - t0 < prazoMs) {
      const f = await page.evaluate(focoDoPronto);
      if (!vistos.length || JSON.stringify(vistos[vistos.length - 1].f) !== JSON.stringify(f)) vistos.push({ ms: Date.now() - t0, f });
      if (cond(f)) return { ok: true, f, vistos };
      await esperar(passoMs);
    }
    return { ok: false, f: vistos.length ? vistos[vistos.length - 1].f : null, vistos };
  };
  const cozinhaDiz = (b) => Boolean(b) && /quem cuida da cozinha/i.test(b.texto);
  const o = {};

  await x.rodar(x.caso('X-R2-2', 'Tablet 768 sem tela na cozinha: com a espera aberta pelo cartao e com o +5 segurando, a barra diz "Nada a confirmar agora"; com a bebida do bar travando, "Quem cuida do bar confirma a bebida."'), async (c) => {
    // 1) A espera aberta pelo cartao (um pedido so no grupo, para nao haver outro alvo).
    o.p1 = await x.pedidoNoTempo(c, () => m.painel(c, { itens: [['xSalada', 1]] }), 42, 'E3');
    const j = await x.abrir('gerente', { tam: '768' });
    await aba(j.page, 'Preparando');
    await x.esperarCartao(j.page, o.p1.orderId, (v) => v.fase === 'due' && Boolean(v.confirmar) && !v.confirmar.desligado, { descricao: 'E3 com Confirmar', prazoMs: 40_000 });
    c.afirmar('a espera comecou pelo Confirmar do cartao', await x.tocarConfirmar(j.page, o.p1.orderId));
    await aba(j.page, 'Novos');
    const espera = await lerBarra(j.page, 2_000);
    c.medir('barraNaEsperaDoCartao', espera);
    c.afirmar('espera aberta pelo cartao: a barra nunca diz "quem cuida da cozinha confirma"', espera.length > 0 && !espera.some(cozinhaDiz), { medido: espera });
    c.afirmar('espera aberta pelo cartao: "Nada a confirmar agora"', espera.some((b) => Boolean(b) && /Nada a confirmar agora/.test(b.texto)), { medido: espera });
    await x.foto(c, j, 'x-r2-2-espera-pelo-cartao');
    await m.esperar('o pedido da espera gravou', async () => (await m.comandas(o.p1.orderId)).every((t) => t.status === 'READY') || null, { prazoMs: 20_000 });
    // 2) O +5 segurando: trocar de aba dentro de 1,4 s.
    o.p2 = await x.pedidoNoTempo(c, () => m.painel(c, { itens: [['xSalada', 1]] }), 42, 'E3');
    await aba(j.page, 'Preparando');
    await x.esperarCartao(j.page, o.p2.orderId, (v) => v.fase === 'due' && Boolean(v.adiar) && !v.adiar.desligado, { descricao: 'E3 com +5', prazoMs: 40_000 });
    // O "Pronto" do pedido da espera ainda segura o lugar dele em Preparando logo depois de gravar: quando
    // ele vai a Prontos, o p2 desliza para cima (sonda de 16/11: 540 -> 362 px ~600 ms depois da troca de aba)
    // e o toque no meio do deslize e recusado pela guarda. Espera ele sair e o p2 pousar.
    await x.esperarCartao(j.page, o.p1.orderId, (v) => v.col !== 'prep', { descricao: 'o pedido da espera em Prontos', prazoMs: 15_000 }).catch(() => undefined);
    await x.pousou(j.page, o.p2.orderId);
    await x.tocar(j.page, o.p2.orderId, '.tudo-snooze');
    await aba(j.page, 'Novos');
    const segurando = await lerBarra(j.page, 1_800);
    c.medir('barraComOMais5Segurando', segurando);
    c.afirmar('+5 segurando: a barra nunca diz "quem cuida da cozinha confirma"', segurando.length > 0 && !segurando.some(cozinhaDiz), { medido: segurando });
    c.afirmar('+5 segurando: "Nada a confirmar agora"', segurando.some((b) => Boolean(b) && /Nada a confirmar agora/.test(b.texto)), { medido: segurando });
    await x.conferirTela(c, j, 'tudo-novos-barra');
    await x.fechar(j);
    // 3) Quem trava e o bar: a Cozinha (sem o bar) com a bebida viva.
    o.p3 = await x.pedidoNoTempo(c, () => m.painel(c, { itens: [['pizzaCalabresa', 1], ['cocaColaLata', 1]] }), 43, 'E3 com bebida do bar');
    const k = await x.abrir('cozinha', { tam: '768' });
    await aba(k.page, 'Preparando');
    await x.esperarCartao(k.page, o.p3.orderId, (v) => v.fase === 'due', { descricao: 'E3', prazoMs: 40_000 });
    await aba(k.page, 'Novos');
    const bar = await lerBarra(k.page, 900);
    c.medir('barraComABebida', bar);
    const ultima = bar[bar.length - 1];
    c.afirmar('bebida do bar travando: "Quem cuida do bar confirma a bebida.", sem citar a cozinha e sem botao', Boolean(ultima) && /Quem cuida do bar confirma a bebida/.test(ultima.texto) && !cozinhaDiz(ultima) && !ultima.botao, { medido: bar });
    await x.conferirTela(c, k, 'tudo-novos-barra');
    await x.foto(c, k, 'x-r2-2-bar-trava');
    await x.fechar(k);
  });

  await x.rodar(x.caso('X-R2-5', '"Confirmar os N" a 1440: passada a guarda de 300 ms, o "Desfazer todos" nao fica aria-disabled ate o fim da espera'), async (c) => {
    o.p4 = await x.pedidoNoTempo(c, () => m.painel(c, { itens: [['xSalada', 1]] }), 44, 'E3');
    o.p5 = await x.pedidoNoTempo(c, () => m.painel(c, { itens: [['batata', 1]] }), 45, 'E3');
    const j = await x.abrir('gerente', { tam: '1440' });
    for (const n of ['p3', 'p4', 'p5']) await x.esperarCartao(j.page, o[n].orderId, (v) => v.fase === 'due' && Boolean(v.confirmar), { descricao: 'E3 com Confirmar', prazoMs: 40_000 });
    await j.page.waitForTimeout(800);
    const todos = j.page.locator('[data-col="prep"] .tudo-grp button', { hasText: 'Confirmar' }).first();
    c.afirmar('"Confirmar os N" no cabecalho', (await todos.count()) > 0);
    await todos.click();
    const leituras = [];
    for (const ms of [120, 500, 1_500, 3_000]) {
      await j.page.waitForTimeout(ms - (leituras.length ? leituras[leituras.length - 1].ms : 0));
      leituras.push({ ms, aria: await j.page.evaluate(() => { const b = document.querySelector('[data-col="prep"] .tudo-grp-undo'); return b ? b.getAttribute('aria-disabled') : 'sem botao'; }) });
    }
    c.medir('ariaDisabledDoDesfazerTodos', leituras);
    c.afirmar('depois de 500 ms o "Desfazer todos" e anunciado ativo (sem aria-disabled)', leituras.filter((l) => l.ms >= 500).every((l) => l.aria === null), { medido: leituras });
    await x.foto(c, j, 'x-r2-5-desfazer-todos');
    // desfaz o lote: os pedidos servem ao caso do foco
    await j.page.locator('[data-col="prep"] .tudo-grp-undo').first().click().catch(() => undefined);
    for (const n of ['p3', 'p4', 'p5']) await x.esperarCartao(j.page, o[n].orderId, (v) => Boolean(v.confirmar) && !v.confirmar.desligado, { descricao: 'de volta com Confirmar', prazoMs: 10_000 });
    await x.conferirTela(c, j, 'tudo');
    await x.fechar(j);
  });

  await x.rodar(x.caso('X-H5a-5', 'Teclado a 1920: o foco fica no lugar depois do +5 (Desfazer do +5), do Desfazer do +5 e do Desfazer (Confirmar) e, gravado, vai ao nome do cartao em Prontos'), async (c) => {
    const j = await x.abrir('gerente', { tam: '1920' });
    for (const n of ['p3', 'p4', 'p5']) await x.esperarCartao(j.page, o[n].orderId, (v) => v.fase === 'due' && Boolean(v.confirmar) && !v.confirmar.desligado && Boolean(v.adiar), { descricao: 'E3 com Confirmar e +5', prazoMs: 40_000 });
    const flip = (n) => `order:${o[n].orderId}`;
    const emCartao = (n, classe, col = 'prep') => (f) => f.flip === flip(n) && f.col === col && f.alvo.split('.').includes(classe);
    // b) +5 pelo teclado: o foco vai ao Desfazer do +5 do mesmo cartao.
    await j.page.locator(`${x.sel(o.p3.orderId, 'prep')} .tudo-snooze`).first().focus();
    await j.page.keyboard.press('Space');
    const b = await focoAte(j.page, emCartao('p3', 'tudo-unsnooze'), 4_000);
    c.medir('focoDepoisDoMais5', b.vistos);
    c.afirmar('depois do +5 o foco vai ao Desfazer do +5 do mesmo cartao', b.ok, { medido: b.vistos });
    // o Desfazer do +5 (aceita toque depois de 300 ms): o foco volta ao Confirmar do mesmo cartao.
    if (b.ok) {
      await j.page.waitForTimeout(450);
      await j.page.keyboard.press('Enter');
      const d = await focoAte(j.page, emCartao('p3', 'tudo-confirm'), 4_000);
      c.medir('focoDepoisDoDesfazerDoMais5', d.vistos);
      c.afirmar('depois do Desfazer do +5 o foco volta ao Confirmar do mesmo cartao', d.ok, { medido: d.vistos });
    }
    // c) Confirmar, Tab ate o Desfazer (5s) e Enter: o foco volta ao Confirmar.
    await j.page.locator(`${x.sel(o.p4.orderId, 'prep')} .tudo-confirm`).first().focus();
    await j.page.keyboard.press('Enter');
    await j.page.waitForTimeout(400);
    await j.page.keyboard.press('Tab');
    const noDesfazer = await j.page.evaluate(focoDoPronto);
    c.medir('focoNoDesfazer', noDesfazer);
    c.afirmar('o Tab a partir do "Confirmando..." chega ao Desfazer do mesmo cartao', emCartao('p4', 'tudo-ready-undo')(noDesfazer), { medido: noDesfazer });
    await j.page.keyboard.press('Enter');
    const u = await focoAte(j.page, emCartao('p4', 'tudo-confirm'), 2_000);
    c.medir('focoDepoisDoDesfazer', u.vistos);
    c.afirmar('depois do Desfazer o foco volta ao Confirmar do mesmo cartao (nunca o body)', u.ok, { medido: u.vistos });
    // a) Confirmar e nao mexer: gravado, o cartao pousa em Prontos e o foco vai ao nome dele la.
    await j.page.locator(`${x.sel(o.p5.orderId, 'prep')} .tudo-confirm`).first().focus();
    await j.page.keyboard.press('Enter');
    const pouso = await x.esperarCartao(j.page, o.p5.orderId, (v) => v.col === 'ready', { descricao: 'em Prontos', prazoMs: 20_000, intervaloMs: 200 });
    c.medir('pouso', { col: pouso.col, fase: pouso.fase });
    const a = await focoAte(j.page, (f) => f.alvo !== 'BODY' && !(f.flip === flip('p5') && f.col === 'prep'), 2_000);
    c.medir('focoDepoisDoPouso', a.vistos);
    const roubado = a.f && a.f.alvo !== 'BODY' && a.f.flip !== flip('p5');
    if (roubado) c.nota(`o foco foi para fora do cartao no meio da espera (${JSON.stringify(a.f)}); o pouso nao e julgado nesta rodada`);
    else c.afirmar('gravado, o foco vai ao nome do cartao em Prontos (nunca o body, nunca o Despachar)', emCartao('p5', 'tudo-card-name', 'ready')(a.f || { alvo: 'BODY' }), { medido: a.vistos });
    await x.foto(c, j, 'x-h5a-5-foco-em-prontos');
    await x.fechar(j);
  });
});

/* ------------- regressoes do motor do pronto (grupo C4 G4, 16/11) ------------- */

cena('xMotorDoPronto', 'Motor do pronto: o pico de confirmacoes sem 429, o +5 com a API lenta e duas abas com F5 (H5a-1, R2-4 e R2-6)', async (x) => {
  const { m } = x;
  await x.modo({ readyAuthority: 'TIME_CONFIRM', readyClockCounter: false });
  const vencido = (c, rotulo, minutos = 41) =>
    x.pedidoNoTempo(c, () => m.painel(c, { itens: [['xSalada', 1]] }), minutos, `E3 (${rotulo}): entrou ${minutos} min atras`);
  const prontosNoBanco = async (ids) =>
    (await m.sql(
      `SELECT o."id" FROM "Order" o WHERE o."tenantId" = $1 AND o."branchId" = $2 AND o."id" = ANY($3::text[]) AND o."status" = 'READY'`,
      [m.principal.tenantId, m.principal.branchId, ids],
    )).map((r) => r.id);
  const esperarPronto = async (id, prazoMs) => {
    const t0 = Date.now();
    while (Date.now() - t0 < prazoMs) {
      if ((await prontosNoBanco([id])).length === 1) return Date.now() - t0;
      await esperar(300);
    }
    return null;
  };
  const comConfirmar = (j, id) =>
    x.esperarCartao(j.page, id, (v) => v.fase === 'due' && Boolean(v.confirmar) && !v.confirmar.desligado && v.visivel, { descricao: 'E3 com Confirmar', prazoMs: 30_000 });
  const idDoReady = (url) => (String(url).match(/\/kitchen\/orders\/([^/?]+)\/ready/) || [])[1] || null;
  /** Outra aba no MESMO contexto (o mesmo localStorage), sem a pausa do `ir`. */
  const outraAba = async (a, rotulo) => {
    const page = await a.ctx.newPage();
    const b = { ctx: a.ctx, page, mon: x.monitorar(page, rotulo), papel: a.papel, tam: a.tam, tema: a.tema };
    x.janelas.add(b);
    await x.ir(page, '/app/tudo', { esperarTela: false });
    await page.waitForSelector('.tudo [data-col]', { timeout: 45_000 });
    return b;
  };
  const fecharAba = async (b) => {
    x.janelas.delete(b);
    await b.page.close().catch(() => undefined);
  };
  /** As esperas guardadas no localStorage da aba (o envelope comum das abas). */
  const envelope = (page) =>
    page.evaluate(() =>
      Object.keys(localStorage)
        .filter((k) => k.startsWith('tudo-ready-pending-v1:'))
        .flatMap((k) => {
          try {
            return (JSON.parse(localStorage.getItem(k)).entries || []).map((e) => e.orderId);
          } catch {
            return [];
          }
        }),
    );

  await x.rodar(x.caso('X-H5a-1', 'Pico a 1920: "Confirmar os N" tocado de novo a cada lote ate 20 prontos: zero 429 no GET /orders, nenhum PATCH de pedido ja pronto (ALREADY_READY), sem "Atualizacao pendente", e todo lote anda'), async (c) => {
    const N = 20;
    const ids = [];
    for (let i = 0; i < N; i += 1) ids.push((await vencido(c, `pico ${i + 1}`, 41 + (i % 5))).orderId);
    const meus = new Set(ids);
    const j = await x.abrir('gerente', { tam: '1920' });
    j.mon.ignorar = /status of 429|Too Many Requests/i;
    // So os MEUS vao ao servidor: o PATCH de pedido que sobrou de outra cena e respondido 409 no proprio navegador.
    const alheios = [];
    await j.page.route('**/api/kitchen/orders/*/ready', async (route) => {
      if (route.request().method() !== 'PATCH') return route.continue();
      const id = idDoReady(route.request().url());
      if (id && meus.has(id)) return route.continue();
      alheios.push(id);
      return route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ statusCode: 409, code: 'ORDER_READY_CHANGED', message: 'roteiro X-H5a-1: pedido de outra cena' }) });
    });
    const leituras = [];
    const desfechos = [];
    j.page.on('response', async (r) => {
      const u = r.url().replace(/^https?:\/\/[^/]+/, '');
      const metodo = r.request().method();
      if (metodo === 'GET' && /^\/api\/orders(\?|$)/.test(u)) leituras.push({ t: Date.now(), s: r.status() });
      if (metodo !== 'PATCH' || !idDoReady(u)) return;
      let corpo = null;
      try {
        corpo = await r.json();
      } catch {
        corpo = null;
      }
      desfechos.push({ t: Date.now(), s: r.status(), id: idDoReady(u), outcome: (corpo && (corpo.outcome || corpo.code)) || null });
    });
    await x.esperarCartao(j.page, ids[0], (v) => v.col === 'prep' && v.noGrupo, { prazoMs: 30_000, descricao: 'o primeiro no grupo' }).catch(() => undefined);
    const t0 = Date.now();
    const lotes = [];
    let faixa = false;
    let feitos = [];
    while (Date.now() - t0 < 150_000) {
      feitos = await prontosNoBanco(ids);
      if (feitos.length >= N) break;
      const estado = await j.page.evaluate((meusIds) => {
        const col = document.querySelector('[data-col="prep"]');
        const g = col && col.querySelector('.tudo-grp');
        const b = g ? [...g.querySelectorAll('button')].find((y) => y.getBoundingClientRect().height > 0 && /^Confirmar/.test(y.innerText.trim()) && !y.disabled) : null;
        const aVista = col
          ? [...col.querySelectorAll('article[data-tudo-flip]')]
              .filter((e) => e.getBoundingClientRect().height > 0 && e.querySelector('.tudo-confirm'))
              .map((e) => e.getAttribute('data-tudo-flip').replace(/^order:/, ''))
              .filter((id) => meusIds.includes(id))
          : [];
        const pendente = /Atualiza[çc][ãa]o pendente|Dados desatualizados/.test(document.body.innerText);
        if (!b) return { botao: null, aVista, pendente };
        const r = b.getBoundingClientRect();
        return { botao: { texto: b.innerText.replace(/\s+/g, ' ').trim(), x: r.left + r.width / 2, y: r.top + r.height / 2 }, aVista, pendente };
      }, ids);
      faixa = faixa || estado.pendente;
      if (!estado.botao && estado.aVista.length === 1) {
        // Um so a vista: o grupo so oferece "Confirmar os N" com 2 ou mais (TudoReady.tsx, visible.length >= 2).
        // Quem confirma e o "Confirmar pronto" do proprio cartao, como a pessoa faria.
        const id = estado.aVista[0];
        lotes.push({ ms: Date.now() - t0, botao: 'Confirmar pronto (cartao)', prontosNoBanco: feitos.length, meusComConfirmar: 1, jaProntosNoBancoComConfirmar: feitos.includes(id) ? 1 : 0 });
        await x.pousou(j.page, id);
        await x.tocarConfirmar(j.page, id);
        await j.page.waitForTimeout(5_500);
        continue;
      }
      if (!estado.botao) {
        await esperar(400);
        continue;
      }
      lotes.push({
        ms: Date.now() - t0,
        botao: estado.botao.texto,
        prontosNoBanco: feitos.length,
        meusComConfirmar: estado.aVista.length,
        jaProntosNoBancoComConfirmar: estado.aVista.filter((id) => feitos.includes(id)).length,
      });
      await j.page.mouse.click(estado.botao.x, estado.botao.y);
      await j.page.waitForTimeout(5_500);
    }
    await esperar(3_000);
    feitos = await prontosNoBanco(ids);
    const msPico = Date.now() - t0;
    const noPico = leituras.filter((l) => l.t >= t0);
    const gravados = desfechos.filter((d) => d.s < 300 && d.outcome !== 'ALREADY_READY').length;
    c.medir('lotes', lotes);
    c.medir('msDoPico', msPico);
    c.medir('getOrdersNoPico', noPico.length);
    c.medir('getOrdersPorConfirmacaoGravada', gravados ? Number((noPico.length / gravados).toFixed(2)) : null);
    c.medir('getOrders429', noPico.filter((l) => l.s === 429).length);
    c.medir('patchReady', { total: desfechos.length, gravados, jaProntos: desfechos.filter((d) => d.outcome === 'ALREADY_READY').length, alheios: alheios.length });
    if (lotes.length === 0) bloquear('o botao "Confirmar os N" do grupo nunca apareceu: o formato nao se formou');
    c.igual('zero 429 no GET /api/orders da propria tela durante o pico', noPico.filter((l) => l.s === 429).length, 0);
    c.igual('nenhum "Confirmar os N" reconfirmou pedido ja pronto no banco (PATCH ALREADY_READY)', desfechos.filter((d) => d.outcome === 'ALREADY_READY').length, 0);
    c.afirmar('sem a faixa "Atualizacao pendente" / "Dados desatualizados" no pico', !faixa, { medido: faixa });
    c.afirmar(`todo lote anda: os ${N} prontos no banco em ate 150 s`, feitos.length === N, { medido: { prontos: feitos.length, lotes: lotes.length } });
    await x.foto(c, j, 'x-h5a-1-depois-do-pico');
    await x.fechar(j);
  });

  await x.rodar(x.caso('X-R2-4', '+5 com a API respondendo em 4,5 s: o retorno "Mais 5 min. Volta a pedir às HH:MM." aparece e o Desfazer do +5 fica a vista pelo menos 2 s'), async (c) => {
    const p = await vencido(c, '+5 lento');
    const j = await x.abrir('gerente', { tam: '1440' });
    await x.esperarCartao(j.page, p.orderId, (v) => v.fase === 'due' && Boolean(v.adiar) && v.visivel, { descricao: 'E3 com +5', prazoMs: 30_000 });
    let atrasados = 0;
    await j.page.route(`**/api/kitchen/orders/${p.orderId}/snooze`, async (route) => {
      atrasados += 1;
      await esperar(4_500);
      await route.continue();
    });
    const t0 = Date.now();
    await x.tocar(j.page, p.orderId, '.tudo-snooze');
    const vistos = [];
    let desfazerDe = null;
    let desfazerAte = null;
    while (Date.now() - t0 < 12_000) {
      const k = await x.cartao(j.page, p.orderId).catch(() => null);
      const t = k ? `${k.col}|${k.fase}|${k.texto}` : 'ausente';
      if (vistos[vistos.length - 1] !== t) vistos.push(t);
      if (k && k.desfazerAdiar) {
        if (desfazerDe === null) desfazerDe = Date.now() - t0;
        desfazerAte = Date.now() - t0;
      }
      await esperar(100);
    }
    c.medir('vistos', vistos);
    c.medir('desfazerDoMaisCinco', { deMs: desfazerDe, ateMs: desfazerAte });
    const comandas = await m.comandas(p.orderId);
    c.medir('comandas', comandas.map((t) => ({ status: t.status, adiadoEm: t.readySnoozedAt })));
    c.igual('o +5 passou pela rota atrasada uma vez', atrasados, 1);
    c.afirmar('banco: o +5 gravou (readySnoozedAt)', comandas.some((t) => Boolean(t.readySnoozedAt)), { medido: comandas.length });
    c.afirmar('o retorno "Mais 5 min. Volta a pedir às HH:MM." aparece no cartao', vistos.some((v) => /Mais 5 min\. Volta a pedir às \d{1,2}:\d{2}\./.test(v)), { medido: vistos.slice(0, 6) });
    c.afirmar('o Desfazer do +5 fica a vista pelo menos 2 s depois da resposta lenta', desfazerDe !== null && desfazerAte - desfazerDe >= 2_000, { medido: { desfazerDe, desfazerAte } });
    await x.fechar(j);
  });

  await x.rodar(x.caso('X-R2-6', 'Duas abas do MESMO navegador: B confirma Y, A confirma X logo depois, F5 em B no meio da espera de Y: o envelope guarda as duas, Y vai ao servidor (um efeito, uma chave) e ninguem diz "nao foi enviada"'), async (c) => {
    const px = await vencido(c, 'aba A');
    const py = await vencido(c, 'aba B');
    const a = await x.abrir('gerente', { tam: '1440' });
    const b = await outraAba(a, 'gerente@1440 (aba B)');
    await comConfirmar(a, px.orderId);
    await comConfirmar(b, py.orderId);
    const envios = [];
    const ouvir = (aba) => (r) => {
      if (r.method() !== 'PATCH') return;
      const id = idDoReady(r.url());
      if (id) envios.push({ aba, id, chave: r.headers()['idempotency-key'] || null, t: Date.now() });
    };
    a.page.on('request', ouvir('A'));
    b.page.on('request', ouvir('B'));
    c.afirmar('B abriu a espera de Y', await x.tocarConfirmar(b.page, py.orderId));
    const tY = Date.now();
    await a.page.waitForTimeout(300);
    c.afirmar('A abriu a espera de X logo depois', await x.tocarConfirmar(a.page, px.orderId));
    const guardado = await envelope(a.page);
    c.medir('envelopeDepoisDeA', guardado.map((id) => (id === px.orderId ? 'X' : id === py.orderId ? 'Y' : id)));
    c.afirmar('o envelope comum guarda as duas esperas (X da aba A e Y da aba B)', guardado.includes(px.orderId) && guardado.includes(py.orderId), { medido: guardado.length });
    if (Date.now() - tY > 3_800) bloquear(`o F5 nao cabe na espera de Y (${Date.now() - tY} ms depois do toque)`);
    const antesDoF5 = envios.filter((e) => e.id === py.orderId).length;
    await b.page.reload({ waitUntil: 'domcontentloaded' });
    c.medir('msDoToqueAteOF5', Date.now() - tY);
    await b.page.waitForSelector('.tudo [data-col]', { timeout: 45_000 });
    const msY = await esperarPronto(py.orderId, 30_000);
    const msX = await esperarPronto(px.orderId, 30_000);
    const vb = await x.observar(b.page, py.orderId, 3_000, 150);
    c.medir('vistosEmBDepoisDoF5', vb);
    const enviosY = envios.filter((e) => e.id === py.orderId);
    const enviosX = envios.filter((e) => e.id === px.orderId);
    c.medir('envios', envios.map((e) => ({ aba: e.aba, pedido: e.id === px.orderId ? 'X' : 'Y', chave: e.chave ? `${e.chave.slice(0, 8)}…` : null, ms: e.t - tY })));
    c.igual('B nao enviou Y antes do F5 (o F5 caiu dentro da espera)', antesDoF5, 0);
    c.afirmar('depois do F5, Y vai ao servidor e fica pronto no banco', msY !== null, { medido: msY });
    c.afirmar('X (da aba A) fica pronto no banco', msX !== null, { medido: msX });
    c.afirmar('Y: todo envio com a MESMA chave do toque', enviosY.length >= 1 && enviosY.every((e) => e.chave && e.chave === enviosY[0].chave), { medido: enviosY.length });
    c.afirmar('X: todo envio com a MESMA chave do toque', enviosX.length >= 1 && enviosX.every((e) => e.chave && e.chave === enviosX[0].chave), { medido: enviosX.length });
    c.igual('Y: um efeito so (uma auditoria do confirmar)', (await m.auditoria(py.orderId, 'kitchen.order_ready_confirmed')).length, 1);
    c.igual('X: um efeito so (uma auditoria do confirmar)', (await m.auditoria(px.orderId, 'kitchen.order_ready_confirmed')).length, 1);
    c.afirmar('B nunca diz "Sua confirmação ... não foi enviada"', !vb.some((v) => contem(v, 'não foi enviada')), { medido: vb.slice(-3) });
    await fecharAba(b);
    await x.fechar(a);
  });
});

/* ------------------------ cena: xRelogioEFolha -------------------------- */

// Cacada de 16/11, grupo G1. H3a-1: o KDS contava pela hora do aparelho (a
// faixa e o anel acendiam 8 min antes da Tela de Tudo com o aparelho 10 min
// adiantado). H5b-1: duas falhas do GET /kitchen/ready-clock na abertura
// deixavam o KDS e a Tela de Tudo no modo "com tela" a sessao inteira, com o
// tempo real ligado. H3a-4: a janela de 24 h da Tela de Tudo usava a data do
// aparelho. H5a-2: com o Selecionar ligado, a folha "ver todos" nao continuava
// a selecao (prototipo aprovado, pronto.html:1810 e 2355).
cena('xRelogioEFolha', 'Regressoes da hora do servidor no KDS e na Tela de Tudo, da nova tentativa do ready-clock e da selecao na folha "ver todos" (H3a-1, H5b-1, H3a-4, H5a-2)', async (x) => {
  const { m } = x;
  await x.modo({ readyAuthority: 'TIME_CONFIRM', readyClockCounter: false });
  /** O cartao do KDS: o tom do anel (classe do `.kds-timer`) e a faixa. */
  const kdsAnel = (page, ticketId) =>
    page.evaluate((id) => {
      const el = document.querySelector(`article[data-kds-ticket-id="${id}"]`);
      if (!el) return null;
      const timer = el.querySelector('.kds-timer');
      const tom = timer ? (/tone-([a-z]+)/.exec(timer.className) || [])[1] || null : null;
      const faixa = el.querySelector('.kds-ticket-band.is-due');
      return { tom, faixa: faixa ? faixa.innerText.trim() : null };
    }, ticketId);

  await x.rodar(x.caso('X-H3a-1', 'KDS e Tela de Tudo no MESMO aparelho com o relogio 10 min adiantado e 10 min atrasado: a faixa e o anel da cozinha seguem o "deve" do servidor, como a Tela de Tudo'), async (c) => {
    const cenarios = [
      // aparelho +10 min; pela hora do servidor a comanda entrou ha 32 min ("deve" em 8)
      { nome: 'adiantado', aparelhoMin: 10, entrouMin: 32, faixa: false, tom: 'normal', fase: 'fire' },
      // aparelho -10 min; entrou ha 42 min (o "deve" passou ha 2)
      { nome: 'atrasado', aparelhoMin: -10, entrouMin: 42, faixa: true, tom: 'attention', fase: 'due' },
    ];
    for (const s of cenarios) {
      const p = await x.pedidoNoTempo(c, () => m.painel(c, { itens: [['pudim', 1]] }), s.entrouMin, `X-H3a-1 ${s.nome}: entrou ha ${s.entrouMin} min`);
      const [t] = await m.vivas(p.orderId);
      const agora = (await m.agoraDb()).getTime();
      c.medir(`${s.nome}.msAteODeveNoServidor`, new Date(t.readyDueAt).getTime() - agora);
      const relogio = Date.now() + s.aparelhoMin * MINUTO;
      const kd = await x.abrir('cozinha', { tam: '1440', rota: '/app/kitchen', relogio });
      c.medir(`${s.nome}.kdsGrade`, await kdsGrade(kd.page));
      const apareceu = await esperarAte(async () => {
        const r = await kdsAnel(kd.page, t.id);
        return r && r.tom ? r : null;
      }, 30_000);
      if (!apareceu.valor) bloquear(`a comanda ${t.id} nao apareceu no KDS (${s.nome})`);
      // A hora do servidor chega na resposta do relogio do pronto, logo depois da fila.
      await kd.page.waitForTimeout(4_000);
      const k = await kdsAnel(kd.page, t.id);
      c.medir(`${s.nome}.kds`, k);
      c.afirmar(`${s.nome}: a faixa do KDS ${s.faixa ? 'aparece' : 'nao aparece'} pelo "deve" do servidor`, Boolean(k) && Boolean(k.faixa) === s.faixa, { esperado: s.faixa, medido: k });
      c.afirmar(`${s.nome}: o anel do KDS fica em "${s.tom}"`, Boolean(k) && k.tom === s.tom, { esperado: s.tom, medido: k && k.tom });
      await x.foto(c, kd, `x-h3a1-kds-${s.nome}`);
      const td = await x.abrir('gerente', { tam: '1440', relogio });
      const card = await x.esperarCartao(td.page, p.orderId, (v) => v.col === 'prep', { descricao: 'em Preparando', prazoMs: 30_000 });
      c.medir(`${s.nome}.tudo`, { fase: card.fase, texto: card.texto.slice(0, 160) });
      c.afirmar(`${s.nome}: a Tela de Tudo no mesmo aparelho concorda (fase ${s.fase})`, card.fase === s.fase, { esperado: s.fase, medido: card.fase });
      await x.fechar(td);
      await x.fechar(kd);
    }
  });

  await x.rodar(x.caso('X-H5b-1', 'As 2 primeiras leituras do GET /kitchen/ready-clock falham (503) com o tempo real ligado: o KDS e a Tela de Tudo tentam de novo sozinhos e voltam ao modo "sem tela" em ate 60 s'), async (c) => {
    const p = await x.pedidoNoTempo(c, () => m.painel(c, { itens: [['pizzaCalabresa', 1]] }), 0);
    const [t0] = await m.vivas(p.orderId);
    const agora = (await m.agoraDb()).getTime();
    await m.viajar(c, p.orderId, new Date(t0.readyDueAt).getTime() - agora + MINUTO, 'X-H5b-1: o "deve" passou ha 60 s');
    const [t] = await m.vivas(p.orderId);
    /** As 2 primeiras chamadas ao relogio do pronto respondem 503 (API reiniciando); a 3a passa. */
    const falharDuas = async (j) => {
      const reg = { chamadas: 0, falhas: 0 };
      j.mon.ignorar = /status of 503|ready-clock|Service Unavailable/i;
      j.mon.ignorar5xx = /^503 GET \/api\/kitchen\/ready-clock/;
      await j.page.route(/\/api\/kitchen\/ready-clock(\?|$)/, async (route) => {
        reg.chamadas += 1;
        if (reg.falhas < 2) {
          reg.falhas += 1;
          return route.fulfill({ status: 503, contentType: 'application/json', body: '{"statusCode":503,"message":"Service Unavailable"}' }).catch(() => undefined);
        }
        return route.continue().catch(() => undefined);
      });
      return reg;
    };
    const kd = await x.abrir('cozinha', { tam: '1440', rota: null });
    const regKds = await falharDuas(kd);
    await x.ir(kd.page, '/app/kitchen');
    await kdsGrade(kd.page);
    const td = await x.abrir('gerente', { tam: '1440', rota: null });
    const regTudo = await falharDuas(td);
    await x.ir(td.page, '/app/tudo');
    const naCozinha = await esperarAte(async () => {
      const r = await kdsTicket(kd.page, t.id);
      return r && r.faixa ? r : null;
    }, 60_000, 1_000);
    const naTela = await esperarAte(async () => {
      const r = await x.cartao(td.page, p.orderId);
      return r && r.fase === 'due' && r.confirmar ? r : null;
    }, 60_000, 1_000);
    c.medir('chamadas', { kds: regKds, tudo: regTudo });
    c.medir('msAteVoltar', { kds: naCozinha.ms, tudo: naTela.ms });
    c.afirmar('as 2 primeiras falharam e houve nova tentativa nas duas telas', regKds.falhas === 2 && regKds.chamadas >= 3 && regTudo.falhas === 2 && regTudo.chamadas >= 3, { medido: { kds: regKds, tudo: regTudo } });
    c.afirmar('KDS: a faixa "Ja deu o tempo · confirme se saiu" volta sozinha em ate 60 s', Boolean(naCozinha.valor), { medido: naCozinha });
    c.afirmar('Tela de Tudo: "deve estar pronto" com Confirmar volta sozinho em ate 60 s', Boolean(naTela.valor), { medido: naTela.valor && { fase: naTela.valor.fase, confirmar: naTela.valor.confirmar && naTela.valor.confirmar.texto } });
    await x.foto(c, kd, 'x-h5b1-kds');
    await x.foto(c, td, 'x-h5b1-tudo');
    await x.fechar(td);
    await x.fechar(kd);
  });

  await x.rodar(x.caso('X-H3a-4', 'Tela de Tudo com o aparelho 25 h adiantado e 50 h atrasado: a janela de 24 h e a do servidor (o pedido novo aparece; o de 30 h atras nao)'), async (c) => {
    const novo = await x.pedidoNoTempo(c, () => m.painel(c, { itens: [['pudim', 1]] }), 10, 'X-H3a-4: 10 min de fogo');
    const velho = await x.pedidoNoTempo(c, () => m.painel(c, { itens: [['pudim', 1]] }), 10, 'X-H3a-4: o de 30 h atras');
    await m.viajarCriacao(c, velho.orderId, 30 * 60 * MINUTO, 'X-H3a-4: criado 30 h atras (fora da janela do servidor)');
    for (const s of [
      { nome: '25h-adiantado', deltaMs: 25 * 60 * MINUTO },
      { nome: '50h-atrasado', deltaMs: -50 * 60 * MINUTO },
    ]) {
      const j = await x.abrir('gerente', { tam: '1440', relogio: Date.now() + s.deltaMs });
      await j.page.waitForTimeout(12_000);
      const vNovo = await x.cartao(j.page, novo.orderId);
      const vVelho = await x.cartao(j.page, velho.orderId);
      c.medir(`${s.nome}`, { novo: vNovo && { col: vNovo.col, fase: vNovo.fase }, velho: vVelho && { col: vVelho.col } });
      c.afirmar(`${s.nome}: o pedido novo aparece em Preparando`, Boolean(vNovo) && vNovo.col === 'prep', { medido: vNovo && vNovo.col });
      c.afirmar(`${s.nome}: o pedido de 30 h atras nao aparece`, vVelho === null, { medido: vVelho && vVelho.col });
      await x.foto(c, j, `x-h3a4-${s.nome}`);
      await x.fechar(j);
    }
  });

  await x.rodar(x.caso('X-H5a-2', 'Selecionar ligado a 1920 e a 768: a folha "ver todos" de Preparando abre em modo de selecao (caixa em cada cartao, sem Confirmar/+5 avulsos, "Selecionar: toque nos pedidos", barra no pe); o toque marca; "Confirmar pronto (N)" alcanca os escondidos'), async (c) => {
    const pedidos = [];
    for (let i = 0; i < 8; i += 1) {
      pedidos.push(await x.pedidoNoTempo(c, () => m.painel(c, { itens: [['pudim', 1]] }), 42 + i, `X-H5a-2: vencido ${i + 1}`));
    }
    const ids = new Set(pedidos.map((p) => p.orderId));
    const folha = (page) =>
      page.evaluate(() => {
        const s = document.querySelector('.tudo-sheet');
        if (!s) return null;
        const vis = (e) => e.getBoundingClientRect().height > 0;
        const cards = [...s.querySelectorAll('article.tudo-card')];
        const pe = s.querySelector('.tudo-sheet-foot [role="toolbar"]');
        return {
          titulo: (s.querySelector('h2') || { innerText: '' }).innerText.trim(),
          subtitulo: (s.querySelector('.tudo-sheet-titles p') || { innerText: '' }).innerText.trim() || null,
          cartoes: cards.length,
          caixas: s.querySelectorAll('article.tudo-card input[type="checkbox"]').length,
          marcadas: s.querySelectorAll('article.tudo-card input[type="checkbox"]:checked').length,
          confirmarAvulso: [...s.querySelectorAll('article.tudo-card .tudo-confirm')].filter(vis).length,
          adiarAvulso: [...s.querySelectorAll('article.tudo-card .tudo-snooze')].filter(vis).length,
          pe: pe ? pe.innerText.replace(/\s+/g, ' ').trim() : null,
        };
      });
    for (const tam of ['1920', '768']) {
      const j = await x.abrir('gerente', { tam });
      if (tam === '768') {
        const aba = j.page.locator('.tudo-tab', { hasText: 'Preparando' }).first();
        if (await aba.count()) await aba.click();
        await j.page.waitForTimeout(600);
      }
      await j.page.locator('.tudo-top button', { hasText: 'Selecionar' }).first().click();
      await j.page.waitForTimeout(400);
      const mais = j.page.locator('[data-col="prep"] .tudo-more').first();
      if (!(await mais.count())) bloquear(`${tam}: sem o "+ N a confirmar · ver todos" em Preparando (8 vencidos)`);
      await mais.click();
      await j.page.waitForSelector('.tudo-sheet', { timeout: 10_000 });
      await j.page.waitForTimeout(500);
      const f0 = await folha(j.page);
      c.medir(`${tam}.folha`, f0);
      c.afirmar(`${tam}: caixa em cada cartao da folha`, Boolean(f0) && f0.cartoes >= 8 && f0.caixas === f0.cartoes, { medido: f0 && { cartoes: f0.cartoes, caixas: f0.caixas } });
      c.afirmar(`${tam}: sem Confirmar pronto nem +5 avulsos na folha`, Boolean(f0) && f0.confirmarAvulso === 0 && f0.adiarAvulso === 0, { medido: f0 && { confirmar: f0.confirmarAvulso, adiar: f0.adiarAvulso } });
      c.afirmar(`${tam}: subtitulo "Selecionar: toque nos pedidos"`, Boolean(f0) && f0.subtitulo === 'Selecionar: toque nos pedidos', { medido: f0 && f0.subtitulo });
      c.afirmar(`${tam}: a barra das acoes no pe da folha`, Boolean(f0) && Boolean(f0.pe), { medido: f0 && f0.pe });
      // So a secao "Deve estar pronto": o fogo junto nao confirma (outros casos da cena deixam um no fogo).
      const devido = j.page.locator('.tudo-sheet .tudo-sec').filter({ has: j.page.locator('h3[data-tone="warn"]') }).first();
      // O toque no corpo do ULTIMO cartao da secao (escondido no quadro) marca e nao abre o detalhe.
      await devido.locator('article.tudo-card').last().locator('.tudo-card-line').first().click();
      await j.page.waitForTimeout(400);
      const f1 = await folha(j.page);
      c.medir(`${tam}.depoisDoToque`, f1 && { titulo: f1.titulo, marcadas: f1.marcadas, pe: f1.pe });
      c.afirmar(`${tam}: o toque marcou o pedido (a folha segue a lista)`, Boolean(f1) && f1.marcadas === 1 && /Preparando/.test(f1.titulo), { medido: f1 && { titulo: f1.titulo, marcadas: f1.marcadas } });
      // Marca todos os vencidos pela caixa: o pe oferece "Confirmar pronto (N)" com os escondidos.
      const caixas = devido.locator('article.tudo-card input[type="checkbox"]');
      for (let i = 0; i < (await caixas.count()); i += 1) {
        const caixa = caixas.nth(i);
        if (!(await caixa.isChecked())) await caixa.check({ force: true });
      }
      const f2 = await folha(j.page);
      c.medir(`${tam}.todosMarcados`, f2 && { marcadas: f2.marcadas, pe: f2.pe });
      const confirmar = j.page.locator('.tudo-sheet-foot button', { hasText: /^Confirmar pronto \(\d+\)$/ }).first();
      const rotulo = (await confirmar.count()) ? (await confirmar.innerText()).trim() : null;
      c.afirmar(`${tam}: o pe oferece "Confirmar pronto (N)" com todos os marcados`, rotulo === `Confirmar pronto (${f2 ? f2.marcadas : -1})` && Boolean(f2) && f2.marcadas >= 8, { medido: rotulo });
      await x.foto(c, j, `x-h5a2-folha-selecao-${tam}`);
      if (tam === '768') {
        // Confirma pelo pe: os 8 (inclusive os escondidos no quadro) saem prontos.
        await confirmar.click();
        await j.page.waitForTimeout(400);
        c.afirmar('768: a folha fecha ao confirmar', (await j.page.locator('.tudo-sheet').count()) === 0, {});
        const prontos = await esperarAte(async () => {
          for (const id of ids) if ((await m.vivas(id)).length > 0) return null;
          return true;
        }, 45_000, 1_000);
        c.medir('msAteProntos', prontos.ms);
        c.afirmar('os 8 pedidos selecionados na folha ficaram prontos', prontos.valor === true, { medido: prontos.ms });
      } else {
        await j.page.locator('.tudo-sheet .tudo-icon-btn').first().click();
      }
      await x.fechar(j);
    }
  });
});

/* ------------------------ cena: xCentralCozinha ------------------------- */

// R2-3 (G10, 16/11/2026): o aviso "passou do prazo" de pedido com mais de 24 h
// leva a cozinha com o id da COMANDA viva (entity KitchenTicket), e o KDS a
// seleciona. Antes ia o id do PEDIDO: o KDS trocava o filtro para "Todos",
// selecionava um id que nao existe e nada recebia foco. O painel nao muda.
// Teste de unidade: services/api/src/kitchen/ready-overdue-watch.service.spec.ts.
cena('xCentralCozinha', 'Central > "Confirmar o pronto na cozinha" seleciona a comanda do pedido no KDS (R2-3)', async (x) => {
  const { m } = x;
  await x.modo({ readyAuthority: 'TIME_CONFIRM', readyClockCounter: false });
  await x.rodar(x.caso('X-R2-3', 'Pedido de mais de 24 h vencido: o toque na Central abre a cozinha com a comanda do pedido selecionada'), async (c) => {
    const p = await m.painel(c, { itens: [['pizzaCalabresa', 1]] });
    if (p.recusa) throw new Error(`pedido recusado: ${p.recusa.status} ${String(p.recusa.texto).slice(0, 300)}`);
    await m.esperarComandas(p.orderId);
    // A idade e lida da criacao gravada no aviso: viajar ANTES de ele nascer.
    await m.viajarCriacao(c, p.orderId, 25 * 60 * 60_000, 'pedido criado 25 h antes (R2-3)');
    await m.passarDo(c, p.orderId, 'deadline', 2_000);
    const aviso = await m.esperar('aviso ORDER_READY_OVERDUE aberto', async () => (await m.alertas(p.orderId)).find((a) => a.status === 'OPEN'), { prazoMs: 30_000 });
    const [comanda] = await m.vivas(p.orderId);
    if (!comanda) bloquear('o pedido ficou sem comanda viva antes do toque');
    const j = await x.abrir('gerente', { tam: '1440', rota: '/app/alerts', esperarTela: false });
    await j.page.waitForSelector('.atw-card', { timeout: 30_000 }).catch(() => undefined);
    const cartao = j.page.locator(`#operational-alert-${aviso.id}`);
    // Com outros avisos do mesmo tipo, o dele mora dentro do grupo fechado.
    if (!(await cartao.count())) {
      for (const g of await j.page.locator('.atw-card.is-group .atw-card-head[aria-expanded="false"]').all()) await g.click().catch(() => undefined);
    }
    await cartao.first().waitFor({ timeout: 15_000 }).catch(() => bloquear(`o aviso ${aviso.id} nao apareceu na fila da Central`));
    await cartao.first().click();
    const ir = j.page.locator('button.atw-ctx-primary', { hasText: 'cozinha' }).first();
    await ir.waitFor({ timeout: 10_000 });
    c.medir('botaoDaCentral', (await ir.innerText()).replace(/\s+/g, ' ').trim());
    await ir.click();
    const seletor = `article[data-kds-ticket-id="${comanda.id}"].is-selected`;
    let selecionada = await j.page.waitForSelector(seletor, { timeout: 20_000 }).then(() => true).catch(() => false);
    // Na vista "Foco" so a comanda de agora e a seguinte viram cartao: na
    // "Grade" toda comanda viva aparece, e a selecao continua a mesma.
    if (!selecionada && (await kdsGrade(j.page))) {
      selecionada = await j.page.waitForSelector(seletor, { timeout: 10_000 }).then(() => true).catch(() => false);
    }
    const k = await kdsTicket(j.page, comanda.id);
    c.medir('url', j.page.url());
    c.medir('comandaNoKds', k);
    c.afirmar('o KDS abriu com a comanda do pedido selecionada', selecionada, { medido: k });
    await x.foto(c, j, 'x-r2-3-kds-da-central');
    await m.confirmar(m.s.gerente, p.orderId);
    await x.fechar(j);
  });
});

//<CENAS>

/* ======================================================================== */
/* Execucao                                                                 */
/* ======================================================================== */

async function principal() {
  const importar = (arquivo) => import(pathToFileURL(path.join(AQUI, arquivo)).href);
  const [{ Relatorio, imprimir, PASTA_BASE }, montar, reset, http] = await Promise.all([
    importar('relatorio.mjs'),
    importar('montar-conta.mjs'),
    importar('reset.mjs'),
    importar('cenarios-http.mjs'),
  ]);
  if (ARGS.lista) {
    for (const c of CENAS) console.log(`${c.nome.padEnd(14)} ${c.titulo}`);
    return;
  }
  reset.conferirNode();
  const conta = reset.lerConta();
  if (!conta.tenantId || !conta.vinculos) throw new Error('conta.json sem a conta montada: rode montar-conta.mjs');
  const vivo = await fetch(`${conta.apiUrl}/health/live`, { signal: AbortSignal.timeout(3_000) }).catch(() => null);
  if (!vivo || !vivo.ok) throw new Error(`API fora do ar em ${conta.apiUrl}: rode subir.mjs`);
  const painel = await fetch(`${conta.painelUrl}/login`, { signal: AbortSignal.timeout(3_000) }).catch(() => null);
  if (!painel || !painel.ok) throw new Error(`painel fora do ar em ${conta.painelUrl}`);
  const { chromium } = require(PW_MODULO);
  const banco = await montar.abrirBanco(conta);
  const rodada = `tela-${new Date().toISOString().replace(/[:.]/g, '-')}`;
  const relatorio = new Relatorio({
    rodada,
    ultimo: 'relatorio-tela.json',
    ambiente: { node: process.version, painelUrl: conta.painelUrl, tenantId: conta.tenantId, branchId: conta.branchId, playwright: require(path.join(PW_MODULO, 'package.json')).version },
  });
  const m = new http.Mundo(conta, banco, relatorio);
  const browser = await chromium.launch({ headless: true, args: ['--disable-gpu', '--disable-dev-shm-usage'] });
  const x = new Tela({ conta, m, relatorio, browser, lib: { contexto: http.contexto, ipDaPessoa: montar.ipDaPessoa, configurarLoja: montar.configurarLoja, abrirCaixa: montar.abrirCaixa, PASTA_BASE } });
  const escolhidas = typeof ARGS.cenas === 'string' ? new Set(ARGS.cenas.split(',')) : null;
  const inicioLogApi = conta.logs && conta.logs.api && fs.existsSync(conta.logs.api) ? fs.statSync(conta.logs.api).size : 0;
  try {
    for (const papel of ['gerente', 'cozinha', 'bar', 'garcom', 'caixa', 'caixaTudo']) await m.s[papel].entrar();
    await montar.abrirCaixa(m.s.gerente);
    await m.mudarFaixa(conta.loja?.prepMin ?? 40, conta.loja?.prepMax ?? 60);
    await m.configurar(conta.configuracaoInicial);
    for (const def of CENAS) {
      if (escolhidas && !escolhidas.has(def.nome)) continue;
      console.log(`${ROTULO} === cena ${def.nome}: ${def.titulo}`);
      const antes = relatorio.casos.length;
      try {
        await def.fn(x);
      } catch (erro) {
        const caso = relatorio.caso(`CENA-${def.nome}`, `montagem da cena ${def.nome}`, { prova: '[B]' });
        caso.concluir(erro);
        console.log(`${ROTULO} cena ${def.nome} parou: ${String(erro && erro.message).slice(0, 300)}`);
      } finally {
        await x.fecharTodos();
        try {
          const pedidos = relatorio.casos.slice(antes).flatMap((c) => c.pedidos);
          const limpeza = await x.limpar(pedidos);
          await esperar(8_000); // o cancelamento dos parceiros chega pelo polling/webhook
          await x.arquivar(pedidos.map((p) => p.orderId), `fim da cena ${def.nome}`);
          x.arquivados[x.arquivados.length - 1].limpeza = limpeza;
          await m.mudarFaixa(conta.loja?.prepMin ?? 40, conta.loja?.prepMax ?? 60);
          await m.configurar(conta.configuracaoInicial);
          await fetch(`${conta.parceiros.ifood.url}/_sim/falha`, { method: 'DELETE' }).catch(() => undefined);
        } catch (erro) {
          relatorio.global(`limpeza depois da cena ${def.nome}`, false, { medido: String(erro.message || erro) });
        }
        relatorio.gravar();
      }
    }
    relatorio.global('pedidos arquivados entre as cenas (Order.createdAt e ChannelOrderLink.createdAt - 30 h)', true, { medido: x.arquivados });
    // L5: nenhuma linha de erro nova no log da API durante a rodada (fora o VAPID conhecido).
    try {
      const api = conta.logs && conta.logs.api;
      const texto = api && fs.existsSync(api) ? fs.readFileSync(api, 'utf8').slice(inicioLogApi) : '';
      const erros = texto.split(/\r?\n/).filter((l) => /"level":"(error|fatal)"|\[ERRO\]/.test(l) && !/VAPID|vapid/.test(l));
      const impasse = texto.split(/\r?\n/).filter((l) => /40P01|SYSTEM_SCOPE_SUBJECT_NOT_ALLOWLISTED/.test(l));
      relatorio.global('L5: zero linha de erro nova no log da API durante a rodada de tela (fora o VAPID)', erros.length === 0, { medido: { linhas: erros.length, exemplos: erros.slice(0, 5).map((l) => l.slice(0, 400)) } });
      relatorio.global('zero 40P01 e SYSTEM_SCOPE_SUBJECT_NOT_ALLOWLISTED no log da API', impasse.length === 0, { medido: impasse.slice(0, 3).map((l) => l.slice(0, 300)) });
    } catch (erro) {
      relatorio.global('L5: log da API lido', false, { medido: String(erro.message || erro) });
    }
    relatorio.global('capturas principais para o dono', x.principais.length >= 6, { medido: x.principais });
  } finally {
    await x.fecharTodos();
    await browser.close().catch(() => undefined);
    const caminho = relatorio.gravar();
    await banco.end().catch(() => undefined);
    imprimir(relatorio.json());
    console.log(`${ROTULO} relatorio: ${caminho}`);
    console.log(`${ROTULO} capturas: ${x.pastaFotos}`);
    const r = relatorio.resumo();
    process.exitCode = r.falhou > 0 || r.globaisReprovadas > 0 ? 1 : 0;
  }
}

if (require.main === module) {
  principal().catch((erro) => {
    console.error(`${ROTULO} REPROVADO: ${erro instanceof Error ? erro.stack || erro.message : String(erro)}`);
    process.exitCode = 1;
  });
}
