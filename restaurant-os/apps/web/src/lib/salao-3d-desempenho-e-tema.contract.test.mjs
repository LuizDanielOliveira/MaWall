import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

/*
 * O SALAO 3D: O LAÇO DA SOMBRA E OS DOIS HORARIOS (09/09/2026).
 *
 * Relato: "ta muito travando, e ta dando erros no console" e "o novo salao 3d
 * nao esta reagindo a light mode e dark mode".
 *
 * O travamento tinha UMA causa. O three 0.184 removeu o PCFSoftShadowMap; o
 * codigo pedia esse tipo em dois lugares. O three avisa e rebaixa para
 * PCFShadowMap dentro do render; o `configure()` do react-three-fiber e um
 * layout effect SEM lista de dependencias, entao ele reescreve o tipo pedido a
 * cada render do <StudioRetainedCanvas>; a comparacao `oldType !== gl.shadowMap.type` liga
 * `needsUpdate`, e o mapa de 2048x2048 e redesenhado inteiro — anulando o
 * StudioShadowCache desde o primeiro quadro.
 *
 * NENHUMA das afirmacoes deste arquivo aparece como erro de compilacao. Trocar
 * "percentage" por `shadows`, ou reimportar o PCFSoftShadowMap, devolve o
 * travamento em silencio, e a unica pista seria um aviso no console que quase
 * ninguem le. Por isso o contrato mora aqui.
 */

const lib = dirname(fileURLToPath(import.meta.url));
const mapa = join(lib, "..", "components", "floor-map");

/*
 * O contrato le CODIGO, nunca prosa. Um comentario que explica o laço da sombra
 * cita "PCFSoftShadowMap" e "<StudioRetainedCanvas>" — e o teste ficaria vermelho por causa da
 * propria explicacao que existe para impedir a regressao. Blocos /* ... *\/ e
 * linhas iniciadas por // saem antes de qualquer asserção estrutural.
 */
const semComentarios = (texto) =>
  texto
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .split("\n")
    .filter((linha) => !linha.trimStart().startsWith("//"))
    .join("\n");
const ler = (nome) =>
  semComentarios(readFileSync(join(mapa, nome), "utf8").replace(/\r\n/g, "\n"));

const cena = ler("SalonStudioScene.tsx");
const luz = ler("StudioMaterialLighting.tsx");
const arcade = ler("useSalonArcade.ts");
const superficies = ler("studio-surface-maps.ts");
const tema = ler("studio-theme.ts");
const poca = ler("StudioOccupancyGlow.tsx");

test("os dois lados pedem o MESMO tipo de mapa de sombra que o three usa", () => {
  // 1. O <StudioRetainedCanvas>: `shadows` booleano vira PCFSoftShadowMap dentro do fiber.
  assert.match(
    cena,
    /<StudioRetainedCanvas[^>]*\sshadows="percentage"/,
    'o <StudioRetainedCanvas> tem de pedir shadows="percentage" (PCFShadowMap), nunca o booleano',
  );
  assert.doesNotMatch(
    cena,
    /<StudioRetainedCanvas[^>]*\sshadows(\s|\/?>)/,
    "shadows sem valor volta a pedir o tipo que o three rebaixa a cada quadro",
  );

  // 2. A iluminacao, que reescreve o tipo depois que o fiber ja configurou.
  assert.doesNotMatch(
    luz,
    /PCFSoftShadowMap/,
    "PCFSoftShadowMap foi removido no three 0.184: pedir de novo reabre o laço",
  );
  assert.match(luz, /gl\.shadowMap\.type = PCFShadowMap;/, "a iluminacao fixa o tipo que o three de fato usa");
});

test("o cache do mapa de sombra continua desligando o redesenho automatico", () => {
  const cache = ler("StudioShadowCache.tsx");
  assert.match(cache, /gl\.shadowMap\.autoUpdate = false/, "sem isto o mapa e redesenhado todo quadro");
});

test("o arcade devolve identidade estavel, senao o memo() da cena nao vale nada", () => {
  assert.match(
    arcade,
    /return useMemo\(\(\) => \(\{ guests, trips, finishTrip, reducedMotion \}\), \[guests, trips, finishTrip, reducedMotion\]\);/,
    "um literal novo a cada render derruba o memo() e faz o <StudioRetainedCanvas> renderizar por nada",
  );
});

test("as texturas procedurais sao calculadas uma vez por superficie, nao por canvas", () => {
  assert.match(superficies, /const bytesBySurface = new Map<StudioSurface, SurfaceBytes>\(\);/);
  assert.match(
    superficies,
    /const cached = bytesBySurface\.get\(surface\);\s*\n\s*if \(cached\) return cached;/,
    "o calculo e puro: repetir por canvas so gasta tempo de render",
  );
  // Cada canvas continua dono das SUAS DataTexture: o dispose nao pode sumir.
  assert.match(superficies, /new DataTexture\(bytes, SIZE, SIZE, RGBAFormat, UnsignedByteType\)/);
});

test("o degrade radial e uma textura para o salao inteiro", () => {
  const sombra = ler("StudioContactShadow.tsx");
  assert.match(sombra, /const texture = studioRadialFalloff\(\);/, "uma por movel eram N texturas identicas");
  assert.doesNotMatch(sombra, /new DataTexture\(/, "a sombra de contato nao cria mais a sua propria textura");
});

test("o tema muda quanta luz existe, e nao a paleta dos moveis", () => {
  // Claro: multiplicadores neutros e nenhuma poça. Escuro: sala apagada e poça.
  assert.match(tema, /light: \{[^}]*ambient: 1[^}]*occupancyGlow: 0,/s, "de dia nao ha poça de luz");
  const escuro = tema.match(/dark: \{(.*?)\},/s)?.[1] ?? "";
  assert.ok(escuro.includes("occupancyGlow: .55"), "a mesa ocupada acende no escuro");
  for (const menor of ["ambient: .5", "hemisphere: .4", "key: .3", "exposure: .84"]) {
    assert.ok(escuro.includes(menor), `o escuro tem de baixar ${menor}`);
  }
  assert.ok(escuro.includes("pendant: 2.2"), "no escuro as pendentes viram a fonte principal");
});

test("a cor da poça vem da folha, nao de um hex novo cravado no TSX", () => {
  assert.match(
    tema,
    /getPropertyValue\('--ros-brand-action'\)/,
    "o design system ja troca --ros-brand-action de #c63817 para #ff6b4a no escuro",
  );
  assert.match(tema, /READABLE_COLOR\.test\(value\) \? value : studioMaterialTokens\.glowFallback/);
  // A leitura acontece na troca de tema, nunca dentro do laço de quadros.
  assert.match(tema, /useEffect\(\(\) => \{ setGlowColor\(readStudioGlowColor\(\)\); \}, \[resolved\]\);/);
});

test("o token que a poça consome realmente troca entre os dois temas na folha", () => {
  // A cena le `--ros-brand-action`. Se a folha parar de troca-lo no bloco
  // escuro, a poça continua acendendo — na cor do tema claro, e ninguem
  // percebe pelo TypeScript. Este e o outro lado do contrato de cor.
  const tokens = readFileSync(join(mapa, "..", "..", "design-system", "v2", "tokens.css"), "utf8");
  const claro = tokens.indexOf("--ros-color-forest-600: #c63817;");
  const escuro = tokens.indexOf("--ros-color-forest-600: #ff6b4a;");
  assert.ok(claro > 0, "o tema claro define a brasa em #c63817");
  assert.ok(escuro > claro, "o bloco escuro redefine a brasa em #ff6b4a depois do claro");
  assert.match(
    tokens,
    /--ros-brand-action: var\(--ros-color-forest-600\);/,
    "--ros-brand-action tem de seguir o token que troca com o tema",
  );
  // E o valor de reserva do salao acompanha o tema escuro, que e quando a poça
  // existe: o showroom autonomo nao carrega tokens.css e cai nele.
  const reserva = JSON.parse(
    readFileSync(join(mapa, "studio-materials", "theme.json"), "utf8"),
  );
  assert.equal(reserva.glowFallback, "#ff6b4a");
});

test("a poça e geometria: acender uma luz por mesa recompilaria a cena inteira", () => {
  assert.match(poca, /blending=\{AdditiveBlending\}/, "poça de luz soma, nao pinta");
  assert.doesNotMatch(poca, /<pointLight|<spotLight/, "uma luz por mesa estoura uniforms e recompila material");
  assert.match(poca, /map=\{studioRadialFalloff\(\)\}/, "reusa o degrade que a sombra de contato ja tem");

  // A contagem de luzes da cena nao pode variar com o tema pelo mesmo motivo.
  const pontuais = [...luz.matchAll(/<pointLight/g)].length;
  assert.equal(pontuais, 2, "duas pendentes nos dois temas: mudar a contagem recompila todo material");
});

test("so mesa com gente acende, e nunca no modo de edicao", () => {
  const status = ler("studio-status.ts");
  for (const aceso of ["OCCUPIED", "ORDER_IN_PROGRESS", "WAITING_SERVICE", "WAITING_PAYMENT"]) {
    assert.ok(status.includes(`'${aceso}'`), `${aceso} conta como mesa ocupada`);
  }
  const conjunto = status.match(/STUDIO_OCCUPIED_STATUS[^;]*;/s)?.[0] ?? "";
  for (const apagado of ["AVAILABLE", "DIRTY", "BLOCKED"]) {
    assert.ok(!conjunto.includes(`'${apagado}'`), `${apagado} nao pode acender a poça`);
  }
  assert.match(
    cena,
    /!editing && STUDIO_OCCUPIED_STATUS\.has\(table\.status\)/,
    "arrumando movel o salao nao esta em serviço",
  );
});

test("trocar de tema nao recria o renderer nem a arvore da cena", () => {
  // A leitura do tema fica FORA do <StudioRetainedCanvas>, e desce como propriedade.
  const leitura = cena.indexOf("const theme = useStudioTheme();");
  const canvas = cena.indexOf("<StudioRetainedCanvas");
  assert.ok(leitura > 0 && leitura < canvas, "o tema e lido antes do <StudioRetainedCanvas>, nao dentro dele");
  assert.match(cena, /<StudioMaterialLighting theme=\{theme\} \/>/);
  assert.match(cena, /<StudioSceneLighting [^>]*theme=\{theme\}/);
  // A fabrica do renderer nao pode passar a depender do tema. Desde
  // 04/10/2026 ela depende do modo leve — lido UMA vez na montagem
  // (`useState(readStudioLite)`), entao nunca muda com a cena aberta.
  assert.match(
    cena,
    /return guardStudioRendererFactory\(factory, markUnavailable\);\s*\}, \[props\.requireWebGL, markUnavailable, rendererLiteAtMount\]\)/,
    "se o tema entrar aqui, cada troca derruba o contexto WebGL",
  );
  assert.match(cena, /const \[rendererLiteAtMount\] = useState\(readStudioLite\);/);
});
