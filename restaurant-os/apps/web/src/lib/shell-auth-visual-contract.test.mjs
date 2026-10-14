import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

/*
 * Geometria da casca, do login e do sino: CSS e marcacao que so existem para
 * a folha posicionar (jsdom nao tem motor de layout, entao continuam lidos).
 * A trava de rolagem composavel do flyout e da central saiu daqui na
 * auditoria de testes (item 12, fase 2, continuacao): virou execucao em
 * `body-scroll-lock.behavior` (a trava real) e em
 * `modules-open-intent.behavior` (o AppShell real trava e devolve o corpo, e
 * o foco volta ao gatilho no quadro seguinte).
 */

const shellStyles = readFileSync(
  new URL("../features/shell/operations-shell-v2.css", import.meta.url),
  "utf8",
);
const appShellSource = readFileSync(
  new URL("../components/layout/AppShell.tsx", import.meta.url),
  "utf8",
);
const shellIconSource = readFileSync(
  new URL("../components/layout/ShellMotionIcon.tsx", import.meta.url),
  "utf8",
);
const loginStyles = readFileSync(
  new URL("../login.css", import.meta.url),
  "utf8",
);
const loginSource = readFileSync(
  new URL("../auth/AuthLayout.tsx", import.meta.url),
  "utf8",
);
const bellStyles = readFileSync(
  new URL("../components/alerts/alerts-bell.css", import.meta.url),
  "utf8",
);
const bellSource = readFileSync(
  new URL("../components/alerts/AlertsBell.tsx", import.meta.url),
  "utf8",
);

function cssBlock(source, selector) {
  const selectorIndex = source.indexOf(`${selector} {`);
  assert.notEqual(selectorIndex, -1, `CSS selector not found: ${selector}`);
  const openBrace = source.indexOf("{", selectorIndex + selector.length);
  assert.notEqual(openBrace, -1, `CSS block not found: ${selector}`);

  let depth = 1;
  for (let index = openBrace + 1; index < source.length; index += 1) {
    if (source[index] === "{") depth += 1;
    if (source[index] === "}") depth -= 1;
    if (depth === 0) return source.slice(openBrace + 1, index);
  }

  assert.fail(`Unclosed CSS block: ${selector}`);
}

test("the 80px rail is bounded, tooltipped and never shows a scrollbar beside icons", () => {
  const shell = cssBlock(
    shellStyles,
    '[data-ui-version="2"].ros-operations-shell.ros-nav-v3',
  );
  const rail = cssBlock(shellStyles, ".ros-nav-v3 .ros-rail");
  const railCenter = cssBlock(shellStyles, ".ros-nav-v3 .ros-rail-center");
  const tip = cssBlock(shellStyles, ".ros-nav-v3 .ros-rail-tip");

  // Rail 80px no desktop, 72px no tablet, sem coluna extra empurrando nada.
  assert.match(shell, /--ros-rail-w:\s*80px/);
  assert.match(shell, /grid-template-columns:\s*var\(--ros-rail-w\)/);
  assert.match(shellStyles, /@media \(max-width: 1180px\)[\s\S]{0,200}--ros-rail-w:\s*72px/);
  assert.match(rail, /position:\s*sticky/);
  assert.match(rail, /height:\s*100dvh/);
  assert.match(railCenter, /overflow:\s*visible/);
  assert.doesNotMatch(railCenter, /overflow-y:\s*(?:auto|scroll)/);

  // Todo ícone do rail tem tooltip (nome + descrição), visível também no foco.
  assert.match(tip, /transition:/);
  assert.match(
    shellStyles,
    /:is\(\.ros-rail-link, \.ros-rail-btn\):is\(:hover, :focus-visible\)/,
  );
  assert.match(shellStyles, /transition-delay:\s*250ms/);
  assert.match(appShellSource, /className="ros-rail-tip"/);

  // O gatilho da central é uma grade reconhecível, nunca reticências.
  assert.match(appShellSource, /data-modules="panel"/);
  assert.doesNotMatch(appShellSource, /Ellipsis/);
  const moduleTriggers = [
    ...appShellSource.matchAll(/<button\b[\s\S]*?<\/button>/g),
  ]
    .map(([button]) => button)
    .filter((button) => button.includes('data-modules="trigger"'));
  assert.equal(
    moduleTriggers.length,
    2,
    "desktop and mobile own a native modules trigger",
  );
  for (const trigger of moduleTriggers) {
    assert.match(trigger, /<ShellMotionIcon\s+name="modules"/);
    assert.match(trigger, /aria-haspopup="dialog"/);
    assert.match(trigger, /aria-expanded=\{modulesOpen\}/);
    assert.match(trigger, /aria-controls="ros-modules-center"/);
  }
  const modulesShape =
    shellIconSource.match(/modules:\s*\(([\s\S]*?)\n\s*\),/)?.[1] ?? "";
  const tiles = [...modulesShape.matchAll(/<rect\b([^>]+)\/>/g)].map(
    ([, attributes]) => {
      const attrs = Object.fromEntries(
        [...attributes.matchAll(/([\w-]+)="([^"]*)"/g)].map(
          ([, name, value]) => [name, value],
        ),
      );
      return [attrs.x, attrs.y, attrs.width, attrs.height];
    },
  );
  assert.deepEqual(
    tiles,
    [
      ["3", "3", "7", "7"],
      ["14", "3", "7", "7"],
      ["14", "14", "7", "7"],
      ["3", "14", "7", "7"],
    ],
    "the modules drawing must retain its four distinct grid quadrants",
  );
  const iconRoot = shellIconSource.match(/<svg\b[\s\S]*?>/)?.[0] ?? "";
  assert.match(iconRoot, /viewBox="0 0 24 24"/);
  assert.match(iconRoot, /aria-hidden="true"/);
  assert.match(iconRoot, /focusable="false"/);

  // Estado ativo: fundo brand-soft + ícone brand, sem barra lateral extra.
  const activeLink = cssBlock(
    shellStyles,
    ".ros-nav-v3 .ros-rail-link.is-active",
  );
  assert.match(activeLink, /background:\s*var\(--ros-brand-soft\)/);
  assert.match(activeLink, /color:\s*var\(--ros-brand\)/);
  assert.doesNotMatch(activeLink, /::before|box-shadow/);
});

test("alert badge stays inside an allocated wrapper and respects reduced motion", () => {
  const wrapper = cssBlock(bellStyles, '[data-ui-version="2"] .alr-bell');
  const badge = cssBlock(bellStyles, '[data-ui-version="2"] .alr-bell-badge');

  assert.match(wrapper, /inline-size:\s*3\.35rem/);
  assert.match(wrapper, /overflow:\s*visible/);
  assert.match(badge, /inset-block-start:\s*0/);
  assert.match(badge, /inset-inline-end:\s*0/);
  assert.doesNotMatch(badge, /inset-[^:]+:\s*-/);
  assert.match(bellStyles, /@media \(prefers-reduced-motion:\s*reduce\)/);
  assert.match(bellSource, /aria-hidden="true"/);
  assert.match(
    bellSource,
    /<\/button>\s*\{total > 0 && \(\s*<span[\s\S]+alr-bell-badge/,
    "badge must be positioned by the allocated wrapper instead of the button box",
  );
});

test("realtime labels reserve stable topbar geometry across connection states", () => {
  const realtime = cssBlock(
    shellStyles,
    ".ros-operations-shell .app-topbar-actions .ds-realtime",
  );
  const compact = cssBlock(shellStyles, "@media (max-width: 640px)");
  const compactRealtime = cssBlock(
    compact,
    ".ros-operations-shell .app-topbar-actions .ds-realtime",
  );

  assert.match(realtime, /inline-size:\s*140px/);
  assert.match(realtime, /min-inline-size:\s*140px/);
  assert.match(realtime, /justify-content:\s*center/);
  assert.match(compactRealtime, /inline-size:\s*44px/);
  assert.match(compactRealtime, /min-inline-size:\s*44px/);
});

test("desktop login and MFA own one viewport without page-level scrolling", () => {
  const shell = cssBlock(loginStyles, ".login-shell");
  const frame = cssBlock(loginStyles, ".login-frame");
  const access = cssBlock(loginStyles, ".login-access");
  const inner = cssBlock(loginStyles, ".login-access-inner");

  assert.match(shell, /height:\s*100dvh/);
  assert.match(shell, /overflow:\s*hidden/);
  assert.match(frame, /height:\s*100dvh/);
  assert.match(access, /height:\s*100dvh/);
  assert.match(access, /overflow:\s*hidden/);
  assert.match(inner, /overflow-y:\s*auto/);
  assert.match(
    loginStyles,
    /@media \(max-height:\s*820px\) and \(min-width:\s*821px\)/,
  );
  assert.match(
    loginSource,
    /data-auth-stage=\{stage\}/,
  );
});

test("mobile login and MFA keep page scroll locked while the access panel scrolls", () => {
  const compact = cssBlock(loginStyles, "@media (max-width: 820px)");
  const compactShell = cssBlock(compact, ".login-shell");
  const compactFrame = cssBlock(compact, ".login-frame");
  const compactAccess = cssBlock(compact, ".login-access");
  const compactInner = cssBlock(compact, ".login-access-inner");
  const narrow = cssBlock(loginStyles, "@media (max-width: 640px)");
  const landscape = cssBlock(
    loginStyles,
    "@media (max-width: 820px) and (max-height: 540px) and (orientation: landscape)",
  );
  const input = cssBlock(
    loginStyles,
    ".login-shell .login-field-control input:focus-visible",
  );
  const checkbox = cssBlock(loginStyles, ".login-check input");

  assert.match(compactShell, /height:\s*100dvh/);
  assert.match(compactShell, /overflow:\s*hidden/);
  assert.match(compactFrame, /grid-template-rows:\s*240px minmax\(0, 1fr\)/);
  assert.match(compactFrame, /height:\s*100dvh/);
  assert.match(compactFrame, /overflow:\s*hidden/);
  assert.match(compactAccess, /height:\s*auto/);
  assert.match(compactAccess, /min-height:\s*0/);
  assert.match(compactAccess, /overflow:\s*hidden/);
  assert.match(compactInner, /max-height:\s*100%/);
  assert.match(narrow, /grid-template-rows:\s*200px minmax\(0, 1fr\)/);
  assert.match(landscape, /grid-template-rows:\s*minmax\(0, 1fr\)/);
  assert.match(input, /min-height:\s*24px/);
  assert.match(checkbox, /width:\s*24px/);
  assert.match(checkbox, /height:\s*24px/);
});
