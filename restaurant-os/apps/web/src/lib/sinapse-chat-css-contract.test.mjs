import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

/**
 * O CHAT DA SINAPSE CABE NA TELA — e o CSS dele mora num lugar so.
 *
 * Auditoria de 02/09/2026 (quatro P0 mecanicos): o chat estava cortado no
 * rodape em qualquer viewport <= 980px porque DUAS formulas de altura brigavam
 * pela mesma coluna (`calc(100dvh - 6rem)` no painel contra a conta do
 * workspace), uma terceira formula morta vivia em styles.css com piso de 500px;
 * o campo de pergunta tinha 13,5px (Safari do iPhone da zoom na pagina inteira
 * abaixo de 16px); o banner de sessao de suporte (64/82px) nao entrava na
 * conta e empurrava o compositor para fora; e `.bchat-title span` pintava o
 * icone da Sinapse de cinza por seletor de tipo. Nenhuma das ~113 regras
 * espalhadas por tres arquivos era do chat.
 *
 * Cada asserção abaixo reprova no codigo anterior. A prova visual (Chromium em
 * 320x568 e 980x600) esta no gate de navegador e no registro do commit.
 *
 * Auditoria de testes (item 12, fase 2, continuacao): o que aqui era
 * comportamento escrito em TypeScript passou a ser executado — a rolagem do
 * chat (so puxa para o fim quem estava perto dele; sem animar para quem pediu
 * menos movimento) em `brain-chat-ux.behavior`, e a medida da barra publicada
 * pelo `useShellTopbarHeight` em `shell-topbar-scope.behavior`, que ja a
 * executava. Ficam as folhas e a fiacao delas.
 */

const src = (file) => {
  try {
    return readFileSync(new URL(`../${file}`, import.meta.url), "utf8").replace(
      /\r\n/g,
      "\n",
    );
  } catch {
    return "";
  }
};

/** As folhas sao lidas SEM comentarios: o contrato julga regras, nao prosa. */
const css = (file) => src(file).replace(/\/\*[^]*?\*\//g, "");

const chat = src("components/brain/BrainChat.tsx");
const chatCss = css("components/brain/brain-chat.css");
const panelCss = css("components/brain/shift-command.css");
const legacyCss = css("components/brain/brain-legacy.css");
const globalCss = css("styles.css");
const shellCss = css("features/shell/operations-shell-v2.css");
const appShell = src("components/layout/AppShell.tsx");

const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Corpo da PRIMEIRA regra cujo seletor e exatamente `selector`. */
function rule(css, selector) {
  const match = css.match(
    new RegExp(`(?:^|\\n)${escape(selector)} \\{([^}]*)\\}`),
  );
  assert.ok(match, `regra ausente: ${selector}`);
  return match[1];
}

test("o chat importa a propria folha, e as regras antigas sairam dos tres arquivos", () => {
  assert.match(chat, /import "\.\/brain-chat\.css";/);
  assert.ok(chatCss.length > 0, "brain-chat.css nao existe");

  // styles.css: nem a altura morta, nem os keyframes, nem o markdown da bolha.
  assert.doesNotMatch(globalCss, /\.brain-chat\b/);
  assert.doesNotMatch(globalCss, /bchat-/);
  assert.doesNotMatch(globalCss, /\n\.md(-[\w-]+)? /);
  // brain-legacy.css: so bd- agora; o Conselho tem keyframe proprio.
  assert.doesNotMatch(legacyCss, /bchat-/);
  assert.match(legacyCss, /@keyframes bd-council-step-in/);
  // shift-command.css: o painel nao desenha a conversa.
  assert.doesNotMatch(panelCss, /bchat-|sinapse-chat|\.brain-chat\b/);
});

test("UMA formula de altura: o chat herda 100% do painel e nao tem dvh nem piso", () => {
  const box = rule(chatCss, ".brain-chat");
  assert.match(box, /block-size: 100%/);
  assert.match(box, /min-block-size: 0/);
  assert.match(box, /display: flex/);
  assert.match(box, /flex-direction: column/);
  assert.doesNotMatch(chatCss, /\d(d?vh)\b/, "dvh/vh na folha do chat");
  assert.doesNotMatch(chatCss, /min-(?:height|block-size): (?:500px|72vh)/);
  assert.doesNotMatch(chatCss, /\bheight: calc/);

  // O painel tem exatamente UMA formula com dvh, no workspace, escrita com as
  // medidas que o shell publica — inclusive o banner de suporte.
  assert.equal(panelCss.match(/100dvh/g)?.length, 1);
  const workspace = panelCss.slice(
    panelCss.indexOf(".cmd-workspace.is-chat-open {"),
    panelCss.indexOf(
      "overflow: hidden;",
      panelCss.indexOf(".cmd-workspace.is-chat-open {"),
    ),
  );
  for (const variable of [
    "--ros-shell-banner-h",
    "--ros-shell-topbar-h",
    "--ros-shell-content-pad",
  ]) {
    assert.match(workspace, new RegExp(`var\\(${variable}`), variable);
  }
  assert.doesNotMatch(panelCss, /calc\(100dvh - 6rem\)/);
  assert.doesNotMatch(panelCss, /--cmd-shell-topbar|--cmd-shell-pad/);
  assert.doesNotMatch(
    panelCss,
    /\.cmd-chat-pane \{[^}]*(?:min-block-size|min-height): (?!0)/s,
    "piso de altura no painel da conversa",
  );
});

test("o workspace recebe a medida da barra, e o banner de suporte entra na conta", () => {
  const shell = rule(shellCss, '[data-ui-version="2"].ros-operations-shell');
  assert.match(shell, /--ros-shell-banner-h: 0px/);
  assert.match(shell, /--ros-shell-topbar-min: \d+px/);
  assert.match(shell, /--ros-shell-topbar-h: var\(--ros-shell-topbar-min\)/);
  assert.match(shell, /--ros-shell-content-pad: clamp\(/);
  const support = rule(
    shellCss,
    '[data-ui-version="2"].ros-operations-shell.has-support-session',
  );
  assert.match(
    support,
    /--ros-shell-banner-h: var\(--ros-support-banner-height\)/,
  );
  // A barra e o conteudo consomem as mesmas variaveis: os dois lados nao
  // podem discordar sobre o numero.
  // A barra consome o MINIMO de desenho, nunca a medida publicada: se lesse a
  // propria medida, o min-height seguraria a altura e ela nunca encolheria.
  assert.match(
    rule(shellCss, ".ros-operations-shell .app-topbar"),
    /min-height: var\(--ros-shell-topbar-min/,
  );
  assert.match(
    rule(shellCss, ".ros-nav-v3 .app-topbar"),
    /min-height: var\(--ros-shell-topbar-min/,
  );
  assert.doesNotMatch(shellCss, /min-height: var\(--ros-shell-topbar-h/);
  assert.match(
    rule(shellCss, ".ros-operations-shell .app-content"),
    /padding: var\(--ros-shell-content-pad/,
  );
  // A barra e content-driven (79px em 1280px, 64px condensada): o hook mede
  // a altura real e publica no workspace consumidor (shell-topbar-scope
  // .behavior executa a medida); o CSS guarda o fallback.
  const brain = src("components/brain/BrainCenter.tsx");
  assert.match(brain, /useShellTopbarHeight\(workspaceRef\)/);
  assert.match(brain, /ref=\{workspaceRef\}\s+className=\{`cmd-workspace/);
  assert.doesNotMatch(appShell, /--ros-shell-topbar-h/,
    "the shell must not publish this inherited measurement to unrelated sections");
});

test("a rolagem pertence ao transcript; cabecalho e compositor nao saem da tela", () => {
  const scroll = rule(chatCss, ".bchat-scroll");
  assert.match(scroll, /flex: 1 1 auto/);
  assert.match(scroll, /min-block-size: 0/);
  assert.match(scroll, /overflow-y: auto/);
  assert.match(scroll, /overflow-x: hidden/);
  assert.match(scroll, /overscroll-behavior: contain/);
  assert.doesNotMatch(scroll, /scroll-behavior: smooth/);
  assert.match(rule(chatCss, ".bchat-composer"), /flex: 0 0 auto/);
  assert.doesNotMatch(rule(chatCss, ".bchat-head"), /overflow/);
  // Nada quebra palavra sem isto: um id longo virava barra horizontal.
  assert.match(rule(chatCss, ".bchat-bubble"), /overflow-wrap: anywhere/);
});

test("tipografia em rem, e o campo de pergunta em 1rem (zoom do iOS)", () => {
  assert.doesNotMatch(chatCss, /font-size:\s*[\d.]+px/);
  // O campo virou area de texto (11/10/2026): cresce com a pergunta longa.
  // O piso de 16px vale para o campo do rodape e para o do inicio.
  assert.match(rule(chatCss, ".bchat-composer textarea"), /font: 500 1rem\//);
  assert.match(
    rule(chatCss, ".bchat-composer.is-home textarea"),
    /font-size: 1\.125rem/,
  );
});

test("toda acao do chat tem alvo de 2.75rem (44px)", () => {
  for (const selector of [
    ".bchat-tool-btn",
    ".bchat-toggle",
    ".bchat-followups button",
    ".bchat-history-item",
    ".bchat-composer textarea",
  ]) {
    assert.match(rule(chatCss, selector), /min-block-size: 2\.75rem/, selector);
  }
  // As sugestoes do inicio sao cartoes inteiros, bem maiores que o alvo.
  assert.match(rule(chatCss, ".bchat-nudge"), /min-block-size: 7rem/);
  // Confirmar, ajustar e cancelar a acao preparada dividem a mesma regra.
  assert.match(
    chatCss,
    /\.bchat-action-confirm,\n\.bchat-action-adjust,\n\.bchat-action-cancel \{[^}]*min-block-size: 2\.75rem/,
  );
  for (const selector of [
    ".bchat-composer button",
    ".bchat-history-head button",
  ]) {
    assert.match(rule(chatCss, selector), /block-size: 2\.75rem/, selector);
  }
  // Expanded sources have their own 44px row; no overlapping hit extensions.
  assert.match(rule(chatCss, ".bchat-source"), /min-block-size: 2\.75rem/);
  assert.match(rule(chatCss, ".bchat-sources-toggle"), /min-block-size: 2\.75rem/);
  // The compact answer actions retain their extended touch target.
  assert.match(rule(chatCss, ".bchat-answer-actions button::after"), /inset: -0\.375rem 0/);
});

test("prefers-reduced-motion cobre todas as animacoes do chat", () => {
  const declared = new Set(
    [...chatCss.matchAll(/@keyframes ([\w-]+)/g)].map((match) => match[1]),
  );
  assert.ok(
    declared.size >= 12,
    `so ${declared.size} keyframes na folha do chat`,
  );
  const used = new Set(
    [...chatCss.matchAll(/animation:\s*([\w-]+)/g)]
      .map((match) => match[1])
      .filter((name) => name !== "none"),
  );
  for (const name of used) {
    assert.ok(
      declared.has(name) || name === "ember-rise",
      `animacao ${name} usada sem keyframe na folha do chat`,
    );
  }
  assert.match(
    chatCss,
    /@media \(prefers-reduced-motion: reduce\) \{[^]*?\.brain-chat \*[^]*?animation: none !important/,
  );
  // Nenhum keyframe do chat sobrou fora da folha do chat.
  assert.doesNotMatch(globalCss + legacyCss + panelCss, /@keyframes bchat-/);
});

test("o icone da Sinapse nao e pintado de cinza por seletor de tipo", () => {
  for (const css of [chatCss, globalCss, legacyCss, panelCss]) {
    assert.doesNotMatch(css, /\.bchat-title span\b/);
    assert.doesNotMatch(css, /\.bchat-title strong\b/);
  }
  assert.match(chat, /className="bchat-title-text"/);
  assert.match(chatCss, /\n\.bchat-title-text > span \{/);
  assert.match(rule(chatCss, ".bchat-title-text"), /min-inline-size: 0/);
});

test("responsivo pela largura da coluna, nunca pela da janela", () => {
  assert.match(rule(chatCss, ".brain-chat"), /container-type: inline-size/);
  for (const width of [400, 480, 768]) {
    assert.match(
      chatCss,
      new RegExp(`@container sinapse-chat \\(max-width: ${width}px\\)`),
    );
  }
  assert.doesNotMatch(chatCss, /@media \(max-width/);
});

test("parar nao e enviar: a folha nao anima o botao de parar", () => {
  assert.match(chat, /data-action="stop"/);
  assert.match(
    chatCss,
    /\.bchat-composer button\[data-action="stop"\] \{[^}]*animation: none/,
  );
});

test("markdown restores ordered and unordered markers after the global list reset", () => {
  // The production stylesheet resets list-style to none. Semantic ol/ul alone
  // cannot restore visible numbers/bullets, including lists nested in a claim.
  assert.match(rule(chatCss, ".brain-chat ol.md-list"), /list-style-type: decimal/);
  assert.match(rule(chatCss, ".brain-chat ul.md-list"), /list-style-type: disc/);
  assert.match(rule(chatCss, ".brain-chat .md-list"), /padding-inline-start: 1\.5rem/);
});
