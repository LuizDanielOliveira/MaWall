import assert from "node:assert/strict";
import { readFile as bytesDoArquivoAsync } from "node:fs/promises";
import test from "node:test";
import { readCatalogSource } from "./locale-catalog.mjs";

import {
  ADMIN_MIN_WIDTH,
  ADMIN_MIN_WIDTH_QUERY,
  SMALL_SCREEN_SECTIONS,
  isSmallScreenSection,
  resolveViewportAccess,
} from "./viewport-gate.js";
import { DASHBOARD_SECTION_IDS } from "./dashboard-route.js";

/*
 * CRLF NORMALIZADO NA LEITURA (29/08/2026). A arvore no Windows vem em CRLF
 * e os recortes deste contrato (indexOf/slice/regex com \n) sao escritos em
 * LF: sem isto ele reprova nesta maquina e passa no CI — o falso vermelho que
 * ensina a ignorar o CI. Mesma cura de
 * `platform-provisioning-contract.test.mjs`; nenhuma assercao muda.
 */
const readFile = async (alvo, opcoes) => {
  const bruto = await bytesDoArquivoAsync(alvo, opcoes);
  return typeof bruto === "string" ? bruto.replace(/\r\n/g, "\n") : bruto;
};

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

const app = await read("../app/App.tsx");
const gate = await read("../components/layout/SmallScreenGate.tsx");
const gateCss = await read("../components/layout/small-screen-gate.css");
const helpCenter = await read("../components/help/HelpCenter.tsx");
const helpCss = await read("../components/help/help.css");
const hook = await read("./use-viewport-access.ts");
const ptBR = readCatalogSource("pt-BR");
const enUS = readCatalogSource("en-US");

/* ---- Política -------------------------------------------------------------- */

test("o limiar é 768px e existe num lugar só", () => {
  assert.equal(ADMIN_MIN_WIDTH, 768);
  assert.equal(ADMIN_MIN_WIDTH_QUERY, "(min-width: 768px)");
  assert.doesNotMatch(
    hook,
    /\(min-width:\s*\d/,
    "o hook não pode reescrever a media query — ela vem de viewport-gate",
  );
});

test("as seções de consulta existem no roteador e nenhuma é operacional", () => {
  const operational = [
    "overview",
    "floor",
    "tables",
    "kitchen",
    "bar",
    "orders",
    "billing",
    "cash",
    "menu",
    "inventory",
    "reservations",
    "alerts",
    "delivery",
  ];

  for (const section of SMALL_SCREEN_SECTIONS) {
    assert.ok(
      DASHBOARD_SECTION_IDS.includes(section),
      `${section} precisa ser uma seção real do dashboard`,
    );
    assert.ok(
      !operational.includes(section),
      `${section} comanda a operação e não pode abrir em tela pequena`,
    );
    assert.ok(isSmallScreenSection(section));
  }

  for (const section of operational) {
    assert.ok(
      !isSmallScreenSection(section),
      `${section} não pode estar na allowlist`,
    );
  }
});

/* ---- Decisão -------------------------------------------------------------- */

const PHONE = 390;
const TABLET = 768;

test("o modo garçom nunca é bloqueado por largura", () => {
  for (const pathname of [
    "/waiter",
    "/waiter/tables",
    "/waiter/tables/abc/order",
    "/waiter/tables/abc/checkout",
  ]) {
    for (const width of [320, PHONE, 430, TABLET, 1920]) {
      const access = resolveViewportAccess({ width, pathname });
      assert.equal(access.allowed, true, `${pathname} @ ${width} deve abrir`);
      assert.equal(access.scope, "waiter");
    }
  }
});

test("no limiar exato a operação abre; um pixel abaixo, não", () => {
  assert.equal(
    resolveViewportAccess({ width: TABLET, pathname: "/app/floor" }).allowed,
    true,
    "768px é inclusivo — foi a largura escolhida para permitir tablet retrato",
  );
  assert.equal(
    resolveViewportAccess({ width: TABLET - 1, pathname: "/app/floor" })
      .allowed,
    false,
  );
});

test("seções operacionais são bloqueadas no celular e as de consulta passam", () => {
  for (const section of ["floor", "kitchen", "bar", "cash", "billing"]) {
    const access = resolveViewportAccess({
      width: PHONE,
      pathname: `/app/${section}`,
    });
    assert.equal(access.allowed, false, `${section} deve bloquear`);
    assert.equal(access.reason, "operational-section");
    assert.deepEqual(access.allowedSections, SMALL_SCREEN_SECTIONS);
  }

  for (const section of SMALL_SCREEN_SECTIONS) {
    const access = resolveViewportAccess({
      width: PHONE,
      pathname: `/app/${section}`,
    });
    assert.equal(access.allowed, true, `${section} deve abrir`);
    assert.equal(access.scope, "consultation");
  }
});

test("Help mobile usa uma rota direta sem ampliar a allowlist do shell", () => {
  assert.equal(
    isSmallScreenSection("help"),
    false,
    "Help deve permanecer fora da allowlist que monta OperationalDashboard",
  );

  const directHelpIndex = app.indexOf(
    "if (mobileHelpConsultation && helpEnabled)",
  );
  const gateIndex = app.indexOf("if (!access.allowed)");
  const dashboardIndex = app.indexOf("loader={loadOperationalDashboard}");

  assert.ok(directHelpIndex > 0, "App precisa da rota direta de Help mobile");
  assert.ok(
    directHelpIndex < gateIndex,
    "Help autorizado precisa abrir antes da contenção genérica",
  );
  assert.ok(
    gateIndex < dashboardIndex,
    "rotas operacionais continuam contidas antes de montar o dashboard",
  );

  const directHelpBranch = app.slice(directHelpIndex, gateIndex);
  assert.match(directHelpBranch, /<main[\s\S]*data-ui-version="2"/);
  assert.match(
    directHelpBranch,
    /<HelpCenter[\s\S]*permissions=\{sectionPermissionSnapshot\([\s\S]*"help"[\s\S]*sectionAccessContext[\s\S]*headingLevel="h1"/,
  );
  assert.doesNotMatch(
    directHelpBranch,
    /OperationalDashboard/,
    "a consulta de Help no celular não pode montar o shell operacional",
  );
});

test("Help direto preserva H2 no desktop e cumpre landmarks, toque e contraste no celular", () => {
  assert.match(helpCenter, /headingLevel = "h2"/);
  assert.match(helpCenter, /const Heading = headingLevel/);
  assert.match(helpCenter, /<Heading id="help-center-title">/);
  assert.match(helpCss, /\.help-mobile-route\s*\{[\s\S]*min-height:\s*100dvh/);
  assert.match(helpCss, /\.help-search input\s*\{[\s\S]*min-height:\s*44px/);
  // A INTENCAO E A MESMA, O VOCABULARIO MUDOU.
  //
  // Estas tres asserções fixavam a paleta LEGADA (`--accent-strong`,
  // `--on-accent, #fff`, `--muted`), e foi assim que a Central de Ajuda nasceu
  // fora da ponte de tokens: a catraca `check-token-adoption` exige `--ros-*`
  // em area nova, e este contrato exigia o contrario. Duas regras opostas, e a
  // que estava errada era esta — inclusive porque o fallback `#fff` embutido
  // vencia no tema escuro e pintava o painel de branco.
  //
  // O que o contrato protege continua igual: a categoria ativa usa a cor de
  // marca, e o texto sobre ela usa o par de contraste correto.
  assert.match(
    helpCss,
    /\.help-categories button\.is-active\s*\{[\s\S]*background:\s*var\(--ros-brand-strong/,
  );
  assert.match(helpCss, /color:\s*var\(--ros-on-brand\)/);
  assert.doesNotMatch(
    helpCss,
    /var\(--(?:accent|surface|border|muted|text|on-accent)[a-z-]*[,)]/,
    "Help nao pode voltar a consumir a paleta legada: area nova usa apenas --ros-*",
  );
});

/*
 * V3-UX10 (Entregas V3, incremento 7): a Central de Entregas com zoom de 200%.
 * Um monitor de 1440x900 a 200% tem 720 px CSS, e a trava global mostrava o
 * aviso no lugar da Central. So a Central desce o piso, e so ate 600 px.
 */
test("V3-UX10: a Central de Entregas abre inteira com zoom de 200% e so ela", async () => {
  const gate = await import("./viewport-gate.js");
  // 1440, 1366 e 1280 a 200%; o piso exato.
  for (const width of [720, 683, 640, 600]) {
    const access = resolveViewportAccess({ width, pathname: "/app/delivery" });
    assert.equal(access.allowed, true, `/app/delivery @ ${width} deve abrir`);
    assert.equal(access.scope, "full", "abre a Central, nao uma consulta");
    assert.equal(access.reason, null);
  }
  // O celular em pe continua no aviso, e um pixel abaixo do piso tambem.
  for (const width of [599, 430, PHONE, 360]) {
    const access = resolveViewportAccess({ width, pathname: "/app/delivery" });
    assert.equal(access.allowed, false, `/app/delivery @ ${width} bloqueia`);
    assert.equal(access.reason, "operational-section");
  }
  // As outras rotas operacionais nao mudam: 720 px continua no aviso.
  for (const section of [
    "overview",
    "floor",
    "kitchen",
    "bar",
    "orders",
    "billing",
    "cash",
    "menu",
    "inventory",
    "reservations",
    "alerts",
  ]) {
    const access = resolveViewportAccess({
      width: 720,
      pathname: `/app/${section}`,
    });
    assert.equal(access.allowed, false, `${section} @ 720 continua no aviso`);
  }
  for (const pathname of ["/", "/kds", "/platform"])
    assert.equal(
      resolveViewportAccess({ width: 720, pathname }).allowed,
      false,
      `${pathname} @ 720 continua no aviso`,
    );
  // As de consulta continuam como consulta.
  for (const section of SMALL_SCREEN_SECTIONS)
    assert.equal(
      resolveViewportAccess({ width: 720, pathname: `/app/${section}` }).scope,
      "consultation",
    );
  // O piso mora num lugar so, e o hook o observa.
  assert.equal(gate.ZOOMED_MIN_WIDTH, 600);
  assert.equal(gate.ZOOMED_MIN_WIDTH_QUERY, "(min-width: 600px)");
  assert.match(hook, /window\.matchMedia\(ZOOMED_MIN_WIDTH_QUERY\)/);
  assert.match(hook, /zoomed\.removeEventListener\("change", sync\)/);
  assert.equal(isSmallScreenSection("delivery"), false, "nao e consulta");
});

test("V3-UX10: a troca de secao de dentro do painel avisa a trava — Pedidos nao abre a 720 px pela barra da Central", async () => {
  const gate = await import("./viewport-gate.js");
  const dashboard = await read("../pages/OperationalDashboard.tsx");
  assert.equal(
    gate.DASHBOARD_NAVIGATION_EVENT,
    "restaurant-os:dashboard-navigation",
  );
  // O `navigateDashboard` e o caminho de toda troca de secao (rail, barra de
  // baixo, "Mais", alertas). Logo depois do pushState/replaceState, o aviso.
  const start = dashboard.indexOf("const navigateDashboard = useCallback(");
  assert.ok(start > 0, "navigateDashboard existe");
  const body = dashboard.slice(start, dashboard.indexOf("setIntegrationRoute(null);", start));
  assert.match(
    body,
    /window\.history\[method\]\([^)]*\);\s*(?:\/\/[^\n]*\n\s*)*window\.dispatchEvent\(new Event\(DASHBOARD_NAVIGATION_EVENT\)\);/,
  );
  // O hook escuta o aviso e o voltar do navegador, e larga os dois.
  assert.match(hook, /addEventListener\(DASHBOARD_NAVIGATION_EVENT, route\)/);
  assert.match(hook, /removeEventListener\(DASHBOARD_NAVIGATION_EVENT, route\)/);
  assert.match(hook, /addEventListener\("popstate", route\)/);
  assert.match(hook, /removeEventListener\("popstate", route\)/);
});

test("KDS e plataforma são superfícies de tela grande", () => {
  for (const pathname of ["/kds", "/kds?queue=kitchen", "/platform"]) {
    const access = resolveViewportAccess({ width: PHONE, pathname });
    assert.equal(access.allowed, false);
    assert.equal(access.reason, "large-screen-surface");
  }
});

test("a raiz autenticada não entrega shell operacional no celular", () => {
  const access = resolveViewportAccess({ width: PHONE, pathname: "/" });
  assert.equal(access.allowed, false);
  assert.equal(access.reason, "operational-section");
});

test("largura desconhecida falha ABERTA e nunca esconde a operação", () => {
  for (const width of [Number.NaN, 0, undefined, null]) {
    const access = resolveViewportAccess({ width, pathname: "/app/floor" });
    assert.equal(
      access.allowed,
      true,
      "sem largura confiável, bloquear seria pior que permitir",
    );
  }
});

test("a oferta de modo garçom depende de permissão", () => {
  const blocked = { width: PHONE, pathname: "/app/floor" };
  assert.equal(
    resolveViewportAccess({ ...blocked, hasWaiterAccess: true }).offerWaiter,
    true,
  );
  assert.equal(
    resolveViewportAccess({ ...blocked, hasWaiterAccess: false }).offerWaiter,
    false,
    "oferecer /waiter sem table.view manda o operador para uma tela vazia",
  );
});

/* ---- Integração no App ---------------------------------------------------- */

test("App monta a trava antes de qualquer superfície administrativa", () => {
  const gateIndex = app.indexOf("if (!access.allowed)");
  // As âncoras miram a MONTAGEM (loader={...}), não o fork de strings de rota:
  // o aquecimento pré-login em App.tsx reusa `path.startsWith(...)` ANTES da
  // trava para baixar o chunk do destino enquanto a senha é digitada — e
  // baixar não é montar. O que a trava protege continua protegido: nenhuma
  // superfície administrativa monta antes dela, e são os `loader={...}` que
  // marcam onde cada superfície de fato monta.
  const platformIndex = app.indexOf("loader={loadPlatformAccountsPage}");
  const waiterIndex = app.indexOf("loader={loadWaiterApp}");
  const dashboardIndex = app.indexOf("loader={loadOperationalDashboard}");

  assert.ok(gateIndex > 0, "App precisa consultar a decisão da trava");
  assert.ok(
    gateIndex < platformIndex,
    "a trava deve preceder a área de plataforma",
  );
  assert.ok(gateIndex < waiterIndex, "a trava avalia /waiter e o libera");
  assert.ok(
    gateIndex < dashboardIndex,
    "o dashboard operacional não pode montar atrás da trava",
  );

  const loginIndex = app.indexOf("<LoginPage />");
  assert.ok(
    loginIndex < gateIndex,
    "o login precisa abrir no celular — autenticar vem antes da trava",
  );

  const setPasswordIndex = app.indexOf("<SetPasswordPage />");
  assert.ok(
    setPasswordIndex < gateIndex,
    "definir senha por link precisa abrir no celular",
  );
});

test("a trava desmonta o shell em vez de sobrepor", () => {
  assert.match(
    app,
    /if \(!access\.allowed\) \{\s*return <SmallScreenGate/,
    "retorno antecipado: nada de 12 queries pollando atrás da tela",
  );
});

/* ---- Tela de contenção ---------------------------------------------------- */

test("a tela de contenção é acessível e oferece as duas saídas", () => {
  assert.match(gate, /<main\b/, "estado terminal ocupa a página");
  assert.match(gate, /<h1 className="ros-screen-gate-title">/);
  assert.equal(
    [...gate.matchAll(/<h1\b/g)].length,
    1,
    "a tela sem shell é dona do único H1",
  );
  assert.match(gate, /href="\/waiter\/tables"/);
  assert.match(gate, /access\.allowedSections\.map/);
  assert.match(gate, /dashboardSectionPath\(section\)/);
  assert.match(
    gate,
    /aria-label=\{t\("viewportGate\.consultationAria"\)\}/,
    "a lista de saídas precisa de nome acessível",
  );
});

test("nenhuma string da tela de contenção nasce fora de t()", () => {
  // Nome de marca não se traduz — a tela de boot usa o mesmo literal.
  const BRAND = new Set([">Restaurant OS<"]);
  const literals = (
    gate.match(
      />[ \n]*[A-ZÁÉÍÓÚÂÊÔÃÕÇ][A-Za-zÁ-úç]+(?: [A-Za-zÁ-úç]+){1,6}[ \n]*</g,
    ) ?? []
  ).filter((literal) => !BRAND.has(literal.trim()));

  assert.deepEqual(
    literals,
    [],
    `texto literal em JSX: ${JSON.stringify(literals)}`,
  );
});

test("as chaves existem nos DOIS catálogos", () => {
  const keys = [
    "brandTagline",
    "eyebrow",
    "title",
    "detailOperational",
    "detailLargeSurface",
    "waiterCta",
    "waiterCtaHint",
    "consultationAria",
    "consultationLabel",
    "diagnostic",
  ];
  for (const catalog of [ptBR, enUS]) {
    assert.match(catalog, /^ {2}viewportGate: \{$/m);
    for (const key of keys) {
      assert.match(
        catalog,
        new RegExp(`^ {4}${key}:`, "m"),
        `chave ausente: viewportGate.${key}`,
      );
    }
  }
});

/* ---- CSS ------------------------------------------------------------------ */

test("a tela respeita tema, alvo de toque e redução de movimento", () => {
  assert.match(gateCss, /\[data-theme="dark"\] \.ros-screen-gate \{/);
  assert.match(gateCss, /@media \(prefers-reduced-motion: reduce\)/);
  assert.match(
    gateCss,
    /animation: none;/,
    "o movimento de entrada precisa ser desligável",
  );

  const touchTargets = [...gateCss.matchAll(/min-height:\s*(\d+)px/g)].map(
    (match) => Number(match[1]),
  );
  assert.ok(touchTargets.length >= 2, "os controles devem declarar altura");
  for (const target of touchTargets) {
    assert.ok(
      target >= 44,
      `alvo de toque de ${target}px é pequeno para dedo em movimento`,
    );
  }

  const smallFonts = [...gateCss.matchAll(/font-size:\s*(\d+(?:\.\d+)?)px/g)]
    .map((match) => Number(match[1]))
    .filter((size) => size < 11);
  assert.deepEqual(
    smallFonts,
    [],
    "nada abaixo de 11px numa tela lida em celular",
  );
});

test("o hook observa media query, não innerWidth em render", () => {
  assert.match(hook, /window\.matchMedia\(ADMIN_MIN_WIDTH_QUERY\)/);
  assert.match(hook, /addEventListener\("change", sync\)/);
  assert.match(hook, /removeEventListener\("change", sync\)/);
  assert.match(
    hook,
    /orientationchange/,
    "girar o tablet precisa reavaliar a decisão",
  );
});
