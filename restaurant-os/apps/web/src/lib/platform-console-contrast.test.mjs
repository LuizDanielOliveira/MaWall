import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

/**
 * CONTRASTE REAL DO CONSOLE DA PLATAFORMA, NOS DOIS TEMAS.
 *
 * Mesma maquina de `catalog-publication-contrast.test.mjs`, apontada para a
 * tela do super-admin: o token nao e conferido pelo NOME, e sim resolvido ate
 * o valor, achatado sobre o fundo e medido. O motivo de existir e concreto —
 * esta tela tem uma superficie que nenhuma outra tem: a barra de comando
 * escura, que nao inverte no tema escuro (ela ja e escura no claro). Todo texto
 * que mora nela e um caso que o resto do sistema nunca exercita, e foi
 * justamente ali que a identidade terracota deixou `--ros-color-green-200`
 * virar um laranja de 24% de alfa no escuro — invisivel sobre a barra. A cura
 * (o pino em `platform-v2.css`) existe; sem esta medicao, ninguem saberia se
 * ela continua valendo depois da proxima troca de identidade.
 *
 * Piso 4,5:1 (WCAG AA para texto normal). Nenhum destes textos alcanca a
 * isencao de texto grande: o kicker tem 10px e os selos, 11px.
 */

const read = (relative) =>
  readFileSync(new URL(relative, import.meta.url), "utf8").replace(
    /\r\n/g,
    "\n",
  );

const tokens = read("../design-system/v2/tokens.css");
const platformV2 = read("../features/platform/platform-v2.css");
const platformCss = read("../pages/platform-accounts.css");
/*
 * A TROCA OBRIGATORIA DE SENHA VESTE O LOGIN V5 (7f3fc8c4). A folha antiga
 * (`auth/must-change-password.css`) deixou de ser importada quando o
 * `MustChangePasswordGate` passou a montar dentro de `AuthLayout`, e foi
 * apagada: medir uma folha que o app nao carrega e o verde mentiroso que
 * `dead-stylesheet-contract.test.mjs` existe para impedir. Os dois casos que
 * moravam nela (o prazo e o corpo) agora medem o que a tela pinta de verdade.
 */
const mustChangeGate = read("../auth/MustChangePasswordGate.tsx");
const loginCss = read("../login.css");

const darkAt = tokens.indexOf('[data-theme="dark"]');
assert.ok(darkAt > -1, "tokens.css precisa do bloco do tema escuro");
const themeSource = {
  light: tokens.slice(0, darkAt),
  dark: tokens.slice(darkAt),
};

/**
 * PINOS DA PROPRIA TELA. `platform-v2.css` redefine dois tokens dentro do
 * escopo `.pc-shell` no tema escuro — e essa redefinicao E a cura do defeito
 * descrito acima. Medir sem ela mediria uma tela que nao existe.
 */
const shellDarkPins = (() => {
  const at = platformV2.indexOf('[data-theme="dark"] [data-ui-version="2"].pc-shell');
  assert.ok(at > -1, "o pino escuro do shell da plataforma sumiu de platform-v2.css");
  const block = platformV2.slice(at, platformV2.indexOf("}", at));
  const pins = new Map();
  for (const [, name, value] of block.matchAll(/(--[\w-]+):\s*([^;]+);/g)) {
    pins.set(name, value.trim());
  }
  return pins;
})();

function tokenValue(theme, name, depth = 0) {
  assert.ok(depth < 8, `ciclo de var() resolvendo ${name}`);
  if (theme === "dark" && shellDarkPins.has(name)) {
    const pinned = shellDarkPins.get(name);
    const nested = /^var\((--[\w-]+)\)$/.exec(pinned);
    return nested ? tokenValue(theme, nested[1], depth + 1) : pinned;
  }
  const find = (source) => new RegExp(`${name}:\\s*([^;]+);`).exec(source);
  const match = find(themeSource[theme]) ?? find(themeSource.light);
  assert.ok(match, `token ${name} nao definido em tokens.css`);
  const value = match[1].trim();
  const nested = /^var\((--[\w-]+)\)$/.exec(value);
  return nested ? tokenValue(theme, nested[1], depth + 1) : value;
}

function parseColor(value) {
  const hex6 = /^#([0-9a-f]{6})$/i.exec(value);
  if (hex6) {
    return {
      r: Number.parseInt(hex6[1].slice(0, 2), 16),
      g: Number.parseInt(hex6[1].slice(2, 4), 16),
      b: Number.parseInt(hex6[1].slice(4, 6), 16),
      a: 1,
    };
  }
  const rgba =
    /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(?:,\s*([\d.]+)\s*)?\)$/.exec(
      value,
    );
  assert.ok(rgba, `cor nao reconhecida: ${value}`);
  return {
    r: Number(rgba[1]),
    g: Number(rgba[2]),
    b: Number(rgba[3]),
    a: rgba[4] === undefined ? 1 : Number(rgba[4]),
  };
}

/** Texto com alfa e visto ACHATADO sobre o fundo; e assim que o olho o recebe. */
function flattenOver(foreground, background) {
  const a = foreground.a;
  return {
    r: foreground.r * a + background.r * (1 - a),
    g: foreground.g * a + background.g * (1 - a),
    b: foreground.b * a + background.b * (1 - a),
  };
}

function luminance({ r, g, b }) {
  const [lr, lg, lb] = [r, g, b]
    .map((channel) => channel / 255)
    .map((channel) =>
      channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4,
    );
  return 0.2126 * lr + 0.7152 * lg + 0.0722 * lb;
}

/**
 * O FUNDO REAL PODE SER DUAS CAMADAS.
 *
 * Os avisos desta tela (prazo da credencial, automacao desligada, as tres
 * consequencias do acesso de suporte) sao pintados com os tokens *-soft, que
 * no tema ESCURO tem alfa. Medir o texto contra o soft cru daria um numero que
 * ninguem enxerga: o olho recebe o soft ja achatado sobre a superficie do
 * cartao. O parametro `over` diz qual e essa superficie.
 */
function contrast(theme, foregroundToken, backgroundToken, over) {
  const raw = parseColor(tokenValue(theme, backgroundToken));
  const background =
    raw.a === 1
      ? raw
      : {
          ...flattenOver(raw, parseColor(tokenValue(theme, over))),
          a: 1,
        };
  assert.ok(
    raw.a === 1 || over,
    `fundo ${backgroundToken} tem alfa: informe a superficie de baixo`,
  );
  const foreground = flattenOver(
    parseColor(tokenValue(theme, foregroundToken)),
    background,
  );
  const lighter = Math.max(luminance(foreground), luminance(background));
  const darker = Math.min(luminance(foreground), luminance(background));
  return (lighter + 0.05) / (darker + 0.05);
}

/** O token que a folha APLICA de verdade — trocar o token troca o que se mede. */
function appliedToken(source, pattern, label) {
  const match = pattern.exec(source);
  assert.ok(match, `nao achei a regra: ${label}`);
  return match[1];
}

const CASES = [
  {
    label: "kicker da barra de comando (.pc-kicker)",
    token: appliedToken(
      platformCss,
      /\.pc-kicker \{[^}]*color: var\((--[\w-]+)\);/,
      "pc-kicker",
    ),
    background: "--ros-color-forest-950",
  },
  {
    label: "titulo da barra de comando (.pc-title)",
    // `--pc-bar-ink` e alias local de `--ros-text-inverse`; medimos o token
    // compartilhado, que e quem muda quando a identidade muda.
    token: "--ros-text-inverse",
    background: "--ros-color-forest-950",
  },
  {
    label: "escudo do super-admin (.pc-shield)",
    token: appliedToken(
      platformCss,
      /\.pc-shield \{[^}]*color: var\((--[\w-]+)\);/,
      "pc-shield",
    ),
    background: "--ros-color-forest-950",
  },
  {
    label: "prazo de corte vencido na carteira (.pc-client-cut.is-overdue)",
    token: appliedToken(
      platformV2,
      /\.pc-client-cut\.is-overdue \{[^}]*color: var\((--[\w-]+)\);/,
      "pc-client-cut is-overdue",
    ),
    background: "--ros-surface-raised",
  },
  {
    label: "prazo de corte proximo na carteira (.pc-client-cut.is-soon)",
    token: appliedToken(
      platformV2,
      /\.pc-client-cut\.is-soon \{[^}]*color: var\((--[\w-]+)\);/,
      "pc-client-cut is-soon",
    ),
    background: "--ros-surface-raised",
  },
  {
    label: "status 5xx no log de requisicoes (.pc-log-status.is-5xx)",
    token: appliedToken(
      platformV2,
      /\.pc-log-status\.is-5xx \{\s*color: var\((--[\w-]+)\);/,
      "pc-log-status is-5xx",
    ),
    background: "--ros-surface-raised",
  },
  {
    label: "status 4xx no log de requisicoes (.pc-log-status.is-4xx)",
    token: appliedToken(
      platformV2,
      /\.pc-log-status\.is-4xx \{\s*color: var\((--[\w-]+)\);/,
      "pc-log-status is-4xx",
    ),
    background: "--ros-surface-raised",
  },
  {
    label: "status 2xx no log de requisicoes (.pc-log-status.is-2xx)",
    token: appliedToken(
      platformV2,
      /\.pc-log-status\.is-2xx \{\s*color: var\((--[\w-]+)\);/,
      "pc-log-status is-2xx",
    ),
    background: "--ros-surface-raised",
  },
  {
    label: "subtexto da faixa de veredito (.pc-verdict-text span)",
    token: appliedToken(
      platformV2,
      /\.pc-verdict-text span \{\s*color: var\((--[\w-]+)\);/,
      "pc-verdict-text span",
    ),
    background: "--ros-surface-raised",
  },
  {
    label: "automacao desligada na fila (.pc-queue-manual)",
    token: appliedToken(
      platformV2,
      /\.pc-queue-manual \{[^}]*color: var\((--[\w-]+)\);/,
      "pc-queue-manual",
    ),
    background: "--ros-warning-soft",
    over: "--ros-surface-raised",
  },
];

for (const { label, token, background, over } of CASES) {
  test(`AA nos dois temas: ${label}`, () => {
    for (const theme of ["light", "dark"]) {
      const ratio = contrast(theme, token, background, over);
      assert.ok(
        ratio >= 4.5,
        `${label}: ${token} sobre ${background} da ${ratio.toFixed(2)}:1 no tema ${theme} — abaixo do piso AA de 4.5:1`,
      );
    }
  });
}

/**
 * O PRAZO E O CORPO DA TROCA OBRIGATORIA, NA TELA QUE EXISTE.
 *
 * A paleta do Login V5 e isolada (`.login-shell` declara as proprias cores e
 * `color-scheme: light`; nenhuma regra de login.css depende de `data-theme`),
 * entao os dois temas pintam o mesmo par — e por isso a prova de que nenhum
 * `[data-theme]` entra na folha faz parte da medicao.
 */
test("AA nos dois temas: prazo e corpo da troca obrigatoria de senha (Login V5)", () => {
  assert.match(
    mustChangeGate,
    /<AuthLayout[\s\S]*?<header className="login-heading">[\s\S]*?<p>\s*\{t\(\s*recovery\.sent \? "auth\.mustChange\.sent" : "auth\.mustChange\.body"/,
    "o corpo da troca obrigatoria saiu de `.login-heading p`",
  );
  assert.match(
    mustChangeGate,
    /<p className="login-message is-info">\s*\{t\("auth\.mustChange\.deadline"\)\}/,
    "o prazo da credencial provisoria saiu de `.login-message.is-info`",
  );
  assert.doesNotMatch(
    loginCss,
    /data-theme/,
    "login.css passou a depender do tema",
  );

  const shell = /\.login-shell \{([^}]*)\}/.exec(loginCss);
  assert.ok(shell, "a paleta de `.login-shell` sumiu");
  const authVar = (name) => {
    const match = new RegExp(`${name}:\\s*(#[0-9a-f]{6});`, "i").exec(shell[1]);
    assert.ok(match, `${name} nao e mais uma cor fixa em .login-shell`);
    return match[1];
  };
  const ratio = (foreground, background) => {
    const fg = luminance(parseColor(foreground));
    const bg = luminance(parseColor(background));
    return (Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05);
  };

  // Corpo: `.login-heading p` sobre o painel `.login-access`.
  assert.match(
    loginCss,
    /\.login-heading p,[^{]*\{[^}]*color: var\(--auth-muted\);/,
  );
  assert.match(
    loginCss,
    /\.login-access \{[^}]*background: var\(--auth-paper\);/,
  );
  const corpo = ratio(authVar("--auth-muted"), authVar("--auth-paper"));
  assert.ok(
    corpo >= 4.5,
    `corpo da troca obrigatoria em ${corpo.toFixed(2)}:1, abaixo do piso AA`,
  );

  // Prazo: `.login-message.is-info`, com o proprio fundo.
  const info =
    /\.login-message\.is-info \{\s*color: (#[0-9a-f]{6});\s*background: (#[0-9a-f]{6});/i.exec(
      loginCss,
    );
  assert.ok(info, "a regra `.login-message.is-info` mudou de forma");
  const prazo = ratio(info[1], info[2]);
  assert.ok(
    prazo >= 4.5,
    `prazo da credencial provisoria em ${prazo.toFixed(2)}:1, abaixo do piso AA`,
  );
});

/**
 * A PROVA DE QUE A MEDICAO MEDE.
 *
 * Sem este teste, os nove acima poderiam estar verdes por acidente (regex que
 * nao casa, token que resolve para o mesmo valor do fundo). Aqui o defeito
 * HISTORICO e reproduzido: `--ros-color-green-200` no escuro, SEM o pino do
 * shell, e um laranja de 24% de alfa sobre a barra quase preta. Se algum dia
 * alguem apagar o pino achando que e redundante, este teste explica em uma
 * linha o que ele estava segurando.
 */
test("o pino escuro do shell nao e decoracao: sem ele o kicker some", () => {
  const semPino = (() => {
    const find = (source) =>
      /--ros-color-green-200:\s*([^;]+);/.exec(source);
    const match = find(themeSource.dark) ?? find(themeSource.light);
    assert.ok(match, "--ros-color-green-200 sumiu de tokens.css");
    return parseColor(match[1].trim());
  })();

  const barra = parseColor(tokenValue("dark", "--ros-color-forest-950"));
  const achatado = flattenOver(semPino, barra);
  const lighter = Math.max(luminance(achatado), luminance(barra));
  const darker = Math.min(luminance(achatado), luminance(barra));
  const semPinoRatio = (lighter + 0.05) / (darker + 0.05);

  assert.ok(
    semPinoRatio < 4.5,
    `o defeito historico nao reproduz mais (${semPinoRatio.toFixed(2)}:1): confira se o token do tema escuro mudou antes de apagar o pino`,
  );

  const comPino = contrast("dark", "--ros-color-green-200", "--ros-color-forest-950");
  assert.ok(
    comPino >= 4.5,
    `com o pino o kicker deveria passar, e deu ${comPino.toFixed(2)}:1`,
  );
});
