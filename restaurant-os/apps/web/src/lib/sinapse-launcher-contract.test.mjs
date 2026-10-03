import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

/**
 * O BOTÃO FLUTUANTE DA SINAPSE — o único elemento de IA que aparece em TODAS
 * as telas do sistema.
 *
 * Justamente por estar em todo lugar, cada defeito dele se multiplica por
 * tela. A revisão de 16/08/2026 encontrou quatro, e este contrato existe para
 * que nenhum volte:
 *
 *  1. tinta fixa em branco sobre um accent que a filial escolhe;
 *  2. o estado "chamando" repintado de âmbar, medindo 2,15:1 — o estado mais
 *     urgente do sistema era o menos legível dele;
 *  3. duas animações infinitas no canto do olho, durante o serviço, que
 *     `prefers-reduced-motion` não desligava;
 *  4. o botão nomeava um aviso e levava a uma conversa vazia.
 *
 * DESLIGADO EM 03/10/2026, por decisão do dono ("desativar o pergunte à
 * Sinapse — ele vai ficar em outro lugar futuramente"). O botão não aparece
 * em tela nenhuma; a Sinapse segue inteira na seção dela no trilho. O código
 * fica atrás de UMA constante (`SINAPSE_FLOATING_LAUNCHER` no AppShell) para a
 * casa nova reaproveitar o caminho e o contador — e as quatro regras acima
 * continuam valendo para quando ele voltar.
 */

const [shell, dashboard, shellCss, globalCss] = await Promise.all([
  readFile(new URL("../components/layout/AppShell.tsx", import.meta.url), "utf8"),
  readFile(
    new URL("../pages/OperationalDashboard.tsx", import.meta.url),
    "utf8",
  ),
  readFile(
    new URL("../features/shell/operations-shell-v2.css", import.meta.url),
    "utf8",
  ),
  readFile(new URL("../styles.css", import.meta.url), "utf8"),
]);

/**
 * Corpo do bloco CSS cujo seletor casa com `pattern`.
 *
 * O padrão é uma expressão ANCORADA no início da linha de propósito: buscar
 * `.sinapse-fab.has-nudge` por substring casava primeiro com
 * `.sinapse-fab.has-nudge > span`, três regras acima, e o teste passava a
 * afirmar coisas sobre o bloco errado.
 */
function cssBlock(source, pattern) {
  const match = pattern.exec(source);
  assert.notEqual(match, null, `seletor ausente: ${pattern}`);
  const open = source.indexOf("{", match.index + match[0].length - 1);
  let depth = 1;
  for (let i = open + 1; i < source.length; i += 1) {
    if (source[i] === "{") depth += 1;
    if (source[i] === "}") {
      depth -= 1;
      if (depth === 0) return semComentarios(source.slice(open + 1, i));
    }
  }
  assert.fail(`bloco não fechado: ${pattern}`);
}

/**
 * Comentário fora, preservando o comprimento.
 *
 * Sem isto o contrato ACUSA A SI MESMO: o bloco corrigido traz uma nota
 * explicando que `color: #fff` e `#ef4444` saíram dali, e a nota casa com a
 * busca. O primeiro vermelho deste arquivo foi exatamente esse — o mesmo falso
 * positivo que `print-theme-contract` já tinha pago. Substituir por espaço em
 * vez de recortar mantém os índices válidos.
 */
function semComentarios(css) {
  return css.replace(/\/\*[\s\S]*?\*\//g, (trecho) => " ".repeat(trecho.length));
}

test("a tinta do launcher é medida, nunca branco fixo", () => {
  const base = cssBlock(globalCss, /^.sinapse-fab {/m);
  const shellOverride = cssBlock(shellCss, /^.ros-operations-shell .sinapse-fab {/m);

  // Os dois apontam para o mesmo valor medido (>= 4,5:1). A folha global usa o
  // alias legado `--on-accent`; o arquivo do shell usa o canônico, porque ele
  // está na catraca de adoção de tokens e o alias contaria como dívida nova.
  assert.match(base, /color:\s*var\(--on-accent\)/);
  assert.match(shellOverride, /color:\s*var\(--ros-on-brand\)/);

  // A regra do shell é MAIS específica que a base: branco fixo aqui vence a
  // medição e foi exatamente o que aconteceu até 16/08/2026.
  assert.doesNotMatch(
    shellOverride,
    /color:\s*(?:#fff(?:fff)?|white)\b/i,
    "o branco fixo voltou para o launcher",
  );
});

test("o estado “chamando” não repinta o botão com uma cor que não foi medida", () => {
  const calling = cssBlock(globalCss, /^.sinapse-fab.has-nudge {/m);

  // Âmbar com texto claro media 2,15:1. O fundo tem de continuar sendo o
  // accent, cuja tinta é medida; a chamada vive no anel e no contador.
  assert.doesNotMatch(
    calling,
    /background/,
    "o estado de chamada voltou a repintar o fundo do botão",
  );
  assert.match(calling, /box-shadow/);

  // O contador vermelho: `#ef4444` com branco media 3,76:1.
  const badge = cssBlock(globalCss, /^.sinapse-fab-badge {/m);
  assert.doesNotMatch(badge, /#ef4444/i);
  assert.match(badge, /background:\s*var\(--ros-danger\)/);
  // No escuro o vermelho é clareado e a tinta precisa inverter — escopada em
  // `@media screen` para não vazar para o papel.
  assert.match(
    globalCss,
    /@media screen \{\s*\[data-theme="dark"\] \.sinapse-fab-badge/,
  );
});

test("nada pulsa para sempre no canto de quem está operando", () => {
  // O halo e a chamada eram `infinite`. Um restaurante em serviço já é caótico.
  assert.doesNotMatch(
    globalCss,
    /animation:[^;]*sinapse-fab-halo[^;]*infinite/,
    "o halo infinito voltou",
  );
  assert.doesNotMatch(
    globalCss,
    /sinapse-fab-call/,
    "o pulso infinito de chamada voltou",
  );

  // Quem pede menos movimento recebe menos movimento — inclusive a entrada.
  const reduced = globalCss.slice(
    globalCss.indexOf("@media (prefers-reduced-motion: reduce)", globalCss.indexOf(".sinapse-fab")),
  );
  assert.match(reduced.slice(0, 400), /\.sinapse-fab \{\s*animation:\s*none/);
});

test("o botão leva ao lugar que o rótulo promete", () => {
  // O rótulo vira o título do aviso; o clique tem de levar ao painel onde
  // aquele aviso existe, e não a um campo de texto vazio.
  assert.match(shell, /onAskSinapse\?:\s*\(openChat: boolean\) => void/);
  assert.match(shell, /onAskSinapse\(!topNudge\)/);
  assert.match(dashboard, /\(openChat\) => \{/);
  assert.match(dashboard, /if \(openChat\) setSinapseChatNonce/);

  // E o contador conta o mesmo que a tela mostra: `INFO` fica de fora nos dois.
  assert.match(
    shell,
    /\.filter\(\s*\(nudge\) => nudge\.severity !== "INFO",?\s*\)/,
  );
});

test("o botão flutuante está desligado em todo o painel (decisão do dono, 03/10/2026)", () => {
  // Uma chave só, desligada, com a decisão escrita ao lado.
  assert.match(shell, /const SINAPSE_FLOATING_LAUNCHER = false;/);
  const decision = shell.slice(
    shell.lastIndexOf("/*", shell.indexOf("const SINAPSE_FLOATING_LAUNCHER")),
    shell.indexOf("const SINAPSE_FLOATING_LAUNCHER"),
  );
  assert.match(decision, /decisao do dono/);
  assert.match(decision, /03\/10\/2026/);

  // O botão só existe atrás dela...
  const fab = shell.indexOf("className={`sinapse-fab");
  assert.notEqual(fab, -1, "o botão continua no código, para a casa nova");
  const gate = shell.lastIndexOf("{SINAPSE_FLOATING_LAUNCHER && onAskSinapse", fab);
  assert.notEqual(gate, -1, "o botão renderiza sem passar pela chave");
  assert.ok(fab - gate < 200, "a chave é a condição do próprio botão, não de outro bloco");
  // ...e a consulta de avisos, que só alimentava o contador dele, não roda.
  assert.match(
    shell,
    /enabled: Boolean\(SINAPSE_FLOATING_LAUNCHER && token && onAskSinapse\)/,
  );

  // Nenhum outro componente desenha o botão por fora da chave.
  const src = fileURLToPath(new URL("..", import.meta.url));
  const culpados = [];
  const visit = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) visit(path);
      else if (/\.tsx?$/.test(entry.name) && !/\.test\./.test(entry.name)) {
        const code = readFileSync(path, "utf8");
        if (/sinapse-fab/.test(code) && !path.endsWith(join("layout", "AppShell.tsx")))
          culpados.push(path.slice(src.length));
      }
    }
  };
  visit(src);
  assert.deepEqual(culpados, [], `botão da Sinapse desenhado fora do AppShell: ${culpados.join(", ")}`);

  // A Sinapse continua alcançável pela seção dela: o caminho que o botão usava
  // continua ligado no painel, só sem botão que o chame.
  assert.match(dashboard, /onAskSinapse=\{\s*visibleSections\.includes\("ai"\)/);
});

test("nenhuma tela guarda mais o canto de baixo para o botão", () => {
  // A cessão do canto (X23) e o atributo dela saíram com o botão.
  const layout = fileURLToPath(new URL("../components/layout/", import.meta.url));
  assert.ok(
    !readdirSync(layout).includes("sinapse-launcher-yield.ts"),
    "a cessão do canto voltou",
  );
  assert.doesNotMatch(shellCss, /data-sinapse-yield/);
  // As reservas que cada tela fazia para o círculo de 50 px.
  const kds = readFileSync(new URL("../kds/kds.css", import.meta.url), "utf8");
  assert.doesNotMatch(kds, /--kds-fab-reserve/);
  const delivery = readFileSync(
    new URL("../components/delivery/delivery-v2.css", import.meta.url),
    "utf8",
  );
  assert.doesNotMatch(
    delivery,
    /inset-inline-end: calc\(var\(--rd-gutter\) \+ 3\.875rem\)/,
  );
  const dock = readFileSync(
    new URL("../components/delivery/delivery-workspace.css", import.meta.url),
    "utf8",
  );
  assert.doesNotMatch(dock, /margin-inline-end: 3\.75rem/);
  const panels = readFileSync(
    new URL("../components/settings/storefront/storefront-panels.css", import.meta.url),
    "utf8",
  );
  assert.doesNotMatch(panels, /\.sfx-pvnav \{[^}]*padding-right/);
});
