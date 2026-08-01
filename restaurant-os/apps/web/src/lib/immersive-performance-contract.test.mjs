import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const [policy, platform, platformStyles, brain, brainStyles] =
  await Promise.all([
    readFile(new URL("./immersive-performance.ts", import.meta.url), "utf8"),
    readFile(new URL("../pages/PlatformUniverse.tsx", import.meta.url), "utf8"),
    readFile(new URL("../pages/platform-accounts.css", import.meta.url), "utf8"),
    readFile(
      new URL("../components/brain/CerebroImersivo.tsx", import.meta.url),
      "utf8",
    ),
    readFile(
      new URL("../components/brain/sinapse-live.css", import.meta.url),
      "utf8",
    ),
  ]);

test("immersive render policy caps DPR and reacts to motion and visibility", () => {
  assert.match(policy, /MOBILE_DPR_CAP\s*=\s*1\.25/);
  assert.match(policy, /DESKTOP_DPR_CAP\s*=\s*1\.75/);
  assert.match(policy, /prefers-reduced-motion:\s*reduce/);
  assert.match(policy, /document\.addEventListener\("visibilitychange"/);
  assert.match(
    policy,
    /shouldAnimate:\s*isDocumentVisible\s*&&\s*!prefersReducedMotion/,
  );
});

test("platform universe switches its fiber loop to on-demand rendering", () => {
  assert.match(platform, /useImmersiveRenderPolicy\(\)/);
  assert.match(platform, /dpr=\{dpr\}/);
  assert.match(
    platform,
    /frameloop=\{shouldAnimate\s*\?\s*"always"\s*:\s*"demand"\}/,
  );
  assert.match(platform, /speed=\{shouldAnimate\s*\?\s*0\.4\s*:\s*0\}/);
  assert.doesNotMatch(platform, /dpr=\{\[1,\s*2\]\}/);
  assert.doesNotMatch(platform, /setInterval\s*\(/);
  assert.doesNotMatch(platform, /setTick/);
  assert.match(platform, /if \(!continuous\) invalidate\(\)/);
  assert.match(platform, /continuous=\{shouldAnimate\}/);
  assert.match(
    platformStyles,
    /@media \(prefers-reduced-motion:\s*reduce\)[\s\S]*?\.pu-live\.on::before[\s\S]*?animation:\s*none/,
  );
});

/**
 * Este contrato protege PROPRIEDADES, nao nomes de classe.
 *
 * A versao anterior casava `slg-graph-panel`, `.slg-packet-flight.is-snapshot`
 * e `animation-play-state: paused` — literais da encarnacao antiga do grafo.
 * Quando a tela foi reescrita como "Universo Operacional da Sinapse" (prefixo
 * `su-`), o teste passou a reprovar por renomeacao enquanto TODAS as garantias
 * que ele existe para defender continuavam valendo, e algumas mais fortes: o
 * bloco de movimento reduzido hoje neutraliza a animacao de tudo sob
 * `.sinapse-live.universo` com `!important`, em vez de apagar duas regras
 * nomeadas.
 *
 * Um contrato que reprova por renomeacao treina quem mexe a relaxar o contrato.
 * As assercoes abaixo continuam falhando se voltar Three.js, laco de render,
 * aleatoriedade ou grafo ilimitado — que e o que importa.
 */
test("Sinapse live graph is event-driven DOM/SVG and owns no render loop", () => {
  // Sem WebGL: o contrato do repositorio proibe Three.js nesta tela.
  assert.doesNotMatch(brain, /@react-three|from\s+["']three|<Canvas/);
  // Desenho em SVG dentro de um palco declarado.
  assert.match(brain, /<svg/);
  assert.match(brain, /className="su-stage/);
  // Grafo limitado: sem teto, uma filial grande derruba a aba.
  assert.match(brain, /visibleHubs\.slice\(0,\s*\d+\)/);
  // Para de trabalhar quando a aba sai de vista.
  assert.match(brain, /document\.addEventListener\("visibilitychange"/);
  assert.match(brain, /prefers-reduced-motion:\s*reduce/);
  assert.match(brain, /sessionStorage\.getItem\("ros-sinapse-demo"\)/);
  // Determinismo: orbitas derivadas dos dados, nunca sorteadas.
  assert.doesNotMatch(brain, /Math\.random\s*\(/);
  // Orientado a evento, nao a quadro.
  assert.doesNotMatch(brain, /requestAnimationFrame\s*\(/);
  assert.doesNotMatch(brain, /cancelAnimationFrame\s*\(/);

  // Movimento reduzido precisa neutralizar de fato: duracao desprezivel E uma
  // unica iteracao. So encurtar deixaria a animacao repetindo para sempre.
  const reducedMotion = brainStyles.match(
    /@media \(prefers-reduced-motion:\s*reduce\)\s*\{[\s\S]*?\n\}/,
  );
  assert.ok(reducedMotion, "sinapse-live.css sem bloco de movimento reduzido");
  assert.match(reducedMotion[0], /animation-duration:\s*0\.0+1ms/);
  assert.match(reducedMotion[0], /animation-iteration-count:\s*1/);
  assert.match(reducedMotion[0], /animation:\s*none/);
});
