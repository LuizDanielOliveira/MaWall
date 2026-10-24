import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  appliedToken,
  createContrastMeter,
} from "./testing/contrast-meter.mjs";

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

const { contrast } = createContrastMeter({ tokens });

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
      /\.pt-scale > header time\s*\{\s*color:\s*var\((--[\w-]+)\);/,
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
      /\.pt-panel \.ds-metric\.is-withheld \.ds-metric-label,\s*\.pt-panel \.ds-metric\.is-withheld \.ds-metric-sub\s*\{\s*color:\s*var\((--[\w-]+)\);/,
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
      /\.pt-invoice-list dt\s*\{\s*color:\s*var\((--[\w-]+)\);/,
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
