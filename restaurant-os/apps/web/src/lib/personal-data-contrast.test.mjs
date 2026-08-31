import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

/**
 * CONTRASTE REAL DAS TELAS NOVAS DE 30/08/2026, NOS DOIS TEMAS.
 *
 * Mesma maquina de `platform-console-contrast.test.mjs`, apontada para as
 * quatro superficies que nasceram hoje: "Meus dados", as acoes de direito do
 * titular (funcionario e entregador), o cartao de porte do cliente e o extrato
 * de mensalidade.
 *
 * POR QUE ELE EXISTE, e por que nao basta "usamos tokens". Duas superficies
 * daqui sao os casos que mais quebram nesta base: texto sobre um *-soft, que no
 * tema escuro tem ALFA — medir contra o soft cru daria um numero que ninguem
 * enxerga —, e rotulo de 8 a 9px, que nao alcanca a isencao de texto grande.
 * O aviso de faixa retida e o codigo de falha de pagamento sao exatamente
 * esses dois casos ao mesmo tempo.
 *
 * O token NAO e conferido pelo nome: e lido da regra que a folha aplica de
 * verdade, resolvido ate o valor, achatado sobre o fundo e medido. Trocar o
 * token na folha troca o que este arquivo mede.
 *
 * Piso 4,5:1 (WCAG AA para texto normal).
 */

const read = (relative) =>
  readFileSync(new URL(relative, import.meta.url), "utf8").replace(
    /\r\n/g,
    "\n",
  );

const tokens = read("../design-system/v2/tokens.css");
const privacyCss = read("../components/privacy/personal-data.css");
const panelsCss = read("../components/platform/platform-tenant-panels.css");

const darkAt = tokens.indexOf('[data-theme="dark"]');
assert.ok(darkAt > -1, "tokens.css precisa do bloco do tema escuro");
const themeSource = {
  light: tokens.slice(0, darkAt),
  dark: tokens.slice(darkAt),
};

function tokenValue(theme, name, depth = 0) {
  assert.ok(depth < 8, `ciclo de var() resolvendo ${name}`);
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

/** Texto (ou fundo) com alfa e visto ACHATADO sobre o que esta embaixo. */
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

function contrast(theme, foregroundToken, backgroundToken, over) {
  const raw = parseColor(tokenValue(theme, backgroundToken));
  assert.ok(
    raw.a === 1 || over,
    `fundo ${backgroundToken} tem alfa: informe a superficie de baixo`,
  );
  const background =
    raw.a === 1
      ? raw
      : { ...flattenOver(raw, parseColor(tokenValue(theme, over))), a: 1 };
  const foreground = flattenOver(
    parseColor(tokenValue(theme, foregroundToken)),
    background,
  );
  const lighter = Math.max(luminance(foreground), luminance(background));
  const darker = Math.min(luminance(foreground), luminance(background));
  return (lighter + 0.05) / (darker + 0.05);
}

/** O token que a folha APLICA de verdade — nao o que alguem lembra dela. */
function appliedToken(source, pattern, label) {
  const match = pattern.exec(source);
  assert.ok(match, `nao achei a regra: ${label}`);
  return match[1];
}

const CASES = [
  {
    label: "rotulo do fato em Meus dados (.pv-fact dt)",
    token: appliedToken(
      privacyCss,
      /\.pv-fact dt \{[^}]*color: var\((--[\w-]+)\);/,
      "pv-fact dt",
    ),
    background: "--ros-surface-raised",
  },
  {
    label: "valor do fato em Meus dados (.pv-fact dd)",
    token: appliedToken(
      privacyCss,
      /\.pv-fact dd \{[^}]*color: var\((--[\w-]+)\);/,
      "pv-fact dd",
    ),
    background: "--ros-surface-raised",
  },
  {
    label: "nota explicativa (.pv-note) sobre o corpo do modal",
    token: appliedToken(
      privacyCss,
      /\.pv-note \{[^}]*color: var\((--[\w-]+)\);/,
      "pv-note",
    ),
    background: "--ros-surface",
  },
  {
    label: "por que o motivo existe (.pv-why) sobre o aviso",
    token: appliedToken(
      privacyCss,
      /\.pv-why \{[^}]*color: var\((--[\w-]+)\);/,
      "pv-why",
    ),
    background: "--ros-warning-soft",
    over: "--ros-surface",
  },
  {
    label: "razao da recusa (.pv-refusal) sobre o vermelho suave",
    token: appliedToken(
      privacyCss,
      /\.pv-refusal \{[^}]*color: var\((--[\w-]+)\);/,
      "pv-refusal",
    ),
    background: "--ros-danger-soft",
    over: "--ros-surface",
  },
  {
    label: "falha de leitura de Meus dados (.pv-error)",
    token: appliedToken(
      privacyCss,
      /\.pv-error \{[^}]*color: var\((--[\w-]+)\);/,
      "pv-error",
    ),
    background: "--ros-surface",
  },
  {
    label: "janela medida do porte (.pt-scale > header time)",
    token: appliedToken(
      panelsCss,
      /\.pt-scale > header time \{ color: var\((--[\w-]+)\);/,
      "pt-scale header time",
    ),
    background: "--ros-surface-raised",
  },
  {
    label: "sinal de cancelamento (.pt-scale-churn) sobre o aviso",
    token: appliedToken(
      panelsCss,
      /\.pt-scale-churn \{[^}]*color: var\((--[\w-]+)\);/,
      "pt-scale-churn",
    ),
    background: "--ros-warning-soft",
    over: "--ros-surface-raised",
  },
  /*
   * O CARTAO MARCADO troca a superficie embaixo do texto do Design System — e
   * o texto continua sendo o do Design System. Sem estas duas linhas, pintar o
   * cartao de aviso poderia apagar exatamente o numero que ele quer destacar.
   */
  {
    label: "rotulo do cartao marcado (.ds-metric-label sobre o aviso)",
    token: appliedToken(
      panelsCss,
      /\.pt-panel \.ds-metric\.is-withheld \.ds-metric-label,\n\.pt-panel \.ds-metric\.is-withheld \.ds-metric-sub \{ color: var\((--[\w-]+)\);/,
      "ds-metric-label is-withheld",
    ),
    background: "--ros-warning-soft",
    over: "--ros-surface-raised",
  },
  {
    label: "valor do cartao marcado (.ds-metric-value sobre o aviso)",
    token: "--ros-text",
    background: "--ros-warning-soft",
    over: "--ros-surface-raised",
  },
  {
    label: "definicao de faturamento (.pt-scale > footer code)",
    token: appliedToken(
      panelsCss,
      /\.pt-scale > footer code \{[^}]*color: var\((--[\w-]+)\);/,
      "pt-scale footer code",
    ),
    background: "--ros-color-ivory-200",
  },
  {
    label: "rotulo da fatura (.pt-invoice-list dt)",
    token: appliedToken(
      panelsCss,
      /\.pt-invoice-list dt \{ color: var\((--[\w-]+)\);/,
      "pt-invoice-list dt",
    ),
    background: "--ros-surface",
  },
  {
    label: "valor da fatura (.pt-invoice-list dd)",
    token: appliedToken(
      panelsCss,
      /\.pt-invoice-list dd \{[^}]*color: var\((--[\w-]+)\);/,
      "pt-invoice-list dd",
    ),
    background: "--ros-surface",
  },
  {
    label: "cobranca em voo (.pt-invoice-pending) sobre o azul suave",
    token: appliedToken(
      panelsCss,
      /\.pt-invoice-pending \{[^}]*color: var\((--[\w-]+)\);/,
      "pt-invoice-pending",
    ),
    background: "--ros-info-soft",
    over: "--ros-surface",
  },
  {
    label: "codigo de falha do pagamento (.pt-payment-failure)",
    token: appliedToken(
      panelsCss,
      /\.pt-payment-failure \{[^}]*color: var\((--[\w-]+)\);/,
      "pt-payment-failure",
    ),
    background: "--ros-danger-soft",
    over: "--ros-surface",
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
 * A PROVA DE QUE A MEDICAO MEDE.
 *
 * Sem ela, os casos acima poderiam estar verdes por acidente — uma regex que
 * nao casa devolveria o token errado e ninguem saberia. Aqui um par que
 * REPROVA e medido de proposito: o cinza mais claro do sistema sobre a
 * superficie clara. Se um dia ele passar, o medidor deixou de medir.
 */
test("o medidor reprova um par que deve reprovar", () => {
  const ratio = contrast("light", "--ros-border", "--ros-surface");
  assert.ok(
    ratio < 4.5,
    `a borda sobre a superficie deveria reprovar e deu ${ratio.toFixed(2)}:1`,
  );
});
