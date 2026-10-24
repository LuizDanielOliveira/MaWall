import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  appliedToken,
  createContrastMeter,
  luminance,
  parseColor,
} from "./testing/contrast-meter.mjs";
const read = (relative) =>
  readFileSync(new URL(relative, import.meta.url), "utf8").replace(
    /\r\n/g,
    "\n",
  );
const tokens = read("../design-system/v2/tokens.css");
const platformCss = read("../pages/platform-accounts.css");
const panelCss = read("../components/platform/platform-tenant-panels.css");
const queueCss = read("../components/platform/background-jobs-dead-letter.css");
const outboxCss = read(
  "../components/platform/outbox-notification-disposition.css",
);
const mustChangeGate = read("../auth/MustChangePasswordGate.tsx");
const loginCss = read("../login.css");
const { contrast } = createContrastMeter({ tokens });
// The command bar and drawer no longer exist. Measure the actual page,
// account surfaces and queue inspection in both themes, at the same AA floor.
const cases = [
  [platformCss, ".pa-shell", "--ros-canvas"],
  [platformCss, ".pa-brand small", "--ros-surface"],
  [platformCss, ".pa-eyebrow", "--ros-canvas"],
  [platformCss, ".pa-sidebar nav a", "--ros-canvas"],
  [platformCss, '.pa-sidebar nav a[aria-current="page"]', "--ros-surface"],
  [platformCss, ".pa-sidebar-note", "--ros-canvas"],
  [platformCss, ".pa-client-table small", "--ros-surface"],
  [platformCss, ".pa-facts dt", "--ros-surface"],
  [panelCss, ".pt-chip", "--ros-success-soft"],
  [panelCss, ".pt-plan-card.is-past_due .pt-chip", "--ros-warning-soft"],
  [panelCss, ".pt-plan-card.is-suspended .pt-chip", "--ros-danger-soft"],
  [panelCss, ".pt-command-feedback", "--ros-surface-soft"],
  [panelCss, ".platform-lifecycle", "--ros-canvas"],
  [queueCss, ".pc-dlq-meta", "--ros-surface"],
  [queueCss, ".pc-dlq-warning", "--ros-warning-soft"],
  [outboxCss, ".pc-outbox-help", "--ros-surface"],
];
function declaration(source, selector) {
  const escaped = selector.replace(/[.*+?^$\{\}()|[\]\\]/g, "\\$&");
  return appliedToken(
    source,
    new RegExp(
      escaped +
        String.raw`[^{}]*\{[^}]*?color:\s*var\((--[\w-]+)(?:,[^)]*)?\);`,
    ),
    selector,
  );
}
for (const [source, selector, background] of cases) {
  test("AA in both themes: " + selector, () => {
    const token = declaration(source, selector);
    for (const theme of ["light", "dark"]) {
      const ratio = contrast(theme, token, background, "--ros-canvas");
      assert.ok(
        ratio >= 4.5,
        selector + " in " + theme + ": " + ratio.toFixed(2) + ":1",
      );
    }
  });
}
test("contrast meter rejects identical foreground and background", () => {
  for (const theme of ["light", "dark"])
    assert.equal(contrast(theme, "--ros-canvas", "--ros-canvas"), 1);
});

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
