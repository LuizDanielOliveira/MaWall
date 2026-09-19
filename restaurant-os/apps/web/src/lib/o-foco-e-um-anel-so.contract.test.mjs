import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

/**
 * O FOCO E UM ANEL SO — E ELE NAO E A BORDA.
 *
 * FOTO DO DONO, 18/09/2026, sobre a busca da doca de Entregas: "melhorar esse
 * css!!! duas bordas! uma fora e outra dentro (...) muito ruim!!!".
 *
 * Ele estava certo e a causa era exata. `.rd-triage-search:focus-within`
 * pintava DUAS coisas de uma vez:
 *
 *     border-color: var(--ros-focus-color);
 *     box-shadow: 0 0 0 2px color-mix(... --ros-focus-color 30% ...);
 *
 * — uma borda de 1px e um halo de 2px na MESMA cor, encostados. Dois aneis
 * concentricos. E `--ros-focus-color` e `#c63817` (tokens.css): o vermelho da
 * marca, que nesta casa NAO e estado.
 *
 * Era a UNICA das ~20 regras de foco da folha que fazia isso — todas as
 * outras marcam foco com `outline` + `outline-offset`, que nao ocupa espaco e
 * desenha uma linha so, destacada do corpo. Uma regra fora do padrao nao se
 * ve lendo o arquivo de cima a baixo; se ve assim.
 *
 * O CONTRATO E SOBRE A FOLHA INTEIRA, e nao sobre aquela regra: a proxima
 * pilula que alguem escrever nasce cobrada. E a prova de que a foto do dono
 * nao volta.
 */

const css = await readFile(
  new URL("../components/delivery/delivery-v2.css", import.meta.url),
  "utf8",
);

/** Todas as regras (seletor + corpo) da folha, sem entrar em @media. */
function regrasDeFoco(texto) {
  const achadas = [];
  for (const [, seletor, corpo] of texto.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (!/:focus-(visible|within)/.test(seletor)) continue;
    achadas.push({ seletor: seletor.trim().replace(/\s+/g, " "), corpo });
  }
  return achadas;
}

test("a folha tem regras de foco de sobra para o contrato valer", () => {
  // Menos que isso significa que o parser parou de achar, e um contrato que
  // nao acha nada passa verde sem olhar nada.
  assert.ok(
    regrasDeFoco(css).length >= 15,
    `esperava ao menos 15 regras de foco, achei ${regrasDeFoco(css).length}`,
  );
});

test("nenhuma regra de foco pinta a cor do foco na borda", () => {
  const culpadas = regrasDeFoco(css)
    .filter(({ corpo }) => /border-color:\s*var\(--ros-focus-color\)/.test(corpo))
    .map(({ seletor }) => seletor);
  assert.deepEqual(
    culpadas,
    [],
    `foco na borda e o anel de dentro da foto do dono:\n${culpadas.join("\n")}`,
  );
});

test("nenhuma regra de foco desenha um halo de box-shadow", () => {
  const culpadas = regrasDeFoco(css)
    .filter(({ corpo }) => /box-shadow:\s*0 0 0/.test(corpo))
    .map(({ seletor }) => seletor);
  assert.deepEqual(
    culpadas,
    [],
    `halo no foco e o anel de fora da foto do dono; o padrao da casa e outline:\n${culpadas.join("\n")}`,
  );
});

/**
 * "Marca o foco em si mesmo" != "reage ao foco de outro".
 *
 * `.rd-mbx-marker:focus-visible .rd-mbx-tip` REVELA um balao quando o PINO
 * recebe foco: o foco esta no pino, o estilo esta no balao, e o balao nao tem
 * anel nenhum a desenhar. Exigir `outline` dessa regra seria pedir que o
 * balao se anelasse sozinho.
 *
 * O teste, entao, e posicional: a pseudo-classe tem de estar no ULTIMO
 * composto do seletor — sem combinador (espaco, `>`, `+`, `~`) depois dela.
 */
function marcaOProprioFoco(parte) {
  const achou = /:focus-(?:visible|within)/.exec(parte);
  if (!achou) return false;
  const depois = parte.slice(achou.index + achou[0].length);
  return !/[\s>+~]/.test(depois.trim().length ? depois : "");
}

test("toda regra que marca o proprio foco usa outline", () => {
  const mudas = regrasDeFoco(css)
    .filter(({ seletor }) => seletor.split(",").some(marcaOProprioFoco))
    .filter(({ corpo }) => !/outline:/.test(corpo))
    .map(({ seletor }) => seletor);
  assert.deepEqual(
    mudas,
    [],
    `regra de foco sem \`outline\` nao marca foco nenhum (ou marca de outro jeito):\n${mudas.join("\n")}`,
  );
});

test("o proprio contrato sabe separar marcar de revelar", () => {
  // Autoteste: sem isto, um erro no reconhecedor faria a regra 4 passar
  // verde sem olhar regra nenhuma.
  assert.equal(marcaOProprioFoco('[data-ui] .rd-tab:focus-visible'), true);
  assert.equal(
    marcaOProprioFoco('.rd-mbx-marker:focus-visible .rd-mbx-tip'),
    false,
  );
  assert.equal(marcaOProprioFoco(".rd-x:focus-within"), true);
  assert.equal(marcaOProprioFoco(".rd-x:focus-within > .y"), false);
  assert.equal(marcaOProprioFoco(".rd-x:hover"), false);
});

test("a busca da doca tem UMA aresta em repouso, e ela e neutra", () => {
  const alvo = '[data-ui-version="2"] .rd-triage-search {';
  const de = css.indexOf(alvo);
  assert.notEqual(de, -1, "a pilula da busca sumiu da folha");
  const corpo = css.slice(de + alvo.length, css.indexOf("\n}", de));
  const borda = /border:\s*([^;]+);/.exec(corpo);
  assert.ok(borda, "a pilula da busca ficou sem aresta nenhuma");
  // `transparent` era a borda-fantasma que so existia para reservar lugar
  // para a borda vermelha do foco. Sem ela, o campo nao parece um campo.
  assert.doesNotMatch(
    borda[1],
    /transparent/,
    "borda transparente e aresta que nao existe: o campo some no vidro",
  );
  assert.match(
    borda[1],
    /var\(--ros-border/,
    "a aresta em repouso e neutra; a cor da marca fica para o foco",
  );
});

test("o par CRUZADO nao volta: quem desenha anel na caixa apaga o do filho", async () => {
  /*
   * O DEFEITO QUE ESTE CASO EXISTE PARA PEGAR, e que os quatro casos acima
   * deixaram passar por um motivo estrutural: eles leem UM elemento por vez, e
   * este par mora em DUAS FOLHAS.
   *
   * `design-system/v2/foundations.css` da a TODO campo focado
   * `box-shadow: var(--ros-focus-ring)` — um anel colado no campo. Quando uma
   * folha de tela poe TAMBEM um anel no `:focus-within` da caixa que envolve
   * esse campo, a tela mostra DOIS: o de dentro, do campo, e o de fora, da
   * caixa. Nenhuma das duas folhas parece errada sozinha.
   *
   * O dono fotografou isto duas vezes, com meses de diferenca: "duas bordas!
   * uma fora e outra dentro. muito ruim!!!". O #287 consertou um par
   * DIFERENTE (borda e sombra no MESMO elemento) e este sobreviveu.
   *
   * A regra: se uma caixa desenha anel no `:focus-within`, ela e responsavel
   * por apagar o anel do proprio campo — `box-shadow: none` explicito.
   */
  const fundacoes = await readFile(
    new URL("../design-system/v2/foundations.css", import.meta.url),
    "utf8",
  );
  assert.match(
    fundacoes,
    /:focus-visible\s*\{[^}]*box-shadow:\s*var\(--ros-focus-ring\)/,
    "a premissa deste caso sumiu: o sistema de design deixou de dar anel ao campo",
  );

  /** As caixas desta folha que desenham anel proprio no `:focus-within`. */
  const caixas = [
    ...css.matchAll(/^\[data-ui-version="2"\] (\.[a-z0-9-]+):focus-within \{/gm),
  ].map((m) => m[1]);
  assert.ok(caixas.length > 0, "nenhuma caixa com anel de foco-dentro");

  for (const caixa of caixas) {
    /*
     * Para cada uma, a folha tem de apagar o anel do campo que ela envolve.
     * `outline: none` NAO basta e foi exatamente o engano: o que desenha o
     * anel de dentro e o `box-shadow`, nao o `outline`.
     */
    const regra = new RegExp(
      `\\${caixa}\\s+(input|select|textarea)[^{]*:focus-visible\\s*\\{[^}]*box-shadow:\\s*none`,
    );
    assert.match(
      css,
      regra,
      `${caixa} desenha anel no :focus-within e nao apaga o anel do proprio campo: sao dois aneis`,
    );
  }
});
